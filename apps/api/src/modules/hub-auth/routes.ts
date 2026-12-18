import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

import {
  AccountSelfServiceError,
  type KeycloakAccountSelfService,
} from "../account-self-service/client.js";
import type { IdentityDirectory } from "../identity-directory/client.js";
import { IdentityDirectoryError } from "../identity-directory/client.js";
import type { HubOidcAction } from "./oidc-provider.js";
import type { HubRequestContext } from "./repository.js";
import {
  HubAuthError,
  HubGateSilentRefusal,
  hubRequestCookies,
  oidcCallbackRefusalCode,
  type HubAuthRuntime,
} from "./service.js";

const ACCOUNT_ACTIONS = {
  password: "UPDATE_PASSWORD",
  totp: "CONFIGURE_TOTP",
  "recovery-codes": "CONFIGURE_RECOVERY_AUTHN_CODES",
} as const satisfies Record<string, HubOidcAction>;

const profileUpdateSchema = z
  .object({
    fields: z.record(z.string().min(1).max(120), z.array(z.string().max(1000)).max(20)),
  })
  .strict();

function requestContext(request: FastifyRequest): HubRequestContext {
  return {
    ipAddress: request.ip || null,
    userAgent: request.headers["user-agent"]?.slice(0, 500) ?? null,
  };
}

function normalizedIssuer(value: string): string {
  return value.replace(/\/$/, "");
}

function requireSameOrigin(request: FastifyRequest, allowedOrigin: string): boolean {
  return request.headers.origin === allowedOrigin;
}

function sendAccountError(reply: FastifyReply, error: unknown) {
  if (error instanceof HubAuthError) {
    return reply.status(error.statusCode).send({ error: error.code });
  }
  if (error instanceof AccountSelfServiceError) {
    return reply.status(error.statusCode).send({ error: error.code });
  }
  throw error;
}

function securityState(credentials: Array<{ type: string; credentials: unknown[] }>) {
  const configured = (matcher: (type: string) => boolean) =>
    credentials.some((item) => matcher(item.type) && item.credentials.length > 0);
  return {
    totpConfigured: configured((type) => type === "otp" || type.includes("totp")),
    recoveryCodesConfigured: configured((type) => type.includes("recovery")),
  };
}

export function registerHubAuthRoutes(
  app: FastifyInstance,
  hubAuth: HubAuthRuntime,
  redirectUri: string,
  identityDirectory?: IdentityDirectory,
  accountSelfService?: KeycloakAccountSelfService,
  /** HUB-IMPL-027: the two contacts and their verification, held by Hub beside Keycloak. */
  staffContacts?: {
    status: (subject: string) => Promise<{ whatsappVerified: boolean; pendingEmail: string | null }>;
    verifyEmail: (subject: string, body: unknown) => Promise<{ sent: true }>;
  },
) {
  const allowedOrigin = new URL(redirectUri).origin;

  // HUB-IMPL-025 §4.1: two parameters and no others. `periksa=1` runs the round trip as a silent
  // `prompt=none` check; nothing here ends a session.
  app.get<{ Querystring: { returnTo?: string; periksa?: string } }>("/auth/oidc/start", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const returnPath = request.query.returnTo === "account" ? "/account" : "/";
    const silent = request.query.periksa === "1";
    const cookies = hubRequestCookies(request);
    try {
      let replaceSession = false;
      // A silent check replaces whatever session is there, so it must not also be bound to the
      // account that session belongs to.
      if (returnPath === "/account" && !silent) {
        try {
          await hubAuth.getSession(cookies);
          replaceSession = true;
        } catch (error) {
          if (!(error instanceof HubAuthError && error.statusCode === 401)) {
            throw error;
          }
        }
      }
      const result = await hubAuth.beginLogin({
        returnPath,
        // HUB-IMPL-025 §4.3: the silent check records the gate it is leaving with, so the loop
        // guard covers this gate and no later one.
        cookies,
        ...(replaceSession ? { replaceSession: cookies } : {}),
        ...(silent ? { silent: true } : {}),
      });
      reply.raw.setHeader("Set-Cookie", result.setCookies);
      return reply.redirect(result.authorizationUrl.href);
    } catch {
      return reply.redirect(
        returnPath === "/account"
          ? "/account?authError=identity_unavailable"
          : "/?authError=identity_unavailable",
      );
    }
  });

  app.get<{ Params: { action: string } }>("/auth/oidc/action/:action", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const action = ACCOUNT_ACTIONS[request.params.action as keyof typeof ACCOUNT_ACTIONS];
    if (!action) {
      return reply.status(404).send({ error: "ACCOUNT_ACTION_NOT_FOUND" });
    }

    const cookies = hubRequestCookies(request);
    try {
      await hubAuth.getSession(cookies);
      const result = await hubAuth.beginLogin({ action, returnPath: "/account", replaceSession: cookies });
      reply.raw.setHeader("Set-Cookie", result.setCookies);
      return reply.redirect(result.authorizationUrl.href);
    } catch (error) {
      if (error instanceof HubAuthError) {
        return reply.status(error.statusCode).send({ error: error.code });
      }
      return reply.redirect("/account?authError=identity_unavailable");
    }
  });

  app.get("/auth/callback", { logLevel: "silent" }, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const callbackUrl = new URL(request.url, allowedOrigin);
    const accountAction = callbackUrl.searchParams.has("kc_action");

    try {
      const result = await hubAuth.completeLogin(
        callbackUrl,
        hubRequestCookies(request),
        requestContext(request),
      );
      reply.raw.setHeader("Set-Cookie", result.setCookies);
      return reply.redirect(result.returnPath);
    } catch (error) {
      // HUB-IMPL-025 §4.2 step 3: no SSO session to borrow. Nothing is shown — the person goes
      // straight on to the ordinary sign-in, aimed at the same place.
      if (error instanceof HubGateSilentRefusal) {
        reply.raw.setHeader("Set-Cookie", error.clearCookies);
        return reply.redirect(
          error.returnPath === "/account"
            ? "/api/auth/oidc/start?returnTo=account"
            : "/api/auth/oidc/start",
        );
      }
      app.log.warn({ event: "oidc_callback_refused", client: "hub", code: oidcCallbackRefusalCode(error) }, "OIDC callback refused");
      reply.header("Set-Cookie", hubAuth.clearTransactionCookie());
      const returnPath =
        error instanceof HubAuthError && error.returnPath
          ? error.returnPath
          : accountAction
            ? "/account"
            : "/";
      return reply.redirect(
        returnPath === "/account"
          ? "/account?authError=oidc_failed"
          : "/?authError=oidc_failed",
      );
    }
  });

  app.get("/workspace", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const cookies = hubRequestCookies(request);
    try {
      return reply.send(await hubAuth.getWorkspace(cookies));
    } catch (error) {
      if (error instanceof HubAuthError) {
        return reply.status(error.statusCode).send({ error: error.code });
      }
      throw error;
    }
  });

  app.get("/account", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const cookies = hubRequestCookies(request);
    try {
      const [session, workspace] = await Promise.all([
        hubAuth.getSession(cookies),
        hubAuth.getWorkspace(cookies),
      ]);

      let profile = {
        displayName: session.displayName,
        username: session.username,
        email: session.email,
        emailVerified: session.emailVerified,
        fields: [] as Array<{
          name: string;
          label: string;
          required: boolean;
          readOnly: boolean;
          multivalued: boolean;
          values: string[];
          requiredAction: "UPDATE_EMAIL" | null;
        }>,
        supportedLocales: [] as string[],
      };
      let security = {
        totpConfigured: null as boolean | null,
        recoveryCodesConfigured: null as boolean | null,
      };

      if (identityDirectory) {
        try {
          const identity = await identityDirectory.inspect(session.subject);
          if (
            identity &&
            normalizedIssuer(identity.identity.issuer) === normalizedIssuer(session.issuer)
          ) {
            profile = {
              displayName: identity.displayName,
              username: identity.username,
              email: identity.email,
              emailVerified: identity.emailVerified,
              fields: profile.fields,
              supportedLocales: profile.supportedLocales,
            };
            security = identity.security;
          }
        } catch (error) {
          request.log.warn(
            {
              event: "account.identity_directory.unavailable",
              errorType: error instanceof IdentityDirectoryError ? "IdentityDirectoryError" : "UnknownError",
            },
            "Native account is using session profile fallback",
          );
        }
      }

      let management:
        | {
            available: true;
            reauthRequired: false;
            credentials: Awaited<ReturnType<KeycloakAccountSelfService["snapshot"]>>["credentials"];
            devices: Awaited<ReturnType<KeycloakAccountSelfService["snapshot"]>>["devices"];
            applications: Awaited<ReturnType<KeycloakAccountSelfService["snapshot"]>>["applications"];
            linkedAccounts: Awaited<ReturnType<KeycloakAccountSelfService["snapshot"]>>["linkedAccounts"];
            availableAccountLinks: Awaited<ReturnType<KeycloakAccountSelfService["snapshot"]>>["availableAccountLinks"];
            groups: Awaited<ReturnType<KeycloakAccountSelfService["snapshot"]>>["groups"];
          }
        | {
            available: false;
            reauthRequired: boolean;
            credentials: [];
            devices: [];
            applications: [];
            linkedAccounts: [];
            availableAccountLinks: [];
            groups: [];
          } = {
        available: false,
        reauthRequired: false,
        credentials: [],
        devices: [],
        applications: [],
        linkedAccounts: [],
        availableAccountLinks: [],
        groups: [],
      };

      if (accountSelfService) {
        try {
          const delegated = await hubAuth.getAccountAccess(cookies);
          const snapshot = await accountSelfService.snapshot(delegated.accessToken);
          profile = snapshot.profile;
          security = securityState(snapshot.credentials);
          management = {
            available: true,
            reauthRequired: false,
            credentials: snapshot.credentials,
            devices: snapshot.devices,
            applications: snapshot.applications,
            linkedAccounts: snapshot.linkedAccounts,
            availableAccountLinks: snapshot.availableAccountLinks,
            groups: snapshot.groups,
          };
        } catch (error) {
          const reauthRequired =
            error instanceof HubAuthError && error.code === "ACCOUNT_REAUTH_REQUIRED" ||
            error instanceof AccountSelfServiceError && error.code === "ACCOUNT_REAUTH_REQUIRED";
          request.log.warn(
            {
              event: "account.self_service.delegation_unavailable",
              reauthRequired,
            },
            "Native account management is using safe read-only fallback",
          );
          management = {
            available: false,
            reauthRequired,
            credentials: [],
            devices: [],
            applications: [],
            linkedAccounts: [],
            availableAccountLinks: [],
            groups: [],
          };
        }
      }

      // HUB-IMPL-027: WhatsApp and e-mail are verified separately. Keycloak knows only the
      // e-mail; whether the WhatsApp number was proved is Hub's own record, so both are read
      // here and answered together. A failure leaves the pair absent rather than wrong.
      let contacts: { whatsappVerified: boolean; pendingEmail: string | null } | null = null;
      if (staffContacts) {
        try {
          contacts = await staffContacts.status(session.subject);
        } catch {
          request.log.warn(
            { event: "account.contacts.unavailable" },
            "Account page is answering without contact verification",
          );
        }
      }

      return reply.send({
        profile,
        security,
        applications: workspace.applications,
        management,
        contacts,
      });
    } catch (error) {
      if (error instanceof HubAuthError) {
        return reply.status(error.statusCode).send({ error: error.code });
      }
      throw error;
    }
  });

  /**
   * HUB-IMPL-027: the employee's own request to prove their e-mail address. Same-origin and a live
   * session only; the address is theirs to set, and nothing here can change a password.
   */
  if (staffContacts) {
    app.post("/account/contacts/email", async (request, reply) => {
      reply.header("Cache-Control", "no-store");
      if (!requireSameOrigin(request, allowedOrigin)) {
        return reply.status(403).send({ error: "ACCOUNT_ORIGIN_FORBIDDEN" });
      }
      try {
        const session = await hubAuth.getSession(hubRequestCookies(request));
        return reply.send(await staffContacts.verifyEmail(session.subject, request.body));
      } catch (error) {
        if (error instanceof Error && error.name === "ZodError") {
          return reply.status(400).send({ error: "INVALID_REQUEST" });
        }
        if (error instanceof Error && "statusCode" in error && "code" in error) {
          const refusal = error as { statusCode: number; code: string };
          return reply.status(refusal.statusCode).send({ error: refusal.code });
        }
        return sendAccountError(reply, error);
      }
    });
  }

  app.post("/account/profile", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    if (!requireSameOrigin(request, allowedOrigin)) {
      return reply.status(403).send({ error: "ACCOUNT_ORIGIN_FORBIDDEN" });
    }
    const parsed = profileUpdateSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "INVALID_REQUEST" });
    }
    if (!accountSelfService) {
      return reply.status(503).send({ error: "ACCOUNT_MANAGEMENT_UNAVAILABLE" });
    }
    const cookies = hubRequestCookies(request);
    try {
      const delegated = await hubAuth.getAccountAccess(cookies);
      await accountSelfService.updateProfile(delegated.accessToken, parsed.data.fields);
      return reply.send({ updated: true });
    } catch (error) {
      return sendAccountError(reply, error);
    }
  });

  app.post<{ Params: { fieldName: string } }>("/account/profile/:fieldName/action", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    if (!requireSameOrigin(request, allowedOrigin)) {
      return reply.status(403).send({ error: "ACCOUNT_ORIGIN_FORBIDDEN" });
    }
    if (!accountSelfService) {
      return reply.status(503).send({ error: "ACCOUNT_MANAGEMENT_UNAVAILABLE" });
    }
    const cookies = hubRequestCookies(request);
    try {
      const delegated = await hubAuth.getAccountAccess(cookies);
      const action = await accountSelfService.resolveProfileAction(
        delegated.accessToken,
        request.params.fieldName,
      );
      const login = await hubAuth.beginLogin({ action, returnPath: "/account", replaceSession: cookies });
      reply.raw.setHeader("Set-Cookie", login.setCookies);
      return reply.send({ authorizationUrl: login.authorizationUrl.href });
    } catch (error) {
      return sendAccountError(reply, error);
    }
  });

  app.delete<{ Params: { sessionId: string } }>("/account/sessions/:sessionId", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    if (!requireSameOrigin(request, allowedOrigin)) {
      return reply.status(403).send({ error: "ACCOUNT_ORIGIN_FORBIDDEN" });
    }
    if (!accountSelfService) {
      return reply.status(503).send({ error: "ACCOUNT_MANAGEMENT_UNAVAILABLE" });
    }
    const cookies = hubRequestCookies(request);
    try {
      const delegated = await hubAuth.getAccountAccess(cookies);
      await accountSelfService.logoutSession(delegated.accessToken, request.params.sessionId);
      return reply.send({ updated: true });
    } catch (error) {
      return sendAccountError(reply, error);
    }
  });

  app.delete("/account/sessions", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    if (!requireSameOrigin(request, allowedOrigin)) {
      return reply.status(403).send({ error: "ACCOUNT_ORIGIN_FORBIDDEN" });
    }
    if (!accountSelfService) {
      return reply.status(503).send({ error: "ACCOUNT_MANAGEMENT_UNAVAILABLE" });
    }
    const cookies = hubRequestCookies(request);
    try {
      const delegated = await hubAuth.getAccountAccess(cookies);
      await accountSelfService.logoutOtherSessions(delegated.accessToken);
      return reply.send({ updated: true });
    } catch (error) {
      return sendAccountError(reply, error);
    }
  });

  app.delete<{ Params: { clientId: string } }>("/account/applications/:clientId/consent", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    if (!requireSameOrigin(request, allowedOrigin)) {
      return reply.status(403).send({ error: "ACCOUNT_ORIGIN_FORBIDDEN" });
    }
    if (!accountSelfService) {
      return reply.status(503).send({ error: "ACCOUNT_MANAGEMENT_UNAVAILABLE" });
    }
    const cookies = hubRequestCookies(request);
    try {
      const delegated = await hubAuth.getAccountAccess(cookies);
      await accountSelfService.revokeConsent(delegated.accessToken, request.params.clientId);
      return reply.send({ updated: true });
    } catch (error) {
      return sendAccountError(reply, error);
    }
  });

  app.delete<{ Params: { providerAlias: string } }>("/account/linked-accounts/:providerAlias", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    if (!requireSameOrigin(request, allowedOrigin)) {
      return reply.status(403).send({ error: "ACCOUNT_ORIGIN_FORBIDDEN" });
    }
    if (!accountSelfService) {
      return reply.status(503).send({ error: "ACCOUNT_MANAGEMENT_UNAVAILABLE" });
    }
    const cookies = hubRequestCookies(request);
    try {
      const delegated = await hubAuth.getAccountAccess(cookies);
      await accountSelfService.unlinkAccount(delegated.accessToken, request.params.providerAlias);
      return reply.send({ updated: true });
    } catch (error) {
      return sendAccountError(reply, error);
    }
  });

  app.post<{ Params: { providerAlias: string } }>("/account/linked-accounts/:providerAlias/link", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    if (!requireSameOrigin(request, allowedOrigin)) {
      return reply.status(403).send({ error: "ACCOUNT_ORIGIN_FORBIDDEN" });
    }
    if (!accountSelfService) {
      return reply.status(503).send({ error: "ACCOUNT_MANAGEMENT_UNAVAILABLE" });
    }
    const cookies = hubRequestCookies(request);
    try {
      const delegated = await hubAuth.getAccountAccess(cookies);
      const action = await accountSelfService.resolveLinkAction(
        delegated.accessToken,
        request.params.providerAlias,
      );
      const login = await hubAuth.beginLogin({ action, returnPath: "/account", replaceSession: cookies });
      reply.raw.setHeader("Set-Cookie", login.setCookies);
      return reply.send({ authorizationUrl: login.authorizationUrl.href });
    } catch (error) {
      return sendAccountError(reply, error);
    }
  });

  app.post<{
    Params: { credentialType: string; operation: "create" | "update" };
  }>("/account/credentials/:credentialType/:operation", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    if (!requireSameOrigin(request, allowedOrigin)) {
      return reply.status(403).send({ error: "ACCOUNT_ORIGIN_FORBIDDEN" });
    }
    if (
      request.params.operation !== "create" &&
      request.params.operation !== "update"
    ) {
      return reply.status(404).send({ error: "CREDENTIAL_ACTION_NOT_FOUND" });
    }
    if (!accountSelfService) {
      return reply.status(503).send({ error: "ACCOUNT_MANAGEMENT_UNAVAILABLE" });
    }
    const cookies = hubRequestCookies(request);
    try {
      const delegated = await hubAuth.getAccountAccess(cookies);
      const action = await accountSelfService.resolveCredentialAction(
        delegated.accessToken,
        {
          type: request.params.credentialType,
          operation: request.params.operation,
        },
      );
      const login = await hubAuth.beginLogin({ action, returnPath: "/account", replaceSession: cookies });
      reply.raw.setHeader("Set-Cookie", login.setCookies);
      return reply.send({ authorizationUrl: login.authorizationUrl.href });
    } catch (error) {
      return sendAccountError(reply, error);
    }
  });

  app.post<{ Params: { credentialId: string } }>("/account/credentials/:credentialId/delete", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    if (!requireSameOrigin(request, allowedOrigin)) {
      return reply.status(403).send({ error: "ACCOUNT_ORIGIN_FORBIDDEN" });
    }
    if (!accountSelfService) {
      return reply.status(503).send({ error: "ACCOUNT_MANAGEMENT_UNAVAILABLE" });
    }
    const cookies = hubRequestCookies(request);
    try {
      const delegated = await hubAuth.getAccountAccess(cookies);
      const action = await accountSelfService.resolveDeleteCredentialAction(
        delegated.accessToken,
        request.params.credentialId,
      );
      const login = await hubAuth.beginLogin({ action, returnPath: "/account", replaceSession: cookies });
      reply.raw.setHeader("Set-Cookie", login.setCookies);
      return reply.send({ authorizationUrl: login.authorizationUrl.href });
    } catch (error) {
      return sendAccountError(reply, error);
    }
  });

  app.post("/auth/logout", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const cookies = hubRequestCookies(request);
    const result = await hubAuth.logout(cookies, requestContext(request));
    reply.raw.setHeader("Set-Cookie", result.clearCookies);
    return reply.send({ logoutUrl: result.logoutUrl?.href ?? null });
  });
}
