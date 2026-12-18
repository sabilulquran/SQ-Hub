/**
 * HUB-IMPL-025 §4.1: an application opened from another one arrives with `?akun=<fingerprint>`.
 * Before the application uses its session, the browser hands that fingerprint to the start route,
 * which decides on the server whether the session there is the same account (ADR-0019 D3-D5).
 *
 * The fingerprint is not a secret and grants nothing: it only narrows which account may continue.
 */

const FINGERPRINT = /^[A-Za-z0-9_-]{22}$/;
/**
 * Set by the server after "Masuk dengan akun yang tadi", before Akun SQ signs the other account out.
 * On https only the `__Host-` name counts: a sibling subdomain cannot set that one, so it cannot send
 * every visit back to the start route.
 */
const CONTINUATION_MARKER_SECURE = /(?:^|;\s*)__Host-sq_[a-z]+_akun_lanjut_ada=1(?:;|$)/;
const CONTINUATION_MARKER_LOCAL = /(?:^|;\s*)(?:__Host-)?sq_[a-z]+_akun_lanjut_ada=1(?:;|$)/;
export const ACCOUNT_MISMATCH_PATHNAME = "/akun-berbeda";

export interface AccountEntryDecision {
  /** The address without `akun`, for `history.replaceState`; null when nothing to remove. */
  cleanUrl: string | null;
  /** Where to go now, or null to load the application as before. */
  start: string | null;
}

export function accountEntry(
  location: { pathname: string; search: string; hash: string; protocol?: string },
  cookie: string,
): AccountEntryDecision {
  const params = new URLSearchParams(location.search);
  const startPath = location.pathname === "/account" || location.pathname === "/account/"
    ? "/api/auth/oidc/start?returnTo=account"
    : "/api/auth/oidc/start";

  if (params.has("akun")) {
    const akun = params.get("akun") ?? "";
    params.delete("akun");
    const rest = params.toString();
    const cleanUrl = `${location.pathname}${rest ? `?${rest}` : ""}${location.hash}`;
    if (!FINGERPRINT.test(akun)) return { cleanUrl, start: null };
    const separator = startPath.includes("?") ? "&" : "?";
    return { cleanUrl, start: `${startPath}${separator}akun=${akun}` };
  }

  // After a failed start the page carries `authError`: show it, never go round again.
  const marker = location.protocol === "http:" ? CONTINUATION_MARKER_LOCAL : CONTINUATION_MARKER_SECURE;
  if (location.pathname !== ACCOUNT_MISMATCH_PATHNAME && !params.has("authError") && marker.test(cookie)) {
    return { cleanUrl: null, start: startPath };
  }
  return { cleanUrl: null, start: null };
}

/** Reads `document.cookie`, which may throw in a sandboxed frame. */
export function readDocumentCookie(): string {
  try {
    return window.document.cookie;
  } catch {
    return "";
  }
}
