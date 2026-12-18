import type { FastifyInstance } from "fastify";

import { invalidRequestFields, invalidRequestIssues } from "../../invalid-request.js";
import {
  MachineAuthError,
  readBearerToken,
  type VerifyMachineToken,
} from "../application-access/machine-auth.js";
import { IdentityManagementError } from "../identity-management/client.js";
import { EmployeeVerificationError } from "./hcis-client.js";
import { hcisInviteSchema, hcisSetPasswordSchema, type StaffLifecycleService } from "./service.js";

export const HCIS_INVITE_PATH = "/internal/v1/staff-activation/invite";
export const HCIS_SET_PASSWORD_PATH = "/internal/v1/staff-activation/set-password";

/**
 * HUB-IMPL-024: HCIS asks SQ Hub to prepare an employee's Akun SQ and HCIS access. Only clients in
 * STAFF_ACTIVATION_ALLOWED_CLIENTS pass `verifyMachineToken`; the body carries the NIP and the
 * asking HCIS account only. Nothing from the body is logged.
 */
export function registerHcisInviteRoute(
  app: FastifyInstance,
  input: {
    verifyMachineToken: VerifyMachineToken;
    service: Pick<StaffLifecycleService, "inviteFromHcis" | "setPasswordFromHcis">;
  },
) {
  app.post(HCIS_INVITE_PATH, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const token = readBearerToken(request.headers.authorization);
    if (!token) return reply.code(401).send({ error: "UNAUTHENTICATED" });

    let clientId: string;
    try {
      clientId = (await input.verifyMachineToken(token)).clientId;
    } catch (error) {
      if (error instanceof MachineAuthError) {
        return reply.code(error.code === "FORBIDDEN_CLIENT" ? 403 : 401).send({ error: error.code });
      }
      throw error;
    }

    const parsed = hcisInviteSchema.safeParse(request.body);
    if (!parsed.success) {
      request.log.warn(
        { category: "internal_invalid_request", issues: invalidRequestIssues(parsed.error) },
        "staff activation invite body rejected",
      );
      return reply.code(400).send({ error: "INVALID_REQUEST", fields: invalidRequestFields(parsed.error) });
    }

    try {
      return reply.code(200).send(await input.service.inviteFromHcis(parsed.data, clientId));
    } catch (error) {
      const mapped = mapInviteError(error);
      if (mapped.status >= 500) request.log.warn({ category: "staff_activation_invite", error: mapped.error }, "staff activation invite failed");
      return reply.code(mapped.status).send({ error: mapped.error });
    }
  });

  /**
   * HUB-IMPL-026: HCIS's WhatsApp activation link was redeemed; set the password in Keycloak.
   *
   * The body carries a password, so nothing from it is logged — not the body, not the fields, not
   * the zod issues that `invite` is free to log. A refusal says only which rule refused.
   */
  app.post(HCIS_SET_PASSWORD_PATH, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const token = readBearerToken(request.headers.authorization);
    if (!token) return reply.code(401).send({ error: "UNAUTHENTICATED" });

    let clientId: string;
    try {
      clientId = (await input.verifyMachineToken(token)).clientId;
    } catch (error) {
      if (error instanceof MachineAuthError) {
        return reply.code(error.code === "FORBIDDEN_CLIENT" ? 403 : 401).send({ error: error.code });
      }
      throw error;
    }

    if (!hcisSetPasswordSchema.safeParse(request.body).success) {
      return reply.code(400).send({ error: "INVALID_REQUEST" });
    }

    try {
      return reply.code(200).send(await input.service.setPasswordFromHcis(request.body, clientId));
    } catch (error) {
      const mapped = mapSetPasswordError(error);
      if (mapped.status >= 500) {
        request.log.warn({ category: "staff_activation_set_password", error: mapped.error }, "set password failed");
      }
      return reply.code(mapped.status).send({ error: mapped.error });
    }
  });
}

/**
 * HUB-IMPL-026: IDENTITY_ACTION_NOT_PENDING is the one that carries meaning back to HCIS. Keycloak
 * no longer expects a password, so the e-mailed link was already used, and HCIS must retire its own
 * link rather than offer it again.
 */
function mapSetPasswordError(error: unknown): { status: number; error: string } {
  if (error instanceof IdentityManagementError) {
    if (error.code === "IDENTITY_ACTION_NOT_PENDING") return { status: 409, error: "PASSWORD_ALREADY_SET" };
    if (error.code === "STAFF_NOT_FOUND") return { status: 404, error: "STAFF_NOT_FOUND" };
    return { status: 503, error: "IDENTITY_MANAGEMENT_UNAVAILABLE" };
  }
  if (error instanceof Error && error.message === "EMPLOYEE_IDENTITY_CONFLICT") {
    return { status: 409, error: "EMPLOYEE_IDENTITY_CONFLICT" };
  }
  return { status: 503, error: "STAFF_LIFECYCLE_UNAVAILABLE" };
}

function mapInviteError(error: unknown): { status: number; error: string } {
  if (error instanceof EmployeeVerificationError) {
    if (error.code === "NOT_FOUND") return { status: 404, error: "HCIS_EMPLOYEE_NOT_FOUND" };
    if (error.code === "NOT_ACTIVE" || error.code === "INVALID_CONTACT") {
      return { status: 409, error: `HCIS_EMPLOYEE_${error.code}` };
    }
    return { status: 503, error: "HCIS_VERIFY_UNAVAILABLE" };
  }
  if (error instanceof IdentityManagementError) {
    if (error.code === "DUPLICATE_USERNAME" || error.code === "DUPLICATE_EMAIL") return { status: 409, error: error.code };
    return { status: 503, error: "IDENTITY_MANAGEMENT_UNAVAILABLE" };
  }
  if (error instanceof Error && [
    "EMPLOYEE_IDENTITY_CONFLICT", "STAFF_IDENTITY_DISABLED", "ORGAN_IDENTITY_LINK_REQUIRES_ADMIN",
  ].includes(error.message)) {
    return { status: 409, error: error.message };
  }
  return { status: 503, error: "STAFF_LIFECYCLE_UNAVAILABLE" };
}
