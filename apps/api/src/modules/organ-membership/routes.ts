import { createHash } from "node:crypto";

import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";

import type { ActorRef } from "../application-access/types.js";
import {
  hubRequestCookies,
  type HubCookieRequest,
  HubAuthError,
  type HubAuthRuntime,
} from "../hub-auth/service.js";
import { IdentityDirectoryError } from "../identity-directory/client.js";
import { IdentityManagementError } from "../identity-management/client.js";
import {
  PlatformAdminAuthorizationError,
  type PlatformAdminService,
} from "../platform-admin/service.js";
import { OrganMembershipError, type OrganMembershipService } from "./service.js";

class OrganOriginError extends Error {
  readonly statusCode = 403;
  readonly code = "ADMIN_ORIGIN_FORBIDDEN";
}

const idParams = z.object({ id: z.string().trim().min(1).max(64) });

/**
 * HUB-IMPL-021 §1 "Organ Yayasan" in SQ Admin Center. Every route requires a Platform
 * Administrator whose session is newer than the latest admin grant; every mutation also
 * requires the exact Hub Origin and a reason, and the actor is derived server-side.
 */
export function registerOrganMembershipRoutes(
  app: FastifyInstance,
  input: {
    hubAuth: HubAuthRuntime;
    platformAdmin: Pick<PlatformAdminService, "authorize">;
    service: OrganMembershipService;
    allowedOrigin?: string;
  },
) {
  app.get("/admin/organ-memberships", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      await authorizeSession(request, input);
      const [overview, applications] = await Promise.all([
        input.service.overview(),
        input.service.formApplications(),
      ]);
      return reply.send({
        ...overview,
        applications,
        capabilities: {
          addNewIdentity: input.service.provisioningAvailable,
          endNewIdentity: input.service.pathBEndAvailable,
        },
      });
    } catch (error) {
      return sendOrganError(reply, error);
    }
  });

  // ORGAN-IMPL-002 §7: the admin dashboard's reminder card (counts only).
  app.get("/admin/organ-memberships/reminders", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      await authorizeSession(request, input);
      return reply.send(await input.service.termReminders());
    } catch (error) {
      return sendOrganError(reply, error);
    }
  });

  app.get("/admin/organ-memberships/:id", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      await authorizeSession(request, input);
      const params = idParams.parse(request.params);
      return reply.send(await input.service.detail(params.id));
    } catch (error) {
      return sendOrganError(reply, error);
    }
  });

  // ORGAN-IMPL-002 §3.2: read only, but carries an e-mail and a number, so same rules as a change.
  app.post("/admin/organ-memberships/lookup", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      const session = await authorizeSession(request, input);
      requireSameOrigin(request.headers.origin, input.allowedOrigin);
      return reply.send(await input.service.lookup(request.body, session));
    } catch (error) {
      return sendOrganError(reply, error);
    }
  });

  // ORGAN-IMPL-002 §3: the only way to add a member.
  app.post("/admin/organ-memberships", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      const session = await authorizeSession(request, input);
      requireSameOrigin(request.headers.origin, input.allowedOrigin);
      const result = await input.service.add(request.body, actorForSession(session), session);
      return reply.status(result.outcome === "succeeded" ? 201 : 200).send(result);
    } catch (error) {
      return sendOrganError(reply, error);
    }
  });

  app.post("/admin/organ-memberships/:id/change", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      const session = await authorizeSession(request, input);
      requireSameOrigin(request.headers.origin, input.allowedOrigin);
      const params = idParams.parse(request.params);
      return reply.send(await input.service.change(params.id, request.body, actorForSession(session), session));
    } catch (error) {
      return sendOrganError(reply, error);
    }
  });

  app.get("/admin/organ-memberships/:id/end-preview", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      await authorizeSession(request, input);
      const params = idParams.parse(request.params);
      return reply.send(await input.service.endPreview(params.id));
    } catch (error) {
      return sendOrganError(reply, error);
    }
  });

  app.post("/admin/organ-memberships/:id/end", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      const session = await authorizeSession(request, input);
      requireSameOrigin(request.headers.origin, input.allowedOrigin);
      const params = idParams.parse(request.params);
      return reply.send(await input.service.end(params.id, request.body, actorForSession(session), session));
    } catch (error) {
      return sendOrganError(reply, error);
    }
  });

  app.get("/admin/organ-memberships/:id/delete-preview", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      await authorizeSession(request, input);
      const params = idParams.parse(request.params);
      return reply.send(await input.service.deletePreview(params.id));
    } catch (error) {
      return sendOrganError(reply, error);
    }
  });

  // ORGAN-IMPL-002 §6: only for a membership never used; anything else is ended instead.
  app.delete("/admin/organ-memberships/:id", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      const session = await authorizeSession(request, input);
      requireSameOrigin(request.headers.origin, input.allowedOrigin);
      const params = idParams.parse(request.params);
      return reply.send(await input.service.remove(params.id, request.body, actorForSession(session), session));
    } catch (error) {
      return sendOrganError(reply, error);
    }
  });

  app.post("/admin/organ-memberships/:id/resend-activation", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      const session = await authorizeSession(request, input);
      requireSameOrigin(request.headers.origin, input.allowedOrigin);
      const params = idParams.parse(request.params);
      return reply.send(await input.service.resendActivation(params.id, request.body, actorForSession(session), session));
    } catch (error) {
      return sendOrganError(reply, error);
    }
  });
}

async function authorizeSession(
  request: HubCookieRequest,
  input: { hubAuth: HubAuthRuntime; platformAdmin: Pick<PlatformAdminService, "authorize"> },
) {
  // HUB-IMPL-025 §4.3: the whole request, so a gate revocation is audited with its address.
  const session = await input.hubAuth.getSession(hubRequestCookies(request));
  await input.platformAdmin.authorize(session);
  return session;
}

function requireSameOrigin(origin: string | undefined, allowedOrigin: string | undefined) {
  if (!allowedOrigin || origin !== allowedOrigin) throw new OrganOriginError();
}

function actorForSession(session: { issuer: string; subject: string }): ActorRef {
  const digest = createHash("sha256").update(`${session.issuer}\n${session.subject}`).digest("hex");
  return { kind: "human", ref: `staff:${digest}` };
}

function sendOrganError(reply: FastifyReply, error: unknown) {
  if (error instanceof HubAuthError) return reply.status(error.statusCode).send({ error: error.code });
  if (error instanceof PlatformAdminAuthorizationError) return reply.status(error.statusCode).send({ error: error.code });
  if (error instanceof OrganOriginError) return reply.status(error.statusCode).send({ error: error.code });
  if (error instanceof OrganMembershipError) return reply.status(error.statusCode).send({ error: error.code });
  if (error instanceof z.ZodError) return reply.status(400).send({ error: "INVALID_REQUEST" });
  if (error instanceof IdentityDirectoryError) return reply.status(503).send({ error: "IDENTITY_DIRECTORY_UNAVAILABLE" });
  if (error instanceof IdentityManagementError) {
    // Someone took the address between the lookup and the save: look again.
    if (error.code === "DUPLICATE_USERNAME" || error.code === "DUPLICATE_EMAIL") {
      return reply.status(409).send({ error: "ORGAN_LOOKUP_CHANGED" });
    }
    if (error.code === "STAFF_NOT_FOUND") return reply.status(404).send({ error: error.code });
    return reply.status(503).send({ error: "IDENTITY_MANAGEMENT_UNAVAILABLE" });
  }
  if (error instanceof Error && error.message === "LIFECYCLE_OPERATION_BUSY") {
    return reply.status(409).send({ error: "LIFECYCLE_OPERATION_BUSY" });
  }
  return reply.status(503).send({ error: "ORGAN_MEMBERSHIP_UNAVAILABLE" });
}
