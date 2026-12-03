import { randomUUID } from "node:crypto";

import type { Pool, PoolClient } from "pg";

import type {
  AccessDecision,
  AccessRecord,
  AccessStatus,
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
  machine_client_id AS "machineClientId"
`;

interface AccessRow {
  id: string;
  identityIssuer: string;
  identitySubject: string;
  applicationKey: string;
  status: AccessStatus;
  reason: string | null;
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
  listAudit(targetRef?: string, limit?: number, offset?: number, search?: string): Promise<AuditRecord[]>;
  countAudit(search?: string): Promise<number>;
}

/** Largest audit page; the repository accepts one more row so callers can look ahead for "is there more". */
export const AUDIT_PAGE_MAX = 200;
/** Deepest audit offset accepted (keeps OFFSET scans bounded). */
export const AUDIT_OFFSET_MAX = 1_000_000;
/** Longest audit search text accepted. */
export const AUDIT_SEARCH_MAX = 120;

/**
 * The only payload keys the admin audit view may show, and therefore the only payload keys its search may read.
 * A key is shown (and searched) only when its value is a string. target_ref and every other payload key stay
 * server-side: searching them would let a search reveal what the browser never receives.
 */
export const AUDIT_BROWSER_PAYLOAD_KEYS: readonly string[] = [
  "applicationKey",
  "reason",
  "status",
  "canonicalUrl",
  "governanceSummaryPath",
  "governanceAudience",
  "kind",
  "whatsappCapable",
  "machineClientId",
  "organ",
  "positionLabel",
  "termStart",
  "termEnd",
  "provisioningPath",
  // HUB-IMPL-023: HCIS role changes carried by the Hub. Ids only; never a token.
  "requestId",
  "roleId",
  "scopeType",
  "assignmentId",
  "accountId",
  "hcisCode",
];

/** LIKE treats `%`, `_` and the escape character as patterns; a search for them means them literally. */
function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/**
 * WHERE clause for the audit list and count. The search matches, case-insensitively, only fields the browser
 * receives: action, target type, outcome, actor kind/ref, the ISO occurred_at text, and the string values of
 * AUDIT_BROWSER_PAYLOAD_KEYS (values only, never key names).
 */
function auditFilter(targetRef: string | undefined, search: string | undefined) {
  const clauses: string[] = [];
  const params: unknown[] = [];
  if (targetRef) {
    params.push(targetRef);
    clauses.push(`target_ref = $${params.length}`);
  }
  const needle = search?.trim();
  if (needle) {
    params.push(`%${escapeLikePattern(needle)}%`);
    const pattern = `$${params.length}`;
    params.push([...AUDIT_BROWSER_PAYLOAD_KEYS]);
    const keys = `$${params.length}::text[]`;
    clauses.push(`(
      action ILIKE ${pattern} ESCAPE '\\'
      OR target_type ILIKE ${pattern} ESCAPE '\\'
      OR outcome ILIKE ${pattern} ESCAPE '\\'
      OR actor_kind ILIKE ${pattern} ESCAPE '\\'
      OR actor_ref ILIKE ${pattern} ESCAPE '\\'
      OR to_char(occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') ILIKE ${pattern} ESCAPE '\\'
      OR EXISTS (
        SELECT 1
        FROM jsonb_each(CASE WHEN jsonb_typeof(payload) = 'object' THEN payload ELSE '{}'::jsonb END) AS kv(key, value)
        WHERE kv.key = ANY(${keys})
          AND jsonb_typeof(kv.value) = 'string'
          AND (kv.value #>> '{}') ILIKE ${pattern} ESCAPE '\\'
      )
    )`);
  }
  return { where: clauses.length ? `WHERE ${clauses.join(" AND ")}` : "", params };
}

export class PgApplicationAccessRepository implements ApplicationAccessRepository {
  constructor(private readonly pool: Pool) {}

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
            updated_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now())
          ON CONFLICT (identity_issuer, identity_subject, application_id) DO UPDATE SET
            status = EXCLUDED.status,
            reason = EXCLUDED.reason,
            actor_kind = EXCLUDED.actor_kind,
            actor_ref = EXCLUDED.actor_ref,
            granted_at = EXCLUDED.granted_at,
            revoked_at = EXCLUDED.revoked_at,
            updated_at = now()
          RETURNING
            id,
            identity_issuer AS "identityIssuer",
            identity_subject AS "identitySubject",
            $11::text AS "applicationKey",
            status,
            reason,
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

  async listAudit(targetRef?: string, limit = 50, offset = 0, search?: string): Promise<AuditRecord[]> {
    const safeLimit = Math.max(1, Math.min(limit, AUDIT_PAGE_MAX + 1));
    const safeOffset = Math.max(0, Math.min(Math.trunc(offset), AUDIT_OFFSET_MAX));
    const filter = auditFilter(targetRef, search);
    const next = filter.params.length;
    // id breaks ties between events written in the same instant, so pages never repeat or skip a row.
    const result = await this.pool.query<AuditRow>(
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
        ${filter.where}
        ORDER BY occurred_at DESC, id DESC
        LIMIT $${next + 1} OFFSET $${next + 2}
      `,
      [...filter.params, safeLimit, safeOffset],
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

  async countAudit(search?: string): Promise<number> {
    const filter = auditFilter(undefined, search);
    const result = await this.pool.query<{ total: string }>(
      `SELECT count(*)::text AS total FROM platform_audit_events ${filter.where}`,
      filter.params,
    );
    return Number(result.rows[0]?.total ?? 0);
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
    actor: { kind: row.actorKind, ref: row.actorRef },
    grantedAt: row.grantedAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
    updatedAt: row.updatedAt.toISOString(),
  };
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === "23505";
}
