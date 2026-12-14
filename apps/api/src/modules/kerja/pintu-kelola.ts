import { randomUUID } from "node:crypto";

import type { Pool } from "pg";
import type { z } from "zod";

import { requireRoom, type Viewer } from "./access.js";
import type { KerjaConfig } from "./config.js";
import { invalid, KerjaError, notFound } from "./db.js";
import { sanitizeHtml } from "./html.js";
import type { isianSchema, isianUpdateSchema, pintuSchema, pintuUpdateSchema } from "./pintu.js";

/**
 * KERJA-IMPL-003 §5.1: the penanggung jawab's side of a door — open it, word it, give it fields,
 * switch it on, take it away.
 *
 * Deliberately NOT in pintu.ts. These routes sit under /kerja/pintu/* and check room access the
 * ordinary way; pintu.ts holds only /kerja/permintaan/*, which checks none. Two prefixes, two
 * files, so the boundary is visible in the URL and a reviewer reading pintu.ts has seen the whole
 * no-room-check surface (D-2).
 */
export class KerjaPintuKelola {
  constructor(
    private readonly pool: Pool,
    private readonly config: Pick<KerjaConfig, "pintuAktif" | "pintuBatasIsian">,
  ) {}

  private aktif(): void {
    if (!this.config.pintuAktif) notFound();
  }

  async daftar(viewer: Viewer, ruangId: string) {
    this.aktif();
    await requireRoom(this.pool, ruangId, viewer, "baca");
    const pintu = await this.pool.query<{ id: string; nama: string; uraian_baku: string; papan_id: string; kolom_masuk_id: string; aktif: boolean }>(
      "SELECT id, nama, uraian_baku, papan_id, kolom_masuk_id, aktif FROM kerja_pintu WHERE ruang_id = $1 AND NOT dihapus ORDER BY nama",
      [ruangId],
    );
    if (pintu.rows.length === 0) return { pintu: [] };
    const isian = await this.pool.query<{ pintu_id: string; id: string; nama: string; jenis: string; wajib: boolean; pilihan: string[] | null; urutan: number }>(
      "SELECT pintu_id, id, nama, jenis, wajib, pilihan, urutan FROM kerja_isian WHERE pintu_id = ANY($1::uuid[]) AND NOT dihapus ORDER BY urutan, nama",
      [pintu.rows.map((row) => row.id)],
    );
    const dipakai = await this.pool.query<{ pintu_id: string; n: string }>(
      "SELECT pintu_id, count(*) AS n FROM kerja_kartu WHERE pintu_id = ANY($1::uuid[]) GROUP BY pintu_id",
      [pintu.rows.map((row) => row.id)],
    );
    return {
      pintu: pintu.rows.map((row) => ({
        id: row.id,
        nama: row.nama,
        uraianBaku: row.uraian_baku,
        papanId: row.papan_id,
        kolomMasukId: row.kolom_masuk_id,
        aktif: row.aktif,
        permintaan: Number(dipakai.rows.find((used) => used.pintu_id === row.id)?.n ?? 0),
        isian: isian.rows.filter((field) => field.pintu_id === row.id).map((field) => ({
          id: field.id, nama: field.nama, jenis: field.jenis, wajib: field.wajib, pilihan: field.pilihan, urutan: field.urutan,
        })),
      })),
    };
  }

  async buat(viewer: Viewer, ruangId: string, input: z.infer<typeof pintuSchema>) {
    this.aktif();
    await requireRoom(this.pool, ruangId, viewer, "kelola");
    // A board or column of another room answers 404, not 403: a penanggung jawab here is not
    // entitled to learn that someone else's board exists (§5.1). The 0041 trigger refuses the
    // same thing at the table, so neither layer carries the rule alone.
    await this.assertPapanKolom(ruangId, input.papan_id, input.kolom_masuk_id);
    const id = randomUUID();
    // Widest-audience rich text in the system: one penanggung jawab writes it, every holder of
    // Application Access reads it on "Ajukan permintaan" (§5.1).
    const uraian = sanitizeHtml(input.uraian_baku, () => false).html;
    await this.pool.query(
      `INSERT INTO kerja_pintu (id, ruang_id, papan_id, kolom_masuk_id, nama, uraian_baku, dibuat_oleh)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [id, ruangId, input.papan_id, input.kolom_masuk_id, input.nama, uraian, viewer.actor],
    ).catch(rethrowDuplicate("Sudah ada pintu dengan nama itu di ruang ini.", "pintu_sudah_ada"));
    return { id };
  }

  async ubah(viewer: Viewer, pintuId: string, input: z.infer<typeof pintuUpdateSchema>) {
    this.aktif();
    const pintu = await this.requirePintu(pintuId, viewer);
    if (input.kolom_masuk_id) await this.assertPapanKolom(pintu.ruang_id, pintu.papan_id, input.kolom_masuk_id);
    const uraian = input.uraian_baku === undefined ? undefined : sanitizeHtml(input.uraian_baku, () => false).html;
    await this.pool.query(
      `UPDATE kerja_pintu SET nama = coalesce($2, nama), uraian_baku = coalesce($3, uraian_baku),
              kolom_masuk_id = coalesce($4, kolom_masuk_id), aktif = coalesce($5, aktif), diperbarui_pada = now()
        WHERE id = $1`,
      [pintuId, input.nama ?? null, uraian ?? null, input.kolom_masuk_id ?? null, input.aktif ?? null],
    ).catch(rethrowDuplicate("Sudah ada pintu dengan nama itu di ruang ini.", "pintu_sudah_ada"));
    return { id: pintuId };
  }

  /** Soft delete, and it switches the door off in the same statement: §5.2 filters on both. */
  async hapus(viewer: Viewer, pintuId: string) {
    this.aktif();
    await this.requirePintu(pintuId, viewer);
    await this.pool.query("UPDATE kerja_pintu SET dihapus = true, aktif = false, diperbarui_pada = now() WHERE id = $1", [pintuId]);
    return { id: pintuId };
  }

  async tambahIsian(viewer: Viewer, pintuId: string, input: z.infer<typeof isianSchema>) {
    this.aktif();
    const pintu = await this.requirePintu(pintuId, viewer);
    assertPilihan(input.jenis, input.pilihan);
    const count = await this.pool.query<{ n: string }>("SELECT count(*) AS n FROM kerja_isian WHERE pintu_id = $1 AND NOT dihapus", [pintuId]);
    if (Number(count.rows[0]?.n ?? 0) >= this.config.pintuBatasIsian) {
      throw new KerjaError(409, "batas_isian", "Pintu ini sudah punya isian sebanyak batasnya.");
    }
    const id = randomUUID();
    await this.pool.query(
      "INSERT INTO kerja_isian (id, ruang_id, pintu_id, nama, jenis, wajib, pilihan, urutan) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
      [id, pintu.ruang_id, pintuId, input.nama, input.jenis, input.wajib, input.pilihan ?? null, input.urutan],
    ).catch(rethrowDuplicate("Sudah ada isian dengan nama itu di pintu ini.", "isian_sudah_ada"));
    return { id };
  }

  /**
   * A field's type is frozen and its choices are append-only once anything references it — the
   * 0041 trigger refuses otherwise. Changing a type would leave stored values unreadable, and
   * dropping a choice would leave values outside their own list.
   */
  async ubahIsian(viewer: Viewer, isianId: string, input: z.infer<typeof isianUpdateSchema>) {
    this.aktif();
    const isian = await this.requireIsian(isianId, viewer);
    const jenis = input.jenis ?? isian.jenis;
    if (input.pilihan !== undefined || input.jenis !== undefined) assertPilihan(jenis, input.pilihan ?? isian.pilihan ?? undefined);
    await this.pool.query(
      `UPDATE kerja_isian SET nama = coalesce($2, nama), jenis = coalesce($3, jenis), wajib = coalesce($4, wajib),
              pilihan = CASE WHEN $5::text[] IS NULL THEN pilihan ELSE $5::text[] END, urutan = coalesce($6, urutan)
        WHERE id = $1`,
      [isianId, input.nama ?? null, input.jenis ?? null, input.wajib ?? null, input.pilihan ?? null, input.urutan ?? null],
    ).catch(rethrowFrozen);
    return { id: isianId };
  }

  async hapusIsian(viewer: Viewer, isianId: string) {
    this.aktif();
    await this.requireIsian(isianId, viewer);
    await this.pool.query("UPDATE kerja_isian SET dihapus = true WHERE id = $1", [isianId]);
    return { id: isianId };
  }

  /** §7.4: marking an attachment for the requester, and taking the mark back. */
  async tandaiLampiran(viewer: Viewer, lampiranId: string, untukPengaju: boolean) {
    this.aktif();
    const row = (await this.pool.query<{ ruang_id: string; pemilik_jenis: string }>(
      "SELECT ruang_id, pemilik_jenis FROM kerja_lampiran WHERE id = $1 AND NOT dihapus",
      [lampiranId],
    )).rows[0];
    if (!row) notFound();
    await requireRoom(this.pool, row.ruang_id, viewer, "kerja");
    if (row.pemilik_jenis !== "kartu") invalid("Hanya lampiran kartu yang bisa ditandai untuk pengaju.", "lampiran_bukan_kartu");
    await this.pool.query("UPDATE kerja_lampiran SET untuk_pengaju = $2 WHERE id = $1", [lampiranId, untukPengaju]);
    return { id: lampiranId, untukPengaju };
  }

  // ---------------------------------------------------------------- shared

  private async requirePintu(pintuId: string, viewer: Viewer) {
    const row = (await this.pool.query<{ ruang_id: string; papan_id: string }>(
      "SELECT ruang_id, papan_id FROM kerja_pintu WHERE id = $1 AND NOT dihapus",
      [pintuId],
    )).rows[0];
    if (!row) notFound();
    await requireRoom(this.pool, row.ruang_id, viewer, "kelola");
    return row;
  }

  private async requireIsian(isianId: string, viewer: Viewer) {
    const row = (await this.pool.query<{ ruang_id: string; jenis: string; pilihan: string[] | null }>(
      "SELECT ruang_id, jenis, pilihan FROM kerja_isian WHERE id = $1 AND NOT dihapus",
      [isianId],
    )).rows[0];
    if (!row) notFound();
    await requireRoom(this.pool, row.ruang_id, viewer, "kelola");
    return row;
  }

  private async assertPapanKolom(ruangId: string, papanId: string, kolomId: string) {
    const kolom = (await this.pool.query<{ kategori: string }>(
      `SELECT k.kategori FROM kerja_kolom k JOIN kerja_papan p ON p.id = k.papan_id
        WHERE k.id = $1 AND p.id = $2 AND p.ruang_id = $3 AND NOT k.dihapus`,
      [kolomId, papanId, ruangId],
    )).rows[0];
    if (!kolom) notFound();
    // A closing column closes every card that enters it, so a door pointed at one would reject
    // every request the moment it arrived. `createCard` refuses the same thing for the same
    // reason; this is 400, not 404, because the column is this room's own and nothing is hidden.
    if (kolom.kategori === "selesai" || kolom.kategori === "batal") {
      invalid("Kolom masuk tidak boleh kolom Selesai atau Batal; permintaan yang masuk akan langsung tertutup.", "kolom_masuk_menutup");
    }
  }
}

function assertPilihan(jenis: string, pilihan: string[] | undefined) {
  const perlu = jenis === "pilihan" || jenis === "pilihan_ganda";
  if (perlu && (!pilihan || pilihan.length === 0)) invalid("Isian pilihan harus punya daftar pilihan.", "pilihan_kosong");
  if (!perlu && pilihan && pilihan.length > 0) invalid("Hanya isian pilihan yang punya daftar pilihan.", "pilihan_tidak_dipakai");
}

function rethrowDuplicate(message: string, code: string) {
  return (error: unknown): never => {
    if ((error as { code?: string }).code === "23505") throw new KerjaError(409, code, message);
    throw error;
  };
}

function rethrowFrozen(error: unknown): never {
  if ((error as { code?: string }).code === "23514") {
    throw new KerjaError(409, "isian_sudah_dipakai", "Isian ini sudah dipakai permintaan; tipenya tidak bisa diubah dan pilihannya hanya bisa ditambah.");
  }
  throw error;
}
