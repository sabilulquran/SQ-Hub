import { randomUUID } from "node:crypto";

import type { Pool } from "pg";
import { z } from "zod";

import { isUuid, requireRoom, type Viewer } from "./access.js";
import { invalid, KerjaError, notFound, withTransaction, type Db } from "./db.js";

/**
 * KERJA-IMPL-002 §21 (D-16): tampilan tersimpan, a named filter a person keeps for Tugas Saya or
 * for one room.
 *
 * A tampilan belongs to the person, not to the room: every statement here selects on
 * `person_id = viewer`, so another person's tampilan is the same 404 as one that does not exist.
 * It holds the filter and never its result, so the same tampilan shows today's cards tomorrow and
 * opens no way to read across rooms (§4.2). What it may hold is exactly what the screen offers
 * (§21.2), checked against the person's rooms when it is saved, so a stored filter never names a
 * room, a board, a label or a person the saver could not pick.
 *
 * Every role of a room may keep tampilan there (§9), also in an archived room: they are the
 * person's own and change nothing in the room.
 */

/** §21.3: how many tampilan one person keeps per place (Tugas Saya, or one room). */
export const TAMPILAN_BATAS = 20;

const uuid = z.string().uuid().transform((value) => value.toLowerCase());
const nama = z.string().trim().min(1).max(60);

/** §21.2: the filters of Tugas Saya. */
const tugasFilterSchema = z.object({
  ruang: uuid.optional(),
  status: z.enum(["terbuka", "selesai", "semua"]).default("terbuka"),
}).strict();
/** §21.2: the filters of a board; `papan` is the board the label belongs to. */
const ruangFilterSchema = z.object({
  papan: uuid,
  label: uuid.optional(),
  orang: z.string().regex(/^hcis:employee:[0-9a-f-]{36}$/).optional(),
}).strict();

export const viewCreateSchema = z.object({ nama, penyaring: z.unknown() }).strict();
export const viewUpdateSchema = z.object({ nama: nama.optional(), penyaring: z.unknown().optional() }).strict()
  .refine((value) => value.nama !== undefined || value.penyaring !== undefined);
export const viewOrderSchema = z.object({ ids: z.array(uuid).min(1).max(TAMPILAN_BATAS) }).strict();

type Penyaring = z.infer<typeof tugasFilterSchema> | z.infer<typeof ruangFilterSchema>;
interface Row { id: string; nama: string; penyaring: Penyaring; tersedia: boolean }

/**
 * `tersedia` is false when the filter names something the person can no longer pick: a room they
 * left, a board or a label that is gone, a person who left the room. The tampilan stays theirs to
 * rename, save again or delete.
 *
 * The comparisons are text to text on purpose: `penyaring` is checked by the code, not by the
 * database, so casting a stored value to uuid here would turn a malformed row into a 503. Two of
 * them (`a.ruang_id::text`, `l.papan_id::text`) therefore cannot use an index; with at most
 * TAMPILAN_BATAS rows per place that is a scan of a few rows, and it is not to be turned into
 * `::uuid` unless the column itself gets a CHECK on the shape of its ids.
 */
const SELECT = `SELECT t.id, t.nama, t.penyaring,
  CASE WHEN t.lingkup = 'tugas-saya' THEN
    t.penyaring->>'ruang' IS NULL
    OR EXISTS (SELECT 1 FROM kerja_ruang_anggota a WHERE a.person_id = t.person_id AND a.ruang_id::text = t.penyaring->>'ruang')
  ELSE
    EXISTS (SELECT 1 FROM kerja_papan p WHERE p.id::text = t.penyaring->>'papan' AND p.ruang_id = t.ruang_id)
    AND (t.penyaring->>'label' IS NULL OR EXISTS (
      SELECT 1 FROM kerja_label l WHERE l.id::text = t.penyaring->>'label' AND l.papan_id::text = t.penyaring->>'papan' AND NOT l.dihapus))
    AND (t.penyaring->>'orang' IS NULL OR EXISTS (
      SELECT 1 FROM kerja_ruang_anggota a WHERE a.ruang_id = t.ruang_id AND a.person_id = t.penyaring->>'orang'))
  END AS tersedia
  FROM kerja_tampilan t`;
const PLACE = "t.person_id = $1 AND t.lingkup = $2 AND t.ruang_id IS NOT DISTINCT FROM $3::uuid";

function shape(row: Row) {
  return { id: row.id, nama: row.nama, penyaring: row.penyaring, tersedia: row.tersedia };
}

function unavailable(): never {
  invalid("Penyaring menunjuk ruang, papan, label, atau orang yang tidak tersedia.", "penyaring_tidak_tersedia");
}

function isNameTaken(error: unknown): boolean {
  const pg = error as { code?: unknown; constraint?: unknown };
  return pg.code === "23505" && pg.constraint === "kerja_tampilan_nama_idx";
}

export class KerjaViews {
  constructor(private readonly pool: Pool) {}

  /** §21.1: my tampilan for Tugas Saya (`ruangId` null) or for one room I belong to, in my order. */
  async list(viewer: Viewer, ruangId: string | null) {
    if (ruangId !== null) await requireRoom(this.pool, ruangId, viewer, "baca");
    return this.read(this.pool, viewer, ruangId);
  }

  async create(viewer: Viewer, ruangId: string | null, input: z.infer<typeof viewCreateSchema>) {
    return this.named(() => withTransaction(this.pool, async (client) => {
      await this.lock(client, viewer, ruangId);
      if (ruangId !== null) await requireRoom(client, ruangId, viewer, "baca");
      const penyaring = await this.checked(client, viewer, ruangId, input.penyaring);
      const place = [viewer.personId, ruangId === null ? "tugas-saya" : "ruang", ruangId];
      const count = (await client.query<{ n: number; akhir: number }>(
        `SELECT count(*)::int AS n, COALESCE(max(t.urutan), -1)::int AS akhir FROM kerja_tampilan t WHERE ${PLACE}`, place,
      )).rows[0]!;
      if (count.n >= TAMPILAN_BATAS) {
        throw new KerjaError(409, "tampilan_penuh", `Paling banyak ${TAMPILAN_BATAS} tampilan tersimpan di sini. Hapus yang tidak dipakai dulu.`);
      }
      const id = randomUUID();
      await client.query(
        "INSERT INTO kerja_tampilan (id, person_id, lingkup, ruang_id, nama, penyaring, urutan) VALUES ($1, $2, $3, $4, $5, $6, $7)",
        [id, ...place, input.nama, JSON.stringify(penyaring), count.akhir + 1],
      );
      return this.one(client, viewer, id);
    }));
  }

  /** Renames a tampilan, replaces its filter, or both. */
  async update(viewer: Viewer, id: string, input: z.infer<typeof viewUpdateSchema>) {
    if (!isUuid(id)) notFound();
    return this.named(() => withTransaction(this.pool, async (client) => {
      const row = (await client.query<{ ruang_id: string | null }>(
        "SELECT ruang_id FROM kerja_tampilan WHERE id = $1 AND person_id = $2 FOR UPDATE", [id, viewer.personId],
      )).rows[0];
      if (!row) notFound();
      // A tampilan of a room I have left is out of reach until I am back; I can still delete it.
      if (row.ruang_id !== null) await requireRoom(client, row.ruang_id, viewer, "baca");
      const penyaring = input.penyaring === undefined ? null : await this.checked(client, viewer, row.ruang_id, input.penyaring);
      await client.query(
        "UPDATE kerja_tampilan SET nama = COALESCE($3, nama), penyaring = COALESCE($4::jsonb, penyaring), diperbarui_pada = now() WHERE id = $1 AND person_id = $2",
        [id, viewer.personId, input.nama ?? null, penyaring === null ? null : JSON.stringify(penyaring)],
      );
      return this.one(client, viewer, id);
    }));
  }

  /** Mine to delete wherever it points, also after I left the room it was kept for. */
  async remove(viewer: Viewer, id: string) {
    if (!isUuid(id)) notFound();
    const result = await this.pool.query("DELETE FROM kerja_tampilan WHERE id = $1 AND person_id = $2", [id, viewer.personId]);
    if ((result.rowCount ?? 0) === 0) notFound();
    return { dihapus: true };
  }

  /** §21.3: `ids` is the whole list of the place in its new order; anything else is refused. */
  async reorder(viewer: Viewer, ruangId: string | null, input: z.infer<typeof viewOrderSchema>) {
    if (new Set(input.ids).size !== input.ids.length) invalid("Urutan memuat tampilan yang sama dua kali.");
    return withTransaction(this.pool, async (client) => {
      await this.lock(client, viewer, ruangId);
      if (ruangId !== null) await requireRoom(client, ruangId, viewer, "baca");
      const place = [viewer.personId, ruangId === null ? "tugas-saya" : "ruang", ruangId];
      const current = (await client.query<{ id: string }>(`SELECT t.id FROM kerja_tampilan t WHERE ${PLACE} FOR UPDATE`, place)).rows.map((row) => row.id);
      const asked = new Set(input.ids);
      if (current.length !== asked.size || current.some((id) => !asked.has(id))) {
        throw new KerjaError(409, "tampilan_berubah", "Daftar tampilan berubah di perangkat lain. Muat ulang, lalu urutkan lagi.");
      }
      await client.query(
        `UPDATE kerja_tampilan t SET urutan = o.n - 1 FROM unnest($1::uuid[]) WITH ORDINALITY AS o (id, n) WHERE t.id = o.id AND t.person_id = $2`,
        [input.ids, viewer.personId],
      );
      return this.read(client, viewer, ruangId);
    });
  }

  private async read(db: Db, viewer: Viewer, ruangId: string | null) {
    const rows = (await db.query<Row>(
      `${SELECT} WHERE ${PLACE} ORDER BY t.urutan, t.dibuat_pada, t.id`,
      [viewer.personId, ruangId === null ? "tugas-saya" : "ruang", ruangId],
    )).rows;
    return { items: rows.map(shape), batas: TAMPILAN_BATAS };
  }

  private async one(db: Db, viewer: Viewer, id: string) {
    const row = (await db.query<Row>(`${SELECT} WHERE t.id = $1 AND t.person_id = $2`, [id, viewer.personId])).rows[0];
    if (!row) notFound();
    return shape(row);
  }

  /** Serializes one person's writes to one place, so the cap and the order hold under two tabs. */
  private async lock(db: Db, viewer: Viewer, ruangId: string | null) {
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`kerja_tampilan:${viewer.personId}:${ruangId ?? "tugas-saya"}`]);
  }

  /**
   * §21.2: the filter is one the screen could have produced for this person. A room they are not
   * in, a board of another room and an id that does not exist are the same refusal, so saving a
   * tampilan tells nothing about what exists elsewhere.
   */
  private async checked(db: Db, viewer: Viewer, ruangId: string | null, raw: unknown): Promise<Penyaring> {
    if (ruangId === null) {
      // Parsed through a wrapper so a bad key is reported as `penyaring.<key>`, the name the form uses.
      const { penyaring: filter } = z.object({ penyaring: tugasFilterSchema }).parse({ penyaring: raw });
      if (filter.ruang) {
        const member = await db.query("SELECT 1 FROM kerja_ruang_anggota WHERE ruang_id = $1 AND person_id = $2", [filter.ruang, viewer.personId]);
        if ((member.rowCount ?? 0) === 0) unavailable();
      }
      return filter;
    }
    const { penyaring: filter } = z.object({ penyaring: ruangFilterSchema }).parse({ penyaring: raw });
    const found = await db.query(
      `SELECT 1 FROM kerja_papan p WHERE p.id = $1 AND p.ruang_id = $2
         AND ($3::uuid IS NULL OR EXISTS (SELECT 1 FROM kerja_label l WHERE l.id = $3::uuid AND l.papan_id = p.id AND NOT l.dihapus))
         AND ($4::text IS NULL OR EXISTS (SELECT 1 FROM kerja_ruang_anggota a WHERE a.ruang_id = p.ruang_id AND a.person_id = $4::text))`,
      [filter.papan, ruangId, filter.label ?? null, filter.orang ?? null],
    );
    if ((found.rowCount ?? 0) === 0) unavailable();
    return filter;
  }

  /** A second tampilan with a name already used in the same place is a 409, not a crash. */
  private async named<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (isNameTaken(error)) throw new KerjaError(409, "tampilan_nama_dipakai", "Nama itu sudah dipakai tampilan lain di sini.");
      throw error;
    }
  }
}
