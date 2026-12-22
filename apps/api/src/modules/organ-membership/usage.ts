import type { Pool } from "pg";

import type { IdentityRef } from "../application-access/types.js";
import { actorDigest } from "../organ-decisions/service.js";

/**
 * ORGAN-IMPL-002 §6: whether a person ever used Portal Organ — a portal session (Hub keeps every
 * session row, revoked or expired) or a decision event, keyed as the portal keys it. Without the
 * portal's configuration the decision pseudonym cannot be computed, so the answer is unknown and
 * nothing is deleted (§6 fails closed).
 */
export class PgOrganPortalUsage {
  constructor(
    private readonly pool: Pool,
    private readonly portal: { clientId: string; digestKey: string } | null,
  ) {}

  async everUsedPortal(identity: IdentityRef): Promise<boolean> {
    if (!this.portal) throw new Error("ORGAN_PORTAL_NOT_CONFIGURED");
    const result = await this.pool.query<{ used: boolean }>(
      `SELECT (
         EXISTS (
           SELECT 1 FROM hub_sessions
            WHERE identity_issuer = $1 AND identity_subject = $2 AND client_id = $3
         )
         OR EXISTS (SELECT 1 FROM organ_decision_events WHERE actor_digest = $4)
       ) AS used`,
      [identity.issuer, identity.subject, this.portal.clientId, actorDigest(identity, this.portal.digestKey)],
    );
    return result.rows[0]?.used === true;
  }
}
