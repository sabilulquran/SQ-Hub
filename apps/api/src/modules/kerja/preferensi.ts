import type { Pool } from "pg";
import { z } from "zod";

import type { Viewer } from "./access.js";
import { bacaPreferensi, PREFERENSI_BAKU, type Preferensi } from "./wa.js";

/** KERJA-IMPL-002 §8 "Preferensi saya": two switches, both on until their owner turns one off. */
export const preferensiSchema = z
  .object({
    wa_pengingat: z.boolean().optional(),
    wa_penugasan: z.boolean().optional(),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, { message: "Tidak ada yang diubah." });

/**
 * §4.2: `kerja_preferensi` carries no room reference, so it is filtered by `person_id = subjek`
 * and by nothing else. A person reads and writes their own switches; there is no route to
 * anyone else's, not even for an admin — a switch is a personal choice, not a room setting.
 */
export class KerjaPreferensi {
  constructor(private readonly pool: Pool) {}

  async read(viewer: Viewer): Promise<Preferensi> {
    return (await bacaPreferensi(this.pool, [viewer.personId])).get(viewer.personId) ?? PREFERENSI_BAKU;
  }

  async write(viewer: Viewer, input: z.infer<typeof preferensiSchema>): Promise<Preferensi> {
    // One statement, and a field nobody sent keeps whatever the row holds now: reading first and
    // writing both back would let two devices, each changing one switch, undo each other.
    const row = (await this.pool.query<{ wa_pengingat: boolean; wa_penugasan: boolean }>(
      `INSERT INTO kerja_preferensi (person_id, wa_pengingat, wa_penugasan)
       VALUES ($1, COALESCE($2::boolean, true), COALESCE($3::boolean, true))
       ON CONFLICT (person_id) DO UPDATE SET
         wa_pengingat = COALESCE($2::boolean, kerja_preferensi.wa_pengingat),
         wa_penugasan = COALESCE($3::boolean, kerja_preferensi.wa_penugasan),
         diperbarui_pada = now()
       RETURNING wa_pengingat, wa_penugasan`,
      [viewer.personId, input.wa_pengingat ?? null, input.wa_penugasan ?? null],
    )).rows[0]!;
    return { waPengingat: row.wa_pengingat, waPenugasan: row.wa_penugasan };
  }
}
