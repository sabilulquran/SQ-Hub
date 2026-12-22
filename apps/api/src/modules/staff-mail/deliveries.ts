import { randomUUID } from "node:crypto";

import type { Pool } from "pg";

/** HUB-IMPL-028 §4. Satu baris per percobaan kirim; tidak pernah tautan, token, atau alamat utuh. */

export type MailKind = "activation" | "email_verification" | "test";
export type MailTransport = "smtp" | "keycloak" | "log";
export type MailStatus = "sent" | "rejected" | "failed" | "handed_to_keycloak";
/**
 * HUB-IMPL-028 §5b — salinan di folder Sent. `pending` sejak kirimannya diterima server surat
 * sampai hasil penyimpanannya tercatat; baris yang tetap `pending` berarti hasilnya tidak sempat
 * tercatat (proses berhenti di tengah).
 */
export type SentCopyStatus = "pending" | "saved" | "failed";

export interface SentCopyView {
  status: SentCopyStatus;
  detail: string | null;
  at: string | null;
}

export interface MailDeliveryRecord {
  identityIssuer: string;
  identitySubject: string;
  employeeRef: string | null;
  kind: MailKind;
  toMasked: string;
  transport: MailTransport;
  status: MailStatus;
  serverReply: string | null;
  errorCode: string | null;
  requestedByRef: string;
  /** `pending` bila salinannya akan disimpan; tidak diisi bila tidak ada salinan sama sekali. */
  sentCopy?: "pending" | null;
}

export interface MailDelivery {
  id: string;
  identitySubject: string;
  kind: MailKind;
  toMasked: string;
  transport: MailTransport;
  status: MailStatus;
  serverReply: string | null;
  errorCode: string | null;
  occurredAt: string;
  /** Null bila tidak ada salinan yang dicoba: Keycloak, mode log, atau kirimannya gagal. */
  sentCopy: SentCopyView | null;
}

/** Panjang maksimum balasan server yang disimpan; kolomnya juga menjaganya (CHECK di 0045). */
export const SERVER_REPLY_MAX = 500;

/**
 * `pe•••@co•••.test`. Cukup bagi HC untuk mengenali alamat yang dipakai, tanpa menuliskan alamatnya.
 * Alamat yang tidak berbentuk alamat dikembalikan sebagai `•••`, bukan apa adanya, supaya salah
 * ketik yang memuat sesuatu yang lain tidak ikut tersimpan.
 */
export function maskEmail(value: string): string {
  const at = value.lastIndexOf("@");
  if (at <= 0 || at === value.length - 1) return "•••";
  const local = value.slice(0, at);
  const domain = value.slice(at + 1);
  const dot = domain.lastIndexOf(".");
  if (dot <= 0) return "•••";
  const head = (part: string) => (part.length <= 2 ? `${part.slice(0, 1)}•••` : `${part.slice(0, 2)}•••`);
  return `${head(local)}@${head(domain.slice(0, dot))}${domain.slice(dot)}`;
}

/**
 * Balasan SMTP hampir selalu mengulang alamat penerimanya -- `550 5.1.1 <nama@contoh.test>:
 * Recipient address rejected` -- jadi menyimpannya apa adanya akan membatalkan penyamaran di
 * `to_masked`. Yang disamarkan hanya alamatnya; kode dan alasannya tetap utuh, dan itulah yang
 * dibutuhkan untuk menjawab "kenapa tidak sampai".
 */
const ALAMAT = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;

export function maskEmailsIn(text: string): string {
  return text.replace(ALAMAT, (alamat) => maskEmail(alamat));
}

export interface MailDeliveryStore {
  /** Mengembalikan id barisnya, supaya hasil salinan Sent bisa dibubuhkan sesudahnya. */
  record(input: MailDeliveryRecord): Promise<string>;
  recordSentCopy(id: string, result: { status: "saved" | "failed"; detail: string }): Promise<void>;
  recent(identity: { issuer: string; subject: string }, limit?: number): Promise<MailDelivery[]>;
  /**
   * Kiriman terakhir dengan satu jenis. Pertanyaannya dijawab database, bukan dengan menyaring
   * potongan `recent` di memori: potongan itu akan menghilangkan jawabannya diam-diam begitu ada
   * cukup banyak kiriman jenis lain yang lebih baru (ENG-LIST-001).
   */
  lastOfKind(
    identity: { issuer: string; subject: string },
    kind: MailKind,
  ): Promise<MailDelivery | null>;
  recentForMany(
    identity: { issuer: string; subjects: string[] },
    perSubject?: number,
  ): Promise<Map<string, MailDelivery[]>>;
}

interface Row {
  id: string;
  identity_subject: string;
  kind: MailKind;
  to_masked: string;
  transport: MailTransport;
  status: MailStatus;
  server_reply: string | null;
  error_code: string | null;
  occurred_at: Date;
  sent_copy_status: SentCopyStatus | null;
  sent_copy_detail: string | null;
  sent_copy_at: Date | null;
}

function view(row: Row): MailDelivery {
  return {
    id: row.id,
    identitySubject: row.identity_subject,
    kind: row.kind,
    toMasked: row.to_masked,
    transport: row.transport,
    status: row.status,
    serverReply: row.server_reply,
    errorCode: row.error_code,
    occurredAt: row.occurred_at.toISOString(),
    sentCopy: row.sent_copy_status
      ? {
          status: row.sent_copy_status,
          detail: row.sent_copy_detail,
          at: row.sent_copy_at ? row.sent_copy_at.toISOString() : null,
        }
      : null,
  };
}

const SELECT = `id, identity_subject, kind, to_masked, transport, status, server_reply, error_code, occurred_at,
  sent_copy_status, sent_copy_detail, sent_copy_at`;

/** Panjang maksimum keterangan hasil salinan; kolomnya juga menjaganya (CHECK di 0046). */
export const SENT_COPY_DETAIL_MAX = 300;

export class PgMailDeliveryStore implements MailDeliveryStore {
  constructor(private readonly pool: Pool) {}

  async record(input: MailDeliveryRecord): Promise<string> {
    const id = randomUUID();
    await this.pool.query(
      `INSERT INTO staff_mail_deliveries (
         id, identity_issuer, identity_subject, employee_ref, kind, to_masked,
         transport, status, server_reply, error_code, requested_by_ref, sent_copy_status
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [
        id,
        input.identityIssuer,
        input.identitySubject,
        input.employeeRef,
        input.kind,
        input.toMasked,
        input.transport,
        input.status,
        input.serverReply === null ? null : input.serverReply.slice(0, SERVER_REPLY_MAX),
        input.errorCode,
        input.requestedByRef,
        input.sentCopy ?? null,
      ],
    );
    return id;
  }

  /**
   * Hanya baris yang masih menunggu yang diubah: hasil salinan ditulis sekali, dan tidak pernah
   * menimpa status kirimannya sendiri.
   */
  async recordSentCopy(id: string, result: { status: "saved" | "failed"; detail: string }): Promise<void> {
    await this.pool.query(
      `UPDATE staff_mail_deliveries
          SET sent_copy_status = $2, sent_copy_detail = $3, sent_copy_at = now()
        WHERE id = $1 AND sent_copy_status = 'pending'`,
      [id, result.status, result.detail.slice(0, SENT_COPY_DETAIL_MAX)],
    );
  }

  async lastOfKind(
    identity: { issuer: string; subject: string },
    kind: MailKind,
  ): Promise<MailDelivery | null> {
    const result = await this.pool.query<Row>(
      `SELECT ${SELECT} FROM staff_mail_deliveries
        WHERE identity_issuer = $1 AND identity_subject = $2 AND kind = $3
        ORDER BY occurred_at DESC
        LIMIT 1`,
      [identity.issuer, identity.subject, kind],
    );
    return result.rows[0] ? view(result.rows[0]) : null;
  }

  async recent(identity: { issuer: string; subject: string }, limit = 20): Promise<MailDelivery[]> {
    const result = await this.pool.query<Row>(
      `SELECT ${SELECT} FROM staff_mail_deliveries
        WHERE identity_issuer = $1 AND identity_subject = $2
        ORDER BY occurred_at DESC
        LIMIT $3`,
      [identity.issuer, identity.subject, Math.min(Math.max(limit, 1), 100)],
    );
    return result.rows.map(view);
  }

  /**
   * Batas per identitas dijalankan di dalam basis data, bukan dengan memotong hasil di sini:
   * satu identitas yang ramai tidak boleh menenggelamkan identitas lain pada halaman yang sama
   * (ENG-LIST-001, "tidak ada LIMIT yang memotong diam-diam").
   */
  async recentForMany(
    identity: { issuer: string; subjects: string[] },
    perSubject = 5,
  ): Promise<Map<string, MailDelivery[]>> {
    if (identity.subjects.length === 0) return new Map();
    const result = await this.pool.query<Row>(
      `SELECT ${SELECT} FROM (
         SELECT d.*, row_number() OVER (PARTITION BY d.identity_subject ORDER BY d.occurred_at DESC) AS rank
           FROM staff_mail_deliveries d
          WHERE d.identity_issuer = $1 AND d.identity_subject = ANY($2::text[])
       ) ranked
        WHERE rank <= $3
        ORDER BY identity_subject, occurred_at DESC`,
      [identity.issuer, identity.subjects, Math.min(Math.max(perSubject, 1), 20)],
    );
    const bySubject = new Map<string, MailDelivery[]>();
    for (const row of result.rows) {
      const list = bySubject.get(row.identity_subject) ?? [];
      list.push(view(row));
      bySubject.set(row.identity_subject, list);
    }
    return bySubject;
  }
}
