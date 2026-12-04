import type { Pool } from "pg";

import { isUuid, requireRoom, type Peran, type Viewer } from "./access.js";
import { KerjaError, notFound, type Db } from "./db.js";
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

interface Resolved {
  ruangId: string;
  /** The people behind the object, before the giver is taken out. */
  pemilik: string[];
  fitur: "papan" | "berkas" | "pengumuman";
}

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

/**
 * The apresiasi of many objects of one kind, for a list or a card detail. `objects` carries the
 * people behind each object so that `bisaSaya` can be answered without another query.
 */
export async function apresiasiOf(
  db: Db,
  view: DirectoryView | null,
  viewer: Viewer,
  jenis: JenisApresiasi,
  objects: Array<{ id: string; pemilik: string[] }>,
  boleh: boolean,
): Promise<Map<string, Apresiasi>> {
  const out = new Map<string, Apresiasi>();
  if (objects.length === 0) return out;
  const rows = (await db.query<{ objek_id: string; pemberi: string }>(
    `SELECT objek_id, pemberi FROM kerja_apresiasi
     WHERE jenis_objek = $1 AND objek_id = ANY($2::uuid[])
     GROUP BY objek_id, pemberi
     ORDER BY min(pada), pemberi`,
    [jenis, objects.map((object) => object.id)],
  )).rows;
  for (const object of objects) {
    const pemberi = rows.filter((row) => row.objek_id === object.id).map((row) => row.pemberi);
    const olehSaya = pemberi.includes(viewer.personId);
    out.set(object.id, {
      jumlah: pemberi.length,
      olehSaya,
      bisaSaya: boleh && (olehSaya || receivers(object.pemilik, viewer.personId).length > 0),
      pemberi: pemberi.map((id) => personRef(view, id)),
    });
  }
  return out;
}

/** What an object nobody may appreciate (a deleted comment) answers with. */
export const TANPA_APRESIASI: Apresiasi = { jumlah: 0, olehSaya: false, bisaSaya: false, pemberi: [] };

export class KerjaAppreciations {
  constructor(
    private readonly pool: Pool,
    private readonly directory: KerjaDirectory,
  ) {}

  /** Gives once; giving again changes nothing. Answers with the object's apresiasi as it now stands. */
  async give(viewer: Viewer, jenis: string, id: string): Promise<Apresiasi> {
    const { kind, object } = await this.find(viewer, jenis, id);
    const penerima = receivers(object.pemilik, viewer.personId);
    // Giving again is a no-op even when the card has changed hands since.
    const sudah = (await this.pool.query("SELECT 1 FROM kerja_apresiasi WHERE jenis_objek = $1 AND objek_id = $2::uuid AND pemberi = $3 LIMIT 1", [kind, id, viewer.personId])).rowCount;
    if (sudah) return this.one(viewer, kind, id, object);
    if (penerima.length === 0) {
      if (object.pemilik.includes(viewer.personId)) {
        throw new KerjaError(409, "apresiasi_diri_sendiri", "Apresiasi diberikan untuk pekerjaan orang lain, bukan pekerjaan sendiri.");
      }
      throw new KerjaError(409, "apresiasi_tanpa_penerima", "Tidak ada orang yang bisa menerima apresiasi untuk ini.");
    }
    // One statement: nothing is written if the room was archived or the giver's role changed a
    // moment ago, and the receivers of the first giving stay as they were.
    await this.pool.query(
      `INSERT INTO kerja_apresiasi (jenis_objek, objek_id, pemberi, penerima, jenis_fitur)
       SELECT $1, $2::uuid, $3, p.penerima, $5
       FROM unnest($4::text[]) AS p (penerima)
       WHERE EXISTS (
           SELECT 1 FROM kerja_ruang r JOIN kerja_ruang_anggota a ON a.ruang_id = r.id
           WHERE r.id = $6 AND r.status = 'aktif' AND a.person_id = $3 AND a.peran IN ('pj', 'anggota'))
         AND NOT EXISTS (SELECT 1 FROM kerja_apresiasi x WHERE x.jenis_objek = $1 AND x.objek_id = $2::uuid AND x.pemberi = $3)
       ON CONFLICT DO NOTHING`,
      [kind, id, viewer.personId, penerima, object.fitur, object.ruangId],
    );
    return this.one(viewer, kind, id, object);
  }

  /** Takes back the giver's own apresiasi; nothing to take back is not an error. */
  async withdraw(viewer: Viewer, jenis: string, id: string): Promise<Apresiasi> {
    const { kind, object } = await this.find(viewer, jenis, id);
    await this.pool.query(
      `DELETE FROM kerja_apresiasi x
       WHERE x.jenis_objek = $1 AND x.objek_id = $2::uuid AND x.pemberi = $3
         AND EXISTS (SELECT 1 FROM kerja_ruang r WHERE r.id = $4 AND r.status = 'aktif')`,
      [kind, id, viewer.personId, object.ruangId],
    );
    return this.one(viewer, kind, id, object);
  }

  /** Not a member, an unknown id and an unknown kind are the same 404; a peninjau gets 403; an archived room 409. */
  private async find(viewer: Viewer, jenis: string, id: string): Promise<{ kind: JenisApresiasi; object: Resolved }> {
    if (!(APRESIASI_JENIS as readonly string[]).includes(jenis) || !isUuid(id)) notFound();
    const kind = jenis as JenisApresiasi;
    const object = await resolve(this.pool, kind, id);
    if (!object) notFound();
    await requireRoom(this.pool, object.ruangId, viewer, "kerja");
    return { kind, object };
  }

  private async one(viewer: Viewer, kind: JenisApresiasi, id: string, object: Resolved): Promise<Apresiasi> {
    const view = await this.directory.view();
    return (await apresiasiOf(this.pool, view, viewer, kind, [{ id, pemilik: object.pemilik }], true)).get(id)!;
  }
}
