/** Al-Qur'an pages on the quran. host (QURAN-IMPL-001 §3, §8.4). */
export type QuranRoute = "beranda" | "not-found";

export function resolveQuranRoute(pathname: string): QuranRoute {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (path === "/") return "beranda";
  return "not-found";
}

/** True on `quran.sabilulquran.or.id`; the same web bundle then shows only the R0 landing page (Q1). */
export function isQuranHost(hostname: string): boolean {
  return hostname === "quran.sabilulquran.or.id" || hostname.startsWith("quran.");
}
