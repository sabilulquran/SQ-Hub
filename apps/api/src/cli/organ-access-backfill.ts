import { loadFoundationConfig } from "../config.js";
import { createPool } from "../db/pool.js";
import { PgApplicationAccessRepository } from "../modules/application-access/repository.js";
import { ApplicationAccessService } from "../modules/application-access/service.js";
import { backfillGovernanceAccess } from "../modules/organ-membership/backfill.js";
import { PgOrganMembershipRepository } from "../modules/organ-membership/repository.js";

/**
 * ORGAN-IMPL-003: `npm run organ:access-backfill` reports; `-- --apply` grants. Prints membership ids
 * and application keys only, never a person's name, address or number.
 * Rollback: revoke the rows printed as granted (actor system:organ-access-backfill in the audit).
 */
const config = loadFoundationConfig();
const pool = createPool(config.databaseUrl);
const apply = process.argv.includes("--apply");
try {
  const rows = await backfillGovernanceAccess({
    memberships: new PgOrganMembershipRepository(pool),
    access: new ApplicationAccessService(new PgApplicationAccessRepository(pool)),
    organKey: process.env.ORGAN_APPLICATION_KEY?.trim() || "organ",
  }, {
    apply,
    actor: { kind: "system", ref: "system:organ-access-backfill" },
    reason: "ORGAN-IMPL-003: akses ringkasan tata kelola untuk anggota organ aktif",
  });
  console.log(JSON.stringify({ mode: apply ? "apply" : "dry-run", rows }, null, 2));
  if (rows.some((row) => row.outcome === "failed")) process.exitCode = 1;
} finally {
  await pool.end();
}
