import { describe, expect, it } from "vitest";

import { buildApp } from "../src/app.js";
import { MachineAuthError } from "../src/modules/application-access/machine-auth.js";
import { backfillGovernanceAccess } from "../src/modules/organ-membership/backfill.js";

// ORGAN-IMPL-003: POST /internal/v1/organ-membership/check, the fact an application asks.
const URL_PATH = "/internal/v1/organ-membership/check";
const identity = { issuer: "https://login.example.test/realms/sq-staff", subject: "organ-subject-001" };

function appWith(fact: (identity: { issuer: string; subject: string }) => Promise<{ organ: string } | null>, verify?: (token: string) => Promise<{ clientId: string }>) {
  return buildApp({
    accessService: { checkAccess: async () => ({ allowed: true, applicationKey: "hcis", decision: "active_grant" }) },
    verifyMachineToken: verify ?? (async () => ({ clientId: "hcis-api" })),
    organMembershipFact: fact,
  });
}

async function post(app: ReturnType<typeof buildApp>, payload: unknown, authorization: string | null = "Bearer allowed") {
  const response = await app.inject({
    method: "POST", url: URL_PATH, ...(authorization ? { headers: { authorization } } : {}), payload: payload as Record<string, unknown>,
  });
  await app.close();
  return response;
}

describe("POST /internal/v1/organ-membership/check", () => {
  it("answers a member with the organ, and never caches", async () => {
    const asked: unknown[] = [];
    const response = await post(appWith(async (who) => { asked.push(who); return { organ: "pembina" }; }), { identity });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ member: true, organ: "pembina" });
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(asked).toEqual([identity]);
  });

  it("answers a non-member plainly", async () => {
    const response = await post(appWith(async () => null), { identity });
    expect(response.json()).toEqual({ member: false, organ: null });
  });

  it("requires a machine token and refuses a client that is not allowed", async () => {
    let asked = false;
    const fact = async () => { asked = true; return { organ: "pembina" }; };
    expect((await post(appWith(fact), { identity }, null)).statusCode).toBe(401);
    const refused = await post(appWith(fact, async () => { throw new MachineAuthError("FORBIDDEN_CLIENT", "client not allowed"); }), { identity });
    expect(refused.statusCode).toBe(403);
    expect(asked).toBe(false);
  });

  it("rejects an extra key or a missing subject without echoing the values", async () => {
    const extra = await post(appWith(async () => null), { identity, applicationKey: "hcis" });
    expect(extra.statusCode).toBe(400);
    const missing = await post(appWith(async () => null), { identity: { issuer: identity.issuer } });
    expect(missing.statusCode).toBe(400);
    expect(missing.body).not.toContain(identity.issuer);
  });

  it("does not exist where the source is not configured", async () => {
    const app = buildApp({
      accessService: { checkAccess: async () => ({ allowed: true, applicationKey: "hcis", decision: "active_grant" }) },
      verifyMachineToken: async () => ({ clientId: "hcis-api" }),
    });
    expect((await post(app, { identity })).statusCode).toBe(404);
  });
});

describe("ORGAN-IMPL-003 backfill of governance access", () => {
  const apps = [
    { applicationKey: "organ", status: "active", governanceSummaryPath: null, governanceAudience: null },
    { applicationKey: "hcis", status: "active", governanceSummaryPath: "/governance/summary", governanceAudience: "hcis" },
    { applicationKey: "aset-sq", status: "active", governanceSummaryPath: "/s", governanceAudience: "aset-sq" },
    { applicationKey: "kerja-sq", status: "active", governanceSummaryPath: null, governanceAudience: null },
    { applicationKey: "lama", status: "inactive", governanceSummaryPath: "/s", governanceAudience: "lama" },
  ];
  const member = (id: string, subject: string) => ({ id, identity: { issuer: "i", subject } });

  function deps(granted: Set<string>, effective: Set<string>, fail = false, revoked = new Set<string>()) {
    const grants: string[] = [];
    const reasons: string[] = [];
    return {
      grants,
      reasons,
      deps: {
        memberships: {
          listActive: async () => [member("m1", "s1"), member("m2", "s2")] as never,
          getEffective: async (who: { subject: string }) => (effective.has(who.subject) ? member(who.subject === "s1" ? "m1" : "m2", who.subject) : null) as never,
        },
        access: {
          listApplications: async () => apps as never,
          getAccess: async (who: { subject: string }, key: string) => (
            granted.has(`${who.subject}:${key}`) ? { status: "active" } : revoked.has(`${who.subject}:${key}`) ? { status: "revoked" } : null
          ) as never,
          grant: async (input: { identity: { subject: string }; applicationKey: string }) => {
            if (fail) throw new Error("synthetic");
            grants.push(`${input.identity.subject}:${input.applicationKey}`);
            reasons.push(`${input.applicationKey}:${(input as { reason: string }).reason}`);
            return {} as never;
          },
        },
        organKey: "organ",
      },
    };
  }
  const options = { actor: { kind: "system" as const, ref: "system:organ-access-backfill" }, reason: "sintetis" };

  it("reports what an effective member lacks without granting it, and skips one not effective today", async () => {
    const { deps: d, grants } = deps(new Set(["s1:organ", "s1:hcis"]), new Set(["s1"]));
    const rows = await backfillGovernanceAccess(d, { ...options, apply: false });
    expect(rows).toEqual([{ membershipId: "m1", applicationKey: "aset-sq", outcome: "missing" }]);
    expect(grants).toEqual([]);
  });

  it("grants on apply, and reports a failed grant instead of stopping", async () => {
    const { deps: d, grants } = deps(new Set(["s1:organ"]), new Set(["s1", "s2"]));
    const rows = await backfillGovernanceAccess(d, { ...options, apply: true });
    expect(grants).toEqual(["s1:hcis", "s1:aset-sq", "s2:organ", "s2:hcis", "s2:aset-sq"]);
    expect(rows.every((row) => row.outcome === "granted")).toBe(true);
    const failing = deps(new Set(), new Set(["s1"]), true);
    expect((await backfillGovernanceAccess(failing.deps, { ...options, apply: true })).map((row) => row.outcome)).toEqual(["failed", "failed", "failed"]);
  });

  it("leaves an access someone revoked on purpose, and marks what it grants", async () => {
    const { deps: d, grants, reasons } = deps(new Set(["s1:organ"]), new Set(["s1"]), false, new Set(["s1:hcis"]));
    const rows = await backfillGovernanceAccess(d, { ...options, apply: true });
    expect(rows).toEqual([
      { membershipId: "m1", applicationKey: "hcis", outcome: "kept_revoked" },
      { membershipId: "m1", applicationKey: "aset-sq", outcome: "granted" },
    ]);
    expect(grants).toEqual(["s1:aset-sq"]);
    expect(reasons).toEqual(["aset-sq:sintetis [ikut keanggotaan organ]"]);
  });
});
