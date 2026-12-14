/** Kerja pages on the kerja. host (KERJA-IMPL-001 §8). */
export type KerjaRoute =
  | { name: "tugas" }
  | { name: "ruang-daftar" }
  | { name: "ruang"; ruangId: string }
  | { name: "papan"; papanId: string }
  | { name: "kalender"; papanId: string }
  | { name: "kartu"; kartuId: string }
  | { name: "cari"; ruangId: string }
  | { name: "berkas"; ruangId: string }
  | { name: "arsip"; ruangId: string }
  | { name: "cetakan"; ruangId: string }
  | { name: "pengumuman"; ruangId: string }
  | { name: "pengaturan"; ruangId: string }
  | { name: "program-daftar"; ruangId: string }
  | { name: "program"; programId: string }
  | { name: "versi"; versiId: string }
  | { name: "persetujuan" }
  | { name: "ajukan" }
  | { name: "permintaan-daftar" }
  | { name: "permintaan"; kartuId: string }
  | { name: "preferensi" }
  | { name: "admin" }
  | { name: "not-found" };

const ID = "([0-9a-f-]{36})";

export function resolveKerjaRoute(pathname: string): KerjaRoute {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (path === "/" || path === "/tugas") return { name: "tugas" };
  if (path === "/ruang") return { name: "ruang-daftar" };
  if (path === "/preferensi") return { name: "preferensi" };
  if (path === "/pengelola") return { name: "admin" };
  if (path === "/persetujuan") return { name: "persetujuan" };
  if (path === "/ajukan") return { name: "ajukan" };
  if (path === "/permintaan") return { name: "permintaan-daftar" };
  const match = (pattern: string) => new RegExp(`^${pattern}$`, "i").exec(path)?.[1];
  const kalender = match(`/papan/${ID}/kalender`);
  if (kalender) return { name: "kalender", papanId: kalender };
  const papan = match(`/papan/${ID}`);
  if (papan) return { name: "papan", papanId: papan };
  const permintaan = match(`/permintaan/${ID}`);
  if (permintaan) return { name: "permintaan", kartuId: permintaan };
  const kartu = match(`/kartu/${ID}`);
  if (kartu) return { name: "kartu", kartuId: kartu };
  const versi = match(`/anggaran-versi/${ID}`);
  if (versi) return { name: "versi", versiId: versi };
  const program = match(`/program/${ID}`);
  if (program) return { name: "program", programId: program };
  const programDaftar = match(`/ruang/${ID}/program`);
  if (programDaftar) return { name: "program-daftar", ruangId: programDaftar };
  for (const name of ["cari", "berkas", "arsip", "cetakan", "pengumuman", "pengaturan"] as const) {
    const ruangId = match(`/ruang/${ID}/${name}`);
    if (ruangId) return { name, ruangId };
  }
  const ruang = match(`/ruang/${ID}`);
  if (ruang) return { name: "ruang", ruangId: ruang };
  return { name: "not-found" };
}

/** True on `kerja.sabilulquran.or.id`; the same web bundle then shows only Kerja (§2). */
export function isKerjaHost(hostname: string): boolean {
  return hostname === "kerja.sabilulquran.or.id" || hostname.startsWith("kerja.");
}

/** Client-side navigation without a router library: push the path and tell the app. */
export function navigate(path: string, replace = false): void {
  if (replace) window.history.replaceState({}, "", path);
  else window.history.pushState({}, "", path);
  window.dispatchEvent(new PopStateEvent("popstate"));
}
