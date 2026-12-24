import { createHash, randomBytes, randomUUID } from "node:crypto";

import type { Pool } from "pg";

import { organMembershipTargetRef } from "../organ-membership/repository.js";
import { lifecycleTargetRef } from "../staff-lifecycle/audit.js";

/** HUB-IMPL-027: the identity an activation link belongs to. */
export interface ActivationIdentity {
  issuer: string;
  subject: string;
}

/** HUB-IMPL-028 §2: satu tabel tautan, dua saluran, satu aturan "satu tautan hidup". */
export type ActivationChannel = "whatsapp" | "email";

export interface IssuedActivationLink {
  id: string;
  token: string;
  expiresAt: Date;
}

/** The `issued_by_client` of links SQ Hub issues itself (organ-membership/activation.ts). */
export const ORGAN_LINK_CLIENT = "sq-hub-organ";

export interface ActivationLinkRow {
  id: string;
  identityIssuer: string;
  identitySubject: string;
  employeeNumber: string;
  channel: ActivationChannel;
  expiresAt: Date;
  consumedAt: Date | null;
  revokedAt: Date | null;
  /**
   * Kenapa tautan ini dimatikan, kalau memang dimatikan: `superseded` (ada tautan yang lebih baru),
   * `email_link_used` (kata sandinya sudah dibuat lewat tautan surel), `send_failed` (tidak pernah
   * terkirim). Dibaca supaya halaman aktivasi bisa mengatakan yang sebenarnya, bukan menuduh
   * pegawainya salah menyalin tautan.
   */
  revokedReason: string | null;
  /** The machine client that issued it; `sq-hub` for links SQ Hub issues itself (ORGAN-IMPL-002). */
  issuedByClient: string;
}

export type ContactChannel = "whatsapp" | "email";

export interface StaffContact {
  channel: ContactChannel;
  value: string;
  verifiedAt: Date | null;
}

/**
 * The raw token never reaches the database: only its SHA-256. A stolen dump therefore cannot be
 * replayed as a link, and nothing in the table can be pasted into a browser.
 */
export function hashActivationToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function newActivationToken(): string {
  return randomBytes(32).toString("base64url");
}

export interface StaffActivationStore {
  issueLink(input: {
    identity: ActivationIdentity;
    employeeNumber: string;
    channel: ActivationChannel;
    contactHint: string | null;
    issuedByRef: string;
    issuedByClient: string;
    ttlMinutes: number;
  }): Promise<IssuedActivationLink>;
  findLiveByToken(token: string): Promise<ActivationLinkRow | null>;
  /**
   * When Keycloak was last asked to e-mail this identity a password link, or null if never.
   * It decides whether there is still an e-mailed link to revoke; see the service.
   */
  lastPasswordEmailAt(identity: ActivationIdentity): Promise<Date | null>;
  consume(id: string): Promise<boolean>;
  reopen(id: string): Promise<void>;
  /** With `linkId`, only that link: a send that failed must not kill a newer link issued meanwhile. */
  revokeLive(identity: ActivationIdentity, reason: string, linkId?: string, channel?: ActivationChannel): Promise<number>;
  recordContact(input: {
    identity: ActivationIdentity;
    channel: ContactChannel;
    value: string;
    verifiedAt: Date | null;
    method: string;
  }): Promise<void>;
  /**
   * ACT-PAR-001: saluran tautan yang benar-benar dipakai orang ini, bila ada. Dipakai halaman
   * aktivasi untuk mengatakan "sudah diaktifkan lewat WhatsApp" alih-alih menebak.
   */
  usedChannel(identity: ActivationIdentity): Promise<ActivationChannel | null>;
  contactsFor(identity: ActivationIdentity): Promise<StaffContact[]>;
  contactsForMany(identities: ActivationIdentity[]): Promise<Map<string, StaffContact[]>>;
  /** ORGAN-IMPL-002 §4: an organ member with no WhatsApp number any more. */
  forgetContact(identity: ActivationIdentity, channel: ContactChannel): Promise<void>;
  /** ORGAN-IMPL-002 §3.2: every identity that holds this exact contact value (already normalised). */
  identitiesWithContact(channel: ContactChannel, value: string): Promise<ActivationIdentity[]>;
  /** ORGAN-IMPL-002 §2: the newest link of each identity, whatever its state, for the status list. */
  latestLinks(identities: ActivationIdentity[]): Promise<Map<string, LatestActivationLink>>;
}

export interface ActivationLinkState {
  channel: ActivationChannel;
  createdAt: Date;
  expiresAt: Date;
  consumedAt: Date | null;
  revokedAt: Date | null;
  revokedReason: string | null;
}

/**
 * Keadaan tautan seseorang sebagaimana dibaca panel.
 *
 * Bidang di tingkat atas adalah tautan yang **paling menentukan**, bukan yang terbaru: yang sudah
 * dipakai mengalahkan yang lain (akunnya aktif, dan itu fakta terpenting), lalu yang masih hidup,
 * baru yang terbaru. Sebelum ACT-PAR-001 "terbaru" sudah cukup karena hanya ada satu tautan;
 * dengan pasangan, "terbaru" selalu tautan surel, sehingga surel yang gagal terkirim membuat panel
 * berkata "tautan kedaluwarsa" padahal tautan WhatsApp-nya hidup dan masih 12 jam lagi -- dan HC
 * didorong mengirim ulang, yang justru menggugurkan tautan yang sedang jalan.
 *
 * `semua` membawa kedua saluran apa adanya, supaya layar bisa menyebut kedua kiriman.
 */
export interface LatestActivationLink extends ActivationLinkState {
  semua: ActivationLinkState[];
}

export function contactKey(identity: ActivationIdentity): string {
  return `${identity.issuer}\n${identity.subject}`;
}

/**
 * HUB-IMPL-027: a WhatsApp number as it is stored and compared, without the country or trunk
 * prefix, so `+62 812…`, `62812…` and `0812…` are the same number.
 */
export function normalizeWhatsapp(value: string): string {
  return value.replace(/[^0-9]/g, "").replace(/^(62|0)/, "");
}

export class PgStaffActivationStore implements StaffActivationStore {
  constructor(private readonly pool: Pool) {}

  async issueLink(input: {
    identity: ActivationIdentity;
    employeeNumber: string;
    channel: ActivationChannel;
    contactHint: string | null;
    issuedByRef: string;
    issuedByClient: string;
    ttlMinutes: number;
  }): Promise<IssuedActivationLink> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      // Two calls for the same identity -- HC double-clicking, or an HCIS retry -- would both
      // find nothing to revoke, both insert, and the loser would die on the live partial unique
      // index with an opaque 500. The lock serialises them, so the second one supersedes the
      // first instead of colliding with it.
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1 || E'\\n' || $2))", [
        input.identity.issuer,
        input.identity.subject,
      ]);
      // ACT-PAR-001: satu tautan hidup **per saluran**. Kirim ulang di saluran yang sama mencabut
      // yang lama, jadi tidak pernah ada dua pintu terbuka di satu saluran; tetapi pasangan di
      // saluran lain dibiarkan hidup, karena keduanya memang dikirim bersamaan dan yang dipakai
      // lebih dululah yang mematikan pasangannya (lihat `consume`).
      await client.query(
        `UPDATE staff_activation_links
            SET revoked_at = now(), revoked_reason = 'superseded'
          WHERE identity_issuer = $1 AND identity_subject = $2 AND channel = $3
            AND consumed_at IS NULL AND revoked_at IS NULL`,
        [input.identity.issuer, input.identity.subject, input.channel],
      );
      const id = randomUUID();
      const token = newActivationToken();
      const inserted = await client.query<{ expires_at: Date }>(
        `INSERT INTO staff_activation_links (
           id, identity_issuer, identity_subject, employee_number, token_hash,
           channel, contact_hint, issued_by_ref, issued_by_client, expires_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, now() + ($10 || ' minutes')::interval)
         RETURNING expires_at`,
        [
          id,
          input.identity.issuer,
          input.identity.subject,
          input.employeeNumber,
          hashActivationToken(token),
          input.channel,
          input.contactHint,
          input.issuedByRef,
          input.issuedByClient,
          String(input.ttlMinutes),
        ],
      );
      await client.query("COMMIT");
      const expiresAt = inserted.rows[0]?.expires_at;
      if (!expiresAt) throw new Error("activation link insert returned no row");
      return { id, token, expiresAt };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async findLiveByToken(token: string): Promise<ActivationLinkRow | null> {
    const result = await this.pool.query<{
      id: string;
      identity_issuer: string;
      identity_subject: string;
      employee_number: string;
      channel: ActivationChannel;
      expires_at: Date;
      consumed_at: Date | null;
      revoked_at: Date | null;
      revoked_reason: string | null;
      issued_by_client: string;
    }>(
      `SELECT id, identity_issuer, identity_subject, employee_number, channel,
              expires_at, consumed_at, revoked_at, revoked_reason, issued_by_client
         FROM staff_activation_links
        WHERE token_hash = $1`,
      [hashActivationToken(token)],
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      identityIssuer: row.identity_issuer,
      identitySubject: row.identity_subject,
      employeeNumber: row.employee_number,
      channel: row.channel,
      expiresAt: row.expires_at,
      consumedAt: row.consumed_at,
      revokedAt: row.revoked_at,
      revokedReason: row.revoked_reason,
      issuedByClient: row.issued_by_client,
    };
  }

  /**
   * ACT-PAR-001: memakai satu tautan mematikan pasangannya. Keduanya dikirim bersamaan, dan
   * keputusan owner 24 Des 2026 berbunyi "link mana yg dipakai duluan, link yg lainnya expired".
   *
   * Keduanya terjadi dalam satu transaksi: kalau pencabutan pasangan gagal sesudah `consume`
   * berhasil, tautan kedua akan tetap hidup padahal akunnya sudah diaktifkan -- pintu kedua yang
   * justru hendak ditutup aturan ini.
   *
   * Nilai baliknya tetap "apakah tautan ini berhasil diklaim", supaya pemanggil lama tidak
   * berubah artinya; jumlah pasangan yang dicabut ikut dikembalikan untuk audit.
   */
  async consume(id: string): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      // Kunci identitasnya dulu, bukan barisnya. Dua pasangan yang ditukarkan bersamaan -- satu
      // tab membuka tautan WhatsApp, satu lagi tautan surel -- akan mengunci baris dalam urutan
      // kedatangan masing-masing dan saling menunggu; PostgreSQL memutusnya sebagai deadlock dan
      // salah satu penukar dijawab galat 500. Kunci yang sama dipakai `issueLink`, jadi penukaran
      // dan penerbitan pun tidak lagi berjalan bersisian.
      const pemilik = await client.query<{ identity_issuer: string; identity_subject: string }>(
        "SELECT identity_issuer, identity_subject FROM staff_activation_links WHERE id = $1",
        [id],
      );
      const kunci = pemilik.rows[0];
      if (!kunci) {
        await client.query("COMMIT");
        return false;
      }
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1 || E'\n' || $2))", [
        kunci.identity_issuer,
        kunci.identity_subject,
      ]);
      const result = await client.query(
        `UPDATE staff_activation_links SET consumed_at = now()
          WHERE id = $1 AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at > now()
          RETURNING identity_issuer, identity_subject, channel`,
      [id],
      );
      const row = result.rows[0] as
        | { identity_issuer: string; identity_subject: string; channel: string }
        | undefined;
      if (!row) {
        await client.query("COMMIT");
        return false;
      }
      // Pasangannya saja: tautan hidup orang yang sama di saluran lain. Dibatasi `id <> $1` pula,
      // supaya baris yang baru saja diklaim tidak mungkin tercabut oleh pernyataan ini sendiri.
      await client.query(
        `UPDATE staff_activation_links
            SET revoked_at = now(), revoked_reason = 'paired_link_used'
          WHERE identity_issuer = $1 AND identity_subject = $2
            AND id <> $3
            AND consumed_at IS NULL AND revoked_at IS NULL`,
        [row.identity_issuer, row.identity_subject, id],
      );
      await client.query("COMMIT");
      return true;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * Hand a claimed link back when the write it was claimed for did not happen. If HC has issued a
   * replacement in the meantime, the replacement is the live link and this one stays consumed:
   * putting it back would break the one-live-link rule and fail on the partial unique index.
   */
  async reopen(id: string): Promise<void> {
    // ACT-PAR-001: `consume` mengklaim tautan ini **dan** mencabut pasangannya. `reopen` adalah
    // kebalikannya, jadi ia harus mengembalikan keduanya. Tanpa itu, kata sandi yang ditolak
    // Keycloak meninggalkan akun yang belum aktif dengan satu tautan hidup dan satu tautan mati
    // selamanya -- dan pemilik tautan mati itu dijawab "akun sudah diaktifkan lewat WhatsApp,
    // silakan masuk", sebuah kalimat yang tidak benar dan menyuruhnya berhenti mencoba.
    //
    // Keduanya dalam satu transaksi: memulihkan separuh lebih buruk daripada tidak memulihkan.
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      // Kunci yang sama dengan `consume` dan `issueLink`, dengan alasan yang sama.
      const pemilik = await client.query<{ identity_issuer: string; identity_subject: string }>(
        "SELECT identity_issuer, identity_subject FROM staff_activation_links WHERE id = $1",
        [id],
      );
      if (!pemilik.rows[0]) {
        await client.query("COMMIT");
        return;
      }
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1 || E'\n' || $2))", [
        pemilik.rows[0].identity_issuer,
        pemilik.rows[0].identity_subject,
      ]);
      const dipulihkan = await client.query<{ identity_issuer: string; identity_subject: string }>(
        `UPDATE staff_activation_links AS target
            SET consumed_at = NULL
          WHERE target.id = $1
            AND NOT EXISTS (
              SELECT 1 FROM staff_activation_links AS other
               WHERE other.identity_issuer = target.identity_issuer
                 AND other.identity_subject = target.identity_subject
                 AND other.id <> target.id
                 AND other.consumed_at IS NULL
                 AND other.revoked_at IS NULL
            )
        RETURNING identity_issuer, identity_subject`,
        [id],
      );
      const pulih = dipulihkan.rows[0];
      if (pulih) {
        // Hanya yang dicabut **karena** pasangannya dipakai. `superseded` dan `send_failed`
        // dicabut karena alasannya sendiri dan harus tetap mati.
        await client.query(
          `UPDATE staff_activation_links
              SET revoked_at = NULL, revoked_reason = NULL
            WHERE identity_issuer = $1
              AND identity_subject = $2
              AND id <> $3
              AND revoked_reason = 'paired_link_used'
              AND consumed_at IS NULL
              AND expires_at > now()`,
          [pulih.identity_issuer, pulih.identity_subject, id],
        );
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * Read from the lifecycle audit, which is where "Keycloak was asked to e-mail a password link"
   * is recorded. The activation module owns no copy of it, and a second copy could disagree.
   */
  async lastPasswordEmailAt(identity: ActivationIdentity): Promise<Date | null> {
    // ORGAN-IMPL-002 §3.4: an Organ Yayasan identity is e-mailed its password link by the organ
    // flow, which records it under its own target type and action. Both count.
    const result = await this.pool.query<{ occurred_at: Date }>(
      `SELECT occurred_at
         FROM platform_audit_events
        WHERE outcome = 'succeeded'
          AND (
            (target_type = 'staff_identity' AND target_ref = $1
              AND action = 'staff_identity.password_initialization')
            OR (target_type = 'organ_membership' AND target_ref = $2
              AND action = 'organ_identity.activation_email')
          )
        ORDER BY occurred_at DESC
        LIMIT 1`,
      [lifecycleTargetRef(identity), organMembershipTargetRef(identity)],
    );
    return result.rows[0]?.occurred_at ?? null;
  }

  async revokeLive(
    identity: ActivationIdentity,
    reason: string,
    linkId?: string,
    channel?: ActivationChannel,
  ): Promise<number> {
    const result = await this.pool.query(
      `UPDATE staff_activation_links SET revoked_at = now(), revoked_reason = $3
        WHERE identity_issuer = $1 AND identity_subject = $2
          AND consumed_at IS NULL AND revoked_at IS NULL
          AND ($4::uuid IS NULL OR id = $4::uuid)
          AND ($5::text IS NULL OR channel = $5::text)`,
      [identity.issuer, identity.subject, reason, linkId ?? null, channel ?? null],
    );
    return result.rowCount ?? 0;
  }

  async usedChannel(identity: ActivationIdentity): Promise<ActivationChannel | null> {
    const result = await this.pool.query<{ channel: ActivationChannel }>(
      `SELECT channel FROM staff_activation_links
        WHERE identity_issuer = $1 AND identity_subject = $2 AND consumed_at IS NOT NULL
        ORDER BY consumed_at DESC
        LIMIT 1`,
      [identity.issuer, identity.subject],
    );
    return result.rows[0]?.channel ?? null;
  }

  async recordContact(input: {
    identity: ActivationIdentity;
    channel: ContactChannel;
    value: string;
    verifiedAt: Date | null;
    method: string;
  }): Promise<void> {
    await this.pool.query(
      `INSERT INTO staff_contacts (identity_issuer, identity_subject, channel, value, verified_at, verified_method)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (identity_issuer, identity_subject, channel) DO UPDATE
         SET value = EXCLUDED.value,
             verified_at = EXCLUDED.verified_at,
             verified_method = EXCLUDED.verified_method,
             updated_at = now()`,
      [
        input.identity.issuer,
        input.identity.subject,
        input.channel,
        input.value,
        input.verifiedAt,
        input.method,
      ],
    );
  }

  async forgetContact(identity: ActivationIdentity, channel: ContactChannel): Promise<void> {
    await this.pool.query(
      "DELETE FROM staff_contacts WHERE identity_issuer = $1 AND identity_subject = $2 AND channel = $3",
      [identity.issuer, identity.subject, channel],
    );
  }

  async contactsFor(identity: ActivationIdentity): Promise<StaffContact[]> {
    const all = await this.contactsForMany([identity]);
    return all.get(contactKey(identity)) ?? [];
  }

  async contactsForMany(identities: ActivationIdentity[]): Promise<Map<string, StaffContact[]>> {
    const out = new Map<string, StaffContact[]>();
    if (identities.length === 0) return out;
    const issuers = identities.map((item) => item.issuer);
    const subjects = identities.map((item) => item.subject);
    const result = await this.pool.query<{
      identity_issuer: string;
      identity_subject: string;
      channel: ContactChannel;
      value: string;
      verified_at: Date | null;
    }>(
      `SELECT identity_issuer, identity_subject, channel, value, verified_at
         FROM staff_contacts
        WHERE (identity_issuer, identity_subject) IN (
                SELECT * FROM unnest($1::text[], $2::text[])
              )`,
      [issuers, subjects],
    );
    for (const row of result.rows) {
      const key = contactKey({ issuer: row.identity_issuer, subject: row.identity_subject });
      const list = out.get(key) ?? [];
      list.push({ channel: row.channel, value: row.value, verifiedAt: row.verified_at });
      out.set(key, list);
    }
    return out;
  }

  async identitiesWithContact(channel: ContactChannel, value: string): Promise<ActivationIdentity[]> {
    if (!value) return [];
    const result = await this.pool.query<{ identity_issuer: string; identity_subject: string }>(
      `SELECT identity_issuer, identity_subject FROM staff_contacts
        WHERE channel = $1 AND (value = $2 OR ($1 = 'email' AND lower(value) = lower($2)))
        ORDER BY identity_subject LIMIT 5`,
      [channel, value],
    );
    return result.rows.map((row) => ({ issuer: row.identity_issuer, subject: row.identity_subject }));
  }

  async latestLinks(identities: ActivationIdentity[]): Promise<Map<string, LatestActivationLink>> {
    const out = new Map<string, LatestActivationLink>();
    if (identities.length === 0) return out;
    const result = await this.pool.query<{
      identity_issuer: string;
      identity_subject: string;
      channel: ActivationChannel;
      created_at: Date;
      expires_at: Date;
      consumed_at: Date | null;
      revoked_at: Date | null;
      revoked_reason: string | null;
    }>(
      `SELECT identity_issuer, identity_subject, channel, created_at, expires_at,
              consumed_at, revoked_at, revoked_reason
         FROM staff_activation_links
        WHERE (identity_issuer, identity_subject) IN (
                SELECT * FROM unnest($1::text[], $2::text[])
              )
        ORDER BY identity_issuer, identity_subject,
                 (consumed_at IS NOT NULL) DESC,
                 (revoked_at IS NULL AND expires_at > now()) DESC,
                 created_at DESC, id`,
      [identities.map((item) => item.issuer), identities.map((item) => item.subject)],
    );
    for (const row of result.rows) {
      const key = contactKey({ issuer: row.identity_issuer, subject: row.identity_subject });
      const state: ActivationLinkState = {
        channel: row.channel,
        createdAt: row.created_at,
        expiresAt: row.expires_at,
        consumedAt: row.consumed_at,
        revokedAt: row.revoked_at,
        revokedReason: row.revoked_reason,
      };
      const sudah = out.get(key);
      // Baris pertama per identitas sudah yang paling menentukan karena ORDER BY di atas; sisanya
      // hanya menambah riwayat salurannya.
      if (sudah) sudah.semua.push(state);
      else out.set(key, { ...state, semua: [state] });
    }
    return out;
  }
}
