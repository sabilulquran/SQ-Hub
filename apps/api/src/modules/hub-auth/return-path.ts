/**
 * Where SQ Hub sends a person after signing in through Akun SQ.
 *
 * A deep link such as `/admin/access?orang=19870001` used to be lost: every 401 started a fresh
 * sign-in that always came back to `/`. The page now passes its own same-origin relative path as
 * `returnTo`, and this module decides whether that path may be used. It is stored server-side in
 * the OIDC transaction row (never in the `state` parameter) and re-checked when it is read back.
 *
 * Only a relative path on the Hub's own origin is accepted, and only for the pages the Hub web app
 * serves (apps/web/src/routes.ts). Anything else, including `//host`, a scheme, a backslash, a
 * control character, or an unknown page, falls back to `/`. Security-sensitive: open redirect.
 */

/** A path checked by `safeHubReturnPath`: starts with a single `/`, no scheme, no host. */
export type HubReturnPath = string;

const MAX_RETURN_PATH_LENGTH = 512;
const PROBE_ORIGIN = "https://hub.invalid";
const HUB_PAGES = new Set(["/", "/apps", "/apps/", "/account", "/account/", "/yayasan", "/yayasan/", "/admin", "/admin/"]);
/** `/admin/<section>` with an optional trailing slash; sections are lower-case words. */
const ADMIN_SECTION = /^\/admin\/[a-z0-9-]{1,64}\/?$/;
function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/** The legacy `returnTo=account` value used by the account page and its tests. */
export const LEGACY_ACCOUNT_RETURN = "account";

export function safeHubReturnPath(value: unknown): HubReturnPath | null {
  if (typeof value !== "string") return null;
  if (value.length === 0 || value.length > MAX_RETURN_PATH_LENGTH) return null;
  if (!value.startsWith("/") || value.startsWith("//")) return null;
  if (value.includes("\\") || hasControlCharacter(value)) return null;

  let parsed: URL;
  try {
    parsed = new URL(value, PROBE_ORIGIN);
  } catch {
    return null;
  }
  if (parsed.origin !== PROBE_ORIGIN) return null;
  if (!HUB_PAGES.has(parsed.pathname) && !ADMIN_SECTION.test(parsed.pathname)) return null;

  // A sign-in error marker must not survive into the page after a successful sign-in.
  if (parsed.searchParams.has("authError")) parsed.searchParams.delete("authError");
  const result = `${parsed.pathname}${parsed.search}`;
  return result.length <= MAX_RETURN_PATH_LENGTH ? result : null;
}

/** True for `/account` (with or without slash or query): its sign-in errors show on the account page. */
export function isAccountReturnPath(path: HubReturnPath | null | undefined): boolean {
  if (!path) return false;
  const pathname = path.split("?")[0];
  return pathname === "/account" || pathname === "/account/";
}

/** The page that shows a sign-in error for this return path. */
export function authErrorRedirect(
  path: HubReturnPath | null | undefined,
  category: "identity_unavailable" | "oidc_failed",
): string {
  return isAccountReturnPath(path) ? `/account?authError=${category}` : `/?authError=${category}`;
}
