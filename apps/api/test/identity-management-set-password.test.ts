import { afterEach, describe, expect, it, vi } from "vitest";

import { KeycloakIdentityManagement } from "../src/modules/identity-management/client.js";

const config = {
  baseUrl: "https://login.example.test",
  realm: "staff",
  issuer: "https://login.example.test/realms/staff",
  clientId: "sq-hub-identity-management-staging",
  clientSecret: "never-browser-secret",
};

const SUBJECT = "subject-001";
const EMPLOYEE = "hcis:employee:00000000-0000-4000-8000-000000000001";
const PASSWORD = "synthetic-activation-password";

interface UserState {
  email?: string | undefined;
  emailVerified: boolean;
  requiredActions: string[];
  enabled?: boolean;
  employeeId?: string | undefined;
}

/**
 * A Keycloak stand-in that applies the admin API's own semantics for the two calls under test:
 * reset-password stores a credential, and PUT /users/{id} merges the fields it was given. That is
 * what lets the test read the end state rather than only the requests.
 */
function keycloak(initial: UserState) {
  const state: UserState = { enabled: true, employeeId: EMPLOYEE, ...initial };
  const calls: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = [];
  const representation = () => ({
    id: SUBJECT,
    username: "19870001",
    ...(state.email === undefined ? {} : { email: state.email }),
    emailVerified: state.emailVerified,
    firstName: "Synthetic",
    lastName: "Staff",
    enabled: state.enabled,
    requiredActions: state.requiredActions,
    ...(state.employeeId ? { attributes: { hcisEmployeeId: [state.employeeId] } } : {}),
  });
  vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const target = String(url);
    const method = init?.method ?? "GET";
    // The token call carries a form body, not JSON, so it is answered before anything is parsed.
    if (target.endsWith("/protocol/openid-connect/token")) {
      return new Response(JSON.stringify({ access_token: "opaque", expires_in: 60 }), { status: 200 });
    }
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    calls.push({ url: target, method, body });
    if (target.endsWith(`/users/${SUBJECT}/reset-password`) && method === "PUT") {
      return new Response(null, { status: 204 });
    }
    if (target.endsWith(`/users/${SUBJECT}`) && method === "PUT") {
      if (body && "email" in body) state.email = (body.email as string | null) ?? undefined;
      if (body && typeof body.emailVerified === "boolean") state.emailVerified = body.emailVerified;
      if (body && Array.isArray(body.requiredActions)) state.requiredActions = body.requiredActions as string[];
      return new Response(null, { status: 204 });
    }
    if (target.includes(`/users/${SUBJECT}/execute-actions-email`) && method === "PUT") {
      return new Response(null, { status: 204 });
    }
    if (target.endsWith(`/users/${SUBJECT}`) && method === "GET") {
      return new Response(JSON.stringify(representation()), { status: 200 });
    }
    throw new Error(`unexpected request ${method} ${target}`);
  }));
  return { state, calls };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("HUB-IMPL-027 setActivationPassword", () => {
  it("sets a permanent password and clears both activation required actions", async () => {
    const { state, calls } = keycloak({
      email: "staff@example.test",
      emailVerified: false,
      requiredActions: ["VERIFY_EMAIL", "UPDATE_PASSWORD", "CONFIGURE_TOTP"],
    });
    const client = new KeycloakIdentityManagement(config);

    const result = await client.setActivationPassword(SUBJECT, PASSWORD, { revokeEmailLink: false });

    const reset = calls.find((call) => call.url.endsWith("/reset-password"));
    expect(reset?.body).toMatchObject({ type: "password", temporary: false });
    // Temporary would make Keycloak demand another password change at the next sign-in, which is
    // the very screen this link exists to avoid.
    expect(reset?.body?.temporary).toBe(false);
    // CONFIGURE_TOTP is somebody else's rule; only the two activation actions are cleared.
    expect(state.requiredActions).toEqual(["CONFIGURE_TOTP"]);
    expect(state.emailVerified).toBe(false);
    expect(state.email).toBe("staff@example.test");
    expect(result.clearedEmail).toBeNull();
  });

  it("clears the e-mail when asked, because that is the only thing that revokes an e-mailed link", async () => {
    // Keycloak 26.7.2 has no admin API that revokes an outstanding execute-actions token, and the
    // token carries its own action list, so setting a password does not disarm it. The single check
    // that reads live user state is AbstractActionTokenHandler.verifyEmail, comparing the token's
    // "eml" claim with the user's current e-mail. Clearing the address is what makes it fail.
    const { state } = keycloak({
      email: "staff@example.test",
      emailVerified: false,
      requiredActions: ["VERIFY_EMAIL", "UPDATE_PASSWORD"],
    });
    const client = new KeycloakIdentityManagement(config);

    const result = await client.setActivationPassword(SUBJECT, PASSWORD, { revokeEmailLink: true });

    expect(state.email).toBeUndefined();
    expect(state.emailVerified).toBe(false);
    expect(state.requiredActions).toEqual([]);
    expect(result.clearedEmail).toBe("staff@example.test");
  });

  it("refuses when Keycloak no longer expects a password, so HCIS learns the e-mailed link won", async () => {
    const { calls } = keycloak({
      email: "staff@example.test",
      emailVerified: true,
      requiredActions: [],
    });
    const client = new KeycloakIdentityManagement(config);

    await expect(client.setActivationPassword(SUBJECT, PASSWORD, { revokeEmailLink: true }))
      .rejects.toMatchObject({ code: "IDENTITY_ACTION_NOT_PENDING" });
    // Nothing was written: the refusal happens before the password call, not after it.
    expect(calls.some((call) => call.method === "PUT")).toBe(false);
  });

  it("refuses a disabled identity and one that is not an employee", async () => {
    for (const broken of [
      { enabled: false, employeeId: EMPLOYEE },
      { enabled: true, employeeId: undefined },
    ]) {
      keycloak({
        email: "staff@example.test",
        emailVerified: false,
        requiredActions: ["UPDATE_PASSWORD"],
        ...broken,
      });
      const client = new KeycloakIdentityManagement(config);
      await expect(client.setActivationPassword(SUBJECT, PASSWORD, { revokeEmailLink: false }))
        .rejects.toMatchObject({ code: "IDENTITY_ACTION_NOT_PENDING" });
      vi.unstubAllGlobals();
    }
  });

  it("ORGAN-IMPL-002: sets the password of a non-employee identity only when the caller vouches it is Hub's organ account", async () => {
    const { state, calls } = keycloak({
      email: "pembina@example.test",
      emailVerified: false,
      requiredActions: ["VERIFY_EMAIL", "UPDATE_PASSWORD", "CONFIGURE_TOTP"],
      employeeId: undefined,
    });
    const client = new KeycloakIdentityManagement(config);
    await expect(client.setActivationPassword(SUBJECT, PASSWORD, { revokeEmailLink: false }))
      .rejects.toMatchObject({ code: "IDENTITY_ACTION_NOT_PENDING" });
    expect(calls.some((call) => call.method === "PUT")).toBe(false);

    await client.setActivationPassword(SUBJECT, PASSWORD, { revokeEmailLink: false, organIdentity: true });
    expect(calls.some((call) => call.url.endsWith("/reset-password"))).toBe(true);
    // The authenticator stays owed: two-step verification is mandatory for organ members.
    expect(state.requiredActions).toEqual(["CONFIGURE_TOTP"]);
  });

  it("keeps reading an identity whose e-mail an activation cleared", async () => {
    // The revocation would be unusable if it made the identity unreadable: every later inspect,
    // and so all of Admin SQ, runs through toIdentity.
    keycloak({ email: undefined, emailVerified: false, requiredActions: [] });
    const client = new KeycloakIdentityManagement(config);

    const identity = await client.inspect(SUBJECT);

    expect(identity).toMatchObject({ subject: SUBJECT, username: "19870001", email: "" });
  });

  it("asks Keycloak for VERIFY_EMAIL alone when the employee proves their address later", async () => {
    // UPDATE_PASSWORD must never ride along here: the password already exists, and adding it would
    // turn a verification mail into a password-reset mail for whoever reads that inbox.
    const { calls } = keycloak({ email: "staff@example.test", emailVerified: false, requiredActions: [] });
    const client = new KeycloakIdentityManagement(config);

    await client.sendEmailVerification(SUBJECT);

    const sent = calls.find((call) => call.url.includes("execute-actions-email"));
    expect(sent?.method).toBe("PUT");
    expect(sent?.body).toEqual(["VERIFY_EMAIL"]);
    expect(sent?.url).toContain("lifespan=43200");
  });

  it("refuses to send a verification when there is no address to verify", async () => {
    keycloak({ email: undefined, emailVerified: false, requiredActions: [] });
    const client = new KeycloakIdentityManagement(config);
    await expect(client.sendEmailVerification(SUBJECT)).rejects.toMatchObject({
      code: "IDENTITY_ACTION_NOT_PENDING",
    });
  });

  it("puts a cleared e-mail back unverified", async () => {
    const { state } = keycloak({ email: undefined, emailVerified: false, requiredActions: [] });
    const client = new KeycloakIdentityManagement(config);

    await client.restoreEmail(SUBJECT, "Staff@Example.test");

    expect(state.email).toBe("staff@example.test");
    expect(state.emailVerified).toBe(false);
  });

  it("never lets the password reach a log, a return value or the audit payload", async () => {
    const { calls } = keycloak({
      email: "staff@example.test",
      emailVerified: false,
      requiredActions: ["VERIFY_EMAIL", "UPDATE_PASSWORD"],
    });
    const client = new KeycloakIdentityManagement(config);

    const result = await client.setActivationPassword(SUBJECT, PASSWORD, { revokeEmailLink: true });

    expect(JSON.stringify(result)).not.toContain(PASSWORD);
    const carrying = calls.filter((call) => JSON.stringify(call.body ?? {}).includes(PASSWORD));
    expect(carrying).toHaveLength(1);
    expect(carrying[0]?.url).toContain("/reset-password");
  });
});
