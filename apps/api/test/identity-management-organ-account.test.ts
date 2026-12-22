import { afterEach, describe, expect, it, vi } from "vitest";

import { KeycloakIdentityManagement } from "../src/modules/identity-management/client.js";

const config = {
  baseUrl: "https://login.example.test",
  realm: "staff",
  issuer: "https://login.example.test/realms/staff",
  clientId: "sq-hub-identity-management-test",
  clientSecret: "never-browser-secret",
};
const SUBJECT = "organ-subject-001";

/** A Keycloak stand-in for ORGAN-IMPL-002 §4/§6; `usernameEditable: false` mimics a realm that keeps usernames. */
function keycloak(options: { usernameEditable?: boolean; employeeId?: string; exists?: boolean; owesPassword?: boolean } = {}) {
  const state = {
    exists: options.exists ?? true,
    username: "lama@example.test",
    email: "lama@example.test",
    emailVerified: true,
    requiredActions: (options.owesPassword ? ["VERIFY_EMAIL", "UPDATE_PASSWORD", "CONFIGURE_TOTP"] : ["CONFIGURE_TOTP"]) as string[],
  };
  const calls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const target = String(url);
    const method = init?.method ?? "GET";
    if (target.endsWith("/protocol/openid-connect/token")) {
      return new Response(JSON.stringify({ access_token: "opaque", expires_in: 60 }), { status: 200 });
    }
    calls.push(`${method} ${target.replace(/^.*\/admin\/realms\/staff\//, "")}`);
    if (target.includes("/users?")) return new Response("[]", { status: 200 });
    if (!target.endsWith(`/users/${SUBJECT}`)) throw new Error(`unexpected request ${method} ${target}`);
    if (!state.exists) return new Response(null, { status: 404 });
    if (method === "DELETE") {
      state.exists = false;
      return new Response(null, { status: 204 });
    }
    if (method === "PUT") {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      if (typeof body.username === "string" && options.usernameEditable !== false) state.username = body.username;
      if (typeof body.email === "string") state.email = body.email;
      if (typeof body.emailVerified === "boolean") state.emailVerified = body.emailVerified;
      if (Array.isArray(body.requiredActions)) state.requiredActions = body.requiredActions as string[];
      return new Response(null, { status: 204 });
    }
    return new Response(JSON.stringify({
      id: SUBJECT, username: state.username, email: state.email, emailVerified: state.emailVerified,
      firstName: "Anggota", lastName: "Organ", enabled: true, requiredActions: state.requiredActions,
      ...(options.employeeId ? { attributes: { hcisEmployeeId: [options.employeeId] } } : {}),
    }), { status: 200 });
  }));
  return { state, calls };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ORGAN-IMPL-002 §4 changeOrganEmail", () => {
  it("changes the username and e-mail together, unverified, with VERIFY_EMAIL owed", async () => {
    const { state } = keycloak();
    const identity = await new KeycloakIdentityManagement(config).changeOrganEmail(SUBJECT, " Baru@Example.test ");
    expect(identity.username).toBe("baru@example.test");
    expect(state).toMatchObject({ username: "baru@example.test", email: "baru@example.test", emailVerified: false });
    expect(state.requiredActions).toEqual(["CONFIGURE_TOTP", "VERIFY_EMAIL"]);
  });

  it("puts the account back when the realm keeps the old username, and reports failure", async () => {
    const { state } = keycloak({ usernameEditable: false });
    await expect(new KeycloakIdentityManagement(config).changeOrganEmail(SUBJECT, "baru@example.test")).rejects.toBeTruthy();
    expect(state).toMatchObject({ username: "lama@example.test", email: "lama@example.test", emailVerified: true });
    expect(state.requiredActions).toEqual(["CONFIGURE_TOTP"]);
  });

  it("never changes an employee's e-mail, which belongs to HCIS", async () => {
    const { state, calls } = keycloak({ employeeId: "hcis:employee:1" });
    await expect(new KeycloakIdentityManagement(config).changeOrganEmail(SUBJECT, "baru@example.test")).rejects.toBeTruthy();
    expect(state.email).toBe("lama@example.test");
    expect(calls.filter((call) => call.startsWith("PUT"))).toEqual([]);
  });
});

describe("ORGAN-IMPL-002 §6 deleteOrganMember", () => {
  it("refuses, at the last moment, an account whose password is set or that belongs to an employee", async () => {
    const activated = keycloak();
    await expect(new KeycloakIdentityManagement(config).deleteOrganMember(SUBJECT)).rejects.toBeTruthy();
    expect(activated.state.exists).toBe(true);
    const employee = keycloak({ owesPassword: true, employeeId: "hcis:employee:1" });
    await expect(new KeycloakIdentityManagement(config).deleteOrganMember(SUBJECT)).rejects.toBeTruthy();
    expect(employee.state.exists).toBe(true);
  });

  it("deletes the account, and counts an account already gone as done", async () => {
    const present = keycloak({ owesPassword: true });
    expect(await new KeycloakIdentityManagement(config).deleteOrganMember(SUBJECT)).toBe("deleted");
    expect(present.state.exists).toBe(false);
    keycloak({ exists: false });
    expect(await new KeycloakIdentityManagement(config).deleteOrganMember(SUBJECT)).toBe("absent");
  });
});
