export type HubRoute = "home" | "apps" | "account" | "admin" | "yayasan" | "not-found";

/**
 * Admin SQ pages that exist (sidebar in components/shellNavigation.ts). Any other `/admin/...`
 * address is "not found", the same answer a non-administrator gets, instead of silently showing
 * the application registry.
 */
export const ADMIN_PATHS = [
  "/admin",
  "/admin/access",
  "/admin/audit",
  "/admin/lifecycle",
  "/admin/hcis-roles",
  "/admin/platform-administrators",
  "/admin/organ",
] as const;

export type AdminPath = (typeof ADMIN_PATHS)[number];

/** The admin page for an address, with or without a trailing slash; null when there is none. */
export function adminPath(pathname: string): AdminPath | null {
  const normalized = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return (ADMIN_PATHS as readonly string[]).includes(normalized) ? (normalized as AdminPath) : null;
}

export function resolveHubRoute(pathname: string): HubRoute {
  if (pathname === "/") return "home";
  if (pathname === "/apps" || pathname === "/apps/") return "apps";
  if (pathname === "/account" || pathname === "/account/") return "account";
  if (pathname === "/yayasan" || pathname === "/yayasan/") return "yayasan";
  if (adminPath(pathname)) return "admin";
  return "not-found";
}
