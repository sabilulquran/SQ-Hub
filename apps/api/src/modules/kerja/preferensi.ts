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
    const current = await this.read(viewer);
    const next: Preferensi = {
      waPengingat: input.wa_pengingat ?? current.waPengingat,
      waPenugasan: input.wa_penugasan ?? current.waPenugasan,
    };
    await this.pool.query(
      `INSERT INTO kerja_preferensi (person_id, wa_pengingat, wa_penugasan) VALUES ($1, $2, $3)
       ON CONFLICT (person_id) DO UPDATE SET wa_pengingat = EXCLUDED.wa_pengingat, wa_penugasan = EXCLUDED.wa_penugasan, diperbarui_pada = now()`,
      [viewer.personId, next.waPengingat, next.waPenugasan],
    );
    return next;
  }
}
