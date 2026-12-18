import { describe, expect, it } from "vitest";

import type {
  HubOidcAction,
  HubOidcAuthorizationTransaction,
  HubOidcProviderLike,
} from "../src/modules/hub-auth/oidc-provider.js";
import type {
  HubAuthStore,
  HubRequestContext,
  HubSessionIdentity,
  HubSessionRecord,
} from "../src/modules/hub-auth/repository.js";
import {
  HUB_OIDC_TRANSACTION_COOKIE_NAME,
  HUB_SESSION_COOKIE_NAME,
  HubAuthService,
  hubBrowserCookies,
} from "../src/modules/hub-auth/service.js";
import { HubTokenVault } from "../src/modules/hub-auth/token-vault.js";
import type {
  HubWorkspaceApplication,
  HubWorkspaceApplicationSource,
} from "../src/modules/hub-auth/workspace-repository.js";

const context: HubRequestContext = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest",
};

class MemoryStore implements HubAuthStore {
  transaction: {
    tokenHash: string;
    transaction: HubOidcAuthorizationTransaction;
    expiresAt: Date;
  } | null = null;
  session: {
    tokenHash: string;
    identity: HubSessionIdentity;
    record: HubSessionRecord;
  } | null = null;
  revokedHash: string | null = null;
  /** Rows survive revocation here, as they do in the table, so §5 can still read whose they were. */
  peeked = new Map<string, HubSessionRecord>();
  rotatedCiphertext: string | null = null;

  async createTransaction(input: {
    tokenHash: string;
    transaction: HubOidcAuthorizationTransaction;
    expiresAt: Date;
  }) {
    this.transaction = input;
  }

  async consumeTransaction(tokenHash: string) {
    if (!this.transaction || this.transaction.tokenHash !== tokenHash) return null;
    const current = this.transaction;
    this.transaction = null;
    return {
      transaction: current.transaction,
      expiresAt: current.expiresAt,
    };
  }

  async createSession(input: {
    tokenHash: string;
    identity: HubSessionIdentity;
    accountRefreshTokenCiphertext: string | null;
    replaceSessionTokenHash?: string | null;
    expiresAt: Date;
    context: HubRequestContext;
    steppedUpAt?: Date | null;
    oidcSid?: string | null;
  }) {
    let effectiveExpiresAt = input.expiresAt;
    if (input.replaceSessionTokenHash) {
      if (!this.session || this.session.tokenHash !== input.replaceSessionTokenHash) {
        throw new Error("replacement session is no longer active");
      }
      this.revokedHash = input.replaceSessionTokenHash;
      effectiveExpiresAt = this.session.record.expiresAt;
    }

    const record: HubSessionRecord = {
      sessionId: "session-001",
      issuer: input.identity.issuer,
      subject: input.identity.subject,
      displayName: input.identity.displayName,
      username: input.identity.username,
      email: input.identity.email,
      emailVerified: input.identity.emailVerified,
      accountRefreshTokenCiphertext: input.accountRefreshTokenCiphertext,
      createdAt: new Date(),
      expiresAt: effectiveExpiresAt,
      steppedUpAt: input.steppedUpAt ?? null,
      oidcSid: input.oidcSid ?? null,
    };
    this.session = { tokenHash: input.tokenHash, identity: input.identity, record };
    this.peeked.set(input.tokenHash, record);
    return record;
  }

  async getSession(tokenHash: string) {
    return this.session?.tokenHash === tokenHash ? this.session.record : null;
  }

  async peekSessionIdentity(tokenHash: string) {
    const record = this.peeked.get(tokenHash);
    return record ? { issuer: record.issuer, subject: record.subject } : null;
  }

  async updateAccountRefreshToken(sessionId: string, ciphertext: string) {
    if (this.session?.record.sessionId !== sessionId) return;
    this.rotatedCiphertext = ciphertext;
    this.session.record.accountRefreshTokenCiphertext = ciphertext;
  }

  async revokeSession(tokenHash: string) {
    this.revokedHash = tokenHash;
    if (this.session?.tokenHash === tokenHash) this.session = null;
  }

  async revokeSessionsOfOidcSid(sid: string) {
    if (this.session?.record.oidcSid !== sid) return 0;
    this.revokedHash = this.session.tokenHash;
    this.session = null;
    return 1;
  }
}

class FakeOidcProvider implements HubOidcProviderLike {
  readonly transaction = {
    state: "state-001",
    codeVerifier: "verifier-001",
    nonce: "nonce-001",
  };
  completedWith: HubOidcAuthorizationTransaction | null = null;
  requestedAction: HubOidcAction | undefined;
  refreshInput: string | null = null;
  /** What the realm answers with. Undefined is a realm that said nothing, which is not proof. */
  acr: string | undefined;
  authTime: number | undefined;
  /** HUB-IMPL-025: the SSO session this realm hands back. */
  sid: string | null = "f1a2b3c4-0000-4000-8000-000000000001";
  silentRequested = false;
  logoutHint: string | null | undefined;

  async createAuthorizationRequest(
    action?: HubOidcAction,
    stepUp?: { acr: string; maxAgeSeconds: number },
    silent?: boolean,
  ) {
    this.requestedAction = action;
    this.silentRequested = Boolean(silent);
    return {
      url: new URL("https://login.example.test/authorize"),
      // As the real provider does: the requirement rides along in the transaction, because the
      // callback has nothing to hold the answer against without it.
      transaction: { ...this.transaction, ...(stepUp ? { stepUp } : {}), ...(silent ? { silent: true } : {}) },
    };
  }

  async completeAuthorization(
    _currentUrl: URL,
    transaction: HubOidcAuthorizationTransaction,
  ) {
    this.completedWith = transaction;
    return {
      identity: {
        issuer: "https://login.sabilulquran.or.id/realms/sq-staff-staging",
        subject: "opaque-subject",
        displayName: "SQ Hub UAT",
        username: "19870001",
        email: "uat@example.test",
        emailVerified: true,
      },
      refreshToken: "refresh-token-plaintext",
      sid: this.sid,
      idToken: "synthetic.id.token",
      ...(this.acr === undefined ? {} : { acr: this.acr }),
      ...(this.authTime === undefined ? {} : { authTime: this.authTime }),
    };
  }

  async refreshAccountAccess(refreshToken: string) {
    this.refreshInput = refreshToken;
    return {
      accessToken: "short-lived-account-access",
      refreshToken: "rotated-refresh-token",
    };
  }

  async buildLogoutUrl(idTokenHint?: string | null) {
    this.logoutHint = idTokenHint;
    return new URL("https://login.example.test/logout");
  }
}

class FakeWorkspaceSource implements HubWorkspaceApplicationSource {
  applications: HubWorkspaceApplication[] = [
    {
      applicationKey: "hcis",
      name: "HCIS",
      canonicalUrl: "https://hcis-staging.sabilulquran.or.id",
    },
  ];

  async listAuthorizedApplications() {
    return this.applications;
  }
}

function service(platformAdministration = false, organ: "pembina" | "pengurus" | "pengawas" | null = null) {
  const store = new MemoryStore();
  const provider = new FakeOidcProvider();
  const workspace = new FakeWorkspaceSource();
  const vault = new HubTokenVault("synthetic-client-secret-for-tests");
  const auth = new HubAuthService(
    store,
    provider,
    workspace,
    {
      sessionIdleHours: 8,
      sessionMaxHours: 12,
      transactionTtlMinutes: 10,
      secureCookies: true,
    },
    vault,
    {
      canUseAdmin: async () => platformAdministration,
    },
    { getEffective: async () => (organ ? { organ } : null) },
  );
  return { auth, store, provider, vault };
}

function cookieValue(setCookie: string, name: string) {
  const first = setCookie.split(";", 1)[0] ?? "";
  const prefix = `${name}=`;
  if (!first.startsWith(prefix)) throw new Error(`missing ${name} cookie`);
  return first.slice(prefix.length);
}

function named(setCookies: string[], name: string): string {
  const found = setCookies.find((cookie) => cookie.startsWith(`${name}=`));
  if (!found) throw new Error(`missing ${name} cookie`);
  return found;
}

/**
 * HUB-IMPL-025 §4.3: the service reads everything from the browser's cookies now, so a test
 * hands it the cookies the previous response set, exactly as a browser would.
 */
function browser(...setCookies: Array<string | undefined>) {
  return hubBrowserCookies(
    setCookies
      .filter((cookie): cookie is string => Boolean(cookie))
      .map((cookie) => cookie.split(";", 1)[0] ?? "")
      .join("; "),
  );
}

async function signedIn(auth: ReturnType<typeof service>["auth"], returnPath: "/" | "/account" = "/") {
  const begin = await auth.beginLogin({ returnPath });
  const completed = await auth.completeLogin(
    new URL("https://hub-staging.sabilulquran.or.id/auth/callback?code=opaque&state=state-001"),
    browser(...begin.setCookies),
    context,
  );
  return { completed, cookies: browser(...completed.setCookies) };
}

describe("HubAuthService", () => {
  it("keeps OIDC transaction material server-side behind an opaque secure cookie", async () => {
    const { auth, store } = service();
    const result = await auth.beginLogin({ returnPath: "/account" });
    const setCookie = named(result.setCookies, HUB_OIDC_TRANSACTION_COOKIE_NAME);
    const rawCookie = cookieValue(setCookie, HUB_OIDC_TRANSACTION_COOKIE_NAME);

    expect(result.authorizationUrl.href).toBe("https://login.example.test/authorize");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Lax");
    expect(setCookie).toContain("Secure");
    expect(setCookie).not.toContain("state-001");
    expect(setCookie).not.toContain("verifier-001");
    expect(store.transaction?.transaction.returnPath).toBe("/account");
    expect(store.transaction?.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(store.transaction?.tokenHash).not.toBe(rawCookie);
  });

  it("passes only typed account actions into the OIDC provider", async () => {
    const { auth, provider } = service();

    await auth.beginLogin({ action: "UPDATE_PASSWORD", returnPath: "/account" });

    expect(provider.requestedAction).toBe("UPDATE_PASSWORD");
  });

  it("encrypts delegated refresh token at rest and returns only opaque Hub cookies", async () => {
    const { auth, store, provider, vault } = service();
    const begin = await auth.beginLogin({ returnPath: "/account" });

    const completed = await auth.completeLogin(
      new URL("https://hub-staging.sabilulquran.or.id/auth/callback?code=opaque&state=state-001"),
      browser(...begin.setCookies),
      context,
    );

    expect(provider.completedWith?.returnPath).toBe("/account");
    expect(store.transaction).toBeNull();
    expect(store.session?.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(store.session?.identity.subject).toBe("opaque-subject");
    expect(store.session?.identity.username).toBe("19870001");
    expect(store.session?.record.accountRefreshTokenCiphertext).toBeTruthy();
    expect(store.session?.record.accountRefreshTokenCiphertext).not.toContain(
      "refresh-token-plaintext",
    );
    expect(
      vault.open(store.session!.record.accountRefreshTokenCiphertext!),
    ).toBe("refresh-token-plaintext");
    expect(completed.returnPath).toBe("/account");
    expect(completed.setCookies[0]).toContain(`${HUB_SESSION_COOKIE_NAME}=`);
    expect(completed.setCookies[0]).toContain("HttpOnly");
    expect(completed.setCookies[0]).not.toContain("opaque-subject");
    expect(completed.setCookies.join(";")).not.toContain("refresh-token-plaintext");

    await expect(
      auth.completeLogin(
        new URL("https://hub-staging.sabilulquran.or.id/auth/callback"),
        browser(...begin.setCookies),
        context,
      ),
    ).rejects.toMatchObject({ code: "OIDC_TRANSACTION_EXPIRED" });
  });

  it("binds an account action to the current principal and replaces the old Hub session", async () => {
    const { auth, store } = service();
    const { completed: initialCompleted, cookies: oldCookies } = await signedIn(auth, "/account");
    const oldSessionToken = cookieValue(named(initialCompleted.setCookies, HUB_SESSION_COOKIE_NAME), HUB_SESSION_COOKIE_NAME);

    const action = await auth.beginLogin({
      action: "UPDATE_PASSWORD",
      returnPath: "/account",
      replaceSession: oldCookies,
    });
    expect(store.transaction?.transaction.expectedSubject).toBe("opaque-subject");
    expect(store.transaction?.transaction.expectedIssuer).toBe(
      "https://login.sabilulquran.or.id/realms/sq-staff-staging",
    );
    expect(store.transaction?.transaction.replaceSessionTokenHash).toMatch(
      /^[a-f0-9]{64}$/,
    );
    expect(store.transaction?.transaction.replaceSessionTokenHash).not.toBe(
      oldSessionToken,
    );

    const completed = await auth.completeLogin(
      new URL("https://hub-staging.sabilulquran.or.id/auth/callback"),
      browser(...action.setCookies, ...initialCompleted.setCookies),
      context,
    );
    const newSessionToken = cookieValue(named(completed.setCookies, HUB_SESSION_COOKIE_NAME), HUB_SESSION_COOKIE_NAME);

    expect(newSessionToken).not.toBe(oldSessionToken);
    expect(store.revokedHash).toMatch(/^[a-f0-9]{64}$/);
    expect(store.revokedHash).not.toBe(oldSessionToken);
    await expect(auth.getSession(oldCookies)).rejects.toMatchObject({
      code: "UNAUTHENTICATED",
    });
    await expect(auth.getSession(browser(...completed.setCookies))).resolves.toMatchObject({
      subject: "opaque-subject",
    });
  });

  it("caps a replacement session to the previous absolute expiry", async () => {
    const { auth, store } = service();
    const { completed: initialCompleted, cookies: oldCookies } = await signedIn(auth, "/account");
    const cappedAt = new Date(Date.now() + 30 * 60 * 1000);
    store.session!.record.expiresAt = cappedAt;

    const action = await auth.beginLogin({
      action: "UPDATE_PASSWORD",
      returnPath: "/account",
      replaceSession: oldCookies,
    });
    await auth.completeLogin(
      new URL("https://hub-staging.sabilulquran.or.id/auth/callback"),
      browser(...action.setCookies, ...initialCompleted.setCookies),
      context,
    );

    // ADR-0019 D2: the cookie no longer carries the lifetime — it dies with the browser — so the
    // cap is read where it now lives, on the session row itself.
    expect(store.session?.record.expiresAt).toEqual(cappedAt);
  });

  it("rejects an identity switch while preserving the original Hub session", async () => {
    const { auth, store, provider } = service();
    const { completed: initialCompleted, cookies: oldCookies } = await signedIn(auth, "/account");

    const action = await auth.beginLogin({
      action: "UPDATE_PASSWORD",
      returnPath: "/account",
      replaceSession: oldCookies,
    });
    provider.completeAuthorization = async () => ({
      identity: {
        issuer: "https://login.sabilulquran.or.id/realms/sq-staff-staging",
        subject: "different-subject",
        displayName: "Different User",
        username: "99999999",
        email: "different@example.test",
        emailVerified: true,
      },
      refreshToken: "different-refresh-token",
      sid: "f1a2b3c4-0000-4000-8000-000000000001",
      idToken: "synthetic.id.token",
      acr: null,
      authTime: null,
    });

    await expect(
      auth.completeLogin(
        new URL("https://hub-staging.sabilulquran.or.id/auth/callback"),
        browser(...action.setCookies, ...initialCompleted.setCookies),
        context,
      ),
    ).rejects.toMatchObject({
      statusCode: 400,
      code: "OIDC_IDENTITY_SWITCH_REJECTED",
      returnPath: "/account",
    });

    expect(store.revokedHash).toBeNull();
    await expect(auth.getSession(oldCookies)).resolves.toMatchObject({
      subject: "opaque-subject",
    });
  });

  it("preserves the native account return path when a provider action fails", async () => {
    const { auth, provider } = service();
    const begin = await auth.beginLogin({ action: "UPDATE_PASSWORD", returnPath: "/account" });
    provider.completeAuthorization = async () => {
      throw new Error("synthetic provider cancellation");
    };

    await expect(
      auth.completeLogin(
        new URL("https://hub-staging.sabilulquran.or.id/auth/callback?error=access_denied"),
        browser(...begin.setCookies),
        context,
      ),
    ).rejects.toMatchObject({
      code: "OIDC_COMPLETION_FAILED",
      returnPath: "/account",
    });
  });

  it("refreshes delegated account access server-side and persists rotated refresh token encrypted", async () => {
    const { auth, store, provider, vault } = service();
    const { cookies } = await signedIn(auth, "/account");

    const delegated = await auth.getAccountAccess(cookies);

    expect(delegated.accessToken).toBe("short-lived-account-access");
    expect(provider.refreshInput).toBe("refresh-token-plaintext");
    expect(store.rotatedCiphertext).toBeTruthy();
    expect(store.rotatedCiphertext).not.toContain("rotated-refresh-token");
    expect(vault.open(store.rotatedCiphertext!)).toBe("rotated-refresh-token");
  });

  it("requires reauthentication when an older Hub session has no delegated refresh token", async () => {
    const { auth, store } = service();
    const { cookies } = await signedIn(auth);
    store.session!.record.accountRefreshTokenCiphertext = null;

    await expect(auth.getAccountAccess(cookies)).rejects.toMatchObject({
      statusCode: 428,
      code: "ACCOUNT_REAUTH_REQUIRED",
    });
  });

  it("offers the governance view and organ badge only with an effective organ membership (HUB-IMPL-021)", async () => {
    for (const organ of [null, "pengurus"] as const) {
      const { auth } = service(false, organ);
      const { completed, cookies } = await signedIn(auth);
      const workspace = await auth.getWorkspace(cookies);
      // AC 1 / §5: members land on Ringkasan Yayasan; everyone else on Beranda.
      expect(completed.returnPath).toBe(organ ? "/yayasan" : "/");
      expect(workspace.capabilities.governanceView).toBe(organ !== null);
      expect(workspace.user.organ).toBe(organ ?? undefined);
    }
  });

  it("keeps the Akun SQ return path for members who start an account action", async () => {
    const { auth } = service(false, "pembina");
    const { completed } = await signedIn(auth, "/account");
    expect(completed.returnPath).toBe("/account");
  });

  it("returns a browser workspace without exposing delegated identity material", async () => {
    const { auth } = service(true);
    const { cookies } = await signedIn(auth);

    const workspace = await auth.getWorkspace(cookies);
    expect(workspace).toEqual({
      user: { displayName: "SQ Hub UAT", initials: "SH" },
      applications: [
        {
          key: "hcis",
          name: "HCIS",
          canonicalUrl: "https://hcis-staging.sabilulquran.or.id",
        },
      ],
      capabilities: { platformAdministration: true, governanceView: false },
    });
    expect(JSON.stringify(workspace)).not.toContain("opaque-subject");
    expect(JSON.stringify(workspace)).not.toContain("refresh-token");
  });

  it("rejects a missing Hub session and revokes an authenticated session on logout", async () => {
    const { auth, store, provider } = service();
    await expect(auth.getWorkspace(hubBrowserCookies(undefined))).rejects.toMatchObject({
      statusCode: 401,
      code: "UNAUTHENTICATED",
    });

    const { completed, cookies } = await signedIn(auth);
    const sessionToken = cookieValue(named(completed.setCookies, HUB_SESSION_COOKIE_NAME), HUB_SESSION_COOKIE_NAME);
    const result = await auth.logout(cookies, context);

    expect(store.revokedHash).toMatch(/^[a-f0-9]{64}$/);
    expect(store.revokedHash).not.toBe(sessionToken);
    // HUB-IMPL-025 §4.5: the session cookie, the gate marker and the ID token all go.
    expect(result.clearCookies.every((cookie) => cookie.includes("Max-Age=0"))).toBe(true);
    expect(result.clearCookies.join(" ")).toContain("sq_gerbang=");
    expect(result.clearCookies.join(" ")).toContain("sq_hub_idt=");
    expect(provider.logoutHint).toBe("synthetic.id.token");
    expect(result.logoutUrl?.href).toBe("https://login.example.test/logout");
  });
});

/**
 * ORGAN-IMPL-001 §4.2 / ADR-0012 D4. A step-up is only a step-up if the realm answered with the
 * level that was asked for, and answered it just now. Everything below the bar must leave no
 * session at all, because a session is what the decision routes read `stepped_up_at` from.
 */
describe("ADR-0012 D4 step-up is verified, not trusted", () => {
  const stepUp = { acr: "2", maxAgeSeconds: 900 };

  async function stepUpLogin(_provider: FakeOidcProvider, auth: ReturnType<typeof service>["auth"]) {
    const started = await auth.beginLogin({ stepUp });
    return auth.completeLogin(
      new URL("https://hub.example.test/api/auth/callback?code=abc&state=state-001"),
      browser(...started.setCookies),
      context,
    );
  }

  it("admits a login that reached the level, and records when", async () => {
    const { auth, store, provider } = service();
    provider.acr = "2";
    provider.authTime = Math.floor(Date.now() / 1000) - 5;
    await stepUpLogin(provider, auth);
    expect(provider.completedWith?.stepUp).toEqual(stepUp);
    expect(store.session?.record.steppedUpAt).toBeInstanceOf(Date);
  });

  it.each([
    ["a lower level", "1", 0],
    ["no level at all", undefined, 0],
    ["the right level but a stale authentication", "2", 1_000],
  ])("refuses %s, and mints no session", async (_label, acr, ageSeconds) => {
    const { auth, store, provider } = service();
    provider.acr = acr;
    provider.authTime = Math.floor(Date.now() / 1000) - (ageSeconds as number) - 5;
    await expect(stepUpLogin(provider, auth)).rejects.toThrow(/OIDC_STEP_UP_FAILED|dua langkah/);
    expect(store.session).toBeNull();
  });

  it("leaves an ordinary sign-in unstepped", async () => {
    const { auth, store, provider } = service();
    provider.acr = "1";
    await signedIn(auth);
    expect(store.session?.record.steppedUpAt).toBeNull();
  });
});
