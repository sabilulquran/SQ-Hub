import type { ActorRef, IdentityRef } from "../application-access/types.js";

/**
 * ORGAN-IMPL-003 rev. 2 (DRAFT): for a few hours on 24 Dec 2026 adding an organ member also granted
 * it Application Access to every application that publishes a report, marked in the grant's reason.
 * Application Access means "may use the application as staff", which a membership never gives, so
 * those marked grants are revoked. Unmarked access (an employee's own) and Portal Organ are never
 * touched. `apply: false` only reports.
 */
export interface MarkedGrant {
  identity: IdentityRef;
  applicationKey: string;
}

export interface AccessCleanupRow {
  /** First eight characters of the subject: enough to find the row, not enough to name anyone. */
  subject: string;
  applicationKey: string;
  outcome: "marked" | "revoked" | "failed";
}

export async function cleanupMembershipGrants(
  deps: {
    listMarked(): Promise<MarkedGrant[]>;
    revoke(input: { identity: IdentityRef; applicationKey: string; reason: string; actor: ActorRef }): Promise<unknown>;
    organKey: string;
  },
  options: { apply: boolean; actor: ActorRef; reason: string },
): Promise<AccessCleanupRow[]> {
  const rows: AccessCleanupRow[] = [];
  for (const grant of await deps.listMarked()) {
    if (grant.applicationKey === deps.organKey) continue;
    const subject = grant.identity.subject.slice(0, 8);
    if (!options.apply) {
      rows.push({ subject, applicationKey: grant.applicationKey, outcome: "marked" });
      continue;
    }
    try {
      await deps.revoke({ identity: grant.identity, applicationKey: grant.applicationKey, reason: options.reason, actor: options.actor });
      rows.push({ subject, applicationKey: grant.applicationKey, outcome: "revoked" });
    } catch {
      rows.push({ subject, applicationKey: grant.applicationKey, outcome: "failed" });
    }
  }
  return rows;
}
