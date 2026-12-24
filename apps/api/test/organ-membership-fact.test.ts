import { describe, expect, it } from "vitest";

import { buildApp } from "../src/app.js";
import { MachineAuthError } from "../src/modules/application-access/machine-auth.js";
import { cleanupMembershipGrants } from "../src/modules/organ-membership/access-cleanup.js";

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

describe("ORGAN-IMPL-003 rev. 2 cleanup of grants made with a membership", () => {
  const options = { actor: { kind: "system" as const, ref: "system:organ-access-cleanup" }, reason: "sintetis" };
  const issuer = "https://id.example.test/realms/sq";
  const marked = [
    { identity: { issuer, subject: "3e3cd2ca-aaaa" }, applicationKey: "hcis" },
    { identity: { issuer, subject: "3e3cd2ca-aaaa" }, applicationKey: "organ" },
    { identity: { issuer, subject: "77777777-bbbb" }, applicationKey: "aset-sq" },
  ];

  it("only reports without --apply, never touches Portal Organ, and prints no full subject", async () => {
    const revoked: string[] = [];
    const rows = await cleanupMembershipGrants({
      listMarked: async () => marked,
      revoke: async (input) => { revoked.push(input.applicationKey); },
      organKey: "organ",
    }, { ...options, apply: false });
    expect(rows).toEqual([
      { subject: "3e3cd2ca", applicationKey: "hcis", outcome: "marked" },
      { subject: "77777777", applicationKey: "aset-sq", outcome: "marked" },
    ]);
    expect(revoked).toEqual([]);
  });

  it("revokes with --apply and reports a failure per row", async () => {
    const revoked: string[] = [];
    const rows = await cleanupMembershipGrants({
      listMarked: async () => marked,
      revoke: async (input) => {
        if (input.applicationKey === "aset-sq") throw new Error("synthetic outage");
        revoked.push(`${input.identity.subject}:${input.applicationKey}:${input.actor.ref}`);
      },
      organKey: "organ",
    }, { ...options, apply: true });
    expect(rows.map((row) => `${row.applicationKey}:${row.outcome}`)).toEqual(["hcis:revoked", "aset-sq:failed"]);
    expect(revoked).toEqual(["3e3cd2ca-aaaa:hcis:system:organ-access-cleanup"]);
  });
});
