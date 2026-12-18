import { createHash } from "node:crypto";

/**
 * HUB-IMPL-025 §3 (SQ-GATE): the gate marker and the four cookies around it.
 *
 * The marker answers one question and no other: "is the SSO session that gave birth to this
 * application session still the SSO session this browser holds?" It is derived from the `sid`
 * claim — the identifier of the Keycloak SSO session — so it names nobody, and it changes even
 * when the same person signs in again. It never grants anything: the only thing it can do is make
 * an application ask Keycloak once more.
 */

/** §3: the parent-domain cookie every SQ Suite application reads and writes. */
export const GATE_COOKIE_NAME = "sq_gerbang";

/**
 * §3: in production the marker must be readable by every application host, so it is written on
 * the parent domain. That is also why it cannot carry the `__Host-` prefix: `__Host-` forbids a
 * `Domain` attribute by definition, and a cookie scoped to one host would tell `kerja.` nothing
 * about the gate `hub.` just passed. Outside production (`secure = false`, a local host that is
 * not `*.sabilulquran.or.id`) the `Domain` and `Secure` attributes are left off and the marker is
 * an ordinary host cookie.
 */
export const GATE_COOKIE_DOMAIN = "sabilulquran.or.id";

/** §3: the loop guard lives exactly this long — one silent round trip quiets things for 2 minutes. */
export const GATE_RECHECK_MAX_AGE_SECONDS = 120;

/** §3: the one-time notice marker, read and deleted by the browser. */
export const ACCOUNT_NOTICE_MAX_AGE_SECONDS = 60;

/** §3: `penanda = base64url(SHA-256("sq-gerbang/v1\n" + sid))` cut to 16 characters. */
export function gateMarker(sid: string): string {
  return createHash("sha256").update(`sq-gerbang/v1\n${sid}`).digest("base64url").slice(0, 16);
}

export function recheckCookieName(prefix: string): string {
  return `${prefix}_gerbang_cek`;
}

export function idTokenCookieName(prefix: string): string {
  return `${prefix}_idt`;
}

export function accountNoticeCookieName(prefix: string): string {
  return `${prefix}_kabar_akun`;
}

/**
 * §4.3: what the shared session resolution must do once a live session row has been found.
 *
 * - `ok` — the marker matches the session's `sid`.
 * - `revoke` — the marker is there and different: the gate changed accounts, so the session row
 *   is ended before the 401, not merely refused.
 * - `recheck` — nothing to compare against (no marker, or a session from before this release):
 *   the session is left alone and the browser is sent through one silent check.
 * - `suppressed` — a silent check ran within the last 120 seconds, so the session is used and the
 *   event is logged. Without this a forged `sq_gerbang` from another subdomain could bounce a
 *   browser between the application and Keycloak forever.
 */
export type GateOutcome = "ok" | "revoke" | "recheck" | "suppressed";

export function evaluateGate(input: {
  /** Value of the `sq_gerbang` cookie, or null when the browser sent none. */
  marker: string | null;
  /** The session's `oidc_sid`; null for rows written before this release. */
  oidcSid: string | null;
  /** Whether `<prefix>_gerbang_cek` is present. */
  rechecked: boolean;
}): GateOutcome {
  if (input.oidcSid && input.marker && input.marker === gateMarker(input.oidcSid)) return "ok";
  // A session with no `sid` can never be proved to belong to this gate, so it is not used even
  // inside the guard window. One silent check always replaces it with a session that has one, so
  // this cannot loop.
  if (!input.oidcSid) return "recheck";
  if (input.rechecked) return "suppressed";
  return input.marker ? "revoke" : "recheck";
}

/**
 * §3: the marker cookie. No `Max-Age`: it lives as long as the browser session, exactly like
 * Keycloak's own identity cookie, which is the whole point of ADR-0019 D2.
 */
export function buildGateCookie(marker: string, secure: boolean): string {
  return `${GATE_COOKIE_NAME}=${marker}; ${gateCookieScope(secure)}; HttpOnly; SameSite=Lax`;
}

export function clearGateCookie(secure: boolean): string {
  return `${GATE_COOKIE_NAME}=; ${gateCookieScope(secure)}; HttpOnly; SameSite=Lax; Max-Age=0`;
}

function gateCookieScope(secure: boolean): string {
  return secure ? `Domain=${GATE_COOKIE_DOMAIN}; Path=/; Secure` : "Path=/";
}

/**
 * §3: the last ID token, host-only, read back at sign-out as `id_token_hint`. Measured on
 * Keycloak 26.7.2: without the hint `end_session` only shows a confirmation page and ends nothing.
 */
export function buildIdTokenCookie(prefix: string, idToken: string, secure: boolean): string {
  return `${idTokenCookieName(prefix)}=${idToken}; Path=/; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
}

export function clearIdTokenCookie(prefix: string, secure: boolean): string {
  return `${idTokenCookieName(prefix)}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`;
}

/** §3: the loop guard, set when a silent check leaves for Keycloak. */
export function buildRecheckCookie(prefix: string, secure: boolean): string {
  return `${recheckCookieName(prefix)}=1; Path=/; HttpOnly; SameSite=Lax; Max-Age=${GATE_RECHECK_MAX_AGE_SECONDS}${secure ? "; Secure" : ""}`;
}

/**
 * §3 and §5: the one-time notice. Deliberately **not** HttpOnly — the browser has to read it to
 * show the banner and then delete it. Its content is the single character `1`: it says that the
 * account changed, never which account.
 */
export function buildAccountNoticeCookie(prefix: string, secure: boolean): string {
  return `${accountNoticeCookieName(prefix)}=1; Path=/; SameSite=Lax; Max-Age=${ACCOUNT_NOTICE_MAX_AGE_SECONDS}${secure ? "; Secure" : ""}`;
}
