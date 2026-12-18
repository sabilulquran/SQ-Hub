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

/**
 * §3: the parent-domain cookie every SQ Suite application in one environment reads and writes.
 *
 * The name is configurable because the marker is shared by **domain**, not by deployment: staging
 * lives on `hub-staging.sabilulquran.or.id` with its own realm, so a browser with both open would
 * see two unrelated SSO sessions writing the same cookie and the two would revoke each other
 * without end. Every application of one environment must use the same name, and two environments
 * on the same parent domain must use different ones.
 */
export const DEFAULT_GATE_COOKIE_NAME = "sq_gerbang";

/**
 * §3: the marker cookie can never carry the `__Host-` prefix, because `__Host-` forbids a
 * `Domain` attribute by definition and the marker is scoped to the parent domain on purpose — a
 * cookie scoped to one host would tell `kerja.` nothing about the gate `hub.` just passed. A
 * browser silently drops a `__Host-` cookie that carries `Domain`, so a name chosen by
 * configuration is checked here rather than left to fail invisibly in production.
 */
export function assertGateCookieName(name: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(name)) {
    throw new Error("Nama cookie penanda gerbang hanya boleh huruf, angka, garis bawah, dan tanda hubung.");
  }
  if (name.startsWith("__Host-") || name.startsWith("__Secure-")) {
    throw new Error("Nama cookie penanda gerbang tidak boleh memakai awalan __Host- atau __Secure-.");
  }
  return name;
}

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

/**
 * §4.3: what the loop guard remembers — the gate exactly as it looked when an OIDC round trip
 * left for Keycloak. A digest rather than the value itself, because a browser can send the same
 * cookie name more than once (a sibling subdomain may plant one at another `Path`), so what has
 * to be compared is the whole set. Order-independent: the browser's send order is not ours to
 * rely on.
 */
export function gateWitness(markers: readonly string[]): string {
  const distinct = [...new Set(markers)].sort();
  return createHash("sha256")
    .update(`sq-gerbang-cek/v1\n${distinct.join("\n")}`)
    .digest("base64url")
    .slice(0, 16);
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
 * - `ok` — one of the markers the browser sent matches the session's `sid`.
 * - `revoke` — the gate holds something else: the session row is ended before the 401, not merely
 *   refused.
 * - `recheck` — nothing to compare against (no marker, or a session from before this release):
 *   the session is left alone and the browser is sent through one silent check.
 * - `suppressed` — the gate is bit for bit what the last OIDC round trip of the past 120 seconds
 *   saw, so the session is used and the event is logged.
 */
export type GateOutcome = "ok" | "revoke" | "recheck" | "suppressed";

export function evaluateGate(input: {
  /** **Every** value the browser sent for the marker cookie, not just the first. */
  markers: readonly string[];
  /** The session's `oidc_sid`; null for rows written before this release. */
  oidcSid: string | null;
  /** What `<prefix>_gerbang_cek` recorded, or null when the guard has expired or never ran. */
  witness: string | null;
}): GateOutcome {
  if (input.oidcSid && input.markers.includes(gateMarker(input.oidcSid))) return "ok";
  // A session with no `sid` can never be proved to belong to this gate, so it is not used even
  // inside the guard window. One silent check always replaces it with a session that has one, so
  // this cannot loop.
  if (!input.oidcSid) return "recheck";
  /*
   * The guard covers one thing only: a gate that an OIDC round trip has already looked at and
   * could not reconcile — a constant forged `sq_gerbang` from a sibling subdomain, or a browser
   * that keeps no parent-domain cookie at all. It must never cover a gate that has *moved*, which
   * is why the witness is the gate's own value and not a plain flag: the moment `sq_gerbang`
   * changes, the guard stops applying and the session is ended on that very request. An earlier
   * draft stored `1` here, which left a 120-second window in which an application still answered
   * 200 as the previous account — the exact failure §1c and §6.3 forbid.
   */
  if (input.witness !== null && input.witness === gateWitness(input.markers)) return "suppressed";
  return input.markers.length > 0 ? "revoke" : "recheck";
}

/**
 * §3: the marker cookie. No `Max-Age`: it lives as long as the browser session, exactly like
 * Keycloak's own identity cookie, which is the whole point of ADR-0019 D2.
 */
export function buildGateCookie(name: string, marker: string, secure: boolean): string {
  return `${name}=${marker}; ${gateCookieScope(secure)}; HttpOnly; SameSite=Lax`;
}

export function clearGateCookie(name: string, secure: boolean): string {
  return `${name}=; ${gateCookieScope(secure)}; HttpOnly; SameSite=Lax; Max-Age=0`;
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

/**
 * §3: the loop guard. Its value is the witness — the gate as the OIDC round trip saw it — so the
 * guard expires either with its `Max-Age` or the instant the gate changes, whichever comes first.
 */
export function buildRecheckCookie(prefix: string, witness: string, secure: boolean): string {
  return `${recheckCookieName(prefix)}=${witness}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${GATE_RECHECK_MAX_AGE_SECONDS}${secure ? "; Secure" : ""}`;
}

/**
 * §3 and §5: the one-time notice. Deliberately **not** HttpOnly — the browser has to read it to
 * show the banner and then delete it. Its content is the single character `1`: it says that the
 * account changed, never which account.
 */
export function buildAccountNoticeCookie(prefix: string, secure: boolean): string {
  return `${accountNoticeCookieName(prefix)}=1; Path=/; SameSite=Lax; Max-Age=${ACCOUNT_NOTICE_MAX_AGE_SECONDS}${secure ? "; Secure" : ""}`;
}
