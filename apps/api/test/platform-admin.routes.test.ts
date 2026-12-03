import { describe, expect, it } from "vitest";

import { buildApp } from "../src/app.js";
import { MachineClientInUseError } from "../src/modules/application-access/repository.js";
import type { ApplicationAccessService } from "../src/modules/application-access/service.js";
import { HubAuthError, type HubAuthRuntime } from "../src/modules/hub-auth/service.js";
import type { IdentityDirectory } from "../src/modules/identity-directory/client.js";
import { PlatformAdminAuthorizationError } from "../src/modules/platform-admin/service.js";

const hubOrigin = "https://hub-staging.example.test";
const session = {
  sessionId: "session-admin-routes-001",
  issuer: "https://login.example.test/realms/staff",
  subject: "opaque-platform-admin",
  displayName: "Synthetic Platform Admin",
  username: "19870099",
  email: "platform-admin@example.test",
  emailVerified: true,
  accountRefreshTokenCiphertext: null,
  createdAt: new Date("2026-08-31T01:00:00Z"),
  expiresAt: new Date("2026-08-31T12:00:00Z"),
};

const staffIdentity = {
  identity: {
    issuer: "https://login.example.test/realms/staff",
    subject: "opaque-staff-subject",
  },
  username: "19870001",
  email: "synthetic@example.test",
  emailVerified: true,
  displayName: "Synthetic Staff",
  enabled: true,
  security: { totpConfigured: true, recoveryCodesConfigured: null },
};

function fakeHub(overrides: Partial<HubAuthRuntime> = {}): HubAuthRuntime {
  return {
    beginLogin: async () => ({
      authorizationUrl: new URL("https://login.example.test/authorize"),
      setCookie: "sq_hub_oidc_tx=opaque",
    }),
    completeLogin: async () => ({ setCookies: [], returnPath: "/" }),
    getWorkspace: async () => ({
      user: { displayName: session.displayName, initials: "SP" },
      applications: [],
      capabilities: { platformAdministration: true },
    }),
    getSession: async () => session,
    getAccountAccess: async () => {
      throw new HubAuthError(428, "ACCOUNT_REAUTH_REQUIRED", "not needed in admin tests");
    },
    logout: async () => ({ clearCookie: "sq_hub_session=", logoutUrl: null }),
    clearTransactionCookie: () => "sq_hub_oidc_tx=",
    ...overrides,
  };
}

function fakeDirectory(): IdentityDirectory {
  return {
    issuer: staffIdentity.identity.issuer,
    search: async () => [staffIdentity],
    inspect: async (subject) => (subject === staffIdentity.identity.subject ? staffIdentity : null),
  };
}

function makeApp(input: {
  hubAuth?: HubAuthRuntime;
  authorize?: () => Promise<void>;
  upsertApplication?: ApplicationAccessService["upsertApplication"];
  listAudit?: ApplicationAccessService["listAudit"];
  countAudit?: ApplicationAccessService["countAudit"];
}) {
  const applications = [
    {
      id: "app-001",
      applicationKey: "hcis",
      name: "HCIS",
      canonicalUrl: "https://hcis-staging.example.test",
      status: "active" as const,
    },
  ];
  return buildApp({
    accessService: {
      checkAccess: async () => ({
        allowed: true,
        applicationKey: "hcis",
        decision: "active_grant",
      }),
    },
    verifyMachineToken: async () => ({ clientId: "hcis-api-staging" }),
    hubAuth: input.hubAuth ?? fakeHub(),
    hubRedirectUri: `${hubOrigin}/auth/callback`,
    hubAccountIssuer: session.issuer,
    adminAllowedOrigin: hubOrigin,
    platformAdmin: {
      authorize: input.authorize ?? (async () => undefined),
    },
    adminApplicationRegistry: {
      listApplications: async () => applications,
      upsertApplication:
        input.upsertApplication ??
        (async (payload) => ({
          id: "app-created",
          applicationKey: payload.applicationKey,
          name: payload.name,
          canonicalUrl: payload.canonicalUrl,
          status: payload.status,
          governanceSummaryPath: null,
          governanceAudience: null,
          governanceOrder: 0,
          decisionPath: null,
          decisionAudience: null,
          kind: payload.kind ?? "modul",
          whatsappCapable: payload.whatsapp?.capable ?? false,
          machineClientId: payload.whatsapp?.machineClientId ?? null,
        })),
    },
    adminApplicationAccess: {
      listApplications: async () => applications,
      getAccess: async () => null,
      grant: async (payload) => ({
        id: "access-001",
        identity: payload.identity,
        applicationKey: payload.applicationKey,
        status: "active" as const,
        reason: payload.reason ?? null,
        actor: payload.actor,
        grantedAt: "2026-09-02T10:00:00.000Z",
        revokedAt: null,
        updatedAt: "2026-09-02T10:00:00.000Z",
      }),
      revoke: async (payload) => ({
        id: "access-001",
        identity: payload.identity,
        applicationKey: payload.applicationKey,
        status: "revoked" as const,
        reason: payload.reason ?? null,
        actor: payload.actor,
        grantedAt: null,
        revokedAt: "2026-09-02T10:05:00.000Z",
        updatedAt: "2026-09-02T10:05:00.000Z",
      }),
      listAudit:
        input.listAudit ??
        (async () => [
          {
            id: "audit-001",
            actor: { kind: "human" as const, ref: "staff:safe-hash" },
            action: "application_access.grant",
            targetType: "application_access",
            targetRef: "https://login.example.test/realms/staff|opaque-staff-subject|hcis",
            outcome: "succeeded" as const,
            payload: { applicationKey: "hcis", reason: "UAT" },
            occurredAt: "2026-09-02T10:00:00.000Z",
          },
        ]),
      ...(input.countAudit ? { countAudit: input.countAudit } : {}),
    },
    identityDirectory: fakeDirectory(),
  });
}

const mutationHeaders = {
  cookie: "sq_hub_session=opaque",
  "content-type": "application/json",
  origin: hubOrigin,
};

describe("SQ Admin Center routes", () => {
  it("requires an authenticated Hub session", async () => {
    const app = makeApp({
      hubAuth: fakeHub({
        getSession: async () => {
          throw new HubAuthError(401, "UNAUTHENTICATED", "missing");
        },
      }),
    });
    const response = await app.inject({ method: "GET", url: "/admin/context" });
    await app.close();

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ error: "UNAUTHENTICATED" });
  });

  it("denies ordinary and stale privileged sessions without admin data", async () => {
    for (const code of ["ADMIN_FORBIDDEN", "ADMIN_REAUTH_REQUIRED"] as const) {
      const app = makeApp({
        authorize: async () => {
          throw new PlatformAdminAuthorizationError(code);
        },
      });
      const response = await app.inject({
        method: "GET",
        url: "/admin/applications",
        headers: { cookie: "sq_hub_session=opaque" },
      });
      await app.close();

      expect(response.statusCode).toBe(403);
      expect(response.json()).toEqual({ error: code });
      expect(response.body).not.toContain("HCIS");
    }
  });

  it("returns browser-safe admin context and registry fields", async () => {
    const app = makeApp({});
    const context = await app.inject({
      method: "GET",
      url: "/admin/context",
      headers: { cookie: "sq_hub_session=opaque" },
    });
    const applications = await app.inject({
      method: "GET",
      url: "/admin/applications",
      headers: { cookie: "sq_hub_session=opaque" },
    });
    await app.close();

    expect(context.statusCode).toBe(200);
    expect(context.json()).toEqual({
      authorized: true,
      displayName: "Synthetic Platform Admin",
      capabilities: {
        platformAdministration: true,
        applicationAccessAdministration: true,
        hcisRoleAdministration: false,
        platformAdministrators: false,
      },
    });
    expect(context.body).not.toContain("opaque-platform-admin");

    expect(applications.statusCode).toBe(200);
    expect(applications.json()).toEqual({
      applications: [
        {
          key: "hcis",
          name: "HCIS",
          canonicalUrl: "https://hcis-staging.example.test",
          status: "active",
          governanceSummaryPath: null,
          governanceAudience: null,
          governanceOrder: 0,
          decisionPath: null,
          decisionAudience: null,
          kind: "modul",
          whatsappCapable: false,
          machineClientId: null,
        },
      ],
    });
    expect(applications.body).not.toContain("app-001");
  });

  it("bounds staff lookup and returns only safe readiness metadata", async () => {
    const app = makeApp({});
    const response = await app.inject({
      method: "GET",
      url: "/admin/staff?q=synthetic",
      headers: { cookie: "sq_hub_session=opaque" },
    });
    await app.close();

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      staff: [
        {
          subject: "opaque-staff-subject",
          username: "19870001",
          email: "synthetic@example.test",
          emailVerified: true,
          displayName: "Synthetic Staff",
          enabled: true,
          security: { totpConfigured: true, recoveryCodesConfigured: null },
        },
      ],
    });
    expect(response.body).not.toContain("client_secret");
  });

  it("derives the mutation actor server-side and rejects browser actor/domain-role fields", async () => {
    const app = makeApp({});
    const rejected = await app.inject({
      method: "POST",
      url: "/admin/application-access/grant",
      headers: mutationHeaders,
      payload: {
        subject: "opaque-staff-subject",
        applicationKey: "hcis",
        reason: "Synthetic UAT",
        actor: { kind: "human", ref: "forged" },
        role: "SUPER_ADMIN",
      },
    });
    expect(rejected.statusCode).toBe(400);

    const accepted = await app.inject({
      method: "POST",
      url: "/admin/application-access/grant",
      headers: mutationHeaders,
      payload: {
        subject: "opaque-staff-subject",
        applicationKey: "hcis",
        reason: "Synthetic UAT",
      },
    });
    await app.close();

    expect(accepted.statusCode).toBe(200);
    expect(accepted.json().access.status).toBe("active");
    expect(accepted.body).not.toContain("opaque-platform-admin");
    expect(accepted.body).not.toContain("forged");
  });

  it("requires a reason for browser grant/revoke mutations", async () => {
    const app = makeApp({});
    const response = await app.inject({
      method: "POST",
      url: "/admin/application-access/revoke",
      headers: mutationHeaders,
      payload: { subject: "opaque-staff-subject", applicationKey: "hcis", reason: "" },
    });
    await app.close();

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "INVALID_REQUEST" });
  });

  it("rejects privileged mutations from a sibling or missing origin", async () => {
    const app = makeApp({});
    for (const origin of ["https://hcis-staging.example.test", undefined]) {
      const response = await app.inject({
        method: "POST",
        url: "/admin/application-access/grant",
        headers: {
          cookie: "sq_hub_session=opaque",
          "content-type": "application/json",
          ...(origin ? { origin } : {}),
        },
        payload: {
          subject: "opaque-staff-subject",
          applicationKey: "hcis",
          reason: "Synthetic UAT",
        },
      });
      expect(response.statusCode).toBe(403);
      expect(response.json()).toEqual({ error: "ADMIN_ORIGIN_FORBIDDEN" });
    }
    await app.close();
  });

  it("sanitizes raw access target references from audit responses", async () => {
    const app = makeApp({});
    const response = await app.inject({
      method: "GET",
      url: "/admin/audit?q=hcis",
      headers: { cookie: "sq_hub_session=opaque" },
    });
    await app.close();

    expect(response.statusCode).toBe(200);
    expect(response.body).not.toContain("opaque-staff-subject");
    expect(response.body).not.toContain("targetRef");
    expect(response.json().audit[0].payload).toEqual({ applicationKey: "hcis", reason: "UAT" });
  });

  describe("audit pages", () => {
    // 250 synthetic events, newest first, so offset/limit can be checked against a known order.
    const events = Array.from({ length: 250 }, (_, index) => ({
      id: `audit-${String(index).padStart(3, "0")}`,
      actor: { kind: "human" as const, ref: "staff:safe-hash" },
      action: index % 2 === 0 ? "application_access.grant" : "application_access.revoke",
      targetType: "application_access",
      targetRef: `https://login.example.test/realms/staff|opaque-${index}|hcis`,
      outcome: "succeeded" as const,
      payload: { applicationKey: "hcis", reason: `UAT ${index}` },
      occurredAt: new Date(Date.UTC(2026, 8, 2, 10, 0, 0) - index * 1000).toISOString(),
    }));
    // Mirrors the repository's SQL search: browser-visible values only, never targetRef or payload key names.
    const matches = (event: (typeof events)[number], search?: string) => {
      if (!search) return true;
      const needle = search.toLowerCase();
      const visible = [event.action, event.targetType, event.outcome, event.actor.kind, event.actor.ref, event.occurredAt,
        ...Object.values(event.payload)];
      return visible.some((value) => value.toLowerCase().includes(needle));
    };
    function pagedApp(withCount = true) {
      const calls: Array<{ limit?: number; offset?: number; search?: string }> = [];
      const counts: Array<string | undefined> = [];
      const app = makeApp({
        listAudit: async (_target, limit = 50, offset = 0, search) => {
          calls.push(search === undefined ? { limit, offset } : { limit, offset, search });
          return events.filter((event) => matches(event, search)).slice(offset, offset + limit);
        },
        ...(withCount
          ? {
              countAudit: async (search?: string) => {
                counts.push(search);
                return events.filter((event) => matches(event, search)).length;
              },
            }
          : {}),
      });
      return { app, calls, counts };
    }
    const get = (app: ReturnType<typeof makeApp>, url: string) =>
      app.inject({ method: "GET", url, headers: { cookie: "sq_hub_session=opaque" } });

    it("keeps the old first page: 100 newest, plus a look-ahead row that is never returned", async () => {
      const { app, calls } = pagedApp();
      const response = await get(app, "/admin/audit");
      await app.close();

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(calls).toEqual([{ limit: 101, offset: 0 }]);
      expect(body.audit).toHaveLength(100);
      expect(body.audit[0].id).toBe("audit-000");
      expect(body.audit[99].id).toBe("audit-099");
      expect(body.page).toEqual({ offset: 0, limit: 100, count: 100, hasMore: true, total: 250 });
    });

    it("pages back with offset and says when the oldest page is reached", async () => {
      const { app } = pagedApp();
      const second = (await get(app, "/admin/audit?limit=100&offset=100")).json();
      const last = (await get(app, "/admin/audit?limit=100&offset=200")).json();
      const past = (await get(app, "/admin/audit?limit=100&offset=300")).json();
      await app.close();

      expect(second.audit.map((record: { id: string }) => record.id)).toEqual(
        events.slice(100, 200).map((event) => event.id),
      );
      expect(second.page).toMatchObject({ offset: 100, count: 100, hasMore: true, total: 250 });
      expect(last.audit).toHaveLength(50);
      expect(last.page).toMatchObject({ offset: 200, count: 50, hasMore: false, total: 250 });
      expect(past.audit).toEqual([]);
      expect(past.page).toMatchObject({ offset: 300, count: 0, hasMore: false, total: 250 });
    });

    it("searches the whole trail through the service, so paging and total describe the matches", async () => {
      const { app, calls, counts } = pagedApp();
      const response = await get(app, "/admin/audit?q=revoke&limit=100&offset=100");
      await app.close();

      const body = response.json();
      expect(calls).toEqual([{ limit: 101, offset: 100, search: "revoke" }]);
      expect(counts).toEqual(["revoke"]);
      // 125 revoke events: the second page of matches holds the last 25, and nothing is filtered after paging.
      expect(body.audit).toHaveLength(25);
      expect(body.audit.every((record: { action: string }) => record.action === "application_access.revoke")).toBe(true);
      expect(body.page).toEqual({ offset: 100, limit: 100, count: 25, hasMore: false, total: 125 });
    });

    it("finds a match that sits on a later unfiltered page on the first page, with total = match count", async () => {
      const { app } = pagedApp();
      // audit-180 is on the second unfiltered page (offset 100); its reason "UAT 180" is unique.
      const response = await get(app, "/admin/audit?q=UAT%20180");
      await app.close();

      const body = response.json();
      expect(body.audit.map((record: { id: string }) => record.id)).toEqual(["audit-180"]);
      expect(body.page).toEqual({ offset: 0, limit: 100, count: 1, hasMore: false, total: 1 });
    });

    it("never searches targetRef or payload key names", async () => {
      const { app } = pagedApp();
      const hidden = await get(app, "/admin/audit?q=opaque-150");
      const keyName = await get(app, "/admin/audit?q=applicationKey");
      await app.close();

      // targetRef never reaches the browser, so it cannot be searched either.
      expect(hidden.json().audit).toEqual([]);
      expect(hidden.json().page).toMatchObject({ total: 0, hasMore: false });
      expect(hidden.body).not.toContain("opaque-150");
      expect(keyName.json().audit).toEqual([]);
    });

    it("treats a blank search as no search", async () => {
      const { app, calls, counts } = pagedApp();
      await get(app, "/admin/audit?q=%20%20");
      await app.close();

      expect(calls).toEqual([{ limit: 101, offset: 0 }]);
      expect(counts).toEqual([undefined]);
    });

    it("rejects out-of-range paging and reports no total when counting is unavailable", async () => {
      const { app } = pagedApp(false);
      const negative = await get(app, "/admin/audit?offset=-1");
      const tooLarge = await get(app, "/admin/audit?limit=201");
      const noTotal = await get(app, "/admin/audit?limit=200");
      await app.close();

      expect(negative.statusCode).toBe(400);
      expect(tooLarge.statusCode).toBe(400);
      expect(noTotal.statusCode).toBe(200);
      expect(noTotal.json().audit).toHaveLength(200);
      expect(noTotal.json().page).toEqual({ offset: 0, limit: 200, count: 200, hasMore: true, total: null });
    });
  });
});

// ADR-0011 amendment 2026-11-16: an application outside SQ Core is registered from the GUI with its
// kind, the WhatsApp switch and the Keycloak machine client it sends with (KIRIM-IMPL-003 K-2).
describe("Registry: aplikasi luar and WhatsApp lewat Kirim", () => {
  it("passes kind and the WhatsApp registration to the registry and echoes them back", async () => {
    const calls: Array<Parameters<ApplicationAccessService["upsertApplication"]>[0]> = [];
    const app = makeApp({
      upsertApplication: async (payload) => {
        calls.push(payload);
        return {
          id: "app-samijaya",
          applicationKey: payload.applicationKey,
          name: payload.name,
          canonicalUrl: payload.canonicalUrl,
          status: payload.status,
          governanceSummaryPath: null,
          governanceAudience: null,
          governanceOrder: 0,
          decisionPath: null,
          decisionAudience: null,
          kind: payload.kind ?? "modul",
          whatsappCapable: payload.whatsapp?.capable ?? false,
          machineClientId: payload.whatsapp?.machineClientId ?? null,
        };
      },
    });
    const response = await app.inject({
      method: "PUT",
      url: "/admin/applications/samijaya",
      headers: mutationHeaders,
      payload: {
        name: "Samijaya",
        canonicalUrl: "https://samijaya.example.test",
        status: "active",
        kind: "modul",
        whatsappCapable: true,
        machineClientId: "samijaya",
      },
    });
    await app.close();

    expect(response.statusCode).toBe(200);
    expect(response.json().application).toMatchObject({ key: "samijaya", kind: "modul", whatsappCapable: true, machineClientId: "samijaya" });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ kind: "modul", whatsapp: { capable: true, machineClientId: "samijaya" } });
    expect(calls[0]?.actor.kind).toBe("human");
  });

  it("keeps the stored WhatsApp registration when the body leaves both fields out", async () => {
    const calls: Array<Parameters<ApplicationAccessService["upsertApplication"]>[0]> = [];
    const app = makeApp({
      upsertApplication: async (payload) => {
        calls.push(payload);
        return {
          id: "app-hcis", applicationKey: payload.applicationKey, name: payload.name, canonicalUrl: payload.canonicalUrl, status: payload.status,
          governanceSummaryPath: null, governanceAudience: null, governanceOrder: 0, kind: "modul", whatsappCapable: true, machineClientId: "hcis-api",
        };
      },
    });
    const response = await app.inject({
      method: "PUT",
      url: "/admin/applications/hcis",
      headers: mutationHeaders,
      payload: { name: "HCIS", canonicalUrl: "https://hcis-staging.example.test", status: "active" },
    });

    expect(response.statusCode).toBe(200);
    expect(calls[0]).not.toHaveProperty("whatsapp");
    expect(calls[0]).not.toHaveProperty("kind");

    // A client id alone never switches WhatsApp off: the switch travels with it.
    const alone = await app.inject({
      method: "PUT",
      url: "/admin/applications/hcis",
      headers: mutationHeaders,
      payload: { name: "HCIS", canonicalUrl: "https://hcis-staging.example.test", status: "active", machineClientId: "hcis-api-2" },
    });
    expect(alone.statusCode).toBe(200);
    expect(calls[1]).not.toHaveProperty("whatsapp");
    await app.close();
  });

  // ORGAN-IMPL-001 §4.2: the decision contract is its own group. Sending it must not clear the
  // summary registration, and sending the summary must not clear it.
  it("passes the decision contract on its own, without touching the governance registration", async () => {
    const calls: Array<Parameters<ApplicationAccessService["upsertApplication"]>[0]> = [];
    const app = makeApp({
      upsertApplication: async (payload) => {
        calls.push(payload);
        return {
          id: "app-hcis", applicationKey: payload.applicationKey, name: payload.name, canonicalUrl: payload.canonicalUrl, status: payload.status,
          governanceSummaryPath: null, governanceAudience: null, governanceOrder: 0,
          decisionPath: null, decisionAudience: null, kind: "modul", whatsappCapable: false, machineClientId: null,
        };
      },
    });
    const base = { name: "HCIS", canonicalUrl: "https://hcis-staging.example.test", status: "active" };

    const decisionOnly = await app.inject({
      method: "PUT", url: "/admin/applications/hcis", headers: mutationHeaders,
      payload: { ...base, decisionPath: "/governance/decisions", decisionAudience: "hcis-organ-decision" },
    });
    expect(decisionOnly.statusCode).toBe(200);
    // It reaches the registry even though no governance field came with it, and it does not drag
    // the governance group along, which would have cleared the stored summary registration.
    expect(calls[0]?.decision).toEqual({ path: "/governance/decisions", audience: "hcis-organ-decision" });
    expect(calls[0]).not.toHaveProperty("governance");

    const summaryOnly = await app.inject({
      method: "PUT", url: "/admin/applications/hcis", headers: mutationHeaders,
      payload: { ...base, governanceSummaryPath: "/governance/summary", governanceAudience: "hcis", governanceOrder: 1 },
    });
    expect(summaryOnly.statusCode).toBe(200);
    expect(calls[1]).not.toHaveProperty("decision");
    await app.close();
  });

  it("refuses WhatsApp without a machine client, a malformed client id, and an unknown kind", async () => {
    const app = makeApp({});
    const base = { name: "Samijaya", canonicalUrl: "https://samijaya.example.test", status: "active" };
    for (const extra of [
      { whatsappCapable: true },
      { whatsappCapable: true, machineClientId: "" },
      { whatsappCapable: true, machineClientId: "sami jaya" },
      { machineClientId: "a".repeat(256) },
      { kind: "eksternal" },
      // ADR-0011 amendment 2026-11-17: an outside application uses a Kirim API key, never the switch.
      { kind: "luar", whatsappCapable: true, machineClientId: "samijaya" },
    ]) {
      const response = await app.inject({ method: "PUT", url: "/admin/applications/samijaya", headers: mutationHeaders, payload: { ...base, ...extra } });
      expect(response.statusCode, JSON.stringify(extra)).toBe(400);
      expect(response.json()).toEqual({ error: "INVALID_REQUEST" });
    }
    await app.close();
  });

  it("answers 409 MACHINE_CLIENT_IN_USE when the client id belongs to another application", async () => {
    const app = makeApp({
      upsertApplication: async () => {
        throw new MachineClientInUseError("hcis-api");
      },
    });
    const response = await app.inject({
      method: "PUT",
      url: "/admin/applications/samijaya",
      headers: mutationHeaders,
      payload: { name: "Samijaya", canonicalUrl: "https://samijaya.example.test", status: "active", whatsappCapable: true, machineClientId: "hcis-api" },
    });
    await app.close();

    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({ error: "MACHINE_CLIENT_IN_USE" });
  });
});
