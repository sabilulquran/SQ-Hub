import { randomUUID } from "node:crypto";

import type { Pool } from "pg";
import { z } from "zod";

import { isUuid, requireRoom, requireVia, roomMembers, type Peran, type Viewer } from "./access.js";
import { apresiasiOf, mayGive } from "./apresiasi.js";
import { invalid, notFound, withTransaction, type Db } from "./db.js";
import type { KerjaDirectory } from "./directory.js";
import { sanitizeForDisplay, sanitizeHtml } from "./html.js";
import { PENGUMUMAN_HALAMAN, personRef } from "./ruang.js";
import { teksPengumuman, type KerjaWaKeluar } from "./wa.js";

/**
 * KERJA-IMPL-002 §19: pengumuman ruang (a room's broadcast to its members) and penanda terbaca
 * (who opened a card or a pengumuman).
 *
 * A pengumuman is written by the penanggung jawab and read by every role of the room (§9). It
 * goes through the same composer and the same HTML sanitizer as a card description and a comment
 * (D-19). There is no edit and no delete: a correction is a new pengumuman (§19.1).
 *
 * A read marker is written once per reader and object and never updated (§19.2). It is written by
 * an explicit POST, never by a GET, so that reading a list or a card detail changes nothing; the
 * web sends it when the card panel opens and for the pengumuman it actually shows. A room that is
 * archived is frozen: its markers are still shown, none is added.
 */

export const announcementSchema = z
  .object({
    isi: z.string().min(1).max(20000),
    /** KERJA-IMPL-002 §7.2: one switch per pengumuman, chosen by whoever writes it. */
    kirim_wa: z.boolean().default(false),
  })
  .strict();
export const announcementQuerySchema = z.object({ sebelum: z.string().uuid().optional() }).strict();
export const readSchema = z.object({ ids: z.array(z.string().uuid()).min(1).max(50) }).strict();

/** Whitespace, control characters and format characters (zero-width, soft hyphen, direction marks). */
const INVISIBLE = /[\s\p{Cc}\p{Cf}]/gu;

export class KerjaAnnouncements {
  constructor(
    private readonly pool: Pool,
    private readonly directory: KerjaDirectory,
    /** KERJA-IMPL-002 §7: WhatsApp beside the in-app pengumuman. Absent means in-app only. */
    private readonly wa?: { keluar: KerjaWaKeluar; origin: string },
  ) {}

  /** §19.1: newest first, one page of PENGUMUMAN_HALAMAN; `sebelum` is the last id of the page before. */
  async list(viewer: Viewer, ruangId: string, query: z.infer<typeof announcementQuerySchema>) {
    const akses = await requireRoom(this.pool, ruangId, viewer, "baca");
    const view = await this.directory.view();
    const values: unknown[] = [ruangId, viewer.personId, PENGUMUMAN_HALAMAN + 1];
    let cursor = "";
    if (query.sebelum) {
      values.push(query.sebelum);
      // A cursor from another room matches nothing and so returns an empty page, not that room's rows.
      cursor = "AND (p.dibuat_pada, p.id) < (SELECT c.dibuat_pada, c.id FROM kerja_pengumuman c WHERE c.id = $4 AND c.ruang_id = $1)";
    }
    const rows = (await this.pool.query<{ id: string; penulis: string; isi: string; dibuat_pada: Date; dibaca: string; dibaca_saya: boolean }>(
      `SELECT p.id, p.penulis, p.isi, p.dibuat_pada,
              (SELECT count(*) FROM kerja_terbaca t JOIN kerja_ruang_anggota a ON a.ruang_id = p.ruang_id AND a.person_id = t.person_id
               WHERE t.jenis_objek = 'pengumuman' AND t.objek_id = p.id) AS dibaca,
              EXISTS (SELECT 1 FROM kerja_terbaca t WHERE t.jenis_objek = 'pengumuman' AND t.objek_id = p.id AND t.person_id = $2) AS dibaca_saya
       FROM kerja_pengumuman p
       WHERE p.ruang_id = $1 ${cursor}
       ORDER BY p.dibuat_pada DESC, p.id DESC
       LIMIT $3`,
      values,
    )).rows;
    const page = rows.slice(0, PENGUMUMAN_HALAMAN);
    const members = await roomMembers(this.pool, ruangId);
    const apresiasi = await apresiasiOf(this.pool, view, viewer, page.map((row) => ({ jenis: "pengumuman" as const, id: row.id, pemilik: [row.penulis] })), mayGive(akses.peran, akses.status));
    return {
      peranSaya: akses.peran,
      /** Everyone a pengumuman of this room is for: every role, as of now. */
      anggota: members.size,
      items: page.map((row) => ({
        id: row.id,
        penulis: authorRef(view, row.penulis),
        isi: sanitizeForDisplay(row.isi),
        dibuatPada: row.dibuat_pada.toISOString(),
        dibaca: Number(row.dibaca),
        dibacaSaya: row.dibaca_saya,
        apresiasi: apresiasi("pengumuman", row.id),
      })),
      berikutnya: rows.length > PENGUMUMAN_HALAMAN ? page[page.length - 1]!.id : null,
    };
  }

  /** §9: only the penanggung jawab writes, and only in a room that is not archived. */
  async create(viewer: Viewer, ruangId: string, input: z.infer<typeof announcementSchema>) {
    const akses = await requireRoom(this.pool, ruangId, viewer, "kelola");
    const members = await roomMembers(this.pool, akses.ruangId);
    // §19.1: a mention is shown, but raises no notification of its own; a pengumuman is for everyone.
    const body = sanitizeHtml(input.isi, (id) => members.has(id));
    // Zero-width and control characters are not text: a pengumuman of only those shows nothing.
    if (body.text.replace(INVISIBLE, "").length === 0) invalid("Pengumuman tidak boleh kosong.", "pengumuman_kosong");
    // Cleaning escapes and adds link attributes, so the stored HTML can outgrow what was sent.
    if (body.html.length > 20000) invalid("Pengumuman terlalu panjang.", "pengumuman_terlalu_panjang");
    const id = randomUUID();
    await withTransaction(this.pool, async (client) => {
      // The room cannot be archived, nor the writer demoted or removed, between the check and the insert.
      await client.query("SELECT 1 FROM kerja_ruang WHERE id = $1 FOR SHARE", [ruangId]);
      await client.query("SELECT 1 FROM kerja_ruang_anggota WHERE ruang_id = $1 AND person_id = $2 FOR SHARE", [ruangId, viewer.personId]);
      await requireRoom(client, ruangId, viewer, "kelola");
      await client.query(
        "INSERT INTO kerja_pengumuman (id, ruang_id, penulis, isi, isi_teks, kirim_wa) VALUES ($1, $2, $3, $4, $5, $6)",
        [id, ruangId, viewer.actor, body.html, body.text.slice(0, 10000), input.kirim_wa],
      );
      // The writer has read their own pengumuman.
      await client.query(
        "INSERT INTO kerja_terbaca (jenis_objek, objek_id, person_id) VALUES ('pengumuman', $1, $2) ON CONFLICT DO NOTHING",
        [id, viewer.personId],
      );
    });
    // §7.3: after the transaction, and it swallows its own failures — a WhatsApp that cannot leave
    // must not undo a pengumuman that the room has already been shown.
    if (input.kirim_wa) await this.waPengumuman(viewer, id, ruangId, body.text);
    return { id };
  }

  /**
   * §7.2: the room's name, the pengumuman's first line (at most 200 characters) and a link —
   * never the rest of it. Everyone in the room is told except the person who wrote it.
   */
  private async waPengumuman(viewer: Viewer, pengumumanId: string, ruangId: string, teks: string) {
    if (!this.wa) return;
    // The pengumuman is already written and the room has already been shown it, so nothing from
    // here on may reach the caller — a failed lookup must not turn a published pengumuman into a 503.
    try {
      const room = (await this.pool.query<{ nama: string }>("SELECT nama FROM kerja_ruang WHERE id = $1", [ruangId])).rows[0];
      if (!room) return;
      const anggota = (await this.pool.query<{ person_id: string }>(
        "SELECT person_id FROM kerja_ruang_anggota WHERE ruang_id = $1 AND person_id <> $2",
        [ruangId, viewer.personId],
      )).rows.map((row) => row.person_id);
      const text = teksPengumuman(this.wa.origin, { ruangId, ruangNama: room.nama, isi: teks });
      // A pengumuman obeys the reminder switch: it is the room telling you something, not a task.
      await this.wa.keluar.kirim(anggota.map((personId) => ({
        personId,
        sakelar: "waPengingat" as const,
        // The id, not the room: two pengumuman in one room are two messages, not one sent twice.
        ref: `pengumuman:${pengumumanId}:${personId}`,
        text,
      })));
    } catch (failure) {
      this.wa.keluar.catat({ terkirim: 0, sebab: failure instanceof Error ? failure.name : "unknown" });
    }
  }

  /** §19.2: who of the room's current members has read one pengumuman, and who has not. */
  async readers(viewer: Viewer, pengumumanId: string) {
    if (!isUuid(pengumumanId)) notFound();
    const ruangId = (await this.pool.query<{ ruang_id: string }>("SELECT ruang_id FROM kerja_pengumuman WHERE id = $1", [pengumumanId])).rows[0]?.ruang_id;
    if (!ruangId) notFound();
    await requireRoom(this.pool, ruangId, viewer, "baca");
    const view = await this.directory.view();
    const members = await this.pool.query<{ person_id: string; peran: Peran; pada: Date | null }>(
      `SELECT a.person_id, a.peran, t.pada
       FROM kerja_ruang_anggota a
       LEFT JOIN kerja_terbaca t ON t.jenis_objek = 'pengumuman' AND t.objek_id = $2 AND t.person_id = a.person_id
       WHERE a.ruang_id = $1
       ORDER BY t.pada NULLS LAST, CASE a.peran WHEN 'pj' THEN 0 WHEN 'anggota' THEN 1 ELSE 2 END, a.person_id`,
      [ruangId, pengumumanId],
    );
    return {
      sudah: members.rows.filter((row) => row.pada !== null).map((row) => ({ ...personRef(view, row.person_id), peran: row.peran, pada: row.pada!.toISOString() })),
      belum: members.rows.filter((row) => row.pada === null).map((row) => ({ ...personRef(view, row.person_id), peran: row.peran })),
    };
  }

  /**
   * §19.2: marks the pengumuman the reader has on screen. An id of a room the reader is not in, of
   * an archived room, or of nothing at all is skipped without a word (§10): the count says only how
   * many markers were new.
   */
  async markRead(viewer: Viewer, input: z.infer<typeof readSchema>) {
    const result = await this.pool.query(
      `INSERT INTO kerja_terbaca (jenis_objek, objek_id, person_id)
       SELECT 'pengumuman', p.id, $1
       FROM kerja_pengumuman p
       JOIN kerja_ruang r ON r.id = p.ruang_id AND r.status = 'aktif'
       JOIN kerja_ruang_anggota a ON a.ruang_id = p.ruang_id AND a.person_id = $1
       WHERE p.id = ANY($2::uuid[])
       ON CONFLICT DO NOTHING`,
      [viewer.personId, [...new Set(input.ids)]],
    );
    return { ditandai: result.rowCount ?? 0 };
  }

  /**
   * §19.2, §8 Kartu "Dibaca oleh": the card panel calls this when it opens. It records the opening
   * (every role of the room; not in an archived room) and answers with the readers so far.
   */
  async openCard(viewer: Viewer, kartuId: string) {
    const akses = await requireVia(this.pool, "kartu", kartuId, viewer, "baca");
    // One statement, so a room archived or a member removed a moment ago gets no new marker.
    await this.pool.query(
      `INSERT INTO kerja_terbaca (jenis_objek, objek_id, person_id)
       SELECT 'kartu', k.id, $2
       FROM kerja_kartu k
       JOIN kerja_ruang r ON r.id = k.ruang_id AND r.status = 'aktif'
       JOIN kerja_ruang_anggota a ON a.ruang_id = k.ruang_id AND a.person_id = $2
       WHERE k.id = $1
       ON CONFLICT DO NOTHING`,
      [kartuId, viewer.personId],
    );
    return { dibaca: await cardReaders(this.pool, this.directory, akses.ruangId, kartuId) };
  }
}

/** Readers who are still members of the room, first opening first. */
async function cardReaders(db: Db, directory: KerjaDirectory, ruangId: string, kartuId: string) {
  const view = await directory.view();
  const rows = await db.query<{ person_id: string; pada: Date }>(
    `SELECT t.person_id, t.pada
     FROM kerja_terbaca t JOIN kerja_ruang_anggota a ON a.ruang_id = $1 AND a.person_id = t.person_id
     WHERE t.jenis_objek = 'kartu' AND t.objek_id = $2
     ORDER BY t.pada, t.person_id`,
    [ruangId, kartuId],
  );
  return rows.rows.map((row) => ({ ...personRef(view, row.person_id), pada: row.pada.toISOString() }));
}

function authorRef(view: Parameters<typeof personRef>[0], actor: string) {
  return actor.startsWith("hcis:employee:") ? personRef(view, actor) : { id: "sistem", nama: "Sistem", aktif: true };
}
