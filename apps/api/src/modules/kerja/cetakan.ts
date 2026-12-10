import { randomUUID } from "node:crypto";

import type { Pool, PoolClient } from "pg";
import { z } from "zod";

import { isUuid, requireRoom, roomMembers, type Peran, type RuangAkses, type Tingkat, type Viewer } from "./access.js";
import { resolveAssignee, type FallbackReason, type OrgFacts } from "./checklist-engine.js";
import { invalid, KerjaError, notFound, withTransaction, writeHistory, type Db } from "./db.js";
import type { DirectoryView, KerjaDirectory } from "./directory.js";
import { sanitizeForDisplay, sanitizeHtml } from "./html.js";
import { assertAssignable, kategoriMenutup, notify } from "./papan.js";
import { describePenugasan, kerjaOrgFacts, penugasanSchema, storedPenugasan, type Penugasan } from "./penugasan.js";
import { jakartaDate, personRef } from "./ruang.js";

/**
 * KERJA-IMPL-002 §6 (D-13, D-14): cetakan. One entity with an optional schedule — `jadwal` set is
 * a "tugas berulang" born by the daily job, `jadwal` null is a "paket tugas" run with the button.
 * Both bear cards through the same path (`bear`), with day offsets counted from the tanggal jalan.
 */

const uuid = z.string().uuid();
const personId = z.string().regex(/^hcis:employee:[0-9a-f-]{36}$/);
const offset = z.number().int().min(-365).max(365).nullable();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** §16 nomor 3: twenty checklist items per baku card, counted over all its checklists. */
export const CETAKAN_MAX_BUTIR = 20;
/** DRAFT (§6.2): a card born from an offset is due at the end of the working day and starts in the morning, WIB. */
const JAM_TENGGAT = 16;
const JAM_MULAI = 8;
const STEP = 1024;
const SYSTEM_ACTOR = "system:cetakan";

const harian = z.object({ jenis: z.literal("harian") });
/** `hari`: 1 = Senin … 7 = Minggu. */
const mingguan = z.object({ jenis: z.literal("mingguan"), hari: z.number().int().min(1).max(7) });
const bulanan = z.object({ jenis: z.literal("bulanan"), tanggal: z.number().int().min(1).max(31) });
const tahunan = z.object({ jenis: z.literal("tahunan"), tanggal: z.number().int().min(1).max(31), bulan: z.number().int().min(1).max(12) });
export const jadwalSchema = z.discriminatedUnion("jenis", [harian.strict(), mingguan.strict(), bulanan.strict(), tahunan.strict()]);
export type Jadwal = z.infer<typeof jadwalSchema>;
/** As stored: the schedule plus `sejak`, the first date a period may carry (see migration 0032). */
const sejak = { sejak: isoDate };
const storedJadwalSchema = z.discriminatedUnion("jenis", [
  harian.extend(sejak).strict(), mingguan.extend(sejak).strict(), bulanan.extend(sejak).strict(), tahunan.extend(sejak).strict(),
]);
export type StoredJadwal = z.infer<typeof storedJadwalSchema>;

const butirSchema = z.object({ nama: z.string().trim().min(1).max(300), offset_hari: offset.default(null) }).strict();
const ceklisSchema = z.object({ nama: z.string().trim().min(1).max(120), butir: z.array(butirSchema).max(CETAKAN_MAX_BUTIR).default([]) }).strict();
const kartuSchema = z.object({
  kolom_id: uuid,
  judul: z.string().trim().min(1).max(200),
  uraian: z.string().max(40000).default(""),
  mulai_offset_hari: offset.default(null),
  tenggat_offset_hari: offset.default(null),
  orang: z.array(personId).max(20).default([]),
  // KERJA-IMPL-005 §3: one role rule, resolved when the card is born.
  penugasan: penugasanSchema.nullable().default(null),
  label: z.array(uuid).max(20).default([]),
  ceklis: z.array(ceklisSchema).max(CETAKAN_MAX_BUTIR).default([]),
}).strict();
export const cetakanSchema = z.object({
  nama: z.string().trim().min(1).max(120),
  jadwal: jadwalSchema.nullable(),
  lahir_h_minus: z.number().int().min(0).max(60).default(0),
  // The real limit is KERJA_CETAKAN_MAX_KARTU, enforced in the service so its message names it.
  kartu: z.array(kartuSchema).min(1).max(100),
}).strict();
export const cetakanAktifSchema = z.object({ aktif: z.boolean() }).strict();
export const cetakanDariKartuSchema = z.object({ nama: z.string().trim().min(1).max(120), kartu: z.array(uuid).min(1).max(100) }).strict();
/** KERJA-IMPL-005 §4: what a paket tugas is run for. Both optional; the old body `{}` still works. */
export const cetakanJalanSchema = z.object({ tanggal_acuan: isoDate.optional(), subjek: personId.optional() }).strict();
export const peranQuerySchema = z.object({ q: z.string().trim().max(100).default("") }).strict();
/** §4: how far the anchor may sit from today. The same bound as an offset (ADR-0016 OFFSET_MAX). */
const ACUAN_MAX_HARI = 365;

type CetakanInput = z.infer<typeof cetakanSchema>;
type KartuInput = CetakanInput["kartu"][number];

// ---- dates: plain YYYY-MM-DD in Asia/Jakarta, never a Date in local time ----

const DAY = 86_400_000;

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
}

/** A YYYY-MM-DD string that names a real calendar day (not 2026-02-30). */
function isRealDate(date: string): boolean {
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  const at = new Date(Date.UTC(year, month - 1, day));
  return at.getUTCFullYear() === year && at.getUTCMonth() === month - 1 && at.getUTCDate() === day;
}

export function diffDays(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);
}

function ymd(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** §6.3: a date of 29–31 in a shorter month falls on that month's last day, never in the next one. */
function clamped(year: number, month: number, day: number): string {
  return ymd(year, month, Math.min(day, new Date(Date.UTC(year, month, 0)).getUTCDate()));
}

function isoWeekday(date: string): number {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
}

/** The latest period date on or before `limit`. */
export function periodOnOrBefore(jadwal: Jadwal, limit: string): string {
  const [year, month] = limit.split("-").map(Number) as [number, number];
  if (jadwal.jenis === "harian") return limit;
  if (jadwal.jenis === "mingguan") return addDays(limit, -((isoWeekday(limit) - jadwal.hari + 7) % 7));
  if (jadwal.jenis === "bulanan") {
    const here = clamped(year, month, jadwal.tanggal);
    if (here <= limit) return here;
    return month === 1 ? clamped(year - 1, 12, jadwal.tanggal) : clamped(year, month - 1, jadwal.tanggal);
  }
  const here = clamped(year, jadwal.bulan, jadwal.tanggal);
  return here <= limit ? here : clamped(year - 1, jadwal.bulan, jadwal.tanggal);
}

/** The earliest period date after `date`. */
export function periodAfter(jadwal: Jadwal, date: string): string {
  const [year, month] = date.split("-").map(Number) as [number, number];
  if (jadwal.jenis === "harian") return addDays(date, 1);
  if (jadwal.jenis === "mingguan") return addDays(date, ((jadwal.hari - isoWeekday(date) + 6) % 7) + 1);
  if (jadwal.jenis === "bulanan") {
    const here = clamped(year, month, jadwal.tanggal);
    if (here > date) return here;
    return month === 12 ? clamped(year + 1, 1, jadwal.tanggal) : clamped(year, month + 1, jadwal.tanggal);
  }
  const here = clamped(year, jadwal.bulan, jadwal.tanggal);
  return here > date ? here : clamped(year + 1, jadwal.bulan, jadwal.tanggal);
}

/**
 * §6.3: cards are born H−n before the period date, so on `today` the period that is due is the
 * latest one dated on or before today + n. Only that one: a period missed while the server was
 * down for longer than a whole period is not born late (DRAFT, see the spec). A period dated
 * before `sejak` is never born.
 */
export function duePeriod(jadwal: StoredJadwal, lahirHMinus: number, today: string): string | null {
  // `lahirHMinus` is below the schedule's shortest interval (`maxLahirHMinus`), so at most one
  // period is dated between `sejak` and today + n without having been due before.
  const period = periodOnOrBefore(jadwal, addDays(today, lahirHMinus));
  return period >= jadwal.sejak ? period : null;
}

/**
 * §6.3: cards are born at most this many days ahead. It stays below the schedule's shortest
 * interval, so the window "born but not yet due" never holds two periods of one cetakan.
 */
export function maxLahirHMinus(jadwal: Jadwal): number {
  if (jadwal.jenis === "harian") return 0;
  if (jadwal.jenis === "mingguan") return 6;
  if (jadwal.jenis === "bulanan") return 27;
  return 60;
}

/** What the screen shows as "berikutnya": the period that will be born next, and on which day. */
export function upcomingPeriod(jadwal: StoredJadwal, lahirHMinus: number, today: string, lastPeriod: string | null): { periode: string; lahirPada: string } {
  const due = duePeriod(jadwal, lahirHMinus, today);
  if (due !== null && (lastPeriod === null || due > lastPeriod)) return { periode: due, lahirPada: today };
  let next = periodAfter(jadwal, addDays(today, lahirHMinus));
  // Also past the last period already born: lowering n must not offer a born period again.
  while (next < jadwal.sejak || (lastPeriod !== null && next <= lastPeriod)) next = periodAfter(jadwal, next);
  return { periode: next, lahirPada: addDays(next, -lahirHMinus) };
}

function instantAt(date: string, hour: number): Date {
  return new Date(`${date}T${String(hour).padStart(2, "0")}:00:00+07:00`);
}

function parseJadwal(raw: unknown): StoredJadwal | null {
  if (raw === null || raw === undefined) return null;
  const parsed = storedJadwalSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

function sameSchedule(a: Jadwal, b: Jadwal): boolean {
  const key = (j: Jadwal) => JSON.stringify([j.jenis, "hari" in j ? j.hari : null, "tanggal" in j ? j.tanggal : null, "bulan" in j ? j.bulan : null]);
  return key(a) === key(b);
}

interface CetakanRow {
  id: string;
  ruang_id: string;
  nama: string;
  jadwal: unknown;
  lahir_h_minus: number;
  aktif: boolean;
  terakhir_jalan_pada: Date | null;
  dibuat_oleh: string;
  dibuat_pada: Date;
}

interface Butir {
  nama: string;
  offset_hari: number | null;
}

interface ResolvedCard {
  kolomId: string;
  papanId: string;
  judul: string;
  uraian: string;
  uraianTeks: string;
  mulaiOffset: number | null;
  tenggatOffset: number | null;
  orang: string[];
  penugasan: Penugasan | null;
  label: string[];
  ceklis: Array<{ nama: string; butir: Butir[] }>;
}

/** KERJA-IMPL-005 §4: what one run is for. `pemilik` is the person who pressed the button. */
interface JalanKonteks {
  tanggalAcuan: string;
  subjek: string | null;
  pemilik: string | null;
}

export class KerjaTemplates {
  constructor(
    private readonly pool: Pool,
    private readonly directory: KerjaDirectory,
    private readonly options: { maxKartu: number; now?: () => Date },
  ) {}

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }

  private get batas() {
    return { kartu: this.options.maxKartu, butir: CETAKAN_MAX_BUTIR };
  }

  /** A cetakan resolves to its room; not a member of that room is the same 404 as a missing one. */
  private async require(db: Db, cetakanId: string, viewer: Viewer, tingkat: Tingkat): Promise<RuangAkses> {
    if (!isUuid(cetakanId)) notFound();
    const ruangId = (await db.query<{ ruang_id: string }>("SELECT ruang_id FROM kerja_cetakan WHERE id = $1", [cetakanId])).rows[0]?.ruang_id;
    if (!ruangId) notFound();
    return requireRoom(db, ruangId, viewer, tingkat);
  }

  /** Role rules need the Directory; without a synchronized one the caller fails closed (503). */
  private async requireDirectory(): Promise<DirectoryView> {
    const view = await this.directory.view();
    if (!view) throw new KerjaError(503, "directory_belum_tersedia", "Organization Directory belum tersedia.");
    return view;
  }

  // ---- reading (every role of the room) ----

  async list(viewer: Viewer, ruangId: string) {
    const akses = await requireRoom(this.pool, ruangId, viewer, "baca");
    const today = jakartaDate(this.now());
    const rows = await this.pool.query<CetakanRow & { jumlah: string; periode_terakhir: string | null }>(
      `SELECT c.id, c.ruang_id, c.nama, c.jadwal, c.lahir_h_minus, c.aktif, c.terakhir_jalan_pada, c.dibuat_oleh, c.dibuat_pada,
              (SELECT count(*) FROM kerja_cetakan_kartu k WHERE k.cetakan_id = c.id) AS jumlah,
              (SELECT max(j.periode) FROM kerja_cetakan_jalan j WHERE j.cetakan_id = c.id AND j.periode NOT LIKE 'manual:%') AS periode_terakhir
       FROM kerja_cetakan c WHERE c.ruang_id = $1 ORDER BY c.aktif DESC, lower(c.nama), c.id`,
      [ruangId],
    );
    return {
      peranSaya: akses.peran,
      batas: this.batas,
      items: rows.rows.map((row) => ({ ...head(row, today, row.periode_terakhir, akses.status), jumlahKartu: Number(row.jumlah) })),
    };
  }

  async get(viewer: Viewer, cetakanId: string) {
    const akses = await this.require(this.pool, cetakanId, viewer, "baca");
    const view = await this.directory.view();
    const row = (await this.pool.query<CetakanRow & { ruang_nama: string; periode_terakhir: string | null }>(
      `SELECT c.id, c.ruang_id, c.nama, c.jadwal, c.lahir_h_minus, c.aktif, c.terakhir_jalan_pada, c.dibuat_oleh, c.dibuat_pada, r.nama AS ruang_nama,
              (SELECT max(j.periode) FROM kerja_cetakan_jalan j WHERE j.cetakan_id = c.id AND j.periode NOT LIKE 'manual:%') AS periode_terakhir
       FROM kerja_cetakan c JOIN kerja_ruang r ON r.id = c.ruang_id WHERE c.id = $1`,
      [cetakanId],
    )).rows[0]!;
    const [cards, people, labels, lists, runs, members] = await Promise.all([
      this.pool.query<{
        id: string; papan_id: string; papan_nama: string; kolom_id: string; kolom_nama: string; kolom_dihapus: boolean; kolom_kategori: string;
        judul: string; uraian: string; tenggat_offset_hari: number | null; mulai_offset_hari: number | null;
        penugasan_jenis: string | null; penugasan_ref: string | null;
      }>(
        `SELECT k.id, k.papan_id, p.nama AS papan_nama, k.kolom_id, c.nama AS kolom_nama, c.dihapus AS kolom_dihapus, c.kategori AS kolom_kategori,
                k.judul, k.uraian, k.tenggat_offset_hari, k.mulai_offset_hari, k.penugasan_jenis, k.penugasan_ref
         FROM kerja_cetakan_kartu k JOIN kerja_papan p ON p.id = k.papan_id JOIN kerja_kolom c ON c.id = k.kolom_id
         WHERE k.cetakan_id = $1 ORDER BY k.urutan, k.id`,
        [cetakanId],
      ),
      this.pool.query<{ cetakan_kartu_id: string; person_id: string }>(
        "SELECT o.cetakan_kartu_id, o.person_id FROM kerja_cetakan_kartu_orang o JOIN kerja_cetakan_kartu k ON k.id = o.cetakan_kartu_id WHERE k.cetakan_id = $1 ORDER BY o.person_id",
        [cetakanId],
      ),
      this.pool.query<{ cetakan_kartu_id: string; id: string; nama: string; warna: string }>(
        `SELECT cl.cetakan_kartu_id, l.id, l.nama, l.warna FROM kerja_cetakan_kartu_label cl JOIN kerja_cetakan_kartu k ON k.id = cl.cetakan_kartu_id
         JOIN kerja_label l ON l.id = cl.label_id WHERE k.cetakan_id = $1 AND NOT l.dihapus ORDER BY l.nama`,
        [cetakanId],
      ),
      this.pool.query<{ cetakan_kartu_id: string; nama: string; butir: Butir[] }>(
        `SELECT c.cetakan_kartu_id, c.nama, c.butir FROM kerja_cetakan_ceklis c JOIN kerja_cetakan_kartu k ON k.id = c.cetakan_kartu_id
         WHERE k.cetakan_id = $1 ORDER BY c.urutan, c.id`,
        [cetakanId],
      ),
      this.pool.query<{ dijalankan_pada: Date; oleh: string; periode: string; kartu_dibuat: number; tanggal_acuan: string | null; subjek: string | null }>(
        `SELECT dijalankan_pada, oleh, periode, kartu_dibuat, to_char(tanggal_acuan, 'YYYY-MM-DD') AS tanggal_acuan, subjek
         FROM kerja_cetakan_jalan WHERE cetakan_id = $1 ORDER BY dijalankan_pada DESC, id DESC LIMIT 20`,
        [cetakanId],
      ),
      roomMembers(this.pool, row.ruang_id),
    ]);
    const actorRef = (actor: string) => actor.startsWith("hcis:employee:") ? personRef(view, actor) : { id: actor, nama: "Sistem", aktif: true };
    return {
      ...head(row, jakartaDate(this.now()), row.periode_terakhir, akses.status),
      ruang: { id: row.ruang_id, nama: row.ruang_nama, status: akses.status, peranSaya: akses.peran },
      dibuatOleh: actorRef(row.dibuat_oleh),
      dibuatPada: row.dibuat_pada.toISOString(),
      batas: this.batas,
      kartu: cards.rows.map((card) => ({
        id: card.id,
        papan: { id: card.papan_id, nama: card.papan_nama },
        // Not `tersedia`: the column was removed or now closes cards, so the card is born in the
        // board's first open column instead (§6.2).
        kolom: { id: card.kolom_id, nama: card.kolom_nama, tersedia: !card.kolom_dihapus && !kategoriMenutup(card.kolom_kategori) },
        judul: card.judul,
        uraian: sanitizeForDisplay(card.uraian),
        mulaiOffsetHari: card.mulai_offset_hari,
        tenggatOffsetHari: card.tenggat_offset_hari,
        // `anggota` false: this person left the room and is skipped when the cetakan runs (§6.2).
        orang: people.rows.filter((p) => p.cetakan_kartu_id === card.id).map((p) => ({ ...personRef(view, p.person_id), anggota: assignable(members, p.person_id) })),
        penugasan: ((stored) => (stored ? describePenugasan(view, stored) : null))(storedPenugasan(card.penugasan_jenis, card.penugasan_ref)),
        label: labels.rows.filter((l) => l.cetakan_kartu_id === card.id).map((l) => ({ id: l.id, nama: l.nama, warna: l.warna })),
        ceklis: lists.rows.filter((c) => c.cetakan_kartu_id === card.id).map((c) => ({
          nama: c.nama,
          butir: c.butir.map((item) => ({ nama: item.nama, offsetHari: item.offset_hari ?? null })),
        })),
      })),
      jalan: runs.rows.map((run) => ({
        pada: run.dijalankan_pada.toISOString(),
        oleh: actorRef(run.oleh),
        periode: run.periode.startsWith("manual:") ? null : run.periode,
        kartuDibuat: run.kartu_dibuat,
        tanggalAcuan: run.tanggal_acuan,
        subjek: run.subjek ? personRef(view, run.subjek) : null,
      })),
    };
  }

  /**
   * KERJA-IMPL-005 §3: active seats and units whose name contains `q`, twenty of each at most,
   * for the role-rule picker. The editor is pj-only, so is this list. Names only, no people.
   */
  async roleOptions(viewer: Viewer, ruangId: string, query: z.infer<typeof peranQuerySchema>) {
    await requireRoom(this.pool, ruangId, viewer, "kelola");
    const view = await this.requireDirectory();
    const needle = query.q.toLocaleLowerCase("id-ID");
    const matches = (name: string) => needle === "" || name.toLocaleLowerCase("id-ID").includes(needle);
    const byName = <T extends { nama: string; id: string }>(a: T, b: T) => a.nama.localeCompare(b.nama, "id-ID") || a.id.localeCompare(b.id);
    const jabatan = [...view.positions.values()]
      .filter((seat) => seat.aktif && (matches(seat.nama) || matches(view.units.get(seat.unitId)?.nama ?? "")))
      .sort(byName).slice(0, 20)
      .map((seat) => ({ id: seat.id, nama: seat.nama, unit: view.units.get(seat.unitId)?.nama ?? null }));
    const unit = [...view.units.values()].filter((item) => item.aktif && matches(item.nama)).sort(byName).slice(0, 20)
      .map((item) => ({ id: item.id, nama: item.nama }));
    return { jabatan, unit };
  }

  // ---- authoring (pj, §9) ----

  async create(viewer: Viewer, ruangId: string, input: CetakanInput) {
    await requireRoom(this.pool, ruangId, viewer, "kelola");
    assertLahirHMinus(input);
    const id = randomUUID();
    const now = this.now();
    await withTransaction(this.pool, async (client) => {
      const cards = await this.resolve(client, ruangId, input.kartu, input.jadwal !== null);
      await client.query(
        "INSERT INTO kerja_cetakan (id, ruang_id, nama, jadwal, lahir_h_minus, dibuat_oleh) VALUES ($1, $2, $3, $4, $5, $6)",
        [id, ruangId, input.nama, input.jadwal ? JSON.stringify({ ...input.jadwal, sejak: jakartaDate(now) }) : null, input.jadwal ? input.lahir_h_minus : 0, viewer.actor],
      );
      await this.writeCards(client, id, cards);
    });
    // A tugas berulang whose period is already due is born now, not at tomorrow's daily round.
    if (input.jadwal) await this.bearNow(now, id);
    return { id };
  }

  /** Replaces the whole content: the editor always sends every baku card. */
  async update(viewer: Viewer, cetakanId: string, input: CetakanInput) {
    const akses = await this.require(this.pool, cetakanId, viewer, "kelola");
    assertLahirHMinus(input);
    const now = this.now();
    await withTransaction(this.pool, async (client) => {
      const current = (await client.query<{ jadwal: unknown }>("SELECT jadwal FROM kerja_cetakan WHERE id = $1 FOR UPDATE", [cetakanId])).rows[0]!;
      const cards = await this.resolve(client, akses.ruangId, input.kartu, input.jadwal !== null);
      const before = parseJadwal(current.jadwal);
      // An unchanged schedule keeps its `sejak`; a new one starts counting from today.
      const jadwal = input.jadwal ? { ...input.jadwal, sejak: before && sameSchedule(before, input.jadwal) ? before.sejak : jakartaDate(now) } : null;
      await client.query(
        "UPDATE kerja_cetakan SET nama = $2, jadwal = $3, lahir_h_minus = $4, diperbarui_pada = now() WHERE id = $1",
        [cetakanId, input.nama, jadwal ? JSON.stringify(jadwal) : null, jadwal ? input.lahir_h_minus : 0],
      );
      await client.query("DELETE FROM kerja_cetakan_kartu WHERE cetakan_id = $1", [cetakanId]);
      await this.writeCards(client, cetakanId, cards);
    });
    if (input.jadwal) await this.bearNow(now, cetakanId);
    return { id: cetakanId };
  }

  /** There is no delete: a cetakan that is no longer wanted is switched off and keeps its run history. */
  async setActive(viewer: Viewer, cetakanId: string, aktif: boolean) {
    await this.require(this.pool, cetakanId, viewer, "kelola");
    const now = this.now();
    const row = (await this.pool.query<{ jadwal: unknown }>(
      // Switching a schedule back on restarts `sejak`, so periods that passed while it was off are not born late.
      `UPDATE kerja_cetakan SET aktif = $2, diperbarui_pada = now(),
         jadwal = CASE WHEN $2 AND NOT aktif AND jadwal IS NOT NULL THEN jsonb_set(jadwal, '{sejak}', to_jsonb($3::text)) ELSE jadwal END
       WHERE id = $1 RETURNING jadwal`,
      [cetakanId, aktif, jakartaDate(now)],
    )).rows[0]!;
    if (aktif && row.jadwal !== null) await this.bearNow(now, cetakanId);
    return { id: cetakanId };
  }

  /**
   * §6.4: a paket tugas made from cards that already exist. Title, description, labels, assignees
   * and checklists come along; attachments, comments and the closed state do not. Deadlines become
   * day offsets from the earliest deadline among the chosen cards. Cards outside this room are
   * skipped and only counted (§10 nomor 2).
   */
  async fromCards(viewer: Viewer, ruangId: string, input: z.infer<typeof cetakanDariKartuSchema>) {
    await requireRoom(this.pool, ruangId, viewer, "kelola");
    const ids = [...new Set(input.kartu)];
    const id = randomUUID();
    const result = await withTransaction(this.pool, async (client) => {
      const cards = (await client.query<{
        id: string; kolom_id: string; papan_id: string; kategori: string; kolom_dihapus: boolean; judul: string; uraian: string; uraian_teks: string;
        mulai_pada: Date | null; tenggat_pada: Date | null;
      }>(
        `SELECT k.id, k.kolom_id, c.papan_id, c.kategori, c.dihapus AS kolom_dihapus, k.judul, k.uraian, k.uraian_teks, k.mulai_pada, k.tenggat_pada
         FROM kerja_kartu k JOIN kerja_kolom c ON c.id = k.kolom_id
         WHERE k.id = ANY($1::uuid[]) AND k.ruang_id = $2 AND NOT k.arsip
         ORDER BY k.tenggat_pada NULLS LAST, k.dibuat_pada, k.id`,
        [ids, ruangId],
      )).rows;
      if (cards.length === 0) invalid("Tidak ada kartu di ruang ini yang bisa dijadikan paket tugas.", "tidak_ada_kartu");
      if (cards.length > this.options.maxKartu) throw new KerjaError(400, "terlalu_banyak", `Satu paket tugas dibatasi ${this.options.maxKartu} kartu.`);
      const deadlines = cards.filter((card) => card.tenggat_pada).map((card) => jakartaDate(card.tenggat_pada!));
      const base = deadlines.length > 0 ? deadlines.reduce((a, b) => (a < b ? a : b)) : null;
      const relative = (at: Date | null): number | null => {
        if (!base || !at) return null;
        const days = diffDays(base, jakartaDate(at));
        if (days < -365 || days > 365) invalid("Rentang tanggal kartu terpilih lebih dari 365 hari dari tenggat paling awal.", "rentang_terlalu_lebar");
        return days;
      };
      const members = await roomMembers(client, ruangId);
      const resolved: ResolvedCard[] = [];
      for (const card of cards) {
        // A finished card sits in a closing column; its copy is born in the board's first open one.
        const kolomId = !card.kolom_dihapus && !kategoriMenutup(card.kategori) ? card.kolom_id : await firstOpenColumn(client, card.papan_id);
        if (!kolomId) throw new KerjaError(409, "kolom_selesai", "Papan kartu terpilih tidak punya kolom terbuka.");
        const people = (await client.query<{ person_id: string }>("SELECT person_id FROM kerja_kartu_orang WHERE kartu_id = $1 ORDER BY person_id", [card.id])).rows
          .map((row) => row.person_id).filter((person) => assignable(members, person));
        const labels = (await client.query<{ id: string }>(
          "SELECT l.id FROM kerja_kartu_label kl JOIN kerja_label l ON l.id = kl.label_id WHERE kl.kartu_id = $1 AND NOT l.dihapus AND l.papan_id = $2",
          [card.id, card.papan_id],
        )).rows.map((row) => row.id);
        const lists = (await client.query<{ id: string; nama: string }>("SELECT id, nama FROM kerja_ceklis WHERE kartu_id = $1 AND NOT dihapus ORDER BY urutan, id", [card.id])).rows;
        const ceklis: ResolvedCard["ceklis"] = [];
        for (const list of lists) {
          const items = (await client.query<{ nama: string; tenggat_pada: Date | null }>(
            "SELECT nama, tenggat_pada FROM kerja_ceklis_item WHERE ceklis_id = $1 AND NOT dihapus ORDER BY urutan, id",
            [list.id],
          )).rows;
          ceklis.push({ nama: list.nama, butir: items.map((item) => ({ nama: item.nama, offset_hari: relative(item.tenggat_pada) })) });
        }
        // The message never names the card (§10 nomor 7).
        if (ceklis.length > CETAKAN_MAX_BUTIR || ceklis.reduce((sum, list) => sum + list.butir.length, 0) > CETAKAN_MAX_BUTIR) {
          throw new KerjaError(400, "butir_terlalu_banyak", `Salah satu kartu punya lebih dari ${CETAKAN_MAX_BUTIR} ceklis atau butir ceklis; paket tugas dibatasi ${CETAKAN_MAX_BUTIR} per kartu.`);
        }
        const tenggat = relative(card.tenggat_pada);
        resolved.push({
          kolomId, papanId: card.papan_id, judul: card.judul, uraian: card.uraian, uraianTeks: card.uraian_teks,
          // A start is kept only next to a deadline of its own card.
          mulaiOffset: tenggat === null ? null : relative(card.mulai_pada), tenggatOffset: tenggat, orang: people, penugasan: null, label: labels, ceklis,
        });
      }
      await client.query("INSERT INTO kerja_cetakan (id, ruang_id, nama, jadwal, lahir_h_minus, dibuat_oleh) VALUES ($1, $2, $3, NULL, 0, $4)", [id, ruangId, input.nama, viewer.actor]);
      await this.writeCards(client, id, resolved);
      return { kartu: cards.length, dilewati: ids.length - cards.length };
    });
    return { id, ...result };
  }

  // ---- running ----

  /**
   * §9: pj and anggota run a paket tugas. KERJA-IMPL-005 §4: offsets count from the chosen
   * `tanggal_acuan` (the activity date; today when none is given, as before), and the run may name
   * the person it is about. The person who presses the button owns the run (ADR-0016 D3).
   */
  async run(viewer: Viewer, cetakanId: string, input: z.infer<typeof cetakanJalanSchema> = {}) {
    const akses = await this.require(this.pool, cetakanId, viewer, "kerja");
    const today = jakartaDate(this.now());
    const tanggalAcuan = input.tanggal_acuan ?? today;
    if (!isRealDate(tanggalAcuan) || Math.abs(diffDays(today, tanggalAcuan)) > ACUAN_MAX_HARI) {
      invalid(`Tanggal acuan paling jauh ${ACUAN_MAX_HARI} hari dari hari ini.`, "tanggal_acuan_tidak_sah");
    }
    if (input.subjek && !(await roomMembers(this.pool, akses.ruangId)).has(input.subjek)) {
      invalid("Orang yang bersangkutan harus anggota ruang ini.", "subjek_bukan_anggota");
    }
    const konteks: JalanKonteks = { tanggalAcuan, subjek: input.subjek ?? null, pemilik: viewer.personId };
    const kartuDibuat = await withTransaction(this.pool, async (client) => {
      const row = (await client.query<{ ruang_id: string; jadwal: unknown; aktif: boolean }>("SELECT ruang_id, jadwal, aktif FROM kerja_cetakan WHERE id = $1 FOR UPDATE", [cetakanId])).rows[0]!;
      if (row.jadwal !== null) throw new KerjaError(409, "cetakan_berjadwal", "Tugas berulang lahir sendiri sesuai jadwalnya.");
      if (!row.aktif) throw new KerjaError(409, "cetakan_nonaktif", "Paket tugas ini dinonaktifkan. Aktifkan dulu untuk menjalankannya.");
      const run = (await client.query<{ id: string }>(
        "INSERT INTO kerja_cetakan_jalan (cetakan_id, oleh, periode, tanggal_acuan, subjek) VALUES ($1, $2, $3, $4, $5) RETURNING id",
        [cetakanId, viewer.actor, `manual:${randomUUID()}`, konteks.tanggalAcuan, konteks.subjek],
      )).rows[0]!;
      const created = await this.bear(client, cetakanId, row.ruang_id, konteks, viewer.actor, viewer.personId);
      await client.query("UPDATE kerja_cetakan_jalan SET kartu_dibuat = $2 WHERE id = $1", [run.id, created]);
      await client.query("UPDATE kerja_cetakan SET terakhir_jalan_pada = now() WHERE id = $1", [cetakanId]);
      return created;
    });
    return { kartuDibuat };
  }

  /**
   * §6.3, called by the daily job (and right after a schedule is saved, for that cetakan only).
   * Rooms that are archived, and committee rooms past their end date, do not run. One cetakan that
   * fails is counted and does not stop the others: its period stays unborn (the whole transaction
   * rolls back) and the next round tries it again. The module runs a round every ten minutes after
   * the daily hour, so this is also the retry; a round with nothing due costs one query.
   * `galat` names the cetakan and an error code for the log, never card content.
   */
  async runScheduled(now: Date, onlyId?: string): Promise<{ kartu: number; gagal: number; galat: Array<{ cetakanId: string; kode: string }> }> {
    const today = jakartaDate(now);
    const due = await this.pool.query<{ id: string; ruang_id: string; jadwal: unknown; lahir_h_minus: number; periode_terakhir: string | null }>(
      `SELECT c.id, c.ruang_id, c.jadwal, c.lahir_h_minus,
              (SELECT max(j.periode) FROM kerja_cetakan_jalan j WHERE j.cetakan_id = c.id AND j.periode NOT LIKE 'manual:%') AS periode_terakhir
       FROM kerja_cetakan c JOIN kerja_ruang r ON r.id = c.ruang_id
       WHERE c.aktif AND c.jadwal IS NOT NULL AND r.status = 'aktif' AND (r.berakhir_pada IS NULL OR r.berakhir_pada >= $1::date)
         AND ($2::uuid IS NULL OR c.id = $2)
       ORDER BY c.dibuat_pada, c.id`,
      [today, onlyId ?? null],
    );
    let kartu = 0;
    const galat: Array<{ cetakanId: string; kode: string }> = [];
    for (const row of due.rows) {
      // Cheap skip without a transaction; the unique key below stays the real guard.
      const seen = parseJadwal(row.jadwal);
      const expected = seen ? duePeriod(seen, row.lahir_h_minus, today) : null;
      if (expected === null || (row.periode_terakhir !== null && expected <= row.periode_terakhir)) continue;
      try {
        kartu += await withTransaction(this.pool, async (client) => {
          const current = (await client.query<{ jadwal: unknown; lahir_h_minus: number; aktif: boolean }>(
            "SELECT jadwal, lahir_h_minus, aktif FROM kerja_cetakan WHERE id = $1 FOR UPDATE",
            [row.id],
          )).rows[0]!;
          const jadwal = parseJadwal(current.jadwal);
          if (!jadwal || !current.aktif) return 0;
          const period = duePeriod(jadwal, current.lahir_h_minus, today);
          if (period === null) return 0;
          // The idempotency key: a second round on the same date finds the period taken and stops here.
          const run = (await client.query<{ id: string }>(
            "INSERT INTO kerja_cetakan_jalan (cetakan_id, oleh, periode, tanggal_acuan) VALUES ($1, $2, $3, $4) ON CONFLICT (cetakan_id, periode) DO NOTHING RETURNING id",
            [row.id, SYSTEM_ACTOR, period, period],
          )).rows[0];
          if (!run) return 0;
          // An unattended run has no subject and no owner: a card that falls back is born without
          // an assignee and lands on the room's yatim list (ADR-0016 D3).
          const created = await this.bear(client, row.id, row.ruang_id, { tanggalAcuan: period, subjek: null, pemilik: null }, SYSTEM_ACTOR, null);
          await client.query("UPDATE kerja_cetakan_jalan SET kartu_dibuat = $2 WHERE id = $1", [run.id, created]);
          await client.query("UPDATE kerja_cetakan SET terakhir_jalan_pada = now() WHERE id = $1", [row.id]);
          return created;
        });
      } catch (error) {
        const code = (error as { code?: unknown }).code;
        galat.push({ cetakanId: row.id, kode: error instanceof KerjaError ? error.code : typeof code === "string" ? `pg:${code}` : "tidak_dikenal" });
      }
    }
    return { kartu, gagal: galat.length, galat };
  }

  /** After a save: the cetakan is already committed, so a failure here is left to the next round. */
  private async bearNow(now: Date, cetakanId: string): Promise<void> {
    try {
      await this.runScheduled(now, cetakanId);
    } catch {
      // Nothing to undo and nothing to tell the author: the next round bears the period.
    }
  }

  // ---- internals ----

  /** Checks every baku card against the room as it is now, and cleans its description. */
  /** `berulang`: a tugas berulang has no subject, so the two subject rules can never find anyone there. */
  private async resolve(db: Db, ruangId: string, cards: KartuInput[], berulang: boolean): Promise<ResolvedCard[]> {
    if (cards.length > this.options.maxKartu) throw new KerjaError(400, "terlalu_banyak", `Satu cetakan dibatasi ${this.options.maxKartu} kartu.`);
    const members = await roomMembers(db, ruangId);
    const columns = new Map((await db.query<{ id: string; papan_id: string; kategori: string }>(
      `SELECT k.id, k.papan_id, k.kategori FROM kerja_kolom k JOIN kerja_papan p ON p.id = k.papan_id
       WHERE k.id = ANY($1::uuid[]) AND p.ruang_id = $2 AND NOT k.dihapus`,
      [[...new Set(cards.map((card) => card.kolom_id))], ruangId],
    )).rows.map((row) => [row.id, row]));
    // KERJA-IMPL-005 §3: a seat or unit must exist and be active in the Directory when it is chosen.
    const needsDirectory = cards.some((card) => card.penugasan?.jenis === "POSITION" || card.penugasan?.jenis === "UNIT");
    const view = needsDirectory ? await this.requireDirectory() : null;
    const resolved: ResolvedCard[] = [];
    for (const card of cards) {
      const column = columns.get(card.kolom_id);
      if (!column) invalid("Kolom tujuan harus kolom di ruang ini.", "kolom_tidak_sah");
      if (card.penugasan?.jenis === "POSITION" && view?.positions.get(card.penugasan.ref)?.aktif !== true) {
        invalid("Jabatan untuk penugasan tidak aktif di Organization Directory.", "penugasan_tidak_sah");
      }
      if (card.penugasan?.jenis === "UNIT" && view?.units.get(card.penugasan.ref)?.aktif !== true) {
        invalid("Unit untuk penugasan tidak aktif di Organization Directory.", "penugasan_tidak_sah");
      }
      if (berulang && (card.penugasan?.jenis === "SUBJECT" || card.penugasan?.jenis === "SUBJECT_MANAGER")) {
        invalid("Tugas berulang tidak punya orang yang bersangkutan. Pilih penugasan lain.", "penugasan_tidak_sah");
      }
      if (kategoriMenutup(column.kategori)) invalid("Kartu baru lahir di kolom yang belum selesai.", "kolom_selesai");
      if (card.mulai_offset_hari !== null && card.tenggat_offset_hari !== null && card.mulai_offset_hari > card.tenggat_offset_hari) {
        invalid("Hari mulai tidak boleh sesudah hari tenggat.", "tanggal_tidak_sah");
      }
      const orang = [...new Set(card.orang)];
      assertAssignable(orang, members);
      const label = [...new Set(card.label)];
      if (label.length > 0) {
        const valid = await db.query("SELECT 1 FROM kerja_label WHERE id = ANY($1::uuid[]) AND papan_id = $2 AND NOT dihapus", [label, column.papan_id]);
        if (valid.rowCount !== label.length) invalid("Label harus milik papan tujuan kartu.", "label_tidak_sah");
      }
      if (card.ceklis.reduce((sum, list) => sum + list.butir.length, 0) > CETAKAN_MAX_BUTIR) {
        throw new KerjaError(400, "butir_terlalu_banyak", `Satu kartu dibatasi ${CETAKAN_MAX_BUTIR} butir ceklis.`);
      }
      const uraian = sanitizeHtml(card.uraian, (id) => members.has(id));
      resolved.push({
        kolomId: card.kolom_id, papanId: column.papan_id, judul: card.judul, uraian: uraian.html, uraianTeks: uraian.text.slice(0, 20000),
        mulaiOffset: card.mulai_offset_hari, tenggatOffset: card.tenggat_offset_hari, orang, penugasan: card.penugasan, label,
        ceklis: card.ceklis.map((list) => ({ nama: list.nama, butir: list.butir.map((item) => ({ nama: item.nama, offset_hari: item.offset_hari })) })),
      });
    }
    return resolved;
  }

  private async writeCards(client: PoolClient, cetakanId: string, cards: ResolvedCard[]): Promise<void> {
    for (const [index, card] of cards.entries()) {
      const id = randomUUID();
      await client.query(
        `INSERT INTO kerja_cetakan_kartu (id, cetakan_id, urutan, papan_id, kolom_id, judul, uraian, uraian_teks, tenggat_offset_hari, mulai_offset_hari,
           penugasan_jenis, penugasan_ref)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          id, cetakanId, index, card.papanId, card.kolomId, card.judul, card.uraian, card.uraianTeks, card.tenggatOffset, card.mulaiOffset,
          card.penugasan?.jenis ?? null, card.penugasan && "ref" in card.penugasan ? card.penugasan.ref : null,
        ],
      );
      for (const person of card.orang) await client.query("INSERT INTO kerja_cetakan_kartu_orang (cetakan_kartu_id, person_id) VALUES ($1, $2)", [id, person]);
      for (const label of card.label) await client.query("INSERT INTO kerja_cetakan_kartu_label (cetakan_kartu_id, label_id) VALUES ($1, $2)", [id, label]);
      for (const [order, list] of card.ceklis.entries()) {
        await client.query(
          "INSERT INTO kerja_cetakan_ceklis (id, cetakan_kartu_id, urutan, nama, butir) VALUES ($1, $2, $3, $4, $5)",
          [randomUUID(), id, order, list.nama, JSON.stringify(list.butir)],
        );
      }
    }
  }

  /**
   * Bears every baku card of one cetakan for one tanggal jalan and returns how many were created.
   * A default assignee who is no longer pj or anggota is skipped, never a failure (§6.2); a column
   * that is gone or now closes cards is replaced by the board's first open column. A board with no
   * open column at all fails the whole run (409): nothing is born and no period is consumed, so a
   * tugas berulang is born on a later round once the board has an open column again.
   *
   * KERJA-IMPL-005 §5 (ADR-0016 D3): a role rule is resolved through the shared engine against the
   * Directory as it is now. A card whose baku named someone (a person or a role) but would be born
   * with nobody goes to the run's owner, with the reason in its history; an unattended run has no
   * owner, so that card is born without an assignee and lands on the yatim list, as before.
   */
  private async bear(client: PoolClient, cetakanId: string, ruangId: string, konteks: JalanKonteks, actor: string, actorPerson: string | null): Promise<number> {
    const tanggalJalan = konteks.tanggalAcuan;
    const members = await roomMembers(client, ruangId);
    const cards = (await client.query<{
      id: string; papan_id: string; kolom_id: string; judul: string; uraian: string; tenggat_offset_hari: number | null; mulai_offset_hari: number | null;
      penugasan_jenis: string | null; penugasan_ref: string | null;
    }>(
      `SELECT id, papan_id, kolom_id, judul, uraian, tenggat_offset_hari, mulai_offset_hari, penugasan_jenis, penugasan_ref
       FROM kerja_cetakan_kartu WHERE cetakan_id = $1 ORDER BY urutan, id`,
      [cetakanId],
    )).rows;
    // The Directory is read only when a role rule needs it; without it the run fails (503) and a
    // tugas berulang is retried on a later round, like any other failed run.
    const facts: OrgFacts | null = cards.some((card) => card.penugasan_jenis) ? kerjaOrgFacts(await this.requireDirectory(), members) : null;
    const pemilik = konteks.pemilik && assignable(members, konteks.pemilik) ? konteks.pemilik : null;
    // Lock first, read after: every column of the target boards, in one fixed order, so two runs
    // never wait on each other and a column cannot be removed or turned into a closing one between
    // choosing it and bearing the card into it.
    const columns = (await client.query<{ id: string; papan_id: string; dihapus: boolean; kategori: string; urutan: number }>(
      "SELECT id, papan_id, dihapus, kategori, urutan FROM kerja_kolom WHERE papan_id = ANY($1::uuid[]) ORDER BY id FOR UPDATE",
      [[...new Set(cards.map((card) => card.papan_id))]],
    )).rows;
    const open = columns.filter((column) => !column.dihapus && !kategoriMenutup(column.kategori));
    const targets = new Map<string, string>();
    for (const card of cards) {
      const own = open.find((column) => column.id === card.kolom_id);
      const fallback = open.filter((column) => column.papan_id === card.papan_id).sort((a, b) => a.urutan - b.urutan || a.id.localeCompare(b.id))[0];
      const target = own ?? fallback;
      if (!target) throw new KerjaError(409, "kolom_selesai", "Salah satu papan tujuan cetakan ini tidak punya kolom terbuka.");
      targets.set(card.id, target.id);
    }

    let created = 0;
    for (const card of cards) {
      const kolomId = targets.get(card.id)!;
      const id = randomUUID();
      const uraian = sanitizeHtml(card.uraian, (person) => members.has(person));
      const named = (await client.query<{ person_id: string }>("SELECT person_id FROM kerja_cetakan_kartu_orang WHERE cetakan_kartu_id = $1 ORDER BY person_id", [card.id])).rows
        .map((row) => row.person_id);
      const assigned: Array<{ person: string; catatan: Record<string, unknown> }> = named
        .filter((person) => assignable(members, person)).map((person) => ({ person, catatan: {} }));
      let alasan: FallbackReason | null = named.length > 0 && assigned.length === 0 ? "NOT_ELIGIBLE" : null;
      const rule = storedPenugasan(card.penugasan_jenis, card.penugasan_ref);
      if (rule && facts) {
        const resolution = resolveAssignee({ kind: rule.jenis, ref: "ref" in rule ? rule.ref : null }, { subjectId: konteks.subjek, ownerId: null, facts });
        if (resolution.assigneeId && !assigned.some((entry) => entry.person === resolution.assigneeId)) {
          assigned.push({ person: resolution.assigneeId, catatan: { penugasan: rule.jenis } });
        }
        if (resolution.fallback && !alasan) alasan = resolution.fallback;
      }
      if (assigned.length === 0 && alasan && pemilik) assigned.push({ person: pemilik, catatan: { pemilik: true, alasan } });
      const position = await client.query<{ posisi: string }>("SELECT COALESCE(max(posisi), 0) + $2 AS posisi FROM kerja_kartu WHERE kolom_id = $1 AND NOT arsip", [kolomId, STEP]);
      await client.query(
        `INSERT INTO kerja_kartu (id, ruang_id, kolom_id, judul, uraian, uraian_teks, mulai_pada, tenggat_pada, posisi, dibuat_oleh)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          id, ruangId, kolomId, card.judul, uraian.html, uraian.text.slice(0, 20000),
          card.mulai_offset_hari === null ? null : instantAt(addDays(tanggalJalan, card.mulai_offset_hari), JAM_MULAI),
          card.tenggat_offset_hari === null ? null : instantAt(addDays(tanggalJalan, card.tenggat_offset_hari), JAM_TENGGAT),
          position.rows[0]!.posisi, actor,
        ],
      );
      await client.query("INSERT INTO kerja_pengingat (kartu_id) VALUES ($1)", [id]);
      // KERJA-IMPL-005 §5: a card born with nobody although its baku named someone says why.
      const yatim = assigned.length === 0 && alasan ? { tanpa_penanggung_jawab: alasan } : {};
      await writeHistory(client, { kartuId: id, aksi: "dibuat", aktor: actor, baru: { kolom_id: kolomId, cetakan_id: cetakanId, ...yatim } });
      for (const entry of assigned) {
        await client.query("INSERT INTO kerja_kartu_orang (kartu_id, person_id) VALUES ($1, $2)", [id, entry.person]);
        await writeHistory(client, { kartuId: id, aksi: "tambah_orang", aktor: actor, baru: { person_id: entry.person, ...entry.catatan } });
      }
      const people = assigned.map((entry) => entry.person);
      // Labels belong to a board: only those of the board the card is actually born on come along.
      await client.query(
        `INSERT INTO kerja_kartu_label (kartu_id, label_id)
         SELECT $1, l.id FROM kerja_cetakan_kartu_label cl JOIN kerja_label l ON l.id = cl.label_id JOIN kerja_kolom c ON c.id = $3
         WHERE cl.cetakan_kartu_id = $2 AND NOT l.dihapus AND l.papan_id = c.papan_id`,
        [id, card.id, kolomId],
      );
      const lists = (await client.query<{ nama: string; urutan: number; butir: Butir[] }>(
        "SELECT nama, urutan, butir FROM kerja_cetakan_ceklis WHERE cetakan_kartu_id = $1 ORDER BY urutan, id",
        [card.id],
      )).rows;
      for (const list of lists) {
        const listId = randomUUID();
        await client.query("INSERT INTO kerja_ceklis (id, kartu_id, nama, urutan) VALUES ($1, $2, $3, $4)", [listId, id, list.nama, list.urutan]);
        for (const [index, item] of list.butir.entries()) {
          await client.query("INSERT INTO kerja_ceklis_item (id, ceklis_id, nama, tenggat_pada, urutan) VALUES ($1, $2, $3, $4, $5)", [
            randomUUID(), listId, item.nama,
            item.offset_hari === null || item.offset_hari === undefined ? null : instantAt(addDays(tanggalJalan, item.offset_hari), JAM_TENGGAT),
            (index + 1) * STEP,
          ]);
        }
      }
      await notify(client, people.filter((person) => person !== actorPerson), "penugasan", id);
      await notify(client, uraian.mentions.filter((person) => person !== actorPerson && !people.includes(person)), "sebutan", id);
      created += 1;
    }
    return created;
  }
}

function assertLahirHMinus(input: CetakanInput): void {
  if (!input.jadwal) return;
  const max = maxLahirHMinus(input.jadwal);
  if (input.lahir_h_minus <= max) return;
  invalid(max === 0 ? "Tugas harian lahir pada harinya, tidak lebih awal." : `Untuk jadwal ini kartu paling awal lahir ${max} hari sebelumnya.`, "lahir_terlalu_awal");
}

function head(row: CetakanRow, today: string, lastPeriod: string | null, roomStatus: "aktif" | "arsip") {
  const jadwal = parseJadwal(row.jadwal);
  return {
    id: row.id,
    nama: row.nama,
    jadwal,
    lahirHMinus: row.lahir_h_minus,
    aktif: row.aktif,
    terakhirJalanPada: row.terakhir_jalan_pada?.toISOString() ?? null,
    berikutnya: jadwal && row.aktif && roomStatus === "aktif" ? upcomingPeriod(jadwal, row.lahir_h_minus, today, lastPeriod) : null,
  };
}

function assignable(members: Map<string, Peran>, person: string): boolean {
  const role = members.get(person);
  return role === "pj" || role === "anggota";
}

async function firstOpenColumn(db: Db, papanId: string): Promise<string | null> {
  const row = (await db.query<{ id: string }>(
    "SELECT id FROM kerja_kolom WHERE papan_id = $1 AND NOT dihapus AND kategori IN ('akan', 'dikerjakan') ORDER BY urutan, id LIMIT 1",
    [papanId],
  )).rows[0];
  return row?.id ?? null;
}
