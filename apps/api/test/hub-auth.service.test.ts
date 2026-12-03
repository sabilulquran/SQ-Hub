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
    };
    this.session = { tokenHash: input.tokenHash, identity: input.identity, record };
    return record;
  }

  async getSession(tokenHash: string) {
    return this.session?.tokenHash === tokenHash ? this.session.record : null;
  }

  async updateAccountRefreshToken(sessionId: string, ciphertext: string) {
    if (this.session?.record.sessionId !== sessionId) return;
    this.rotatedCiphertext = ciphertext;
    this.session.record.accountRefreshTokenCiphertext = ciphertext;
  }

  async revokeSession(tokenHash: string) {
    this.revokedHash = tokenHash;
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

  async createAuthorizationRequest(
    action?: HubOidcAction,
    stepUp?: { acr: string; maxAgeSeconds: number },
  ) {
    this.requestedAction = action;
    return {
      url: new URL("https://login.example.test/authorize"),
      // As the real provider does: the requirement rides along in the transaction, because the
      // callback has nothing to hold the answer against without it.
      transaction: { ...this.transaction, ...(stepUp ? { stepUp } : {}) },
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

  async buildLogoutUrl() {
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

describe("HubAuthService", () => {
  it("keeps OIDC transaction material server-side behind an opaque secure cookie", async () => {
    const { auth, store } = service();
    const result = await auth.beginLogin(undefined, "/account");
    const rawCookie = cookieValue(result.setCookie, HUB_OIDC_TRANSACTION_COOKIE_NAME);

    expect(result.authorizationUrl.href).toBe("https://login.example.test/authorize");
    expect(result.setCookie).toContain("HttpOnly");
    expect(result.setCookie).toContain("SameSite=Lax");
    expect(result.setCookie).toContain("Secure");
    expect(result.setCookie).not.toContain("state-001");
    expect(result.setCookie).not.toContain("verifier-001");
    expect(store.transaction?.transaction.returnPath).toBe("/account");
    expect(store.transaction?.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(store.transaction?.tokenHash).not.toBe(rawCookie);
  });

  it("passes only typed account actions into the OIDC provider", async () => {
    const { auth, provider } = service();

    await auth.beginLogin("UPDATE_PASSWORD", "/account");

    expect(provider.requestedAction).toBe("UPDATE_PASSWORD");
  });

  it("encrypts delegated refresh token at rest and returns only opaque Hub cookies", async () => {
    const { auth, store, provider, vault } = service();
    const begin = await auth.beginLogin(undefined, "/account");
    const transactionToken = cookieValue(begin.setCookie, HUB_OIDC_TRANSACTION_COOKIE_NAME);

    const completed = await auth.completeLogin(
      new URL("https://hub-staging.sabilulquran.or.id/auth/callback?code=opaque&state=state-001"),
      transactionToken,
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
        transactionToken,
        context,
      ),
    ).rejects.toMatchObject({ code: "OIDC_TRANSACTION_EXPIRED" });
  });

  it("keeps the re-checked return path on an expired transaction, never an unchecked one", async () => {
    const { auth, store, provider } = service();
    const begin = await auth.beginLogin(undefined, "/admin/access?orang=19870001");
    const token = cookieValue(begin.setCookie, HUB_OIDC_TRANSACTION_COOKIE_NAME);
    store.transaction!.expiresAt = new Date(Date.now() - 1_000);

    await expect(
      auth.completeLogin(new URL("https://hub-staging.sabilulquran.or.id/auth/callback?code=x&state=state-001"), token, context),
    ).rejects.toMatchObject({ code: "OIDC_TRANSACTION_EXPIRED", returnPath: "/admin/access?orang=19870001" });
    expect(provider.completedWith).toBeNull();

    // A tampered stored value is checked again and only "/" comes back.
    const tampered = await auth.beginLogin(undefined, "/");
    const tamperedToken = cookieValue(tampered.setCookie, HUB_OIDC_TRANSACTION_COOKIE_NAME);
    store.transaction!.transaction.returnPath = "/\t/evil.example";
    store.transaction!.expiresAt = new Date(Date.now() - 1_000);
    await expect(
      auth.completeLogin(new URL("https://hub-staging.sabilulquran.or.id/auth/callback"), tamperedToken, context),
    ).rejects.toMatchObject({ code: "OIDC_TRANSACTION_EXPIRED", returnPath: "/" });
  });

  it("binds an account action to the current principal and replaces the old Hub session", async () => {
    const { auth, store } = service();
    const initial = await auth.beginLogin(undefined, "/account");
    const initialTransactionToken = cookieValue(
      initial.setCookie,
      HUB_OIDC_TRANSACTION_COOKIE_NAME,
    );
    const initialCompleted = await auth.completeLogin(
      new URL("https://hub-staging.sabilulquran.or.id/auth/callback"),
      initialTransactionToken,
      context,
    );
    const oldSessionToken = cookieValue(
      initialCompleted.setCookies[0]!,
      HUB_SESSION_COOKIE_NAME,
    );

    const action = await auth.beginLogin(
      "UPDATE_PASSWORD",
      "/account",
      oldSessionToken,
    );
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

    const actionTransactionToken = cookieValue(
      action.setCookie,
      HUB_OIDC_TRANSACTION_COOKIE_NAME,
    );
    const completed = await auth.completeLogin(
      new URL("https://hub-staging.sabilulquran.or.id/auth/callback"),
      actionTransactionToken,
      context,
    );
    const newSessionToken = cookieValue(
      completed.setCookies[0]!,
      HUB_SESSION_COOKIE_NAME,
    );

    expect(newSessionToken).not.toBe(oldSessionToken);
    expect(store.revokedHash).toMatch(/^[a-f0-9]{64}$/);
    expect(store.revokedHash).not.toBe(oldSessionToken);
    await expect(auth.getSession(oldSessionToken)).rejects.toMatchObject({
      code: "UNAUTHENTICATED",
    });
    await expect(auth.getSession(newSessionToken)).resolves.toMatchObject({
      subject: "opaque-subject",
    });
  });

  it("caps replacement session cookie lifetime to the previous absolute expiry", async () => {
    const { auth, store } = service();
    const initial = await auth.beginLogin(undefined, "/account");
    const initialTransactionToken = cookieValue(
      initial.setCookie,
      HUB_OIDC_TRANSACTION_COOKIE_NAME,
    );
    const initialCompleted = await auth.completeLogin(
      new URL("https://hub-staging.sabilulquran.or.id/auth/callback"),
      initialTransactionToken,
      context,
    );
    const oldSessionToken = cookieValue(
      initialCompleted.setCookies[0]!,
      HUB_SESSION_COOKIE_NAME,
    );
    store.session!.record.expiresAt = new Date(Date.now() + 30 * 60 * 1000);

    const action = await auth.beginLogin(
      "UPDATE_PASSWORD",
      "/account",
      oldSessionToken,
    );
    const actionTransactionToken = cookieValue(
      action.setCookie,
      HUB_OIDC_TRANSACTION_COOKIE_NAME,
    );
    const completed = await auth.completeLogin(
      new URL("https://hub-staging.sabilulquran.or.id/auth/callback"),
      actionTransactionToken,
      context,
    );

    const maxAge = Number(
      /Max-Age=(\d+)/.exec(completed.setCookies[0] ?? "")?.[1] ?? "0",
    );
    expect(maxAge).toBeGreaterThan(0);
    expect(maxAge).toBeLessThanOrEqual(30 * 60);
    expect(maxAge).toBeGreaterThan(29 * 60);
  });

  it("rejects an identity switch while preserving the original Hub session", async () => {
    const { auth, store, provider } = service();
    const initial = await auth.beginLogin(undefined, "/account");
    const initialTransactionToken = cookieValue(
      initial.setCookie,
      HUB_OIDC_TRANSACTION_COOKIE_NAME,
    );
    const initialCompleted = await auth.completeLogin(
      new URL("https://hub-staging.sabilulquran.or.id/auth/callback"),
      initialTransactionToken,
      context,
    );
    const oldSessionToken = cookieValue(
      initialCompleted.setCookies[0]!,
      HUB_SESSION_COOKIE_NAME,
    );

    const action = await auth.beginLogin(
      "UPDATE_PASSWORD",
      "/account",
      oldSessionToken,
    );
    const actionTransactionToken = cookieValue(
      action.setCookie,
      HUB_OIDC_TRANSACTION_COOKIE_NAME,
    );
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
    });

    await expect(
      auth.completeLogin(
        new URL("https://hub-staging.sabilulquran.or.id/auth/callback"),
        actionTransactionToken,
        context,
      ),
    ).rejects.toMatchObject({
      statusCode: 400,
      code: "OIDC_IDENTITY_SWITCH_REJECTED",
      returnPath: "/account",
    });

    expect(store.revokedHash).toBeNull();
    await expect(auth.getSession(oldSessionToken)).resolves.toMatchObject({
      subject: "opaque-subject",
    });
  });

  it("preserves the native account return path when a provider action fails", async () => {
    const { auth, provider } = service();
    const begin = await auth.beginLogin("UPDATE_PASSWORD", "/account");
    const transactionToken = cookieValue(begin.setCookie, HUB_OIDC_TRANSACTION_COOKIE_NAME);
    provider.completeAuthorization = async () => {
      throw new Error("synthetic provider cancellation");
    };

    await expect(
      auth.completeLogin(
        new URL("https://hub-staging.sabilulquran.or.id/auth/callback?error=access_denied"),
        transactionToken,
        context,
      ),
    ).rejects.toMatchObject({
      code: "OIDC_COMPLETION_FAILED",
      returnPath: "/account",
    });
  });

  it("refreshes delegated account access server-side and persists rotated refresh token encrypted", async () => {
    const { auth, store, provider, vault } = service();
    const begin = await auth.beginLogin(undefined, "/account");
    const transactionToken = cookieValue(begin.setCookie, HUB_OIDC_TRANSACTION_COOKIE_NAME);
    const completed = await auth.completeLogin(
      new URL("https://hub-staging.sabilulquran.or.id/auth/callback"),
      transactionToken,
      context,
    );
    const sessionToken = cookieValue(completed.setCookies[0]!, HUB_SESSION_COOKIE_NAME);

    const delegated = await auth.getAccountAccess(sessionToken);

    expect(delegated.accessToken).toBe("short-lived-account-access");
    expect(provider.refreshInput).toBe("refresh-token-plaintext");
    expect(store.rotatedCiphertext).toBeTruthy();
    expect(store.rotatedCiphertext).not.toContain("rotated-refresh-token");
    expect(vault.open(store.rotatedCiphertext!)).toBe("rotated-refresh-token");
  });

  it("requires reauthentication when an older Hub session has no delegated refresh token", async () => {
    const { auth, store } = service();
    const begin = await auth.beginLogin();
    const transactionToken = cookieValue(begin.setCookie, HUB_OIDC_TRANSACTION_COOKIE_NAME);
    const completed = await auth.completeLogin(
      new URL("https://hub-staging.sabilulquran.or.id/auth/callback"),
      transactionToken,
      context,
    );
    const sessionToken = cookieValue(completed.setCookies[0]!, HUB_SESSION_COOKIE_NAME);
    store.session!.record.accountRefreshTokenCiphertext = null;

    await expect(auth.getAccountAccess(sessionToken)).rejects.toMatchObject({
      statusCode: 428,
      code: "ACCOUNT_REAUTH_REQUIRED",
    });
  });

  it("offers the governance view and organ badge only with an effective organ membership (HUB-IMPL-021)", async () => {
    for (const organ of [null, "pengurus"] as const) {
      const { auth } = service(false, organ);
      const begin = await auth.beginLogin();
      const completed = await auth.completeLogin(
        new URL("https://hub-staging.sabilulquran.or.id/auth/callback"),
        cookieValue(begin.setCookie, HUB_OIDC_TRANSACTION_COOKIE_NAME),
        context,
      );
      const workspace = await auth.getWorkspace(cookieValue(completed.setCookies[0]!, HUB_SESSION_COOKIE_NAME));
      // AC 1 / §5: members land on Ringkasan Yayasan; everyone else on Beranda.
      expect(completed.returnPath).toBe(organ ? "/yayasan" : "/");
      expect(workspace.capabilities.governanceView).toBe(organ !== null);
      expect(workspace.user.organ).toBe(organ ?? undefined);
    }
  });

  it("keeps the Akun SQ return path for members who start an account action", async () => {
    const { auth } = service(false, "pembina");
    const begin = await auth.beginLogin(undefined, "/account");
    const completed = await auth.completeLogin(
      new URL("https://hub-staging.sabilulquran.or.id/auth/callback"),
      cookieValue(begin.setCookie, HUB_OIDC_TRANSACTION_COOKIE_NAME),
      context,
    );
    expect(completed.returnPath).toBe("/account");
  });

  it("returns a browser workspace without exposing delegated identity material", async () => {
    const { auth } = service(true);
    const begin = await auth.beginLogin();
    const transactionToken = cookieValue(begin.setCookie, HUB_OIDC_TRANSACTION_COOKIE_NAME);
    const completed = await auth.completeLogin(
      new URL("https://hub-staging.sabilulquran.or.id/auth/callback"),
      transactionToken,
      context,
    );
    const sessionToken = cookieValue(completed.setCookies[0]!, HUB_SESSION_COOKIE_NAME);

    const workspace = await auth.getWorkspace(sessionToken);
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
    const { auth, store } = service();
    await expect(auth.getWorkspace(null)).rejects.toMatchObject({
      statusCode: 401,
      code: "UNAUTHENTICATED",
    });

    const begin = await auth.beginLogin();
    const transactionToken = cookieValue(begin.setCookie, HUB_OIDC_TRANSACTION_COOKIE_NAME);
    const completed = await auth.completeLogin(
      new URL("https://hub-staging.sabilulquran.or.id/auth/callback"),
      transactionToken,
      context,
    );
    const sessionToken = cookieValue(completed.setCookies[0]!, HUB_SESSION_COOKIE_NAME);
    const result = await auth.logout(sessionToken, context);

    expect(store.revokedHash).toMatch(/^[a-f0-9]{64}$/);
    expect(store.revokedHash).not.toBe(sessionToken);
    expect(result.clearCookie).toContain("Max-Age=0");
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

  async function stepUpLogin(provider: FakeOidcProvider, auth: ReturnType<typeof service>["auth"]) {
    const started = await auth.beginLogin(undefined, "/", null, stepUp);
    const transactionToken = cookieValue(started.setCookie, HUB_OIDC_TRANSACTION_COOKIE_NAME);
    return auth.completeLogin(
      new URL("https://hub.example.test/api/auth/callback?code=abc&state=state-001"),
      transactionToken,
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
    const started = await auth.beginLogin();
    const transactionToken = cookieValue(started.setCookie, HUB_OIDC_TRANSACTION_COOKIE_NAME);
    await auth.completeLogin(
      new URL("https://hub.example.test/api/auth/callback?code=abc&state=state-001"),
      transactionToken,
      context,
    );
    expect(store.session?.record.steppedUpAt).toBeNull();
  });
});

/** Deep link after sign-in: a checked Hub path survives the round trip, anything else becomes `/`. */
describe("HubAuthService return path", () => {
  async function roundTrip(auth: ReturnType<typeof service>["auth"], returnPath: string) {
    const begin = await auth.beginLogin(undefined, returnPath);
    return auth.completeLogin(
      new URL("https://hub.example.test/api/auth/callback?code=abc&state=state-001"),
      cookieValue(begin.setCookie, HUB_OIDC_TRANSACTION_COOKIE_NAME),
      context,
    );
  }

  it("brings a person back to the admin page and pop-up they opened", async () => {
    const { auth, store } = service(true);
    const begin = await auth.beginLogin(undefined, "/admin/access?orang=19870001");
    expect(store.transaction?.transaction.returnPath).toBe("/admin/access?orang=19870001");
    const completed = await auth.completeLogin(
      new URL("https://hub.example.test/api/auth/callback?code=abc&state=state-001"),
      cookieValue(begin.setCookie, HUB_OIDC_TRANSACTION_COOKIE_NAME),
      context,
    );
    expect(completed.returnPath).toBe("/admin/access?orang=19870001");
  });

  it.each(["//evil.example/x", "https://evil.example/", "/\\evil.example", "/help", "/admin/../../x"])(
    "stores and returns / for the unsafe or unknown path %s",
    async (unsafe) => {
      const { auth, store } = service();
      await auth.beginLogin(undefined, unsafe);
      expect(store.transaction?.transaction.returnPath).toBe("/");
    },
  );

  it("re-checks a stored path on the way out and falls back to /", async () => {
    const { auth, store } = service();
    const begin = await auth.beginLogin(undefined, "/apps");
    // A row that somehow holds an unchecked value (older code, manual edit) is never redirected to.
    store.transaction!.transaction.returnPath = "//evil.example";
    const completed = await auth.completeLogin(
      new URL("https://hub.example.test/api/auth/callback?code=abc&state=state-001"),
      cookieValue(begin.setCookie, HUB_OIDC_TRANSACTION_COOKIE_NAME),
      context,
    );
    expect(completed.returnPath).toBe("/");
  });

  it("still sends an organ member who signed in from / to Ringkasan Yayasan, but keeps an explicit deep link", async () => {
    expect((await roundTrip(service(false, "pengurus").auth, "/")).returnPath).toBe("/yayasan");
    expect((await roundTrip(service(false, "pengurus").auth, "/apps")).returnPath).toBe("/apps");
  });
});
