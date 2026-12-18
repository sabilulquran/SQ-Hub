import type { FastifyInstance } from "fastify";

import { LogoutTokenError, type VerifyLogoutToken } from "./logout-token.js";

/** HUB-IMPL-025 §7: SQ Hub's own receiver. */
export const HUB_BACKCHANNEL_LOGOUT_PATH = "/auth/oidc/backchannel-logout";

/**
 * HUB-IMPL-025 §7, amended: the five SQ Hub modules tell their browser routes apart by Fastify
 * host constraints, and Keycloak calls back over loopback with no useful `Host` header. A
 * host-constrained receiver could therefore never match, and a receiver reached through the
 * public hostname would make signing out depend on the tunnel being up. Each client gets its own
 * unconstrained path here instead.
 */
export function moduleBackchannelLogoutPath(modul: "kerja" | "kirim" | "sekretariat" | "quran" | "organ"): string {
  return `/internal/backchannel-logout/${modul}`;
}

export interface BackchannelLogoutReceiver {
  /**
   * HUB-IMPL-025 §7. Keycloak calls the receiver over loopback, so the path cannot be told apart
   * by host the way the browser routes of the five Hub modules are: each client gets its own
   * unconstrained path instead.
   */
  path: string;
  /** Label for the log line only — never an identity, never a token. */
  client: string;
  /** Verifies with this client's own id as audience (§4.6). */
  verify: VerifyLogoutToken;
  /** Ends every `hub_sessions` row with that `sid`, across all six clients. */
  revoke: (sid: string) => Promise<number>;
}

/**
 * §4.6: `POST <path>`, body `application/x-www-form-urlencoded` with one `logout_token`.
 *
 * Registered inside its own Fastify scope so the form-body parser this needs belongs to this route
 * and nothing else: no other route in the process starts accepting form bodies because of it.
 * The route reads no cookie and sets none — the caller is Keycloak, not a browser.
 */
export function registerBackchannelLogoutRoute(app: FastifyInstance, receiver: BackchannelLogoutReceiver) {
  void app.register(async (scope) => {
    scope.addContentTypeParser<string>(
      "application/x-www-form-urlencoded",
      { parseAs: "string" },
      (_request, body, done) => {
        done(null, body);
      },
    );

    // `logLevel: "silent"`: the body carries a signed token, and the request log must not become
    // the one place it is written down.
    scope.post(receiver.path, { logLevel: "silent" }, async (request, reply) => {
      reply.header("Cache-Control", "no-store");
      const body = typeof request.body === "string" ? request.body : "";
      const token = new URLSearchParams(body).get("logout_token");
      if (!token) {
        app.log.warn({ event: "backchannel_logout.refused", client: receiver.client, code: "MISSING_LOGOUT_TOKEN" }, "back-channel logout refused");
        return reply.status(400).send({ error: "INVALID_LOGOUT_TOKEN" });
      }

      let sid: string;
      try {
        sid = await receiver.verify(token);
      } catch (error) {
        const code = error instanceof LogoutTokenError ? error.code : "INVALID_LOGOUT_TOKEN";
        app.log.warn({ event: "backchannel_logout.refused", client: receiver.client, code }, "back-channel logout refused");
        // A key set that cannot be reached is not a bad token: 503 asks Keycloak to try again.
        return reply.status(code === "JWKS_UNAVAILABLE" ? 503 : 400).send({ error: code });
      }

      // 200 also when nothing matched: the SSO session may simply never have reached this process.
      const ended = await receiver.revoke(sid);
      app.log.info({ event: "backchannel_logout.accepted", client: receiver.client, ended }, "back-channel logout accepted");
      return reply.status(200).send({ ended });
    });
  });
}
