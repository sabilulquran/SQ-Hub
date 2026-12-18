import Fastify from "fastify";
import { describe, expect, it } from "vitest";

import { launcherAnswer } from "../src/modules/application-access/launcher.js";
import {
  accountFingerprint,
  parseFingerprint,
  withAccountFingerprint,
} from "../src/modules/hub-auth/account-fingerprint.js";
import type {
  HubOidcAuthorizationTransaction,
  HubOidcIdentity,
  HubOidcProviderLike,
} from "../src/modules/hub-auth/oidc-provider.js";
import type {
  HubAccountNote,
  HubAuthStore,
  HubSessionIdentity,
  HubSessionRecord,
} from "../src/modules/hub-auth/repository.js";
import { HubAuthService, maskUsername } from "../src/modules/hub-auth/service.js";
import { HubTokenVault } from "../src/modules/hub-auth/token-vault.js";
import {
  KERJA_OIDC_TRANSACTION_COOKIE_NAME,
  KERJA_SESSION_COOKIE_NAME,
  registerKerjaAuthRoutes,
} from "../src/modules/kerja/routes.js";
import {
  ORGAN_SESSION_COOKIE_NAME,
  registerOrganAuthRoutes,
} from "../src/modules/organ-portal/routes.js";

/**
 * HUB-IMPL-025 / ADR-0019 lapis 1. The owner's case: HCIS open as A, Akun SQ's session held by B,
 * Kerja SQ tapped in the launcher — Kerja SQ must not become B without B being chosen.
 */

const ISSUER = "https://login.sabilulquran.or.id/realms/sq-staff";
const KERJA = "https://kerja.sabilulquran.or.id";
const HOST = { host: "kerja.sabilulquran.or.id" };

const A: HubOidcIdentity = {
  issuer: ISSUER,
  subject: "00000000-0000-4000-8000-0000000000aa",
  displayName: "Pegawai Sintetis",
  username: "198701012020121012",
  email: null,
  emailVerified: null,
};
const B: HubOidcIdentity = {
  issuer: ISSUER,
  subject: "00000000-0000-4000-8000-0000000000bb",
  displayName: "Admin Sintetis",
  username: "sysadmin",
  email: null,
  emailVerified: null,
};

class MemoryStore implements HubAuthStore {
  transactions = new Map<string, { transaction: HubOidcAuthorizationTransaction; expiresAt: Date }>();
  sessions = new Map<string, HubSessionRecord>();
  notes = new Map<string, { cookieName: string; note: HubAccountNote }>();
  revoked: string[] = [];

  async createTransaction(input: { tokenHash: string; transaction: HubOidcAuthorizationTransaction; expiresAt: Date }) {
    this.transactions.set(input.tokenHash, { transaction: input.transaction, expiresAt: input.expiresAt });
  }
  async consumeTransaction(tokenHash: string) {
    const found = this.transactions.get(tokenHash) ?? null;
    this.transactions.delete(tokenHash);
    return found;
  }
  async createSession(input: {
    tokenHash: string;
    identity: HubSessionIdentity;
    accountRefreshTokenCiphertext: string | null;
    replaceSessionTokenHash?: string | null;
    expiresAt: Date;
    steppedUpAt?: Date | null;
  }) {
    if (input.replaceSessionTokenHash) this.sessions.delete(input.replaceSessionTokenHash);
    const record: HubSessionRecord = {
      ...input.identity,
      sessionId: `s${this.sessions.size + 1}-${input.identity.subject.slice(-2)}`,
      accountRefreshTokenCiphertext: input.accountRefreshTokenCiphertext,
      createdAt: new Date(),
      expiresAt: input.expiresAt,
      steppedUpAt: input.steppedUpAt ?? null,
    };
    this.sessions.set(input.tokenHash, record);
    return record;
  }
  async getSession(tokenHash: string) {
    return this.sessions.get(tokenHash) ?? null;
  }
  async updateAccountRefreshToken() {}
  async revokeSession(tokenHash: string) {
    this.revoked.push(tokenHash);
    this.sessions.delete(tokenHash);
  }
  async createAccountNote(input: { tokenHash: string; cookieName: string; note: HubAccountNote }) {
    this.notes.set(input.tokenHash, { cookieName: input.cookieName, note: input.note });
  }
  async readAccountNote(tokenHash: string, cookieName: string) {
    const found = this.notes.get(tokenHash);
    return found && found.cookieName === cookieName && found.note.expiresAt.getTime() > Date.now() ? found.note : null;
  }
  async consumeAccountNote(tokenHash: string, cookieName: string) {
    const found = this.notes.get(tokenHash);
    this.notes.delete(tokenHash);
    return found && found.cookieName === cookieName && found.note.expiresAt.getTime() > Date.now() ? found.note : null;
  }
}

/** Keycloak whose SSO session holds `holder`; it answers every authorization with that account. */
class RealmHoldingOneAccount implements HubOidcProviderLike {
  started: HubOidcAuthorizationTransaction[] = [];
  constructor(public holder: HubOidcIdentity, private readonly acr: string | null = null) {}
  async createAuthorizationRequest(_action?: unknown, stepUp?: { acr: string; maxAgeSeconds: number }) {
    const transaction = { state: "s", codeVerifier: "v", nonce: "n", ...(stepUp ? { stepUp } : {}) };
    return { url: new URL("https://login.example.test/authorize"), transaction };
  }
  async completeAuthorization(_url: URL, transaction: HubOidcAuthorizationTransaction) {
    this.started.push(transaction);
    return {
      identity: this.holder,
      refreshToken: null,
      acr: this.acr,
      authTime: Math.floor(Date.now() / 1000) - 5,
    };
  }
  async refreshAccountAccess(): Promise<never> {
    throw new Error("not used");
  }
  async buildLogoutUrl() {
    return new URL("https://login.example.test/logout?client_id=kerja-sq");
  }
}

function setup(holder: HubOidcIdentity, options: { organ?: boolean; acr?: string | null } = {}) {
  const store = new MemoryStore();
  const realm = new RealmHoldingOneAccount(holder, options.acr ?? null);
  const cookieNames = options.organ
    ? { session: ORGAN_SESSION_COOKIE_NAME, transaction: "sq_organ_oidc_tx" }
    : { session: KERJA_SESSION_COOKIE_NAME, transaction: KERJA_OIDC_TRANSACTION_COOKIE_NAME };
  const auth = new HubAuthService(
    store,
    realm,
    { listAuthorizedApplications: async () => [] },
    { sessionIdleHours: 8, sessionMaxHours: 12, transactionTtlMinutes: 10, secureCookies: true, cookieNames },
    new HubTokenVault("synthetic-client-secret-for-tests"),
  );
  const app = Fastify();
  if (options.organ) {
    registerOrganAuthRoutes(app, {
      auth,
      publicOrigin: "https://organ.sabilulquran.or.id",
      gate: {
        access: { checkAccess: async () => ({ allowed: true }) },
        memberships: { getEffective: async () => ({ organ: "pengurus", positionLabel: null }) },
        applicationKey: "organ",
      },
    });
  } else {
    registerKerjaAuthRoutes(app, { auth, publicOrigin: KERJA, hubOrigin: "https://hub.sabilulquran.or.id" });
  }
  return { app, store, realm, auth };
}

function cookiesOf(response: { headers: Record<string, unknown> }): string[] {
  return ([] as string[]).concat((response.headers["set-cookie"] as string[] | string | undefined) ?? []);
}

function jar(...responses: Array<{ headers: Record<string, unknown> }>): string {
  const values = new Map<string, string>();
  for (const response of responses) {
    for (const cookie of cookiesOf(response)) {
      const [pair] = cookie.split(";");
      const [name, ...rest] = pair!.split("=");
      if (cookie.includes("Max-Age=0")) values.delete(name!);
      else values.set(name!, rest.join("="));
    }
  }
  return [...values].map(([name, value]) => `${name}=${value}`).join("; ");
}

async function signInAs(app: ReturnType<typeof Fastify>, url = "/auth/oidc/start", headers = HOST) {
  const start = await app.inject({ method: "GET", url, headers });
  const callback = await app.inject({ method: "GET", url: "/auth/callback?code=c&state=s", headers: { ...headers, cookie: jar(start) } });
  return { start, callback, cookie: jar(start, callback) };
}

describe("HUB-IMPL-025 §2 sidik akun", () => {
  it("matches the vectors every repository copies", () => {
    expect(accountFingerprint({ issuer: ISSUER, subject: "00000000-0000-4000-8000-000000000001" })).toBe("b5rtPigRsBqUdEFW_JQAG7");
    expect(accountFingerprint({ issuer: `${ISSUER}/`, subject: "00000000-0000-4000-8000-000000000001" })).toBe("b5rtPigRsBqUdEFW_JQAG7");
    expect(accountFingerprint({ issuer: ISSUER, subject: "00000000-0000-4000-8000-000000000002" })).toBe("CO3mkVcZnL590LQXbQN--T");
  });

  it("treats anything that is not a fingerprint as absent", () => {
    expect(parseFingerprint("b5rtPigRsBqUdEFW_JQAG7")).toBe("b5rtPigRsBqUdEFW_JQAG7");
    for (const value of ["", "short", "b5rtPigRsBqUdEFW_JQAG7x", "b5rtPigRsBqUdEFW+JQAG7", ["b5rtPigRsBqUdEFW_JQAG7"], undefined]) {
      expect(parseFingerprint(value)).toBeNull();
    }
  });

  it("masks usernames so two accounts of one person can be told apart without the whole NIP", () => {
    expect(maskUsername("198701012020121012")).toBe("1987••••12");
    expect(maskUsername("sysadmin")).toBe("sysa••••in");
    expect(maskUsername("admin")).toBe("a••••n");
    expect(maskUsername(null)).toBeNull();
  });
});

describe("HUB-IMPL-025 §1 the owner's case: from HCIS as A into Kerja SQ while Akun SQ holds B", () => {
  it("makes no session for B, and shows the screen naming B instead", async () => {
    const { app, store } = setup(B);
    const fromHcis = `/auth/oidc/start?akun=${accountFingerprint(A)}`;
    const { start, callback } = await signInAs(app, fromHcis);

    expect(start.headers.location).toBe("https://login.example.test/authorize");
    expect([...store.transactions.values()]).toHaveLength(0);
    expect(store.sessions.size).toBe(0);
    expect(callback.headers.location).toBe("/akun-berbeda");
    expect(cookiesOf(callback).some((cookie) => cookie.startsWith(`${KERJA_SESSION_COOKIE_NAME}=`) && !cookie.includes("Max-Age=0"))).toBe(false);
    const note = cookiesOf(callback).find((cookie) => cookie.startsWith("__Host-sq_kerja_akun_beda="))!;
    expect(note).toContain("HttpOnly");
    expect(note).toContain("Secure");

    const screen = await app.inject({ method: "GET", url: "/auth/akun-beda", headers: { ...HOST, cookie: jar(callback) } });
    await app.close();
    // "Batal" goes to SQ Hub carrying the account that was asked for (§5.3); never the other's sub.
    expect(screen.json()).toEqual({
      aplikasi: "Kerja SQ",
      jenis: "sso",
      namaTersedia: "Admin Sintetis",
      penggunaTersedia: "sysa••••in",
      batal: `https://hub.sabilulquran.or.id/?akun=${accountFingerprint(A)}`,
    });
    expect(screen.body).not.toContain(B.subject);
  });

  it("carries the expected fingerprint across the redirect and opens Kerja SQ as A when Akun SQ holds A", async () => {
    const { app, store, realm } = setup(A);
    const { callback } = await signInAs(app, `/auth/oidc/start?akun=${accountFingerprint(A)}`);
    await app.close();
    expect(realm.started[0]!.expectedFingerprint).toBe(accountFingerprint(A));
    expect(callback.headers.location).toBe("/");
    expect([...store.sessions.values()].map((session) => session.subject)).toEqual([A.subject]);
  });

  it("keeps the old behaviour without `akun`, and ignores a value that is not a fingerprint", async () => {
    for (const url of ["/auth/oidc/start", "/auth/oidc/start?akun=nonsense"]) {
      const { app, store, realm } = setup(B);
      await signInAs(app, url);
      await app.close();
      expect(realm.started[0]!.expectedFingerprint).toBeUndefined();
      expect([...store.sessions.values()].map((session) => session.subject)).toEqual([B.subject]);
    }
  });
});

describe("HUB-IMPL-025 §4.2 a session already in Kerja SQ", () => {
  it("goes straight in when it is the account meant, without OIDC", async () => {
    const { app } = setup(A);
    const { cookie } = await signInAs(app);
    const again = await app.inject({ method: "GET", url: `/auth/oidc/start?akun=${accountFingerprint(A)}`, headers: { ...HOST, cookie } });
    await app.close();
    expect(again.headers.location).toBe("/");
  });

  it("neither uses nor ends a session of another account: the screen asks", async () => {
    const { app, store } = setup(B);
    const { cookie } = await signInAs(app);
    const fromHcis = await app.inject({ method: "GET", url: `/auth/oidc/start?akun=${accountFingerprint(A)}`, headers: { ...HOST, cookie } });
    expect(fromHcis.headers.location).toBe("/akun-berbeda");
    expect(store.revoked).toEqual([]);
    expect(store.sessions.size).toBe(1);
    const screen = await app.inject({ method: "GET", url: "/auth/akun-beda", headers: { ...HOST, cookie: jar({ headers: { "set-cookie": cookie.split("; ") } }, fromHcis) } });
    await app.close();
    expect(screen.json()).toMatchObject({ jenis: "sesi-lokal", namaTersedia: "Admin Sintetis" });
  });
});

describe("HUB-IMPL-025 §5.2 the screen's actions", () => {
  async function onScreen(holder: HubOidcIdentity) {
    const env = setup(holder);
    const { callback } = await signInAs(env.app, `/auth/oidc/start?akun=${accountFingerprint(A)}`);
    return { ...env, cookie: jar(callback) };
  }

  it("refuses an action without this application's Origin", async () => {
    const { app, cookie } = await onScreen(B);
    const none = await app.inject({ method: "POST", url: "/auth/akun-beda/lanjut", headers: { ...HOST, cookie } });
    const other = await app.inject({ method: "POST", url: "/auth/akun-beda/lanjut", headers: { ...HOST, cookie, origin: "https://hcis.sabilulquran.or.id" } });
    await app.close();
    expect(none.statusCode).toBe(403);
    expect(other.statusCode).toBe(403);
  });

  it("'Lanjut sebagai B' is pinned to B, and each note acts once", async () => {
    const { app, cookie } = await onScreen(B);
    const first = await app.inject({ method: "POST", url: "/auth/akun-beda/lanjut", headers: { ...HOST, cookie, origin: KERJA } });
    const second = await app.inject({ method: "POST", url: "/auth/akun-beda/lanjut", headers: { ...HOST, cookie, origin: KERJA } });
    await app.close();
    expect(first.json()).toEqual({ redirect: `/api/auth/oidc/start?akun=${accountFingerprint(B)}` });
    expect(second.statusCode).toBe(404);
  });

  it("keeps the choice when Akun SQ's logout address cannot be built yet", async () => {
    const { app, cookie, realm } = await onScreen(B);
    const working = realm.buildLogoutUrl.bind(realm);
    realm.buildLogoutUrl = async () => {
      throw new Error("discovery unavailable");
    };
    const failed = await app.inject({ method: "POST", url: "/auth/akun-beda/pakai-yang-diminta", headers: { ...HOST, cookie, origin: KERJA } });
    realm.buildLogoutUrl = working;
    const retried = await app.inject({ method: "POST", url: "/auth/akun-beda/pakai-yang-diminta", headers: { ...HOST, cookie, origin: KERJA } });
    await app.close();
    expect(failed.statusCode).toBe(500);
    expect(retried.json()).toEqual({ redirect: "https://login.example.test/logout?client_id=kerja-sq" });
  });

  it("counts only this host's own continuation cookie, never one a sibling subdomain could plant", () => {
    const { auth } = setup(A);
    expect(auth.hasContinuation("sq_kerja_akun_lanjut_ada=1; sq_kerja_akun_lanjut=x")).toBe(false);
    expect(auth.hasContinuation("__Host-sq_kerja_akun_lanjut_ada=1")).toBe(true);
  });

  it("'Masuk dengan akun yang tadi' signs B out of Akun SQ and comes back meaning A", async () => {
    const { app, cookie, realm, store } = await onScreen(B);
    const chosen = await app.inject({ method: "POST", url: "/auth/akun-beda/pakai-yang-diminta", headers: { ...HOST, cookie, origin: KERJA } });
    expect(chosen.json()).toEqual({ redirect: "https://login.example.test/logout?client_id=kerja-sq" });
    const continuation = cookiesOf(chosen).find((value) => value.startsWith("__Host-sq_kerja_akun_lanjut="))!;
    expect(continuation).toContain("HttpOnly");
    const marker = cookiesOf(chosen).find((value) => value.startsWith("__Host-sq_kerja_akun_lanjut_ada="))!;
    expect(marker).not.toContain("HttpOnly");

    // Back from Keycloak's logout, Akun SQ now holds A: the start route without `akun` uses the
    // continuation once, and the login is checked against A.
    realm.holder = A;
    const back = await app.inject({ method: "GET", url: "/auth/oidc/start", headers: { ...HOST, cookie: jar(chosen) } });
    expect(cookiesOf(back).some((value) => value.startsWith("__Host-sq_kerja_akun_lanjut=;") && value.includes("Max-Age=0"))).toBe(true);
    const callback = await app.inject({ method: "GET", url: "/auth/callback?code=c&state=s", headers: { ...HOST, cookie: jar(back) } });
    await app.close();
    expect(realm.started.at(-1)!.expectedFingerprint).toBe(accountFingerprint(A));
    expect(callback.headers.location).toBe("/");
    expect([...store.sessions.values()].map((session) => session.subject)).toEqual([A.subject]);
  });

  it("an explicit `akun` wins over a waiting continuation and deletes it", async () => {
    const { app, cookie, store } = await onScreen(B);
    const chosen = await app.inject({ method: "POST", url: "/auth/akun-beda/pakai-yang-diminta", headers: { ...HOST, cookie, origin: KERJA } });
    const start = await app.inject({ method: "GET", url: `/auth/oidc/start?akun=${accountFingerprint(B)}`, headers: { ...HOST, cookie: jar(chosen) } });
    await app.close();
    expect(cookiesOf(start).some((value) => value.startsWith("__Host-sq_kerja_akun_lanjut=;") && value.includes("Max-Age=0"))).toBe(true);
    expect([...store.transactions.values()].map((entry) => entry.transaction.expectedFingerprint)).toEqual([accountFingerprint(B)]);
    expect([...store.notes.values()].some((entry) => entry.note.kind === "lanjut")).toBe(false);
  });

  it("ends the local session of the other account only on the person's own POST", async () => {
    const { app, store } = setup(B);
    const { cookie } = await signInAs(app);
    const fromHcis = await app.inject({ method: "GET", url: `/auth/oidc/start?akun=${accountFingerprint(A)}`, headers: { ...HOST, cookie } });
    const both = `${cookie}; ${jar(fromHcis)}`;
    const chosen = await app.inject({ method: "POST", url: "/auth/akun-beda/pakai-yang-diminta", headers: { ...HOST, cookie: both, origin: KERJA } });
    await app.close();
    expect(chosen.json()).toEqual({ redirect: `/api/auth/oidc/start?akun=${accountFingerprint(A)}` });
    expect(store.sessions.size).toBe(0);
    expect(cookiesOf(chosen).some((value) => value.startsWith(`${KERJA_SESSION_COOKIE_NAME}=;`))).toBe(true);
  });
});

describe("HUB-IMPL-025 §4.4 / ADR-0019 D7 step-up is bound to the member's own account", () => {
  const ORGAN = { host: "organ.sabilulquran.or.id" };

  it("refuses a step-up that Keycloak answers with another account, and leaves the member's session", async () => {
    const { app, store, realm } = setup(A, { organ: true, acr: "2" });
    const { cookie } = await signInAs(app, "/auth/oidc/start", ORGAN);
    expect(store.sessions.size).toBe(1);
    realm.holder = B;
    const start = await app.inject({ method: "GET", url: "/auth/oidc/start?stepUp=1", headers: { ...ORGAN, cookie } });
    const callback = await app.inject({ method: "GET", url: "/auth/callback?code=c&state=s", headers: { ...ORGAN, cookie: `${cookie}; ${jar(start)}` } });
    await app.close();
    expect(callback.headers.location).toBe("/?authError=organ_step_up_failed");
    expect([...store.sessions.values()].map((session) => [session.subject, session.steppedUpAt])).toEqual([[A.subject, null]]);
  });

  it("ignores `akun` on a step-up", async () => {
    const { app, realm } = setup(A, { organ: true, acr: "2" });
    const { cookie } = await signInAs(app, "/auth/oidc/start", ORGAN);
    await app.inject({ method: "GET", url: `/auth/oidc/start?stepUp=1&akun=${accountFingerprint(B)}`, headers: { ...ORGAN, cookie } });
    await app.close();
    expect(realm.started.every((transaction) => transaction.expectedFingerprint === undefined)).toBe(true);
  });
});

describe("HUB-IMPL-025 §3 launcher links carry the account", () => {
  it("adds launchUrl and hubUrl, keeping canonicalUrl and its own query", async () => {
    const source = {
      listAuthorizedApplications: async () => [
        { applicationKey: "kerja-sq", name: "Kerja SQ", canonicalUrl: "https://kerja.sabilulquran.or.id/" },
        { applicationKey: "hcis", name: "HCIS", canonicalUrl: "https://hcis.sabilulquran.or.id/?x=1" },
      ],
    };
    const answer = await launcherAnswer(source, A, "https://hub.sabilulquran.or.id");
    const akun = accountFingerprint(A);
    expect(answer.hubUrl).toBe(`https://hub.sabilulquran.or.id/?akun=${akun}`);
    expect(answer.applications).toEqual([
      { key: "kerja-sq", name: "Kerja SQ", canonicalUrl: "https://kerja.sabilulquran.or.id/", launchUrl: `https://kerja.sabilulquran.or.id/?akun=${akun}` },
      { key: "hcis", name: "HCIS", canonicalUrl: "https://hcis.sabilulquran.or.id/?x=1", launchUrl: `https://hcis.sabilulquran.or.id/?x=1&akun=${akun}` },
    ]);
    expect(withAccountFingerprint("not a url", akun)).toBe("not a url");
  });
});
