import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";

import type { ApplicationAccessService } from "../application-access/service.js";
import { HubOidcProvider } from "../hub-auth/oidc-provider.js";
import { PgHubAuthRepository } from "../hub-auth/repository.js";
import { moduleBackchannelLogoutPath, registerBackchannelLogoutRoute } from "../hub-auth/backchannel-routes.js";
import { createLogoutTokenVerifier } from "../hub-auth/logout-token.js";
import { HubAuthService, type HubAuthRuntime } from "../hub-auth/service.js";
import { HubTokenVault } from "../hub-auth/token-vault.js";
import { PgHubWorkspaceRepository, type HubWorkspaceApplicationSource } from "../hub-auth/workspace-repository.js";
import type { QuranConfig } from "./config.js";
import { QuranContent } from "./content.js";
import { buatTimerSinkron } from "./sync-timer.js";
import {
  QURAN_OIDC_TRANSACTION_COOKIE_NAME,
  QURAN_SESSION_COOKIE_NAME,
  registerQuranAuthRoutes,
  registerQuranRoutes,
} from "./routes.js";

export type QuranLog = (entry: Record<string, unknown>, message: string) => void;

/**
 * Wires the Al-Qur'an application (QURAN-IMPL-001, ADR-0013 and the ADR-0011 pattern). It imports
 * only auth and Application Access from the rest of SQ Hub, so it can be extracted later. No new
 * process on Mi8: the content sync of §5.4 becomes a timer in this API process in Q2.
 *
 * Q1 built the door: OIDC on `quran.sabilulquran.or.id`, the `al-quran` access check and the
 * administrator table. Q3 adds the content routes, reading the edition the pipeline of §5 built
 * on disk. Hub never calls Quran Foundation itself: it serves what `verify.mjs` has passed.
 */
export interface QuranModule {
  register(app: FastifyInstance): void;
}

export function createQuranModule(input: {
  pool: Pool;
  config: QuranConfig;
  keycloakIssuer: string;
  access: Pick<ApplicationAccessService, "checkAccess">;
  workspaceApplications?: HubWorkspaceApplicationSource;
  hubOrigin?: string;
  secureCookies?: boolean;
  /** HUB-IMPL-025 §3: the SQ-GATE marker cookie's name; one per environment. */
  gateCookieName?: string;
  /** Test seam. */
  auth?: HubAuthRuntime;
  log?: QuranLog;
}): QuranModule {
  const { pool, config } = input;
  const log: QuranLog = (entry, message) => input.log?.(entry, message);
  const workspaceApplications = input.workspaceApplications ?? new PgHubWorkspaceRepository(pool);

  const auth = input.auth ?? new HubAuthService(
    new PgHubAuthRepository(pool),
    new HubOidcProvider({
      issuer: input.keycloakIssuer,
      clientId: config.oidc.clientId,
      clientSecret: config.oidc.clientSecret,
      redirectUri: `${config.publicOrigin}/api/auth/callback`,
      postLogoutRedirectUri: `${config.publicOrigin}/`,
    }),
    workspaceApplications,
    {
      // A new application starts with its sessions bound to its own client, as Kerja SQ, Kirim SQ
      // and Portal Organ do: a cookie from another host's module is then not a session here.
      sessionClientId: config.oidc.clientId,
      sessionIdleHours: 8,
      sessionMaxHours: 12,
      transactionTtlMinutes: 10,
      secureCookies: input.secureCookies ?? true,
      cookieNames: { session: QURAN_SESSION_COOKIE_NAME, transaction: QURAN_OIDC_TRANSACTION_COOKIE_NAME },
      // HUB-IMPL-025 §3: the gate's host cookies (`_idt`, `_gerbang_cek`, `_kabar_akun`).
      cookiePrefix: "sq_quran",
      ...(input.gateCookieName ? { gateCookieName: input.gateCookieName } : {}),
    },
    new HubTokenVault(config.oidc.clientSecret),
  );

  const content = config.content ? new QuranContent(config.content) : undefined;
  const timer = config.sinkron ? buatTimerSinkron({ pool, config: config.sinkron, log }) : null;

  return {
    register(app) {
      registerQuranAuthRoutes(app, { auth, publicOrigin: config.publicOrigin });
      // HUB-IMPL-025 §7: the back-channel logout receiver, on its own unconstrained path because
      // Keycloak calls it over loopback. It verifies with this client's own id as audience and
      // then ends every session of that SSO session, in all six clients at once.
      registerBackchannelLogoutRoute(app, {
        path: moduleBackchannelLogoutPath("quran"),
        client: "quran",
        verify: createLogoutTokenVerifier({ issuer: input.keycloakIssuer, clientId: config.oidc.clientId }),
        revoke: (sid) => auth.revokeOidcSession(sid),
      });
      registerQuranRoutes(app, {
        pool,
        auth,
        access: input.access,
        publicOrigin: config.publicOrigin,
        ...(content ? { content } : {}),
        launcher: { applications: workspaceApplications, ...(input.hubOrigin ? { hubOrigin: input.hubOrigin } : {}) },
        log,
      });
      if (timer) {
        // Started with the server, stopped with it. The first run is not fired here: a release
        // restarts this process, and a sync that began the moment a release finished would put a
        // hundred megabytes of file work next to a deployment that is still settling.
        app.addHook("onReady", async () => timer.mulai());
        app.addHook("onClose", async () => timer.berhenti());
      }
    },
  };
}
