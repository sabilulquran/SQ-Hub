/** Portal Organ Yayasan pages on the organ. host (ORGAN-IMPL-001 §3, §4). */
export type OrganRoute =
  | { name: "ringkasan" }
  | { name: "keputusan" }
  | { name: "aplikasi"; applicationKey: string }
  | { name: "laporan"; applicationKey: string; reportSlug: string }
  | { name: "not-found" };

const SEGMENT = "[a-z0-9][a-z0-9-]{0,62}";
const APPLICATION = new RegExp(`^/aplikasi/(${SEGMENT})$`);
const REPORT = new RegExp(`^/aplikasi/(${SEGMENT})/(${SEGMENT})$`);

export function resolveOrganRoute(pathname: string): OrganRoute {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (path === "/") return { name: "ringkasan" };
  if (path === "/keputusan") return { name: "keputusan" };
  const application = APPLICATION.exec(path);
  if (application) return { name: "aplikasi", applicationKey: application[1]! };
  const report = REPORT.exec(path);
  if (report) return { name: "laporan", applicationKey: report[1]!, reportSlug: report[2]! };
  return { name: "not-found" };
}

/** Rincian of one application stays on the organ host (owner, 2026-11-13). */
export function detailHref(applicationKey: string): string {
  return `/aplikasi/${encodeURIComponent(applicationKey)}`;
}

/** One report of one application, the third level of the portal (ORGAN-IMPL-001 §3.2). */
export function reportHref(applicationKey: string, reportSlug: string): string {
  return `/aplikasi/${encodeURIComponent(applicationKey)}/${encodeURIComponent(reportSlug)}`;
}

export function isOrganHost(hostname: string): boolean {
  return hostname === "organ.sabilulquran.or.id" || hostname.startsWith("organ.");
}
