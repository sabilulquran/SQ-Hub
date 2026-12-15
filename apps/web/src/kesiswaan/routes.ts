/** Kesiswaan SQ pages on the kesiswaan. host (KSW-IMPL-001 §4). */
export type KesiswaanRoute = "beranda" | "not-found";

export function resolveKesiswaanRoute(pathname: string): KesiswaanRoute {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (path === "/") return "beranda";
  return "not-found";
}

/** True on `kesiswaan.sabilulquran.or.id`; the same web bundle then shows only the R0 landing page (§3). */
export function isKesiswaanHost(hostname: string): boolean {
  return hostname === "kesiswaan.sabilulquran.or.id" || hostname.startsWith("kesiswaan.");
}
