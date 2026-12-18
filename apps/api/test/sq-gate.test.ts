import Fastify from "fastify";
import { describe, expect, it } from "vitest";

import {
  assertGateCookieName,
  buildGateCookie,
  DEFAULT_GATE_COOKIE_NAME,
  evaluateGate,
  gateMarker,
  gateWitness,
  recheckCookieName,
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
    const a = gateMarker(SID_A);
    const b = gateMarker(SID_B);
    expect(evaluateGate({ markers: [a], oidcSid: SID_A, witness: null })).toBe("ok");
    expect(evaluateGate({ markers: [b], oidcSid: SID_A, witness: null })).toBe("revoke");
    expect(evaluateGate({ markers: [], oidcSid: SID_A, witness: null })).toBe("recheck");
    // A session from before this release has nothing to compare, so it is not used.
    expect(evaluateGate({ markers: [a], oidcSid: null, witness: null })).toBe("recheck");
    // The guard covers the gate the last OIDC trip saw, and only that one.
    expect(evaluateGate({ markers: [b], oidcSid: SID_A, witness: gateWitness([b]) })).toBe("suppressed");
    expect(evaluateGate({ markers: [], oidcSid: SID_A, witness: gateWitness([]) })).toBe("suppressed");
    // The matching marker still wins over the guard: nothing to suppress.
    expect(evaluateGate({ markers: [a], oidcSid: SID_A, witness: gateWitness([a]) })).toBe("ok");
  });

  /*
   * The hole the independent review found on 18 December: with a plain flag in
   * `<prefix>_gerbang_cek`, an application went on answering 200 as the previous account for the
   * rest of the 120 seconds after the gate moved. The witness closes it.
   */
  it("stops suppressing the moment the gate moves, even inside the 120 seconds", () => {
    const a = gateMarker(SID_A);
    const b = gateMarker(SID_B);
    // The trip saw A's gate; the browser now presents B's.
    expect(evaluateGate({ markers: [b], oidcSid: SID_A, witness: gateWitness([a]) })).toBe("revoke");
    // And the other way round: the gate vanished since the trip.
    expect(evaluateGate({ markers: [], oidcSid: SID_A, witness: gateWitness([a]) })).toBe("recheck");
  });

  it("matches against every marker the browser sent, not only the first", () => {
    const mine = gateMarker(SID_A);
    // A sibling subdomain can plant `sq_gerbang` at a deeper path; the browser sends that first.
    expect(evaluateGate({ markers: ["ditanamTetangga", mine], oidcSid: SID_A, witness: null })).toBe("ok");
    expect(evaluateGate({ markers: [mine, "ditanamTetangga"], oidcSid: SID_A, witness: null })).toBe("ok");
  });

  it("reads the witness the same whatever order the browser sends the markers in", () => {
    expect(gateWitness(["x", "y"])).toBe(gateWitness(["y", "x"]));
    expect(gateWitness(["x", "x"])).toBe(gateWitness(["x"]));
    expect(gateWitness(["x"])).not.toBe(gateWitness(["y"]));
    expect(gateWitness([])).not.toBe(gateWitness(["x"]));
  });
});

describe("HUB-IMPL-025 §6: what every repository must prove", () => {
  // §6.2 and §6.7.
  it("uses a session whose marker matches, and writes browser-session cookies", async () => {
    const { app, store } = setup();
    const { callback } = await signIn(app);
    const cookies = jar(callback);

    const session = store.live()[0]!;
    expect(cookies.get(DEFAULT_GATE_COOKIE_NAME)).toBe(gateMarker(SID_A));
    expect(session.oidcSid).toBe(SID_A);

    const sessionCookie = setCookies(callback).find((cookie) => cookie.startsWith("sq_hub_session="))!;
    const gateCookie = setCookies(callback).find((cookie) => cookie.startsWith(`${DEFAULT_GATE_COOKIE_NAME}=`))!;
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
    const gateCookie = setCookies(callback).find((cookie) => cookie.startsWith(`${DEFAULT_GATE_COOKIE_NAME}=`))!;
    expect(gateCookie).not.toMatch(/Domain=/i);
    expect(gateCookie).not.toMatch(/Secure/i);
    await app.close();
  });

  // §6.2: a different marker ends the row; a missing one does not.
  it("revokes on a changed marker and only refuses on a missing one", async () => {
    const { app, store } = setup();
    const { callback } = await signIn(app);

    // The guard lasts 120 seconds and a session lasts hours, so by the time a browser turns up
    // without a marker the guard cookie is long gone. That is the state being asserted here.
    const withoutMarker = new Map(jar(callback));
    withoutMarker.delete(DEFAULT_GATE_COOKIE_NAME);
    withoutMarker.delete(recheckCookieName("sq_hub"));
    const unchecked = await app.inject({ method: "GET", url: "/workspace", headers: { cookie: header(withoutMarker) } });
    expect(unchecked.statusCode).toBe(401);
    expect(unchecked.json()).toEqual({ error: "GERBANG_PERLU_DIPERIKSA" });
    expect(store.live()).toHaveLength(1);

    // The guard stays on: a gate that moved must be refused inside the window too.
    const foreign = new Map(jar(callback));
    foreign.set(DEFAULT_GATE_COOKIE_NAME, gateMarker(SID_B));
    const changed = await app.inject({ method: "GET", url: "/workspace", headers: { cookie: header(foreign) } });
    expect(changed.statusCode).toBe(401);
    expect(changed.json()).toEqual({ error: "GERBANG_BERUBAH" });
    expect(store.live()).toHaveLength(0);
    await app.close();
  });

  /**
   * §6.3, the owner's own case of 18 December 2026, with the clock of the independent review:
   *
   * - 10:00:00 A signs in; the guard cookie is live until 10:02:00.
   * - 10:00:40 B signs out and in at SQ Hub, so `sq_gerbang` becomes B's.
   * - 10:00:45 the tab that is still open asks this application for something.
   *
   * At 10:00:45 the application must refuse and end the row — not answer 200 as A because the
   * guard happens to be live. Nothing here deletes the guard cookie: a test that removes the very
   * thing it is checking proves nothing.
   */
  it("never answers as the old account once the gate has moved, even inside the guard window", async () => {
    const { app, store, provider } = setup();

    // 10:00:00 — the browser already carries A's gate, as it would after signing in at SQ Hub.
    const before = `${DEFAULT_GATE_COOKIE_NAME}=${gateMarker(SID_A)}`;
    const { callback } = await signIn(app, { cookie: before });
    expect(store.live()[0]?.subject).toBe("pegawai-a");

    const signedIn = new Map(jar(callback));
    expect(signedIn.get(recheckCookieName("sq_hub"))).toBeDefined();
    expect(
      (await app.inject({ method: "GET", url: "/workspace", headers: { cookie: header(signedIn) } })).statusCode,
    ).toBe(200);

    // 10:00:40 — B signed in at SQ Hub; only the shared marker changed, every other cookie stayed.
    const browser = new Map(signedIn);
    browser.set(DEFAULT_GATE_COOKIE_NAME, gateMarker(SID_B));

    // 10:00:45 — the still-open tab asks. The guard is live and must not save the old session.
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
    expect(after.get(DEFAULT_GATE_COOKIE_NAME)).toBe(gateMarker(SID_B));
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

  /**
   * The other half of §4.3: a neighbour on `*.sabilulquran.or.id` can set `sq_gerbang` at a path
   * of its own, which the browser sends first and this application can never overwrite. Reading
   * only the first value would end every staff session for ever, roughly every two minutes.
   */
  it("is not fooled by a marker a neighbouring subdomain planted beside ours", async () => {
    const { app, store } = setup();
    const { callback } = await signIn(app);

    const ours = [...jar(callback)].map(([name, value]) => `${name}=${value}`);
    // The planted value comes first, exactly as RFC 6265 orders a deeper path.
    const planted = `${DEFAULT_GATE_COOKIE_NAME}=${gateMarker("99999999-0000-4000-8000-00000000ffff")}`;
    const served = await app.inject({
      method: "GET",
      url: "/workspace",
      headers: { cookie: [planted, ...ours].join("; ") },
    });
    expect(served.statusCode).toBe(200);
    expect(store.live()).toHaveLength(1);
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
    browser.delete(DEFAULT_GATE_COOKIE_NAME);
    const { callback: silent } = await signIn(app, { silent: true, cookie: header(browser) });

    // No screen: straight on to the ordinary sign-in, and the marker is cleared on the way.
    expect(silent.statusCode).toBe(302);
    expect(silent.headers.location).toBe("/api/auth/oidc/start");
    expect(setCookies(silent).find((cookie) => cookie.startsWith(`${DEFAULT_GATE_COOKIE_NAME}=`))).toContain("Max-Age=0");
    expect(store.live()).toHaveLength(0);
    await app.close();
  });

  /*
   * §6.8: the loop guard. A sibling subdomain can set `sq_gerbang` with the same name, domain and
   * path as ours, which overwrites ours outright. Every request would then end the session and
   * every sign-in would be undone before the page loaded. The guard stops that without ever
   * covering a gate that moves: it remembers the gate the OIDC round trip actually saw.
   */
  it("serves the next request after one OIDC round trip when the gate is the one that trip saw", async () => {
    const { app, logs } = setup();
    const forged = gateMarker("99999999-0000-4000-8000-00000000ffff");
    // The forged marker is already there when the sign-in starts, and is still there afterwards.
    const { callback } = await signIn(app, { cookie: `${DEFAULT_GATE_COOKIE_NAME}=${forged}` });

    const browser = new Map(jar(callback));
    browser.set(DEFAULT_GATE_COOKIE_NAME, forged);
    const served = await app.inject({ method: "GET", url: "/workspace", headers: { cookie: header(browser) } });
    expect(served.statusCode).toBe(200);
    expect(logs.map((entry) => entry.event)).toContain("gate.recheck_suppressed");

    // Without the guard the very same request is a refusal, which is what would loop.
    const unguarded = new Map(browser);
    unguarded.delete(recheckCookieName("sq_hub"));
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
    expect(cleared.find((cookie) => cookie.startsWith(`${DEFAULT_GATE_COOKIE_NAME}=`))).toContain("Max-Age=0");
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

  /**
   * §4.3: the check belongs to the shared session resolution, so no module can forget it. Proved
   * by handing each entry point a **valid** session cookie together with a marker belonging to
   * someone else: if any of them reached the record without the gate it would answer instead of
   * refusing. An earlier version of this test sent no session cookie at all, so it stayed green
   * with the entire gate check deleted.
   */
  it("never lets any entry point reach a session the gate has not approved", async () => {
    const { app, auth, store } = setup();
    const { callback } = await signIn(app);
    const browser = new Map(jar(callback));
    browser.set(DEFAULT_GATE_COOKIE_NAME, gateMarker(SID_B));
    const foreign = header(browser);
    expect(foreign).toContain("sq_hub_session=");

    // The first entry point ends the row, the rest then find nothing: both are refusals, and
    // neither is an answer. Checked one at a time, each from a session of its own.
    for (const reach of [
      (cookies: { header: string }) => auth.getSession(cookies),
      (cookies: { header: string }) => auth.getWorkspace(cookies),
      (cookies: { header: string }) => auth.getAccountAccess(cookies),
    ]) {
      const fresh = new Map(jar(await signIn(app).then((signed) => signed.callback)));
      fresh.set(DEFAULT_GATE_COOKIE_NAME, gateMarker(SID_B));
      const live = store.live().length;
      await expect(reach({ header: header(fresh) })).rejects.toMatchObject({
        statusCode: 401,
        code: "GERBANG_BERUBAH",
      });
      // And it ended the row rather than merely refusing it.
      expect(store.live()).toHaveLength(live - 1);
    }
    await app.close();
  });
});

describe("HUB-IMPL-025 §3: the gate cookie cannot be a __Host- cookie", () => {
  it("is scoped to the parent domain in production, which __Host- forbids", () => {
    const cookie = buildGateCookie(DEFAULT_GATE_COOKIE_NAME, gateMarker(SID_A), true);
    expect(cookie).toContain("Domain=sabilulquran.or.id");
  });

  // A browser drops a `__Host-` cookie that carries `Domain` without a word, so the name is
  // refused where it is chosen rather than left to fail invisibly in production.
  it("refuses a configured name that asks for a prefix it cannot honour", () => {
    expect(assertGateCookieName("sq_gerbang_staging")).toBe("sq_gerbang_staging");
    expect(() => assertGateCookieName("__Host-sq_gerbang")).toThrow(/__Host-/);
    expect(() => assertGateCookieName("__Secure-sq_gerbang")).toThrow(/__Secure-/);
    expect(() => assertGateCookieName("sq gerbang")).toThrow();
  });
});
