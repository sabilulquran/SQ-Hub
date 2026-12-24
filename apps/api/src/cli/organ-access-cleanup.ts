import { loadFoundationConfig } from "../config.js";
import { createPool } from "../db/pool.js";
import { PgApplicationAccessRepository } from "../modules/application-access/repository.js";
import { ApplicationAccessService } from "../modules/application-access/service.js";
import { cleanupMembershipGrants } from "../modules/organ-membership/access-cleanup.js";
import { MEMBERSHIP_GRANT_MARK } from "../modules/organ-membership/service.js";

/**
 * ORGAN-IMPL-003 rev. 2: `npm run organ:access-cleanup` reports; `-- --apply` revokes. Prints the
 * first eight characters of a subject and application keys only, never a name, address or number.
 * Rollback: grant the rows printed as revoked again (actor system:organ-access-cleanup in the audit).
 */
const config = loadFoundationConfig();
const pool = createPool(config.databaseUrl);
const apply = process.argv.includes("--apply");
const access = new ApplicationAccessService(new PgApplicationAccessRepository(pool));
try {
  const rows = await cleanupMembershipGrants({
    listMarked: async () => {
      const result = await pool.query<{ issuer: string; subject: string; applicationKey: string }>(
        `SELECT x.identity_issuer AS issuer, x.identity_subject AS subject, a.application_key AS "applicationKey"
           FROM application_access x JOIN applications a ON a.id = x.application_id
          WHERE x.status = 'active' AND strpos(coalesce(x.reason, ''), $1) > 0
          ORDER BY x.identity_subject, a.application_key`,
        [MEMBERSHIP_GRANT_MARK],
      );
      return result.rows.map((row) => ({ identity: { issuer: row.issuer, subject: row.subject }, applicationKey: row.applicationKey }));
    },
    revoke: (input) => access.revoke(input),
    organKey: process.env.ORGAN_APPLICATION_KEY?.trim() || "organ",
  }, {
    apply,
    actor: { kind: "system", ref: "system:organ-access-cleanup" },
    reason: "ORGAN-IMPL-003 rev. 2: keanggotaan organ tidak memberi akses memakai aplikasi",
  });
  console.log(JSON.stringify({ mode: apply ? "apply" : "dry-run", rows }, null, 2));
  if (rows.some((row) => row.outcome === "failed")) process.exitCode = 1;
} finally {
  await pool.end();
}
