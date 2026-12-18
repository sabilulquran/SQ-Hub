import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";

import { launcherAnswer } from "../application-access/launcher.js";
import type { ApplicationAccessService } from "../application-access/service.js";
import { registerAccountMismatchRoutes, sendAccountMismatch, sendEntry } from "../hub-auth/entry-routes.js";
import { HubAuthError, oidcCallbackRefusalCode, readCookie, type HubAuthRuntime } from "../hub-auth/service.js";
import type { HubWorkspaceApplicationSource } from "../hub-auth/workspace-repository.js";
import { isQuranAdmin, listQuranAdmins } from "./access.js";
import { registerQuranContentRoutes } from "./content-routes.js";
import type { QuranContent } from "./content.js";
import { QuranError } from "./db.js";

/**
 * QURAN-IMPL-001 §8: browser paths `/api/quran/v1/*` and `/api/admin/quran/*`; the edge strips
 * `/api`. `/internal/quran/*` is reserved for the HCIS contract in Q9 and stays 404 at the edge.
 */
export const QURAN_PREFIX = "/quran/v1";
export const QURAN_ADMIN_PREFIX = "/admin/quran";
export const QURAN_APPLICATION_KEY = "al-quran";
export const QURAN_SESSION_COOKIE_NAME = "sq_quran_session";
export const QURAN_OIDC_TRANSACTION_COOKIE_NAME = "sq_quran_oidc_tx";

export interface QuranRouteDeps {
  pool: Pool;
  auth: HubAuthRuntime;
  access: Pick<ApplicationAccessService, "checkAccess">;
  publicOrigin: string;
  /** Slice Q3: present once an edition is installed; the door works without it. */
  content?: QuranContent;
  launcher?: { applications: HubWorkspaceApplicationSource; hubOrigin?: string };
  log?: (entry: Record<string, unknown>, message: string) => void;
}

interface SessionContext {
  identity: { issuer: string; subject: string };
  displayName: string;
}

export function sendQuranError(reply: FastifyReply, status: number, code: string, message: string) {
  return reply.status(status).header("Cache-Control", "no-store").send({ error: code, message });
}

export function registerQuranRoutes(app: FastifyInstance, deps: QuranRouteDeps) {
  /** Gate 1 of §8.3: a session, then Application Access for `al-quran`. Fail-closed. */
  async function session(request: FastifyRequest): Promise<SessionContext> {
    let record;
    try {
      record = await deps.auth.getSession(readCookie(request.headers.cookie, QURAN_SESSION_COOKIE_NAME));
    } catch (error) {
      if (error instanceof HubAuthError) throw new QuranError(401, "unauthenticated", "Sesi Al-Qur'an tidak ada atau sudah berakhir.");
      throw error;
    }
    const identity = { issuer: record.issuer, subject: record.subject };
    let access;
    try {
      access = await deps.access.checkAccess(identity, QURAN_APPLICATION_KEY);
    } catch {
      // §8.3: an unreadable Application Access answers 403, it never falls open.
      throw new QuranError(403, "quran_access_denied", "Akses aplikasi Al-Qur'an belum bisa dipastikan.");
    }
    if (!access.allowed) throw new QuranError(403, "quran_access_denied", "Anda belum punya akses aplikasi Al-Qur'an.");
    return { identity, displayName: record.displayName };
  }

  /** Gate 2 of §8.3, only for `/admin/quran/*`. Gate 1 has already run. */
  async function admin(request: FastifyRequest, mutation: boolean): Promise<SessionContext> {
    const context = await session(request);
    if (!(await isQuranAdmin(deps.pool, context.identity))) {
      throw new QuranError(403, "quran_admin_required", "Anda belum ditetapkan sebagai pengelola Al-Qur'an.");
    }
    if (mutation && request.headers.origin !== deps.publicOrigin) {
      throw new QuranError(403, "origin_forbidden", "Permintaan harus dari halaman Al-Qur'an.");
    }
    return context;
  }

  function fail(reply: FastifyReply, error: unknown) {
    if (error instanceof QuranError) return sendQuranError(reply, error.statusCode, error.code, error.message);
    if (error instanceof z.ZodError) {
      return reply.status(400).header("Cache-Control", "no-store").send({
        error: "tidak_sah", message: "Isian tidak sah.", fields: error.issues.map((issue) => issue.path.join(".")),
      });
    }
    // Never the error text: §10 keeps ayah keys, page numbers and SQL out of the log alike.
    deps.log?.({ event: "quran.request_failed", errorType: error instanceof Error ? error.name : "unknown" }, "quran request failed");
    return sendQuranError(reply, 503, "quran_unavailable", "Al-Qur'an sedang tidak tersedia.");
  }

  // ---- context and launcher ----

  app.get(`${QURAN_PREFIX}/context`, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      const context = await session(request);
      // The screens read the edition from here, so a mushaf that is not installed, not readable
      // or too stale to serve shows as `edisi: null` and the shell says so, rather than every
      // page request failing on its own.
      let edisi: string | null = null;
      if (deps.content) {
        try {
          edisi = (await deps.content.muat()).edisi;
        } catch {
          edisi = null;
        }
      }
      return reply.send({
        displayName: context.displayName,
        pengelola: await isQuranAdmin(deps.pool, context.identity),
        edisi,
      });
    } catch (error) {
      return fail(reply, error);
    }
  });

  // sq-core-app-shell.md: the account menu is shown in every state, the refusal screen included.
  // Gate 1's access check is deliberately not run here — see the Kerja route of the same name.
  app.get(`${QURAN_PREFIX}/sesi`, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      const record = await deps.auth.getSession(readCookie(request.headers.cookie, QURAN_SESSION_COOKIE_NAME));
      return reply.send({ displayName: record.displayName, username: record.username });
    } catch (error) {
      if (error instanceof HubAuthError) return sendQuranError(reply, 401, "unauthenticated", "Sesi Al-Qur'an tidak ada atau sudah berakhir.");
      return sendQuranError(reply, 503, "quran_unavailable", "Al-Qur'an sedang tidak tersedia.");
    }
  });

  const launcher = deps.launcher;
  if (launcher) {
    app.get(`${QURAN_PREFIX}/launcher`, async (request, reply) => {
      reply.header("Cache-Control", "no-store");
      let identity;
      try {
        const record = await deps.auth.getSession(readCookie(request.headers.cookie, QURAN_SESSION_COOKIE_NAME));
        identity = { issuer: record.issuer, subject: record.subject };
      } catch (error) {
        if (error instanceof HubAuthError) return sendQuranError(reply, 401, "unauthenticated", "Sesi Al-Qur'an tidak ada atau sudah berakhir.");
        return reply.send({ applications: null, unavailable: true });
      }
      try {
        return reply.send(await launcherAnswer(launcher.applications, identity, launcher.hubOrigin));
      } catch {
        return reply.send({ applications: null, unavailable: true });
      }
    });
  }

  // ---- pengelola ----

  app.get(`${QURAN_ADMIN_PREFIX}/pengelola`, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      await admin(request, false);
      const items = (await listQuranAdmins(deps.pool)).map((row) => ({
        id: row.id,
        issuer: row.issuer,
        sub: row.sub,
        diberi_oleh: row.granted_by,
        alasan: row.alasan,
        diberi_pada: row.granted_at,
        dicabut_pada: row.revoked_at,
      }));
      return reply.send({ items });
    } catch (error) {
      return fail(reply, error);
    }
  });

  // §8.1. One gate implementation, shared: the content routes use the very `session` and `fail`
  // above, so there is no second place where the access rules could drift.
  if (deps.content) {
    registerQuranContentRoutes(app, { pool: deps.pool, content: deps.content, session, fail });
  }
}

export function registerQuranAuthRoutes(app: FastifyInstance, input: { auth: HubAuthRuntime; publicOrigin: string; hubOrigin?: string }) {
  const origin = new URL(input.publicOrigin);
  const host = new RegExp(`^${origin.hostname.replace(/\./g, "\\.")}(:\\d+)?$`);
  const constraints = { host };

  // HUB-IMPL-025 §5.2: the "Akun berbeda" screen's API on this host.
  registerAccountMismatchRoutes(app, {
    auth: input.auth,
    publicOrigin: input.publicOrigin,
    applicationName: "Al-Qur'an",
    sessionCookieName: QURAN_SESSION_COOKIE_NAME,
    ...(input.hubOrigin ? { hubOrigin: input.hubOrigin } : {}),
    constraints,
  });

  app.get("/auth/oidc/start", { constraints }, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      // HUB-IMPL-025 §4.2: `akun` from another application's launcher. A session of another
      // account is never used, and never ended, by this route.
      return sendEntry(reply, await input.auth.beginEntry({
        akun: (request.query as { akun?: unknown } | undefined)?.akun,
        sessionToken: readCookie(request.headers.cookie, QURAN_SESSION_COOKIE_NAME),
        cookieHeader: request.headers.cookie,
        returnPath: "/",
      }));
    } catch {
      return reply.redirect("/?authError=identity_unavailable");
    }
  });

  app.get("/auth/callback", { constraints, logLevel: "silent" }, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const callbackUrl = new URL(`/api/auth/callback${request.url.includes("?") ? request.url.slice(request.url.indexOf("?")) : ""}`, input.publicOrigin);
    try {
      const result = await input.auth.completeLogin(
        callbackUrl,
        readCookie(request.headers.cookie, QURAN_OIDC_TRANSACTION_COOKIE_NAME),
        { ipAddress: request.ip || null, userAgent: request.headers["user-agent"]?.slice(0, 500) ?? null },
      );
      reply.raw.setHeader("Set-Cookie", result.setCookies);
      return reply.redirect("/");
    } catch (error) {
      app.log.warn({ event: "oidc_callback_refused", client: "quran", code: oidcCallbackRefusalCode(error) }, "OIDC callback refused");
      if (sendAccountMismatch(reply, error, input.auth.clearTransactionCookie())) return reply;
      reply.header("Set-Cookie", input.auth.clearTransactionCookie());
      return reply.redirect("/?authError=oidc_failed");
    }
  });

  app.post("/auth/logout", { constraints }, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    if (request.headers.origin !== input.publicOrigin) {
      return sendQuranError(reply, 403, "origin_forbidden", "Permintaan harus dari halaman Al-Qur'an.");
    }
    const result = await input.auth.logout(readCookie(request.headers.cookie, QURAN_SESSION_COOKIE_NAME), {
      ipAddress: request.ip || null,
      userAgent: request.headers["user-agent"]?.slice(0, 500) ?? null,
    });
    reply.header("Set-Cookie", result.clearCookie);
    return reply.send({ logoutUrl: result.logoutUrl?.href ?? null });
  });
}
