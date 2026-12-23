import { createHash, randomBytes } from "node:crypto";

import {
  buildAccountNoticeCookie,
  buildGateCookie,
  buildIdTokenCookie,
  buildRecheckCookie,
  clearGateCookie,
  clearIdTokenCookie,
  assertGateCookieName,
  DEFAULT_GATE_COOKIE_NAME,
  evaluateGate,
  gateMarker,
  gateWitness,
  idTokenCookieName,
  recheckCookieName,
} from "./gate.js";
import { isSilentCheckRefusal, type HubOidcAction, type HubOidcProviderLike, type HubOidcStepUp } from "./oidc-provider.js";
import type {
  HubAuthStore,
  HubRequestContext,
  HubSessionRecord,
} from "./repository.js";
import { HubTokenVault } from "./token-vault.js";
import type { HubSessionClient } from "./repository.js";
import type { HubWorkspaceApplicationSource } from "./workspace-repository.js";

export const HUB_SESSION_COOKIE_NAME = "sq_hub_session";
export const HUB_OIDC_TRANSACTION_COOKIE_NAME = "sq_hub_oidc_tx";
/** HUB-IMPL-025 §7: SQ Hub's own cookie prefix; every module passes its own. */
export const HUB_COOKIE_PREFIX = "sq_hub";

/**
 * HUB-IMPL-025 §4.3: one request's cookies, and the only way to reach a session.
 *
 * The gate check has to run wherever a session is resolved from a cookie, and the only way to
 * make that impossible to forget is to make it impossible to resolve a session without handing
 * over the browser's cookies. So nothing here takes a session token: callers pass the `Cookie`
 * header, the service picks its own session cookie out of it, and the gate check happens inside
 * the same function. There is no second entry point and nothing for a route to remember.
 */
export interface HubBrowserCookies {
  readonly header: string | undefined;
  /**
   * HUB-IMPL-025 §4.3: where the request came from. The gate check can end a session — the most
   * consequential revocation there is — and that audit row has to say as much about the request
   * as an ordinary sign-out does. Optional only so that a caller with nothing to say may omit it.
   */
  readonly context?: HubRequestContext;
}

export function hubBrowserCookies(
  header: string | undefined,
  context?: HubRequestContext,
): HubBrowserCookies {
  return context ? { header, context } : { header };
}

/**
 * The same thing taken straight from a request, so the gate's own revocations are audited with
 * the address and user agent that ordinary sign-outs already record. Structurally typed: this
 * module knows nothing about Fastify.
 */
export interface HubCookieRequest {
  ip?: string;
  headers: { cookie?: string | undefined; "user-agent"?: string | undefined };
}

export function hubRequestCookies(request: HubCookieRequest): HubBrowserCookies {
  return hubBrowserCookies(request.headers.cookie, {
    ipAddress: request.ip || null,
    userAgent: request.headers["user-agent"]?.slice(0, 500) ?? null,
  });
}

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

/**
 * HUB-IMPL-025 §4.4: the code a module puts in its own 401 body.
 *
 * `GERBANG_PERLU_DIPERIKSA` and `GERBANG_BERUBAH` are what tell the browser which way to go — the
 * first to a silent `periksa=1` check it never sees, the second to the ordinary sign-in. A module
 * that flattens them to its own generic code makes its `periksa=1` route unreachable and sends
 * everyone to a sign-in page instead, so every module maps them through here.
 */
export function gateRefusalCode(error: HubAuthError, fallback: string): string {
  return error.code === "GERBANG_PERLU_DIPERIKSA" || error.code === "GERBANG_BERUBAH"
    ? error.code
    : fallback;
}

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

/**
 * HUB-IMPL-025 §4.2 step 3: the silent check found no SSO session. Nothing was created, the
 * browser's own session was ended, and the cookies that have to go are carried on the error so
 * the callback route can set them before sending the person to the ordinary sign-in.
 */
export class HubGateSilentRefusal extends HubAuthError {
  constructor(
    public readonly clearCookies: string[],
    returnPath: "/" | "/account",
  ) {
    super(401, "GERBANG_LOGIN_REQUIRED", "Tidak ada sesi Akun SQ di peramban ini.", returnPath);
    this.name = "HubGateSilentRefusal";
  }
}

export interface HubBeginLogin {
  action?: HubOidcAction;
  returnPath?: "/" | "/account";
  /** The session to replace, for an Akun SQ action that must stay on the same account. */
  replaceSession?: HubBrowserCookies;
  stepUp?: HubOidcStepUp;
  /** HUB-IMPL-025 §4.1 `periksa=1`: a silent `prompt=none` check, no page shown. */
  silent?: boolean;
  /**
   * HUB-IMPL-025 §4.3: this request's cookies, so a silent check can record the gate it is about
   * to ask Keycloak about. Without it the loop guard would have nothing to compare later.
   */
  cookies?: HubBrowserCookies;
}

export interface HubAuthRuntime {
  beginLogin(options?: HubBeginLogin): Promise<{ authorizationUrl: URL; setCookies: string[] }>;
  completeLogin(
    callbackUrl: URL,
    cookies: HubBrowserCookies,
    context: HubRequestContext,
  ): Promise<{ setCookies: string[]; returnPath: "/" | "/account" | "/yayasan" }>;
  getWorkspace(cookies: HubBrowserCookies): Promise<HubWorkspaceSnapshot>;
  getSession(cookies: HubBrowserCookies): Promise<HubSessionRecord>;
  getAccountAccess(cookies: HubBrowserCookies): Promise<{
    session: HubSessionRecord;
    accessToken: string;
  }>;
  logout(
    cookies: HubBrowserCookies,
    context: HubRequestContext,
  ): Promise<{ clearCookies: string[]; logoutUrl: URL | null }>;
  /** HUB-IMPL-025 §4.6: end every session of one SSO session; used by the back-channel receiver. */
  revokeOidcSession(sid: string): Promise<number>;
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
  private readonly cookiePrefix: string;
  private readonly gateCookieName: string;
  private readonly log: (entry: Record<string, unknown>) => void;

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
       * HUB-IMPL-025 §3 and §7: the prefix of this application's own cookies (`sq_kerja`,
       * `sq_kirim`, ...). The gate's three host cookies — `_idt`, `_gerbang_cek`, `_kabar_akun` —
       * are built from it.
       */
      cookiePrefix?: string;
      /**
       * HUB-IMPL-025 §3: the marker cookie's name. Shared by domain, not by deployment, so a
       * second environment on the same parent domain must be given a different one or the two
       * would revoke each other's sessions without end.
       */
      gateCookieName?: string;
      /**
       * ORGAN-IMPL-001 §1.2: the OIDC client this configuration signs in with. Sessions are written
       * with it and read back only by it; `acceptLegacySessions` is for SQ Hub alone, whose rows
       * predate the column.
       */
      sessionClientId?: string;
      acceptLegacySessions?: boolean;
      /** ORGAN-IMPL-001 §1.3: when set, organ members are pointed here instead of `/yayasan`. */
      organPortalUrl?: string;
      /** HUB-IMPL-025 §4.3: where `gate.recheck_suppressed` goes. */
      log?: (entry: Record<string, unknown>) => void;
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
    this.cookiePrefix = options.cookiePrefix ?? HUB_COOKIE_PREFIX;
    this.gateCookieName = assertGateCookieName(options.gateCookieName ?? DEFAULT_GATE_COOKIE_NAME);
    this.log = options.log ?? (() => undefined);
    this.sessionClient = options.sessionClientId
      ? { clientId: options.sessionClientId, acceptLegacy: options.acceptLegacySessions ?? false }
      : undefined;
    this.organPortalUrl = options.organPortalUrl;
  }

  private readonly sessionClient: HubSessionClient | undefined;
  private readonly organPortalUrl: string | undefined;

  async beginLogin(options: HubBeginLogin = {}): Promise<{ authorizationUrl: URL; setCookies: string[] }> {
    const returnPath = options.returnPath ?? "/";
    const request = await this.oidcProvider.createAuthorizationRequest(
      options.action,
      options.stepUp,
      options.silent,
    );
    const transactionToken = generateOpaqueToken();
    const replaceSessionToken = options.replaceSession
      ? readCookie(options.replaceSession.header, this.sessionCookieName)
      : null;
    const replacementSession = options.replaceSession
      ? await this.resolveSession(options.replaceSession)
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
      setCookies: [
        buildCookie(
          this.transactionCookieName,
          transactionToken,
          Math.floor(this.transactionTtlMs / 1000),
          this.secureCookies,
        ),
        // HUB-IMPL-025 §4.3 last row: the guard is claimed on the way out, not on the way back,
        // so a silent check that never returns still cannot start a second one straight away. It
        // records the gate as it is right now: if `sq_gerbang` moves while we are away, the guard
        // no longer applies and the next request ends the session instead of being served.
        ...(options.silent
          ? [
              buildRecheckCookie(
                this.cookiePrefix,
                this.gateWitnessOf(options.cookies ?? options.replaceSession),
                this.secureCookies,
              ),
            ]
          : []),
      ],
    };
  }

  async completeLogin(
    callbackUrl: URL,
    cookies: HubBrowserCookies,
    context: HubRequestContext,
  ): Promise<{ setCookies: string[]; returnPath: "/" | "/account" | "/yayasan" }> {
    const transactionToken = readCookie(cookies.header, this.transactionCookieName);
    if (!transactionToken) {
      throw new HubAuthError(400, "OIDC_TRANSACTION_MISSING", "Transaksi masuk tidak ditemukan.");
    }

    const stored = await this.repository.consumeTransaction(hashOpaqueToken(transactionToken));
    if (!stored || stored.expiresAt.getTime() <= Date.now()) {
      throw new HubAuthError(400, "OIDC_TRANSACTION_EXPIRED", "Transaksi masuk sudah berakhir.");
    }

    const previousSessionToken = readCookie(cookies.header, this.sessionCookieName);

    let completed;
    try {
      completed = await this.oidcProvider.completeAuthorization(
        callbackUrl,
        stored.transaction,
      );
    } catch (error) {
      // §4.2 step 3: a silent check that came back `login_required` means this browser holds no
      // Akun SQ session at all. The local session goes with it — silently, no screen.
      if (stored.transaction.silent && isSilentCheckRefusal(error)) {
        if (previousSessionToken) {
          await this.repository.revokeSession(
            hashOpaqueToken(previousSessionToken),
            context,
            "hub.auth.session.gate_ended",
          );
        }
        throw new HubGateSilentRefusal(
          [
            clearCookie(this.sessionCookieName, this.secureCookies),
            clearGateCookie(this.gateCookieName, this.secureCookies),
            clearIdTokenCookie(this.cookiePrefix, this.secureCookies),
            clearCookie(this.transactionCookieName, this.secureCookies),
          ],
          stored.transaction.returnPath ?? "/",
        );
      }
      throw new HubAuthError(
        400,
        "OIDC_COMPLETION_FAILED",
        "Proses masuk Akun SQ belum dapat diselesaikan.",
        stored.transaction.returnPath ?? "/",
      );
    }

    // §4.2 step 2: without `sid` this rule cannot be enforced at all — neither the gate check nor
    // back-channel logout has anything to match on — so no session is made.
    if (!completed.sid) {
      throw new HubAuthError(
        400,
        "OIDC_SID_MISSING",
        "Akun SQ tidak menyertakan penanda sesi.",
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

    const sessionToken = generateOpaqueToken();
    const encryptedRefreshToken = completed.refreshToken
      ? this.tokenVault.seal(completed.refreshToken)
      : null;

    // §4.2 step 4: the browser's old session for this application goes, whatever account it
    // belonged to. An Akun SQ action (`replaceSessionTokenHash`) has its own replacement path,
    // which keeps the original expiry and refuses a different account outright.
    let previousIdentity: string | null = null;
    if (previousSessionToken && !stored.transaction.replaceSessionTokenHash) {
      // Read before the revocation, and without the liveness filters: the gate check may already
      // have ended this row a moment ago, and §5 still has to know whose it was.
      const previous = await this.repository.peekSessionIdentity(hashOpaqueToken(previousSessionToken));
      previousIdentity = previous ? identityKey(previous.issuer, previous.subject) : null;
      await this.repository.revokeSession(
        hashOpaqueToken(previousSessionToken),
        context,
        "hub.auth.session.gate_replaced",
      );
    }

    const createdSession = await this.repository.createSession({
      tokenHash: hashOpaqueToken(sessionToken),
      identity: completed.identity,
      accountRefreshTokenCiphertext: encryptedRefreshToken,
      replaceSessionTokenHash: stored.transaction.replaceSessionTokenHash ?? null,
      expiresAt: new Date(Date.now() + this.maxSeconds * 1000),
      context,
      clientId: this.sessionClient?.clientId ?? null,
      steppedUpAt,
      oidcSid: completed.sid,
    });

    // §5: told only when the account actually changed — not on an ordinary first sign-in, and
    // not when the same person signed in again.
    const accountChanged =
      previousIdentity !== null
      && previousIdentity !== identityKey(createdSession.issuer, createdSession.subject);

    return {
      returnPath: await this.landingPath(stored.transaction.returnPath ?? "/", completed.identity),
      setCookies: [
        // ADR-0019 D2 / §3: a browser-session cookie, no `Max-Age`. The idle and maximum limits
        // on the server are unchanged; what goes is the application session outliving its gate.
        buildSessionCookie(this.sessionCookieName, sessionToken, this.secureCookies),
        buildGateCookie(this.gateCookieName, gateMarker(completed.sid), this.secureCookies),
        /*
         * §4.3 last row: one OIDC round trip quiets the gate for 120 seconds — but only the gate
         * this trip actually saw. A forged `sq_gerbang` set on a sibling subdomain can shadow or
         * overwrite the one written just now, and without the guard that would bounce the browser
         * between here and Keycloak forever. Recording the gate's value rather than a flag keeps
         * the guard from covering a gate that moves afterwards.
         */
        buildRecheckCookie(this.cookiePrefix, this.gateWitnessOf(cookies), this.secureCookies),
        ...(completed.idToken
          ? [buildIdTokenCookie(this.cookiePrefix, completed.idToken, this.secureCookies)]
          : []),
        ...(accountChanged ? [buildAccountNoticeCookie(this.cookiePrefix, this.secureCookies)] : []),
        clearCookie(this.transactionCookieName, this.secureCookies),
      ],
    };
  }

  async getWorkspace(cookies: HubBrowserCookies): Promise<HubWorkspaceSnapshot> {
    const session = await this.resolveSession(cookies);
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

  getSession(cookies: HubBrowserCookies): Promise<HubSessionRecord> {
    return this.resolveSession(cookies);
  }

  revokeOidcSession(sid: string): Promise<number> {
    return this.repository.revokeSessionsOfOidcSid(sid);
  }

  async getAccountAccess(cookies: HubBrowserCookies): Promise<{
    session: HubSessionRecord;
    accessToken: string;
  }> {
    const session = await this.resolveSession(cookies);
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
    cookies: HubBrowserCookies,
    context: HubRequestContext,
  ): Promise<{ clearCookies: string[]; logoutUrl: URL | null }> {
    const sessionToken = readCookie(cookies.header, this.sessionCookieName);
    if (sessionToken) {
      await this.repository.revokeSession(hashOpaqueToken(sessionToken), context);
    }

    // §4.5: the hint is what actually ends the SSO session; back-channel logout then ends the
    // other applications. Without it (a session from before this release) Keycloak only shows a
    // confirmation page, which the provider softens by naming the client.
    const idTokenHint = readCookie(cookies.header, idTokenCookieName(this.cookiePrefix));
    const logoutUrl = await this.oidcProvider.buildLogoutUrl(idTokenHint).catch(() => null);

    return {
      clearCookies: [
        clearCookie(this.sessionCookieName, this.secureCookies),
        clearGateCookie(this.gateCookieName, this.secureCookies),
        clearIdTokenCookie(this.cookiePrefix, this.secureCookies),
      ],
      logoutUrl,
    };
  }

  clearTransactionCookie(): string {
    return clearCookie(this.transactionCookieName, this.secureCookies);
  }

  /**
   * HUB-IMPL-025 §4.3: the one place a staff session is resolved from a cookie, and therefore the
   * one place the gate check belongs. Every route in every one of the six modules reaches a
   * session through this method, so none of them can skip it.
   */
  private async resolveSession(cookies: HubBrowserCookies): Promise<HubSessionRecord> {
    const sessionToken = readCookie(cookies.header, this.sessionCookieName);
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

    const outcome = evaluateGate({
      markers: this.gateMarkersOf(cookies),
      oidcSid: session.oidcSid,
      witness: readCookie(cookies.header, recheckCookieName(this.cookiePrefix)),
    });

    if (outcome === "revoke") {
      // The gate holds another account now, so this session is ended rather than merely refused:
      // the 18 December incident was a session that stayed usable after its gate had moved on.
      await this.repository.revokeSession(
        hashOpaqueToken(sessionToken),
        cookies.context ?? { ipAddress: null, userAgent: null },
        "hub.auth.session.gate_changed",
      );
      throw new HubAuthError(401, "GERBANG_BERUBAH", "Akun SQ di peramban ini sudah berganti.");
    }
    if (outcome === "recheck") {
      throw new HubAuthError(401, "GERBANG_PERLU_DIPERIKSA", "Sesi ini perlu diperiksa ulang ke Akun SQ.");
    }
    if (outcome === "suppressed") {
      this.log({ event: "gate.recheck_suppressed", client: this.sessionClient?.clientId ?? null });
    }

    return session;
  }

  /**
   * HUB-IMPL-025 §4.3: **every** value the browser sent for the marker cookie.
   *
   * Not the first one. The application only ever writes the marker at `Path=/`, but a sibling
   * subdomain may plant `sq_gerbang` at a deeper path on the same parent domain, and RFC 6265
   * has the browser send the deeper path first. Reading only the first value would hand every
   * neighbour a permanent denial of service: a value this application can neither match nor
   * overwrite, ending every staff session the moment the guard lapses, for ever.
   */
  private gateMarkersOf(cookies: HubBrowserCookies | undefined): string[] {
    return readCookieAll(cookies?.header, this.gateCookieName);
  }

  private gateWitnessOf(cookies: HubBrowserCookies | undefined): string {
    return gateWitness(this.gateMarkersOf(cookies));
  }
}

/** Space and tab only, the way a browser separates cookies, so that both agree on the name. */
function trimCookieText(text: string): string {
  // A loop: the regular expression for this takes quadratic time on a long run of spaces.
  let start = 0;
  let end = text.length;
  while (start < end && (text[start] === " " || text[start] === "\t")) start += 1;
  while (end > start && (text[end - 1] === " " || text[end - 1] === "\t")) end -= 1;
  return text.slice(start, end);
}

export function readCookie(header: string | undefined, name: string): string | null {
  return readCookieAll(header, name)[0] ?? null;
}

/** Every non-empty value sent under `name`, in the order the browser sent them. */
export function readCookieAll(header: string | undefined, name: string): string[] {
  if (!header) return [];
  const values: string[] = [];
  for (const part of header.split(";")) {
    const [rawName, ...rawValue] = trimCookieText(part).split("=");
    if (rawName !== name) continue;
    const value = rawValue.join("=");
    if (value) values.push(value);
  }
  return values;
}

function normalizeIssuer(value: string): string {
  return value.replace(/\/+$/, "");
}

/** One account, written the same way every time, so two sessions can be compared for §5. */
function identityKey(issuer: string, subject: string): string {
  return `${normalizeIssuer(issuer)}\u0000${subject}`;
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

/**
 * ADR-0019 D2: the session cookie of every application becomes a browser-session cookie — no
 * `Max-Age`, so it dies with the browser exactly as Keycloak's identity cookie does. The 18
 * December incident was the gap between the two: a 12-hour application cookie outliving the SSO
 * session that justified it.
 */
function buildSessionCookie(name: string, value: string, secure: boolean): string {
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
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
