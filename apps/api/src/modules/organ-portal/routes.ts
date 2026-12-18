import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

import { applicationKeySchema } from "../application-access/service.js";
import type { IdentityRef } from "../application-access/types.js";
import { employeeListQuerySchema } from "../governance/employee-list.js";
import {
  GovernanceApplicationRefusedError,
  GovernanceForbiddenError,
  GovernanceNotFoundError,
  GovernanceUnavailableError,
  type GovernanceService,
} from "../governance/service.js";
import { registerAccountMismatchRoutes, sendAccountMismatch, sendEntry } from "../hub-auth/entry-routes.js";
import { HubAuthError, oidcCallbackRefusalCode, readCookie, type HubAuthRuntime } from "../hub-auth/service.js";
import {
  DecisionApplicationUnknownError,
  DecisionNotSentError,
  DecisionRefusedError,
  DecisionUnavailableError,
  StepUpRequiredError,
  STEP_UP_MAX_AGE_SECONDS,
  type OrganDecisionService,
} from "../organ-decisions/service.js";
import { decisionCommandSchema } from "../organ-decisions/contract.js";
import type { Organ } from "../organ-membership/repository.js";

export const ORGAN_SESSION_COOKIE_NAME = "sq_organ_session";
export const ORGAN_OIDC_TRANSACTION_COOKIE_NAME = "sq_organ_oidc_tx";

/** ADR-0012 D4 (`DRAFT` T-3): the level TOTP reaches. A trusted device does not reach it. */
export const ORGAN_STEP_UP_ACR = "2";

export interface OrganGate {
  access: { checkAccess(identity: IdentityRef, applicationKey: string): Promise<{ allowed: boolean }> };
  memberships: { getEffective(identity: IdentityRef): Promise<{ organ: Organ; positionLabel: string | null } | null> };
  applicationKey: string;
}

class OrganPortalError extends Error {
  constructor(readonly statusCode: number, readonly code: string) {
    super(code);
  }
}

/**
 * ORGAN-IMPL-001 §1.2: an effective member with active Application Access to the portal. Checked
 * at the callback and again on every request, so a membership that ends mid-session stops at
 * once. Any failure of either source is a refusal.
 */
async function admit(gate: OrganGate, identity: IdentityRef) {
  const access = await gate.access.checkAccess(identity, gate.applicationKey).catch(() => ({ allowed: false }));
  if (!access.allowed) throw new OrganPortalError(403, "organ_access_denied");
  const membership = await gate.memberships.getEffective(identity).catch(() => null);
  if (!membership) throw new OrganPortalError(403, "organ_membership_required");
  return membership;
}

function hostConstraint(publicOrigin: string) {
  const origin = new URL(publicOrigin);
  return { host: new RegExp(`^${origin.hostname.replace(/\./g, "\\.")}(:\\d+)?$`) };
}

function context(request: FastifyRequest) {
  return { ipAddress: request.ip || null, userAgent: request.headers["user-agent"]?.slice(0, 500) ?? null };
}

/**
 * §1.1, as Kirim D-1 and Kerja: the `sq-organ` client reuses the Hub auth code with its own
 * host-only cookies, and these routes match only the `organ.` host. The session is bound to the
 * client (§1.2), so a Hub session cookie under this name is refused.
 */
export function registerOrganAuthRoutes(
  app: FastifyInstance,
  input: { auth: HubAuthRuntime; publicOrigin: string; gate: OrganGate; hubOrigin?: string },
) {
  const constraints = hostConstraint(input.publicOrigin);

  // HUB-IMPL-025 §5.2: the "Akun berbeda" screen's API on this host.
  registerAccountMismatchRoutes(app, {
    auth: input.auth,
    publicOrigin: input.publicOrigin,
    applicationName: "Portal Organ",
    sessionCookieName: ORGAN_SESSION_COOKIE_NAME,
    ...(input.hubOrigin ? { hubOrigin: input.hubOrigin } : {}),
    constraints,
  });

  app.get("/auth/oidc/start", { constraints }, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    // §4.2 step 2: `?stepUp=1` asks the realm for the TOTP Level of Authentication and a
    // fresh authentication. The callback refuses anything less, so this cannot be used to
    // mint a step-up the member did not actually perform.
    const query = request.query as { stepUp?: unknown; akun?: unknown } | undefined;
    const stepUp = query?.stepUp === "1";
    const sessionToken = readCookie(request.headers.cookie, ORGAN_SESSION_COOKIE_NAME);
    try {
      if (!stepUp) {
        // HUB-IMPL-025 §4.2: `akun` from another application's launcher.
        return sendEntry(reply, await input.auth.beginEntry({
          akun: query?.akun,
          sessionToken,
          cookieHeader: request.headers.cookie,
          returnPath: "/",
        }));
      }
      // HUB-IMPL-025 §4.4 / ADR-0019 D7: a step-up starts only from a valid session and is bound
      // to its issuer and sub. Whoever else holds Keycloak's session cannot finish it and become
      // this portal's session; on success the session is replaced, not doubled.
      try {
        await input.auth.getSession(sessionToken);
      } catch (error) {
        if (error instanceof HubAuthError && error.statusCode === 401) return reply.redirect("/");
        throw error;
      }
      const result = await input.auth.beginLogin(
        undefined,
        "/",
        sessionToken,
        { acr: ORGAN_STEP_UP_ACR, maxAgeSeconds: STEP_UP_MAX_AGE_SECONDS },
      );
      reply.header("Set-Cookie", result.setCookie);
      return reply.redirect(result.authorizationUrl.href);
    } catch {
      return reply.redirect("/?authError=identity_unavailable");
    }
  });

  app.get("/auth/callback", { constraints, logLevel: "silent" }, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const query = request.url.includes("?") ? request.url.slice(request.url.indexOf("?")) : "";
    const callbackUrl = new URL(`/api/auth/callback${query}`, input.publicOrigin);
    let result;
    try {
      result = await input.auth.completeLogin(callbackUrl, readCookie(request.headers.cookie, ORGAN_OIDC_TRANSACTION_COOKIE_NAME), context(request));
    } catch (error) {
      const code = oidcCallbackRefusalCode(error);
      app.log.warn({ event: "oidc_callback_refused", client: "organ", code }, "OIDC callback refused");
      if (sendAccountMismatch(reply, error, input.auth.clearTransactionCookie())) return reply;
      reply.header("Set-Cookie", input.auth.clearTransactionCookie());
      // HUB-IMPL-005 Rev 2: a refused step-up has its own category. `oidc_failed` is retried once
      // automatically by the web entry, and that retry signs in at the ordinary level; a member
      // who did not prove the TOTP level must see why instead.
      // A step-up answered by another account (OIDC_IDENTITY_SWITCH_REJECTED: only the step-up binds
      // an identity here) is a failed step-up too, and the member's session is left as it was.
      return reply.redirect(
        code === "OIDC_STEP_UP_FAILED" || code === "OIDC_IDENTITY_SWITCH_REJECTED"
          ? "/?authError=organ_step_up_failed"
          : "/?authError=oidc_failed",
      );
    }

    // §1.2: no session for anyone the gate refuses. The new session is revoked at once.
    const sessionToken = readCookie(result.setCookies.map((cookie) => cookie.split(";")[0]).join("; "), ORGAN_SESSION_COOKIE_NAME);
    try {
      const session = await input.auth.getSession(sessionToken);
      await admit(input.gate, { issuer: session.issuer, subject: session.subject });
    } catch (error) {
      const ended = await input.auth.logout(sessionToken, context(request)).catch(() => null);
      reply.raw.setHeader("Set-Cookie", [ended?.clearCookie ?? "", input.auth.clearTransactionCookie()].filter(Boolean));
      const code = error instanceof OrganPortalError ? error.code : "oidc_failed";
      return reply.redirect(`/?authError=${code}`);
    }
    reply.raw.setHeader("Set-Cookie", result.setCookies);
    return reply.redirect("/");
  });

  app.post("/auth/logout", { constraints }, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    if (request.headers.origin !== input.publicOrigin) {
      return reply.status(403).send({ error: "origin_forbidden" });
    }
    const result = await input.auth.logout(readCookie(request.headers.cookie, ORGAN_SESSION_COOKIE_NAME), context(request));
    reply.header("Set-Cookie", result.clearCookie);
    return reply.send({ logoutUrl: result.logoutUrl?.href ?? null });
  });
}

/** §3, §4.1: the portal's browser API. Every route re-checks the gate before anything else. */
export function registerOrganRoutes(
  app: FastifyInstance,
  input: {
    auth: HubAuthRuntime;
    governance: GovernanceService;
    publicOrigin: string;
    gate: OrganGate;
    /** R2 only. Undefined while PORTAL_ORGAN_DECISIONS_ENABLED is off: no decision route exists. */
    decisions?: OrganDecisionService;
  },
) {
  const constraints = hostConstraint(input.publicOrigin);

  async function member(request: FastifyRequest) {
    const sessionToken = readCookie(request.headers.cookie, ORGAN_SESSION_COOKIE_NAME);
    let session;
    try {
      session = await input.auth.getSession(sessionToken);
    } catch (error) {
      if (error instanceof HubAuthError) throw new OrganPortalError(401, "unauthenticated");
      throw error;
    }
    const membership = await admit(input.gate, { issuer: session.issuer, subject: session.subject });
    return { session, sessionToken, membership };
  }

  app.get("/organ/session", { constraints }, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      const { session, membership } = await member(request);
      return reply.send({
        user: { displayName: session.displayName },
        membership: { organ: membership.organ, ...(membership.positionLabel ? { positionLabel: membership.positionLabel } : {}) },
        // R2: whether this portal can take the decision itself. While it is false the
        // Keputusan tab keeps linking to the owning application, exactly as in R1.
        capabilities: { decisions: Boolean(input.decisions) },
      });
    } catch (error) {
      return fail(reply, error);
    }
  });

  app.get("/organ/summaries", { constraints }, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      const { session, sessionToken } = await member(request);
      return reply.send(await input.governance.snapshot(session, sessionToken));
    } catch (error) {
      return fail(reply, error);
    }
  });

  // ORGAN-IMPL-001 §3.1 / HCIS ORG-014: the application's active-employee list, one page at a time,
  // fetched as the member and never cached. Only applications that publish one answer 200.
  app.get("/organ/applications/:applicationKey/employees", { constraints }, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      const params = z.object({ applicationKey: applicationKeySchema }).parse(request.params);
      const query = employeeListQuerySchema.parse(request.query);
      const { session, sessionToken } = await member(request);
      return reply.send(await input.governance.employees(session, sessionToken, params.applicationKey, query));
    } catch (error) {
      return fail(reply, error);
    }
  });

  // §4.2 R2: the member's own pending steps, from each application that takes decisions. The
  // step-up is checked before any token exchange, so a stale one costs nothing but a redirect.
  app.get("/organ/decisions", { constraints }, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    if (!input.decisions) return reply.status(404).send({ error: "not_found" });
    try {
      const { session, sessionToken } = await member(request);
      return reply.send(await input.decisions.list(session, sessionToken));
    } catch (error) {
      return fail(reply, error);
    }
  });

  // One decision, forwarded to the application that owns the rule. The portal decides nothing:
  // the answer below, including every refusal, is the application's own.
  app.post("/organ/decisions/:applicationKey/:stepId", { constraints }, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    if (!input.decisions) return reply.status(404).send({ error: "not_found" });
    if (request.headers.origin !== input.publicOrigin) {
      return reply.status(403).send({ error: "origin_forbidden" });
    }
    try {
      const params = z.object({
        applicationKey: applicationKeySchema,
        stepId: z.string().trim().min(1).max(255),
      }).parse(request.params);
      const command = decisionCommandSchema.parse(request.body);
      const { session, sessionToken } = await member(request);
      return reply.send(await input.decisions.decide(session, sessionToken, params.applicationKey, params.stepId, command));
    } catch (error) {
      return fail(reply, error);
    }
  });

  // Retry for one failed card; bypasses the in-memory cache for that application only.
  app.get("/organ/summaries/:applicationKey", { constraints }, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      const params = z.object({ applicationKey: applicationKeySchema }).parse(request.params);
      const { session, sessionToken } = await member(request);
      const snapshot = await input.governance.snapshot(session, sessionToken, { only: params.applicationKey });
      return reply.send({ card: snapshot.cards[0] ?? null, generatedAt: snapshot.generatedAt });
    } catch (error) {
      return fail(reply, error);
    }
  });
}

function fail(reply: FastifyReply, error: unknown) {
  if (error instanceof OrganPortalError) return reply.status(error.statusCode).send({ error: error.code });
  // R2: the browser turns this one into a step-up redirect; everything else it shows as is.
  if (error instanceof StepUpRequiredError) {
    return reply.status(error.statusCode).send({ error: error.code, stepUpPath: "/api/auth/oidc/start?stepUp=1" });
  }
  if (error instanceof DecisionApplicationUnknownError) return reply.status(404).send({ error: error.code });
  // Nothing was sent, so the browser may simply try again; the uncertain case must not.
  if (error instanceof DecisionNotSentError) return reply.status(503).send({ error: error.code });
  if (error instanceof DecisionUnavailableError) return reply.status(503).send({ error: error.code });
  if (error instanceof DecisionRefusedError) {
    return reply.status(error.statusCode).send({ error: error.code, ...(error.detail ? { message: error.detail } : {}) });
  }
  if (error instanceof HubAuthError) return reply.status(error.statusCode).send({ error: error.code });
  if (error instanceof GovernanceForbiddenError) return reply.status(403).send({ error: "organ_membership_required" });
  if (error instanceof GovernanceApplicationRefusedError) return reply.status(403).send({ error: "application_refused" });
  if (error instanceof GovernanceNotFoundError) return reply.status(404).send({ error: "not_found" });
  if (error instanceof GovernanceUnavailableError) return reply.status(503).send({ error: "GOVERNANCE_UNAVAILABLE" });
  if (error instanceof z.ZodError) return reply.status(400).send({ error: "INVALID_REQUEST" });
  return reply.status(503).send({ error: "GOVERNANCE_UNAVAILABLE" });
}
