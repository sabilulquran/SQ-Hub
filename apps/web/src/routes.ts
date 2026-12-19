export type HubRoute = "home" | "apps" | "account" | "activation" | "admin" | "yayasan" | "not-found";

export function resolveHubRoute(pathname: string): HubRoute {
  if (pathname === "/") return "home";
  if (pathname === "/apps" || pathname === "/apps/") return "apps";
  if (pathname === "/account" || pathname === "/account/") return "account";
  // HUB-IMPL-027: opened without a session, from the link HC sends over WhatsApp.
  if (pathname === "/aktivasi" || pathname === "/aktivasi/") return "activation";
  if (pathname === "/yayasan" || pathname === "/yayasan/") return "yayasan";
  if (pathname === "/admin" || pathname.startsWith("/admin/")) return "admin";
  return "not-found";
}
