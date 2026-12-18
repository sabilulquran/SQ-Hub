import type { FastifyInstance, FastifyReply, FastifyRequest, RouteShorthandOptions } from "fastify";

import { withAccountFingerprint } from "./account-fingerprint.js";
import {
  ACCOUNT_MISMATCH_PATH,
  HubAccountMismatchError,
  readCookie,
  type HubAuthRuntime,
  type HubEntryResult,
} from "./service.js";

/**
 * HUB-IMPL-025 §5.2: the "Akun berbeda" API, the same on SQ Hub and on every application that runs
 * in its process. Routes are registered without `/api`; the edge strips it.
 */
export function registerAccountMismatchRoutes(
  app: FastifyInstance,
  input: {
    auth: HubAuthRuntime;
    /** The application's public origin; POSTs from anywhere else are refused. */
    publicOrigin: string;
    applicationName: string;
    sessionCookieName: string;
    /** Where "Batal" goes (§5.3), carrying the requested account. Absent: no "Batal". */
    hubOrigin?: string;
    constraints?: RouteShorthandOptions["constraints"];
  },
) {
  const options: RouteShorthandOptions = input.constraints ? { constraints: input.constraints } : {};
  const origin = new URL(input.publicOrigin).origin;

  app.get("/auth/akun-beda", options, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const view = await input.auth.readAccountNote(request.headers.cookie);
    if (!view) return reply.status(404).send({ error: "AKUN_BEDA_NOT_FOUND" });
    const { sidikDiminta, ...shown } = view;
    const batal = input.hubOrigin ? withAccountFingerprint(new URL("/", input.hubOrigin).href, sidikDiminta) : null;
    return reply.send({ aplikasi: input.applicationName, ...shown, batal });
  });

  const action = (choose: (request: FastifyRequest) => Promise<HubEntryResult | null>) =>
    async (request: FastifyRequest, reply: FastifyReply) => {
      reply.header("Cache-Control", "no-store");
      if (request.headers.origin !== origin) {
        return reply.status(403).send({ error: "ORIGIN_REJECTED" });
      }
      const result = await choose(request);
      if (!result) return reply.status(404).send({ error: "AKUN_BEDA_NOT_FOUND" });
      reply.raw.setHeader("Set-Cookie", result.setCookies);
      return reply.send({ redirect: result.location });
    };

  app.post(
    "/auth/akun-beda/pakai-yang-diminta",
    options,
    action((request) =>
      input.auth.chooseRequestedAccount(
        request.headers.cookie,
        readCookie(request.headers.cookie, input.sessionCookieName),
        {
          ipAddress: request.ip || null,
          userAgent: request.headers["user-agent"]?.slice(0, 500) ?? null,
        },
      ),
    ),
  );

  app.post("/auth/akun-beda/lanjut", options, action((request) => input.auth.chooseAvailableAccount(request.headers.cookie)));
}

/** HUB-IMPL-025 §4.2: send the browser where the start route decided. */
export function sendEntry(reply: FastifyReply, result: HubEntryResult) {
  if (result.setCookies.length) reply.raw.setHeader("Set-Cookie", result.setCookies);
  return reply.redirect(result.location);
}

/**
 * HUB-IMPL-025 §4.3: a callback refused because Keycloak answered with another account goes to
 * the screen, carrying the note cookie. Returns false for every other error.
 */
export function sendAccountMismatch(reply: FastifyReply, error: unknown, clearTransactionCookie: string): boolean {
  if (!(error instanceof HubAccountMismatchError)) return false;
  reply.raw.setHeader("Set-Cookie", [error.setCookie, clearTransactionCookie]);
  void reply.redirect(ACCOUNT_MISMATCH_PATH);
  return true;
}
