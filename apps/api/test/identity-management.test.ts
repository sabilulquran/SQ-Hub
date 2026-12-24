import { afterEach, describe, expect, it, vi } from "vitest";

import { IdentityManagementError, KeycloakIdentityManagement } from "../src/modules/identity-management/client.js";

const config = {
  baseUrl: "https://login.example.test",
  realm: "staff",
  issuer: "https://login.example.test/realms/staff",
  clientId: "sq-hub-identity-management-staging",
  clientSecret: "never-browser-secret",
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("KeycloakIdentityManagement", () => {
  it("creates a profile-complete Staff identity with required action and no credential value", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url); calls.push({ url: target, init });
      if (target.endsWith("/protocol/openid-connect/token")) return new Response(JSON.stringify({ access_token: "opaque-admin-token", expires_in: 60 }), { status: 200 });
      if (target.includes("/users?username=") || target.includes("/users?email=")) return new Response("[]", { status: 200 });
      if (target.endsWith("/admin/realms/staff/users") && init?.method === "POST") return new Response(null, { status: 201, headers: { location: `${target}/subject-001` } });
      if (target.endsWith("/users/subject-001") && !init?.method) return new Response(JSON.stringify({ id: "subject-001", username: "19870001", email: "staff@example.test", emailVerified: true, firstName: "Synthetic", lastName: "Staff", enabled: true, requiredActions: ["VERIFY_EMAIL", "UPDATE_PASSWORD"], attributes: { hcisEmployeeId: ["hcis:employee:00000000-0000-4000-8000-000000000001"] } }), { status: 200 });
      throw new Error(`unexpected request ${target}`);
    }));
    const client = new KeycloakIdentityManagement(config);
    const result = await client.createStaff({ username: "19870001", email: "staff@example.test", employeeId: "hcis:employee:00000000-0000-4000-8000-000000000001", firstName: "Synthetic", lastName: "Staff", enabled: true });
    const createCall = calls.find((call) => call.url.endsWith("/admin/realms/staff/users") && call.init?.method === "POST");
    const payload = JSON.parse(String(createCall?.init?.body)) as Record<string, unknown>;
    expect(calls.every((call) => call.init?.signal instanceof AbortSignal)).toBe(true);
    // ACT-PAR-001: VERIFY_EMAIL tidak lagi dipasang saat pembuatan. Pegawai yang mengaktifkan
    // lewat WhatsApp -- justru karena surelnya tidak sampai -- tidak boleh dikurung oleh tuntutan
    // memverifikasi surel itu pada login pertama.
    expect(payload.requiredActions).toEqual(["UPDATE_PASSWORD"]);
    expect(payload.requiredActions).not.toContain("VERIFY_EMAIL");
    expect(payload.emailVerified).toBe(false);
    expect(payload).not.toHaveProperty("credentials");
    expect(JSON.stringify(result)).not.toContain("opaque-admin-token");
    expect(JSON.stringify(result)).not.toContain(config.clientSecret);
  });

  it("refuses a created identity whose employee link the realm dropped", async () => {
    // Keycloak answers 201 and keeps everything except an attribute its user profile does not
    // declare. The account then exists and can never be sent a password e-mail, so creation has
    // to fail here rather than hand back an identity nobody can sign in to.
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      if (target.endsWith("/protocol/openid-connect/token")) return new Response(JSON.stringify({ access_token: "opaque", expires_in: 60 }), { status: 200 });
      if (target.includes("/users?username=") || target.includes("/users?email=")) return new Response("[]", { status: 200 });
      if (target.endsWith("/admin/realms/staff/users") && init?.method === "POST") return new Response(null, { status: 201, headers: { location: `${target}/subject-001` } });
      if (target.endsWith("/users/subject-001") && !init?.method) return new Response(JSON.stringify({ id: "subject-001", username: "19870001", email: "staff@example.test", emailVerified: false, firstName: "Synthetic", lastName: "Staff", enabled: true }), { status: 200 });
      throw new Error(`unexpected request ${target}`);
    }));
    const client = new KeycloakIdentityManagement(config);
    await expect(client.createStaff({ username: "19870001", email: "staff@example.test", employeeId: "hcis:employee:00000000-0000-4000-8000-000000000001", firstName: "Synthetic", lastName: "Staff", enabled: true }))
      .rejects.toMatchObject({ code: "IDENTITY_MANAGEMENT_UNAVAILABLE", message: expect.stringContaining("create-employee-link") });
  });

  it("refuses a created identity the realm left without the password action", async () => {
    // Nothing else catches this one: provisioning reads a missing UPDATE_PASSWORD as
    // "already_complete", so the account would be reported ready while no e-mail was ever sent.
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      if (target.endsWith("/protocol/openid-connect/token")) return new Response(JSON.stringify({ access_token: "opaque", expires_in: 60 }), { status: 200 });
      if (target.includes("/users?username=") || target.includes("/users?email=")) return new Response("[]", { status: 200 });
      if (target.endsWith("/admin/realms/staff/users") && init?.method === "POST") return new Response(null, { status: 201, headers: { location: `${target}/subject-001` } });
      if (target.endsWith("/users/subject-001") && !init?.method) return new Response(JSON.stringify({ id: "subject-001", username: "19870001", email: "staff@example.test", emailVerified: false, firstName: "Synthetic", lastName: "Staff", enabled: true, requiredActions: ["VERIFY_EMAIL"], attributes: { hcisEmployeeId: ["hcis:employee:00000000-0000-4000-8000-000000000001"] } }), { status: 200 });
      throw new Error(`unexpected request ${target}`);
    }));
    const client = new KeycloakIdentityManagement(config);
    await expect(client.createStaff({ username: "19870001", email: "staff@example.test", employeeId: "hcis:employee:00000000-0000-4000-8000-000000000001", firstName: "Synthetic", lastName: "Staff", enabled: true }))
      .rejects.toMatchObject({ message: expect.stringContaining("create-password-action") });
  });

  it("rejects duplicate email before user creation", async () => {
    let created = false;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      if (target.endsWith("/protocol/openid-connect/token")) return new Response(JSON.stringify({ access_token: "opaque", expires_in: 60 }), { status: 200 });
      if (target.includes("/users?username=")) return new Response("[]", { status: 200 });
      if (target.includes("/users?email=")) return new Response(JSON.stringify([{ id: "existing", email: "staff@example.test" }]), { status: 200 });
      if (target.endsWith("/users") && init?.method === "POST") created = true;
      return new Response(null, { status: 500 });
    }));
    const client = new KeycloakIdentityManagement(config);
    await expect(client.createStaff({ username: "19870001", email: "staff@example.test", employeeId: "hcis:employee:00000000-0000-4000-8000-000000000001", firstName: "Synthetic", lastName: "Staff", enabled: true })).rejects.toMatchObject<Partial<IdentityManagementError>>({ code: "DUPLICATE_EMAIL" });
    expect(created).toBe(false);
  });

  it("sends organ activation to a pending identity without any marker attribute, never to a staff identity", async () => {
    const sent: string[] = [];
    const users: Record<string, Record<string, unknown>> = {
      "organ-1": { id: "organ-1", username: "pembina@example.test", email: "pembina@example.test", firstName: "P", lastName: "S", enabled: true, requiredActions: ["CONFIGURE_TOTP", "UPDATE_PASSWORD", "VERIFY_EMAIL"] },
      "staff-1": { id: "staff-1", username: "19870001", email: "staff@example.test", firstName: "S", lastName: "S", enabled: true, requiredActions: ["UPDATE_PASSWORD"], attributes: { hcisEmployeeId: ["hcis:employee:1"] } },
    };
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      if (target.endsWith("/protocol/openid-connect/token")) return new Response(JSON.stringify({ access_token: "opaque", expires_in: 60 }), { status: 200 });
      const execute = target.match(/\/users\/([^/]+)\/execute-actions-email/);
      if (execute && init?.method === "PUT") { sent.push(execute[1]!); return new Response(null, { status: 204 }); }
      const user = target.match(/\/users\/([^/?]+)$/);
      if (user && !init?.method) return new Response(JSON.stringify(users[user[1]!]), { status: 200 });
      throw new Error(`unexpected request ${target}`);
    }));
    const client = new KeycloakIdentityManagement(config);
    await client.sendOrganActivation("organ-1");
    await expect(client.sendOrganActivation("staff-1")).rejects.toMatchObject({ code: "IDENTITY_ACTION_NOT_PENDING" });
    expect(sent).toEqual(["organ-1"]);
  });

  it("does not ask Keycloak to store an unmanaged marker attribute when creating an organ member", async () => {
    let payload: Record<string, unknown> = {};
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      if (target.endsWith("/protocol/openid-connect/token")) return new Response(JSON.stringify({ access_token: "opaque", expires_in: 60 }), { status: 200 });
      if (target.includes("/users?username=") || target.includes("/users?email=")) return new Response("[]", { status: 200 });
      if (target.endsWith("/admin/realms/staff/users") && init?.method === "POST") {
        payload = JSON.parse(String(init.body)) as Record<string, unknown>;
        return new Response(null, { status: 201, headers: { location: `${target}/organ-2` } });
      }
      if (target.endsWith("/users/organ-2")) return new Response(JSON.stringify({ id: "organ-2", username: "pembina@example.test", email: "pembina@example.test", firstName: "P", lastName: "S", enabled: true, requiredActions: ["VERIFY_EMAIL", "UPDATE_PASSWORD", "CONFIGURE_TOTP"] }), { status: 200 });
      throw new Error(`unexpected request ${target}`);
    }));
    const client = new KeycloakIdentityManagement(config);
    await client.createOrganMember({ email: "Pembina@example.test", firstName: "P", lastName: "S" });
    expect(payload).not.toHaveProperty("attributes");
    // ACT-PAR-001: idem untuk anggota organ; verifikasi dua langkah tetap wajib.
    expect(payload.requiredActions).toEqual(["UPDATE_PASSWORD", "CONFIGURE_TOTP"]);
    expect(payload.requiredActions).not.toContain("VERIFY_EMAIL");
  });

  it("sends verification and password actions with an explicit 12-hour lifetime", async () => {
    let body = "";
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      if (target.endsWith("/protocol/openid-connect/token")) return new Response(JSON.stringify({ access_token: "opaque", expires_in: 60 }), { status: 200 });
      if (target.endsWith("/users/subject-001") && !init?.method) return new Response(JSON.stringify({ id: "subject-001", username: "19870001", email: "staff@example.test", emailVerified: false, firstName: "Synthetic", lastName: "Staff", enabled: true, requiredActions: ["VERIFY_EMAIL", "UPDATE_PASSWORD"], attributes: { hcisEmployeeId: ["hcis:employee:00000000-0000-4000-8000-000000000001"] } }), { status: 200 });
      if (target.endsWith("/execute-actions-email?lifespan=43200") && init?.method === "PUT") { body = String(init.body); return new Response(null, { status: 204 }); }
      throw new Error(`unexpected request ${target}`);
    }));
    await new KeycloakIdentityManagement(config).sendPasswordInitialization("subject-001");
    expect(JSON.parse(body)).toEqual(["VERIFY_EMAIL", "UPDATE_PASSWORD"]);
  });

  it("does not write when enabled state is already correct", async () => {
    let putCount = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      if (target.endsWith("/protocol/openid-connect/token")) return new Response(JSON.stringify({ access_token: "opaque", expires_in: 60 }), { status: 200 });
      if (target.endsWith("/users/subject-001") && !init?.method) return new Response(JSON.stringify({ id: "subject-001", username: "19870001", email: "staff@example.test", emailVerified: true, firstName: "Synthetic", lastName: "Staff", enabled: false }), { status: 200 });
      if (init?.method === "PUT") putCount += 1;
      return new Response(null, { status: 204 });
    }));
    const result = await new KeycloakIdentityManagement(config).setEnabled("subject-001", false);
    expect(result.changed).toBe(false); expect(putCount).toBe(0);
  });

  it("reads back the enabled state after mutation", async () => {
    let enabled = false;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      if (target.endsWith("/protocol/openid-connect/token")) return new Response(JSON.stringify({ access_token: "opaque", expires_in: 60 }), { status: 200 });
      if (target.endsWith("/users/subject-001") && init?.method === "PUT") {
        enabled = JSON.parse(String(init.body)).enabled as boolean;
        return new Response(null, { status: 204 });
      }
      if (target.endsWith("/users/subject-001")) return new Response(JSON.stringify({
        id: "subject-001", username: "19870001", email: "staff@example.test",
        firstName: "Synthetic", lastName: "Staff", enabled,
      }), { status: 200 });
      throw new Error("unexpected request");
    }));
    const result = await new KeycloakIdentityManagement(config).setEnabled("subject-001", true);
    expect(result).toMatchObject({ changed: true, identity: { enabled: true } });
  });

  it("does not reuse a token beyond the expiry reported by Keycloak", async () => {
    let now = 0;
    let tokenCount = 0;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request) => {
      const target = String(url);
      if (target.endsWith("/protocol/openid-connect/token")) {
        tokenCount += 1;
        return new Response(JSON.stringify({ access_token: `opaque-${tokenCount}`, expires_in: 5 }), { status: 200 });
      }
      if (target.endsWith("/users/subject-001")) {
        return new Response(JSON.stringify({ id: "subject-001", username: "19870001", email: "staff@example.test", emailVerified: true, firstName: "Synthetic", lastName: "Staff", enabled: true }), { status: 200 });
      }
      throw new Error(`unexpected request ${target}`);
    }));

    const client = new KeycloakIdentityManagement(config);
    await client.inspect("subject-001");
    now = 6_000;
    await client.inspect("subject-001");

    expect(tokenCount).toBe(2);
  });
});
