import { randomUUID } from "node:crypto";

import type { Pool } from "pg";
import { z } from "zod";

import { isUuid, requireRoom, type RuangAkses, type Viewer } from "./access.js";
import { forbidden, KerjaError, notFound, withTransaction, type Db } from "./db.js";
import type { DirectoryView, KerjaDirectory } from "./directory.js";
import { csvCell, KATALOG_DIMENSI, requireProgram, writeProgramHistory, type ProgramRow } from "./program.js";
import { personRef } from "./ruang.js";

/**
 * KERJA-IMPL-006 tahap B: budget versions. Submitting freezes the worksheet into version n; the
 * approvers are resolved once, from the Organization Directory, and stored with its version
 * (AGENTS.md §6). Every decision is checked against that snapshot, never against today's structure.
 */

export const ajukanSchema = z.object({ catatan: z.string().trim().max(2000).default("") }).strict();
export const tolakSchema = z.object({ alasan: z.string().trim().min(1).max(2000) }).strict();

type StatusVersi = "diajukan" | "disetujui" | "ditolak" | "ditarik";

interface Dasar {
  /** `unit_induk`: pj of the nearest parent unit's room; `ruang_program`: the program room's own pj (A-01). */
  aturan: "unit_induk" | "ruang_program";
  unit_id: string;
  ruang_id: string;
}

interface VersiRow {
  id: string;
  program_id: string;
  program_kode: string;
  unit_id: string;
  nomor: number;
  status: StatusVersi;
  total: string;
  catatan: string;
  diajukan_oleh: string;
  diajukan_pada: Date;
  penyetuju: string[];
  penyetuju_dasar: Dasar;
  directory_versi: string;
  katalog: string;
  diputus_oleh: string | null;
  diputus_pada: Date | null;
  alasan: string | null;
}

const VERSI_COLUMNS = `v.id, v.program_id, v.program_kode, v.unit_id, v.nomor, v.status, v.total::text AS total, v.catatan, v.diajukan_oleh,
  v.diajukan_pada, v.penyetuju, v.penyetuju_dasar, v.directory_versi, v.katalog, v.diputus_oleh, v.diputus_pada, v.alasan`;

/**
 * §4.2 (A-01, DRAFT): walk the program unit's parents in the Directory, nearest first; the first
 * one with an active permanent room whose pj is someone other than the submitter supplies the
 * approvers. Otherwise the program room's own pj, still not the submitter. Inactive people never
 * count. Nobody left: refused, with the reason.
 */
export async function resolvePenyetuju(db: Db, view: DirectoryView, program: ProgramRow, pengaju: string): Promise<{ penyetuju: string[]; dasar: Dasar }> {
  const eligible = (id: string) => id !== pengaju && view.people.get(id)?.aktif === true;
  const pjOf = async (where: string, param: string) => (await db.query<{ ruang_id: string; person_id: string }>(
    `SELECT r.id AS ruang_id, a.person_id FROM kerja_ruang r JOIN kerja_ruang_anggota a ON a.ruang_id = r.id
     WHERE r.jenis = 'tetap' AND r.status = 'aktif' AND a.peran = 'pj' AND ${where} ORDER BY r.id, a.person_id`,
    [param],
  )).rows.filter((row) => eligible(row.person_id));
  // A unit the Directory no longer knows would silently skip every parent: refuse instead.
  if (!view.units.has(program.unit_id)) {
    throw new KerjaError(409, "unit_tidak_dikenal", "Unit program ini tidak ada di Organization Directory, sehingga penyetujunya tidak bisa ditentukan. Hubungi HCM.");
  }
  for (const unit of view.ancestry(program.unit_id).slice(1)) {
    const rows = await pjOf("r.unit_id = $1", unit.id);
    if (rows.length > 0) {
      return { penyetuju: [...new Set(rows.map((row) => row.person_id))], dasar: { aturan: "unit_induk", unit_id: unit.id, ruang_id: rows[0]!.ruang_id } };
    }
  }
  const own = await pjOf("r.id = $1", program.ruang_id);
  if (own.length > 0) {
    return { penyetuju: [...new Set(own.map((row) => row.person_id))], dasar: { aturan: "ruang_program", unit_id: program.unit_id, ruang_id: program.ruang_id } };
  }
  throw new KerjaError(409, "penyetuju_tidak_ada",
    "Tidak ada yang bisa menyetujui versi ini: unit induk belum punya ruang tetap dengan penanggung jawab, dan penanggung jawab ruang ini adalah Anda sendiri. Minta pengelola Kerja menambahkan penanggung jawab.");
}

export class KerjaAnggaranVersi {
  constructor(
    private readonly pool: Pool,
    private readonly directory: KerjaDirectory,
  ) {}

  /** For `/context`: how many versions wait for this person's decision. */
  async countMenunggu(personId: string): Promise<number> {
    const row = (await this.pool.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM kerja_anggaran_versi WHERE status = 'diajukan' AND penyetuju @> ARRAY[$1]::text[] AND diajukan_oleh <> $1",
      [personId],
    )).rows[0];
    return row?.n ?? 0;
  }

  /** §4.1: a program's versions, newest first; `berlaku` is the highest approved one. */
  async list(viewer: Viewer, programId: string) {
    const { program, akses } = await requireProgram(this.pool, programId, viewer, "baca");
    const view = await this.directory.view();
    const rows = await this.pool.query<VersiRow>(`SELECT ${VERSI_COLUMNS} FROM kerja_anggaran_versi v WHERE v.program_id = $1 ORDER BY v.nomor DESC`, [program.id]);
    const berlaku = rows.rows.find((row) => row.status === "disetujui") ?? null;
    const menunggu = rows.rows.some((row) => row.status === "diajukan");
    const kosong = (await this.pool.query<{ n: number }>("SELECT count(*)::int AS n FROM kerja_anggaran_baris WHERE program_id = $1", [program.id])).rows[0]!.n === 0;
    return {
      berlaku: berlaku ? { id: berlaku.id, nomor: berlaku.nomor, total: Number(berlaku.total) } : null,
      dapatMengajukan: akses.peran !== "peninjau" && akses.status === "aktif" && program.status === "aktif" && !menunggu && !kosong,
      items: rows.rows.map((row) => ({
        id: row.id, nomor: row.nomor, status: row.status, total: Number(row.total),
        diajukanOleh: personRef(view, row.diajukan_oleh), diajukanPada: row.diajukan_pada.toISOString(),
        diputusOleh: row.diputus_oleh ? personRef(view, row.diputus_oleh) : null, diputusPada: row.diputus_pada?.toISOString() ?? null,
        penyetuju: row.penyetuju.map((id) => personRef(view, id)),
      })),
    };
  }

  async ajukan(viewer: Viewer, programId: string, input: z.infer<typeof ajukanSchema>) {
    try {
      return await withTransaction(this.pool, async (client) => {
        // The program row lock serializes two submissions of the same program.
        const { program } = await requireProgram(client, programId, viewer, "kerja", true);
        if (program.status !== "aktif") throw new KerjaError(409, "program_tidak_aktif", "Program ini sudah selesai atau batal; anggarannya tidak bisa diajukan.");
        const pending = (await client.query("SELECT 1 FROM kerja_anggaran_versi WHERE program_id = $1 AND status = 'diajukan'", [program.id])).rowCount ?? 0;
        if (pending > 0) throw new KerjaError(409, "versi_masih_diajukan", "Masih ada versi yang menunggu keputusan. Tarik dulu versi itu untuk mengajukan yang baru.");
        const sum = (await client.query<{ n: number; total: string | null }>(
          "SELECT count(*)::int AS n, sum(jumlah)::text AS total FROM kerja_anggaran_baris WHERE program_id = $1",
          [program.id],
        )).rows[0]!;
        if (sum.n === 0) throw new KerjaError(409, "anggaran_kosong", "Lembar kerja anggaran masih kosong; isi baris anggaran dulu.");
        const view = await this.directory.view();
        if (!view) throw new KerjaError(503, "directory_belum_tersedia", "Organization Directory belum tersedia.");
        const { penyetuju, dasar } = await resolvePenyetuju(client, view, program, viewer.personId);
        const nomor = (await client.query<{ n: number }>("SELECT COALESCE(max(nomor), 0)::int + 1 AS n FROM kerja_anggaran_versi WHERE program_id = $1", [program.id])).rows[0]!.n;
        const id = randomUUID();
        await client.query(
          `INSERT INTO kerja_anggaran_versi (id, program_id, program_kode, unit_id, nomor, total, catatan, diajukan_oleh, penyetuju, penyetuju_dasar, directory_versi, katalog)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
          [id, program.id, program.kode, program.unit_id, nomor, sum.total ?? "0", input.catatan, viewer.actor, penyetuju, JSON.stringify(dasar), view.version, KATALOG_DIMENSI],
        );
        // Exactly the worksheet as it stands now, kegiatan names included (§4.1).
        await client.query(
          `INSERT INTO kerja_anggaran_versi_baris (versi_id, program_kode, unit_id, baris_id, kegiatan_id, kegiatan_nama, kegiatan_urutan, uraian, pos, akun_eksternal, sumber_dana,
             volume, satuan, harga_satuan, jumlah, bulan, urutan)
           SELECT $1, b.program_kode, b.unit_id, b.id, g.id, g.nama, g.urutan, b.uraian, b.pos, ps.akun_eksternal, b.sumber_dana, b.volume, b.satuan, b.harga_satuan, b.jumlah, b.bulan, b.urutan
           FROM kerja_anggaran_baris b JOIN kerja_kegiatan g ON g.id = b.kegiatan_id JOIN kerja_pos ps ON ps.kode = b.pos WHERE b.program_id = $2`,
          [id, program.id],
        );
        await writeProgramHistory(client, { programId: program.id, aksi: "versi_diajukan", aktor: viewer.actor, baru: { versi_id: id, nomor, total: Number(sum.total ?? 0), penyetuju } });
        return { id, nomor, penyetuju: penyetuju.map((person) => personRef(view, person)) };
      });
    } catch (error) {
      const pg = error as { code?: unknown; constraint?: unknown };
      if (pg.code === "23505" && pg.constraint === "kerja_anggaran_versi_satu_diajukan") {
        throw new KerjaError(409, "versi_masih_diajukan", "Masih ada versi yang menunggu keputusan.");
      }
      throw error;
    }
  }

  /**
   * §4.3: room members see every version; a candidate approver who is not a member sees only a
   * version waiting for them, and anyone sees a version they decided. Everyone else: 404.
   */
  private async akses(db: Db, versiId: string, viewer: Viewer, lock = false): Promise<{ versi: VersiRow; program: ProgramRow; anggota: RuangAkses | null; calon: boolean }> {
    if (!isUuid(versiId)) notFound();
    const versi = (await db.query<VersiRow>(`SELECT ${VERSI_COLUMNS} FROM kerja_anggaran_versi v WHERE v.id = $1${lock ? " FOR UPDATE" : ""}`, [versiId])).rows[0];
    if (!versi) notFound();
    const program = (await db.query<ProgramRow>(
      `SELECT id, ruang_id, unit_id, kode, tahun, nama, uraian, to_char(mulai, 'YYYY-MM-DD') AS mulai, to_char(selesai, 'YYYY-MM-DD') AS selesai, status,
              dibuat_oleh, dibuat_pada, diperbarui_pada FROM kerja_program WHERE id = $1`,
      [versi.program_id],
    )).rows[0]!;
    let anggota: RuangAkses | null = null;
    try {
      anggota = await requireRoom(db, program.ruang_id, viewer, "baca");
    } catch (error) {
      if (!(error instanceof KerjaError && error.statusCode === 404)) throw error;
    }
    const calon = versi.penyetuju.includes(viewer.personId) && versi.diajukan_oleh !== viewer.personId;
    const pemutus = versi.diputus_oleh === viewer.personId && (versi.status === "disetujui" || versi.status === "ditolak");
    if (!anggota && !(calon && versi.status === "diajukan") && !pemutus) notFound();
    return { versi, program, anggota, calon };
  }

  async get(viewer: Viewer, versiId: string) {
    const { versi, program, anggota, calon } = await this.akses(this.pool, versiId, viewer);
    const view = await this.directory.view();
    const [ruang, lines, katalogPos, katalogSumber, tertinggi] = await Promise.all([
      this.pool.query<{ nama: string; status: string }>("SELECT nama, status FROM kerja_ruang WHERE id = $1", [program.ruang_id]),
      this.pool.query<{ kegiatan_id: string; kegiatan_nama: string; uraian: string; pos: string; sumber_dana: string; volume: string; satuan: string; harga_satuan: string; jumlah: string; bulan: string | null }>(
        `SELECT kegiatan_id, kegiatan_nama, uraian, pos, sumber_dana, volume::text AS volume, satuan, harga_satuan::text AS harga_satuan, jumlah::text AS jumlah,
                to_char(bulan, 'YYYY-MM') AS bulan
         FROM kerja_anggaran_versi_baris WHERE versi_id = $1 ORDER BY kegiatan_urutan, kegiatan_id, urutan, id`,
        [versi.id],
      ),
      this.pool.query<{ kode: string; nama: string; jenis: string }>("SELECT kode, nama, jenis FROM kerja_pos"),
      this.pool.query<{ kode: string; nama: string; pembatasan: string }>("SELECT kode, nama, pembatasan FROM kerja_sumber_dana"),
      this.pool.query<{ id: string }>("SELECT id FROM kerja_anggaran_versi WHERE program_id = $1 AND status = 'disetujui' ORDER BY nomor DESC LIMIT 1", [program.id]),
    ]);
    const posInfo = new Map(katalogPos.rows.map((row) => [row.kode, row]));
    const sumberInfo = new Map(katalogSumber.rows.map((row) => [row.kode, row]));
    const kegiatan: Array<{ id: string; nama: string; total: number; baris: Array<Record<string, unknown>> }> = [];
    const perPos = new Map<string, number>();
    const perSumber = new Map<string, number>();
    for (const row of lines.rows) {
      let group = kegiatan.find((item) => item.id === row.kegiatan_id);
      if (!group) kegiatan.push((group = { id: row.kegiatan_id, nama: row.kegiatan_nama, total: 0, baris: [] }));
      const jumlah = Number(row.jumlah);
      group.total += jumlah;
      group.baris.push({
        uraian: row.uraian, pos: row.pos, posNama: posInfo.get(row.pos)?.nama ?? row.pos, sumberDana: row.sumber_dana,
        sumberDanaNama: sumberInfo.get(row.sumber_dana)?.nama ?? row.sumber_dana, volume: Number(row.volume), satuan: row.satuan,
        hargaSatuan: Number(row.harga_satuan), jumlah, bulan: row.bulan,
      });
      perPos.set(row.pos, (perPos.get(row.pos) ?? 0) + jumlah);
      perSumber.set(row.sumber_dana, (perSumber.get(row.sumber_dana) ?? 0) + jumlah);
    }
    const menunggu = versi.status === "diajukan";
    const bolehTarik = menunggu && anggota !== null && anggota.status === "aktif" && anggota.peran !== "peninjau"
      && (versi.diajukan_oleh === viewer.personId || anggota.peran === "pj");
    return {
      id: versi.id,
      nomor: versi.nomor,
      status: versi.status,
      berlaku: tertinggi.rows[0]?.id === versi.id,
      total: Number(versi.total),
      catatan: versi.catatan,
      program: { id: program.id, kode: program.kode, nama: program.nama, tahun: program.tahun, status: program.status },
      unit: { id: versi.unit_id, nama: view?.units.get(versi.unit_id)?.nama ?? null },
      ruang: { id: program.ruang_id, nama: ruang.rows[0]?.nama ?? "", anggota: anggota !== null },
      diajukanOleh: personRef(view, versi.diajukan_oleh),
      diajukanPada: versi.diajukan_pada.toISOString(),
      penyetuju: versi.penyetuju.map((id) => personRef(view, id)),
      dasar: { aturan: versi.penyetuju_dasar.aturan, unit: view?.units.get(versi.penyetuju_dasar.unit_id)?.nama ?? null },
      diputusOleh: versi.diputus_oleh ? personRef(view, versi.diputus_oleh) : null,
      diputusPada: versi.diputus_pada?.toISOString() ?? null,
      alasan: versi.alasan,
      dapatMemutus: menunggu && calon,
      dapatMenarik: bolehTarik,
      katalog: versi.katalog,
      kegiatan,
      perPos: [...perPos.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([kode, rencana]) => ({ pos: kode, nama: posInfo.get(kode)?.nama ?? kode, jenis: posInfo.get(kode)?.jenis ?? "belanja", rencana })),
      perSumberDana: [...perSumber.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([kode, rencana]) => ({
        kode, nama: sumberInfo.get(kode)?.nama ?? kode, pembatasan: sumberInfo.get(kode)?.pembatasan ?? "tanpa", rencana,
      })),
    };
  }

  /**
   * §4.3: only a candidate in the snapshot decides, and never the submitter (also a CHECK in 0039).
   * "Still an active employee with Kerja access" is the route's viewer guard.
   */
  private async putus(viewer: Viewer, versiId: string, status: "disetujui" | "ditolak", alasan: string | null) {
    return withTransaction(this.pool, async (client) => {
      const { versi, program, anggota, calon } = await this.akses(client, versiId, viewer, true);
      if (versi.status !== "diajukan") throw new KerjaError(409, "versi_sudah_diputus", "Versi ini sudah diputus atau ditarik.");
      if (!calon) {
        if (anggota) forbidden(versi.diajukan_oleh === viewer.personId ? "Pengaju tidak bisa memutus versinya sendiri." : "Anda bukan penyetuju versi ini.");
        notFound();
      }
      if (status === "disetujui") {
        // Read under share locks: closing the program or archiving the room cannot slip in before
        // this approval commits. Lock order version → program → room; nothing takes them reversed.
        const now = (await client.query<{ program: string; ruang: string }>(
          `SELECT p.status AS program, r.status AS ruang FROM kerja_program p JOIN kerja_ruang r ON r.id = p.ruang_id WHERE p.id = $1 FOR SHARE OF p, r`,
          [program.id],
        )).rows[0]!;
        if (now.program !== "aktif") throw new KerjaError(409, "program_tidak_aktif", "Program ini sudah selesai atau batal; versinya tidak bisa disetujui, hanya ditolak.");
        if (now.ruang !== "aktif") throw new KerjaError(409, "ruang_diarsipkan", "Ruang program ini sudah diarsipkan; versinya tidak bisa disetujui, hanya ditolak.");
      }
      await client.query(
        "UPDATE kerja_anggaran_versi SET status = $2, diputus_oleh = $3, diputus_pada = now(), alasan = $4 WHERE id = $1",
        [versi.id, status, viewer.actor, alasan],
      );
      await writeProgramHistory(client, {
        programId: program.id, aksi: status === "disetujui" ? "versi_disetujui" : "versi_ditolak", aktor: viewer.actor,
        // §6: the reason stays on the version row; history only marks that one was given.
        baru: { versi_id: versi.id, nomor: versi.nomor, ...(alasan ? { alasan_diisi: true } : {}) },
      });
      return { id: versi.id, status };
    });
  }

  setujui(viewer: Viewer, versiId: string) {
    return this.putus(viewer, versiId, "disetujui", null);
  }

  tolak(viewer: Viewer, versiId: string, input: z.infer<typeof tolakSchema>) {
    return this.putus(viewer, versiId, "ditolak", input.alasan);
  }

  /** §4.3: the submitter or the room's pj takes a pending version back. */
  async tarik(viewer: Viewer, versiId: string) {
    return withTransaction(this.pool, async (client) => {
      const { versi, program } = await this.akses(client, versiId, viewer, true);
      const akses = await requireRoom(client, program.ruang_id, viewer, "kerja");
      if (versi.diajukan_oleh !== viewer.personId && akses.peran !== "pj") forbidden("Hanya pengaju atau penanggung jawab ruang yang bisa menarik versi.");
      if (versi.status !== "diajukan") throw new KerjaError(409, "versi_sudah_diputus", "Versi ini sudah diputus atau ditarik.");
      await client.query("UPDATE kerja_anggaran_versi SET status = 'ditarik', diputus_oleh = $2, diputus_pada = now() WHERE id = $1", [versi.id, viewer.actor]);
      await writeProgramHistory(client, { programId: program.id, aksi: "versi_ditarik", aktor: viewer.actor, baru: { versi_id: versi.id, nomor: versi.nomor } });
      return { id: versi.id, status: "ditarik" as const };
    });
  }

  /** §2 `/persetujuan`: everything that waits for me, and the 20 I decided last. */
  async persetujuan(viewer: Viewer) {
    const view = await this.directory.view();
    type Row = VersiRow & { program_nama: string; ruang_nama: string };
    const select = `SELECT ${VERSI_COLUMNS}, p.nama AS program_nama, r.nama AS ruang_nama
       FROM kerja_anggaran_versi v JOIN kerja_program p ON p.id = v.program_id JOIN kerja_ruang r ON r.id = p.ruang_id`;
    const [menunggu, diputus] = await Promise.all([
      this.pool.query<Row>(`${select} WHERE v.status = 'diajukan' AND v.penyetuju @> ARRAY[$1]::text[] AND v.diajukan_oleh <> $1 ORDER BY v.diajukan_pada, v.id`, [viewer.personId]),
      this.pool.query<Row>(`${select} WHERE v.diputus_oleh = $1 AND v.status IN ('disetujui', 'ditolak') ORDER BY v.diputus_pada DESC, v.id LIMIT 20`, [viewer.personId]),
    ]);
    const item = (row: Row) => ({
      id: row.id, nomor: row.nomor, status: row.status, total: Number(row.total),
      program: { kode: row.program_kode, nama: row.program_nama }, ruang: row.ruang_nama, unit: view?.units.get(row.unit_id)?.nama ?? null,
      diajukanOleh: personRef(view, row.diajukan_oleh), diajukanPada: row.diajukan_pada.toISOString(), diputusPada: row.diputus_pada?.toISOString() ?? null,
    });
    return { menunggu: menunggu.rows.map(item), diputus: diputus.rows.map(item) };
  }

  /** §3.7 for a frozen version: what Keuangan would take as the approved budget. */
  async exportCsv(viewer: Viewer, versiId: string): Promise<{ filename: string; body: string }> {
    const { versi, program } = await this.akses(this.pool, versiId, viewer);
    const rows = await this.pool.query<{
      kegiatan_nama: string; uraian: string; pos: string; akun_eksternal: string | null; sumber_dana: string; volume: string; satuan: string;
      harga_satuan: string; jumlah: string; bulan: string | null;
    }>(
      `SELECT b.kegiatan_nama, b.uraian, b.pos, b.akun_eksternal, b.sumber_dana, b.volume::text AS volume, b.satuan, b.harga_satuan::text AS harga_satuan,
              b.jumlah::text AS jumlah, to_char(b.bulan, 'YYYY-MM') AS bulan
       FROM kerja_anggaran_versi_baris b WHERE b.versi_id = $1 ORDER BY b.kegiatan_urutan, b.kegiatan_id, b.urutan, b.id`,
      [versi.id],
    );
    const header = ["program", "unit", "kegiatan", "uraian", "pos", "akunEksternal", "sumberDana", "volume", "satuan", "hargaSatuan", "jumlah", "bulan"];
    const lines = [
      `# katalog=${versi.katalog}; program=${program.kode}; versi=${versi.nomor}; status=${versi.status}`,
      header.join(";"),
      ...rows.rows.map((row) => [
        versi.program_kode, versi.unit_id, row.kegiatan_nama, row.uraian, row.pos, row.akun_eksternal ?? "", row.sumber_dana,
        row.volume, row.satuan, row.harga_satuan, row.jumlah, row.bulan ?? "",
      ].map(csvCell).join(";")),
    ];
    return { filename: `anggaran-${program.kode}-v${versi.nomor}.csv`, body: `\uFEFF${lines.join("\r\n")}\r\n` };
  }
}
