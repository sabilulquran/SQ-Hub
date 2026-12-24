import type { ActorRef, ApplicationRecord, IdentityRef } from "../application-access/types.js";
import type { ApplicationAccessService } from "../application-access/service.js";
import type { OrganMembershipRecord } from "./repository.js";
import { membershipGrantReason } from "./service.js";

/**
 * ORGAN-IMPL-003 (DRAFT): grants an active Organ Yayasan member every application that publishes a
 * governance summary, plus Portal Organ, when one is missing. Members added before the rule came in
 * chose per application, so some lack them. `apply: false` only reports. It never revokes, and an
 * ended or not-yet-started membership is left alone.
 */
export interface GovernanceAccessBackfillRow {
  membershipId: string;
  applicationKey: string;
  /** `kept_revoked`: someone revoked it on purpose; the backfill leaves that decision alone. */
  outcome: "missing" | "granted" | "failed" | "kept_revoked";
}

export async function backfillGovernanceAccess(deps: {
  memberships: {
    listActive(): Promise<OrganMembershipRecord[]>;
    getEffective(identity: IdentityRef): Promise<OrganMembershipRecord | null>;
  };
  access: Pick<ApplicationAccessService, "listApplications" | "getAccess" | "grant">;
  organKey: string;
}, options: { apply: boolean; actor: ActorRef; reason: string }): Promise<GovernanceAccessBackfillRow[]> {
  const applications = await deps.access.listApplications();
  const wanted: ApplicationRecord[] = applications.filter((application) => application.status === "active" && (
    application.applicationKey === deps.organKey || Boolean(application.governanceSummaryPath && application.governanceAudience)
  ));
  const rows: GovernanceAccessBackfillRow[] = [];
  for (const membership of await deps.memberships.listActive()) {
    const effective = await deps.memberships.getEffective(membership.identity);
    if (!effective || effective.id !== membership.id) continue;
    for (const application of wanted) {
      const current = await deps.access.getAccess(membership.identity, application.applicationKey);
      if (current?.status === "active") continue;
      if (current?.status === "revoked") {
        rows.push({ membershipId: membership.id, applicationKey: application.applicationKey, outcome: "kept_revoked" });
        continue;
      }
      if (!options.apply) {
        rows.push({ membershipId: membership.id, applicationKey: application.applicationKey, outcome: "missing" });
        continue;
      }
      try {
        await deps.access.grant({
          identity: membership.identity, applicationKey: application.applicationKey,
          reason: membershipGrantReason(options.reason, application.applicationKey === deps.organKey), actor: options.actor,
        });
        rows.push({ membershipId: membership.id, applicationKey: application.applicationKey, outcome: "granted" });
      } catch {
        rows.push({ membershipId: membership.id, applicationKey: application.applicationKey, outcome: "failed" });
      }
    }
  }
  return rows;
}
