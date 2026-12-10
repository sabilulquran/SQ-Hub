import type { Pool } from "pg";
import { z } from "zod";

import { requireRoom, type Viewer } from "./access.js";
import { KerjaError } from "./db.js";
import type { KerjaDirectory } from "./directory.js";
import { cardSummaries, withPeople } from "./papan.js";

const uuid = z.string().uuid();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** KERJA-IMPL-002 §23.2: cards per page, the same for one room and for every room. `DRAFT` */
const PER_PAGE = 30;

export const searchQuerySchema = z.object({
  q: z.string().trim().max(200).default(""),
  papan: uuid.optional(),
  label: uuid.optional(),
  orang: z.string().regex(/^hcis:employee:[0-9a-f-]{36}$/).optional(),
  status: z.enum(["semua", "terbuka", "tuntas", "batal", "ditunda"]).default("semua"),
  tenggat_dari: isoDate.optional(),
  tenggat_sampai: isoDate.optional(),
  arsip: z.enum(["true", "false"]).default("false"),
  /** §23.2: where the next page starts, as the previous page returned it. Opaque to the client. */
  kursor: z.string().max(100).optional(),
}).strict();

/**
 * KERJA-IMPL-001 §2 and KERJA-IMPL-002 §23: PostgreSQL full text over the cards of one room, or
 * over every room the viewer follows. The room filter is the first condition of the query and is
 * built from membership, never applied to the rows afterwards, so a card from a room the viewer
 * does not follow cannot match (KERJA-001 §6.6, KERJA-IMPL-002 §10 nomor 1). Searches title,
 * description and comments.
 */
export class KerjaSearch {
  constructor(
    private readonly pool: Pool,
    private readonly directory: KerjaDirectory,
    private readonly config: () => Promise<string>,
    /** §11: `KERJA_CARI_LINTAS_ENABLED`, off until the Mi8 gate of §13 passes. */
    private readonly lintasAktif: () => boolean = () => false,
  ) {}

  /** What the search screen may offer before anything is typed (§23.3). */
  scopes(): { lintas: boolean } {
    return { lintas: this.lintasAktif() };
  }

  /** `ruangId` null means every room the viewer follows (§23.1). */
  async search(viewer: Viewer, ruangId: string | null, query: z.infer<typeof searchQuerySchema>) {
    const params: unknown[] = [];
    const where: string[] = [];
    if (ruangId === null) {
      if (!this.lintasAktif()) {
        throw new KerjaError(409, "cari_lintas_mati", "Pencarian lintas ruang belum dinyalakan.");
      }
      params.push(viewer.personId);
      // The membership subquery is the filter itself, so a non-member's card never enters the plan.
      where.push(`k.ruang_id IN (SELECT ruang_id FROM kerja_ruang_anggota WHERE person_id = $${params.length})`);
    } else {
      await requireRoom(this.pool, ruangId, viewer, "baca");
      params.push(ruangId);
      where.push(`k.ruang_id = $${params.length}`);
    }
    const ruangParam = `$${params.length}`;
    const cfg = await this.config();
    if (query.q.length > 0) {
      params.push(query.q, `%${query.q.replace(/[\\%_]/g, (char) => `\\${char}`)}%`, cfg);
      const q = params.length - 2;
      const komentarRuang = ruangId === null
        ? `mk.ruang_id IN (SELECT ruang_id FROM kerja_ruang_anggota WHERE person_id = ${ruangParam})`
        : `mk.ruang_id = ${ruangParam}`;
      where.push(`(k.tsv @@ websearch_to_tsquery($${q + 2}::regconfig, $${q})
        OR k.judul ILIKE $${q + 1}
        OR k.id IN (SELECT m.kartu_id FROM kerja_komentar m JOIN kerja_kartu mk ON mk.id = m.kartu_id
                    WHERE ${komentarRuang} AND NOT m.dihapus AND m.tsv @@ websearch_to_tsquery($${q + 2}::regconfig, $${q})))`);
    }
    if (query.papan) {
      params.push(query.papan);
      where.push(`c.papan_id = $${params.length}`);
    }
    if (query.label) {
      params.push(query.label);
      where.push(`k.id IN (SELECT kartu_id FROM kerja_kartu_label WHERE label_id = $${params.length})`);
    }
    if (query.orang) {
      params.push(query.orang);
      where.push(`k.id IN (SELECT kartu_id FROM kerja_kartu_orang WHERE person_id = $${params.length})`);
    }
    if (query.status === "terbuka") where.push("k.selesai_jenis IS NULL");
    else if (query.status !== "semua") {
      params.push(query.status);
      where.push(`k.selesai_jenis = $${params.length}`);
    }
    if (query.tenggat_dari) {
      params.push(query.tenggat_dari);
      where.push(`k.tenggat_pada >= ($${params.length}::date AT TIME ZONE 'Asia/Jakarta')`);
    }
    if (query.tenggat_sampai) {
      params.push(query.tenggat_sampai);
      where.push(`k.tenggat_pada < (($${params.length}::date + 1) AT TIME ZONE 'Asia/Jakarta')`);
    }
    if (query.arsip === "false") where.push("NOT k.arsip");
    const cursor = parseCursor(query.kursor);
    if (cursor) {
      params.push(cursor.pada, cursor.id);
      // Keyset, not OFFSET: a card edited while the reader pages never shifts the rows behind it.
      where.push(`(k.diperbarui_pada, k.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`);
    }

    const page = await this.pool.query<{ id: string; pada: string }>(
      `SELECT k.id, to_char(k.diperbarui_pada AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS pada
         FROM kerja_kartu k JOIN kerja_kolom c ON c.id = k.kolom_id
        WHERE ${where.join(" AND ")}
        ORDER BY k.diperbarui_pada DESC, k.id DESC
        LIMIT ${PER_PAGE + 1}`,
      params,
    );
    const rows = page.rows.slice(0, PER_PAGE);
    const last = rows[rows.length - 1];
    const berikutnya = page.rows.length > PER_PAGE && last ? `${last.pada}|${last.id}` : null;
    if (rows.length === 0) return { items: [], berikutnya: null };

    const ids = rows.map((row) => row.id);
    const view = await this.directory.view();
    const cards = await cardSummaries(this.pool, "k.id = ANY($1::uuid[])", [ids], "array_position($1::uuid[], k.id)");
    return { items: cards.map((card) => withPeople(card, view)), berikutnya };
  }
}

/** A cursor the client did not get from us is treated as no cursor: paging restarts, nothing leaks. */
function parseCursor(value: string | undefined): { pada: string; id: string } | null {
  if (!value) return null;
  const at = value.lastIndexOf("|");
  if (at <= 0) return null;
  const pada = value.slice(0, at);
  const id = value.slice(at + 1);
  // Exactly the shape we emit, and a time that really exists: anything else would reach
  // Postgres as an out-of-range timestamp and surface as a failure instead of a fresh page.
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(pada)) return null;
  if (Number.isNaN(Date.parse(pada))) return null;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
  return { pada, id };
}
