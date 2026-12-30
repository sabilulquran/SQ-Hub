import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createPool } from "./db/pool.js";
import { KeycloakAccountSelfService } from "./modules/account-self-service/client.js";
import { createKeycloakMachineTokenVerifier } from "./modules/application-access/machine-auth.js";
import { PgApplicationAccessRepository } from "./modules/application-access/repository.js";
import { ApplicationAccessService } from "./modules/application-access/service.js";
import { HubOidcProvider } from "./modules/hub-auth/oidc-provider.js";
import { createLogoutTokenVerifier } from "./modules/hub-auth/logout-token.js";
import { PgHubAuthRepository } from "./modules/hub-auth/repository.js";
import { HUB_COOKIE_PREFIX, HubAuthService } from "./modules/hub-auth/service.js";
import { HubTokenVault } from "./modules/hub-auth/token-vault.js";
import { PgHubWorkspaceRepository } from "./modules/hub-auth/workspace-repository.js";
import { KeycloakIdentityDirectory } from "./modules/identity-directory/client.js";
import { KeycloakIdentityManagement } from "./modules/identity-management/client.js";
import { KeycloakTokenExchanger } from "./modules/governance/token-exchange.js";
import { loadKirimConfig } from "./modules/kirim/config.js";
import { createKirimModule } from "./modules/kirim/module.js";
import { kirimOrganSender, OrganActivation, type OrganWhatsAppSender } from "./modules/organ-membership/activation.js";
import { assertOrganPortalDistinct, loadOrganPortalConfig } from "./modules/organ-portal/config.js";
import { createOrganPortalModule } from "./modules/organ-portal/module.js";
import { PgOrganPortalUsage } from "./modules/organ-membership/usage.js";
import { startOrganTermExpiry } from "./modules/organ-membership/term-expiry.js";
import { PgOrganDeliveryReader } from "./modules/organ-membership/deliveries.js";
import { loadKerjaConfig } from "./modules/kerja/config.js";
import { createKerjaModule } from "./modules/kerja/module.js";
import { loadQuranConfig } from "./modules/quran/config.js";
import { createQuranModule } from "./modules/quran/module.js";
import { loadSekretariatConfig } from "./modules/sekretariat/config.js";
import { createSekretariatModule } from "./modules/sekretariat/module.js";
import { ImapMailFetcher } from "./modules/sekretariat/mail-imap.js";
import {
  GovernanceService,
  PgGovernanceApplicationSource,
  PgGovernanceObservationStore,
} from "./modules/governance/service.js";
import { PgOrganMembershipRepository } from "./modules/organ-membership/repository.js";
import { OrganMembershipService } from "./modules/organ-membership/service.js";
import { PgPlatformAdminProposalRepository } from "./modules/platform-admin/proposals.js";
import { PgPlatformAdminRepository } from "./modules/platform-admin/repository.js";
import { PlatformAdminService } from "./modules/platform-admin/service.js";
import { HcisRoleAdministrationChannel } from "./modules/role-administration/channel.js";
import { PgRoleAdministrationAudit, RoleAdministrationService, type RoleAdministrationLogEntry } from "./modules/role-administration/service.js";
import { loadDirectoryConfig } from "./modules/organization-directory/config.js";
import { createDirectoryPull } from "./modules/organization-directory/client.js";
import { PgOrganizationDirectory } from "./modules/organization-directory/repository.js";
import { startDirectoryScheduler } from "./modules/organization-directory/scheduler.js";
import { PgAksesDasarRepository } from "./modules/akses-dasar/repository.js";
import { PenyelarasAksesDasar } from "./modules/akses-dasar/service.js";
import { PgLifecycleAuditWriter } from "./modules/staff-lifecycle/audit.js";
import { StaffLifecycleService } from "./modules/staff-lifecycle/service.js";
import { PgStaffActivationStore } from "./modules/staff-activation/store.js";
import { SqHubActivationMail } from "./modules/staff-mail/activation-mail.js";
import { loadStaffMailConfig } from "./modules/staff-mail/config.js";
import { PgMailDeliveryStore } from "./modules/staff-mail/deliveries.js";
import { ImapSentCopier } from "./modules/staff-mail/sent-copy.js";
import { createStaffMailSender } from "./modules/staff-mail/sender.js";
import { StaffMailService } from "./modules/staff-mail/service.js";
import { ACTIVATION_LINK_TTL_HOURS, StaffActivationService } from "./modules/staff-activation/service.js";
import { createHcisEmployeeVerifier } from "./modules/staff-lifecycle/hcis-client.js";
import { PgLifecycleOperationStore } from "./modules/staff-lifecycle/operation-store.js";

const config = loadConfig();
const pool = createPool(config.databaseUrl);
const directoryConfig = loadDirectoryConfig();
const kirimConfig = loadKirimConfig();
const organPortalConfig = loadOrganPortalConfig();
const kerjaConfig = loadKerjaConfig();
const sekretariatConfig = loadSekretariatConfig();
const quranConfig = loadQuranConfig();
const directory = new PgOrganizationDirectory(pool);
const repository = new PgApplicationAccessRepository(pool);
const accessService = new ApplicationAccessService(repository);
// HUB-IMPL-030: akses dasar pegawai aktif. Saklarnya ada di basis data, bukan di env: owner
// mengubahnya dari Admin SQ, dan rilis tidak boleh diam-diam menyalakan mode tulis.
const aksesDasarRepository = new PgAksesDasarRepository(pool);
// Wadah kecil: pencatat baru ada setelah `app` dibuat di bawah, dan penyelaras sudah berdiri di sini.
const aksesDasarLog: { tulis?: (entry: Record<string, unknown>, message: string) => void } = {};
const penyelarasAksesDasar = new PenyelarasAksesDasar({
  repository: aksesDasarRepository,
  akses: accessService,
  direktori: directory,
  issuerHub: config.keycloakIssuer,
  kunci: () => pool.connect(),
  log: (entry, message) => aksesDasarLog.tulis?.(entry, message),
});
const organMembershipStore = new PgOrganMembershipRepository(pool);
const governanceObservations = new PgGovernanceObservationStore(pool);
const platformAdmin = new PlatformAdminService(
  new PgPlatformAdminRepository(pool),
  new PgPlatformAdminProposalRepository(pool),
);
// HUB-IMPL-022: one workspace source for Hub's own launcher, the internal launcher route and Kirim SQ.
const workspaceApplications = new PgHubWorkspaceRepository(pool);
const hubOrigin = new URL(config.hubOidcRedirectUri).origin;
if (organPortalConfig) {
  assertOrganPortalDistinct(organPortalConfig, {
    clientIds: [config.hubOidcClientId, kirimConfig?.admin?.clientId, kerjaConfig?.oidc.clientId, sekretariatConfig?.oidc.clientId, quranConfig?.oidc.clientId],
    origins: [hubOrigin, kirimConfig?.admin?.publicOrigin, kerjaConfig?.publicOrigin, sekretariatConfig?.publicOrigin, quranConfig?.publicOrigin],
  });
}
const identityDirectory = new KeycloakIdentityDirectory({
  baseUrl: config.keycloakDirectoryBaseUrl,
  realm: config.keycloakDirectoryRealm,
  issuer: config.keycloakIssuer,
  clientId: config.keycloakDirectoryClientId,
  clientSecret: config.keycloakDirectoryClientSecret,
});
const identityManagement = config.keycloakIdentityManagementClientId && config.keycloakIdentityManagementClientSecret
  ? new KeycloakIdentityManagement({
      baseUrl: config.keycloakDirectoryBaseUrl,
      realm: config.keycloakDirectoryRealm,
      issuer: config.keycloakIssuer,
      clientId: config.keycloakIdentityManagementClientId,
      clientSecret: config.keycloakIdentityManagementClientSecret,
    })
  : undefined;
const staffLifecycle = identityManagement
  ? new StaffLifecycleService(
      identityManagement,
      accessService,
      platformAdmin,
      new PgLifecycleAuditWriter(pool),
      createHcisEmployeeVerifier({
        issuer: config.keycloakIssuer,
        hcisBaseUrl: config.hcisStaffVerifyBaseUrl!,
        clientId: config.hcisStaffVerifyClientId!,
        clientSecret: config.hcisStaffVerifyClientSecret!,
      }),
      new PgLifecycleOperationStore(pool),
    )
  : undefined;
staffLifecycle?.attachAksesDasar(penyelarasAksesDasar);
const activationLinkStore = new PgStaffActivationStore(pool);
// ORGAN-IMPL-002 §3.5: Kirim SQ is built further down; the sender is bound to it once it exists.
let organWhatsApp: OrganWhatsAppSender | undefined;
const organApplicationKey = organPortalConfig?.applicationKey ?? "organ";
// HUB-IMPL-021: Path A works with the read-only directory; Path B and ending a Path B
// membership need the identity-management principal and stay unavailable without it.
const organMemberships = new OrganMembershipService(
  organMembershipStore,
  accessService,
  identityDirectory,
  identityManagement,
  staffLifecycle,
  governanceObservations,
  {
    links: activationLinkStore,
    deliveries: new PgOrganDeliveryReader(pool),
    usage: new PgOrganPortalUsage(
      pool,
      organPortalConfig ? { clientId: organPortalConfig.oidc.clientId, digestKey: organPortalConfig.oidc.clientSecret } : null,
    ),
    organApplicationKey,
    ...(identityManagement
      ? {
          activation: new OrganActivation({
            links: activationLinkStore,
            management: identityManagement,
            audit: (entry) => organMembershipStore.audit(entry),
            whatsapp: {
              send: (message) => organWhatsApp
                ? organWhatsApp.send(message)
                : Promise.resolve({ ok: false as const, code: "WHATSAPP_NOT_CONNECTED" as const }),
            },
            // HUB-IMPL-028: bound late, like organWhatsApp; staffMail is built further down.
            mail: {
              get ownsActivationMail() {
                return staffMail.ownsActivationMail;
              },
              sendActivationLink: (request) => staffMail.sendActivationLink(request),
            },
            linkOrigin: hubOrigin,
            ttlHours: ACTIVATION_LINK_TTL_HOURS,
          }),
        }
      : {}),
  },
);
staffLifecycle?.attachOrganMemberships(organMemberships);
const verifyMachineToken = createKeycloakMachineTokenVerifier({
  issuer: config.keycloakIssuer,
  audience: config.machineTokenAudience,
  allowedClients: config.allowedMachineClients,
});
// HUB-IMPL-024: its own allowlist, and only service-account (client-credentials) tokens.
const staffActivationInvite = staffLifecycle && config.staffActivationAllowedClients.size > 0
  ? {
      verifyMachineToken: createKeycloakMachineTokenVerifier({
        issuer: config.keycloakIssuer,
        audience: config.machineTokenAudience,
        allowedClients: config.staffActivationAllowedClients,
        requireServiceAccount: true,
      }),
      service: staffLifecycle,
    }
  : undefined;

// HUB-IMPL-027: the WhatsApp activation link, its page, and the write to Keycloak. Same allowlist
// as the invite route: only HCIS's machine client may ask for a link.
// HUB-IMPL-028: surel aktivasi dan catatan kirimannya. Bawaan `AKUN_MAIL_MODE=keycloak` membuat
// ini hanya mencatat penyerahan ke Keycloak; `smtp` memindahkan pengirimannya ke SQ Hub sendiri.
const staffMailConfig = loadStaffMailConfig();
// (`activationLinkStore` is created above, before the Organ Yayasan service that also uses it.)
// HUB-IMPL-028 §5b: salinan tiap kiriman yang diterima server surat ke folder Sent kotak surat
// pengirimnya, dengan kredensial SMTP yang sama; tautan aktivasi tidak ikut tersalin.
const staffMail = new StaffMailService(
  staffMailConfig,
  createStaffMailSender(staffMailConfig),
  new PgMailDeliveryStore(pool),
  staffMailConfig.mode === "smtp" && staffMailConfig.sentCopy
    ? new ImapSentCopier({
        host: staffMailConfig.sentCopy.host,
        port: staffMailConfig.sentCopy.port,
        user: staffMailConfig.user,
        password: staffMailConfig.password,
      })
    : null,
);
const activationMail = identityManagement
  ? new SqHubActivationMail(
      staffMail,
      activationLinkStore,
      new PgLifecycleAuditWriter(pool),
      hubOrigin,
      ACTIVATION_LINK_TTL_HOURS,
      identityManagement.issuer,
    )
  : undefined;
if (activationMail) staffLifecycle?.attachActivationMail(activationMail);

const staffActivation = identityManagement && config.staffActivationAllowedClients.size > 0
  ? {
      verifyMachineToken: createKeycloakMachineTokenVerifier({
        issuer: config.keycloakIssuer,
        audience: config.machineTokenAudience,
        allowedClients: config.staffActivationAllowedClients,
        requireServiceAccount: true,
      }),
      service: new StaffActivationService(
        identityManagement,
        activationLinkStore,
        new PgLifecycleAuditWriter(pool),
        hubOrigin,
        staffMail.ownsActivationMail,
        undefined,
        activationMail,
        // ORGAN-IMPL-002 §3.4: organ accounts Hub created redeem their link on the same page.
        {
          isOrganProvisionedIdentity: (identity) => organMemberships.isOrganProvisionedIdentity(identity),
          signInUrl: organPortalConfig ? `${organPortalConfig.publicOrigin}/api/auth/oidc/start` : null,
        },
        // ACT-PAR-001: satu permintaan tautan dari HCIS mengirim WhatsApp dan surel sekaligus.
        // Tanpa pengirim surel ini, jalurnya tetap WhatsApp saja seperti sebelumnya.
        activationMail,
      ),
      ...(activationMail ? { mail: activationMail } : {}),
    }
  : undefined;

const hubOidcProvider = new HubOidcProvider({
  issuer: config.keycloakIssuer,
  clientId: config.hubOidcClientId,
  clientSecret: config.hubOidcClientSecret,
  redirectUri: config.hubOidcRedirectUri,
  postLogoutRedirectUri: config.hubOidcPostLogoutRedirectUri,
});
const accountSelfService = new KeycloakAccountSelfService(config.keycloakIssuer);
// HUB-IMPL-025 §4.3: `gate.recheck_suppressed` and nothing else; bound once the app exists.
let gateLog: (entry: Record<string, unknown>) => void = () => undefined;
const hubAuth = new HubAuthService(
  new PgHubAuthRepository(pool),
  hubOidcProvider,
  workspaceApplications,
  {
    sessionIdleHours: config.hubSessionIdleHours,
    sessionMaxHours: config.hubSessionMaxHours,
    transactionTtlMinutes: config.hubOidcTransactionTtlMinutes,
    secureCookies: config.hubCookieSecure,
    // ORGAN-IMPL-001 §1.2: sessions are bound to their client; rows from before the column are Hub's.
    sessionClientId: config.hubOidcClientId,
    acceptLegacySessions: true,
    // HUB-IMPL-025 §3 / §7: SQ Hub's own cookie prefix.
    cookiePrefix: HUB_COOKIE_PREFIX,
    gateCookieName: config.hubGateCookieName,
    log: (entry) => gateLog(entry),
    ...(organPortalConfig ? { organPortalUrl: `${organPortalConfig.publicOrigin}/` } : {}),
  },
  new HubTokenVault(config.hubOidcClientSecret),
  platformAdmin,
  organMembershipStore,
);

// HUB-IMPL-021 §4: summaries are fetched as the user. Exchanged tokens and summary bodies stay
// in this process; logs carry only application key, status and latency.
let governanceLog: (entry: { applicationKey: string; status: unknown; latencyMs: number }) => void = () => undefined;
const governance = new GovernanceService({
  memberships: organMembershipStore,
  applications: new PgGovernanceApplicationSource(pool),
  portalAccess: async (identity) => (await accessService.checkAccess(identity, organApplicationKey)).allowed,
  userAccessToken: async (cookies) => (await hubAuth.getAccountAccess(cookies)).accessToken,
  exchanger: new KeycloakTokenExchanger({
    issuer: config.keycloakIssuer,
    clientId: config.hubOidcClientId,
    clientSecret: config.hubOidcClientSecret,
  }),
  observations: governanceObservations,
  log: (entry) => governanceLog(entry),
});

// HUB-IMPL-023: H-0 (platformAdmin.authorize) runs before the user token is refreshed or exchanged.
// The actor assertion is exchanged by `sq-hub`, the client that issued the user's session.
let roleAdministrationLog: (entry: RoleAdministrationLogEntry) => void = () => undefined;
const roleAdministration = new RoleAdministrationService({
  authorize: (session) => platformAdmin.authorize(session),
  userAccessToken: async (cookies) => (await hubAuth.getAccountAccess(cookies)).accessToken,
  exchanger: new KeycloakTokenExchanger({
    issuer: config.keycloakIssuer,
    clientId: config.hubOidcClientId,
    clientSecret: config.hubOidcClientSecret,
  }),
  ...(config.hcisRoleAdminBaseUrl && config.hcisRoleAdminClientId && config.hcisRoleAdminClientSecret
    ? {
        channel: new HcisRoleAdministrationChannel({
          issuer: config.keycloakIssuer,
          hcisBaseUrl: config.hcisRoleAdminBaseUrl,
          clientId: config.hcisRoleAdminClientId,
          clientSecret: config.hcisRoleAdminClientSecret,
        }),
      }
    : {}),
  audit: new PgRoleAdministrationAudit(pool),
  log: (entry) => roleAdministrationLog(entry),
});

let kirimLog: (entry: Record<string, unknown>, message: string) => void = () => undefined;
const kirim = kirimConfig
  ? createKirimModule({
      pool,
      config: kirimConfig,
      keycloakIssuer: config.keycloakIssuer,
      access: accessService,
      workspaceApplications,
      hubOrigin,
      secureCookies: config.hubCookieSecure,
      gateCookieName: config.hubGateCookieName,
      log: (entry, message) => kirimLog(entry, message),
    })
  : undefined;
if (kirim) {
  organWhatsApp = kirimOrganSender(kirim.service, async () =>
    (await accessService.listApplications()).find((application) => application.applicationKey === organApplicationKey) ?? null);
}

// ORGAN-IMPL-001 §12: PORTAL_ORGAN_ENABLED=false means no route and `/yayasan` stays in Hub.
let organLog: (entry: { applicationKey: string; status: unknown; latencyMs: number }) => void = () => undefined;
const organPortal = organPortalConfig
  ? createOrganPortalModule({
      pool,
      config: organPortalConfig,
      keycloakIssuer: config.keycloakIssuer,
      access: accessService,
      memberships: organMembershipStore,
      observations: governanceObservations,
      workspaceApplications,
      secureCookies: config.hubCookieSecure,
      gateCookieName: config.hubGateCookieName,
      log: (entry) => organLog(entry),
    })
  : undefined;

// KERJA-IMPL-001 §11: KERJA_ENABLED=false means no route, no timer and no tile.
let kerjaLog: (entry: Record<string, unknown>, message: string) => void = () => undefined;
const kerja = kerjaConfig
  ? createKerjaModule({
      pool,
      config: kerjaConfig,
      keycloakIssuer: config.keycloakIssuer,
      access: accessService,
      directorySource: directory,
      workspaceApplications,
      hubOrigin,
      secureCookies: config.hubCookieSecure,
      gateCookieName: config.hubGateCookieName,
      // KERJA-IMPL-002 §7.1: Kirim SQ is already in this process; Kerja SQ reaches it as its own
      // consumer and never holds a WhatsApp credential of its own.
      ...(kirim ? { kirim: kirim.service } : {}),
      log: (entry, message) => kerjaLog(entry, message),
    })
  : undefined;

// SEK-IMPL-001 §10: SEKRETARIAT_ENABLED=false means no route, no timer and no tile. The machine
// allocation route appears only when the client allowlist is set (§14 langkah 9), and only
// service-account (client-credentials) tokens pass, as in HUB-IMPL-024.
let sekretariatLog: (entry: Record<string, unknown>, message: string) => void = () => undefined;
const sekretariat = sekretariatConfig
  ? createSekretariatModule({
      pool,
      config: sekretariatConfig,
      keycloakIssuer: config.keycloakIssuer,
      access: accessService,
      directorySource: directory,
      workspaceApplications,
      hubOrigin,
      secureCookies: config.hubCookieSecure,
      gateCookieName: config.hubGateCookieName,
      ...(sekretariatConfig.mail.mode === "imap" ? { mailFetcher: new ImapMailFetcher(sekretariatConfig.mail) } : {}),
      ...(sekretariatConfig.allowedMachineClients.size > 0
        ? {
            verifyMachineToken: createKeycloakMachineTokenVerifier({
              issuer: config.keycloakIssuer,
              audience: config.machineTokenAudience,
              allowedClients: sekretariatConfig.allowedMachineClients,
              requireServiceAccount: true,
            }),
          }
        : {}),
      log: (entry, message) => sekretariatLog(entry, message),
    })
  : undefined;

// QURAN-IMPL-001 §14: QURAN_ENABLED=false means no route and no tile. Slice Q1 is the door only;
// the content sync timer of §5.4 joins this module in Q2, after the licence conditions of §2.3.
let quranLog: (entry: Record<string, unknown>, message: string) => void = () => undefined;
const quran = quranConfig
  ? createQuranModule({
      pool,
      config: quranConfig,
      keycloakIssuer: config.keycloakIssuer,
      access: accessService,
      workspaceApplications,
      hubOrigin,
      secureCookies: config.hubCookieSecure,
      gateCookieName: config.hubGateCookieName,
      log: (entry, message) => quranLog(entry, message),
    })
  : undefined;

const app = buildApp({
  accessService,
  verifyMachineToken,
  hubAuth,
  hubRedirectUri: config.hubOidcRedirectUri,
  // HUB-IMPL-025 §7: Keycloak posts here when the Akun SQ session ends.
  hubLogoutTokenVerifier: createLogoutTokenVerifier({
    issuer: config.keycloakIssuer,
    clientId: config.hubOidcClientId,
  }),
  adminAllowedOrigin: hubOrigin,
  launcher: { applications: workspaceApplications, hubOrigin },
  organMembershipFact: async (identity) => {
    const membership = await organMemberships.getEffective(identity);
    return membership ? { organ: membership.organ } : null;
  },
  platformAdmin,
  platformAdministrators: platformAdmin,
  adminApplicationRegistry: accessService,
  adminApplicationAccess: accessService,
  aksesDasar: { repository: aksesDasarRepository, penyelaras: penyelarasAksesDasar },
  identityDirectory,
  accountSelfService,
  ...(staffLifecycle ? { staffLifecycle } : {}),
  ...(staffActivationInvite ? { staffActivationInvite } : {}),
  ...(activationMail ? { staffMail: activationMail } : {}),
  ...(staffActivation ? { staffActivation } : {}),
  organMemberships,
  governance,
  roleAdministration,
  logger: true,
  ...(directoryConfig.read ? { organizationDirectory: {
    read: () => directory.read(),
    verifyMachineToken: createKeycloakMachineTokenVerifier(directoryConfig.read),
  } } : {}),
  ...(kirim ? { kirim } : {}),
  ...(kerja ? { kerja } : {}),
  ...(sekretariat ? { sekretariat } : {}),
  ...(quran ? { quran } : {}),
  ...(organPortal ? { organPortal } : {}),
});
gateLog = (entry) => app.log.info(entry, "sq gate");
organLog = (entry) => app.log.info({ event: "organ.summary", ...entry }, "organ portal summary request");
kirimLog = (entry, message) => app.log.info(entry, message);
kerjaLog = (entry, message) => app.log.info(entry, message);
aksesDasarLog.tulis = (entry, message) => app.log.info(entry, message);
sekretariatLog = (entry, message) => app.log.info(entry, message);
quranLog = (entry, message) => app.log.info(entry, message);

roleAdministrationLog = (entry) => app.log.info({ ...entry }, "role administration request");
governanceLog = (entry) => app.log.info({ event: "governance.summary", ...entry }, "governance summary request");

const pullDirectory = directoryConfig.sync ? createDirectoryPull(directoryConfig.sync) : null;
let stopDirectory: (() => Promise<void>) | undefined;
let stopKirim: (() => Promise<void>) | undefined;
let stopKerja: (() => Promise<void>) | undefined;
let stopSekretariat: (() => Promise<void>) | undefined;
let stopTermExpiry: (() => Promise<void>) | undefined;

const shutdown = async (signal: string) => {
  app.log.info({ signal }, "shutting down");
  await stopDirectory?.();
  await stopKirim?.();
  await stopKerja?.();
  await stopSekretariat?.();
  await stopTermExpiry?.();
  await app.close();
  // Salinan Sent yang sedang disimpan diberi waktu singkat untuk mencatat hasilnya; yang tidak
  // sempat tetap tercatat `pending`, tidak pernah hilang diam-diam (HUB-IMPL-028 §5b).
  await Promise.race([staffMail.settled(), new Promise((resolve) => setTimeout(resolve, 10_000).unref())]);
  await pool.end();
  process.exit(0);
};

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

try {
  // §9: refuse to start when a Kirim SQ key cannot open its canary; no plaintext fallback.
  if (kirim) stopKirim = await kirim.start((entry, message) => app.log.warn(entry, message));
  if (kerja) stopKerja = await kerja.start((entry, message) => app.log.info(entry, message));
  if (sekretariat) stopSekretariat = await sekretariat.start((entry, message) => app.log.info(entry, message));
  await app.listen({ port: config.port, host: config.host });
  // ORGAN-IMPL-002 §7: off unless switched on, so no other process (a test, a candidate) ends terms.
  if (process.env.ORGAN_TERM_EXPIRY_ENABLED === "true") {
    stopTermExpiry = startOrganTermExpiry({
      expire: () => organMemberships.expireTerms(),
      log: (entry, message) => app.log.info(entry, message),
    });
  }
  if (pullDirectory) stopDirectory = startDirectoryScheduler({
    // HUB-IMPL-030 §4.1: setiap sinkron yang selesai menjalankan satu putaran penyelaras. Putaran
    // yang gagal tidak boleh menghentikan sinkron berikutnya, jadi galatnya ditelan dan dicatat.
    reconcile: async (asOf) => {
      const attempt = await directory.synchronize(asOf, pullDirectory);
      if (attempt) {
        try {
          await penyelarasAksesDasar.jalankan({ dipicuOleh: "scheduler:organization-directory", sinkron: attempt });
        } catch (error) {
          app.log.error({ event: "akses_dasar.putaran_gagal", errorType: error instanceof Error ? error.name : "unknown" }, "akses dasar round failed");
        }
      }
      return attempt;
    },
    report: (attempt) => app.log.info(attempt, "organization directory synchronization"),
  });
} catch (error) {
  app.log.error(error);
  await pool.end();
  process.exit(1);
}
