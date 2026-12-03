import { resolveHubRoute } from "@/routes";

/**
 * SQ Hub only: where a page sends the browser when its session has ended (401). The page's own
 * path and query go along as `returnTo`, so after signing in through Akun SQ the person lands on
 * the same page and pop-up (for example `/admin/access?orang=19870001`) instead of on Beranda.
 *
 * The API checks the value again (apps/api/src/modules/hub-auth/return-path.ts) and falls back to
 * `/` for anything it does not accept; this side only avoids sending what it would refuse anyway.
 * Other applications served by this bundle (Kirim, Kerja, Sekretariat, Portal Organ) keep their
 * own start routes and do not use this.
 */
export const HUB_SIGN_IN_START = "/api/auth/oidc/start";
const MAX_RETURN_PATH_LENGTH = 512;

/** The current address without `authError`, so "Coba lagi" retries the page that was asked for. */
export function pathWithoutAuthError(pathname: string, search: string): string {
  const params = new URLSearchParams(search);
  params.delete("authError");
  const query = params.toString();
  return query ? `${pathname}?${query}` : pathname;
}

export function hubSignInPath(pathname: string, search: string): string {
  if (!pathname.startsWith("/") || pathname.startsWith("//")) return HUB_SIGN_IN_START;
  if (resolveHubRoute(pathname) === "not-found") return HUB_SIGN_IN_START;
  const path = pathWithoutAuthError(pathname, search);
  if (path === "/" || path.length > MAX_RETURN_PATH_LENGTH) return HUB_SIGN_IN_START;
  return `${HUB_SIGN_IN_START}?returnTo=${encodeURIComponent(path)}`;
}

/** Starts the Akun SQ sign-in and comes back to the page that is open now. */
export function startHubSignIn(): void {
  window.location.assign(hubSignInPath(window.location.pathname, window.location.search));
}
