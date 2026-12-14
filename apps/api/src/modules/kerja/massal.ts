import type { Pool, PoolClient } from "pg";
import { z } from "zod";

import { requireCardWritable, requireVia, roomMembers, type Viewer } from "./access.js";
import { KerjaError, notFound, withTransaction, writeHistory, type Db } from "./db.js";
import { closeCard, kategoriJenis, lockColumn, notify, positionAt, reopenCard } from "./papan.js";

const uuid = z.string().uuid();
const personId = z.string().regex(/^hcis:employee:[0-9a-f-]{36}$/);
const jenisSelesai = z.enum(["tuntas", "batal", "ditunda"]);

/**
 * KERJA-IMPL-002 §8, D-15: one action over many cards. The chosen cards are deduplicated, and each
 * is checked one by one with the same rule it would face if changed alone (§9): a card the viewer
 * cannot change — in a room they do not belong to, as a reviewer, in an archived room, or already
 * archived — is skipped and only counted, never changed (§10 nomor 2). "pindahkan" and "beri_label"
 * adopt the board of the target; "tugaskan" and "beri_label" add, never replace.
 */
export const bulkSchema = z.discriminatedUnion("tindakan", [
  z.object({ tindakan: z.literal("tugaskan"), kartu: z.array(uuid).min(1), orang: z.array(personId).min(1).max(20) }).strict(),
  z.object({ tindakan: z.literal("pindahkan"), kartu: z.array(uuid).min(1), kolom_id: uuid }).strict(),
  z.object({ tindakan: z.literal("beri_label"), kartu: z.array(uuid).min(1), label: z.array(uuid).min(1).max(20) }).strict(),
  z.object({ tindakan: z.literal("tutup"), kartu: z.array(uuid).min(1), jenis: jenisSelesai }).strict(),
  z.object({ tindakan: z.literal("arsipkan"), kartu: z.array(uuid).min(1) }).strict(),
]);

export type BulkInput = z.infer<typeof bulkSchema>;
export interface BulkResult {
  diubah: number;
  dilewati: number;
}

export class KerjaBulk {
  constructor(
    private readonly pool: Pool,
    private readonly maxKartu: number,
  ) {}

  async run(viewer: Viewer, input: BulkInput): Promise<BulkResult> {
    const ids = [...new Set(input.kartu)];
    if (ids.length > this.maxKartu) {
      throw new KerjaError(400, "terlalu_banyak", `Aksi massal dibatasi ${this.maxKartu} kartu sekali jalan.`);
    }
    let diubah = 0;
    let dilewati = 0;
    // §12: one transaction. Skips are app-level (an empty SELECT, not a failed statement), so the
    // transaction stays usable across the loop; a real error aborts the whole action.
    await withTransaction(this.pool, async (client) => {
      const target = input.tindakan === "pindahkan" ? await this.resolveColumn(client, input.kolom_id) : null;
      // A bulk action usually stays in one room; the member map is read once per room, not per card.
      const membersCache = new Map<string, Awaited<ReturnType<typeof roomMembers>>>();
      const membersOf = async (rid: string) => {
        let cached = membersCache.get(rid);
        if (!cached) {
          cached = await roomMembers(client, rid);
          membersCache.set(rid, cached);
        }
        return cached;
      };
      for (const kartuId of ids) {
        let ruangId: string;
        try {
          ruangId = (await requireVia(client, "kartu", kartuId, viewer, "kerja")).ruangId;
        } catch (error) {
          if (error instanceof KerjaError) {
            dilewati += 1;
            continue;
          }
          throw error;
        }
        const changed = await this.applyOne(client, viewer, ruangId, kartuId, input, target, membersOf);
        if (changed) diubah += 1;
        else dilewati += 1;
      }
    });
    return { diubah, dilewati };
  }

  /** The move destination, resolved once. A missing column fails the whole action, not each card. */
  private async resolveColumn(db: Db, kolomId: string): Promise<{ ruangId: string; papanId: string; kategori: string }> {
    const row = (await db.query<{ ruang_id: string; papan_id: string; kategori: string }>(
      "SELECT p.ruang_id, k.papan_id, k.kategori FROM kerja_kolom k JOIN kerja_papan p ON p.id = k.papan_id WHERE k.id = $1 AND NOT k.dihapus",
      [kolomId],
    )).rows[0];
    if (!row) notFound();
    return { ruangId: row.ruang_id, papanId: row.papan_id, kategori: row.kategori };
  }

  /** Returns true when the card actually changed; false when it was eligible but nothing applied. */
  private async applyOne(
    client: PoolClient,
    viewer: Viewer,
    ruangId: string,
    kartuId: string,
    input: BulkInput,
    target: { ruangId: string; papanId: string; kategori: string } | null,
    membersOf: (ruangId: string) => Promise<Awaited<ReturnType<typeof roomMembers>>>,
  ): Promise<boolean> {
    if (input.tindakan === "arsipkan") {
      const card = (await client.query<{ arsip: boolean }>("SELECT arsip FROM kerja_kartu WHERE id = $1 FOR UPDATE", [kartuId])).rows[0]!;
      if (card.arsip) return false;
      await client.query("UPDATE kerja_kartu SET arsip = true, diperbarui_pada = now(), diperbarui_oleh = $2 WHERE id = $1", [kartuId, viewer.actor]);
      await writeHistory(client, { kartuId, aksi: "diarsipkan", aktor: viewer.actor });
      return true;
    }

    // Every other bulk action is a card edit: an archived card can only be restored first (§access).
    try {
      await requireCardWritable(client, kartuId);
    } catch (error) {
      if (error instanceof KerjaError) return false;
      throw error;
    }

    if (input.tindakan === "tugaskan") {
      const members = await membersOf(ruangId);
      const addable = [...new Set(input.orang)].filter((person) => members.get(person) === "pj" || members.get(person) === "anggota");
      if (addable.length === 0) return false;
      const current = new Set((await client.query<{ person_id: string }>("SELECT person_id FROM kerja_kartu_orang WHERE kartu_id = $1", [kartuId])).rows.map((r) => r.person_id));
      const added = addable.filter((person) => !current.has(person));
      for (const person of added) {
        await client.query("INSERT INTO kerja_kartu_orang (kartu_id, person_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [kartuId, person]);
        await writeHistory(client, { kartuId, aksi: "tambah_orang", aktor: viewer.actor, baru: { person_id: person } });
      }
      if (added.length > 0) {
        await notify(client, added.filter((person) => person !== viewer.personId), "penugasan", kartuId);
        await this.touch(client, kartuId, viewer.actor);
      }
      return true;
    }

    if (input.tindakan === "beri_label") {
      const wanted = [...new Set(input.label)];
      const valid = (await client.query<{ id: string }>(
        `SELECT l.id FROM kerja_label l JOIN kerja_kolom c ON c.papan_id = l.papan_id JOIN kerja_kartu k ON k.kolom_id = c.id
         WHERE k.id = $1 AND l.id = ANY($2::uuid[]) AND NOT l.dihapus`,
        [kartuId, wanted],
      )).rows.map((row) => row.id);
      if (valid.length === 0) return false;
      for (const label of valid) {
        await client.query("INSERT INTO kerja_kartu_label (kartu_id, label_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [kartuId, label]);
      }
      await this.touch(client, kartuId, viewer.actor);
      return true;
    }

    if (input.tindakan === "tutup") {
      const card = (await client.query<{ selesai_jenis: string | null; pengaju: string | null }>(
        "SELECT selesai_jenis, pengaju FROM kerja_kartu WHERE id = $1 FOR UPDATE",
        [kartuId],
      )).rows[0]!;
      if (card.selesai_jenis !== null) return false;
      // KERJA-IMPL-003 §5.4: rejecting a request needs a reason the requester reads, and this
      // schema has nowhere to put one. The card is skipped and counted as refused, exactly like a
      // card in a room the actor cannot write to — a bulk action is never the short way round
      // (KERJA-IMPL-002 §10 nomor 2).
      if (card.pengaju !== null && input.jenis === "batal") return false;
      await closeCard(client, kartuId, input.jenis, viewer.actor);
      await this.touch(client, kartuId, viewer.actor);
      return true;
    }

    // pindahkan: only within the same room as the target column (§6.5: R2 does not move across rooms).
    if (!target || target.ruangId !== ruangId) return false;
    const card = (await client.query<{ kolom_id: string; selesai_jenis: string | null; pengaju: string | null }>(
      "SELECT kolom_id, selesai_jenis, pengaju FROM kerja_kartu WHERE id = $1 FOR UPDATE",
      [kartuId],
    )).rows[0]!;
    // Same reason as above: moving a requester's card into a `batal` column closes it, and this
    // path has no reason to record.
    if (card.pengaju !== null && card.selesai_jenis === null && kategoriJenis(target.kategori) === "batal") return false;
    await lockColumn(client, input.kolom_id);
    const posisi = await positionAt(client, input.kolom_id, kartuId, 100000);
    await client.query("UPDATE kerja_kartu SET kolom_id = $2, posisi = $3, diperbarui_pada = now(), diperbarui_oleh = $4 WHERE id = $1", [kartuId, input.kolom_id, posisi, viewer.actor]);
    await client.query(
      "DELETE FROM kerja_kartu_label WHERE kartu_id = $1 AND label_id NOT IN (SELECT id FROM kerja_label WHERE papan_id = $2)",
      [kartuId, target.papanId],
    );
    if (card.kolom_id !== input.kolom_id) {
      await writeHistory(client, { kartuId, aksi: "pindah_kolom", aktor: viewer.actor, lama: { kolom_id: card.kolom_id }, baru: { kolom_id: input.kolom_id } });
    }
    const jenis = kategoriJenis(target.kategori);
    if (jenis && card.selesai_jenis === null) {
      await closeCard(client, kartuId, jenis, viewer.actor);
    } else if (!jenis && card.selesai_jenis !== null && card.kolom_id !== input.kolom_id) {
      await reopenCard(client, kartuId, card.selesai_jenis, viewer.actor);
    }
    return true;
  }

  private async touch(client: PoolClient, kartuId: string, actor: string): Promise<void> {
    await client.query("UPDATE kerja_kartu SET diperbarui_pada = now(), diperbarui_oleh = $2 WHERE id = $1", [kartuId, actor]);
  }
}
