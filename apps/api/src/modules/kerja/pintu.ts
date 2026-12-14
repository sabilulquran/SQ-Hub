import { randomUUID } from "node:crypto";

import type { Pool } from "pg";
import { z } from "zod";

import type { Viewer } from "./access.js";
import type { KerjaConfig } from "./config.js";
import type { KerjaDirectory } from "./directory.js";
import type { KerjaAttachments } from "./lampiran.js";
import { invalid, KerjaError, notFound, withTransaction, type Db } from "./db.js";
import { sanitizeForPengaju, sanitizeHtml } from "./html.js";

/**
 * KERJA-IMPL-003 (R2.1): the whole requester path, and nothing else.
 *
 * Every other Kerja SQ query carries a room filter and answers 404 to a non-member. This file
 * holds the one exception: rights that attach to a CARD, held by someone who must not know the
 * room exists. Two rules keep that exception honest, and both are tested:
 *
 *   D-1  Each response here is built by its own SELECT naming its own columns. Nothing in this
 *        file reuses a card serialiser from papan.ts or kartu.ts. Filtering a member response
 *        would mean every field added there leaks until someone remembers to strip it; building
 *        from scratch means a new field simply is not here.
 *   D-2  Every route lives under /kerja/permintaan/*, so the prefix itself marks the trust
 *        boundary and a reviewer reading this file has seen the whole surface.
 *
 * This file must not import requireRoom or requireVia: a requester has no room access to check.
 */

const uuid = z.string().uuid();
const personId = z.string().regex(/^hcis:employee:[0-9a-f-]{36}$/);

export const pintuSchema = z.object({
  nama: z.string().trim().min(1).max(60),
  uraian_baku: z.string().max(4000).default(""),
  papan_id: uuid,
  kolom_masuk_id: uuid,
}).strict();

export const pintuUpdateSchema = z.object({
  nama: z.string().trim().min(1).max(60).optional(),
  uraian_baku: z.string().max(4000).optional(),
  kolom_masuk_id: uuid.optional(),
  aktif: z.boolean().optional(),
}).strict();

export const isianSchema = z.object({
  nama: z.string().trim().min(1).max(60),
  jenis: z.enum(["teks", "angka", "uang", "tanggal", "pilihan", "pilihan_ganda"]),
  wajib: z.boolean().default(false),
  pilihan: z.array(z.string().trim().min(1).max(80)).min(1).max(40).optional(),
  urutan: z.number().int().min(0).max(100).default(0),
}).strict();

export const isianUpdateSchema = isianSchema.partial().strict();

/**
 * §5.3: the server reads five things. `kolomId`, `papanId`, penanggung jawab, label, `tenggatPada`,
 * `posisi` and anything else are IGNORED when sent, not rejected, so an older client does not
 * break — and they have no effect whatsoever. `.passthrough()` is what makes "ignored" true;
 * §10 nomor 8 proves it with a deliberately hostile body.
 */
export const ajukanSchema = z.object({
  judul: z.string().trim().min(1).max(200),
  uraian: z.string().max(40000).default(""),
  dimintaPada: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
  isian: z.record(uuid, z.union([z.string(), z.number(), z.array(z.string())])).default({}),
}).passthrough();

export const pengajuKomentarSchema = z.object({
  isi: z.string().max(20000),
  induk_id: uuid.nullish(),
}).strict();

export type StatusPengaju = "diajukan" | "diterima" | "dikerjakan" | "ditunda" | "selesai";

/**
 * §6.2, checked in this order; the first match wins. The order is part of the rule.
 *
 * Closing a card does not move it, so the plainest way to reject a request — open it, close it
 * with a reason, leave it where it is — would otherwise read "diajukan" beside a filled `selesai`.
 * And `ditunda` is one of three close kinds: owner decided it is a state of its own (D-13),
 * because "selesai" says a postponed request is finished and "diterima" leaves the requester
 * waiting for news that will not come.
 */
export function statusPengaju(row: {
  selesai_jenis: string | null;
  kolom_id: string;
  masuk_kolom_id: string | null;
  kategori: string;
}): StatusPengaju {
  if (row.selesai_jenis === "tuntas" || row.selesai_jenis === "batal") return "selesai";
  if (row.selesai_jenis === "ditunda") return "ditunda";
  if (row.masuk_kolom_id !== null && row.kolom_id === row.masuk_kolom_id) return "diajukan";
  if (row.kategori === "dikerjakan") return "dikerjakan";
  if (row.kategori === "selesai" || row.kategori === "batal") return "selesai";
  return "diterima";
}

interface PintuDeps {
  pool: Pool;
  directory: KerjaDirectory;
  attachments: KerjaAttachments;
  config: Pick<KerjaConfig, "pintuAktif" | "pintuBatasHarian" | "pintuBatasIsian" | "pintuBatasLampiran" | "pintuBatasBita">;
}

export class KerjaPintu {
  constructor(private readonly deps: PintuDeps) {}

  private get pool() {
    return this.deps.pool;
  }

  /** D-7: off means every route here answers 404, the same answer a stranger already gets. */
  private aktif(): void {
    if (!this.deps.config.pintuAktif) notFound();
  }

  // ---------------------------------------------------------------- doors a requester can use

  /**
   * §5.2. Three filters, not one. A door of an archived room is a dead end that answers 404 on
   * submission, so listing it would publish that room's name on the one screen every requester
   * sees, for nothing.
   */
  async daftarPintu() {
    this.aktif();
    const pintu = await this.pool.query<{ id: string; nama: string; uraian_baku: string; ruang_nama: string }>(
      `SELECT p.id, p.nama, p.uraian_baku, r.nama AS ruang_nama
         FROM kerja_pintu p JOIN kerja_ruang r ON r.id = p.ruang_id
        WHERE p.aktif AND NOT p.dihapus AND r.status = 'aktif'
        ORDER BY r.nama, p.nama`,
    );
    if (pintu.rows.length === 0) return { pintu: [] };
    const isian = await this.pool.query<{ pintu_id: string; id: string; nama: string; jenis: string; wajib: boolean; pilihan: string[] | null }>(
      `SELECT pintu_id, id, nama, jenis, wajib, pilihan FROM kerja_isian
        WHERE pintu_id = ANY($1::uuid[]) AND NOT dihapus ORDER BY urutan, nama`,
      [pintu.rows.map((row) => row.id)],
    );
    return {
      pintu: pintu.rows.map((row) => ({
        id: row.id,
        nama: row.nama,
        ruangNama: row.ruang_nama,
        uraianBaku: row.uraian_baku,
        isian: isian.rows
          .filter((field) => field.pintu_id === row.id)
          .map((field) => ({ id: field.id, nama: field.nama, jenis: field.jenis, wajib: field.wajib, pilihan: field.pilihan })),
      })),
    };
  }

  // ---------------------------------------------------------------- submitting

  async ajukan(viewer: Viewer, pintuId: string, input: z.infer<typeof ajukanSchema>) {
    this.aktif();
    const pintu = (await this.pool.query<{
      id: string; ruang_id: string; papan_id: string; kolom_masuk_id: string; uraian_baku: string;
    }>(
      `SELECT p.id, p.ruang_id, p.papan_id, p.kolom_masuk_id, p.uraian_baku
         FROM kerja_pintu p JOIN kerja_ruang r ON r.id = p.ruang_id
        WHERE p.id = $1 AND p.aktif AND NOT p.dihapus AND r.status = 'aktif'`,
      [pintuId],
    )).rows[0];
    // A shut, deleted, missing or archived-room door: all 404. A requester is not entitled to
    // know which (§5.3).
    if (!pintu) notFound();

    const fields = (await this.pool.query<{ id: string; nama: string; jenis: string; wajib: boolean; pilihan: string[] | null }>(
      "SELECT id, nama, jenis, wajib, pilihan FROM kerja_isian WHERE pintu_id = $1 AND NOT dihapus ORDER BY urutan, nama",
      [pintuId],
    )).rows;
    const values = readFieldValues(fields, input.isian);

    // D-10: `canMention` is false, always. A mention that survives only when its target is a
    // member would be two things at once — a way to guess who belongs to a room the requester
    // cannot see, by reading the description back, and a way to push notifications into it.
    const body = sanitizeHtml(input.uraian ?? "", () => false);
    const kartuId = randomUUID();

    await withTransaction(this.pool, async (client) => {
      // D-8: the count and the insert must not race. Being inside one transaction is not a lock —
      // under READ COMMITTED two submissions both see the last slot free. The repo's own pattern.
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`kerja_pintu:${pintuId}:${viewer.personId}`]);
      const hari = await client.query<{ n: string }>(
        `SELECT count(*) AS n FROM kerja_kartu
          WHERE pengaju = $1 AND pintu_id = $2 AND dibuat_pada > now() - interval '24 hours'`,
        [viewer.personId, pintuId],
      );
      if (Number(hari.rows[0]?.n ?? 0) >= this.deps.config.pintuBatasHarian) {
        throw new KerjaError(429, "batas_pengajuan", "Anda sudah mengirim banyak permintaan ke pintu ini hari ini. Coba lagi besok.");
      }
      const posisi = await client.query<{ posisi: string | null }>(
        "SELECT max(posisi) AS posisi FROM kerja_kartu WHERE kolom_id = $1",
        [pintu.kolom_masuk_id],
      );
      await client.query(
        `INSERT INTO kerja_kartu (id, ruang_id, kolom_id, judul, uraian, uraian_teks, posisi, dibuat_oleh,
                                  pengaju, pintu_id, masuk_kolom_id, diminta_pada)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          kartuId, pintu.ruang_id, pintu.kolom_masuk_id, input.judul, body.html, body.text.slice(0, 20000),
          Number(posisi.rows[0]?.posisi ?? 0) + 1000, viewer.actor,
          viewer.personId, pintuId, pintu.kolom_masuk_id, input.dimintaPada ?? null,
        ],
      );
      for (const value of values) {
        await client.query(
          `INSERT INTO kerja_kartu_isian (kartu_id, isian_id, nilai_teks, nilai_angka, nilai_tanggal, nilai_pilihan)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [kartuId, value.isianId, value.teks, value.angka, value.tanggal, value.pilihan],
        );
      }
      // Every other card-creating path writes this row, and `pengingat.ts` drives off it: without
      // it the people assigned to a request would be the only assignees in Kerja SQ who never get
      // a deadline reminder, and `updateCard`'s marker reset would silently touch nothing.
      await client.query("INSERT INTO kerja_pengingat (kartu_id) VALUES ($1)", [kartuId]);
      await client.query(
        "INSERT INTO kerja_riwayat (kartu_id, aktor, aksi, baru) VALUES ($1, $2, 'diajukan', $3)",
        [kartuId, viewer.actor, JSON.stringify({ pintu: pintuId })],
      );
    });
    return { id: kartuId };
  }

  // ---------------------------------------------------------------- what the requester reads

  /**
   * §6.3. The one query in Kerja SQ without a room filter, and the filter it has instead is
   * `pengaju = viewer.personId`, in SQL. R2.1 ships no requester search: this is a list, with no
   * `q` and no filters, so there is no word anyone can use to probe a room they cannot see.
   */
  async daftarPermintaan(viewer: Viewer) {
    this.aktif();
    const rows = await this.pool.query<RingkasanRow>(
      `${PERMINTAAN_SELECT}
        WHERE k.pengaju = $1
        ORDER BY k.dibuat_pada DESC
        LIMIT 200`,
      [viewer.personId],
    );
    return { permintaan: rows.rows.map((row) => ringkasan(row)) };
  }

  /** §6.1: this exact tree of keys, every level of it, and nothing else. */
  async permintaan(viewer: Viewer, kartuId: string) {
    this.aktif();
    const row = (await this.pool.query<RingkasanRow>(
      `${PERMINTAAN_SELECT} WHERE k.id = $1 AND k.pengaju = $2`,
      [kartuId, viewer.personId],
    )).rows[0];
    // Someone else's card, a card with no requester, a card that does not exist: one 404.
    if (!row) notFound();

    // Names only. `personRef` from ruang.ts returns {id, nama, aktif} and is the obvious thing
    // to reach for — which is exactly why this builds its own literal (D-1).
    const orangIds = await this.pool.query<{ person_id: string }>(
      "SELECT person_id FROM kerja_kartu_orang WHERE kartu_id = $1",
      [kartuId],
    );
    const view = await this.deps.directory.view();
    const orang = orangIds.rows
      .map((row) => ({ nama: view?.people.get(row.person_id)?.nama ?? "Tidak dikenal" }))
      .sort((a, b) => a.nama.localeCompare(b.nama, "id"));

    const komentar = await this.pool.query<{ id: string; penulis: string; isi: string; dibuat_pada: Date; induk_id: string | null }>(
      `SELECT id, penulis, isi, dibuat_pada, induk_id FROM kerja_komentar
        WHERE kartu_id = $1 AND untuk_pengaju AND NOT dihapus
        ORDER BY dibuat_pada`,
      [kartuId],
    );
    const isian = await this.pool.query<{ nama: string; jenis: string; nilai_teks: string | null; nilai_angka: string | null; nilai_tanggal: Date | null; nilai_pilihan: string[] | null }>(
      `SELECT i.nama, i.jenis, v.nilai_teks, v.nilai_angka, v.nilai_tanggal, v.nilai_pilihan
         FROM kerja_kartu_isian v JOIN kerja_isian i ON i.id = v.isian_id
        WHERE v.kartu_id = $1 ORDER BY i.urutan, i.nama`,
      [kartuId],
    );

    const lampiran = await this.pool.query<{ id: string; nama: string; mime: string; ukuran: string; diunggah_pada: Date; diunggah_oleh: string }>(
      `SELECT id, nama, mime, ukuran, diunggah_pada, diunggah_oleh FROM kerja_lampiran
        WHERE pemilik_jenis = 'kartu' AND pemilik_id = $1 AND untuk_pengaju AND NOT dihapus
        ORDER BY diunggah_pada`,
      [kartuId],
    );

    return {
      ...ringkasan(row),
      // Names only, never a person_id: this response must not become a way to map Directory
      // identities, and the names of a room's members are already implied by the reply itself.
      penanggungJawab: orang,
      isian: isian.rows.map((value) => ({ nama: value.nama, jenis: value.jenis, nilai: nilaiIsian(value) })),
      // D-10: flattened, not sanitizeForDisplay, which keeps every well-formed mention.
      komentar: komentar.rows.map((row) => ({
        id: row.id,
        // `kerja_komentar.penulis` holds a Directory person id, not a name. Passing the column
        // through would have put the id straight into the requester's response — a name here is
        // a resolution, never a copy (§6.1).
        penulisNama: view?.people.get(row.penulis)?.nama ?? "Tidak dikenal",
        isi: sanitizeForPengaju(row.isi),
        dibuatPada: row.dibuat_pada.toISOString(),
        indukId: row.induk_id,
      })),
      // §7.3: the requester's own files, and the ones a member marked for them. A file nobody
      // marked is not here, and `untuk_pengaju` is the only thing that puts it here.
      lampiran: lampiran.rows.map((row) => ({
        id: row.id,
        nama: row.nama,
        mime: row.mime,
        ukuran: Number(row.ukuran),
        diunggahPada: row.diunggah_pada.toISOString(),
        milikSaya: row.diunggah_oleh === viewer.actor,
      })),
    };
  }

  // ---------------------------------------------------------------- writing

  async komentar(viewer: Viewer, kartuId: string, input: z.infer<typeof pengajuKomentarSchema>) {
    this.aktif();
    const kartu = await this.milikPengaju(kartuId, viewer);
    if (kartu.arsip || kartu.selesai_jenis !== null) {
      throw new KerjaError(409, "permintaan_ditutup", "Permintaan ini sudah ditutup; isinya hanya bisa dibaca.");
    }
    if (input.induk_id) {
      const parent = (await this.pool.query<{ kartu_id: string; induk_id: string | null; untuk_pengaju: boolean }>(
        "SELECT kartu_id, induk_id, untuk_pengaju FROM kerja_komentar WHERE id = $1 AND NOT dihapus",
        [input.induk_id],
      )).rows[0];
      // Replying to an internal comment must not even be visible as a different error.
      if (!parent || parent.kartu_id !== kartuId || !parent.untuk_pengaju) notFound();
      if (parent.induk_id !== null) invalid("Balasan tidak bisa dibalas lagi.", "balasan_bersarang");
    }
    // The lane is forced by the server, never read from the body; the database then makes a
    // reply inherit it and refuses any later change (D-6).
    const body = sanitizeHtml(input.isi, () => false);
    if (body.text.length === 0) invalid("Komentar tidak boleh kosong.", "komentar_kosong");
    const id = randomUUID();
    await withTransaction(this.pool, async (client) => {
      await client.query(
        `INSERT INTO kerja_komentar (id, kartu_id, induk_id, penulis, isi, isi_teks, untuk_pengaju)
         VALUES ($1, $2, $3, $4, $5, $6, true)`,
        [id, kartuId, input.induk_id ?? null, viewer.actor, body.html, body.text.slice(0, 10000)],
      );
      await notifyAnggota(client, kartuId, viewer.personId);
    });
    return { id };
  }

  /**
   * §8 / D-11. `bolehBatal` means "never left the intake column", not "is in it". Moving a card
   * back to intake is routine — "bahannya kurang" — and under the older reading that would hand
   * the requester a cancel button over work already commented on and attached to.
   */
  async batal(viewer: Viewer, kartuId: string) {
    this.aktif();
    const kartu = await this.milikPengaju(kartuId, viewer);
    if (kartu.selesai_jenis !== null) {
      throw new KerjaError(409, "permintaan_ditutup", "Permintaan ini sudah ditutup.");
    }
    if (kartu.arsip) {
      throw new KerjaError(409, "permintaan_ditutup", "Permintaan ini sudah diarsipkan; isinya hanya bisa dibaca.");
    }
    if (kartu.diterima_pada !== null) {
      throw new KerjaError(409, "permintaan_sudah_diterima", "Permintaan ini sudah mulai ditangani; mintalah pembatalan lewat komentar.");
    }
    const dibatalkan = await withTransaction(this.pool, async (client) => {
      // The conditions are repeated in the WHERE, not only read above: the check and the write are
      // two statements, and in between a member can move the card out of intake. Without them a
      // cancel racing that move would close work already accepted.
      //
      // Closed, not archived and not deleted: the room keeps the trace of what was asked.
      const hasil = await client.query(
        `UPDATE kerja_kartu SET selesai_jenis = 'batal', selesai_pada = now(), selesai_oleh = $2,
                                selesai_alasan = 'Dibatalkan pengaju.', diperbarui_pada = now()
          WHERE id = $1 AND selesai_jenis IS NULL AND diterima_pada IS NULL AND NOT arsip`,
        [kartuId, viewer.actor],
      );
      if (hasil.rowCount === 0) return false;
      await client.query(
        "INSERT INTO kerja_riwayat (kartu_id, aktor, aksi, baru) VALUES ($1, $2, 'dibatalkan_pengaju', $3)",
        [kartuId, viewer.actor, JSON.stringify({ oleh: "pengaju" })],
      );
      await notifyAnggota(client, kartuId, viewer.personId);
      return true;
    });
    if (!dibatalkan) {
      throw new KerjaError(409, "permintaan_sudah_diterima", "Permintaan ini sudah mulai ditangani; mintalah pembatalan lewat komentar.");
    }
    return { id: kartuId };
  }

  // ---------------------------------------------------------------- notifications (§6.4, D-12)

  /**
   * Not a widened `GET /kerja/notifikasi`. That route filters `k.ruang_id IN (member rooms)`, so
   * a requester's rows are written and never delivered; widening it would move the requester path
   * out of this file and deliver every row on the card, `sebutan` from an INTERNAL comment
   * included. The trigger in 0041 shuts the same door from the writing side — both, because one
   * alone is lost at the next change.
   */
  async notifikasi(viewer: Viewer) {
    this.aktif();
    const rows = await this.pool.query<{
      id: string; jenis: string; kartu_id: string; judul: string; pintu_nama: string; dibuat_pada: Date; dibaca_pada: Date | null;
      selesai_jenis: string | null; kolom_id: string; masuk_kolom_id: string | null; kategori: string;
    }>(
      `SELECT n.id, n.jenis, n.kartu_id, k.judul, p.nama AS pintu_nama, n.dibuat_pada, n.dibaca_pada,
              k.selesai_jenis, k.kolom_id, k.masuk_kolom_id, kol.kategori
         FROM kerja_notifikasi n
         JOIN kerja_kartu k ON k.id = n.kartu_id
         JOIN kerja_pintu p ON p.id = k.pintu_id
         JOIN kerja_kolom kol ON kol.id = k.kolom_id
        WHERE n.person_id = $1 AND k.pengaju = $1
          AND n.jenis IN ('pengaju_status', 'pengaju_komentar', 'pengaju_tenggat')
        ORDER BY n.dibuat_pada DESC LIMIT 50`,
      [viewer.personId],
    );
    return {
      belumDibaca: rows.rows.filter((row) => !row.dibaca_pada).length,
      // No raw room name, no comment body, no internal deadline, no column name.
      items: rows.rows.map((row) => ({
        id: row.id,
        jenis: row.jenis,
        permintaanId: row.kartu_id,
        judul: row.judul,
        pintuNama: row.pintu_nama,
        status: statusPengaju(row),
        dibuatPada: row.dibuat_pada.toISOString(),
        dibacaPada: row.dibaca_pada?.toISOString() ?? null,
      })),
    };
  }

  async tandaiNotifikasiTerbaca(viewer: Viewer) {
    this.aktif();
    await this.pool.query(
      `UPDATE kerja_notifikasi n SET dibaca_pada = now()
         FROM kerja_kartu k
        WHERE n.kartu_id = k.id AND n.person_id = $1 AND k.pengaju = $1
          AND n.jenis IN ('pengaju_status', 'pengaju_komentar', 'pengaju_tenggat') AND n.dibaca_pada IS NULL`,
      [viewer.personId],
    );
    return { ok: true };
  }

  // ---------------------------------------------------------------- attachments (§7.3)

  /**
   * Returns the room id the file will be stored under, which the requester never learns: it goes
   * to `attachments.store`, not into a response. The two limits are per CARD, not per room — a
   * requester has no business consuming the room's quota, and the room's own quota still applies
   * inside `store`.
   */
  async izinkanUnggah(viewer: Viewer, kartuId: string): Promise<string> {
    this.aktif();
    const kartu = (await this.pool.query<{ ruang_id: string; arsip: boolean; selesai_jenis: string | null }>(
      "SELECT ruang_id, arsip, selesai_jenis FROM kerja_kartu WHERE id = $1 AND pengaju = $2",
      [kartuId, viewer.personId],
    )).rows[0];
    if (!kartu) notFound();
    if (kartu.arsip || kartu.selesai_jenis !== null) {
      throw new KerjaError(409, "permintaan_ditutup", "Permintaan ini sudah ditutup; isinya hanya bisa dibaca.");
    }
    const sudah = (await this.pool.query<{ n: string; bita: string }>(
      `SELECT count(*) AS n, coalesce(sum(ukuran), 0) AS bita FROM kerja_lampiran
        WHERE pemilik_jenis = 'kartu' AND pemilik_id = $1 AND NOT dihapus`,
      [kartuId],
    )).rows[0]!;
    if (Number(sudah.n) >= this.deps.config.pintuBatasLampiran) {
      throw new KerjaError(409, "batas_lampiran", "Permintaan ini sudah memuat lampiran sebanyak batasnya.");
    }
    if (Number(sudah.bita) >= this.deps.config.pintuBatasBita) {
      throw new KerjaError(409, "batas_bita", "Lampiran permintaan ini sudah mencapai batas ukurannya.");
    }
    return kartu.ruang_id;
  }

  /**
   * A requester's own file is marked for them by definition: they uploaded it, and hiding it from
   * the person who sent it would be a bug, not a protection. The member-side mark (§7.4) is for
   * files the ROOM produced.
   */
  async tandaiUnggahanSendiri(lampiranId: string) {
    await this.pool.query("UPDATE kerja_lampiran SET untuk_pengaju = true WHERE id = $1", [lampiranId]);
  }

  async unduh(viewer: Viewer, lampiranId: string) {
    this.aktif();
    return this.deps.attachments.openForPengaju(lampiranId, viewer.personId);
  }

  // ---------------------------------------------------------------- shared

  private async milikPengaju(kartuId: string, viewer: Viewer) {
    const row = (await this.pool.query<{ id: string; arsip: boolean; selesai_jenis: string | null; diterima_pada: Date | null }>(
      "SELECT id, arsip, selesai_jenis, diterima_pada FROM kerja_kartu WHERE id = $1 AND pengaju = $2",
      [kartuId, viewer.personId],
    )).rows[0];
    if (!row) notFound();
    return row;
  }
}

// ---------------------------------------------------------------- helpers

const PERMINTAAN_SELECT = `
  SELECT k.id, k.judul, k.uraian, k.diminta_pada, k.tenggat_pada, k.arsip, k.diterima_pada,
         k.selesai_jenis, k.selesai_pada, k.selesai_alasan, k.kolom_id, k.masuk_kolom_id,
         kol.kategori, p.id AS pintu_id, p.nama AS pintu_nama, r.nama AS ruang_nama
    FROM kerja_kartu k
    JOIN kerja_kolom kol ON kol.id = k.kolom_id
    JOIN kerja_pintu p ON p.id = k.pintu_id
    JOIN kerja_ruang r ON r.id = k.ruang_id`;

interface RingkasanRow {
  id: string; judul: string; uraian: string; diminta_pada: Date | null; tenggat_pada: Date | null;
  arsip: boolean; diterima_pada: Date | null; selesai_jenis: string | null; selesai_pada: Date | null;
  selesai_alasan: string | null; kolom_id: string; masuk_kolom_id: string | null; kategori: string;
  pintu_id: string; pintu_nama: string; ruang_nama: string;
}

function ringkasan(row: RingkasanRow) {
  return {
    id: row.id,
    judul: row.judul,
    uraian: sanitizeForPengaju(row.uraian),
    dimintaPada: row.diminta_pada ? isoDate(row.diminta_pada) : null,
    tenggatPada: row.tenggat_pada?.toISOString() ?? null,
    diarsipkan: row.arsip,
    bolehBatal: row.selesai_jenis === null && row.diterima_pada === null,
    status: statusPengaju(row),
    pintu: { id: row.pintu_id, nama: row.pintu_nama, ruangNama: row.ruang_nama },
    selesai: row.selesai_jenis
      ? { jenis: row.selesai_jenis, alasan: row.selesai_alasan, pada: row.selesai_pada?.toISOString() ?? null }
      : null,
  };
}

function isoDate(value: Date | string): string {
  return typeof value === "string" ? value.slice(0, 10) : value.toISOString().slice(0, 10);
}

function nilaiIsian(value: { jenis: string; nilai_teks: string | null; nilai_angka: string | null; nilai_tanggal: Date | null; nilai_pilihan: string[] | null }) {
  if (value.nilai_teks !== null) return value.nilai_teks;
  if (value.nilai_angka !== null) return value.nilai_angka;
  if (value.nilai_tanggal !== null) return isoDate(value.nilai_tanggal);
  return value.nilai_pilihan ?? null;
}

interface NilaiIsian {
  isianId: string;
  teks: string | null;
  angka: string | null;
  tanggal: string | null;
  pilihan: string[] | null;
}

/** §4.3: a blank optional field writes no row at all; that is the only meaning of "empty". */
function readFieldValues(
  fields: { id: string; nama: string; jenis: string; wajib: boolean; pilihan: string[] | null }[],
  sent: Record<string, string | number | string[]>,
): NilaiIsian[] {
  const out: NilaiIsian[] = [];
  for (const field of fields) {
    const raw = sent[field.id];
    const kosong = raw === undefined || raw === null || raw === "" || (Array.isArray(raw) && raw.length === 0);
    if (kosong) {
      if (field.wajib) invalid(`Isian "${field.nama}" wajib diisi.`, "isian_wajib");
      continue;
    }
    const value: NilaiIsian = { isianId: field.id, teks: null, angka: null, tanggal: null, pilihan: null };
    if (field.jenis === "teks") {
      if (typeof raw !== "string" || raw.length > 2000) invalid(`Isian "${field.nama}" tidak sah.`, "isian_tidak_sah");
      value.teks = raw;
    } else if (field.jenis === "angka" || field.jenis === "uang") {
      const n = typeof raw === "number" ? raw : Number(raw);
      if (!Number.isFinite(n)) invalid(`Isian "${field.nama}" harus angka.`, "isian_tidak_sah");
      value.angka = n.toFixed(2);
    } else if (field.jenis === "tanggal") {
      if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) invalid(`Isian "${field.nama}" harus tanggal.`, "isian_tidak_sah");
      value.tanggal = raw;
    } else {
      const picked = Array.isArray(raw) ? raw : [String(raw)];
      if (field.jenis === "pilihan" && picked.length !== 1) invalid(`Isian "${field.nama}" hanya satu pilihan.`, "isian_tidak_sah");
      // The database checks this too (kerja_kartu_isian_tipe); this is for the better message.
      for (const choice of picked) {
        if (!(field.pilihan ?? []).includes(choice)) invalid(`Isian "${field.nama}" di luar pilihan.`, "isian_tidak_sah");
      }
      value.pilihan = picked;
    }
    out.push(value);
  }
  return out;
}

/**
 * The requester is never a mention target: they are not a member, and every comment on their lane
 * already reaches them. Members assigned to the card are told instead, as `sebutan` — which the
 * 0041 trigger refuses to address to the requester.
 */
async function notifyAnggota(db: Db, kartuId: string, kecuali: string) {
  const people = await db.query<{ person_id: string }>(
    "SELECT person_id FROM kerja_kartu_orang WHERE kartu_id = $1 AND person_id <> $2",
    [kartuId, kecuali],
  );
  for (const person of people.rows) {
    await db.query("INSERT INTO kerja_notifikasi (id, person_id, jenis, kartu_id) VALUES ($1, $2, 'sebutan', $3)", [randomUUID(), person.person_id, kartuId]);
  }
}

export { personId as pengajuPersonId };
