import { randomUUID } from "node:crypto";

import type { Pool } from "pg";
import { z } from "zod";

import { isUuid, type Viewer } from "./access.js";
import { invalid, KerjaError, notFound, withTransaction, type Db } from "./db.js";
import type { KerjaDirectory } from "./directory.js";
import { requireProgram, writeProgramHistory, type ProgramRow } from "./program.js";
import { jakartaDate, personRef } from "./ruang.js";

/**
 * KERJA-IMPL-006 tahap C: indicators of a program with baseline, target and actual values per
 * period. Values are append-only (0040); the latest recorded row of a kind and period applies.
 * Indicators do not follow budget versions (A-06): targets can be revised without resubmitting.
 */

type PeriodeJenis = "bulan" | "triwulan" | "semester" | "tahun";
type Arah = "naik" | "turun";
type JenisNilai = "baseline" | "target" | "aktual";

const nama = z.string().trim().min(1).max(160);
const satuan = z.string().trim().min(1).max(30);
const periodeJenis = z.enum(["bulan", "triwulan", "semester", "tahun"]);
const arah = z.enum(["naik", "turun"]);

export const indikatorCreateSchema = z.object({ nama, satuan, periode_jenis: periodeJenis, arah }).strict();
export const indikatorUpdateSchema = z.object({ nama, satuan, periode_jenis: periodeJenis, arah, aktif: z.boolean() }).partial().strict()
  .refine((value) => Object.keys(value).length > 0, "tidak ada yang diubah");
export const nilaiCreateSchema = z.object({
  jenis: z.enum(["baseline", "target", "aktual"]),
  // Years match the database CHECK (2000–2100), so a stray year is a 400, not a 503.
  periode: z.string().regex(/^(20\d{2}|2100)-(0[1-9]|1[0-2])-01$/, "periode adalah tanggal 1, tahun 2000–2100"),
  // Up to 10^11 a JavaScript number still holds four decimals exactly, so the check below is real.
  nilai: z.number().finite().min(-100_000_000_000).max(100_000_000_000)
    .refine((value) => Math.abs(Math.round(value * 10_000) - value * 10_000) < 1e-6, "paling banyak empat desimal"),
  catatan: z.string().trim().max(500).default(""),
}).strict();

/** §5.1: the months a period of each kind may start in. */
const AWAL: Record<PeriodeJenis, number[]> = { bulan: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], triwulan: [1, 4, 7, 10], semester: [1, 7], tahun: [1] };

export function awalPeriode(jenis: PeriodeJenis, periode: string): boolean {
  const month = Number(periode.slice(5, 7));
  return periode.endsWith("-01") && AWAL[jenis].includes(month);
}

/** The first day of the period of this kind that contains `hariIni` (YYYY-MM-DD). */
export function periodeSaatIni(jenis: PeriodeJenis, hariIni: string): string {
  const month = Number(hariIni.slice(5, 7));
  const start = Math.max(...AWAL[jenis].filter((awal) => awal <= month));
  return `${hariIni.slice(0, 4)}-${String(start).padStart(2, "0")}-01`;
}

interface IndikatorRow {
  id: string;
  program_id: string;
  nama: string;
  satuan: string;
  periode_jenis: PeriodeJenis;
  arah: Arah;
  urutan: number;
  aktif: boolean;
}

interface NilaiRow {
  id: string;
  indikator_id: string;
  jenis: JenisNilai;
  periode: string;
  nilai: string;
  catatan: string;
  dicatat_oleh: string;
  dicatat_pada: Date;
}

export interface Titik {
  periode: string;
  nilai: number;
}

export interface Ringkasan {
  baseline: Titik | null;
  target: Titik | null;
  aktual: Titik | null;
  capaian: number | null;
  tercapai: boolean;
}

/**
 * §5.2, from the values of one indicator ordered oldest first:
 * - baseline: the latest recorded baseline;
 * - the latest period that has an actual, with that period's target; without any actual, the
 *   nearest target from the current period on (else the latest target);
 * - capaian = (aktual − baseline) ÷ (target − baseline), in percent, clamped to 0–999 and rounded
 *   down (so it never shows 100% before the target is reached), empty when target equals baseline,
 *   when the target lies on the wrong side of the baseline for the direction, or when one of the
 *   three is missing. The same formula serves `turun`.
 * - tercapai: the actual reached the target in the indicator's direction.
 */
export function ringkas(arahIndikator: Arah, jenisPeriode: PeriodeJenis, values: Array<{ jenis: JenisNilai; periode: string; nilai: number }>, hariIni: string): Ringkasan {
  const latest = new Map<string, Titik>();
  let baseline: Titik | null = null;
  for (const value of values) {
    if (value.jenis === "baseline") baseline = { periode: value.periode, nilai: value.nilai };
    else latest.set(`${value.jenis}:${value.periode}`, { periode: value.periode, nilai: value.nilai });
  }
  const of = (jenis: "target" | "aktual") => [...latest.entries()].filter(([key]) => key.startsWith(`${jenis}:`)).map(([, titik]) => titik).sort((a, b) => a.periode.localeCompare(b.periode));
  const actuals = of("aktual");
  const targets = of("target");
  const aktual = actuals.at(-1) ?? null;
  let target: Titik | null;
  if (aktual) target = latest.get(`target:${aktual.periode}`) ?? null;
  else {
    const sekarang = periodeSaatIni(jenisPeriode, hariIni);
    target = targets.find((titik) => titik.periode >= sekarang) ?? targets.at(-1) ?? null;
  }
  let capaian: number | null = null;
  const searah = target && baseline ? (arahIndikator === "naik" ? target.nilai > baseline.nilai : target.nilai < baseline.nilai) : false;
  if (aktual && target && baseline && searah) {
    const raw = ((aktual.nilai - baseline.nilai) / (target.nilai - baseline.nilai)) * 100;
    capaian = Math.floor(Math.min(999, Math.max(0, raw)) * 10 + 1e-9) / 10;
  }
  const tercapai = aktual !== null && target !== null && (arahIndikator === "naik" ? aktual.nilai >= target.nilai : aktual.nilai <= target.nilai);
  return { baseline, target, aktual, capaian, tercapai };
}

const RIWAYAT_MAKS = 500;
const INDIKATOR_COLUMNS = "id, program_id, nama, satuan, periode_jenis, arah, urutan, aktif";
const NILAI_COLUMNS = "id::text AS id, indikator_id, jenis, to_char(periode, 'YYYY-MM-DD') AS periode, nilai::text AS nilai, catatan, dicatat_oleh, dicatat_pada";

/** §5.2 for the program list: active indicators and how many reached their target, per program. */
export async function ringkasProgram(db: Db, programIds: string[], hariIni: string): Promise<Map<string, { total: number; tercapai: number }>> {
  const result = new Map<string, { total: number; tercapai: number }>();
  if (programIds.length === 0) return result;
  const indikator = await db.query<IndikatorRow>(`SELECT ${INDIKATOR_COLUMNS} FROM kerja_indikator WHERE program_id = ANY ($1::uuid[]) AND aktif`, [programIds]);
  const values = await valuesOf(db, indikator.rows.map((row) => row.id));
  for (const row of indikator.rows) {
    const entry = result.get(row.program_id) ?? { total: 0, tercapai: 0 };
    entry.total += 1;
    if (ringkas(row.arah, row.periode_jenis, values.get(row.id) ?? [], hariIni).tercapai) entry.tercapai += 1;
    result.set(row.program_id, entry);
  }
  return result;
}

async function valuesOf(db: Db, ids: string[]): Promise<Map<string, Array<{ jenis: JenisNilai; periode: string; nilai: number }>>> {
  const map = new Map<string, Array<{ jenis: JenisNilai; periode: string; nilai: number }>>();
  if (ids.length === 0) return map;
  const rows = await db.query<NilaiRow>(`SELECT ${NILAI_COLUMNS} FROM kerja_indikator_nilai WHERE indikator_id = ANY ($1::uuid[]) ORDER BY indikator_id, id`, [ids]);
  for (const row of rows.rows) {
    const list = map.get(row.indikator_id) ?? [];
    list.push({ jenis: row.jenis, periode: row.periode, nilai: Number(row.nilai) });
    map.set(row.indikator_id, list);
  }
  return map;
}

function requireAktif(program: ProgramRow): void {
  if (program.status !== "aktif") throw new KerjaError(409, "program_tidak_aktif", "Program ini sudah selesai atau batal; indikatornya hanya bisa dibaca.");
}

export class KerjaIndikator {
  private readonly now: () => Date;

  constructor(
    private readonly pool: Pool,
    private readonly directory: KerjaDirectory,
    options: { now?: () => Date } = {},
  ) {
    this.now = options.now ?? (() => new Date());
  }

  private hariIni(): string {
    // Periods are calendar months in WIB, like every Kerja date.
    return jakartaDate(this.now());
  }

  /** §5.2 for the room's program list: per program, active indicators and how many reached target. */
  async ringkasDaftar(programIds: string[]) {
    return ringkasProgram(this.pool, programIds, this.hariIni());
  }

  /** §5.2: the compact view of a program's indicators. */
  async list(viewer: Viewer, programId: string) {
    const { program, akses } = await requireProgram(this.pool, programId, viewer, "baca");
    const rows = await this.pool.query<IndikatorRow>(`SELECT ${INDIKATOR_COLUMNS} FROM kerja_indikator WHERE program_id = $1 ORDER BY aktif DESC, urutan, id`, [program.id]);
    const values = await valuesOf(this.pool, rows.rows.map((row) => row.id));
    const hariIni = this.hariIni();
    return {
      dapatKerja: akses.peran !== "peninjau" && akses.status === "aktif" && program.status === "aktif",
      items: rows.rows.map((row) => ({
        id: row.id, nama: row.nama, satuan: row.satuan, periodeJenis: row.periode_jenis, arah: row.arah, aktif: row.aktif,
        ...ringkas(row.arah, row.periode_jenis, values.get(row.id) ?? [], hariIni),
      })),
    };
  }

  async create(viewer: Viewer, programId: string, input: z.infer<typeof indikatorCreateSchema>) {
    return withTransaction(this.pool, async (client) => {
      const { program } = await requireProgram(client, programId, viewer, "kerja", true);
      requireAktif(program);
      const urutan = (await client.query<{ n: number }>("SELECT COALESCE(max(urutan) + 1, 0)::int AS n FROM kerja_indikator WHERE program_id = $1", [program.id])).rows[0]!.n;
      const id = randomUUID();
      await client.query(
        `INSERT INTO kerja_indikator (id, program_id, nama, satuan, periode_jenis, arah, urutan, dibuat_oleh, diperbarui_oleh) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8)`,
        [id, program.id, input.nama, input.satuan, input.periode_jenis, input.arah, urutan, viewer.actor],
      );
      await writeProgramHistory(client, { programId: program.id, aksi: "indikator_dibuat", aktor: viewer.actor, baru: { indikator_id: id, nama: input.nama, satuan: input.satuan, periode_jenis: input.periode_jenis, arah: input.arah } });
      return { id };
    });
  }

  /** Finds the program, takes its lock, then reads the indicator under it (same order as program.ts). */
  private async lock(db: Db, indikatorId: string, viewer: Viewer, tingkat: "baca" | "kerja") {
    if (!isUuid(indikatorId)) notFound();
    const found = (await db.query<{ program_id: string }>("SELECT program_id FROM kerja_indikator WHERE id = $1", [indikatorId])).rows[0];
    if (!found) notFound();
    const { program, akses } = await requireProgram(db, found.program_id, viewer, tingkat, tingkat === "kerja");
    const row = (await db.query<IndikatorRow>(`SELECT ${INDIKATOR_COLUMNS} FROM kerja_indikator WHERE id = $1${tingkat === "kerja" ? " FOR UPDATE" : ""}`, [indikatorId])).rows[0];
    if (!row) notFound();
    return { program, akses, indikator: row };
  }

  async update(viewer: Viewer, indikatorId: string, input: z.infer<typeof indikatorUpdateSchema>) {
    return withTransaction(this.pool, async (client) => {
      const { program, indikator } = await this.lock(client, indikatorId, viewer, "kerja");
      requireAktif(program);
      const next = {
        nama: input.nama ?? indikator.nama,
        satuan: input.satuan ?? indikator.satuan,
        periode_jenis: input.periode_jenis ?? indikator.periode_jenis,
        arah: input.arah ?? indikator.arah,
        aktif: input.aktif ?? indikator.aktif,
      };
      if (next.periode_jenis !== indikator.periode_jenis) {
        const has = (await client.query("SELECT 1 FROM kerja_indikator_nilai WHERE indikator_id = $1 LIMIT 1", [indikator.id])).rowCount ?? 0;
        if (has > 0) throw new KerjaError(409, "periode_tetap", "Indikator ini sudah punya nilai; jenis periodenya tidak bisa diganti. Buat indikator baru bila perlu.");
      }
      const lama: Record<string, unknown> = {};
      const baru: Record<string, unknown> = {};
      for (const key of ["nama", "satuan", "periode_jenis", "arah", "aktif"] as const) {
        if (next[key] !== indikator[key]) {
          lama[key] = indikator[key];
          baru[key] = next[key];
        }
      }
      if (Object.keys(baru).length === 0) return { id: indikator.id };
      await client.query(
        "UPDATE kerja_indikator SET nama = $2, satuan = $3, periode_jenis = $4, arah = $5, aktif = $6, diperbarui_oleh = $7, diperbarui_pada = now() WHERE id = $1",
        [indikator.id, next.nama, next.satuan, next.periode_jenis, next.arah, next.aktif, viewer.actor],
      );
      await writeProgramHistory(client, { programId: program.id, aksi: "indikator_diubah", aktor: viewer.actor, lama: { indikator_id: indikator.id, ...lama }, baru: { indikator_id: indikator.id, ...baru } });
      return { id: indikator.id };
    });
  }

  /** §5.1: a value is only ever added; recording again for the same kind and period corrects it. */
  async record(viewer: Viewer, indikatorId: string, input: z.infer<typeof nilaiCreateSchema>) {
    return withTransaction(this.pool, async (client) => {
      const { program, indikator } = await this.lock(client, indikatorId, viewer, "kerja");
      requireAktif(program);
      if (!indikator.aktif) throw new KerjaError(409, "indikator_nonaktif", "Indikator ini sudah tidak dipakai; aktifkan lagi untuk mencatat nilai.");
      if (!awalPeriode(indikator.periode_jenis, input.periode)) {
        invalid(`Periode ${input.periode} bukan awal ${indikator.periode_jenis}.`, "periode_tidak_sah");
      }
      // §5.4 DRAFT: an actual cannot belong to a period that has not started. Values cannot be
      // deleted, so a mistyped future year would otherwise take over the summary for good.
      if (input.jenis === "aktual" && input.periode > periodeSaatIni(indikator.periode_jenis, this.hariIni())) {
        invalid(`Nilai aktual untuk periode ${input.periode} belum bisa dicatat; periodenya belum berjalan.`, "periode_tidak_sah");
      }
      const row = (await client.query<{ id: string }>(
        "INSERT INTO kerja_indikator_nilai (indikator_id, jenis, periode, nilai, catatan, dicatat_oleh) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id::text AS id",
        [indikator.id, input.jenis, input.periode, input.nilai, input.catatan, viewer.actor],
      )).rows[0]!;
      await writeProgramHistory(client, {
        programId: program.id, aksi: "nilai_dicatat", aktor: viewer.actor,
        baru: { indikator_id: indikator.id, jenis: input.jenis, periode: input.periode, nilai: input.nilai },
      });
      return { id: row.id };
    });
  }

  /** §5.1 "riwayatnya terbaca": every recorded value, newest first. */
  async history(viewer: Viewer, indikatorId: string) {
    const { indikator } = await this.lock(this.pool, indikatorId, viewer, "baca");
    const view = await this.directory.view();
    // Ids follow commit order (writes are serialized by the program lock); dicatat_pada is the
    // transaction start and can tie or invert.
    const rows = await this.pool.query<NilaiRow>(`SELECT ${NILAI_COLUMNS} FROM kerja_indikator_nilai WHERE indikator_id = $1 ORDER BY id DESC LIMIT ${RIWAYAT_MAKS + 1}`, [indikator.id]);
    return {
      id: indikator.id,
      nama: indikator.nama,
      satuan: indikator.satuan,
      terpotong: rows.rows.length > RIWAYAT_MAKS,
      items: rows.rows.slice(0, RIWAYAT_MAKS).map((row) => ({
        id: row.id, jenis: row.jenis, periode: row.periode, nilai: Number(row.nilai), catatan: row.catatan,
        dicatatOleh: personRef(view, row.dicatat_oleh), dicatatPada: row.dicatat_pada.toISOString(),
      })),
    };
  }
}
