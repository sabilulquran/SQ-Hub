import { createHash } from "node:crypto";

import multipart from "@fastify/multipart";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";

import { launcherAnswer } from "../application-access/launcher.js";
import type { ApplicationAccessService } from "../application-access/service.js";
import { registerAccountMismatchRoutes, sendAccountMismatch, sendEntry } from "../hub-auth/entry-routes.js";
import { HubAuthError, oidcCallbackRefusalCode, readCookie, type HubAuthRuntime } from "../hub-auth/service.js";
import type { HubWorkspaceApplicationSource } from "../hub-auth/workspace-repository.js";
import type { KerjaDirectory } from "../kerja/directory.js";
import { isSekretariatAdmin, loadPeran, type Viewer } from "./akses.js";
import type { SekretariatBerkas } from "./berkas.js";
import { batalSchema, nomorAwalSchema, registerQuerySchema, type SekretariatBuku } from "./buku.js";
import { SekretariatError } from "./db.js";
import { disposisiSchema, fisikSchema, selesaiSchema, type SekretariatKotak } from "./kotak.js";
import type { SekretariatMail } from "./mail.js";
import { mailboxSchema, statusSchema, type SekretariatMailbox } from "./mailbox.js";
import {
  cabutSchema, panitiaSchema, pemegangSchema, penerbitPatchSchema, petugasSchema, type SekretariatPengaturan,
} from "./pengaturan.js";
import { retroaktifSchema, suratBatalSchema, suratCreateSchema, type SekretariatSurat } from "./surat.js";

/** SEK-IMPL-001 §2: browser paths `/api/sekretariat/*` and `/api/admin/sekretariat/*`; the edge strips `/api`. */
export const SEKRETARIAT_PREFIX = "/sekretariat";
export const SEKRETARIAT_ADMIN_PREFIX = "/admin/sekretariat";
export const SEKRETARIAT_APPLICATION_KEY = "sekretariat-sq";
export const SEKRETARIAT_SESSION_COOKIE_NAME = "sq_sekretariat_session";
export const SEKRETARIAT_OIDC_TRANSACTION_COOKIE_NAME = "sq_sekretariat_oidc_tx";

export interface SekretariatRouteDeps {
  pool: Pool;
  auth: HubAuthRuntime;
  access: Pick<ApplicationAccessService, "checkAccess">;
  directory: KerjaDirectory;
  buku: SekretariatBuku;
  surat: SekretariatSurat;
  kotak: SekretariatKotak;
  berkas: SekretariatBerkas;
  pengaturan: SekretariatPengaturan;
  mail: SekretariatMail;
  mailbox: SekretariatMailbox;
  publicOrigin: string;
  launcher?: { applications: HubWorkspaceApplicationSource; hubOrigin?: string };
  log?: (entry: Record<string, unknown>, message: string) => void;
}

interface SessionContext {
  identity: { issuer: string; subject: string };
  displayName: string;
}

export function sendSekretariatError(reply: FastifyReply, status: number, code: string, message: string) {
  return reply.status(status).header("Cache-Control", "no-store").send({ error: code, message });
}

export function registerSekretariatRoutes(app: FastifyInstance, deps: SekretariatRouteDeps) {
  async function session(request: FastifyRequest): Promise<SessionContext> {
    let record;
    try {
      record = await deps.auth.getSession(readCookie(request.headers.cookie, SEKRETARIAT_SESSION_COOKIE_NAME));
    } catch (error) {
      if (error instanceof HubAuthError) throw new SekretariatError(401, "unauthenticated", "Sesi Sekretariat tidak ada atau sudah berakhir.");
      throw error;
    }
    const identity = { issuer: record.issuer, subject: record.subject };
    const access = await deps.access.checkAccess(identity, SEKRETARIAT_APPLICATION_KEY);
    if (!access.allowed) throw new SekretariatError(403, "sekretariat_access_denied", "Anda belum punya akses aplikasi Sekretariat.");
    return { identity, displayName: record.displayName };
  }

  async function viewer(request: FastifyRequest, mutation: boolean): Promise<{ v: Viewer; admin: boolean }> {
    const context = await session(request);
    if (mutation && request.headers.origin !== deps.publicOrigin) {
      throw new SekretariatError(403, "origin_forbidden", "Permintaan harus dari halaman Sekretariat.");
    }
    const view = await deps.directory.view();
    if (!view) throw new SekretariatError(503, "directory_belum_tersedia", "Organization Directory belum tersedia.");
    const person = view.personByIdentity(context.identity);
    if (!person || !person.aktif) {
      throw new SekretariatError(403, "orang_belum_tercatat", "Akun Anda belum tercatat sebagai pegawai aktif di Organization Directory. Hubungi HCM.");
    }
    const admin = await isSekretariatAdmin(deps.pool, context.identity);
    return { v: { personId: person.id, actor: person.id, nama: person.nama }, admin };
  }

  async function admin(request: FastifyRequest, mutation: boolean): Promise<{ actor: string }> {
    const context = await session(request);
    if (!(await isSekretariatAdmin(deps.pool, context.identity))) {
      throw new SekretariatError(403, "sekretariat_admin_required", "Anda belum ditetapkan sebagai pengelola Sekretariat.");
    }
    if (mutation && request.headers.origin !== deps.publicOrigin) {
      throw new SekretariatError(403, "origin_forbidden", "Permintaan harus dari halaman Sekretariat.");
    }
    const person = (await deps.directory.view())?.personByIdentity(context.identity);
    const actor = person ? person.id : `staff:${createHash("sha256").update(`${context.identity.issuer}\n${context.identity.subject}`).digest("hex")}`;
    return { actor };
  }

  function fail(reply: FastifyReply, error: unknown) {
    if (error instanceof SekretariatError) return sendSekretariatError(reply, error.statusCode, error.code, error.message);
    if (error instanceof z.ZodError) {
      return reply.status(400).header("Cache-Control", "no-store").send({
        error: "tidak_sah", message: "Isian tidak sah.", fields: error.issues.map((issue) => issue.path.join(".")),
      });
    }
    // Never the error text: it can carry SQL or letter content (§9).
    deps.log?.({ event: "sekretariat.request_failed", errorType: error instanceof Error ? error.name : "unknown", code: (error as { code?: unknown }).code }, "sekretariat request failed");
    return sendSekretariatError(reply, 503, "sekretariat_unavailable", "Sekretariat sedang tidak tersedia.");
  }

  const params = (request: FastifyRequest) => request.params as Record<string, string>;
  const body = (request: FastifyRequest) => request.body ?? {};
  const pageOf = (request: FastifyRequest) => z.object({ page: z.coerce.number().int().min(1).default(1) }).parse(request.query).page;

  function get<T>(path: string, handler: (request: FastifyRequest, v: Viewer, admin: boolean) => Promise<T>) {
    app.get(`${SEKRETARIAT_PREFIX}${path}`, async (request, reply) => {
      reply.header("Cache-Control", "no-store");
      try {
        const context = await viewer(request, false);
        return reply.send(await handler(request, context.v, context.admin));
      } catch (error) {
        return fail(reply, error);
      }
    });
  }

  function write<T>(method: "POST" | "PATCH" | "DELETE", path: string, handler: (request: FastifyRequest, v: Viewer, admin: boolean) => Promise<T>, status = 200) {
    app.route({
      method,
      url: `${SEKRETARIAT_PREFIX}${path}`,
      handler: async (request, reply) => {
        reply.header("Cache-Control", "no-store");
        try {
          const context = await viewer(request, true);
          return reply.status(status).send(await handler(request, context.v, context.admin));
        } catch (error) {
          return fail(reply, error);
        }
      },
    });
  }

  // ---- context and launcher ----

  app.get(`${SEKRETARIAT_PREFIX}/context`, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      const context = await session(request);
      const view = await deps.directory.view();
      const person = view?.personByIdentity(context.identity) ?? null;
      const pengelola = await isSekretariatAdmin(deps.pool, context.identity);
      let peran = null;
      if (person && person.aktif) {
        const loaded = await loadPeran(deps.pool, { personId: person.id, actor: person.id, nama: person.nama }, pengelola);
        peran = { disposisi: loaded.disposisi, penerbitIds: [...loaded.penerbitIds] };
      }
      return reply.send({
        displayName: context.displayName,
        orang: person && person.aktif ? { id: person.id, nama: person.nama } : null,
        directoryTersedia: view !== null,
        pengelola,
        peran,
      });
    } catch (error) {
      return fail(reply, error);
    }
  });

  // sq-core-app-shell.md: the account menu is shown in every state, the refusal screen included.
  // The access check is deliberately not run here — see the Kerja route of the same name.
  app.get(`${SEKRETARIAT_PREFIX}/sesi`, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      const record = await deps.auth.getSession(readCookie(request.headers.cookie, SEKRETARIAT_SESSION_COOKIE_NAME));
      return reply.send({ displayName: record.displayName, username: record.username });
    } catch (error) {
      if (error instanceof HubAuthError) return sendSekretariatError(reply, 401, "unauthenticated", "Sesi Sekretariat tidak ada atau sudah berakhir.");
      return sendSekretariatError(reply, 503, "sekretariat_unavailable", "Sekretariat sedang tidak tersedia.");
    }
  });

  const launcher = deps.launcher;
  if (launcher) {
    app.get(`${SEKRETARIAT_PREFIX}/launcher`, async (request, reply) => {
      reply.header("Cache-Control", "no-store");
      let identity;
      try {
        const record = await deps.auth.getSession(readCookie(request.headers.cookie, SEKRETARIAT_SESSION_COOKIE_NAME));
        identity = { issuer: record.issuer, subject: record.subject };
      } catch (error) {
        if (error instanceof HubAuthError) return sendSekretariatError(reply, 401, "unauthenticated", "Sesi Sekretariat tidak ada atau sudah berakhir.");
        return reply.send({ applications: null, unavailable: true });
      }
      try {
        return reply.send(await launcherAnswer(launcher.applications, identity, launcher.hubOrigin));
      } catch {
        return reply.send({ applications: null, unavailable: true });
      }
    });
  }

  // ---- ringkasan, kotak masuk, disposisi ----

  get("/ringkasan", async (_request, v, isAdmin) => {
    const kotak = await deps.kotak.list(v, isAdmin);
    const mail = isAdmin ? await deps.mail.status() : null;
    return { kotak: kotak.items, peran: kotak.peran, mail };
  });

  get("/jenis", () => deps.buku.jenisList(true));
  get("/penerbit", () => deps.pengaturan.penerbitAktif());
  get("/kotak", (_request, v, isAdmin) => deps.kotak.list(v, isAdmin));
  get("/kotak/:id/surat", (request, v, isAdmin) => {
    const query = request.query as Record<string, string | undefined>;
    // `?q=a&q=b` arrives as an array; only a single string is a search.
    return deps.kotak.isi(v, isAdmin, params(request).id!, query.status, pageOf(request), typeof query.q === "string" ? query.q : undefined);
  });
  write("POST", "/kotak/:id/surat", (request, v, isAdmin) => deps.kotak.catatFisik(v, isAdmin, params(request).id!, fisikSchema.parse(body(request))), 201);
  get("/surat-masuk/:id", (request, v, isAdmin) => deps.kotak.detail(v, isAdmin, params(request).id!));
  write("POST", "/surat-masuk/:id/disposisi", (request, v, isAdmin) => deps.kotak.disposisi(v, isAdmin, params(request).id!, disposisiSchema.parse(body(request))), 201);
  write("POST", "/surat-masuk/:id/spam", (request, v, isAdmin) => deps.kotak.tandaiSpam(v, isAdmin, params(request).id!));
  write("POST", "/disposisi/:id/selesai", (request, v, isAdmin) => deps.kotak.selesai(v, isAdmin, params(request).id!, selesaiSchema.parse(body(request)).keterangan));

  // ---- surat keluar dan buku nomor ----

  get("/penerbit/:id/surat", (request, v, isAdmin) => deps.surat.list(v, isAdmin, params(request).id!, pageOf(request)));
  write("POST", "/penerbit/:id/surat", (request, v, isAdmin) => deps.surat.create(v, isAdmin, params(request).id!, suratCreateSchema.parse(body(request))), 201);
  write("POST", "/penerbit/:id/retroaktif", (request, v, isAdmin) => deps.surat.retroaktif(v, isAdmin, params(request).id!, retroaktifSchema.parse(body(request))), 201);
  get("/surat/:id", (request, v, isAdmin) => deps.surat.detail(v, isAdmin, params(request).id!));
  write("POST", "/surat/:id/terbit", (request, v, isAdmin) => deps.surat.terbitkan(v, isAdmin, params(request).id!));
  write("POST", "/surat/:id/batal", (request, v, isAdmin) => deps.surat.batalkan(v, isAdmin, params(request).id!, suratBatalSchema.parse(body(request)).alasan));
  get("/register", (request, v, isAdmin) => deps.buku.register(v, isAdmin, registerQuerySchema.parse(request.query)));
  write("POST", "/nomor/:id/batal", async (request, v, isAdmin) => {
    const peran = await loadPeran(deps.pool, v, isAdmin);
    return deps.buku.void(v, peran, params(request).id!, batalSchema.parse(body(request)).alasan);
  });

  // ---- berkas: unggah dan unduh ----

  void app.register(async (scope) => {
    scope.setErrorHandler((error, _request, reply) => {
      if ((error as { statusCode?: unknown }).statusCode === 413) {
        return sendSekretariatError(reply, 413, "berkas_terlalu_besar", `Berkas melebihi batas ${Math.round(deps.berkas.maxUploadBytes / 1024 / 1024)} MiB.`);
      }
      return sendSekretariatError(reply, 400, "tidak_sah", "Unggahan tidak sah.");
    });
    await scope.register(multipart, {
      limits: { fileSize: deps.berkas.maxUploadBytes, files: 1, fields: 0, parts: 1, headerPairs: 50 },
    });
    const owners = [
      { path: "/surat/:id/berkas", jenis: "surat_keluar" as const, allow: "pdf" as const, authorize: (v: Viewer, isAdmin: boolean, id: string) => deps.surat.authorizeUpload(v, isAdmin, id) },
      { path: "/surat-masuk/:id/berkas", jenis: "surat_masuk" as const, allow: "pindaian" as const, authorize: (v: Viewer, isAdmin: boolean, id: string) => deps.kotak.authorizeUpload(v, isAdmin, id) },
    ];
    for (const owner of owners) {
      scope.post(`${SEKRETARIAT_PREFIX}${owner.path}`, { bodyLimit: deps.berkas.maxUploadBytes + 64 * 1024 }, async (request, reply) => {
        reply.header("Cache-Control", "no-store");
        try {
          const context = await viewer(request, true);
          const ownerId = params(request).id!;
          await owner.authorize(context.v, context.admin, ownerId);
          await deps.berkas.assertDiskRoom();
          if (!request.isMultipart()) throw new SekretariatError(400, "tidak_sah", "Gunakan multipart/form-data.");
          const part = await request.file();
          if (!part) throw new SekretariatError(400, "tidak_sah", "Satu berkas wajib.");
          const stored = await deps.berkas.store(
            context.v.actor,
            { jenis: owner.jenis, id: ownerId },
            { filename: part.filename, stream: part.file, truncated: () => part.file.truncated },
            owner.allow,
          );
          return reply.status(201).send(stored);
        } catch (error) {
          return fail(reply, error);
        }
      });
    }
  });

  // Streams the file after the owner's own authorization; the stored name is never a disk path.
  app.get(`${SEKRETARIAT_PREFIX}/berkas/:id`, async (request, reply) => {
    try {
      const context = await viewer(request, false);
      const file = await deps.berkas.open(params(request).id!);
      if (file.pemilikJenis === "surat_keluar") await deps.surat.authorizeRead(context.v, context.admin, file.pemilikId);
      else await deps.kotak.authorizeRead(context.v, context.admin, file.pemilikId);
      const download = (request.query as Record<string, string | undefined>).unduh === "1" || !file.inline;
      const encoded = encodeURIComponent(file.nama).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
      reply
        .header("Cache-Control", "private, no-store")
        .header("Content-Type", file.mime)
        .header("Content-Length", String(file.ukuran))
        .header("X-Content-Type-Options", "nosniff")
        .header("Content-Security-Policy", "sandbox; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'")
        .header("Content-Disposition", `${download ? "attachment" : "inline"}; filename="berkas"; filename*=UTF-8''${encoded}`);
      return reply.send(file.stream);
    } catch (error) {
      return fail(reply, error);
    }
  });

  // ---- sekretariat_admin (§8–§9) ----

  function adminGet<T>(path: string, handler: (request: FastifyRequest) => Promise<T>) {
    app.get(`${SEKRETARIAT_ADMIN_PREFIX}${path}`, async (request, reply) => {
      reply.header("Cache-Control", "no-store");
      try {
        await admin(request, false);
        return reply.send(await handler(request));
      } catch (error) {
        return fail(reply, error);
      }
    });
  }

  function adminWrite<T>(method: "POST" | "PATCH" | "PUT" | "DELETE", path: string, handler: (request: FastifyRequest, actor: string) => Promise<T>, status = 200) {
    app.route({
      method,
      url: `${SEKRETARIAT_ADMIN_PREFIX}${path}`,
      handler: async (request, reply) => {
        reply.header("Cache-Control", "no-store");
        try {
          const { actor } = await admin(request, true);
          return reply.status(status).send(await handler(request, actor));
        } catch (error) {
          return fail(reply, error);
        }
      },
    });
  }

  adminGet("/penerbit", () => deps.pengaturan.penerbitList());
  adminWrite("POST", "/penerbit", (request, actor) => deps.pengaturan.buatPanitia(actor, panitiaSchema.parse(body(request))), 201);
  adminWrite("PATCH", "/penerbit/:id", (request, actor) => deps.pengaturan.ubahPenerbit(actor, params(request).id!, penerbitPatchSchema.parse(body(request))));
  // SEK-IMPL-003: people are picked by name and shown by name; the admin never types or reads a
  // `hcis:employee:<uuid>`. Same rule as Kerja's room admin: active people only, at least two
  // characters, 25 results, matched on name or NIP.
  adminGet("/orang", async (request) => {
    const q = z.object({ q: z.string().trim().max(100).default("") }).parse(request.query).q.toLocaleLowerCase();
    const view = await deps.directory.view();
    if (!view) throw new SekretariatError(503, "directory_belum_tersedia", "Organization Directory belum tersedia.");
    if (q.length < 2) return { items: [] };
    return {
      items: [...view.people.values()]
        .filter((person) => person.aktif && (person.nama.toLocaleLowerCase().includes(q) || person.nip.toLocaleLowerCase().includes(q)))
        .slice(0, 25)
        .map((person) => ({ id: person.id, nama: person.nama, unit: person.unitId ? view.units.get(person.unitId)?.nama ?? null : null })),
    };
  });
  const withNama = async <T extends { personId: string }>(list: { items: T[] }) => {
    const view = await deps.directory.view();
    return { items: list.items.map((item) => ({ ...item, nama: view?.people.get(item.personId)?.nama ?? null })) };
  };
  adminGet("/petugas", async () => withNama(await deps.pengaturan.petugasList()));
  adminWrite("POST", "/petugas", (request, actor) => deps.pengaturan.tambahPetugas(actor, petugasSchema.parse(body(request))), 201);
  adminWrite("POST", "/petugas/:id/cabut", (request, actor) => deps.pengaturan.cabutPetugas(actor, params(request).id!, cabutSchema.parse(body(request)).alasan));
  adminGet("/disposisi-pemegang", async () => withNama(await deps.pengaturan.pemegangDisposisiList()));
  adminWrite("POST", "/disposisi-pemegang", (request, actor) => deps.pengaturan.tambahPemegangDisposisi(actor, pemegangSchema.parse(body(request))), 201);
  adminWrite("POST", "/disposisi-pemegang/:id/cabut", (request, actor) => deps.pengaturan.cabutPemegangDisposisi(actor, params(request).id!, cabutSchema.parse(body(request)).alasan));
  adminGet("/jenis", () => deps.buku.jenisList(false));
  adminWrite("POST", "/nomor-awal", (request, actor) => deps.buku.raiseCounter(actor, nomorAwalSchema.parse(body(request))));
  adminGet("/mail", () => deps.mail.status());

  // ---- SEK-IMPL-002: mailboxes connected from the screen ----
  adminGet("/mailbox", async () => ({
    tersedia: deps.mailbox.tersedia,
    mailbox: await deps.mailbox.daftar(),
    kotak: await deps.mailbox.kotakPilihan(),
  }));
  adminWrite("POST", "/mailbox", (request, actor) => deps.mailbox.simpan(mailboxSchema.parse(body(request)), actor), 201);
  adminWrite("PUT", "/mailbox/:id", (request, actor) => deps.mailbox.simpan(mailboxSchema.parse(body(request)), actor, params(request).id!));
  adminWrite("POST", "/mailbox/:id/status", (request, actor) =>
    deps.mailbox.ubahStatus(params(request).id!, statusSchema.parse(body(request)).status, actor));
  adminWrite("DELETE", "/mailbox/:id", async (request, actor) => {
    await deps.mailbox.hapus(params(request).id!, actor);
    return null;
  }, 204);

  app.get(`${SEKRETARIAT_ADMIN_PREFIX}/register/export`, async (request, reply) => {
    try {
      const context = await viewer(request, false);
      if (!context.admin) throw new SekretariatError(403, "sekretariat_admin_required", "Anda belum ditetapkan sebagai pengelola Sekretariat.");
      const csv = await deps.buku.exportCsv(context.v, true, registerQuerySchema.parse(request.query));
      return reply
        .header("Cache-Control", "no-store")
        .header("Content-Type", "text/csv; charset=utf-8")
        .header("Content-Disposition", 'attachment; filename="register-nomor-surat.csv"')
        .send(csv);
    } catch (error) {
      return fail(reply, error);
    }
  });
}

/**
 * SEK-IMPL-001 §2: the `sekretariat-sq` client reuses the Hub auth code with its own
 * configuration and host-only `sq_sekretariat_session` cookie. Routes match only the
 * `sekretariat.` host — the kirim/kerja pattern.
 */
export function registerSekretariatAuthRoutes(app: FastifyInstance, input: { auth: HubAuthRuntime; publicOrigin: string; hubOrigin?: string }) {
  const origin = new URL(input.publicOrigin);
  const host = new RegExp(`^${origin.hostname.replace(/\./g, "\\.")}(:\\d+)?$`);
  const constraints = { host };

  // HUB-IMPL-025 §5.2: the "Akun berbeda" screen's API on this host.
  registerAccountMismatchRoutes(app, {
    auth: input.auth,
    publicOrigin: input.publicOrigin,
    applicationName: "Sekretariat SQ",
    sessionCookieName: SEKRETARIAT_SESSION_COOKIE_NAME,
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
        sessionToken: readCookie(request.headers.cookie, SEKRETARIAT_SESSION_COOKIE_NAME),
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
        readCookie(request.headers.cookie, SEKRETARIAT_OIDC_TRANSACTION_COOKIE_NAME),
        { ipAddress: request.ip || null, userAgent: request.headers["user-agent"]?.slice(0, 500) ?? null },
      );
      reply.raw.setHeader("Set-Cookie", result.setCookies);
      return reply.redirect("/");
    } catch (error) {
      app.log.warn({ event: "oidc_callback_refused", client: "sekretariat", code: oidcCallbackRefusalCode(error) }, "OIDC callback refused");
      if (sendAccountMismatch(reply, error, input.auth.clearTransactionCookie())) return reply;
      reply.header("Set-Cookie", input.auth.clearTransactionCookie());
      return reply.redirect("/?authError=oidc_failed");
    }
  });

  app.post("/auth/logout", { constraints }, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    if (request.headers.origin !== input.publicOrigin) {
      return sendSekretariatError(reply, 403, "origin_forbidden", "Permintaan harus dari halaman Sekretariat.");
    }
    const result = await input.auth.logout(readCookie(request.headers.cookie, SEKRETARIAT_SESSION_COOKIE_NAME), {
      ipAddress: request.ip || null,
      userAgent: request.headers["user-agent"]?.slice(0, 500) ?? null,
    });
    reply.header("Set-Cookie", result.clearCookie);
    return reply.send({ logoutUrl: result.logoutUrl?.href ?? null });
  });
}
