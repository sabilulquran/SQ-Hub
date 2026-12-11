import { randomUUID } from "node:crypto";

import type { Pool, PoolClient } from "pg";
import { z } from "zod";

import { isUuid, requireCardWritable, requireRoom, requireVia, type RuangAkses, type Tingkat, type Viewer } from "./access.js";
import { invalid, KerjaError, notFound, withTransaction, writeHistory, type Db } from "./db.js";
import type { KerjaDirectory } from "./directory.js";
import { jakartaDate } from "./ruang.js";

/**
 * KERJA-IMPL-006 tahap A: program -> kegiatan -> baris anggaran rencana, with the four shared
 * dimensions of ADR-0017 on every budget line.
 *
 * A program belongs to one permanent room and takes that room's unit; Kerja SQ owns the Program
 * code (`PRG-<tahun>-<nnn>`). Every read and write resolves the program to its room and checks the
 * caller's room role there (§3.3), so a program is the same 404 as its room for non-members.
 * The worksheet lines are the draft of tahap B; nothing here is a posted amount, and actuals only
 * ever come from Keuangan (§3.6).
 */

/** DIM-001 revision the catalog copies were loaded from; printed on every export (ADR-0017 D6). */
export const KATALOG_DIMENSI = "DIM-001 r0";
const MAX_NOMOR = 999;

/** A real calendar day: `Date.parse` alone accepts 2026-02-30, which Postgres then refuses. */
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const parsed = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed) && new Date(parsed).toISOString().slice(0, 10) === value;
}, "tanggal tidak sah");
const nama = z.string().trim().min(1).max(160);
const uraian = z.string().max(5000);
const kode = z.string().trim().regex(/^[A-Z][A-Z0-9-]{1,19}$/);
/** Money in whole rupiah; bounds match the database CHECKs (0038): one line stays inside 2^53. */
const rupiah = z.number().int().min(0).max(10_000_000_000);
const volume = z.number().min(0.01).max(100_000).refine((value) => Math.abs(Math.round(value * 100) - value * 100) < 1e-6, "paling banyak dua desimal");
const bulan = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

export const programCreateSchema = z.object({
  nama,
  uraian: uraian.default(""),
  tahun: z.number().int().min(2020).max(2099).optional(),
  mulai: date.nullable().optional(),
  selesai: date.nullable().optional(),
}).strict();

export const programUpdateSchema = z.object({
  nama: nama.optional(),
  uraian: uraian.optional(),
  mulai: date.nullable().optional(),
  selesai: date.nullable().optional(),
  status: z.enum(["aktif", "selesai", "batal"]).optional(),
}).strict().refine((value) => Object.keys(value).length > 0);

export const programListQuerySchema = z.object({ tahun: z.coerce.number().int().min(2000).max(2999).optional() }).strict();

export const kegiatanCreateSchema = z.object({
  nama,
  uraian: uraian.default(""),
  mulai: date.nullable().optional(),
  selesai: date.nullable().optional(),
}).strict();

export const kegiatanUpdateSchema = z.object({
  nama: nama.optional(),
  uraian: uraian.optional(),
  mulai: date.nullable().optional(),
  selesai: date.nullable().optional(),
}).strict().refine((value) => Object.keys(value).length > 0);

export const barisCreateSchema = z.object({
  uraian: z.string().trim().min(1).max(300),
  pos: kode,
  sumber_dana: kode,
  volume,
  satuan: z.string().trim().min(1).max(30),
  harga_satuan: rupiah,
  bulan: bulan.nullable().optional(),
}).strict();

export const barisUpdateSchema = z.object({
  uraian: z.string().trim().min(1).max(300).optional(),
  pos: kode.optional(),
  sumber_dana: kode.optional(),
  volume: volume.optional(),
  satuan: z.string().trim().min(1).max(30).optional(),
  harga_satuan: rupiah.optional(),
  bulan: bulan.nullable().optional(),
}).strict().refine((value) => Object.keys(value).length > 0);

export const kartuKegiatanSchema = z.object({ kegiatan_id: z.string().uuid().nullable() }).strict();

export interface ProgramRow {
  id: string;
  ruang_id: string;
  unit_id: string;
  kode: string;
  tahun: number;
  nama: string;
  uraian: string;
  mulai: string | null;
  selesai: string | null;
  status: "aktif" | "selesai" | "batal";
  dibuat_oleh: string;
  dibuat_pada: Date;
  diperbarui_pada: Date;
}

interface BarisRow {
  id: string;
  kegiatan_id: string;
  uraian: string;
  pos: string;
  sumber_dana: string;
  volume: string;
  satuan: string;
  harga_satuan: string;
  jumlah: string;
  bulan: string | null;
  urutan: number;
}

const PROGRAM_COLUMNS = `p.id, p.ruang_id, p.unit_id, p.kode, p.tahun, p.nama, p.uraian, to_char(p.mulai, 'YYYY-MM-DD') AS mulai,
  to_char(p.selesai, 'YYYY-MM-DD') AS selesai, p.status, p.dibuat_oleh, p.dibuat_pada, p.diperbarui_pada`;

/** Resolves a program to its room, then checks the role there (§3.3). */
export async function requireProgram(db: Db, programId: string, viewer: Viewer, tingkat: Tingkat, lock = false): Promise<{ program: ProgramRow; akses: RuangAkses }> {
  if (!isUuid(programId)) notFound();
  const row = (await db.query<ProgramRow>(`SELECT ${PROGRAM_COLUMNS} FROM kerja_program p WHERE p.id = $1${lock ? " FOR UPDATE" : ""}`, [programId])).rows[0];
  if (!row) notFound();
  const akses = await requireRoom(db, row.ruang_id, viewer, tingkat);
  return { program: row, akses };
}

function requireAktif(program: ProgramRow): void {
  if (program.status !== "aktif") {
    throw new KerjaError(409, "program_tidak_aktif", "Program ini sudah selesai atau batal; kegiatan dan anggarannya hanya bisa dibaca. Aktifkan kembali dulu untuk mengubahnya.");
  }
}

export async function writeProgramHistory(db: Db, entry: { programId: string; aksi: string; aktor: string; lama?: unknown; baru?: unknown }): Promise<void> {
  await db.query(
    "INSERT INTO kerja_program_riwayat (program_id, aksi, aktor, lama, baru) VALUES ($1, $2, $3, $4, $5)",
    [entry.programId, entry.aksi, entry.aktor, entry.lama === undefined ? null : JSON.stringify(entry.lama), entry.baru === undefined ? null : JSON.stringify(entry.baru)],
  );
}

function money(value: string | number | null | undefined): number {
  return value === null || value === undefined ? 0 : Number(value);
}

function bulanDate(value: string | null | undefined): string | null {
  return value ? `${value}-01` : null;
}

function checkDates(mulai: string | null | undefined, selesai: string | null | undefined): void {
  if (mulai && selesai && selesai < mulai) invalid("Tanggal selesai tidak boleh sebelum tanggal mulai.", "tanggal_terbalik");
}

/** Maps the database refusals this module provokes on purpose to stable answers. */
/** §3.1 history: the old and new value of each field that changed; null when none did. */
function changes<K extends string>(lama: Record<K, unknown>, baru: Record<K, unknown>, keys: K[]): { lama: Record<string, unknown>; baru: Record<string, unknown> } | null {
  const diff: { lama: Record<string, unknown>; baru: Record<string, unknown> } = { lama: {}, baru: {} };
  for (const key of keys) {
    if (lama[key] !== baru[key]) {
      diff.lama[key] = lama[key];
      diff.baru[key] = baru[key];
    }
  }
  return Object.keys(diff.lama).length > 0 ? diff : null;
}

function barisHistory(line: { uraian: string; pos: string; sumber_dana: string; volume: number; satuan: string; harga_satuan: number; bulan: string | null }) {
  return { uraian: line.uraian, pos: line.pos, sumber_dana: line.sumber_dana, volume: line.volume, satuan: line.satuan, harga_satuan: line.harga_satuan, bulan: line.bulan };
}

function translate(error: unknown): never {
  const pg = error as { code?: unknown; constraint?: unknown; message?: unknown };
  if (pg.code === "23514" && pg.constraint === "kerja_program_nomor_terakhir_check") {
    throw new KerjaError(409, "nomor_program_habis", `Kode program tahun ini sudah mencapai ${MAX_NOMOR}.`);
  }
  // Backstop for the 0038 trigger; the service checks the month first.
  if (pg.code === "23514" && typeof pg.message === "string" && pg.message.startsWith("bulan ")) {
    throw new KerjaError(400, "bulan_di_luar_tahun", "Bulan anggaran harus berada di tahun program.");
  }
  throw error;
}

export class KerjaPrograms {
  constructor(
    private readonly pool: Pool,
    private readonly directory: KerjaDirectory,
    private readonly options: { now?: () => Date } = {},
  ) {}

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }

  /** §3.5: the catalog copies, inactive codes included so old lines still have a name. */
  async dimensi() {
    const [sumber, pos] = await Promise.all([
      this.pool.query<{ kode: string; nama: string; pembatasan: string; aktif: boolean }>("SELECT kode, nama, pembatasan, aktif FROM kerja_sumber_dana ORDER BY kode"),
      this.pool.query<{ kode: string; nama: string; jenis: string; akun_eksternal: string | null; aktif: boolean }>(
        "SELECT kode, nama, jenis, akun_eksternal, aktif FROM kerja_pos ORDER BY jenis DESC, kode",
      ),
    ]);
    return {
      katalog: KATALOG_DIMENSI,
      sumberDana: sumber.rows,
      pos: pos.rows.map((row) => ({ kode: row.kode, nama: row.nama, jenis: row.jenis, akunEksternal: row.akun_eksternal, aktif: row.aktif })),
    };
  }

  /** §2 `/ruang/:id/program`: a room's programs, newest year first, with totals and progress. */
  async list(viewer: Viewer, ruangId: string, query: z.infer<typeof programListQuerySchema>) {
    const akses = await requireRoom(this.pool, ruangId, viewer, "baca");
    const nama = (await this.pool.query<{ nama: string }>("SELECT nama FROM kerja_ruang WHERE id = $1", [ruangId])).rows[0]?.nama ?? "";
    const years = await this.pool.query<{ tahun: number }>("SELECT DISTINCT tahun FROM kerja_program WHERE ruang_id = $1 ORDER BY tahun DESC", [ruangId]);
    const rows = await this.pool.query<ProgramRow & { rencana: string | null; kegiatan: string; terbuka: string; tuntas: string; batal: string; ditunda: string }>(
      `SELECT ${PROGRAM_COLUMNS},
         (SELECT sum(b.jumlah) FROM kerja_anggaran_baris b WHERE b.program_id = p.id) AS rencana,
         (SELECT count(*) FROM kerja_kegiatan g WHERE g.program_id = p.id) AS kegiatan,
         count(k.id) FILTER (WHERE k.selesai_jenis IS NULL) AS terbuka,
         count(k.id) FILTER (WHERE k.selesai_jenis = 'tuntas') AS tuntas,
         count(k.id) FILTER (WHERE k.selesai_jenis = 'batal') AS batal,
         count(k.id) FILTER (WHERE k.selesai_jenis = 'ditunda') AS ditunda
       FROM kerja_program p
       LEFT JOIN kerja_kegiatan g ON g.program_id = p.id
       LEFT JOIN kerja_kartu k ON k.kegiatan_id = g.id AND k.ruang_id = p.ruang_id AND NOT k.arsip
       WHERE p.ruang_id = $1 AND ($2::integer IS NULL OR p.tahun = $2)
       GROUP BY p.id
       ORDER BY p.tahun DESC, p.kode`,
      [ruangId, query.tahun ?? null],
    );
    return {
      ruang: { id: ruangId, nama, jenis: akses.jenis, status: akses.status, peranSaya: akses.peran },
      tahun: years.rows.map((row) => row.tahun),
      dapatMembuat: akses.jenis === "tetap" && akses.peran === "pj" && akses.status === "aktif",
      items: rows.rows.map((row) => ({
        id: row.id, kode: row.kode, tahun: row.tahun, nama: row.nama, status: row.status, mulai: row.mulai, selesai: row.selesai,
        rencana: money(row.rencana), kegiatan: Number(row.kegiatan),
        kemajuan: { terbuka: Number(row.terbuka), tuntas: Number(row.tuntas), batal: Number(row.batal), ditunda: Number(row.ditunda) },
      })),
    };
  }

  async create(viewer: Viewer, ruangId: string, input: z.infer<typeof programCreateSchema>) {
    checkDates(input.mulai, input.selesai);
    const tahun = input.tahun ?? Number(jakartaDate(this.now()).slice(0, 4));
    try {
      return await withTransaction(this.pool, async (client) => {
        const akses = await requireRoom(client, ruangId, viewer, "kelola");
        if (akses.jenis !== "tetap") {
          throw new KerjaError(409, "program_hanya_ruang_tetap", "Program hanya bisa dibuat di ruang tetap, karena anggarannya ditanggung sebuah unit (ADR-0017).");
        }
        const unitId = (await client.query<{ unit_id: string | null }>("SELECT unit_id FROM kerja_ruang WHERE id = $1", [ruangId])).rows[0]?.unit_id;
        if (!unitId) throw new KerjaError(409, "program_hanya_ruang_tetap", "Ruang ini tidak terikat pada unit.");
        // §3.2: the row lock on the year's counter serializes concurrent creations.
        const nomor = (await client.query<{ terakhir: number }>(
          `INSERT INTO kerja_program_nomor (tahun, terakhir) VALUES ($1, 1)
           ON CONFLICT (tahun) DO UPDATE SET terakhir = kerja_program_nomor.terakhir + 1 RETURNING terakhir`,
          [tahun],
        )).rows[0]!.terakhir;
        const kodeProgram = `PRG-${tahun}-${String(nomor).padStart(3, "0")}`;
        const id = randomUUID();
        await client.query(
          `INSERT INTO kerja_program (id, ruang_id, unit_id, kode, tahun, nama, uraian, mulai, selesai, dibuat_oleh, diperbarui_oleh)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10)`,
          [id, ruangId, unitId, kodeProgram, tahun, input.nama, input.uraian, input.mulai ?? null, input.selesai ?? null, viewer.actor],
        );
        await writeProgramHistory(client, { programId: id, aksi: "dibuat", aktor: viewer.actor, baru: { kode: kodeProgram, nama: input.nama, tahun } });
        return { id, kode: kodeProgram };
      });
    } catch (error) {
      translate(error);
    }
  }

  /** §2 `/program/:id`: everything the program page shows, in one answer. */
  async get(viewer: Viewer, programId: string) {
    const { program, akses } = await requireProgram(this.pool, programId, viewer, "baca");
    return this.detail(this.pool, program, akses);
  }

  private async detail(db: Db, program: ProgramRow, akses: RuangAkses) {
    const view = await this.directory.view();
    const [ruang, kegiatan, baris, kemajuan, katalogPos, katalogSumber, realisasi] = await Promise.all([
      db.query<{ nama: string }>("SELECT nama FROM kerja_ruang WHERE id = $1", [program.ruang_id]),
      db.query<{ id: string; nama: string; uraian: string; mulai: string | null; selesai: string | null; urutan: number }>(
        `SELECT id, nama, uraian, to_char(mulai, 'YYYY-MM-DD') AS mulai, to_char(selesai, 'YYYY-MM-DD') AS selesai, urutan
         FROM kerja_kegiatan WHERE program_id = $1 ORDER BY urutan, dibuat_pada, id`,
        [program.id],
      ),
      db.query<BarisRow>(
        `SELECT id, kegiatan_id, uraian, pos, sumber_dana, volume::text AS volume, satuan, harga_satuan::text AS harga_satuan, jumlah::text AS jumlah,
                to_char(bulan, 'YYYY-MM') AS bulan, urutan
         FROM kerja_anggaran_baris WHERE program_id = $1 ORDER BY urutan, dibuat_pada, id`,
        [program.id],
      ),
      db.query<{ kegiatan_id: string; terbuka: string; tuntas: string; batal: string; ditunda: string }>(
        `SELECT k.kegiatan_id,
           count(*) FILTER (WHERE k.selesai_jenis IS NULL) AS terbuka, count(*) FILTER (WHERE k.selesai_jenis = 'tuntas') AS tuntas,
           count(*) FILTER (WHERE k.selesai_jenis = 'batal') AS batal, count(*) FILTER (WHERE k.selesai_jenis = 'ditunda') AS ditunda
         FROM kerja_kartu k JOIN kerja_kegiatan g ON g.id = k.kegiatan_id
         WHERE g.program_id = $1 AND k.ruang_id = $2 AND NOT k.arsip GROUP BY k.kegiatan_id`,
        [program.id, program.ruang_id],
      ),
      db.query<{ kode: string; nama: string; jenis: string; akun_eksternal: string | null; aktif: boolean }>("SELECT kode, nama, jenis, akun_eksternal, aktif FROM kerja_pos"),
      db.query<{ kode: string; nama: string; pembatasan: string; aktif: boolean }>("SELECT kode, nama, pembatasan, aktif FROM kerja_sumber_dana"),
      db.query<{ pos: string; jumlah: string }>("SELECT pos, sum(jumlah)::text AS jumlah FROM kerja_anggaran_realisasi WHERE program_id = $1 GROUP BY pos", [program.id]),
    ]);
    const posInfo = new Map(katalogPos.rows.map((row) => [row.kode, row]));
    const sumberInfo = new Map(katalogSumber.rows.map((row) => [row.kode, row]));
    const progress = new Map(kemajuan.rows.map((row) => [row.kegiatan_id, row]));
    const lines = baris.rows.map((row) => ({
      id: row.id,
      kegiatanId: row.kegiatan_id,
      uraian: row.uraian,
      pos: row.pos,
      sumberDana: row.sumber_dana,
      volume: Number(row.volume),
      satuan: row.satuan,
      hargaSatuan: money(row.harga_satuan),
      jumlah: money(row.jumlah),
      bulan: row.bulan,
    }));
    const perPos = new Map<string, number>();
    const perSumber = new Map<string, number>();
    for (const line of lines) {
      perPos.set(line.pos, (perPos.get(line.pos) ?? 0) + line.jumlah);
      perSumber.set(line.sumberDana, (perSumber.get(line.sumberDana) ?? 0) + line.jumlah);
    }
    const actual = new Map(realisasi.rows.map((row) => [row.pos, money(row.jumlah)]));
    const posKeys = [...new Set([...perPos.keys(), ...actual.keys()])].sort();
    const kerjaBoleh = akses.peran !== "peninjau" && akses.status === "aktif" && program.status === "aktif";
    return {
      id: program.id,
      kode: program.kode,
      tahun: program.tahun,
      nama: program.nama,
      uraian: program.uraian,
      mulai: program.mulai,
      selesai: program.selesai,
      status: program.status,
      unit: { id: program.unit_id, nama: view?.units.get(program.unit_id)?.nama ?? null },
      ruang: { id: program.ruang_id, nama: ruang.rows[0]?.nama ?? "", peranSaya: akses.peran, status: akses.status },
      dapatKelola: akses.peran === "pj" && akses.status === "aktif",
      dapatKerja: kerjaBoleh,
      katalog: KATALOG_DIMENSI,
      kegiatan: kegiatan.rows.map((row) => {
        const own = lines.filter((line) => line.kegiatanId === row.id);
        const p = progress.get(row.id);
        return {
          id: row.id, nama: row.nama, uraian: row.uraian, mulai: row.mulai, selesai: row.selesai,
          total: own.reduce((sum, line) => sum + line.jumlah, 0),
          kemajuan: { terbuka: Number(p?.terbuka ?? 0), tuntas: Number(p?.tuntas ?? 0), batal: Number(p?.batal ?? 0), ditunda: Number(p?.ditunda ?? 0) },
          baris: own.map((line) => ({
            id: line.id, uraian: line.uraian, pos: line.pos, sumberDana: line.sumberDana, volume: line.volume, satuan: line.satuan,
            hargaSatuan: line.hargaSatuan, jumlah: line.jumlah, bulan: line.bulan,
            posNama: posInfo.get(line.pos)?.nama ?? line.pos,
            posAktif: posInfo.get(line.pos)?.aktif ?? false,
            sumberDanaNama: sumberInfo.get(line.sumberDana)?.nama ?? line.sumberDana,
            sumberDanaAktif: sumberInfo.get(line.sumberDana)?.aktif ?? false,
          })),
        };
      }),
      total: lines.reduce((sum, line) => sum + line.jumlah, 0),
      perPos: posKeys.map((key) => ({
        pos: key, nama: posInfo.get(key)?.nama ?? key, jenis: posInfo.get(key)?.jenis ?? "belanja",
        rencana: perPos.get(key) ?? 0, realisasi: actual.get(key) ?? 0,
      })),
      perSumberDana: [...perSumber.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => ({
        kode: key, nama: sumberInfo.get(key)?.nama ?? key, pembatasan: sumberInfo.get(key)?.pembatasan ?? "tanpa", rencana: value,
      })),
      realisasi: { tersambung: realisasi.rows.length > 0, total: [...actual.values()].reduce((sum, value) => sum + value, 0) },
    };
  }

  async update(viewer: Viewer, programId: string, input: z.infer<typeof programUpdateSchema>) {
    return withTransaction(this.pool, async (client) => {
      const { program, akses } = await requireProgram(client, programId, viewer, "kelola", true);
      const mulai = input.mulai !== undefined ? input.mulai : program.mulai;
      const selesai = input.selesai !== undefined ? input.selesai : program.selesai;
      checkDates(mulai, selesai);
      const lama: Record<string, unknown> = {};
      const baru: Record<string, unknown> = {};
      for (const key of ["nama", "mulai", "selesai", "status"] as const) {
        const next = input[key];
        if (next !== undefined && next !== program[key]) {
          lama[key] = program[key];
          baru[key] = next;
        }
      }
      const uraianBerubah = input.uraian !== undefined && input.uraian !== program.uraian;
      if (Object.keys(baru).length === 0 && !uraianBerubah) return this.detail(client, program, akses);
      await client.query(
        `UPDATE kerja_program SET nama = $2, uraian = $3, mulai = $4, selesai = $5, status = $6, diperbarui_oleh = $7, diperbarui_pada = now() WHERE id = $1`,
        [program.id, input.nama ?? program.nama, input.uraian ?? program.uraian, mulai, selesai, input.status ?? program.status, viewer.actor],
      );
      // §6: a long description changes without its text being copied into history.
      if (uraianBerubah) baru.uraian_berubah = true;
      await writeProgramHistory(client, { programId: program.id, aksi: baru.status !== undefined ? "ubah_status" : "diubah", aktor: viewer.actor, lama, baru });
      const fresh = (await requireProgram(client, programId, viewer, "baca")).program;
      return this.detail(client, fresh, akses);
    });
  }

  // ---- kegiatan ----

  async createKegiatan(viewer: Viewer, programId: string, input: z.infer<typeof kegiatanCreateSchema>) {
    checkDates(input.mulai, input.selesai);
    return withTransaction(this.pool, async (client) => {
      const { program } = await requireProgram(client, programId, viewer, "kerja", true);
      requireAktif(program);
      const urutan = (await client.query<{ n: number }>("SELECT COALESCE(max(urutan) + 1, 0)::int AS n FROM kerja_kegiatan WHERE program_id = $1", [program.id])).rows[0]!.n;
      const id = randomUUID();
      await client.query(
        "INSERT INTO kerja_kegiatan (id, program_id, nama, uraian, mulai, selesai, urutan) VALUES ($1, $2, $3, $4, $5, $6, $7)",
        [id, program.id, input.nama, input.uraian, input.mulai ?? null, input.selesai ?? null, urutan],
      );
      await writeProgramHistory(client, { programId: program.id, aksi: "kegiatan_dibuat", aktor: viewer.actor, baru: { kegiatan_id: id, nama: input.nama } });
      return { id };
    });
  }

  private async kegiatanProgram(db: Db, kegiatanId: string, lock = false): Promise<{ program_id: string; nama: string; uraian: string; mulai: string | null; selesai: string | null }> {
    if (!isUuid(kegiatanId)) notFound();
    const row = (await db.query<{ program_id: string; nama: string; uraian: string; mulai: string | null; selesai: string | null }>(
      `SELECT program_id, nama, uraian, to_char(mulai, 'YYYY-MM-DD') AS mulai, to_char(selesai, 'YYYY-MM-DD') AS selesai FROM kerja_kegiatan WHERE id = $1${lock ? " FOR UPDATE" : ""}`,
      [kegiatanId],
    )).rows[0];
    if (!row) notFound();
    return row;
  }

  /**
   * Finds the program, takes its lock, then reads the kegiatan again under it: every write works
   * from the row as it is now, and one deleted meanwhile is a 404.
   */
  private async lockKegiatan(db: Db, kegiatanId: string, viewer: Viewer) {
    const { program } = await requireProgram(db, (await this.kegiatanProgram(db, kegiatanId)).program_id, viewer, "kerja", true);
    return { program, kegiatan: await this.kegiatanProgram(db, kegiatanId, true) };
  }

  async updateKegiatan(viewer: Viewer, kegiatanId: string, input: z.infer<typeof kegiatanUpdateSchema>) {
    return withTransaction(this.pool, async (client) => {
      const { program, kegiatan } = await this.lockKegiatan(client, kegiatanId, viewer);
      requireAktif(program);
      const next = {
        nama: input.nama ?? kegiatan.nama,
        uraian: input.uraian ?? kegiatan.uraian,
        mulai: input.mulai !== undefined ? input.mulai : kegiatan.mulai,
        selesai: input.selesai !== undefined ? input.selesai : kegiatan.selesai,
      };
      checkDates(next.mulai, next.selesai);
      const changed = changes(kegiatan, next, ["nama", "mulai", "selesai"]);
      const uraianChanged = next.uraian !== kegiatan.uraian;
      if (!changed && !uraianChanged) return { id: kegiatanId };
      await client.query("UPDATE kerja_kegiatan SET nama = $2, uraian = $3, mulai = $4, selesai = $5 WHERE id = $1", [kegiatanId, next.nama, next.uraian, next.mulai, next.selesai]);
      // §6: long text is not copied into history, only the fact that it changed.
      await writeProgramHistory(client, {
        programId: program.id, aksi: "kegiatan_diubah", aktor: viewer.actor,
        lama: { kegiatan_id: kegiatanId, ...changed?.lama },
        baru: { kegiatan_id: kegiatanId, ...changed?.baru, ...(uraianChanged ? { uraian_diubah: true } : {}) },
      });
      return { id: kegiatanId };
    });
  }

  /** §3.3: only an empty kegiatan goes; its cards are released, each with a card history row. */
  async deleteKegiatan(viewer: Viewer, kegiatanId: string) {
    return withTransaction(this.pool, async (client) => {
      const { program, kegiatan } = await this.lockKegiatan(client, kegiatanId, viewer);
      requireAktif(program);
      const lines = (await client.query<{ n: number }>("SELECT count(*)::int AS n FROM kerja_anggaran_baris WHERE kegiatan_id = $1", [kegiatanId])).rows[0]!.n;
      if (lines > 0) throw new KerjaError(409, "kegiatan_punya_anggaran", "Kegiatan ini masih punya baris anggaran. Hapus atau pindahkan barisnya dulu.");
      const cards = await client.query<{ id: string }>("UPDATE kerja_kartu SET kegiatan_id = NULL, diperbarui_pada = now() WHERE kegiatan_id = $1 RETURNING id", [kegiatanId]);
      for (const card of cards.rows) {
        await writeHistory(client, { kartuId: card.id, aksi: "ubah_kegiatan", aktor: viewer.actor, lama: { kegiatan: kegiatan.nama }, baru: { kegiatan: null } });
      }
      await client.query("DELETE FROM kerja_kegiatan WHERE id = $1", [kegiatanId]);
      await writeProgramHistory(client, { programId: program.id, aksi: "kegiatan_dihapus", aktor: viewer.actor, lama: { kegiatan_id: kegiatanId, nama: kegiatan.nama } });
      return { ok: true, kartuDilepas: cards.rowCount ?? 0 };
    });
  }

  // ---- baris anggaran ----

  /** ADR-0017 D3: an inactive code stays valid on old lines and is refused on new or changed ones. */
  private async requireCodes(db: Db, codes: { pos?: string; sumber_dana?: string }): Promise<void> {
    if (codes.pos !== undefined) {
      const row = (await db.query<{ aktif: boolean }>("SELECT aktif FROM kerja_pos WHERE kode = $1", [codes.pos])).rows[0];
      if (!row) invalid(`Pos ${codes.pos} tidak ada di katalog ${KATALOG_DIMENSI}.`, "kode_tidak_dikenal");
      if (!row.aktif) invalid(`Pos ${codes.pos} sudah tidak dipakai untuk baris baru.`, "kode_nonaktif");
    }
    if (codes.sumber_dana !== undefined) {
      const row = (await db.query<{ aktif: boolean }>("SELECT aktif FROM kerja_sumber_dana WHERE kode = $1", [codes.sumber_dana])).rows[0];
      if (!row) invalid(`Sumber Dana ${codes.sumber_dana} tidak ada di katalog ${KATALOG_DIMENSI}.`, "kode_tidak_dikenal");
      if (!row.aktif) invalid(`Sumber Dana ${codes.sumber_dana} sudah tidak dipakai untuk baris baru.`, "kode_nonaktif");
    }
  }

  private requireBulan(program: ProgramRow, value: string | null | undefined): void {
    if (value && Number(value.slice(0, 4)) !== program.tahun) invalid("Bulan anggaran harus berada di tahun program.", "bulan_di_luar_tahun");
  }

  async createBaris(viewer: Viewer, kegiatanId: string, input: z.infer<typeof barisCreateSchema>) {
    try {
      return await withTransaction(this.pool, async (client) => {
        const { program, kegiatan } = await this.lockKegiatan(client, kegiatanId, viewer);
        requireAktif(program);
        this.requireBulan(program, input.bulan);
        await this.requireCodes(client, { pos: input.pos, sumber_dana: input.sumber_dana });
        const urutan = (await client.query<{ n: number }>("SELECT COALESCE(max(urutan) + 1, 0)::int AS n FROM kerja_anggaran_baris WHERE kegiatan_id = $1", [kegiatanId])).rows[0]!.n;
        const id = randomUUID();
        // Program and Unit are copied from the program; the composite foreign key refuses anything else.
        const row = (await client.query<{ jumlah: string }>(
          `INSERT INTO kerja_anggaran_baris (id, program_id, program_kode, unit_id, kegiatan_id, uraian, pos, sumber_dana, volume, satuan, harga_satuan, bulan, urutan, dibuat_oleh, diperbarui_oleh)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $14) RETURNING jumlah::text AS jumlah`,
          [id, program.id, program.kode, program.unit_id, kegiatanId, input.uraian, input.pos, input.sumber_dana, input.volume, input.satuan, input.harga_satuan, bulanDate(input.bulan), urutan, viewer.actor],
        )).rows[0]!;
        await writeProgramHistory(client, {
          programId: program.id, aksi: "anggaran_ditambah", aktor: viewer.actor,
          baru: { baris_id: id, kegiatan: kegiatan.nama, uraian: input.uraian, pos: input.pos, sumber_dana: input.sumber_dana, jumlah: money(row.jumlah) },
        });
        return { id, jumlah: money(row.jumlah) };
      });
    } catch (error) {
      translate(error);
    }
  }

  private async barisProgram(db: Db, barisId: string, lock = false) {
    if (!isUuid(barisId)) notFound();
    const row = (await db.query<BarisRow & { program_id: string }>(
      `SELECT id, program_id, kegiatan_id, uraian, pos, sumber_dana, volume::text AS volume, satuan, harga_satuan::text AS harga_satuan,
              jumlah::text AS jumlah, to_char(bulan, 'YYYY-MM') AS bulan, urutan
       FROM kerja_anggaran_baris WHERE id = $1${lock ? " FOR UPDATE" : ""}`,
      [barisId],
    )).rows[0];
    if (!row) notFound();
    return row;
  }

  /** Same order as `lockKegiatan`: program lock first, then the line as it is now. */
  private async lockBaris(db: Db, barisId: string, viewer: Viewer) {
    const { program } = await requireProgram(db, (await this.barisProgram(db, barisId)).program_id, viewer, "kerja", true);
    return { program, line: await this.barisProgram(db, barisId, true) };
  }

  async updateBaris(viewer: Viewer, barisId: string, input: z.infer<typeof barisUpdateSchema>) {
    try {
      return await withTransaction(this.pool, async (client) => {
        const { program, line } = await this.lockBaris(client, barisId, viewer);
        requireAktif(program);
        if (input.bulan !== undefined) this.requireBulan(program, input.bulan);
        await this.requireCodes(client, {
          ...(input.pos !== undefined && input.pos !== line.pos ? { pos: input.pos } : {}),
          ...(input.sumber_dana !== undefined && input.sumber_dana !== line.sumber_dana ? { sumber_dana: input.sumber_dana } : {}),
        });
        const next = {
          uraian: input.uraian ?? line.uraian,
          pos: input.pos ?? line.pos,
          sumber_dana: input.sumber_dana ?? line.sumber_dana,
          volume: input.volume ?? Number(line.volume),
          satuan: input.satuan ?? line.satuan,
          harga_satuan: input.harga_satuan ?? money(line.harga_satuan),
          bulan: input.bulan !== undefined ? input.bulan : line.bulan,
        };
        const row = (await client.query<{ jumlah: string }>(
          `UPDATE kerja_anggaran_baris SET uraian = $2, pos = $3, sumber_dana = $4, volume = $5, satuan = $6, harga_satuan = $7, bulan = $8,
             diperbarui_oleh = $9, diperbarui_pada = now()
           WHERE id = $1 RETURNING jumlah::text AS jumlah`,
          [barisId, next.uraian, next.pos, next.sumber_dana, next.volume, next.satuan, next.harga_satuan, bulanDate(next.bulan), viewer.actor],
        )).rows[0]!;
        await writeProgramHistory(client, {
          programId: program.id, aksi: "anggaran_diubah", aktor: viewer.actor,
          lama: { baris_id: barisId, ...barisHistory({ ...line, volume: Number(line.volume), harga_satuan: money(line.harga_satuan) }), jumlah: money(line.jumlah) },
          baru: { baris_id: barisId, ...barisHistory(next), jumlah: money(row.jumlah) },
        });
        return { id: barisId, jumlah: money(row.jumlah) };
      });
    } catch (error) {
      translate(error);
    }
  }

  async deleteBaris(viewer: Viewer, barisId: string) {
    return withTransaction(this.pool, async (client) => {
      const { program, line } = await this.lockBaris(client, barisId, viewer);
      requireAktif(program);
      await client.query("DELETE FROM kerja_anggaran_baris WHERE id = $1", [barisId]);
      await writeProgramHistory(client, {
        programId: program.id, aksi: "anggaran_dihapus", aktor: viewer.actor,
        lama: { baris_id: barisId, uraian: line.uraian, pos: line.pos, sumber_dana: line.sumber_dana, jumlah: money(line.jumlah) },
      });
      return { ok: true };
    });
  }

  // ---- cards (§3.4) ----

  /** The kegiatan of the room's active programs, for the picker in the card panel. */
  async roomKegiatan(viewer: Viewer, ruangId: string) {
    await requireRoom(this.pool, ruangId, viewer, "baca");
    const rows = await this.pool.query<{ id: string; nama: string; program_id: string; kode: string; program_nama: string }>(
      `SELECT g.id, g.nama, p.id AS program_id, p.kode, p.nama AS program_nama
       FROM kerja_kegiatan g JOIN kerja_program p ON p.id = g.program_id
       WHERE p.ruang_id = $1 AND p.status = 'aktif' ORDER BY p.tahun DESC, p.kode, g.urutan, g.id`,
      [ruangId],
    );
    return { items: rows.rows.map((row) => ({ id: row.id, nama: row.nama, program: { id: row.program_id, kode: row.kode, nama: row.program_nama } })) };
  }

  async linkCard(viewer: Viewer, kartuId: string, input: z.infer<typeof kartuKegiatanSchema>) {
    return withTransaction(this.pool, async (client: PoolClient) => {
      const akses = await requireVia(client, "kartu", kartuId, viewer, "kerja");
      await requireCardWritable(client, kartuId);
      // Program first, then the card: the same lock order as deleting a kegiatan or closing a
      // program, so neither can slip between the check and the write.
      const row = input.kegiatan_id === null ? undefined : (await client.query<{ id: string; nama: string; program_id: string; kode: string; program_nama: string; status: string }>(
        `SELECT g.id, g.nama, p.id AS program_id, p.kode, p.nama AS program_nama, p.status FROM kerja_kegiatan g JOIN kerja_program p ON p.id = g.program_id
         WHERE g.id = $1 AND p.ruang_id = $2 FOR SHARE OF p, g`,
        [input.kegiatan_id, akses.ruangId],
      )).rows[0];
      const current = (await client.query<{ kegiatan_id: string | null; nama: string | null }>(
        "SELECT k.kegiatan_id, g.nama FROM kerja_kartu k LEFT JOIN kerja_kegiatan g ON g.id = k.kegiatan_id WHERE k.id = $1 FOR UPDATE OF k",
        [kartuId],
      )).rows[0]!;
      let target: { id: string; nama: string; program: { id: string; kode: string; nama: string } } | null = null;
      if (input.kegiatan_id !== null) {
        // A kegiatan of another room is refused exactly like one that does not exist (§3.4, A-03).
        // The current link answers as a no-op even when its program is no longer active.
        if (!row || (row.status !== "aktif" && row.id !== current.kegiatan_id)) invalid("Kegiatan tidak tersedia untuk kartu di ruang ini.", "kegiatan_tidak_tersedia");
        target = { id: row.id, nama: row.nama, program: { id: row.program_id, kode: row.kode, nama: row.program_nama } };
      }
      if ((target?.id ?? null) === current.kegiatan_id) return { kegiatan: target };
      await client.query("UPDATE kerja_kartu SET kegiatan_id = $2, diperbarui_pada = now(), diperbarui_oleh = $3 WHERE id = $1", [kartuId, target?.id ?? null, viewer.actor]);
      await writeHistory(client, { kartuId, aksi: "ubah_kegiatan", aktor: viewer.actor, lama: { kegiatan: current.nama }, baru: { kegiatan: target?.nama ?? null } });
      return { kegiatan: target };
    });
  }

  // ---- export (§3.7) ----

  async exportCsv(viewer: Viewer, programId: string): Promise<{ filename: string; body: string }> {
    const { program } = await requireProgram(this.pool, programId, viewer, "baca");
    const rows = await this.pool.query<{
      program_kode: string; unit_id: string; kegiatan: string; uraian: string; pos: string; akun_eksternal: string | null; sumber_dana: string;
      volume: string; satuan: string; harga_satuan: string; jumlah: string; bulan: string | null;
    }>(
      `SELECT b.program_kode, b.unit_id, g.nama AS kegiatan, b.uraian, b.pos, ps.akun_eksternal, b.sumber_dana, b.volume::text AS volume, b.satuan,
              b.harga_satuan::text AS harga_satuan, b.jumlah::text AS jumlah, to_char(b.bulan, 'YYYY-MM') AS bulan
       FROM kerja_anggaran_baris b JOIN kerja_kegiatan g ON g.id = b.kegiatan_id JOIN kerja_pos ps ON ps.kode = b.pos
       WHERE b.program_id = $1 ORDER BY g.urutan, g.id, b.urutan, b.id`,
      [program.id],
    );
    const header = ["program", "unit", "kegiatan", "uraian", "pos", "akunEksternal", "sumberDana", "volume", "satuan", "hargaSatuan", "jumlah", "bulan"];
    const lines = [
      `# katalog=${KATALOG_DIMENSI}; program=${program.kode}; diekspor=${this.now().toISOString()}`,
      header.join(";"),
      ...rows.rows.map((row) => [
        row.program_kode, row.unit_id, row.kegiatan, row.uraian, row.pos, row.akun_eksternal ?? "", row.sumber_dana,
        row.volume, row.satuan, row.harga_satuan, row.jumlah, row.bulan ?? "",
      ].map(csvCell).join(";")),
    ];
    return { filename: `anggaran-${program.kode}.csv`, body: `\uFEFF${lines.join("\r\n")}\r\n` };
  }
}

/** §3.7: quote every text cell, and defuse anything a spreadsheet would run as a formula. */
export function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}
