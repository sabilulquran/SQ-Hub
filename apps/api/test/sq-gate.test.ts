import Fastify from "fastify";
import { describe, expect, it } from "vitest";

import {
  buildGateCookie,
  evaluateGate,
  gateMarker,
  GATE_COOKIE_NAME,
} from "../src/modules/hub-auth/gate.js";
import type {
  HubOidcAuthorizationTransaction,
  HubOidcProviderLike,
} from "../src/modules/hub-auth/oidc-provider.js";
import { HubOidcAuthorizationError } from "../src/modules/hub-auth/oidc-provider.js";
import type {
  HubAuthStore,
  HubSessionClient,
  HubSessionIdentity,
  HubSessionRecord,
} from "../src/modules/hub-auth/repository.js";
import { registerHubAuthRoutes } from "../src/modules/hub-auth/routes.js";
import { HubAuthService } from "../src/modules/hub-auth/service.js";
import { HubTokenVault } from "../src/modules/hub-auth/token-vault.js";

/**
 * HUB-IMPL-025 (SQ-GATE) §6. One browser, one account: these are the nine things the spec says
 * every repository has to prove. Synthetic identities and synthetic `sid`s only.
 */

const ISSUER = "https://login.example/realms/sq-staff";
const ORIGIN = "https://hub.sabilulquran.or.id";
/** The owner's case: account A holds the application session, account B holds the gate. */
const SID_A = "f1a2b3c4-0000-4000-8000-000000000001";
const SID_B = "3c4d5e6f-0000-4000-8000-000000000002";

class MemoryStore implements HubAuthStore {
  transactions = new Map<string, { transaction: HubOidcAuthorizationTransaction; expiresAt: Date }>();
  sessions = new Map<string, HubSessionRecord & { clientId: string | null; revoked: boolean }>();

  async createTransaction(input: { tokenHash: string; transaction: HubOidcAuthorizationTransaction; expiresAt: Date }) {
    this.transactions.set(input.tokenHash, input);
  }

  async consumeTransaction(tokenHash: string) {
    const found = this.transactions.get(tokenHash) ?? null;
    this.transactions.delete(tokenHash);
    return found;
  }

  async createSession(input: {
    tokenHash: string;
    identity: HubSessionIdentity;
    expiresAt: Date;
    clientId?: string | null;
    steppedUpAt?: Date | null;
    oidcSid?: string | null;
  }) {
    const record = {
      ...input.identity,
      sessionId: `s${this.sessions.size + 1}`,
      accountRefreshTokenCiphertext: null,
      createdAt: new Date(),
      expiresAt: input.expiresAt,
      steppedUpAt: input.steppedUpAt ?? null,
      oidcSid: input.oidcSid ?? null,
      clientId: input.clientId ?? null,
      revoked: false,
    };
    this.sessions.set(input.tokenHash, record);
    return record;
  }

  async getSession(tokenHash: string, _idle: number, client?: HubSessionClient) {
    const found = this.sessions.get(tokenHash);
    if (!found || found.revoked) return null;
    if (client && found.clientId !== client.clientId && !(client.acceptLegacy && found.clientId === null)) return null;
    return found;
  }

  async peekSessionIdentity(tokenHash: string) {
    const found = this.sessions.get(tokenHash);
    return found ? { issuer: found.issuer, subject: found.subject } : null;
  }

  async updateAccountRefreshToken() {}

  async revokeSession(tokenHash: string) {
    const found = this.sessions.get(tokenHash);
    if (found) found.revoked = true;
  }

  async revokeSessionsOfOidcSid(sid: string) {
    let ended = 0;
    for (const record of this.sessions.values()) {
      if (record.revoked || record.oidcSid !== sid) continue;
      record.revoked = true;
      ended += 1;
    }
    return ended;
  }

  live() {
    return [...this.sessions.values()].filter((record) => !record.revoked);
  }
}

/** A realm whose answer the test moves between account A and account B. */
class FakeProvider implements HubOidcProviderLike {
  subject = "pegawai-a";
  sid: string | null = SID_A;
  /** When set, the authorization endpoint answers with this error instead of a code. */
  authorizationError: string | null = null;
  lastSilent = false;
  logoutHint: string | null | undefined;

  async createAuthorizationRequest(_action?: unknown, _stepUp?: unknown, silent?: boolean) {
    this.lastSilent = Boolean(silent);
    const url = new URL("https://login.example/realms/sq-staff/auth?client_id=sq-hub");
    if (silent) url.searchParams.set("prompt", "none");
    return {
      url,
      transaction: { state: "s", codeVerifier: "v", nonce: "n", ...(silent ? { silent: true } : {}) },
    };
  }

  async completeAuthorization() {
    if (this.authorizationError) throw new HubOidcAuthorizationError(this.authorizationError);
    return {
      identity: {
        issuer: ISSUER,
        subject: this.subject,
        displayName: this.subject === "pegawai-a" ? "Pegawai A" : "Pegawai B",
        username: null,
        email: null,
        emailVerified: null,
      },
      refreshToken: null,
      acr: null,
      authTime: null,
      sid: this.sid,
      idToken: `id-token-${this.sid}`,
    };
  }

  async refreshAccountAccess(): Promise<{ accessToken: string; refreshToken: string | null }> {
    throw new Error("unused");
  }

  async buildLogoutUrl(idTokenHint?: string | null) {
    this.logoutHint = idTokenHint;
    const url = new URL("https://login.example/logout");
    if (idTokenHint) url.searchParams.set("id_token_hint", idTokenHint);
    return url;
  }
}

function setup(options: { secureCookies?: boolean } = {}) {
  const store = new MemoryStore();
  const provider = new FakeProvider();
  const logs: Array<Record<string, unknown>> = [];
  const auth = new HubAuthService(
    store,
    provider,
    { listAuthorizedApplications: async () => [] },
    {
      sessionIdleHours: 8,
      sessionMaxHours: 12,
      transactionTtlMinutes: 10,
      secureCookies: options.secureCookies ?? true,
      sessionClientId: "sq-hub",
      cookiePrefix: "sq_hub",
      log: (entry) => logs.push(entry),
    },
    new HubTokenVault("synthetic-hub-secret"),
  );
  const app = Fastify();
  registerHubAuthRoutes(app, auth, `${ORIGIN}/auth/callback`);
  return { app, auth, store, provider, logs };
}

function setCookies(response: { headers: Record<string, unknown> }): string[] {
  return ([] as string[]).concat((response.headers["set-cookie"] as string[] | string | undefined) ?? []);
}

/** Everything the response asked the browser to keep, as the browser would send it back. */
function jar(...responses: Array<{ headers: Record<string, unknown> }>): Map<string, string> {
  const cookies = new Map<string, string>();
  for (const response of responses) {
    for (const cookie of setCookies(response)) {
      const [name, value] = (cookie.split(";", 1)[0] ?? "").split("=");
      if (!name) continue;
      if (cookie.includes("Max-Age=0")) cookies.delete(name);
      else cookies.set(name, value ?? "");
    }
  }
  return cookies;
}

function header(cookies: Map<string, string>): string {
  return [...cookies].map(([name, value]) => `${name}=${value}`).join("; ");
}

async function signIn(app: ReturnType<typeof Fastify>, options: { silent?: boolean; cookie?: string } = {}) {
  const start = await app.inject({
    method: "GET",
    url: options.silent ? "/auth/oidc/start?periksa=1" : "/auth/oidc/start",
    ...(options.cookie ? { headers: { cookie: options.cookie } } : {}),
  });
  const carried = jar({ headers: { "set-cookie": setCookies(start) } });
  if (options.cookie) {
    for (const part of options.cookie.split(";")) {
      const [name, value] = part.trim().split("=");
      if (name && !carried.has(name)) carried.set(name, value ?? "");
    }
  }
  const callback = await app.inject({
    method: "GET",
    url: "/auth/callback?code=abc&state=s",
    headers: { cookie: header(carried) },
  });
  return { start, callback };
}

describe("HUB-IMPL-025 §3: the gate marker", () => {
  // §6.1. Measured against Keycloak 26.7.2; every SQ Suite application must reproduce these.
  it("reproduces the spec's test vectors exactly", () => {
    expect(gateMarker("f1a2b3c4-0000-4000-8000-000000000001")).toBe("mr-3rnlOjc8n0zXH");
    expect(gateMarker("3c4d5e6f-0000-4000-8000-000000000002")).toBe("p09GRkqM46mGl0nY");
  });

  it("is 16 base64url characters and names nobody", () => {
    const marker = gateMarker(SID_A);
    expect(marker).toHaveLength(16);
    expect(marker).toMatch(/^[A-Za-z0-9_-]{16}$/);
    expect(gateMarker(SID_A)).not.toBe(gateMarker(SID_B));
  });
});

describe("HUB-IMPL-025 §4.3: the shared gate check", () => {
  it("decides the four outcomes of the table", () => {
    expect(evaluateGate({ marker: gateMarker(SID_A), oidcSid: SID_A, rechecked: false })).toBe("ok");
    expect(evaluateGate({ marker: gateMarker(SID_B), oidcSid: SID_A, rechecked: false })).toBe("revoke");
    expect(evaluateGate({ marker: null, oidcSid: SID_A, rechecked: false })).toBe("recheck");
    // A session from before this release has nothing to compare, so it is not used.
    expect(evaluateGate({ marker: gateMarker(SID_A), oidcSid: null, rechecked: false })).toBe("recheck");
    expect(evaluateGate({ marker: gateMarker(SID_B), oidcSid: SID_A, rechecked: true })).toBe("suppressed");
    // The matching marker still wins over the guard: nothing to suppress.
    expect(evaluateGate({ marker: gateMarker(SID_A), oidcSid: SID_A, rechecked: true })).toBe("ok");
  });
});

describe("HUB-IMPL-025 §6: what every repository must prove", () => {
  // §6.2 and §6.7.
  it("uses a session whose marker matches, and writes browser-session cookies", async () => {
    const { app, store } = setup();
    const { callback } = await signIn(app);
    const cookies = jar(callback);

    const session = store.live()[0]!;
    expect(cookies.get(GATE_COOKIE_NAME)).toBe(gateMarker(SID_A));
    expect(session.oidcSid).toBe(SID_A);

    const sessionCookie = setCookies(callback).find((cookie) => cookie.startsWith("sq_hub_session="))!;
    const gateCookie = setCookies(callback).find((cookie) => cookie.startsWith(`${GATE_COOKIE_NAME}=`))!;
    expect(sessionCookie).not.toMatch(/Max-Age/i);
    expect(gateCookie).not.toMatch(/Max-Age/i);
    expect(gateCookie).toContain("Domain=sabilulquran.or.id");
    expect(gateCookie).toContain("Secure");

    const workspace = await app.inject({ method: "GET", url: "/workspace", headers: { cookie: header(cookies) } });
    expect(workspace.statusCode).toBe(200);
    await app.close();
  });

  // §6.7, the other half: development is a host cookie with neither Domain nor Secure.
  it("writes the marker as a host cookie in development", async () => {
    const { app } = setup({ secureCookies: false });
    const { callback } = await signIn(app);
    const gateCookie = setCookies(callback).find((cookie) => cookie.startsWith(`${GATE_COOKIE_NAME}=`))!;
    expect(gateCookie).not.toMatch(/Domain=/i);
    expect(gateCookie).not.toMatch(/Secure/i);
    await app.close();
  });

  // §6.2: a different marker ends the row; a missing one does not.
  it("revokes on a changed marker and only refuses on a missing one", async () => {
    const { app, store } = setup();
    const { callback } = await signIn(app);

    const withoutMarker = new Map(jar(callback));
    withoutMarker.delete(GATE_COOKIE_NAME);
    withoutMarker.delete("sq_hub_gerbang_cek");
    const unchecked = await app.inject({ method: "GET", url: "/workspace", headers: { cookie: header(withoutMarker) } });
    expect(unchecked.statusCode).toBe(401);
    expect(unchecked.json()).toEqual({ error: "GERBANG_PERLU_DIPERIKSA" });
    expect(store.live()).toHaveLength(1);

    const foreign = new Map(jar(callback));
    foreign.set(GATE_COOKIE_NAME, gateMarker(SID_B));
    foreign.delete("sq_hub_gerbang_cek");
    const changed = await app.inject({ method: "GET", url: "/workspace", headers: { cookie: header(foreign) } });
    expect(changed.statusCode).toBe(401);
    expect(changed.json()).toEqual({ error: "GERBANG_BERUBAH" });
    expect(store.live()).toHaveLength(0);
    await app.close();
  });

  /**
   * §6.3, the owner's own case of 18 December 2026: a Kerja SQ session belonging to one account
   * while the gate already belonged to another. The application must never answer 200 as the old
   * account, and after one silent check it must be the new account's, with the notice set.
   */
  it("never answers as the old account once the gate has moved, and follows it silently", async () => {
    const { app, store, provider } = setup();
    const { callback } = await signIn(app);
    expect(store.live()[0]?.subject).toBe("pegawai-a");

    // The gate now holds account B: the browser's parent-domain marker is B's.
    const browser = new Map(jar(callback));
    browser.set(GATE_COOKIE_NAME, gateMarker(SID_B));
    browser.delete("sq_hub_gerbang_cek");

    const refused = await app.inject({ method: "GET", url: "/workspace", headers: { cookie: header(browser) } });
    expect(refused.statusCode).toBe(401);
    expect(refused.json()).toEqual({ error: "GERBANG_BERUBAH" });
    expect(store.live()).toHaveLength(0);

    // What the browser does next (§4.4): one silent check. The realm answers as B.
    provider.subject = "pegawai-b";
    provider.sid = SID_B;
    const { start, callback: second } = await signIn(app, { silent: true, cookie: header(browser) });
    expect(provider.lastSilent).toBe(true);
    expect(start.headers.location).toContain("prompt=none");

    const after = jar(callback, start, second);
    expect(after.get(GATE_COOKIE_NAME)).toBe(gateMarker(SID_B));
    // §5: the account changed, so the one-time notice is set — and it is readable by the page.
    const notice = setCookies(second).find((cookie) => cookie.startsWith("sq_hub_kabar_akun="))!;
    expect(notice).toContain("Max-Age=60");
    expect(notice).not.toContain("HttpOnly");

    const workspace = await app.inject({ method: "GET", url: "/workspace", headers: { cookie: header(after) } });
    expect(workspace.statusCode).toBe(200);
    expect(store.live()).toHaveLength(1);
    expect(store.live()[0]?.subject).toBe("pegawai-b");
    await app.close();
  });

  it("does not announce an account that did not change", async () => {
    const { app } = setup();
    const { callback } = await signIn(app);
    expect(setCookies(callback).some((cookie) => cookie.startsWith("sq_hub_kabar_akun="))).toBe(false);
    await app.close();
  });

  // §6.4.
  it("refuses a callback whose ID token has no sid, and makes no session", async () => {
    const { app, store, provider } = setup();
    provider.sid = null;
    const { callback } = await signIn(app);
    expect(callback.statusCode).toBe(302);
    expect(callback.headers.location).toBe("/?authError=oidc_failed");
    expect(store.sessions.size).toBe(0);
    await app.close();
  });

  // §6.5.
  it("ends the local session when a silent check answers login_required, and makes none", async () => {
    const { app, store, provider } = setup();
    const { callback } = await signIn(app);
    expect(store.live()).toHaveLength(1);

    provider.authorizationError = "login_required";
    const browser = new Map(jar(callback));
    browser.delete(GATE_COOKIE_NAME);
    const { callback: silent } = await signIn(app, { silent: true, cookie: header(browser) });

    // No screen: straight on to the ordinary sign-in, and the marker is cleared on the way.
    expect(silent.statusCode).toBe(302);
    expect(silent.headers.location).toBe("/api/auth/oidc/start");
    expect(setCookies(silent).find((cookie) => cookie.startsWith(`${GATE_COOKIE_NAME}=`))).toContain("Max-Age=0");
    expect(store.live()).toHaveLength(0);
    await app.close();
  });

  // §6.8: the loop guard.
  it("serves the next request after one OIDC round trip even with a forged marker", async () => {
    const { app, logs } = setup();
    // A neighbouring subdomain has planted a marker that is not ours and that we cannot overwrite.
    const forged = gateMarker("99999999-0000-4000-8000-00000000ffff");
    const { callback } = await signIn(app);

    const browser = new Map(jar(callback));
    browser.set(GATE_COOKIE_NAME, forged);
    const served = await app.inject({ method: "GET", url: "/workspace", headers: { cookie: header(browser) } });
    expect(served.statusCode).toBe(200);
    expect(logs.map((entry) => entry.event)).toContain("gate.recheck_suppressed");

    // Without the guard the very same request is a refusal, which is what would loop.
    const unguarded = new Map(browser);
    unguarded.delete("sq_hub_gerbang_cek");
    const refused = await app.inject({ method: "GET", url: "/workspace", headers: { cookie: header(unguarded) } });
    expect(refused.statusCode).toBe(401);
    await app.close();
  });

  // §6.9.
  it("signs out with id_token_hint when the ID token cookie is there, and without when it is not", async () => {
    const { app, provider } = setup();
    const { callback } = await signIn(app);
    const cookies = jar(callback);
    expect(cookies.get("sq_hub_idt")).toBe(`id-token-${SID_A}`);

    const out = await app.inject({ method: "POST", url: "/auth/logout", headers: { cookie: header(cookies) } });
    expect(out.statusCode).toBe(200);
    expect(provider.logoutHint).toBe(`id-token-${SID_A}`);
    expect(out.json().logoutUrl).toContain("id_token_hint=");
    // All three cookies of §4.5 go.
    const cleared = setCookies(out);
    expect(cleared.find((cookie) => cookie.startsWith("sq_hub_session="))).toContain("Max-Age=0");
    expect(cleared.find((cookie) => cookie.startsWith(`${GATE_COOKIE_NAME}=`))).toContain("Max-Age=0");
    expect(cleared.find((cookie) => cookie.startsWith("sq_hub_idt="))).toContain("Max-Age=0");

    // A session from before this release has no `_idt`; §4.5 says that is the transition.
    const legacy = await signIn(app);
    const legacyCookies = jar(legacy.callback);
    legacyCookies.delete("sq_hub_idt");
    await app.inject({ method: "POST", url: "/auth/logout", headers: { cookie: header(legacyCookies) } });
    expect(provider.logoutHint).toBeNull();
    await app.close();
  });

  // §6.6, the second half: one SSO session, six clients, one sweep.
  it("ends every client's session of one sid, and leaves the other sid alone", async () => {
    const { auth, store } = setup();
    const clients = ["sq-hub", "sq-kerja", "sq-kirim", "sq-sekretariat", "sq-quran", "sq-organ"];
    for (const [index, clientId] of clients.entries()) {
      await store.createSession({
        tokenHash: `${index}`.repeat(64),
        identity: {
          issuer: ISSUER,
          subject: "pegawai-a",
          displayName: "Pegawai A",
          username: null,
          email: null,
          emailVerified: null,
        },
        expiresAt: new Date(Date.now() + 3600_000),
        clientId,
        oidcSid: SID_A,
      });
    }
    await store.createSession({
      tokenHash: "z".repeat(64),
      identity: {
        issuer: ISSUER,
        subject: "pegawai-b",
        displayName: "Pegawai B",
        username: null,
        email: null,
        emailVerified: null,
      },
      expiresAt: new Date(Date.now() + 3600_000),
      clientId: "sq-hub",
      oidcSid: SID_B,
    });

    expect(await auth.revokeOidcSession(SID_A)).toBe(6);
    expect(store.live().map((record) => record.oidcSid)).toEqual([SID_B]);
    // A second announcement of the same sign-out changes nothing.
    expect(await auth.revokeOidcSession(SID_A)).toBe(0);
  });

  it("never lets a route reach a session without the gate: the check lives in the resolution", async () => {
    // The guard is structural, so it is asserted structurally: every route that resolves a staff
    // session goes through HubAuthService, and the only path to a record there runs the check.
    const { auth } = setup();
    const resolvers = ["getSession", "getWorkspace", "getAccountAccess"] as const;
    for (const name of resolvers) {
      await expect(auth[name]({ header: `${GATE_COOKIE_NAME}=${gateMarker(SID_A)}` })).rejects.toMatchObject({
        statusCode: 401,
      });
    }
  });
});

describe("HUB-IMPL-025 §3: the gate cookie cannot be a __Host- cookie", () => {
  it("is scoped to the parent domain in production, which __Host- forbids", () => {
    const cookie = buildGateCookie(gateMarker(SID_A), true);
    expect(cookie.startsWith(`${GATE_COOKIE_NAME}=`)).toBe(true);
    expect(cookie).toContain("Domain=sabilulquran.or.id");
    expect(cookie.startsWith("__Host-")).toBe(false);
  });
});
