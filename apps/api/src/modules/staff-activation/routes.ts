import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

import {
  MachineAuthError,
  readBearerToken,
  type VerifyMachineToken,
} from "../application-access/machine-auth.js";
import { StaffActivationError, type StaffActivationService } from "./service.js";

export const ACTIVATION_LINK_PATH = "/internal/v1/staff-activation/link";
export const ACTIVATION_CONTACT_STATUS_PATH = "/internal/v1/staff-activation/contact-status";
export const ACTIVATION_PREVIEW_PATH = "/activation/preview";
export const ACTIVATION_COMPLETE_PATH = "/activation/complete";

/**
 * HUB-IMPL-027 — the two internal routes HCIS calls, and the two public ones the activation page
 * calls. Every body here carries either a token or a password, so no body, field name or zod issue
 * is ever logged: a refusal says only which rule refused.
 */
export function registerStaffActivationRoutes(
  app: FastifyInstance,
  input: { verifyMachineToken: VerifyMachineToken; service: StaffActivationService },
) {
  async function machineClient(request: FastifyRequest, reply: FastifyReply): Promise<string | null> {
    reply.header("Cache-Control", "no-store");
    const token = readBearerToken(request.headers.authorization);
    if (!token) {
      await reply.code(401).send({ error: "UNAUTHENTICATED" });
      return null;
    }
    try {
      return (await input.verifyMachineToken(token)).clientId;
    } catch (error) {
      if (error instanceof MachineAuthError) {
        await reply.code(error.code === "FORBIDDEN_CLIENT" ? 403 : 401).send({ error: error.code });
        return null;
      }
      throw error;
    }
  }

  function answer(reply: FastifyReply, request: FastifyRequest, error: unknown) {
    if (error instanceof StaffActivationError) {
      if (error.statusCode >= 500) {
        request.log.warn({ category: "staff_activation", error: error.code }, "staff activation refused");
      }
      return reply.code(error.statusCode).send({ error: error.code });
    }
    // A zod failure here means a malformed body; its issues can name a password field, so only
    // the shape of the answer is said out loud.
    if (error instanceof Error && error.name === "ZodError") {
      return reply.code(400).send({ error: "INVALID_REQUEST" });
    }
    throw error;
  }

  app.post(ACTIVATION_LINK_PATH, async (request, reply) => {
    const clientId = await machineClient(request, reply);
    if (!clientId) return reply;
    try {
      return reply.code(200).send(await input.service.issueLink(request.body, clientId));
    } catch (error) {
      return answer(reply, request, error);
    }
  });

  app.post(ACTIVATION_CONTACT_STATUS_PATH, async (request, reply) => {
    const clientId = await machineClient(request, reply);
    if (!clientId) return reply;
    try {
      return reply.code(200).send(await input.service.contactStatus(request.body));
    } catch (error) {
      return answer(reply, request, error);
    }
  });

  app.post(ACTIVATION_PREVIEW_PATH, { logLevel: "silent" }, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      return reply.code(200).send(await input.service.preview(request.body));
    } catch (error) {
      return answer(reply, request, error);
    }
  });

  app.post(ACTIVATION_COMPLETE_PATH, { logLevel: "silent" }, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      return reply.code(200).send(await input.service.complete(request.body));
    } catch (error) {
      return answer(reply, request, error);
    }
  });
}
