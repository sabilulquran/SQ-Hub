import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";

import { createKeycloakMachineTokenVerifier, type VerifyMachineToken } from "../application-access/machine-auth.js";
import type { ApplicationAccessService } from "../application-access/service.js";
import { HubOidcProvider } from "../hub-auth/oidc-provider.js";
import { PgHubAuthRepository } from "../hub-auth/repository.js";
import { moduleBackchannelLogoutPath, registerBackchannelLogoutRoute } from "../hub-auth/backchannel-routes.js";
import { createLogoutTokenVerifier } from "../hub-auth/logout-token.js";
import { HubAuthService, type HubAuthRuntime } from "../hub-auth/service.js";
import { HubTokenVault } from "../hub-auth/token-vault.js";
import { PgHubWorkspaceRepository, type HubWorkspaceApplicationSource } from "../hub-auth/workspace-repository.js";
import { KirimMessageActions } from "./actions.js";
import { KirimAdminService } from "./admin.js";
import { KirimModuleCards } from "./cards.js";
import { KirimGateway } from "./gateway.js";
import { KIRIM_K32_DEFAULTS, type KirimConfig } from "./config.js";
import { KirimConversations } from "./conversations.js";
import { KirimHistoryImport } from "./history-import.js";
import { KirimCrypto } from "./crypto.js";
import { KirimBusiness } from "./business.js";
import { KirimGroupAdmin } from "./groups-admin.js";
import { KirimIngest } from "./ingest.js";
import { JalurPesanProvider, type EngineMediaRefs } from "./providers/jalurpesan.js";
import { WaEngineProvider } from "./providers/wa.js";
import { KirimProfilePhotos } from "./photos.js";
import { LogProvider, type KirimLog } from "./providers/log.js";
import type { EngineProviderName, KirimProvider, ProviderName } from "./providers/types.js";
import {
  KIRIM_OIDC_TRANSACTION_COOKIE_NAME,
  KIRIM_SESSION_COOKIE_NAME,
  registerKirimAdminRoutes,
  registerKirimAuthRoutes,
} from "./routes-admin.js";
import { registerKirimInternalRoutes } from "./routes-internal.js";
import { backfillDeviceHmac } from "./repository.js";
import { KirimService, verifyKeyCanaries } from "./service.js";
import { KirimWebhookSender, type WebhookTransport } from "./webhooks.js";
import { KirimSendWorker } from "./worker.js";

/**
 * Wires the Kirim SQ module (ADR-0011). It imports only auth (hub-auth, machine-auth) and
 * Application Access from the rest of SQ Hub, so it can be extracted later. No new process:
 * the send worker, webhook sender and event puller are timers in the API process.
 */
export interface KirimModule {
  crypto: KirimCrypto;
  service: KirimService;
  conversations: KirimConversations;
  actions: KirimMessageActions;
  photos: KirimProfilePhotos;
  groupAdmin: KirimGroupAdmin;
  business: KirimBusiness;
  history: KirimHistoryImport;
  admin: KirimAdminService;
  cards: KirimModuleCards;
  gateway: KirimGateway;
  worker: KirimSendWorker;
  webhooks: KirimWebhookSender;
  ingest?: KirimIngest;
  register(app: FastifyInstance): void;
  start(log: KirimLog): Promise<() => Promise<void>>;
}

/**
 * KIRIM-IMPL-005 §8.4: one cache per engine. A file uploaded to JalurPesan is a file JalurPesan
 * holds; the same file is uploaded again, once, the first time Kirim SQ's own engine needs it.
 */
export function pgEngineMediaRefs(pool: Pool, provider: EngineProviderName): EngineMediaRefs {
  return {
    async get(mediaId, deviceId) {
      const result = await pool.query<{ ref: string }>(
        `SELECT provider_media_id AS ref FROM kirim_media_engine_refs WHERE media_id = $1 AND device_id = $2 AND provider = $3`,
        [mediaId, deviceId, provider],
      );
      return result.rows[0]?.ref ?? null;
    },
    async put(mediaId, deviceId, providerMediaId) {
      await pool.query(
        `INSERT INTO kirim_media_engine_refs (media_id, device_id, provider, provider_media_id) VALUES ($1, $2, $3, $4)
         ON CONFLICT (media_id, device_id, provider) DO UPDATE SET provider_media_id = EXCLUDED.provider_media_id, created_at = now()`,
        [mediaId, deviceId, provider, providerMediaId],
      );
    },
    async remove(mediaId, deviceId) {
      await pool.query("DELETE FROM kirim_media_engine_refs WHERE media_id = $1 AND device_id = $2 AND provider = $3", [mediaId, deviceId, provider]);
    },
  };
}

export function createKirimModule(input: {
  pool: Pool;
  config: KirimConfig;
  keycloakIssuer: string;
  access: Pick<ApplicationAccessService, "checkAccess">;
  /** HUB-IMPL-022: the header launcher list; defaults to the Hub workspace rows in the same database. */
  workspaceApplications?: HubWorkspaceApplicationSource;
  /** Hub public origin, so a registry row for SQ Hub itself never shows twice in the launcher. */
  hubOrigin?: string;
  secureCookies?: boolean;
  /** HUB-IMPL-025 §3: the SQ-GATE marker cookie's name; one per environment. */
  gateCookieName?: string;
  /** Test seams; production uses Keycloak, the OIDC client and fetch. */
  verifyMachineToken?: VerifyMachineToken;
  adminAuth?: HubAuthRuntime;
  webhookTransport?: WebhookTransport;
  providers?: Partial<Record<ProviderName, KirimProvider>>;
  log?: KirimLog;
}): KirimModule {
  const { pool, config } = input;
  const crypto = new KirimCrypto(config.dataKeys, config.lookupKey);
  const service = new KirimService(pool, crypto, config.mediaRoot);
  const log: KirimLog = (entry, message) => input.log?.(entry, message);
  const providers: Record<ProviderName, KirimProvider | undefined> = {
    log: input.providers?.log ?? new LogProvider(log),
    jalurpesan: input.providers?.jalurpesan ?? (config.jalurpesan ? new JalurPesanProvider(config.jalurpesan, pgEngineMediaRefs(pool, "jalurpesan")) : undefined),
    // KIRIM-IMPL-005 §6: Kirim SQ's own engine, the `kirim-wa` worker on loopback.
    wa: input.providers?.wa ?? (config.wa ? new WaEngineProvider(config.wa, pgEngineMediaRefs(pool, "wa")) : undefined),
  };
  // One ingest for every engine: it picks the adapter per number from `kirim_devices.provider`,
  // so a number can move between engines without restarting anything (KIRIM-IMPL-005 §6).
  const ingest = providers.jalurpesan || providers.wa
    ? new KirimIngest(pool, crypto, service, providers, { inboundMediaMaxBytes: config.inboundMediaMaxBytes, log })
    : undefined;
  const admin = new KirimAdminService(pool, crypto, service, providers, ingest);
  const cards = new KirimModuleCards(pool, crypto, admin, providers);
  const gateway = new KirimGateway(pool, crypto, providers);
  const history = new KirimHistoryImport(pool, crypto, service, providers, {
    enabled: config.historyImportEnabled ?? false,
    inboundMediaMaxBytes: config.inboundMediaMaxBytes,
    log,
    ...(ingest ? { ingest } : {}),
  });
  const conversations = new KirimConversations(pool, crypto, service, providers, {
    ...(config.replyDefaultTtlHours ? { replyTtlHours: config.replyDefaultTtlHours } : {}),
    log,
  });
  const actions = new KirimMessageActions(pool, crypto, service, conversations, providers, {
    editWindowMinutes: config.editWindowMinutes ?? KIRIM_K32_DEFAULTS.editWindowMinutes,
    deleteWindowHours: config.deleteWindowHours ?? KIRIM_K32_DEFAULTS.deleteWindowHours,
    log,
  });
  const photos = new KirimProfilePhotos(pool, crypto, service, conversations, providers, { log });
  const groupAdmin = new KirimGroupAdmin(pool, crypto, service, conversations, providers, ingest, {
    addLimitPerHour: config.groupAddLimitPerHour ?? KIRIM_K32_DEFAULTS.groupAddLimitPerHour,
    log,
    photos,
  });
  const business = new KirimBusiness(pool, conversations, providers, ingest, { log });
  const worker = new KirimSendWorker(pool, crypto, service, providers, { log });
  const webhooks = new KirimWebhookSender(pool, crypto, { ...(input.webhookTransport ? { transport: input.webhookTransport } : {}), log });

  const workspaceApplications = input.workspaceApplications ?? new PgHubWorkspaceRepository(pool);

  const verifyMachineToken = input.verifyMachineToken ?? createKeycloakMachineTokenVerifier({
    issuer: input.keycloakIssuer,
    audience: config.tokenAudience,
    allowedClients: "any",
    // K-1: tokens that reach Kirim only through the wider SQ Hub audience must be service-account
    // tokens; `sq-hub-kirim` is mapped per client by the owner, as before.
    requireServiceAccount: { exceptAudience: "sq-hub-kirim" },
  });

  const adminAuth = input.adminAuth ?? (config.admin
    ? new HubAuthService(
        new PgHubAuthRepository(pool),
        new HubOidcProvider({
          issuer: input.keycloakIssuer,
          clientId: config.admin.clientId,
          clientSecret: config.admin.clientSecret,
          redirectUri: `${config.admin.publicOrigin}/api/auth/callback`,
          postLogoutRedirectUri: `${config.admin.publicOrigin}/`,
        }),
        workspaceApplications,
        {
          sessionIdleHours: 8,
          sessionMaxHours: 12,
          transactionTtlMinutes: 10,
          secureCookies: input.secureCookies ?? true,
          cookieNames: { session: KIRIM_SESSION_COOKIE_NAME, transaction: KIRIM_OIDC_TRANSACTION_COOKIE_NAME },
          // HUB-IMPL-025 §3: the gate's host cookies (`_idt`, `_gerbang_cek`, `_kabar_akun`).
          cookiePrefix: "sq_kirim",
          ...(input.gateCookieName ? { gateCookieName: input.gateCookieName } : {}),
          sessionClientId: config.admin.clientId,
        },
        new HubTokenVault(config.admin.clientSecret),
      )
    : undefined);

  return {
    crypto,
    service,
    conversations,
    actions,
    photos,
    groupAdmin,
    business,
    history,
    admin,
    cards,
    gateway,
    worker,
    webhooks,
    ...(ingest ? { ingest } : {}),
    register(app) {
      registerKirimInternalRoutes(app, {
        service,
        cards,
        gateway,
        conversations,
        actions,
        photos,
        groupAdmin,
        business,
        verifyMachineToken,
        ...(ingest ? { ingest } : {}),
        jalurpesanWebhookSecret: config.jalurpesan?.webhookSecret ?? null,
        log,
      });
      if (adminAuth && config.admin) {
        registerKirimAuthRoutes(app, { auth: adminAuth, publicOrigin: config.admin.publicOrigin });
        // HUB-IMPL-025 §7: the back-channel logout receiver, on its own unconstrained path because
        // Keycloak calls it over loopback. It verifies with this client's own id as audience and
        // then ends every session of that SSO session, in all six clients at once.
        registerBackchannelLogoutRoute(app, {
          path: moduleBackchannelLogoutPath("kirim"),
          client: "kirim",
          verify: createLogoutTokenVerifier({ issuer: input.keycloakIssuer, clientId: config.admin.clientId }),
          revoke: (sid) => adminAuth.revokeOidcSession(sid),
        });
        registerKirimAdminRoutes(app, {
          auth: adminAuth,
          access: input.access,
          admin,
          cards,
          gateway,
          history,
          publicOrigin: config.admin.publicOrigin,
          launcher: { applications: workspaceApplications, ...(input.hubOrigin ? { hubOrigin: input.hubOrigin } : {}) },
        });
      }
    },
    async start(startLog) {
      await verifyKeyCanaries(pool, crypto);
      // KIRIM-IMPL-003 §11: numbers linked before migration 0015 get their phone HMAC here.
      await backfillDeviceHmac(pool, crypto);
      const timers = [
        loop(() => worker.runOnce(), config.workerIntervalMs, startLog, "kirim.worker"),
        loop(() => webhooks.runOnce(), config.workerIntervalMs, startLog, "kirim.webhooks"),
        ...(ingest
          ? [
              loop(() => ingest.runOnce(), config.eventPullIntervalMs, startLog, "kirim.ingest"),
              loop(() => ingest.refreshDirectory("groups"), config.groupRefreshIntervalMs ?? 900_000, startLog, "kirim.groups"),
              loop(() => ingest.refreshDirectory("contacts"), config.contactRefreshIntervalMs ?? 21_600_000, startLog, "kirim.contacts"),
              loop(() => photos.runOnce(), config.photoRefreshIntervalMs ?? KIRIM_K32_DEFAULTS.photoRefreshIntervalMs, startLog, "kirim.photos"),
            ]
          : []),
        ...(config.historyImportEnabled ? [loop(() => history.runOnce(), 10_000, startLog, "kirim.history")] : []),
      ];
      return async () => {
        await Promise.all(timers.map((stop) => stop()));
      };
    },
  };
}

/** One round at a time per loop; a failed round is logged without content and retried next tick. */
function loop(run: () => Promise<unknown>, intervalMs: number, log: KirimLog, name: string): () => Promise<void> {
  let stopped = false;
  let running: Promise<void> | null = null;
  const tick = () => {
    if (stopped || running) return;
    const started = performance.now();
    running = run()
      .then(() => {
        const durationMs = Math.round(performance.now() - started);
        if (durationMs > 200) log({ event: `${name}.slow`, durationMs }, "kirim round slower than 200 ms");
      })
      .catch((error: unknown) => log({ event: `${name}.failed`, errorType: error instanceof Error ? error.name : "unknown" }, "kirim round failed"))
      .finally(() => {
        running = null;
      });
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref();
  tick();
  return async () => {
    stopped = true;
    clearInterval(timer);
    await running;
  };
}
