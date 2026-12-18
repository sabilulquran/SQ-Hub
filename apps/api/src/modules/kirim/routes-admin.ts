import { createHash } from "node:crypto";

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

import { launcherAnswer } from "../application-access/launcher.js";
import type { ApplicationAccessService } from "../application-access/service.js";
import { registerAccountMismatchRoutes, sendAccountMismatch, sendEntry } from "../hub-auth/entry-routes.js";
import { HubAuthError, oidcCallbackRefusalCode, readCookie, type HubAuthRuntime } from "../hub-auth/service.js";
import type { HubWorkspaceApplicationSource } from "../hub-auth/workspace-repository.js";
import {
  activityQuerySchema,
  adminOptoutSchema,
  createDeviceSchema,
  deactivateSchema,
  mergeDuplicateSchema,
  optoutListQuerySchema,
  optionalReasonBodySchema,
  pairingSchema,
  queueQuerySchema,
  reasonBodySchema,
  reconnectSchema,
  updateDeviceSchema,
  type AdminActor,
  type KirimAdminService,
} from "./admin.js";
import { cardReasonSchema, newNumberSchema, ownNumberSchema, useNumberSchema, type KirimModuleCards } from "./cards.js";
import { revokeKeySchema, type KirimGateway } from "./gateway.js";
import { deviceImportSchema, EXPORT_MAX_BYTES, exportImportSchema, exportPreviewSchema, storedImportSchema, type KirimHistoryImport } from "./history-import.js";
import { handleKirimError, sendKirimError } from "./routes-internal.js";
import { KirimApiError } from "./service.js";

/** KIRIM-IMPL-001 §6.4 and §7. Browser path `/api/admin/kirim/*`; the edge strips `/api`. */
export const KIRIM_ADMIN_PREFIX = "/admin/kirim";
export const KIRIM_APPLICATION_KEY = "kirim-sq";
export const KIRIM_SESSION_COOKIE_NAME = "sq_kirim_session";
export const KIRIM_OIDC_TRANSACTION_COOKIE_NAME = "sq_kirim_oidc_tx";

class AuthorizationFailure extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export function registerKirimAdminRoutes(
  app: FastifyInstance,
  input: {
    auth: HubAuthRuntime;
    access: Pick<ApplicationAccessService, "checkAccess">;
    admin: KirimAdminService;
    cards: KirimModuleCards;
    /** ADR-0011 amendment 2026-11-17: the "Aplikasi luar" card, its numbers and API keys. */
    gateway?: KirimGateway;
    history?: KirimHistoryImport;
    publicOrigin: string;
    /** HUB-IMPL-022: the user's applications for the header launcher. */
    launcher?: { applications: HubWorkspaceApplicationSource; hubOrigin?: string };
  },
) {
  /**
   * Two conditions (§7.2): active Application Access for `kirim-sq` and an active
   * `kirim_admins` row. Mutations must also come from the `kirim.` origin.
   */
  async function authorize(request: FastifyRequest, mutation: boolean): Promise<{ actor: AdminActor; displayName: string }> {
    let session;
    try {
      session = await input.auth.getSession(readCookie(request.headers.cookie, KIRIM_SESSION_COOKIE_NAME));
    } catch (error) {
      if (error instanceof HubAuthError) throw new AuthorizationFailure(401, "unauthenticated", "Sesi Kirim SQ tidak ada atau sudah berakhir.");
      throw error;
    }
    const identity = { issuer: session.issuer, subject: session.subject };
    const access = await input.access.checkAccess(identity, KIRIM_APPLICATION_KEY);
    if (!access.allowed) throw new AuthorizationFailure(403, "kirim_access_denied", "Anda belum punya akses aplikasi Kirim SQ.");
    if (!(await input.admin.isAdmin(identity))) {
      throw new AuthorizationFailure(403, "kirim_admin_required", "Anda belum ditetapkan sebagai pengelola Kirim SQ.");
    }
    if (mutation && request.headers.origin !== input.publicOrigin) {
      throw new AuthorizationFailure(403, "origin_forbidden", "Permintaan harus dari halaman Kirim SQ.");
    }
    const digest = createHash("sha256").update(`${session.issuer}\n${session.subject}`).digest("hex");
    return { actor: { ref: `staff:${digest}` }, displayName: session.displayName };
  }

  function fail(reply: FastifyReply, error: unknown) {
    if (error instanceof AuthorizationFailure) return sendKirimError(reply, error.statusCode, error.code, error.message);
    if (error instanceof KirimApiError || error instanceof z.ZodError) return handleKirimError(reply, error);
    return sendKirimError(reply, 503, "kirim_unavailable", "Kirim SQ sedang tidak tersedia.");
  }

  function read<T>(path: string, handler: (request: FastifyRequest, actor: AdminActor, displayName: string) => Promise<T>) {
    app.get(`${KIRIM_ADMIN_PREFIX}${path}`, async (request, reply) => {
      reply.header("Cache-Control", "no-store");
      try {
        const { actor, displayName } = await authorize(request, false);
        return reply.send(await handler(request, actor, displayName));
      } catch (error) {
        return fail(reply, error);
      }
    });
  }

  function write<T>(
    method: "POST" | "PATCH" | "DELETE",
    path: string,
    handler: (request: FastifyRequest, actor: AdminActor) => Promise<T>,
    status = 200,
    options: { bodyLimit?: number } = {},
  ) {
    app.route({
      method,
      url: `${KIRIM_ADMIN_PREFIX}${path}`,
      ...(options.bodyLimit ? { bodyLimit: options.bodyLimit } : {}),
      handler: async (request, reply) => {
        reply.header("Cache-Control", "no-store");
        try {
          const { actor } = await authorize(request, true);
          return reply.status(status).send(await handler(request, actor));
        } catch (error) {
          return fail(reply, error);
        }
      },
    });
  }

  const params = (request: FastifyRequest) => request.params as Record<string, string>;
  const body = (request: FastifyRequest) => request.body ?? {};

  read("/context", async (_request, _actor, displayName) => ({
    displayName,
    capabilities: { nomor: true, antrean: true, jangan_hubungi: true, aktivitas: true, impor_riwayat: Boolean(input.history) },
  }));
  // sq-core-app-shell.md: the account menu is shown in every state, the refusal screen included,
  // so a reader always sees which account they are signed in as and can sign out of it. Neither
  // the Application Access check nor the `kirim_admins` check runs here: someone Kirim SQ refuses
  // still has a session, and hiding whose it is was what made a correct refusal look broken.
  app.get(`${KIRIM_ADMIN_PREFIX}/sesi`, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      const session = await input.auth.getSession(readCookie(request.headers.cookie, KIRIM_SESSION_COOKIE_NAME));
      // Display name and username only: never the NIP, the NIK or anything else about the person.
      return reply.send({ displayName: session.displayName, username: session.username });
    } catch (error) {
      if (error instanceof HubAuthError) return sendKirimError(reply, 401, "unauthenticated", "Sesi Kirim SQ tidak ada atau sudah berakhir.");
      return sendKirimError(reply, 503, "kirim_unavailable", "Kirim SQ sedang tidak tersedia.");
    }
  });

  const launcher = input.launcher;
  if (launcher) {
    // HUB-IMPL-022 §5: Kirim SQ runs in the Hub API process, so it reads the list directly.
    // Only a Kirim session is needed: the list is the signed-in person's own applications, and
    // someone without the Kirim admin role still needs the way back to SQ Hub. A failed read is
    // not an error page; the browser falls back to the Kirim SQ tile only.
    app.get(`${KIRIM_ADMIN_PREFIX}/launcher`, async (request, reply) => {
      reply.header("Cache-Control", "no-store");
      let identity;
      try {
        const session = await input.auth.getSession(readCookie(request.headers.cookie, KIRIM_SESSION_COOKIE_NAME));
        identity = { issuer: session.issuer, subject: session.subject };
      } catch (error) {
        if (error instanceof HubAuthError) return sendKirimError(reply, 401, "unauthenticated", "Sesi Kirim SQ tidak ada atau sudah berakhir.");
        return reply.send({ applications: null, unavailable: true });
      }
      try {
        return reply.send(await launcherAnswer(launcher.applications, identity, launcher.hubOrigin));
      } catch {
        return reply.send({ applications: null, unavailable: true });
      }
    });
  }
  // KIRIM-IMPL-003 §4: one card per WhatsApp-capable registry application.
  read("/modules", async () => ({ ...(await input.cards.list()), ...(input.gateway ? { gerbang: await input.gateway.card() } : {}) }));
  const gateway = input.gateway;
  if (gateway) {
    read("/gerbang", () => gateway.detail());
    write("POST", "/gerbang/nomor-baru", (_request, actor) => gateway.connectNewNumber(actor), 201);
    // The key belongs to the number: make or rotate it, or revoke it; the WhatsApp session is untouched.
    write("POST", "/gerbang/nomor/:kode/kunci", (request, actor) => gateway.rotateKey(actor, params(request).kode!));
    write("POST", "/gerbang/nomor/:kode/kunci/cabut", (request, actor) => gateway.revokeKey(actor, params(request).kode!, revokeKeySchema.parse(body(request)).alasan));
    // "Hapus" on an outside number's card: only a number with no live WhatsApp session and no data of its own.
    write("POST", "/gerbang/nomor/:kode/hapus", (request, actor) => gateway.deleteNumber(actor, params(request).kode!));
  }
  write("POST", "/modules/:app/nomor-baru", (request, actor) => input.cards.connectNewNumber(actor, params(request).app!, newNumberSchema.parse(body(request))));
  write("POST", "/modules/:app/pakai-nomor-lama", (request, actor) => input.cards.useOwnNumber(actor, params(request).app!, ownNumberSchema.parse(body(request))));
  write("POST", "/modules/:app/pakai-nomor", (request, actor) => input.cards.useNumber(actor, params(request).app!, useNumberSchema.parse(body(request))));
  write("POST", "/modules/:app/putuskan", (request, actor) => input.cards.disconnect(actor, params(request).app!, cardReasonSchema.parse(body(request)).alasan));
  read("/devices", () => input.admin.listDevices());
  write("POST", "/devices", (request, actor) => input.admin.createDevice(actor, createDeviceSchema.parse(body(request))), 201);
  write("PATCH", "/devices/:kode", (request, actor) => input.admin.updateDevice(actor, params(request).kode!, updateDeviceSchema.parse(body(request))));
  write("POST", "/devices/:kode/provision", (request, actor) => input.admin.provision(actor, params(request).kode!));
  write("POST", "/devices/:kode/pairing", (request, actor) => input.admin.startPairing(actor, params(request).kode!, pairingSchema.parse(body(request))));
  read("/devices/:kode/status", (request) => input.admin.liveStatus(params(request).kode!));
  // KIRIM-IMPL-003 §11. `sambungkan` keeps the session; `sambung-ulang` replaces it (§11.1a).
  write("POST", "/devices/:kode/sambungkan", (request, actor) => input.admin.resume(actor, params(request).kode!));
  write("POST", "/devices/:kode/sambung-ulang", (request, actor) => input.admin.reconnect(actor, params(request).kode!, reconnectSchema.parse(body(request))));
  read("/devices/:kode/pemakaian", (request) => input.admin.usage(params(request).kode!));
  write("POST", "/devices/:kode/pakai-nomor-yang-ada", (request, actor) => input.admin.useExistingNumber(actor, params(request).kode!, mergeDuplicateSchema.parse(body(request))));
  write("POST", "/devices/:kode/disconnect", (request, actor) => input.admin.disconnect(actor, params(request).kode!, reasonBodySchema.parse(body(request)).alasan));
  write("POST", "/devices/:kode/pause", (request, actor) => input.admin.setPaused(actor, params(request).kode!, true, optionalReasonBodySchema.parse(body(request)).alasan));
  write("POST", "/devices/:kode/resume", (request, actor) => input.admin.setPaused(actor, params(request).kode!, false, optionalReasonBodySchema.parse(body(request)).alasan));
  write("POST", "/devices/:kode/deactivate", (request, actor) => input.admin.deactivate(actor, params(request).kode!, deactivateSchema.parse(body(request))));
  read("/consumers", async () => ({ consumers: await input.admin.listConsumers() }));
  read("/routes", async () => ({ routes: await input.admin.listRoutes() }));
  read("/queue/summary", () => input.admin.queueSummary());
  read("/queue", (request) => input.admin.listQueue(queueQuerySchema.parse(request.query)));
  write("POST", "/queue/:id/retry", (request, actor) => input.admin.retry(actor, params(request).id!));
  write("POST", "/queue/:id/cancel", (request, actor) => input.admin.cancel(actor, params(request).id!, reasonBodySchema.parse(body(request)).alasan));

  // KIRIM-IMPL-002 §12
  read("/optouts", (request) => input.admin.listOptouts(optoutListQuerySchema.parse(request.query)));
  write("POST", "/optouts", (request, actor) => input.admin.addOptout(actor, adminOptoutSchema.parse(body(request))), 201);
  write("DELETE", "/optouts/:id", (request, actor) => input.admin.removeOptout(actor, params(request).id!, reasonBodySchema.parse(body(request)).alasan));
  read("/activity", (request) => input.admin.listActivity(activityQuerySchema.parse(request.query)));
  read("/activity/summary", () => input.admin.activitySummary());
  const history = input.history;
  if (history) {
    // An export file is read by the browser and sent as text, up to 10 MiB (§10.2).
    const exportLimit = { bodyLimit: Math.ceil(EXPORT_MAX_BYTES * 1.1) + 4096 };
    read("/devices/:kode/history-imports", (request) => history.list(params(request).kode!));
    write("POST", "/devices/:kode/history-imports", (request, actor) => history.startDeviceImport(actor, params(request).kode!, deviceImportSchema.parse(body(request))), 202);
    // KIRIM-IMPL-002 §10.3: every private chat of the engine's stored initial copy.
    write("POST", "/devices/:kode/history-imports/salinan", (request, actor) => history.startStoredImport(actor, params(request).kode!, storedImportSchema.parse(body(request))), 202);
    write("POST", "/devices/:kode/history-exports/preview", (request) => history.previewExport(params(request).kode!, exportPreviewSchema.parse(body(request))), 200, exportLimit);
    write("POST", "/devices/:kode/history-exports", (request, actor) => history.importExport(actor, params(request).kode!, exportImportSchema.parse(body(request))), 201, exportLimit);
  }
}

/**
 * D-1: the `kirim-sq` OIDC client reuses the Hub auth code with its own configuration and
 * host-only `sq_kirim_session` cookie. Routes match only the `kirim.` host, so Hub login on
 * `hub.` keeps its own routes and cookie.
 */
export function registerKirimAuthRoutes(app: FastifyInstance, input: { auth: HubAuthRuntime; publicOrigin: string; hubOrigin?: string }) {
  const origin = new URL(input.publicOrigin);
  const host = new RegExp(`^${origin.hostname.replace(/\./g, "\\.")}(:\\d+)?$`);
  const constraints = { host };

  // HUB-IMPL-025 §5.2: the "Akun berbeda" screen's API on this host.
  registerAccountMismatchRoutes(app, {
    auth: input.auth,
    publicOrigin: input.publicOrigin,
    applicationName: "Kirim SQ",
    sessionCookieName: KIRIM_SESSION_COOKIE_NAME,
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
        sessionToken: readCookie(request.headers.cookie, KIRIM_SESSION_COOKIE_NAME),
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
        readCookie(request.headers.cookie, KIRIM_OIDC_TRANSACTION_COOKIE_NAME),
        { ipAddress: request.ip || null, userAgent: request.headers["user-agent"]?.slice(0, 500) ?? null },
      );
      reply.raw.setHeader("Set-Cookie", result.setCookies);
      return reply.redirect("/");
    } catch (error) {
      app.log.warn({ event: "oidc_callback_refused", client: "kirim", code: oidcCallbackRefusalCode(error) }, "OIDC callback refused");
      if (sendAccountMismatch(reply, error, input.auth.clearTransactionCookie())) return reply;
      reply.header("Set-Cookie", input.auth.clearTransactionCookie());
      return reply.redirect("/?authError=oidc_failed");
    }
  });

  app.post("/auth/logout", { constraints }, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    if (request.headers.origin !== input.publicOrigin) {
      return sendKirimError(reply, 403, "origin_forbidden", "Permintaan harus dari halaman Kirim SQ.");
    }
    const result = await input.auth.logout(readCookie(request.headers.cookie, KIRIM_SESSION_COOKIE_NAME), {
      ipAddress: request.ip || null,
      userAgent: request.headers["user-agent"]?.slice(0, 500) ?? null,
    });
    reply.header("Set-Cookie", result.clearCookie);
    return reply.send({ logoutUrl: result.logoutUrl?.href ?? null });
  });
}
