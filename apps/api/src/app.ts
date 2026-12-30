import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import { z } from "zod";

import type { KeycloakAccountSelfService } from "./modules/account-self-service/client.js";
import { invalidRequestFields, invalidRequestIssues } from "./invalid-request.js";
import {
  MachineAuthError,
  readBearerToken,
  type VerifyMachineToken,
} from "./modules/application-access/machine-auth.js";
import {
  applicationKeySchema,
  identityRefSchema,
  type ApplicationAccessService,
} from "./modules/application-access/service.js";
import { listLauncherApplications } from "./modules/application-access/launcher.js";
import { HUB_BACKCHANNEL_LOGOUT_PATH, registerBackchannelLogoutRoute } from "./modules/hub-auth/backchannel-routes.js";
import type { VerifyLogoutToken } from "./modules/hub-auth/logout-token.js";
import { registerHubAuthRoutes } from "./modules/hub-auth/routes.js";
import { registerStaffActivationRoutes } from "./modules/staff-activation/routes.js";
import type { MailDeliveryReader } from "./modules/staff-mail/activation-mail.js";
import type { HubWorkspaceApplicationSource } from "./modules/hub-auth/workspace-repository.js";
import type { KirimModule } from "./modules/kirim/module.js";
import type { OrganPortalModule } from "./modules/organ-portal/module.js";
import type { KerjaModule } from "./modules/kerja/module.js";
import { KERJA_ADMIN_PREFIX, KERJA_PREFIX } from "./modules/kerja/routes.js";
import { KIRIM_ADMIN_PREFIX } from "./modules/kirim/routes-admin.js";
import type { SekretariatModule } from "./modules/sekretariat/module.js";
import { SEKRETARIAT_ADMIN_PREFIX, SEKRETARIAT_PREFIX } from "./modules/sekretariat/routes.js";
import { SEKRETARIAT_INTERNAL_PREFIX } from "./modules/sekretariat/routes-internal.js";
import type { QuranModule } from "./modules/quran/module.js";
import { QURAN_ADMIN_PREFIX, QURAN_PREFIX } from "./modules/quran/routes.js";
import { KIRIM_INTERNAL_PREFIX } from "./modules/kirim/routes-internal.js";
import type { HubAuthRuntime } from "./modules/hub-auth/service.js";
import type { IdentityDirectory } from "./modules/identity-directory/client.js";
import { registerGovernanceRoutes } from "./modules/governance/routes.js";
import type { GovernanceService } from "./modules/governance/service.js";
import { registerOrganMembershipRoutes } from "./modules/organ-membership/routes.js";
import type { OrganMembershipService } from "./modules/organ-membership/service.js";
import { registerPlatformAdministratorRoutes } from "./modules/platform-admin/administrators-routes.js";
import { registerPlatformAdminRoutes } from "./modules/platform-admin/routes.js";
import { registerRoleAdministrationRoutes } from "./modules/role-administration/routes.js";
import type { RoleAdministrationService } from "./modules/role-administration/service.js";
import type { PlatformAdminService } from "./modules/platform-admin/service.js";
import { DIRECTORY_PREFIX, registerOrganizationDirectoryRoutes } from "./modules/organization-directory/routes.js";
import { registerHcisInviteRoute } from "./modules/staff-lifecycle/hcis-invite-routes.js";
import { registerStaffLifecycleRoutes } from "./modules/staff-lifecycle/routes.js";
import type { StaffLifecycleService } from "./modules/staff-lifecycle/service.js";

const checkBodySchema = z
  .object({
    identity: identityRefSchema,
    applicationKey: applicationKeySchema,
  })
  .strict();

// HUB-IMPL-022 §3: identity only; an extra key is rejected the same way as on /check.
const launcherBodySchema = z
  .object({
    identity: identityRefSchema,
  })
  .strict();

export function buildApp(input: {
  accessService: Pick<ApplicationAccessService, "checkAccess">;
  verifyMachineToken: VerifyMachineToken;
  hubAuth?: HubAuthRuntime;
  hubRedirectUri?: string;
  /** HUB-IMPL-025 §7: SQ Hub's own back-channel logout receiver, with `sq-hub` as audience. */
  hubLogoutTokenVerifier?: VerifyLogoutToken;
  adminAllowedOrigin?: string;
  platformAdmin?: Pick<PlatformAdminService, "authorize">;
  adminApplicationRegistry?: Pick<ApplicationAccessService, "listApplications" | "upsertApplication" | "setelPenandaDasar">
    & Partial<Pick<ApplicationAccessService, "hitungOtomatisAktif" | "tarikOtomatis">>;
  adminApplicationAccess?: Pick<
    ApplicationAccessService,
    "listApplications" | "getAccess" | "grant" | "revoke" | "listAudit"
  >;
  identityDirectory?: IdentityDirectory;
  accountSelfService?: KeycloakAccountSelfService;
  staffLifecycle?: StaffLifecycleService;
  /** HUB-IMPL-024: present only when STAFF_ACTIVATION_ALLOWED_CLIENTS is set and lifecycle is configured. */
  staffActivationInvite?: Parameters<typeof registerHcisInviteRoute>[1];
  /** HUB-IMPL-027: absent when the identity-management principal is not configured. */
  staffActivation?: Parameters<typeof registerStaffActivationRoutes>[1];
  /** HUB-IMPL-028: catatan kiriman surel untuk layar Admin SQ. */
  staffMail?: MailDeliveryReader;
  organMemberships?: OrganMembershipService;
  governance?: GovernanceService;
  /** HUB-IMPL-023 H-9/H-11: Platform Administrator list, four-eyes proposals and their audit. */
  platformAdministrators?: Parameters<typeof registerPlatformAdministratorRoutes>[1]["service"];
  /** HUB-IMPL-023: Admin Center grants HCIS roles through the HCIS role-administration channel. */
  roleAdministration?: RoleAdministrationService;
  logger?: boolean;
  /** Test seam: write request logs to this stream instead of stdout. */
  logStream?: NodeJS.WritableStream;
  organizationDirectory?: Parameters<typeof registerOrganizationDirectoryRoutes>[1];
  /** HUB-IMPL-030: absent keeps the basic-access screens and routes out of the Admin Center. */
  aksesDasar?: Parameters<typeof registerPlatformAdminRoutes>[1]["aksesDasar"];
  kirim?: Pick<KirimModule, "register">;
  /** KERJA-IMPL-001 §11: absent when KERJA_ENABLED is not true. */
  kerja?: Pick<KerjaModule, "register">;
  /** SEK-IMPL-001 §10: absent when SEKRETARIAT_ENABLED is not true. */
  sekretariat?: Pick<SekretariatModule, "register">;
  /** QURAN-IMPL-001 §14: absent when QURAN_ENABLED is not true. */
  quran?: Pick<QuranModule, "register">;
  /** ORGAN-IMPL-001 §12: absent when PORTAL_ORGAN_ENABLED is not true. */
  organPortal?: Pick<OrganPortalModule, "register">;
  /** HUB-IMPL-022: source of POST /internal/v1/application-access/launcher (same rows as /api/workspace). */
  launcher?: { applications: HubWorkspaceApplicationSource; hubOrigin?: string };
  /**
   * ORGAN-IMPL-003: source of POST /internal/v1/organ-membership/check, the membership fact an
   * application asks before applying its own "an organ member may read the summary" rule.
   */
  organMembershipFact?: (identity: { issuer: string; subject: string }) => Promise<{ organ: string } | null>;
}) {
  const app = Fastify({ logger: input.logger || input.logStream ? {
    ...(input.logStream ? { stream: input.logStream } : {}),
    serializers: {
      req(request) {
        return { method: request.method, url: safeLogUrl(request.url) };
      },
    },
  } : false });

  if (input.organizationDirectory) registerOrganizationDirectoryRoutes(app, input.organizationDirectory);
  // KIRIM-IMPL-001 §11: KIRIM_ENABLED=false means the module is not passed and no route exists.
  if (input.kirim) input.kirim.register(app);
  if (input.kerja) input.kerja.register(app);
  // SEK-IMPL-001: SEKRETARIAT_ENABLED=false means the module is not passed and no route exists.
  if (input.sekretariat) input.sekretariat.register(app);
  // QURAN-IMPL-001 §14: QURAN_ENABLED=false means the module is not passed and no route exists.
  if (input.quran) input.quran.register(app);
  if (input.organPortal) input.organPortal.register(app);

  app.get("/health", async () => ({ status: "ok" }));

  if (input.staffActivationInvite) registerHcisInviteRoute(app, input.staffActivationInvite);
  if (input.staffActivation) registerStaffActivationRoutes(app, input.staffActivation);

  /** One machine-token check for every Application Access internal route; false means already answered. */
  async function machineAuthorized(request: FastifyRequest, reply: FastifyReply): Promise<boolean> {
    const token = readBearerToken(request.headers.authorization);
    if (!token) {
      await reply.code(401).send({ error: "UNAUTHENTICATED" });
      return false;
    }

    try {
      await input.verifyMachineToken(token);
      return true;
    } catch (error) {
      if (error instanceof MachineAuthError) {
        const status = error.code === "FORBIDDEN_CLIENT" ? 403 : 401;
        await reply.code(status).send({ error: error.code });
        return false;
      }
      throw error;
    }
  }

  app.post("/internal/v1/application-access/check", async (request, reply) => {
    if (!(await machineAuthorized(request, reply))) return reply;

    const parsed = checkBodySchema.safeParse(request.body);
    if (!parsed.success) {
      // Paths and issue codes only: an identity body can carry personal data, so the
      // submitted values go neither into the answer nor into the log.
      request.log.warn(
        { category: "internal_invalid_request", issues: invalidRequestIssues(parsed.error) },
        "application access check body rejected",
      );
      return reply.code(400).send({ error: "INVALID_REQUEST", fields: invalidRequestFields(parsed.error) });
    }

    const decision = await input.accessService.checkAccess(
      parsed.data.identity,
      parsed.data.applicationKey,
    );
    return reply.code(200).send(decision);
  });

  const organMembershipFact = input.organMembershipFact;
  if (organMembershipFact) {
    // ORGAN-IMPL-003: whether an identity holds an effective Organ Yayasan membership today. A fact,
    // not a permission: each application decides what an organ member may do there.
    app.post("/internal/v1/organ-membership/check", async (request, reply) => {
      reply.header("Cache-Control", "no-store");
      if (!(await machineAuthorized(request, reply))) return reply;

      const parsed = launcherBodySchema.safeParse(request.body);
      if (!parsed.success) {
        request.log.warn(
          { category: "internal_invalid_request", issues: invalidRequestIssues(parsed.error) },
          "organ membership check body rejected",
        );
        return reply.code(400).send({ error: "INVALID_REQUEST", fields: invalidRequestFields(parsed.error) });
      }

      const membership = await organMembershipFact(parsed.data.identity);
      return reply.code(200).send(membership ? { member: true, organ: membership.organ } : { member: false, organ: null });
    });
  }

  const launcher = input.launcher;
  if (launcher) {
    // HUB-IMPL-022: the header launcher list for one staff identity, asked server-to-server by an app.
    app.post("/internal/v1/application-access/launcher", async (request, reply) => {
      reply.header("Cache-Control", "no-store");
      if (!(await machineAuthorized(request, reply))) return reply;

      const parsed = launcherBodySchema.safeParse(request.body);
      if (!parsed.success) {
        // Paths and issue codes only, as on /check: identity values stay out of answer and log.
        request.log.warn(
          { category: "internal_invalid_request", issues: invalidRequestIssues(parsed.error) },
          "application launcher body rejected",
        );
        return reply.code(400).send({ error: "INVALID_REQUEST", fields: invalidRequestFields(parsed.error) });
      }

      // An unknown identity has no grants, so it gets an empty list rather than an error.
      const applications = await listLauncherApplications(launcher.applications, parsed.data.identity, launcher.hubOrigin);
      return reply.code(200).send({ applications });
    });
  }

  if (input.hubAuth) {
    if (!input.hubRedirectUri) {
      throw new Error("hubRedirectUri is required when Hub auth routes are enabled");
    }
    registerHubAuthRoutes(
      app,
      input.hubAuth,
      input.hubRedirectUri,
      input.identityDirectory,
      input.accountSelfService,
      // HUB-IMPL-027: present only when the identity-management principal is configured.
      input.staffActivation
        ? {
            status: (subject) => input.staffActivation!.service.accountContacts(subject),
            verifyEmail: (subject, body) => input.staffActivation!.service.verifyEmailFromAccount(subject, body),
          }
        : undefined,
    );

    if (input.hubLogoutTokenVerifier) {
      const hubAuth = input.hubAuth;
      registerBackchannelLogoutRoute(app, {
        path: HUB_BACKCHANNEL_LOGOUT_PATH,
        client: "hub",
        verify: input.hubLogoutTokenVerifier,
        revoke: (sid) => hubAuth.revokeOidcSession(sid),
      });
    }
  }

  if (input.hubAuth && input.platformAdmin && input.adminApplicationRegistry) {
    registerPlatformAdminRoutes(app, {
      hubAuth: input.hubAuth,
      platformAdmin: input.platformAdmin,
      applicationRegistry: input.adminApplicationRegistry,
      ...(input.adminAllowedOrigin ? { allowedOrigin: input.adminAllowedOrigin } : {}),
      ...(input.adminApplicationAccess ? { applicationAccess: input.adminApplicationAccess } : {}),
      ...(input.identityDirectory ? { identityDirectory: input.identityDirectory } : {}),
      ...(input.aksesDasar ? { aksesDasar: input.aksesDasar } : {}),
      capabilities: {
        hcisRoleAdministration: Boolean(input.roleAdministration?.configured && input.identityDirectory),
        platformAdministrators: Boolean(input.platformAdministrators && input.identityDirectory),
      },
    });
  }

  if (input.hubAuth && input.platformAdministrators && input.identityDirectory) {
    registerPlatformAdministratorRoutes(app, {
      hubAuth: input.hubAuth,
      service: input.platformAdministrators,
      identityDirectory: input.identityDirectory,
      ...(input.adminAllowedOrigin ? { allowedOrigin: input.adminAllowedOrigin } : {}),
    });
  }

  if (input.hubAuth && input.platformAdmin && input.staffLifecycle) {
    registerStaffLifecycleRoutes(app, {
      hubAuth: input.hubAuth,
      platformAdmin: input.platformAdmin,
      service: input.staffLifecycle,
      ...(input.staffMail ? { mail: input.staffMail } : {}),
      ...(input.adminAllowedOrigin ? { allowedOrigin: input.adminAllowedOrigin } : {}),
    });
  }

  if (input.hubAuth && input.platformAdmin && input.roleAdministration && input.identityDirectory) {
    registerRoleAdministrationRoutes(app, {
      hubAuth: input.hubAuth,
      platformAdmin: input.platformAdmin,
      service: input.roleAdministration,
      identityDirectory: input.identityDirectory,
      ...(input.adminAllowedOrigin ? { allowedOrigin: input.adminAllowedOrigin } : {}),
    });
  }

  if (input.hubAuth && input.governance) {
    registerGovernanceRoutes(app, { hubAuth: input.hubAuth, service: input.governance });
  }

  if (input.hubAuth && input.platformAdmin && input.organMemberships) {
    registerOrganMembershipRoutes(app, {
      hubAuth: input.hubAuth,
      platformAdmin: input.platformAdmin,
      service: input.organMemberships,
      ...(input.adminAllowedOrigin ? { allowedOrigin: input.adminAllowedOrigin } : {}),
    });
  }

  return app;
}

/**
 * Request logs never carry a query string for Kirim SQ routes (KIRIM-IMPL-001 §10); bodies and
 * headers are not logged by the serializer at all.
 */
export function safeLogUrl(url: string): string {
  if (url.startsWith(DIRECTORY_PREFIX)) return DIRECTORY_PREFIX;
  if (url.startsWith(KIRIM_INTERNAL_PREFIX) || url.startsWith(KIRIM_ADMIN_PREFIX)) return url.split("?", 1)[0] ?? url;
  // KERJA-IMPL-001 §10 nomor 5: a search query is card content, so it never reaches the log.
  if (url.startsWith(`${KERJA_PREFIX}/`) || url.startsWith(KERJA_ADMIN_PREFIX)) return url.split("?", 1)[0] ?? url;
  // SEK-IMPL-001 §9: letter and e-mail content never reaches the log; queries carry filters only.
  if (url.startsWith(`${SEKRETARIAT_PREFIX}/`) || url.startsWith(SEKRETARIAT_ADMIN_PREFIX) || url.startsWith(SEKRETARIAT_INTERNAL_PREFIX)) {
    return url.split("?", 1)[0] ?? url;
  }
  // QURAN-IMPL-001 §10: an ayah key, a page number and `at=` are a person's reading record. From
  // Q3 the page number is a path segment, not a query parameter — `/quran/v1/pages/045` says what
  // someone is reading just as plainly as `?page=45` would — so the path is cut back to the route
  // itself as well as the query being dropped.
  if (url.startsWith(`${QURAN_PREFIX}/`) || url.startsWith(QURAN_ADMIN_PREFIX)) {
    const path = url.split("?", 1)[0] ?? url;
    const parts = path.split("/");
    return parts.length > 4 ? parts.slice(0, 4).join("/") : path;
  }
  return url;
}
