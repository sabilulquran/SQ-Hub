import type { Pool } from "pg";

import { isUuid, requireRoom, type Peran, type Viewer } from "./access.js";
import { KerjaError, notFound, withTransaction, type Db } from "./db.js";
import type { DirectoryView, KerjaDirectory } from "./directory.js";
import { personRef } from "./ruang.js";

/**
 * KERJA-IMPL-002 §20 (D-20, KERJA-001 §12.1): apresiasi, recognition from one person to another on
 * a card, a comment, an attachment or a pengumuman.
 *
 * It is not a like counter: every row names its receiver. The receivers are the people behind the
 * object (§20.2) and are decided by the server at the moment of giving; the client names only the
 * object. One giver gives once per object and may take it back.
 *
 * An apresiasi never opens an object (§10 nomor 6): the object is resolved to its room first, and
 * someone who is not a member of that room gets the same 404 as for an id that does not exist.
 */

export const APRESIASI_JENIS = ["kartu", "komentar", "lampiran", "pengumuman"] as const;
export type JenisApresiasi = (typeof APRESIASI_JENIS)[number];

const PERSON_ID = /^hcis:employee:[0-9a-f-]{36}$/;

export interface Apresiasi {
  /** How many people have given one. */
  jumlah: number;
  olehSaya: boolean;
  /** Whether this viewer may give one, or take back the one they gave. */
  bisaSaya: boolean;
  pemberi: Array<{ id: string; nama: string; aktif: boolean }>;
}

/** An object as a list or a card detail already knows it: its kind, its id and the people behind it. */
export interface ApresiasiTarget {
  jenis: JenisApresiasi;
  id: string;
  pemilik: string[];
}

interface Resolved {
  ruangId: string;
  /** The people behind the object, before the giver is taken out. */
  pemilik: string[];
  fitur: "papan" | "berkas" | "pengumuman";
}

/** The object still stands: used inside the write, so a comment deleted a moment ago gets no row. */
const MASIH_ADA: Record<JenisApresiasi, string> = {
  kartu: "EXISTS (SELECT 1 FROM kerja_kartu o WHERE o.id = $2::uuid)",
  komentar: "EXISTS (SELECT 1 FROM kerja_komentar o WHERE o.id = $2::uuid AND NOT o.dihapus)",
  lampiran: "EXISTS (SELECT 1 FROM kerja_lampiran o WHERE o.id = $2::uuid AND NOT o.dihapus)",
  pengumuman: "EXISTS (SELECT 1 FROM kerja_pengumuman o WHERE o.id = $2::uuid)",
};

/** The giver may still work in the room: used inside the write, so an archive or a demotion a moment ago writes nothing. */
const MASIH_BOLEH = `EXISTS (
  SELECT 1 FROM kerja_ruang r JOIN kerja_ruang_anggota a ON a.ruang_id = r.id
  WHERE r.id = $4 AND r.status = 'aktif' AND a.person_id = $3 AND a.peran IN ('pj', 'anggota'))`;

/** §20.2: who an object's apresiasi goes to. A deleted comment or attachment is gone: null. */
async function resolve(db: Db, jenis: JenisApresiasi, id: string): Promise<Resolved | null> {
  if (jenis === "kartu") {
    const row = (await db.query<{ ruang_id: string; dibuat_oleh: string; orang: string[] }>(
      `SELECT k.ruang_id, k.dibuat_oleh, ARRAY(SELECT o.person_id FROM kerja_kartu_orang o WHERE o.kartu_id = k.id ORDER BY o.person_id) AS orang
       FROM kerja_kartu k WHERE k.id = $1`,
      [id],
    )).rows[0];
    return row ? { ruangId: row.ruang_id, pemilik: cardOwners(row.orang, row.dibuat_oleh), fitur: "papan" } : null;
  }
  if (jenis === "komentar") {
    const row = (await db.query<{ ruang_id: string; penulis: string }>(
      "SELECT k.ruang_id, c.penulis FROM kerja_komentar c JOIN kerja_kartu k ON k.id = c.kartu_id WHERE c.id = $1 AND NOT c.dihapus",
      [id],
    )).rows[0];
    return row ? { ruangId: row.ruang_id, pemilik: [row.penulis], fitur: "papan" } : null;
  }
  if (jenis === "lampiran") {
    const row = (await db.query<{ ruang_id: string; diunggah_oleh: string; pemilik_jenis: string }>(
      "SELECT ruang_id, diunggah_oleh, pemilik_jenis FROM kerja_lampiran WHERE id = $1 AND NOT dihapus",
      [id],
    )).rows[0];
    return row ? { ruangId: row.ruang_id, pemilik: [row.diunggah_oleh], fitur: row.pemilik_jenis === "ruang" ? "berkas" : "papan" } : null;
  }
  const row = (await db.query<{ ruang_id: string; penulis: string }>("SELECT ruang_id, penulis FROM kerja_pengumuman WHERE id = $1", [id])).rows[0];
  return row ? { ruangId: row.ruang_id, pemilik: [row.penulis], fitur: "pengumuman" } : null;
}

/** §20.2: a card's apresiasi goes to its penanggung jawab; a card nobody holds, to whoever made it. */
export function cardOwners(orang: string[], dibuatOleh: string): string[] {
  return orang.length > 0 ? orang : [dibuatOleh];
}

/** The receivers a giver would reach: real people, never the giver. */
function receivers(pemilik: string[], pemberi: string): string[] {
  return [...new Set(pemilik)].filter((id) => PERSON_ID.test(id) && id !== pemberi);
}

/** §9: the penanggung jawab ruang and anggota give; a peninjau reads. An archived room is frozen. */
export function mayGive(peran: Peran, status: "aktif" | "arsip"): boolean {
  return status === "aktif" && peran !== "peninjau";
}

const key = (jenis: JenisApresiasi, id: string) => `${jenis}:${id.toLowerCase()}`;

/**
 * The apresiasi of many objects, of any kind, in one query: for a list or a card detail. Each
 * target carries the people behind it, so `bisaSaya` needs no further query. The answer is a
 * lookup; an object that was not asked about (a deleted comment) has none and offers none.
 */
export async function apresiasiOf(
  db: Db,
  view: DirectoryView | null,
  viewer: Viewer,
  targets: ApresiasiTarget[],
  boleh: boolean,
): Promise<(jenis: JenisApresiasi, id: string) => Apresiasi> {
  const found = new Map<string, Apresiasi>();
  if (targets.length > 0) {
    const rows = (await db.query<{ jenis_objek: JenisApresiasi; objek_id: string; pemberi: string }>(
      `SELECT a.jenis_objek, a.objek_id, a.pemberi
       FROM unnest($1::text[], $2::uuid[]) AS o (jenis, id)
       JOIN kerja_apresiasi a ON a.jenis_objek = o.jenis AND a.objek_id = o.id
       GROUP BY a.jenis_objek, a.objek_id, a.pemberi
       ORDER BY min(a.pada), a.pemberi`,
      [targets.map((target) => target.jenis), targets.map((target) => target.id)],
    )).rows;
    const givers = new Map<string, string[]>();
    for (const row of rows) {
      const list = givers.get(key(row.jenis_objek, row.objek_id)) ?? [];
      list.push(row.pemberi);
      givers.set(key(row.jenis_objek, row.objek_id), list);
    }
    for (const target of targets) {
      const pemberi = givers.get(key(target.jenis, target.id)) ?? [];
      const olehSaya = pemberi.includes(viewer.personId);
      found.set(key(target.jenis, target.id), {
        jumlah: pemberi.length,
        olehSaya,
        bisaSaya: boleh && (olehSaya || receivers(target.pemilik, viewer.personId).length > 0),
        pemberi: pemberi.map((id) => personRef(view, id)),
      });
    }
  }
  return (jenis, id) => found.get(key(jenis, id)) ?? { jumlah: 0, olehSaya: false, bisaSaya: false, pemberi: [] };
}

export class KerjaAppreciations {
  constructor(
    private readonly pool: Pool,
    private readonly directory: KerjaDirectory,
  ) {}

  /** Gives once; giving again changes nothing. Answers with the object's apresiasi as it now stands. */
  async give(viewer: Viewer, jenis: string, rawId: string): Promise<Apresiasi> {
    const { kind, id, object } = await this.find(viewer, jenis, rawId);
    const written = await withTransaction(this.pool, async (client) => {
      // One giving per giver and object at a time. The primary key includes the receiver, so two
      // requests around a change of hands could otherwise leave rows for the old and the new holder.
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`kerja_apresiasi:${kind}:${id}:${viewer.personId}`]);
      // Giving again is a no-op even when the card has changed hands since: the receivers stay (§20.2).
      const sudah = await client.query("SELECT 1 FROM kerja_apresiasi WHERE jenis_objek = $1 AND objek_id = $2::uuid AND pemberi = $3 LIMIT 1", [kind, id, viewer.personId]);
      if ((sudah.rowCount ?? 0) > 0) return true;
      const penerima = receivers(object.pemilik, viewer.personId);
      if (penerima.length === 0) {
        if (object.pemilik.includes(viewer.personId)) {
          throw new KerjaError(409, "apresiasi_diri_sendiri", "Apresiasi diberikan untuk pekerjaan orang lain, bukan pekerjaan sendiri.");
        }
        throw new KerjaError(409, "apresiasi_tanpa_penerima", "Tidak ada orang yang bisa menerima apresiasi untuk ini.");
      }
      const result = await client.query(
        `INSERT INTO kerja_apresiasi (jenis_objek, objek_id, pemberi, penerima, jenis_fitur)
         SELECT $1, $2::uuid, $3, p.penerima, $6
         FROM unnest($5::text[]) AS p (penerima)
         WHERE ${MASIH_BOLEH} AND ${MASIH_ADA[kind]}
         ON CONFLICT DO NOTHING`,
        [kind, id, viewer.personId, object.ruangId, penerima, object.fitur],
      );
      return (result.rowCount ?? 0) > 0;
    });
    // Nothing written: the room, the role or the object changed after the first check. Say which.
    if (!written) await this.recheck(viewer, kind, id);
    return this.one(viewer, kind, id, object);
  }

  /**
   * Takes back the giver's own apresiasi; nothing to take back is not an error. It needs the same
   * role as giving (§20.1): a giver who became a peninjau or left the room cannot take theirs back.
   */
  async withdraw(viewer: Viewer, jenis: string, rawId: string): Promise<Apresiasi> {
    const { kind, id, object } = await this.find(viewer, jenis, rawId);
    const result = await this.pool.query(
      `DELETE FROM kerja_apresiasi x
       WHERE x.jenis_objek = $1 AND x.objek_id = $2::uuid AND x.pemberi = $3 AND ${MASIH_BOLEH}`,
      [kind, id, viewer.personId, object.ruangId],
    );
    if ((result.rowCount ?? 0) === 0) await this.recheck(viewer, kind, id);
    return this.one(viewer, kind, id, object);
  }

  /** Not a member, an unknown id and an unknown kind are the same 404; a peninjau gets 403; an archived room 409. */
  private async find(viewer: Viewer, jenis: string, rawId: string): Promise<{ kind: JenisApresiasi; id: string; object: Resolved }> {
    if (!(APRESIASI_JENIS as readonly string[]).includes(jenis) || !isUuid(rawId)) notFound();
    const kind = jenis as JenisApresiasi;
    // PostgreSQL answers with lower-case ids; the caller may have sent upper case.
    const id = rawId.toLowerCase();
    const object = await resolve(this.pool, kind, id);
    if (!object) notFound();
    await requireRoom(this.pool, object.ruangId, viewer, "kerja");
    return { kind, id, object };
  }

  /** The same checks as `find`, again: a write that touched nothing must not answer as if it had worked. */
  private async recheck(viewer: Viewer, kind: JenisApresiasi, id: string): Promise<void> {
    const object = await resolve(this.pool, kind, id);
    if (!object) notFound();
    await requireRoom(this.pool, object.ruangId, viewer, "kerja");
  }

  private async one(viewer: Viewer, kind: JenisApresiasi, id: string, object: Resolved): Promise<Apresiasi> {
    const view = await this.directory.view();
    return (await apresiasiOf(this.pool, view, viewer, [{ jenis: kind, id, pemilik: object.pemilik }], true))(kind, id);
  }
}
