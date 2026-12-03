import { createHash, randomBytes } from "node:crypto";

import type { HubOidcAction, HubOidcProviderLike, HubOidcStepUp } from "./oidc-provider.js";
import type {
  HubAuthStore,
  HubRequestContext,
  HubSessionRecord,
} from "./repository.js";
import { safeHubReturnPath, type HubReturnPath } from "./return-path.js";
import { HubTokenVault } from "./token-vault.js";
import type { HubSessionClient } from "./repository.js";
import type { HubWorkspaceApplicationSource } from "./workspace-repository.js";

export const HUB_SESSION_COOKIE_NAME = "sq_hub_session";
export const HUB_OIDC_TRANSACTION_COOKIE_NAME = "sq_hub_oidc_tx";

export interface HubWorkspaceSnapshot {
  user: {
    displayName: string;
    initials: string;
    /** HUB-IMPL-021: organ of an effective Organ Yayasan membership, for the account-menu badge. */
    organ?: "pembina" | "pengurus" | "pengawas";
  };
  applications: Array<{
    key: string;
    name: string;
    canonicalUrl: string;
  }>;
  capabilities: {
    platformAdministration: boolean;
    /** HUB-IMPL-021: the user has an effective Organ Yayasan membership. */
    governanceView: boolean;
    /** ORGAN-IMPL-001 §1.3: set for members while the portal is live; `/yayasan` redirects here. */
    organPortalUrl?: string;
  };
}

/**
 * HUB-IMPL-005 Rev 2: the only thing logged about a refused OIDC callback. Callback routes stay
 * `logLevel: "silent"` so the authorization code never reaches a request log; this returns a
 * fixed code (`OIDC_TRANSACTION_MISSING`, `OIDC_TRANSACTION_EXPIRED`, ...), never a message,
 * state, code, token, or identity.
 */
export function oidcCallbackRefusalCode(error: unknown): string {
  return error instanceof HubAuthError ? error.code : "OIDC_CALLBACK_UNEXPECTED";
}

export class HubAuthError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly returnPath?: HubReturnPath,
  ) {
    super(message);
    this.name = "HubAuthError";
  }
}

export interface HubAuthRuntime {
  beginLogin(
    action?: HubOidcAction,
    returnPath?: HubReturnPath,
    replaceSessionToken?: string | null,
    stepUp?: HubOidcStepUp,
  ): Promise<{ authorizationUrl: URL; setCookie: string }>;
  completeLogin(
    callbackUrl: URL,
    transactionToken: string | null,
    context: HubRequestContext,
  ): Promise<{ setCookies: string[]; returnPath: HubReturnPath }>;
  getWorkspace(sessionToken: string | null): Promise<HubWorkspaceSnapshot>;
  getSession(sessionToken: string | null): Promise<HubSessionRecord>;
  getAccountAccess(sessionToken: string | null): Promise<{
    session: HubSessionRecord;
    accessToken: string;
  }>;
  logout(
    sessionToken: string | null,
    context: HubRequestContext,
  ): Promise<{ clearCookie: string; logoutUrl: URL | null }>;
  clearTransactionCookie(): string;
}

export interface HubPlatformAdminCapabilitySource {
  canUseAdmin(session: HubSessionRecord): Promise<boolean>;
}

export interface HubGovernanceMembershipSource {
  getEffective(identity: { issuer: string; subject: string }): Promise<{ organ: "pembina" | "pengurus" | "pengawas" } | null>;
}

export class HubAuthService implements HubAuthRuntime {
  private readonly idleSeconds: number;
  private readonly maxSeconds: number;
  private readonly transactionTtlMs: number;
  private readonly secureCookies: boolean;
  private readonly sessionCookieName: string;
  private readonly transactionCookieName: string;

  constructor(
    private readonly repository: HubAuthStore,
    private readonly oidcProvider: HubOidcProviderLike,
    private readonly workspaceApplications: HubWorkspaceApplicationSource,
    options: {
      sessionIdleHours: number;
      sessionMaxHours: number;
      transactionTtlMinutes: number;
      secureCookies: boolean;
      /** KIRIM-IMPL-001 D-1: a second configuration uses its own host-only cookies. */
      cookieNames?: { session: string; transaction: string };
      /**
       * ORGAN-IMPL-001 §1.2: the OIDC client this configuration signs in with. Sessions are written
       * with it and read back only by it; `acceptLegacySessions` is for SQ Hub alone, whose rows
       * predate the column.
       */
      sessionClientId?: string;
      acceptLegacySessions?: boolean;
      /** ORGAN-IMPL-001 §1.3: when set, organ members are pointed here instead of `/yayasan`. */
      organPortalUrl?: string;
    },
    private readonly tokenVault: HubTokenVault,
    private readonly platformAdmin?: HubPlatformAdminCapabilitySource,
    private readonly governanceMembership?: HubGovernanceMembershipSource,
  ) {
    this.idleSeconds = options.sessionIdleHours * 60 * 60;
    this.maxSeconds = options.sessionMaxHours * 60 * 60;
    this.transactionTtlMs = options.transactionTtlMinutes * 60 * 1000;
    this.secureCookies = options.secureCookies;
    this.sessionCookieName = options.cookieNames?.session ?? HUB_SESSION_COOKIE_NAME;
    this.transactionCookieName = options.cookieNames?.transaction ?? HUB_OIDC_TRANSACTION_COOKIE_NAME;
    this.sessionClient = options.sessionClientId
      ? { clientId: options.sessionClientId, acceptLegacy: options.acceptLegacySessions ?? false }
      : undefined;
    this.organPortalUrl = options.organPortalUrl;
  }

  private readonly sessionClient: HubSessionClient | undefined;
  private readonly organPortalUrl: string | undefined;

  async beginLogin(
    action?: HubOidcAction,
    requestedReturnPath: HubReturnPath = "/",
    replaceSessionToken?: string | null,
    stepUp?: HubOidcStepUp,
  ): Promise<{ authorizationUrl: URL; setCookie: string }> {
    // Defence in depth: whatever a caller passes, only a checked Hub path is stored.
    const returnPath = safeHubReturnPath(requestedReturnPath) ?? "/";
    const request = await this.oidcProvider.createAuthorizationRequest(action, stepUp);
    const transactionToken = generateOpaqueToken();
    const replacementSession = replaceSessionToken
      ? await this.getRequiredSession(replaceSessionToken)
      : null;
    await this.repository.createTransaction({
      tokenHash: hashOpaqueToken(transactionToken),
      transaction: {
        ...request.transaction,
        returnPath,
        ...(replacementSession && replaceSessionToken
          ? {
              replaceSessionTokenHash: hashOpaqueToken(replaceSessionToken),
              expectedIssuer: replacementSession.issuer,
              expectedSubject: replacementSession.subject,
            }
          : {}),
      },
      expiresAt: new Date(Date.now() + this.transactionTtlMs),
    });

    return {
      authorizationUrl: request.url,
      setCookie: buildCookie(
        this.transactionCookieName,
        transactionToken,
        Math.floor(this.transactionTtlMs / 1000),
        this.secureCookies,
      ),
    };
  }

  async completeLogin(
    callbackUrl: URL,
    transactionToken: string | null,
    context: HubRequestContext,
  ): Promise<{ setCookies: string[]; returnPath: HubReturnPath }> {
    if (!transactionToken) {
      throw new HubAuthError(400, "OIDC_TRANSACTION_MISSING", "Transaksi masuk tidak ditemukan.");
    }

    const stored = await this.repository.consumeTransaction(hashOpaqueToken(transactionToken));
    if (!stored) {
      throw new HubAuthError(400, "OIDC_TRANSACTION_EXPIRED", "Transaksi masuk sudah berakhir.");
    }
    // Re-checked on the way out: a stored value is only ever redirected to after it passes again.
    const storedReturnPath = safeHubReturnPath(stored.transaction.returnPath) ?? "/";
    if (stored.expiresAt.getTime() <= Date.now()) {
      // The usual cause is an Akun SQ page left open too long; the automatic retry
      // (apps/web auth-retry.ts) needs the page that was asked for to bring the person back to it.
      throw new HubAuthError(400, "OIDC_TRANSACTION_EXPIRED", "Transaksi masuk sudah berakhir.", storedReturnPath);
    }

    let completed;
    try {
      completed = await this.oidcProvider.completeAuthorization(
        callbackUrl,
        stored.transaction,
      );
    } catch {
      throw new HubAuthError(
        400,
        "OIDC_COMPLETION_FAILED",
        "Proses masuk Akun SQ belum dapat diselesaikan.",
        storedReturnPath,
      );
    }
    if (
      stored.transaction.expectedIssuer ||
      stored.transaction.expectedSubject
    ) {
      const sameIdentity =
        Boolean(stored.transaction.expectedIssuer) &&
        Boolean(stored.transaction.expectedSubject) &&
        normalizeIssuer(completed.identity.issuer) ===
          normalizeIssuer(stored.transaction.expectedIssuer!) &&
        completed.identity.subject === stored.transaction.expectedSubject;
      if (!sameIdentity) {
        throw new HubAuthError(
          400,
          "OIDC_IDENTITY_SWITCH_REJECTED",
          "Aksi Akun SQ harus diselesaikan oleh akun yang sama.",
          storedReturnPath,
        );
      }
    }

    // ADR-0012 D4: a step-up is only a step-up if the realm actually answered with the level
    // asked for. Keycloak may return a lower `acr` than requested, and a realm that ignores
    // `max_age` would hand back an old `auth_time`. Both are refused here rather than trusted,
    // and a missing claim is refused too: no proof is not proof.
    const stepUp = stored.transaction.stepUp;
    let steppedUpAt: Date | null = null;
    if (stepUp) {
      const authTime = completed.authTime;
      const fresh = typeof authTime === "number"
        && authTime * 1000 <= Date.now() + 60_000
        && Date.now() - authTime * 1000 <= stepUp.maxAgeSeconds * 1000;
      if (completed.acr !== stepUp.acr || !fresh) {
        throw new HubAuthError(
          400,
          "OIDC_STEP_UP_FAILED",
          "Verifikasi dua langkah belum terbukti. Coba lagi.",
          storedReturnPath,
        );
      }
      steppedUpAt = new Date(authTime! * 1000);
    }

    const sessionToken = generateOpaqueToken();
    const encryptedRefreshToken = completed.refreshToken
      ? this.tokenVault.seal(completed.refreshToken)
      : null;

    const createdSession = await this.repository.createSession({
      tokenHash: hashOpaqueToken(sessionToken),
      identity: completed.identity,
      accountRefreshTokenCiphertext: encryptedRefreshToken,
      replaceSessionTokenHash: stored.transaction.replaceSessionTokenHash ?? null,
      expiresAt: new Date(Date.now() + this.maxSeconds * 1000),
      context,
      clientId: this.sessionClient?.clientId ?? null,
      steppedUpAt,
    });
    const sessionCookieMaxAge = Math.max(
      1,
      Math.min(
        this.maxSeconds,
        Math.floor((createdSession.expiresAt.getTime() - Date.now()) / 1000),
      ),
    );

    return {
      returnPath: await this.landingPath(storedReturnPath, completed.identity),
      setCookies: [
        buildCookie(
          this.sessionCookieName,
          sessionToken,
          sessionCookieMaxAge,
          this.secureCookies,
        ),
        clearCookie(this.transactionCookieName, this.secureCookies),
      ],
    };
  }

  async getWorkspace(sessionToken: string | null): Promise<HubWorkspaceSnapshot> {
    const session = await this.getRequiredSession(sessionToken);
    const applications = await this.workspaceApplications.listAuthorizedApplications({
      issuer: session.issuer,
      subject: session.subject,
    });
    const platformAdministration = this.platformAdmin
      ? await this.platformAdmin.canUseAdmin(session)
      : false;
    const membership = this.governanceMembership
      ? await this.governanceMembership.getEffective({ issuer: session.issuer, subject: session.subject })
      : null;

    return {
      user: {
        displayName: session.displayName,
        initials: initialsFromDisplayName(session.displayName),
        ...(membership ? { organ: membership.organ } : {}),
      },
      applications: applications.map((application) => ({
        key: application.applicationKey,
        name: application.name,
        canonicalUrl: application.canonicalUrl,
      })),
      capabilities: {
        platformAdministration,
        governanceView: Boolean(membership),
        ...(membership && this.organPortalUrl ? { organPortalUrl: this.organPortalUrl } : {}),
      },
    };
  }

  /**
   * HUB-IMPL-021 §5: after login every identity with an effective Organ Yayasan membership
   * lands on Ringkasan Yayasan; everyone else lands on Beranda as before.
   */
  private async landingPath(
    returnPath: HubReturnPath,
    identity: { issuer: string; subject: string },
  ): Promise<HubReturnPath> {
    // ORGAN-IMPL-001 §1.3: with the portal live, members land on Beranda and reach the portal by link.
    if (returnPath !== "/" || !this.governanceMembership || this.organPortalUrl) return returnPath;
    try {
      const membership = await this.governanceMembership.getEffective({ issuer: identity.issuer, subject: identity.subject });
      return membership ? "/yayasan" : "/";
    } catch {
      return "/";
    }
  }

  getSession(sessionToken: string | null): Promise<HubSessionRecord> {
    return this.getRequiredSession(sessionToken);
  }

  async getAccountAccess(sessionToken: string | null): Promise<{
    session: HubSessionRecord;
    accessToken: string;
  }> {
    const session = await this.getRequiredSession(sessionToken);
    if (!session.accountRefreshTokenCiphertext) {
      throw new HubAuthError(
        428,
        "ACCOUNT_REAUTH_REQUIRED",
        "Masuk ulang diperlukan untuk mengelola Akun SQ.",
      );
    }

    let refreshToken: string;
    try {
      refreshToken = this.tokenVault.open(session.accountRefreshTokenCiphertext);
    } catch {
      throw new HubAuthError(
        428,
        "ACCOUNT_REAUTH_REQUIRED",
        "Sesi kelola akun tidak dapat digunakan lagi.",
      );
    }

    try {
      const refreshed = await this.oidcProvider.refreshAccountAccess(refreshToken);
      if (refreshed.refreshToken && refreshed.refreshToken !== refreshToken) {
        const ciphertext = this.tokenVault.seal(refreshed.refreshToken);
        await this.repository.updateAccountRefreshToken(session.sessionId, ciphertext);
      }
      return { session, accessToken: refreshed.accessToken };
    } catch {
      throw new HubAuthError(
        428,
        "ACCOUNT_REAUTH_REQUIRED",
        "Masuk ulang diperlukan untuk memperbarui izin kelola akun.",
      );
    }
  }

  async logout(
    sessionToken: string | null,
    context: HubRequestContext,
  ): Promise<{ clearCookie: string; logoutUrl: URL | null }> {
    if (sessionToken) {
      await this.repository.revokeSession(hashOpaqueToken(sessionToken), context);
    }

    const logoutUrl = await this.oidcProvider.buildLogoutUrl().catch(() => null);

    return {
      clearCookie: clearCookie(this.sessionCookieName, this.secureCookies),
      logoutUrl,
    };
  }

  clearTransactionCookie(): string {
    return clearCookie(this.transactionCookieName, this.secureCookies);
  }

  private async getRequiredSession(sessionToken: string | null): Promise<HubSessionRecord> {
    if (!sessionToken) {
      throw new HubAuthError(401, "UNAUTHENTICATED", "Sesi SQ Hub tidak ditemukan.");
    }
    const session = await this.repository.getSession(
      hashOpaqueToken(sessionToken),
      this.idleSeconds,
      this.sessionClient,
    );
    if (!session) {
      throw new HubAuthError(401, "UNAUTHENTICATED", "Sesi SQ Hub sudah berakhir.");
    }
    return session;
  }
}

export function readCookie(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const [rawName, ...rawValue] = part.trim().split("=");
    if (rawName === name) return rawValue.join("=") || null;
  }
  return null;
}

function normalizeIssuer(value: string): string {
  return value.replace(/\/+$/, "");
}

function generateOpaqueToken(): string {
  return randomBytes(32).toString("base64url");
}

function hashOpaqueToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function buildCookie(
  name: string,
  value: string,
  maxAgeSeconds: number,
  secure: boolean,
): string {
  const securePart = secure ? "; Secure" : "";
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${securePart}`;
}

function clearCookie(name: string, secure: boolean): string {
  const securePart = secure ? "; Secure" : "";
  return `${name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${securePart}`;
}

function initialsFromDisplayName(displayName: string): string {
  const parts = displayName
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "SQ";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
}
