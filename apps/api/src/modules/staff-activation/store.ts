import { createHash, randomBytes, randomUUID } from "node:crypto";

import type { Pool } from "pg";

/** HUB-IMPL-027: the identity an activation link belongs to. */
export interface ActivationIdentity {
  issuer: string;
  subject: string;
}

export interface IssuedActivationLink {
  id: string;
  token: string;
  expiresAt: Date;
}

export interface ActivationLinkRow {
  id: string;
  identityIssuer: string;
  identitySubject: string;
  employeeNumber: string;
  channel: "whatsapp";
  expiresAt: Date;
  consumedAt: Date | null;
  revokedAt: Date | null;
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
    contactHint: string | null;
    issuedByRef: string;
    issuedByClient: string;
    ttlMinutes: number;
  }): Promise<IssuedActivationLink>;
  findLiveByToken(token: string): Promise<ActivationLinkRow | null>;
  consume(id: string): Promise<boolean>;
  reopen(id: string): Promise<void>;
  revokeLive(identity: ActivationIdentity, reason: string): Promise<number>;
  recordContact(input: {
    identity: ActivationIdentity;
    channel: ContactChannel;
    value: string;
    verifiedAt: Date | null;
    method: string;
  }): Promise<void>;
  contactsFor(identity: ActivationIdentity): Promise<StaffContact[]>;
  contactsForMany(identities: ActivationIdentity[]): Promise<Map<string, StaffContact[]>>;
}

export function contactKey(identity: ActivationIdentity): string {
  return `${identity.issuer}\n${identity.subject}`;
}

export class PgStaffActivationStore implements StaffActivationStore {
  constructor(private readonly pool: Pool) {}

  async issueLink(input: {
    identity: ActivationIdentity;
    employeeNumber: string;
    contactHint: string | null;
    issuedByRef: string;
    issuedByClient: string;
    ttlMinutes: number;
  }): Promise<IssuedActivationLink> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      // One live link per identity: issuing a new one retires the old one in the same
      // transaction, so a link that HC re-sends never leaves two doors open.
      await client.query(
        `UPDATE staff_activation_links
            SET revoked_at = now(), revoked_reason = 'superseded'
          WHERE identity_issuer = $1 AND identity_subject = $2
            AND consumed_at IS NULL AND revoked_at IS NULL`,
        [input.identity.issuer, input.identity.subject],
      );
      const id = randomUUID();
      const token = newActivationToken();
      const inserted = await client.query<{ expires_at: Date }>(
        `INSERT INTO staff_activation_links (
           id, identity_issuer, identity_subject, employee_number, token_hash,
           channel, contact_hint, issued_by_ref, issued_by_client, expires_at
         ) VALUES ($1,$2,$3,$4,$5,'whatsapp',$6,$7,$8, now() + ($9 || ' minutes')::interval)
         RETURNING expires_at`,
        [
          id,
          input.identity.issuer,
          input.identity.subject,
          input.employeeNumber,
          hashActivationToken(token),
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
      channel: "whatsapp";
      expires_at: Date;
      consumed_at: Date | null;
      revoked_at: Date | null;
    }>(
      `SELECT id, identity_issuer, identity_subject, employee_number, channel,
              expires_at, consumed_at, revoked_at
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
    };
  }

  async consume(id: string): Promise<boolean> {
    const result = await this.pool.query(
      `UPDATE staff_activation_links SET consumed_at = now()
        WHERE id = $1 AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at > now()`,
      [id],
    );
    return (result.rowCount ?? 0) > 0;
  }

  async reopen(id: string): Promise<void> {
    await this.pool.query("UPDATE staff_activation_links SET consumed_at = NULL WHERE id = $1", [id]);
  }

  async revokeLive(identity: ActivationIdentity, reason: string): Promise<number> {
    const result = await this.pool.query(
      `UPDATE staff_activation_links SET revoked_at = now(), revoked_reason = $3
        WHERE identity_issuer = $1 AND identity_subject = $2
          AND consumed_at IS NULL AND revoked_at IS NULL`,
      [identity.issuer, identity.subject, reason],
    );
    return result.rowCount ?? 0;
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
}
