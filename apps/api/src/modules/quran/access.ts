import type { Pool } from "pg";

/**
 * QURAN-IMPL-001 §8.3. Two gates, in this order:
 *
 * 1. Application Access for `al-quran` — every signed-in identity needs it, and a check that
 *    cannot be read is a 403, never a pass (fail-closed, AGENTS.md §5).
 * 2. `quran_admins` — only for `/admin/quran/*`. Being an admin is not a way around gate 1.
 *
 * There is no role table beyond this in R1: a reader is anyone with the application, and the
 * scoreboard units of §9 are data, not roles.
 */
export async function isQuranAdmin(pool: Pool, identity: { issuer: string; subject: string }): Promise<boolean> {
  const result = await pool.query(
    "SELECT 1 FROM quran_admins WHERE identity_issuer = $1 AND identity_subject = $2 AND revoked_at IS NULL",
    [identity.issuer.replace(/\/$/, ""), identity.subject],
  );
  return (result.rowCount ?? 0) > 0;
}

export interface QuranAdminRow {
  id: string;
  issuer: string;
  sub: string;
  granted_by: string;
  alasan: string;
  granted_at: string;
  revoked_at: string | null;
}

export async function listQuranAdmins(pool: Pool): Promise<QuranAdminRow[]> {
  const result = await pool.query<QuranAdminRow>(
    `SELECT id, identity_issuer AS issuer, identity_subject AS sub, granted_by, alasan, granted_at, revoked_at
     FROM quran_admins ORDER BY granted_at`,
  );
  return result.rows;
}
