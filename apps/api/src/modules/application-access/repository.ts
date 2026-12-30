import { randomUUID } from "node:crypto";

import type { Pool, PoolClient } from "pg";

import { KUNCI_PUTARAN } from "../akses-dasar/repository.js";
import type {
  AccessDecision,
  AccessRecord,
  AccessStatus,
  AccessSumber,
  ActorRef,
  ApplicationKind,
  ApplicationRecord,
  ApplicationStatus,
  AuditRecord,
  IdentityRef,
} from "./types.js";

interface ApplicationRow {
  id: string;
  applicationKey: string;
  name: string;
  canonicalUrl: string;
  status: ApplicationStatus;
  governanceSummaryPath: string | null;
  governanceAudience: string | null;
  governanceOrder: number;
  decisionPath: string | null;
  decisionAudience: string | null;
  kind: ApplicationKind;
  whatsappCapable: boolean;
  machineClientId: string | null;
  aksesDasar: boolean;
  cabutSaatKeluar: boolean;
}

/** `applications.machine_client_id` is unique: one Keycloak client sends as one application. */
export class MachineClientInUseError extends Error {
  readonly code = "MACHINE_CLIENT_IN_USE";
  readonly statusCode = 409;
  constructor(public readonly machineClientId: string) {
    super(`machine client ${machineClientId} is already registered to another application`);
    this.name = "MachineClientInUseError";
  }
}

export interface ApplicationUpsertInput {
  applicationKey: string;
  name: string;
  canonicalUrl: string;
  status: ApplicationStatus;
  /** Omitted governance fields keep their stored values. */
  governance?: {
    summaryPath: string | null;
    audience: string | null;
    order: number;
  };
  /**
   * ORGAN-IMPL-001 §4.2. Its own group, not part of `governance`: a caller that sets only the
   * decision contract must not clear the summary registration, and the other way round.
   */
  decision?: {
    path: string | null;
    audience: string | null;
  };
  /** Omitted: an existing application keeps its kind; a new one is `modul`. */
  kind?: ApplicationKind;
  /** Omitted WhatsApp fields keep their stored values (KIRIM-IMPL-003 K-2). */
  whatsapp?: {
    capable: boolean;
    machineClientId: string | null;
  };
  actor: ActorRef;
}

const APPLICATION_COLUMNS = `
  id,
  application_key AS "applicationKey",
  name,
  canonical_url AS "canonicalUrl",
  status,
  governance_summary_path AS "governanceSummaryPath",
  governance_audience AS "governanceAudience",
  governance_order AS "governanceOrder",
  decision_path AS "decisionPath",
  decision_audience AS "decisionAudience",
  kind,
  whatsapp_capable AS "whatsappCapable",
  machine_client_id AS "machineClientId",
  akses_dasar AS "aksesDasar",
  cabut_saat_keluar AS "cabutSaatKeluar"
`;

interface AccessRow {
  id: string;
  identityIssuer: string;
  identitySubject: string;
  applicationKey: string;
  status: AccessStatus;
  reason: string | null;
  sumber: AccessSumber;
  actorKind: ActorRef["kind"];
  actorRef: string;
  grantedAt: Date | null;
  revokedAt: Date | null;
  updatedAt: Date;
}

interface AuditRow {
  id: string;
  actorKind: ActorRef["kind"];
  actorRef: string;
  action: string;
  targetType: string;
  targetRef: string;
  outcome: AuditRecord["outcome"];
  payload: Record<string, unknown>;
  occurredAt: Date;
}

export interface ApplicationAccessRepository {
  listApplications(): Promise<ApplicationRecord[]>;
  upsertApplication(input: ApplicationUpsertInput): Promise<ApplicationRecord>;
  setAccess(input: {
    identity: IdentityRef;
    applicationKey: string;
    status: AccessStatus;
    reason: string | null;
    actor: ActorRef;
  }): Promise<AccessRecord>;
  getAccess(identity: IdentityRef, applicationKey: string): Promise<AccessRecord | null>;
  checkAccess(identity: IdentityRef, applicationKey: string): Promise<AccessDecision>;
  listAudit(targetRef?: string, limit?: number): Promise<AuditRecord[]>;
  setAccessOtomatis(input: {
    identity: IdentityRef;
    applicationKey: string;
    status: AccessStatus;
    reason: string;
    actor: ActorRef;
  }): Promise<HasilOtomatis>;
  setelPenandaDasar(input: {
    applicationKey: string;
    aksesDasar: boolean;
    cabutSaatKeluar: boolean;
    alasan: string;
    actor: ActorRef;
  }): Promise<ApplicationRecord>;
  hitungOtomatisAktif(applicationKey: string): Promise<number>;
  tarikOtomatis(input: {
    applicationKey: string;
    cabutSaatKeluar: boolean;
    alasan: string;
    actor: ActorRef;
  }): Promise<{ application: ApplicationRecord; ditarik: number }>;
}

/**
 * HUB-IMPL-030 §4.3. The reconciler never overwrites a row a person owns, so the rule travels in
 * the WHERE clause of the UPSERT rather than only in the planner: between planning and applying,
 * an administrator may have revoked by hand, and the plan must lose that race.
 */
export type HasilOtomatis = "diterapkan" | "dilewati";

export class PgApplicationAccessRepository implements ApplicationAccessRepository {
  constructor(
    private readonly pool: Pool,
    /** How long the withdrawal of §3.5 waits for a running reconciler round before giving up. */
    private readonly tungguKunciMs = 15_000,
  ) {}

  async listApplications(): Promise<ApplicationRecord[]> {
    const result = await this.pool.query<ApplicationRow>(`
      SELECT ${APPLICATION_COLUMNS}
      FROM applications
      ORDER BY application_key
    `);
    return result.rows;
  }

  async upsertApplication(input: ApplicationUpsertInput): Promise<ApplicationRecord> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query<ApplicationRow>(
        `
          INSERT INTO applications (
            id, application_key, name, canonical_url, status,
            governance_summary_path, governance_audience, governance_order,
            kind, whatsapp_capable, machine_client_id,
            decision_path, decision_audience
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, COALESCE($8, 0), COALESCE($10, 'modul'), COALESCE($12, false), $13, $14, $15)
          ON CONFLICT (application_key) DO UPDATE SET
            name = EXCLUDED.name,
            canonical_url = EXCLUDED.canonical_url,
            status = EXCLUDED.status,
            governance_summary_path = CASE WHEN $9 THEN EXCLUDED.governance_summary_path ELSE applications.governance_summary_path END,
            governance_audience = CASE WHEN $9 THEN EXCLUDED.governance_audience ELSE applications.governance_audience END,
            governance_order = CASE WHEN $9 THEN EXCLUDED.governance_order ELSE applications.governance_order END,
            decision_path = CASE WHEN $16 THEN EXCLUDED.decision_path ELSE applications.decision_path END,
            decision_audience = CASE WHEN $16 THEN EXCLUDED.decision_audience ELSE applications.decision_audience END,
            kind = COALESCE($10, applications.kind),
            whatsapp_capable = CASE WHEN $11 THEN EXCLUDED.whatsapp_capable ELSE applications.whatsapp_capable END,
            machine_client_id = CASE WHEN $11 THEN EXCLUDED.machine_client_id ELSE applications.machine_client_id END,
            updated_at = now()
          RETURNING ${APPLICATION_COLUMNS}
        `,
        [
          randomUUID(),
          input.applicationKey,
          input.name,
          input.canonicalUrl,
          input.status,
          input.governance?.summaryPath ?? null,
          input.governance?.audience ?? null,
          input.governance?.order ?? null,
          Boolean(input.governance),
          input.kind ?? null,
          Boolean(input.whatsapp),
          input.whatsapp?.capable ?? null,
          input.whatsapp?.machineClientId ?? null,
          input.decision?.path ?? null,
          input.decision?.audience ?? null,
          Boolean(input.decision),
        ],
      );
      const row = result.rows[0];
      if (!row) throw new Error("application upsert returned no row");

      // KIRIM-IMPL-003 §6: the Kirim SQ consumer behind this application's card sends with the
      // client the registry names today, as `kirim-admin module set` already does. The old client
      // stops sending as this application.
      if (input.whatsapp?.machineClientId) {
        await client.query(
          "UPDATE kirim_consumers SET client_id = $2, updated_at = now() WHERE application_key = $1 AND client_id <> $2",
          [input.applicationKey, input.whatsapp.machineClientId],
        );
      }

      await this.insertAudit(client, {
        actor: input.actor,
        action: "application.upsert",
        targetType: "application",
        targetRef: input.applicationKey,
        outcome: "succeeded",
        payload: {
          status: input.status,
          canonicalUrl: input.canonicalUrl,
          ...(input.governance
            ? {
                governanceSummaryPath: input.governance.summaryPath,
                governanceAudience: input.governance.audience,
                governanceOrder: input.governance.order,
              }
            : {}),
          ...(input.kind ? { kind: input.kind } : {}),
          ...(input.whatsapp
            ? { whatsappCapable: input.whatsapp.capable, machineClientId: input.whatsapp.machineClientId }
            : {}),
        },
      });
      await client.query("COMMIT");
      return row;
    } catch (error) {
      await client.query("ROLLBACK");
      if (input.whatsapp?.machineClientId && isUniqueViolation(error)) {
        throw new MachineClientInUseError(input.whatsapp.machineClientId);
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async setAccess(input: {
    identity: IdentityRef;
    applicationKey: string;
    status: AccessStatus;
    reason: string | null;
    actor: ActorRef;
  }): Promise<AccessRecord> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const app = await client.query<{ id: string }>(
        "SELECT id FROM applications WHERE application_key = $1",
        [input.applicationKey],
      );
      const applicationId = app.rows[0]?.id;
      if (!applicationId) throw new UnknownApplicationError(input.applicationKey);

      const now = new Date();
      const result = await client.query<AccessRow>(
        `
          INSERT INTO application_access (
            id,
            identity_issuer,
            identity_subject,
            application_id,
            status,
            reason,
            actor_kind,
            actor_ref,
            granted_at,
            revoked_at,
            updated_at,
            sumber
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now(), 'manual')
          ON CONFLICT (identity_issuer, identity_subject, application_id) DO UPDATE SET
            status = EXCLUDED.status,
            reason = EXCLUDED.reason,
            actor_kind = EXCLUDED.actor_kind,
            actor_ref = EXCLUDED.actor_ref,
            granted_at = EXCLUDED.granted_at,
            revoked_at = EXCLUDED.revoked_at,
            updated_at = now(),
            -- A person touching the row takes it over. That makes a hand revocation stick: the
            -- reconciler never reopens it. A hand grant is NOT protected the same way — when the
            -- employment has ended, HUB-IMPL-030 assumption A revokes every access of that person,
            -- the ones an administrator gave included.
            sumber = 'manual'
          RETURNING
            id,
            identity_issuer AS "identityIssuer",
            identity_subject AS "identitySubject",
            $11::text AS "applicationKey",
            status,
            reason,
            sumber,
            actor_kind AS "actorKind",
            actor_ref AS "actorRef",
            granted_at AS "grantedAt",
            revoked_at AS "revokedAt",
            updated_at AS "updatedAt"
        `,
        [
          randomUUID(),
          input.identity.issuer,
          input.identity.subject,
          applicationId,
          input.status,
          input.reason,
          input.actor.kind,
          input.actor.ref,
          input.status === "active" ? now : null,
          input.status === "revoked" ? now : null,
          input.applicationKey,
        ],
      );
      const row = result.rows[0];
      if (!row) throw new Error("application access upsert returned no row");

      const targetRef = makeAccessTargetRef(input.identity, input.applicationKey);
      await this.insertAudit(client, {
        actor: input.actor,
        action: input.status === "active" ? "application_access.grant" : "application_access.revoke",
        targetType: "application_access",
        targetRef,
        outcome: "succeeded",
        payload: { applicationKey: input.applicationKey, reason: input.reason },
      });

      await client.query("COMMIT");
      return toAccessRecord(row);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async getAccess(identity: IdentityRef, applicationKey: string): Promise<AccessRecord | null> {
    const result = await this.pool.query<AccessRow>(
      `
        SELECT
          aa.id,
          aa.identity_issuer AS "identityIssuer",
          aa.identity_subject AS "identitySubject",
          a.application_key AS "applicationKey",
          aa.status,
          aa.reason,
          aa.sumber,
          aa.actor_kind AS "actorKind",
          aa.actor_ref AS "actorRef",
          aa.granted_at AS "grantedAt",
          aa.revoked_at AS "revokedAt",
          aa.updated_at AS "updatedAt"
        FROM application_access aa
        JOIN applications a ON a.id = aa.application_id
        WHERE aa.identity_issuer = $1
          AND aa.identity_subject = $2
          AND a.application_key = $3
        LIMIT 1
      `,
      [identity.issuer, identity.subject, applicationKey],
    );
    const row = result.rows[0];
    return row ? toAccessRecord(row) : null;
  }

  async checkAccess(identity: IdentityRef, applicationKey: string): Promise<AccessDecision> {
    const result = await this.pool.query<{
      applicationStatus: ApplicationStatus;
      accessStatus: AccessStatus | null;
    }>(
      `
        SELECT
          a.status AS "applicationStatus",
          aa.status AS "accessStatus"
        FROM applications a
        LEFT JOIN application_access aa
          ON aa.application_id = a.id
         AND aa.identity_issuer = $1
         AND aa.identity_subject = $2
        WHERE a.application_key = $3
        LIMIT 1
      `,
      [identity.issuer, identity.subject, applicationKey],
    );

    const row = result.rows[0];
    if (!row) return { allowed: false, applicationKey, decision: "UNKNOWN_APPLICATION" };
    if (row.applicationStatus !== "active") {
      return { allowed: false, applicationKey, decision: "APPLICATION_INACTIVE" };
    }
    if (!row.accessStatus) return { allowed: false, applicationKey, decision: "NO_GRANT" };
    if (row.accessStatus !== "active") {
      return { allowed: false, applicationKey, decision: "GRANT_REVOKED" };
    }
    return { allowed: true, applicationKey, decision: "active_grant" };
  }

  async listAudit(targetRef?: string, limit = 50): Promise<AuditRecord[]> {
    const safeLimit = Math.max(1, Math.min(limit, 200));
    const result = targetRef
      ? await this.pool.query<AuditRow>(
          `
            SELECT
              id,
              actor_kind AS "actorKind",
              actor_ref AS "actorRef",
              action,
              target_type AS "targetType",
              target_ref AS "targetRef",
              outcome,
              payload,
              occurred_at AS "occurredAt"
            FROM platform_audit_events
            WHERE target_ref = $1
            ORDER BY occurred_at DESC
            LIMIT $2
          `,
          [targetRef, safeLimit],
        )
      : await this.pool.query<AuditRow>(
          `
            SELECT
              id,
              actor_kind AS "actorKind",
              actor_ref AS "actorRef",
              action,
              target_type AS "targetType",
              target_ref AS "targetRef",
              outcome,
              payload,
              occurred_at AS "occurredAt"
            FROM platform_audit_events
            ORDER BY occurred_at DESC
            LIMIT $1
          `,
          [safeLimit],
        );

    return result.rows.map((row) => ({
      id: row.id,
      actor: { kind: row.actorKind, ref: row.actorRef },
      action: row.action,
      targetType: row.targetType,
      targetRef: row.targetRef,
      outcome: row.outcome,
      payload: row.payload,
      occurredAt: row.occurredAt.toISOString(),
    }));
  }

  /**
   * HUB-IMPL-030 §4.3: one grant or revocation from the reconciler, conditional at the table.
   *
   * A grant never touches a row a person owns — neither an active one (its reason and actor stay
   * theirs) nor one a person revoked (DRAFT B: a hand revocation is sticky). A revocation only
   * ever closes a row that is open, so re-running a round writes nothing the second time.
   */
  async setAccessOtomatis(input: {
    identity: IdentityRef;
    applicationKey: string;
    status: AccessStatus;
    reason: string;
    actor: ActorRef;
  }): Promise<HasilOtomatis> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const app = await client.query<{ id: string }>(
        "SELECT id FROM applications WHERE application_key = $1",
        [input.applicationKey],
      );
      const applicationId = app.rows[0]?.id;
      if (!applicationId) throw new UnknownApplicationError(input.applicationKey);

      const now = new Date();
      const result = await client.query<{ id: string; sebelumnya: AccessStatus | null; sumberSebelumnya: AccessSumber | null }>(
        `
          WITH sebelum AS (
            SELECT status, sumber FROM application_access
            WHERE identity_issuer = $2 AND identity_subject = $3 AND application_id = $4
          )
          INSERT INTO application_access (
            id, identity_issuer, identity_subject, application_id, status, reason,
            actor_kind, actor_ref, granted_at, revoked_at, updated_at, sumber
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now(), 'otomatis')
          ON CONFLICT (identity_issuer, identity_subject, application_id) DO UPDATE SET
            status = EXCLUDED.status,
            reason = EXCLUDED.reason,
            actor_kind = EXCLUDED.actor_kind,
            actor_ref = EXCLUDED.actor_ref,
            granted_at = EXCLUDED.granted_at,
            revoked_at = EXCLUDED.revoked_at,
            updated_at = now(),
            sumber = 'otomatis'
          WHERE CASE WHEN $5 = 'active'
            THEN application_access.status <> 'active' AND application_access.sumber <> 'manual'
            ELSE application_access.status = 'active' END
          RETURNING
            application_access.id,
            (SELECT status FROM sebelum) AS "sebelumnya",
            (SELECT sumber FROM sebelum) AS "sumberSebelumnya"
        `,
        [
          randomUUID(),
          input.identity.issuer,
          input.identity.subject,
          applicationId,
          input.status,
          input.reason,
          input.actor.kind,
          input.actor.ref,
          input.status === "active" ? now : null,
          input.status === "revoked" ? now : null,
        ],
      );
      const row = result.rows[0];
      if (!row) {
        await client.query("ROLLBACK");
        return "dilewati";
      }

      await this.insertAudit(client, {
        actor: input.actor,
        action: input.status === "active" ? "application_access.grant" : "application_access.revoke",
        targetType: "application_access",
        targetRef: makeAccessTargetRef(input.identity, input.applicationKey),
        outcome: "succeeded",
        payload: {
          applicationKey: input.applicationKey,
          reason: input.reason,
          sumber: "otomatis",
          // What the row looked like before, so a rollback can tell an automatic grant apart from
          // an automatic revocation that closed a grant a person had made.
          sebelumnya: row.sebelumnya,
          sumberSebelumnya: row.sumberSebelumnya,
        },
      });
      await client.query("COMMIT");
      return "diterapkan";
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  /** HUB-IMPL-030 §3.3: the two registry flags, with a reason, as their own audited change. */
  async setelPenandaDasar(input: {
    applicationKey: string;
    aksesDasar: boolean;
    cabutSaatKeluar: boolean;
    alasan: string;
    actor: ActorRef;
  }): Promise<ApplicationRecord> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const row = await this.tulisPenandaDasar(client, input);
      await client.query("COMMIT");
      return row;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  /** The flag write and its audit row, inside the caller's transaction. */
  private async tulisPenandaDasar(
    client: PoolClient,
    input: { applicationKey: string; aksesDasar: boolean; cabutSaatKeluar: boolean; alasan: string; actor: ActorRef },
  ): Promise<ApplicationRow> {
    const sebelum = await client.query<{ aksesDasar: boolean; cabutSaatKeluar: boolean }>(
      'SELECT akses_dasar AS "aksesDasar", cabut_saat_keluar AS "cabutSaatKeluar" FROM applications WHERE application_key = $1',
      [input.applicationKey],
    );
    if (!sebelum.rows[0]) throw new UnknownApplicationError(input.applicationKey);
    const result = await client.query<ApplicationRow>(
      `
        UPDATE applications
        SET akses_dasar = $2, cabut_saat_keluar = $3, updated_at = now()
        WHERE application_key = $1
        RETURNING ${APPLICATION_COLUMNS}
      `,
      [input.applicationKey, input.aksesDasar, input.cabutSaatKeluar],
    );
    const row = result.rows[0];
    if (!row) throw new UnknownApplicationError(input.applicationKey);
    await this.insertAudit(client, {
      actor: input.actor,
      action: "application.akses_dasar",
      targetType: "application",
      targetRef: input.applicationKey,
      outcome: "succeeded",
      payload: {
        applicationKey: input.applicationKey,
        reason: input.alasan,
        aksesDasar: String(input.aksesDasar),
        cabutSaatKeluar: String(input.cabutSaatKeluar),
        aksesDasarSebelumnya: String(sebelum.rows[0].aksesDasar),
        cabutSaatKeluarSebelumnya: String(sebelum.rows[0].cabutSaatKeluar),
      },
    });
    return row;
  }

  /** HUB-IMPL-030 §3.5: how many people hold this application only because the reconciler gave it. */
  async hitungOtomatisAktif(applicationKey: string): Promise<number> {
    const result = await this.pool.query<{ jumlah: number | null }>(
      `
        SELECT (
          SELECT count(*)::int FROM application_access aa
          WHERE aa.application_id = a.id AND aa.status = 'active' AND aa.sumber = 'otomatis'
        ) AS "jumlah"
        FROM applications a WHERE a.application_key = $1
      `,
      [applicationKey],
    );
    const row = result.rows[0];
    if (!row) throw new UnknownApplicationError(applicationKey);
    return row.jumlah ?? 0;
  }

  /**
   * HUB-IMPL-030 §3.5: an administrator makes one application stop being a basic one and takes
   * back what the reconciler handed out for it, in a single transaction.
   *
   * Only open rows the reconciler owns are closed. A grant a person made is theirs and stays.
   * The rows keep `sumber = 'otomatis'`, so this is not the sticky hand revocation of §9 B: the
   * day the application is made basic again, the reconciler gives it back by itself.
   *
   * The flag goes off in the same transaction — never before it, so there is no state in which
   * the flag is off and the access still out, and never left on, because the next round would
   * hand everything straight back. The round lock is held for the transaction: a round that read
   * the flag while it was still on has finished writing before this starts, and none starts
   * until this is committed. A round that does not let go in time fails this whole, unchanged.
   */
  async tarikOtomatis(input: {
    applicationKey: string;
    cabutSaatKeluar: boolean;
    alasan: string;
    actor: ActorRef;
  }): Promise<{ application: ApplicationRecord; ditarik: number }> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(`SET LOCAL lock_timeout = '${Math.max(1, Math.trunc(this.tungguKunciMs))}ms'`);
      try {
        await client.query("SELECT pg_advisory_xact_lock($1)", [KUNCI_PUTARAN]);
      } catch (error) {
        // 55P03 lock_not_available: the reconciler is in the middle of a round.
        if ((error as { code?: string }).code === "55P03") throw new PenyelarasSedangBerjalanError();
        throw error;
      }
      const application = await this.tulisPenandaDasar(client, {
        applicationKey: input.applicationKey,
        aksesDasar: false,
        cabutSaatKeluar: input.cabutSaatKeluar,
        alasan: input.alasan,
        actor: input.actor,
      });

      const alasan = `Aplikasi tidak lagi akses dasar; ditarik administrator: ${input.alasan}`;
      const ditarik = await client.query<{ issuer: string; subject: string }>(
        `
          UPDATE application_access SET
            status = 'revoked',
            reason = $2,
            actor_kind = $3,
            actor_ref = $4,
            granted_at = NULL,
            revoked_at = now(),
            updated_at = now()
          WHERE application_id = $1 AND status = 'active' AND sumber = 'otomatis'
          RETURNING identity_issuer AS "issuer", identity_subject AS "subject"
        `,
        [application.id, alasan, input.actor.kind, input.actor.ref],
      );
      for (const row of ditarik.rows) {
        await this.insertAudit(client, {
          actor: input.actor,
          action: "application_access.revoke",
          targetType: "application_access",
          targetRef: makeAccessTargetRef({ issuer: row.issuer, subject: row.subject }, input.applicationKey),
          outcome: "succeeded",
          payload: {
            applicationKey: input.applicationKey,
            reason: alasan,
            sumber: "otomatis",
            sebelumnya: "active",
            sumberSebelumnya: "otomatis",
          },
        });
      }
      // One row for the act itself, also when nobody held the application: "an administrator
      // asked for this, and it touched nobody" is an answer the trail should be able to give.
      // A string, like the flags above: the Admin Center's audit screen passes on strings only.
      await this.insertAudit(client, {
        actor: input.actor,
        action: "application.akses_dasar_tarik",
        targetType: "application",
        targetRef: input.applicationKey,
        outcome: "succeeded",
        payload: { applicationKey: input.applicationKey, reason: input.alasan, ditarik: String(ditarik.rows.length) },
      });
      await client.query("COMMIT");
      return { application, ditarik: ditarik.rows.length };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  private async insertAudit(
    client: PoolClient,
    input: {
      actor: ActorRef;
      action: string;
      targetType: string;
      targetRef: string;
      outcome: AuditRecord["outcome"];
      payload: Record<string, unknown>;
    },
  ): Promise<void> {
    await client.query(
      `
        INSERT INTO platform_audit_events (
          id, actor_kind, actor_ref, action, target_type, target_ref, outcome, payload
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
      `,
      [
        randomUUID(),
        input.actor.kind,
        input.actor.ref,
        input.action,
        input.targetType,
        input.targetRef,
        input.outcome,
        JSON.stringify(input.payload),
      ],
    );
  }
}

export class UnknownApplicationError extends Error {
  constructor(public readonly applicationKey: string) {
    super(`Unknown application: ${applicationKey}`);
    this.name = "UnknownApplicationError";
  }
}

/** HUB-IMPL-030 §3.5: a reconciler round held its lock for longer than the withdrawal waits. */
export class PenyelarasSedangBerjalanError extends Error {
  constructor() {
    super("The basic-access reconciler is in the middle of a round");
    this.name = "PenyelarasSedangBerjalanError";
  }
}

/** HUB-IMPL-030 §3.5: this application's automatic access is never taken back in bulk. */
export class TarikTidakBerlakuError extends Error {
  constructor(public readonly applicationKey: string) {
    super(`Automatic access to ${applicationKey} is not withdrawn in bulk`);
    this.name = "TarikTidakBerlakuError";
  }
}

export function makeAccessTargetRef(identity: IdentityRef, applicationKey: string): string {
  return `${identity.issuer}|${identity.subject}|${applicationKey}`;
}

function toAccessRecord(row: AccessRow): AccessRecord {
  return {
    id: row.id,
    identity: { issuer: row.identityIssuer, subject: row.identitySubject },
    applicationKey: row.applicationKey,
    status: row.status,
    reason: row.reason,
    sumber: row.sumber,
    actor: { kind: row.actorKind, ref: row.actorRef },
    grantedAt: row.grantedAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
    updatedAt: row.updatedAt.toISOString(),
  };
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === "23505";
}
