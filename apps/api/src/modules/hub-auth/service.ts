import { createHash, randomBytes } from "node:crypto";

import {
  accountFingerprint,
  identityMatchesFingerprint,
  parseFingerprint,
  withAccountFingerprint,
} from "./account-fingerprint.js";
import type { HubOidcAction, HubOidcProviderLike, HubOidcStepUp } from "./oidc-provider.js";
import type {
  HubAccountNote,
  HubAuthStore,
  HubRequestContext,
  HubSessionRecord,
} from "./repository.js";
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
    /** HUB-IMPL-025 §3: `canonicalUrl` with this session's `akun`. */
    launchUrl: string;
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

/**
 * HUB-IMPL-025 §4.3: Keycloak answered with a different account than the one the person arrived
 * with. No session was made; `setCookie` carries the note behind the "Akun berbeda" screen.
 */
export const ACCOUNT_MISMATCH_PATH = "/akun-berbeda";

export class HubAuthError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly returnPath?: "/" | "/account",
  ) {
    super(message);
    this.name = "HubAuthError";
  }
}

export class HubAccountMismatchError extends HubAuthError {
  constructor(public readonly setCookie: string) {
    super(400, "OIDC_EXPECTED_ACCOUNT_MISMATCH", "Akun SQ di peramban ini berbeda dengan akun yang dimaksud.");
    this.name = "HubAccountMismatchError";
  }
}

const ACCOUNT_NOTE_TTL_MS = 10 * 60 * 1000;
const START_PATH = "/api/auth/oidc/start";

/** HUB-IMPL-025 §4.2: where the start route sends the browser, and the cookies to set on the way. */
export interface HubEntryResult {
  location: string;
  setCookies: string[];
}

/** HUB-IMPL-025 §5.2: what the "Akun berbeda" screen shows. */
export interface HubAccountNoteView {
  jenis: "sso" | "sesi-lokal";
  namaTersedia: string;
  penggunaTersedia: string | null;
  /** The fingerprint the person arrived with; only used to build "Batal" back to SQ Hub. */
  sidikDiminta: string;
}

export interface HubAuthRuntime {
  beginLogin(
    action?: HubOidcAction,
    returnPath?: "/" | "/account",
    replaceSessionToken?: string | null,
    stepUp?: HubOidcStepUp,
    expectedFingerprint?: string | null,
  ): Promise<{ authorizationUrl: URL; setCookie: string }>;
  /**
   * HUB-IMPL-025 §4.2: the start route with `akun`. Never ends a session and never uses a session
   * of another account; without `akun` and without a continuation it is the old plain login.
   */
  beginEntry(input: {
    akun: unknown;
    sessionToken: string | null;
    cookieHeader: string | undefined;
    returnPath: "/" | "/account";
  }): Promise<HubEntryResult>;
  readAccountNote(cookieHeader: string | undefined): Promise<HubAccountNoteView | null>;
  /** "Masuk dengan akun yang tadi". Null when the note is gone. */
  chooseRequestedAccount(
    cookieHeader: string | undefined,
    sessionToken: string | null,
    context: HubRequestContext,
  ): Promise<HubEntryResult | null>;
  /** "Lanjut sebagai {namaTersedia}". Null when the note is gone. */
  chooseAvailableAccount(cookieHeader: string | undefined): Promise<HubEntryResult | null>;
  /**
   * True when this host's own continuation cookie (exact name, `__Host-` on https) is present.
   * A cookie of another name, such as one planted from a sibling subdomain, is not.
   */
  hasContinuation?(cookieHeader: string | undefined): boolean;
  completeLogin(
    callbackUrl: URL,
    transactionToken: string | null,
    context: HubRequestContext,
  ): Promise<{ setCookies: string[]; returnPath: "/" | "/account" | "/yayasan" }>;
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
    // HUB-IMPL-025 §5.1: `__Host-` so a sibling subdomain cannot plant them. Local development
    // runs without Secure, where the prefix is not allowed.
    const base = this.sessionCookieName.replace(/_session$/, "");
    const prefix = this.secureCookies ? "__Host-" : "";
    this.noteCookieName = `${prefix}${base}_akun_beda`;
    this.continuationCookieName = `${prefix}${base}_akun_lanjut`;
    this.continuationMarkerName = `${prefix}${base}_akun_lanjut_ada`;
  }

  private readonly noteCookieName: string;
  private readonly continuationCookieName: string;
  private readonly continuationMarkerName: string;

  async beginEntry(input: {
    akun: unknown;
    sessionToken: string | null;
    cookieHeader: string | undefined;
    returnPath: "/" | "/account";
  }): Promise<HubEntryResult> {
    const setCookies: string[] = [];
    let fingerprint = parseFingerprint(input.akun);
    let returnPath = input.returnPath;

    // §4.2: an explicit `akun` wins over a continuation and deletes it; without one, a
    // continuation left by "Masuk dengan akun yang tadi" stands in for it, once.
    const continuationToken = readCookie(input.cookieHeader, this.continuationCookieName);
    if (continuationToken || readCookie(input.cookieHeader, this.continuationMarkerName)) {
      setCookies.push(
        clearCookie(this.continuationCookieName, this.secureCookies),
        clearMarkerCookie(this.continuationMarkerName, this.secureCookies),
      );
      const note = continuationToken
        ? await this.notes().consumeAccountNote(hashOpaqueToken(continuationToken), this.continuationCookieName)
        : null;
      if (!fingerprint && note?.kind === "lanjut") {
        fingerprint = note.requestedFingerprint;
        returnPath = note.returnPath;
      }
    }

    if (fingerprint) {
      const session = await this.findSession(input.sessionToken);
      if (session && identityMatchesFingerprint(session, fingerprint)) {
        return { location: returnPath, setCookies };
      }
      if (session) {
        setCookies.push(await this.writeAccountNote({
          kind: "sesi-lokal",
          requestedFingerprint: fingerprint,
          availableFingerprint: accountFingerprint(session),
          availableName: session.displayName,
          availableUsernameMasked: maskUsername(session.username),
          returnPath,
          expiresAt: new Date(Date.now() + ACCOUNT_NOTE_TTL_MS),
        }));
        return { location: ACCOUNT_MISMATCH_PATH, setCookies };
      }
    }

    const login = await this.beginLogin(undefined, returnPath, null, undefined, fingerprint);
    setCookies.push(login.setCookie);
    return { location: login.authorizationUrl.href, setCookies };
  }

  async readAccountNote(cookieHeader: string | undefined): Promise<HubAccountNoteView | null> {
    const token = readCookie(cookieHeader, this.noteCookieName);
    if (!token) return null;
    const note = await this.notes().readAccountNote(hashOpaqueToken(token), this.noteCookieName);
    if (!note || note.kind === "lanjut") return null;
    return {
      jenis: note.kind,
      namaTersedia: note.availableName ?? "akun lain",
      penggunaTersedia: note.availableUsernameMasked,
      sidikDiminta: note.requestedFingerprint,
    };
  }

  async chooseRequestedAccount(
    cookieHeader: string | undefined,
    sessionToken: string | null,
    context: HubRequestContext,
  ): Promise<HubEntryResult | null> {
    // For `sso` the Akun SQ logout address is needed: build it before the note is used up, so a
    // failure here leaves the screen's choice in place for a retry.
    const shown = await this.readNote(cookieHeader);
    if (!shown) return null;
    const logoutUrl = shown.kind === "sso" ? await this.oidcProvider.buildLogoutUrl() : null;
    const note = await this.consumeNote(cookieHeader);
    if (!note) return null;
    const setCookies = [clearCookie(this.noteCookieName, this.secureCookies)];
    if (note.kind === "sesi-lokal") {
      // The local session belongs to the other account: it is ended here, by the person's own
      // POST, and never by a link.
      if (sessionToken) await this.repository.revokeSession(hashOpaqueToken(sessionToken), context);
      setCookies.push(clearCookie(this.sessionCookieName, this.secureCookies));
      return { location: startLocation(note.requestedFingerprint, note.returnPath), setCookies };
    }
    // `sso`: Keycloak's session belongs to the other account. Sign it out of Akun SQ, and leave a
    // continuation so that coming back starts the login for the account that was meant.
    const continuationToken = generateOpaqueToken();
    await this.notes().createAccountNote({
      tokenHash: hashOpaqueToken(continuationToken),
      cookieName: this.continuationCookieName,
      note: {
        kind: "lanjut",
        requestedFingerprint: note.requestedFingerprint,
        availableFingerprint: null,
        availableName: null,
        availableUsernameMasked: null,
        returnPath: note.returnPath,
        expiresAt: new Date(Date.now() + ACCOUNT_NOTE_TTL_MS),
      },
    });
    const maxAge = Math.floor(ACCOUNT_NOTE_TTL_MS / 1000);
    setCookies.push(
      buildCookie(this.continuationCookieName, continuationToken, maxAge, this.secureCookies),
      buildMarkerCookie(this.continuationMarkerName, maxAge, this.secureCookies),
    );
    return { location: (logoutUrl ?? (await this.oidcProvider.buildLogoutUrl())).href, setCookies };
  }

  async chooseAvailableAccount(cookieHeader: string | undefined): Promise<HubEntryResult | null> {
    const note = await this.consumeNote(cookieHeader);
    if (!note) return null;
    const setCookies = [clearCookie(this.noteCookieName, this.secureCookies)];
    if (note.kind === "sesi-lokal") return { location: note.returnPath, setCookies };
    // `sso`: pinned to the account the screen showed. If Keycloak's session changed in between,
    // the callback stops again instead of becoming a third account.
    if (!note.availableFingerprint) return null;
    return { location: startLocation(note.availableFingerprint, note.returnPath), setCookies };
  }

  hasContinuation(cookieHeader: string | undefined): boolean {
    return Boolean(readCookie(cookieHeader, this.continuationCookieName) || readCookie(cookieHeader, this.continuationMarkerName));
  }

  private async readNote(cookieHeader: string | undefined): Promise<HubAccountNote | null> {
    const token = readCookie(cookieHeader, this.noteCookieName);
    if (!token) return null;
    const note = await this.notes().readAccountNote(hashOpaqueToken(token), this.noteCookieName);
    return note && note.kind !== "lanjut" ? note : null;
  }

  private async consumeNote(cookieHeader: string | undefined): Promise<HubAccountNote | null> {
    const token = readCookie(cookieHeader, this.noteCookieName);
    if (!token) return null;
    const note = await this.notes().consumeAccountNote(hashOpaqueToken(token), this.noteCookieName);
    return note && note.kind !== "lanjut" ? note : null;
  }

  private async writeAccountNote(note: HubAccountNote): Promise<string> {
    const token = generateOpaqueToken();
    await this.notes().createAccountNote({ tokenHash: hashOpaqueToken(token), cookieName: this.noteCookieName, note });
    return buildCookie(this.noteCookieName, token, Math.floor(ACCOUNT_NOTE_TTL_MS / 1000), this.secureCookies);
  }

  private notes(): Required<Pick<HubAuthStore, "createAccountNote" | "readAccountNote" | "consumeAccountNote">> {
    const { createAccountNote, readAccountNote, consumeAccountNote } = this.repository;
    if (!createAccountNote || !readAccountNote || !consumeAccountNote) {
      throw new Error("HUB-IMPL-025: this auth store cannot hold account notes");
    }
    return {
      createAccountNote: createAccountNote.bind(this.repository),
      readAccountNote: readAccountNote.bind(this.repository),
      consumeAccountNote: consumeAccountNote.bind(this.repository),
    };
  }

  private async findSession(sessionToken: string | null): Promise<HubSessionRecord | null> {
    try {
      const session = await this.getRequiredSession(sessionToken);
      // §2: a session without issuer or subject cannot be compared and counts as no session.
      return session.issuer && session.subject ? session : null;
    } catch (error) {
      if (error instanceof HubAuthError && error.statusCode === 401) return null;
      throw error;
    }
  }

  private readonly sessionClient: HubSessionClient | undefined;
  private readonly organPortalUrl: string | undefined;

  async beginLogin(
    action?: HubOidcAction,
    returnPath: "/" | "/account" = "/",
    replaceSessionToken?: string | null,
    stepUp?: HubOidcStepUp,
    expectedFingerprint?: string | null,
  ): Promise<{ authorizationUrl: URL; setCookie: string }> {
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
        ...(expectedFingerprint ? { expectedFingerprint } : {}),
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
  ): Promise<{ setCookies: string[]; returnPath: "/" | "/account" | "/yayasan" }> {
    if (!transactionToken) {
      throw new HubAuthError(400, "OIDC_TRANSACTION_MISSING", "Transaksi masuk tidak ditemukan.");
    }

    const stored = await this.repository.consumeTransaction(hashOpaqueToken(transactionToken));
    if (!stored || stored.expiresAt.getTime() <= Date.now()) {
      throw new HubAuthError(400, "OIDC_TRANSACTION_EXPIRED", "Transaksi masuk sudah berakhir.");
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
        stored.transaction.returnPath ?? "/",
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
          stored.transaction.returnPath ?? "/",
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
          stored.transaction.returnPath ?? "/",
        );
      }
      steppedUpAt = new Date(authTime! * 1000);
    }

    // HUB-IMPL-025 §4.3: the person arrived meaning one account and Keycloak's session holds
    // another. No session, no token kept, nothing else ended: the screen asks instead.
    const expectedFingerprint = stored.transaction.expectedFingerprint;
    if (expectedFingerprint && !identityMatchesFingerprint(completed.identity, expectedFingerprint)) {
      const setCookie = await this.writeAccountNote({
        kind: "sso",
        requestedFingerprint: expectedFingerprint,
        availableFingerprint: accountFingerprint(completed.identity),
        availableName: completed.identity.displayName,
        availableUsernameMasked: maskUsername(completed.identity.username),
        returnPath: stored.transaction.returnPath ?? "/",
        expiresAt: new Date(Date.now() + ACCOUNT_NOTE_TTL_MS),
      });
      throw new HubAccountMismatchError(setCookie);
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
      returnPath: await this.landingPath(stored.transaction.returnPath ?? "/", completed.identity),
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
        launchUrl: withAccountFingerprint(application.canonicalUrl, accountFingerprint(session)),
      })),
      capabilities: {
        platformAdministration,
        governanceView: Boolean(membership),
        // HUB-IMPL-025 §3: the portal opens as this account, never as another session there.
        ...(membership && this.organPortalUrl
          ? { organPortalUrl: withAccountFingerprint(this.organPortalUrl, accountFingerprint(session)) }
          : {}),
      },
    };
  }

  /**
   * HUB-IMPL-021 §5: after login every identity with an effective Organ Yayasan membership
   * lands on Ringkasan Yayasan; everyone else lands on Beranda as before.
   */
  private async landingPath(
    returnPath: "/" | "/account",
    identity: { issuer: string; subject: string },
  ): Promise<"/" | "/account" | "/yayasan"> {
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

/** HUB-IMPL-025 §5.1: enough to tell two accounts of one person apart, never the whole NIP. */
export function maskUsername(username: string | null | undefined): string | null {
  const value = username?.trim() ?? "";
  if (!value) return null;
  if (value.length >= 8) return `${value.slice(0, 4)}••••${value.slice(-2)}`;
  return `${value.slice(0, 1)}••••${value.slice(-1)}`;
}

function startLocation(fingerprint: string, returnPath: "/" | "/account"): string {
  const query = new URLSearchParams({ akun: fingerprint });
  if (returnPath === "/account") query.set("returnTo", "account");
  return `${START_PATH}?${query.toString()}`;
}

/** Not HttpOnly: the page reads it to know a continuation is waiting (§4.1). Holds no secret. */
function buildMarkerCookie(name: string, maxAgeSeconds: number, secure: boolean): string {
  const securePart = secure ? "; Secure" : "";
  return `${name}=1; Path=/; SameSite=Lax; Max-Age=${maxAgeSeconds}${securePart}`;
}

function clearMarkerCookie(name: string, secure: boolean): string {
  const securePart = secure ? "; Secure" : "";
  return `${name}=; Path=/; SameSite=Lax; Max-Age=0${securePart}`;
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
