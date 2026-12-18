import { readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";

import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";

import type { ApplicationAccessService } from "../application-access/service.js";
import { HubOidcProvider } from "../hub-auth/oidc-provider.js";
import { PgHubAuthRepository } from "../hub-auth/repository.js";
import { moduleBackchannelLogoutPath, registerBackchannelLogoutRoute } from "../hub-auth/backchannel-routes.js";
import { createLogoutTokenVerifier } from "../hub-auth/logout-token.js";
import { HubAuthService, type HubAuthRuntime } from "../hub-auth/service.js";
import { HubTokenVault } from "../hub-auth/token-vault.js";
import { PgHubWorkspaceRepository, type HubWorkspaceApplicationSource } from "../hub-auth/workspace-repository.js";
import { KerjaAppreciations } from "./apresiasi.js";
import { KerjaSearch } from "./cari.js";
import { KerjaTemplates } from "./cetakan.js";
import { KerjaAnnouncements } from "./pengumuman.js";
import type { KerjaConfig } from "./config.js";
import { KerjaDirectory, type KerjaDirectorySource } from "./directory.js";
import { KerjaCards } from "./kartu.js";
import { assertMediaRoot, KerjaAttachments } from "./lampiran.js";
import { KerjaBulk } from "./massal.js";
import { KerjaBoards } from "./papan.js";
import { KerjaReminders } from "./pengingat.js";
import { KerjaPreferensi } from "./preferensi.js";
import { KerjaAnggaranVersi } from "./anggaran-versi.js";
import { KerjaIndikator } from "./indikator.js";
import { KerjaPintu } from "./pintu.js";
import { KerjaPintuKelola } from "./pintu-kelola.js";
import { KerjaPrograms } from "./program.js";
import { jakartaDate, jakartaHour, KerjaRooms } from "./ruang.js";
import { KERJA_OIDC_TRANSACTION_COOKIE_NAME, KERJA_SESSION_COOKIE_NAME, registerKerjaAuthRoutes, registerKerjaRoutes } from "./routes.js";
import { KerjaViews } from "./tampilan.js";
import { kirimSender, KerjaWaKeluar, logSender, nomorBelumAda, nomorDariDirectory, type KirimUntukKerja, type NomorWa } from "./wa.js";

export type KerjaLog = (entry: Record<string, unknown>, message: string) => void;

/**
 * Wires the Kerja SQ module (KERJA-IMPL-001, ADR-0011 pattern). It imports only auth, Application
 * Access and the Organization Directory reader from the rest of SQ Hub, so it can be extracted
 * later. No new process: the reminder worker and the daily jobs are timers in the API process.
 */
export interface KerjaModule {
  rooms: KerjaRooms;
  boards: KerjaBoards;
  cards: KerjaCards;
  bulk: KerjaBulk;
  templates: KerjaTemplates;
  announcements: KerjaAnnouncements;
  appreciations: KerjaAppreciations;
  views: KerjaViews;
  preferensi: KerjaPreferensi;
  programs: KerjaPrograms;
  versi: KerjaAnggaranVersi;
  indikator: KerjaIndikator;
  attachments: KerjaAttachments;
  search: KerjaSearch;
  reminders: KerjaReminders;
  directory: KerjaDirectory;
  register(app: FastifyInstance): void;
  runDaily(now?: Date): Promise<{ usulan: number | null; ruangBerakhir: number; berkasDibuang: number; kartuCetakan: number }>;
  start(log: KerjaLog): Promise<() => Promise<void>>;
}

export function createKerjaModule(input: {
  pool: Pool;
  config: KerjaConfig;
  keycloakIssuer: string;
  access: Pick<ApplicationAccessService, "checkAccess">;
  directorySource: KerjaDirectorySource;
  workspaceApplications?: HubWorkspaceApplicationSource;
  hubOrigin?: string;
  secureCookies?: boolean;
  /** HUB-IMPL-025 §3: the SQ-GATE marker cookie's name; one per environment. */
  gateCookieName?: string;
  /**
   * KERJA-IMPL-002 §7.1: Kirim SQ in this same process, used as the `kerja` consumer of its own
   * application card. Absent, or with the switch off, the `log` adapter stands in and sends nothing.
   */
  kirim?: KirimUntukKerja;
  /** Test seams. */
  auth?: HubAuthRuntime;
  now?: () => Date;
  freeBytes?: (path: string) => Promise<number>;
  log?: KerjaLog;
}): KerjaModule {
  const { pool, config } = input;
  const log: KerjaLog = (entry, message) => input.log?.(entry, message);
  const directory = new KerjaDirectory(input.directorySource, input.now);
  const rooms = new KerjaRooms(pool, directory, { roomQuotaBytes: config.roomQuotaBytes, ...(input.now ? { now: input.now } : {}) });
  const attachments = new KerjaAttachments(pool, directory, {
    mediaRoot: config.mediaRoot,
    maxUploadBytes: config.maxUploadBytes,
    roomQuotaBytes: config.roomQuotaBytes,
    minFreeDiskBytes: config.minFreeDiskBytes,
    ...(input.freeBytes ? { freeBytes: input.freeBytes } : {}),
  });
  // §7.1: the adapter is chosen once, here; nothing downstream knows which one it got.
  const waSender = config.waAktif && input.kirim
    ? kirimSender(input.kirim, config.waConsumer)
    : logSender((line, fields) => log({ event: line, ...fields }, "kerja whatsapp"));
  // §7.1: read per send, not captured once, so a number HCIS publishes today is used today. The
  // Directory itself caches for 30 s, so this costs one map build, not one query, per call.
  const bacaBuku = async (): Promise<NomorWa | null> => {
    const view = await directory.view();
    return view ? nomorDariDirectory(view) : null;
  };
  const bukuUntukKirim = async (): Promise<NomorWa> => {
    const buku = await bacaBuku();
    if (buku) return buku;
    // A Directory that cannot be read is not the same as nobody having a number. Without this
    // line an operator reads a silent WhatsApp as working (AGENTS.md §11: no silent fallback).
    log({ event: "kerja.wa.directory_mati" }, "kerja whatsapp");
    return nomorBelumAda();
  };
  const waKeluar = new KerjaWaKeluar(pool, waSender, bukuUntukKirim, (line, fields) => log({ event: line, ...fields }, "kerja whatsapp"));
  const wa = { keluar: waKeluar, origin: config.publicOrigin };
  const boards = new KerjaBoards(pool, directory, attachments, wa);
  const cards = new KerjaCards(pool, directory);
  const bulk = new KerjaBulk(pool, config.massalMaxKartu);
  const templates = new KerjaTemplates(pool, directory, { maxKartu: config.cetakanMaxKartu, ...(input.now ? { now: input.now } : {}) });
  const announcements = new KerjaAnnouncements(pool, directory, wa);
  const appreciations = new KerjaAppreciations(pool, directory);
  const views = new KerjaViews(pool);
  let searchConfig: string | null = null;
  const search = new KerjaSearch(pool, directory, async () => {
    if (!searchConfig) {
      const row = (await pool.query<{ cfg: string }>("SELECT nilai->>'konfigurasi' AS cfg FROM kerja_status WHERE kunci = 'pencarian'")).rows[0];
      searchConfig = row?.cfg === "indonesian" ? "indonesian" : "simple";
    }
    return searchConfig;
  }, () => config.cariLintasAktif);
  const reminders = new KerjaReminders(pool, wa);
  const preferensi = new KerjaPreferensi(pool);
  const programs = new KerjaPrograms(pool, directory, input.now ? { now: input.now } : {});
  const versi = new KerjaAnggaranVersi(pool, directory);
  const indikator = new KerjaIndikator(pool, directory, input.now ? { now: input.now } : {});
  // KERJA-IMPL-003: the requester path and the penanggung jawab's path, kept apart (D-2).
  const pintu = new KerjaPintu({ pool, directory, attachments, config });
  const pintuKelola = new KerjaPintuKelola(pool, config);
  const workspaceApplications = input.workspaceApplications ?? new PgHubWorkspaceRepository(pool);

  const auth = input.auth ?? new HubAuthService(
    new PgHubAuthRepository(pool),
    new HubOidcProvider({
      issuer: input.keycloakIssuer,
      clientId: config.oidc.clientId,
      clientSecret: config.oidc.clientSecret,
      redirectUri: `${config.publicOrigin}/api/auth/callback`,
      postLogoutRedirectUri: `${config.publicOrigin}/`,
    }),
    workspaceApplications,
    {
      sessionIdleHours: 8,
      sessionMaxHours: 12,
      transactionTtlMinutes: 10,
      secureCookies: input.secureCookies ?? true,
      cookieNames: { session: KERJA_SESSION_COOKIE_NAME, transaction: KERJA_OIDC_TRANSACTION_COOKIE_NAME },
      // HUB-IMPL-025 §3: the gate's host cookies (`_idt`, `_gerbang_cek`, `_kabar_akun`).
      cookiePrefix: "sq_kerja",
      ...(input.gateCookieName ? { gateCookieName: input.gateCookieName } : {}),
      sessionClientId: config.oidc.clientId,
    },
    new HubTokenVault(config.oidc.clientSecret),
  );

  async function runDaily(now: Date = input.now?.() ?? new Date()) {
    const comparison = await rooms.compareWithDirectory();
    if (comparison.skipped) log({ event: "kerja.directory_compare.skipped", reason: comparison.skipped }, "kerja directory comparison skipped");
    const ruangBerakhir = await rooms.expireCommittees();
    // KERJA-IMPL-002 §6.3: after the committees expire, so a room that ended yesterday bears nothing today.
    const cetakan = await templates.runScheduled(now);
    // Ids and error codes only, never card content (§10 nomor 7).
    for (const failure of cetakan.galat) log({ event: "kerja.cetakan.failed", ...failure }, "kerja scheduled cetakan failed");
    const berkasDibuang = await attachments.purgeDeleted();
    await removeStaleTemporaryFiles(config.mediaRoot, now);
    await pool.query(
      `INSERT INTO kerja_status (kunci, nilai) VALUES ('harian', $1) ON CONFLICT (kunci) DO UPDATE SET nilai = EXCLUDED.nilai, diperbarui_pada = now()`,
      [JSON.stringify({ tanggal: jakartaDate(now) })],
    );
    return { usulan: comparison.skipped ? null : comparison.created, ruangBerakhir, berkasDibuang, kartuCetakan: cetakan.kartu };
  }

  return {
    rooms,
    boards,
    cards,
    bulk,
    templates,
    announcements,
    appreciations,
    views,
    preferensi,
    programs,
    versi,
    indikator,
    attachments,
    search,
    reminders,
    directory,
    runDaily,
    register(app) {
      registerKerjaAuthRoutes(app, { auth, publicOrigin: config.publicOrigin });
      // HUB-IMPL-025 §7: the back-channel logout receiver, on its own unconstrained path because
      // Keycloak calls it over loopback. It verifies with this client's own id as audience and
      // then ends every session of that SSO session, in all six clients at once.
      registerBackchannelLogoutRoute(app, {
        path: moduleBackchannelLogoutPath("kerja"),
        client: "kerja",
        verify: createLogoutTokenVerifier({ issuer: input.keycloakIssuer, clientId: config.oidc.clientId }),
        revoke: (sid) => auth.revokeOidcSession(sid),
      });
      registerKerjaRoutes(app, {
        pool,
        auth,
        access: input.access,
        directory,
        rooms,
        boards,
        cards,
        bulk,
        templates,
        announcements,
        appreciations,
        views,
        preferensi,
        programs,
        versi,
        indikator,
        pintu,
        pintuKelola,
        // A Directory that has never synced, or one with no number in it, answers false: the
        // screens then say so plainly rather than offer a switch that cannot change anything.
        // This path does not log: /context is called constantly and the send path owns that line.
        waTersedia: async () => config.waAktif && ((await bacaBuku())?.tersedia() ?? false),
        attachments,
        search,
        publicOrigin: config.publicOrigin,
        launcher: { applications: workspaceApplications, ...(input.hubOrigin ? { hubOrigin: input.hubOrigin } : {}) },
        log,
      });
    },
    async start(startLog) {
      // Refuse to start without a writable media root instead of failing on the first upload.
      await assertMediaRoot(config.mediaRoot);
      const daily = async () => {
        const now = input.now?.() ?? new Date();
        if (jakartaHour(now) < config.directorySyncHour) return;
        const last = (await pool.query<{ tanggal: string }>("SELECT nilai->>'tanggal' AS tanggal FROM kerja_status WHERE kunci = 'harian'")).rows[0]?.tanggal;
        if (last === jakartaDate(now)) {
          // KERJA-IMPL-002 §6.3: a period that could not be born in the daily round (a failed
          // transaction, a board without an open column) is tried again on every later tick.
          const retry = await templates.runScheduled(now);
          if (retry.kartu > 0) startLog({ event: "kerja.cetakan.retried", kartu: retry.kartu }, "kerja scheduled cetakan born on a later round");
          return;
        }
        const result = await runDaily(now);
        startLog({ event: "kerja.daily", ...result }, "kerja daily jobs ran");
      };
      const timers = [
        loop(async () => {
          const sent = await reminders.runOnce(input.now?.() ?? new Date());
          if (sent > 0) startLog({ event: "kerja.reminders", sent }, "kerja reminders sent");
        }, config.reminderIntervalMs, startLog, "kerja.reminders"),
        loop(daily, 600_000, startLog, "kerja.daily"),
      ];
      return async () => {
        await Promise.all(timers.map((stop) => stop()));
      };
    },
  };
}

/** Temporary upload files older than a day belong to interrupted uploads. */
async function removeStaleTemporaryFiles(mediaRoot: string, now: Date) {
  const dir = join(mediaRoot, ".tmp");
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return;
  }
  for (const name of names) {
    const path = join(dir, name);
    const info = await stat(path).catch(() => null);
    if (info && now.getTime() - info.mtimeMs > 86_400_000) await rm(path, { force: true });
  }
}

/** One round at a time per loop; a failed round is logged without content and retried next tick. */
function loop(run: () => Promise<unknown>, intervalMs: number, log: KerjaLog, name: string): () => Promise<void> {
  let stopped = false;
  let running: Promise<void> | null = null;
  const tick = () => {
    if (stopped || running) return;
    const started = performance.now();
    running = run()
      .then(() => {
        const durationMs = Math.round(performance.now() - started);
        // §13 gate: p95 of a reminder round under 200 ms.
        if (durationMs > 200) log({ event: `${name}.slow`, durationMs }, "kerja round slower than 200 ms");
      })
      .catch((error: unknown) => log({ event: `${name}.failed`, errorType: error instanceof Error ? error.name : "unknown" }, "kerja round failed"))
      .finally(() => {
        running = null;
      });
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref();
  tick();
  return async () => {
    stopped = true;
    clearInterval(timer);
    await running;
  };
}
