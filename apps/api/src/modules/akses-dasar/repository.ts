import { randomUUID } from "node:crypto";

import type { Pool } from "pg";

import type { IdentityRef } from "../application-access/types.js";
import type {
  AplikasiDasar,
  BarisAkses,
  HasilPutaran,
  ModePenyelaras,
  SetelanAksesDasar,
} from "./types.js";

/** Only this reconciler takes it, so two rounds can never overlap (HUB-IMPL-030 §4.5). */
export const KUNCI_PUTARAN = 77_241_030;

export interface PengingatAkun {
  identitas: IdentityRef;
  dicabutPada: string;
  /** Application keys whose access this reconciler closed for that identity. */
  aplikasi: string[];
}

export class PgAksesDasarRepository {
  constructor(private readonly pool: Pool) {}

  async bacaSetelan(): Promise<SetelanAksesDasar> {
    const result = await this.pool.query<{
      mode: ModePenyelaras;
      batasPencabutan: number;
      lanjutkanSampai: Date | null;
      diperbaruiPada: Date;
      diperbaruiOleh: string;
    }>(`
      SELECT mode,
             batas_pencabutan AS "batasPencabutan",
             lanjutkan_sampai AS "lanjutkanSampai",
             diperbarui_pada AS "diperbaruiPada",
             diperbarui_oleh AS "diperbaruiOleh"
      FROM akses_dasar_setelan WHERE tunggal
    `);
    const row = result.rows[0];
    // Migration 0048 inserts the row; a database without it is a database the reconciler must
    // not act on, so the safe reading is "switched off".
    if (!row) {
      return {
        mode: "mati",
        batasPencabutan: 0,
        lanjutkanSampai: null,
        diperbaruiPada: new Date(0).toISOString(),
        diperbaruiOleh: "tidak ada baris setelan",
      };
    }
    return {
      mode: row.mode,
      batasPencabutan: row.batasPencabutan,
      lanjutkanSampai: row.lanjutkanSampai?.toISOString() ?? null,
      diperbaruiPada: row.diperbaruiPada.toISOString(),
      diperbaruiOleh: row.diperbaruiOleh,
    };
  }

  async simpanSetelan(input: {
    mode?: ModePenyelaras;
    batasPencabutan?: number;
    lanjutkanSampai?: Date | null;
    oleh: string;
  }): Promise<SetelanAksesDasar> {
    await this.pool.query(
      `
        UPDATE akses_dasar_setelan SET
          mode = COALESCE($1, mode),
          batas_pencabutan = COALESCE($2, batas_pencabutan),
          lanjutkan_sampai = CASE WHEN $3 THEN $4 ELSE lanjutkan_sampai END,
          diperbarui_pada = now(),
          diperbarui_oleh = $5
        WHERE tunggal
      `,
      [
        input.mode ?? null,
        input.batasPencabutan ?? null,
        input.lanjutkanSampai !== undefined,
        input.lanjutkanSampai ?? null,
        input.oleh,
      ],
    );
    return this.bacaSetelan();
  }

  /** Clears a one-shot "continue" permission once a round has used it. */
  async pakaiLanjutkan(): Promise<void> {
    await this.pool.query("UPDATE akses_dasar_setelan SET lanjutkan_sampai = NULL WHERE tunggal");
  }

  async bacaAplikasi(): Promise<AplikasiDasar[]> {
    const result = await this.pool.query<{
      kunci: string;
      nama: string;
      aktif: boolean;
      aksesDasar: boolean;
      cabutSaatKeluar: boolean;
    }>(`
      SELECT application_key AS "kunci",
             name AS "nama",
             status = 'active' AS "aktif",
             akses_dasar AS "aksesDasar",
             cabut_saat_keluar AS "cabutSaatKeluar"
      FROM applications
      ORDER BY application_key
    `);
    return result.rows;
  }

  /** Every access row of the applications the reconciler may touch; nothing else is read. */
  async bacaAkses(): Promise<BarisAkses[]> {
    const result = await this.pool.query<{
      issuer: string;
      subject: string;
      kunci: string;
      status: "active" | "revoked";
      sumber: "manual" | "otomatis";
    }>(`
      SELECT aa.identity_issuer AS "issuer",
             aa.identity_subject AS "subject",
             a.application_key AS "kunci",
             aa.status,
             aa.sumber
      FROM application_access aa
      JOIN applications a ON a.id = aa.application_id
      WHERE a.akses_dasar OR a.cabut_saat_keluar
    `);
    return result.rows.map((row) => ({
      identitas: { issuer: row.issuer, subject: row.subject },
      kunci: row.kunci,
      status: row.status,
      sumber: row.sumber,
    }));
  }

  async bacaAdminPlatform(): Promise<IdentityRef[]> {
    const result = await this.pool.query<{ issuer: string; subject: string }>(`
      SELECT identity_issuer AS "issuer", identity_subject AS "subject"
      FROM platform_administrators WHERE status = 'active'
    `);
    return result.rows;
  }

  async catatPutaran(hasil: Omit<HasilPutaran, "id">): Promise<HasilPutaran> {
    const id = randomUUID();
    await this.pool.query(
      `
        INSERT INTO akses_dasar_putaran (
          id, mulai_pada, selesai_pada, mode, hasil, sebab,
          diberi, dicabut, dilewati, akan_dicabut, pegawai_aktif, rincian, dipicu_oleh
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13)
      `,
      [
        id,
        hasil.mulaiPada,
        hasil.selesaiPada,
        hasil.mode,
        hasil.hasil,
        hasil.sebab,
        hasil.diberi,
        hasil.dicabut,
        hasil.dilewati,
        hasil.akanDicabut,
        hasil.pegawaiAktif,
        JSON.stringify(hasil.rincian),
        hasil.dipicuOleh,
      ],
    );
    return { id, ...hasil };
  }

  async daftarPutaran(limit = 10): Promise<HasilPutaran[]> {
    const result = await this.pool.query<{
      id: string;
      mulaiPada: Date;
      selesaiPada: Date;
      mode: ModePenyelaras;
      hasil: HasilPutaran["hasil"];
      sebab: string | null;
      diberi: number;
      dicabut: number;
      dilewati: number;
      akanDicabut: number;
      pegawaiAktif: number;
      rincian: Record<string, unknown>;
      dipicuOleh: string;
    }>(
      `
        SELECT id,
               mulai_pada AS "mulaiPada",
               selesai_pada AS "selesaiPada",
               mode, hasil, sebab, diberi, dicabut, dilewati,
               akan_dicabut AS "akanDicabut",
               pegawai_aktif AS "pegawaiAktif",
               rincian,
               dipicu_oleh AS "dipicuOleh"
        FROM akses_dasar_putaran
        ORDER BY selesai_pada DESC
        LIMIT $1
      `,
      [Math.max(1, Math.min(limit, 100))],
    );
    return result.rows.map((row) => ({
      ...row,
      mulaiPada: row.mulaiPada.toISOString(),
      selesaiPada: row.selesaiPada.toISOString(),
    }));
  }

  /**
   * The active-employee count of the last round that actually saw the Directory, for the
   * shrink guard (§4.4 nomor 4). Rounds that were skipped before reading it are ignored.
   */
  async pegawaiAktifTerakhir(): Promise<number | null> {
    const result = await this.pool.query<{ pegawaiAktif: number }>(`
      SELECT pegawai_aktif AS "pegawaiAktif"
      FROM akses_dasar_putaran
      WHERE hasil IN ('selesai', 'tertahan') AND pegawai_aktif > 0
      ORDER BY selesai_pada DESC
      LIMIT 1
    `);
    return result.rows[0]?.pegawaiAktif ?? null;
  }

  /**
   * HUB-IMPL-030 §8: identities whose access this reconciler closed and that still have no open
   * access anywhere. Whether the Akun SQ login itself is still enabled is read from Keycloak by
   * the caller; the database cannot know it.
   */
  async daftarPengingat(limit = 50): Promise<PengingatAkun[]> {
    const result = await this.pool.query<{
      issuer: string;
      subject: string;
      dicabutPada: Date;
      aplikasi: string[];
    }>(
      `
        SELECT aa.identity_issuer AS "issuer",
               aa.identity_subject AS "subject",
               max(aa.revoked_at) AS "dicabutPada",
               array_agg(a.application_key ORDER BY a.application_key) AS "aplikasi"
        FROM application_access aa
        JOIN applications a ON a.id = aa.application_id
        WHERE aa.status = 'revoked' AND aa.sumber = 'otomatis' AND aa.revoked_at IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM application_access lain
            WHERE lain.identity_issuer = aa.identity_issuer
              AND lain.identity_subject = aa.identity_subject
              AND lain.status = 'active'
          )
        GROUP BY aa.identity_issuer, aa.identity_subject
        ORDER BY max(aa.revoked_at) DESC
        LIMIT $1
      `,
      [Math.max(1, Math.min(limit, 200))],
    );
    return result.rows.map((row) => ({
      identitas: { issuer: row.issuer, subject: row.subject },
      dicabutPada: row.dicabutPada.toISOString(),
      aplikasi: row.aplikasi,
    }));
  }

  /** HUB-IMPL-030 §11: every access row this reconciler opened and that is still open. */
  async aksesOtomatisAktif(): Promise<Array<{ identitas: IdentityRef; kunci: string }>> {
    const result = await this.pool.query<{ issuer: string; subject: string; kunci: string }>(`
      SELECT aa.identity_issuer AS "issuer", aa.identity_subject AS "subject", a.application_key AS "kunci"
      FROM application_access aa
      JOIN applications a ON a.id = aa.application_id
      WHERE aa.status = 'active' AND aa.sumber = 'otomatis'
      ORDER BY a.application_key
    `);
    return result.rows.map((row) => ({
      identitas: { issuer: row.issuer, subject: row.subject },
      kunci: row.kunci,
    }));
  }
}
