import { createHash } from "node:crypto";

import type { FastifyInstance } from "fastify";
import { z } from "zod";

import type { ActorRef } from "../application-access/types.js";
import type { MailDeliveryReader } from "../staff-mail/activation-mail.js";
import { StaffMailSendError, StaffMailUnavailableError } from "../staff-mail/service.js";
import {
  hubRequestCookies,
  type HubCookieRequest,
  HubAuthError,
  type HubAuthRuntime,
} from "../hub-auth/service.js";
import { IdentityManagementError } from "../identity-management/client.js";
import { EmployeeVerificationError } from "./hcis-client.js";
import {
  PlatformAdminAuthorizationError,
  type PlatformAdminService,
} from "../platform-admin/service.js";
import {
  credentialActionSchema,
  offboardingSchema,
  PlatformAdminCredentialError,
  provisionStaffSchema,
  statusMutationSchema,
  type StaffLifecycleService,
} from "./service.js";

class LifecycleOriginError extends Error {
  readonly statusCode = 403;
  readonly code = "ADMIN_ORIGIN_FORBIDDEN";
}

class LifecycleSelfMutationError extends Error {
  readonly statusCode = 409;
  readonly code = "ADMIN_SELF_OFFBOARD_FORBIDDEN";
}

export function registerStaffLifecycleRoutes(
  app: FastifyInstance,
  input: {
    hubAuth: HubAuthRuntime;
    platformAdmin: Pick<PlatformAdminService, "authorize">;
    service: StaffLifecycleService;
    /** HUB-IMPL-028: tidak terpasang berarti layar catatan kiriman menampilkan keadaan "belum aktif". */
    mail?: MailDeliveryReader;
    allowedOrigin?: string;
  },
) {
  app.post("/admin/staff-lifecycle/provision", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      const session = await authorizeSession(request, input);
      requireSameOrigin(request.headers.origin, input.allowedOrigin);
      const body = provisionStaffSchema.parse(request.body);
      const result = await input.service.provision(body, actorForSession(session));
      return reply.status(201).send(result);
    } catch (error) {
      return sendLifecycleError(reply, error);
    }
  });

  app.post("/admin/staff-lifecycle/status", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      const session = await authorizeSession(request, input);
      requireSameOrigin(request.headers.origin, input.allowedOrigin);
      const body = statusMutationSchema.parse(request.body);
      return reply.send(await input.service.setEnabled(body, actorForSession(session)));
    } catch (error) {
      return sendLifecycleError(reply, error);
    }
  });

  app.post("/admin/staff-lifecycle/password-initialization", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      const session = await authorizeSession(request, input);
      requireSameOrigin(request.headers.origin, input.allowedOrigin);
      const body = credentialActionSchema.parse(request.body);
      return reply.send(await input.service.sendPasswordInitialization(body, actorForSession(session)));
    } catch (error) {
      return sendLifecycleError(reply, error);
    }
  });

  /**
   * HUB-IMPL-028 §6 — catatan kiriman satu identitas. Isinya sudah tersamar di penyimpanan;
   * tidak ada tautan maupun token yang bisa keluar lewat sini.
   */
  app.get("/admin/staff-lifecycle/:subject/mail-deliveries", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      await authorizeSession(request, input);
      const params = z.object({ subject: z.string().trim().min(1).max(512) }).parse(request.params);
      const query = z.object({ limit: z.coerce.number().int().min(1).max(100).default(20) })
        .parse(request.query ?? {});
      if (!input.mail) return reply.send({ mode: "keycloak", deliveries: [] });
      return reply.send({
        mode: input.mail.mode,
        deliveries: await input.mail.recent(params.subject, query.limit),
      });
    } catch (error) {
      return sendLifecycleError(reply, error);
    }
  });

  /**
   * HUB-IMPL-028 §7 asumsi 2 — surel uji hanya ke alamat pengirimnya sendiri, milik yayasan.
   * Alamat tujuan tidak diterima dari badan permintaan, supaya layar ini tidak bisa dipakai
   * mengirim surel ke alamat mana pun.
   */
  app.post("/admin/staff-lifecycle/mail-test", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      const session = await authorizeSession(request, input);
      requireSameOrigin(request.headers.origin, input.allowedOrigin);
      if (!input.mail) throw new StaffMailUnavailableError("Pengirim surel SQ Hub belum aktif.");
      return reply.send(await input.mail.sendTest(actorForSession(session).ref));
    } catch (error) {
      return sendLifecycleError(reply, error);
    }
  });

  app.get("/admin/staff-lifecycle/:subject/offboarding-preview", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      await authorizeSession(request, input);
      const params = z.object({ subject: z.string().trim().min(1).max(512) }).parse(request.params);
      return reply.send({ preview: await input.service.previewOffboarding(params.subject) });
    } catch (error) {
      return sendLifecycleError(reply, error);
    }
  });

  app.post("/admin/staff-lifecycle/offboard", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      const session = await authorizeSession(request, input);
      requireSameOrigin(request.headers.origin, input.allowedOrigin);
      const body = offboardingSchema.parse(request.body);
      if (body.subject === session.subject) throw new LifecycleSelfMutationError();
      return reply.send(await input.service.offboard(body, actorForSession(session)));
    } catch (error) {
      return sendLifecycleError(reply, error);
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
  if (!allowedOrigin || origin !== allowedOrigin) throw new LifecycleOriginError();
}

function actorForSession(session: { issuer: string; subject: string }): ActorRef {
  const digest = createHash("sha256").update(`${session.issuer}\n${session.subject}`).digest("hex");
  return { kind: "human", ref: `staff:${digest}` };
}

function sendLifecycleError(
  reply: { status(code: number): { send(payload: { error: string; message?: string }): unknown } },
  error: unknown,
) {
  if (error instanceof HubAuthError) return reply.status(error.statusCode).send({ error: error.code });
  if (error instanceof PlatformAdminAuthorizationError) return reply.status(error.statusCode).send({ error: error.code });
  if (error instanceof LifecycleOriginError) return reply.status(error.statusCode).send({ error: error.code });
  if (error instanceof LifecycleSelfMutationError) return reply.status(error.statusCode).send({ error: error.code });
  if (error instanceof PlatformAdminCredentialError) {
    return reply.status(error.statusCode).send({ error: error.code, message: error.message });
  }
  if (error instanceof StaffMailSendError) {
    return reply.status(502).send({ error: error.code });
  }
  if (error instanceof StaffMailUnavailableError) {
    return reply.status(409).send({ error: error.code, message: error.message });
  }
  if (error instanceof z.ZodError) return reply.status(400).send({ error: "INVALID_REQUEST" });
  if (error instanceof IdentityManagementError) {
    if (error.code === "DUPLICATE_USERNAME" || error.code === "DUPLICATE_EMAIL") {
      return reply.status(409).send({ error: error.code });
    }
    if (error.code === "STAFF_NOT_FOUND") return reply.status(404).send({ error: error.code });
    if (error.code === "IDENTITY_ACTION_NOT_PENDING") return reply.status(409).send({ error: error.code });
    return reply.status(503).send({ error: "IDENTITY_MANAGEMENT_UNAVAILABLE" });
  }
  if (error instanceof EmployeeVerificationError) {
    if (error.code === "NOT_FOUND") return reply.status(404).send({ error: "HCIS_EMPLOYEE_NOT_FOUND" });
    if (error.code === "NOT_ACTIVE" || error.code === "INVALID_CONTACT") return reply.status(409).send({ error: `HCIS_EMPLOYEE_${error.code}` });
    return reply.status(503).send({ error: "HCIS_VERIFY_UNAVAILABLE" });
  }
  if (error instanceof Error && error.message === "LIFECYCLE_OPERATION_BUSY") {
    return reply.status(409).send({ error: "LIFECYCLE_OPERATION_BUSY" });
  }
  if (error instanceof Error && error.message === "EMPLOYEE_IDENTITY_CONFLICT") {
    return reply.status(409).send({ error: "EMPLOYEE_IDENTITY_CONFLICT" });
  }
  if (error instanceof Error && error.name === "StaffLifecycleNotFoundError") {
    return reply.status(404).send({ error: "STAFF_NOT_FOUND" });
  }
  return reply.status(503).send({ error: "STAFF_LIFECYCLE_UNAVAILABLE" });
}
