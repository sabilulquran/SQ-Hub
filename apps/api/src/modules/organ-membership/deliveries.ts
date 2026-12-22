import type pg from "pg";

import { ORGAN_LINK_CLIENT } from "../staff-activation/store.js";

/**
 * ORGAN-IMPL-002 §2 — what became of the last activation message on each channel, as the
 * administrator reads it: handed over, delivered, read, held until the send window opens, or
 * failed and why. Read straight from Kirim SQ's outbox (WhatsApp, by the `organ-aktivasi:<link>`
 * ref the organ flow gives every message) and from SQ Hub's mail record (e-mail). No number, no
 * address, no token.
 */
export type WhatsAppDeliveryState =
  | "antre" | "ditahan" | "diserahkan" | "terkirim" | "dibaca" | "gagal" | "dibatalkan"
  /** A newer link replaced this one: whatever the message does now, its link no longer works. */
  | "diganti";

export interface OrganActivationDelivery {
  whatsapp: { state: WhatsAppDeliveryState; reason: string | null; at: string; heldUntil: string | null } | null;
  email: { status: "sent" | "rejected" | "failed" | "handed_to_keycloak"; reason: string | null; at: string; sentCopy: string | null } | null;
}

export interface OrganDeliveryReader {
  forSubjects(issuer: string, subjects: string[]): Promise<Map<string, OrganActivationDelivery>>;
}

export class PgOrganDeliveryReader implements OrganDeliveryReader {
  constructor(private readonly pool: pg.Pool) {}

  async forSubjects(issuer: string, subjects: string[]): Promise<Map<string, OrganActivationDelivery>> {
    const out = new Map<string, OrganActivationDelivery>();
    if (subjects.length === 0) return out;
    const [whatsapp, email] = await Promise.all([
      // The newest WhatsApp link, with or without an outbox row: one Kirim SQ refused has none, and
      // must not let an older message's "dibaca" stand for it.
      this.pool.query<{
        subject: string; status: string | null; errorCode: string | null; nextAttemptAt: Date | null; updatedAt: Date | null;
        linkAt: Date; revokedReason: string | null;
      }>(
        `SELECT DISTINCT ON (l.identity_subject)
                l.identity_subject AS subject, o.status, o.error_code AS "errorCode",
                o.next_attempt_at AS "nextAttemptAt", o.updated_at AS "updatedAt",
                l.created_at AS "linkAt", l.revoked_reason AS "revokedReason"
           FROM staff_activation_links l
           LEFT JOIN kirim_outbox o ON o.ref = 'organ-aktivasi:' || l.id::text
          WHERE l.identity_issuer = $1 AND l.identity_subject = ANY($2::text[])
            AND l.channel = 'whatsapp' AND l.issued_by_client = $3
          ORDER BY l.identity_subject, l.created_at DESC`,
        [issuer, subjects, ORGAN_LINK_CLIENT],
      ),
      this.pool.query<{ subject: string; status: NonNullable<OrganActivationDelivery["email"]>["status"]; errorCode: string | null; serverReply: string | null; occurredAt: Date; sentCopy: string | null }>(
        `SELECT DISTINCT ON (identity_subject)
                identity_subject AS subject, status, error_code AS "errorCode", server_reply AS "serverReply",
                occurred_at AS "occurredAt", sent_copy_status AS "sentCopy"
           FROM staff_mail_deliveries
          WHERE identity_issuer = $1 AND identity_subject = ANY($2::text[]) AND kind = 'activation'
          ORDER BY identity_subject, occurred_at DESC`,
        [issuer, subjects],
      ),
    ]);
    const now = Date.now();
    for (const row of whatsapp.rows) {
      const at = (row.updatedAt ?? row.linkAt).toISOString();
      if (row.revokedReason === "superseded") {
        out.set(row.subject, { whatsapp: { state: "diganti", reason: row.status, at, heldUntil: null }, email: null });
        continue;
      }
      if (!row.status) {
        // No outbox row: Kirim SQ refused it at hand-over (link revoked), or the hand-over is still under way.
        out.set(row.subject, {
          whatsapp: row.revokedReason
            ? { state: "gagal", reason: "not_handed_over", at, heldUntil: null }
            : { state: "antre", reason: null, at, heldUntil: null },
          email: null,
        });
        continue;
      }
      // The worker moves a notification due outside the WIB send window to the window's start.
      const held = row.status === "antre" && row.nextAttemptAt !== null && row.nextAttemptAt.getTime() > now + 60_000;
      out.set(row.subject, {
        whatsapp: {
          state: held ? "ditahan" : (row.status as WhatsAppDeliveryState),
          reason: row.errorCode,
          at,
          heldUntil: held ? row.nextAttemptAt!.toISOString() : null,
        },
        email: null,
      });
    }
    for (const row of email.rows) {
      const entry = out.get(row.subject) ?? { whatsapp: null, email: null };
      entry.email = {
        status: row.status,
        reason: row.status === "sent" || row.status === "handed_to_keycloak" ? null : row.errorCode ?? row.serverReply,
        at: row.occurredAt.toISOString(),
        sentCopy: row.sentCopy,
      };
      out.set(row.subject, entry);
    }
    return out;
  }
}
