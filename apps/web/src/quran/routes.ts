/** Al-Qur'an pages on the quran. host (QURAN-IMPL-001 §3, §8.4). */
export type QuranRoute =
  | { name: "mushaf"; halaman: number | null }
  | { name: "tentang" }
  | { name: "privasi" }
  | { name: "ketentuan" }
  | { name: "not-found" };

export const HALAMAN_PERTAMA = 1;
export const HALAMAN_TERAKHIR = 604;

export function resolveQuranRoute(pathname: string): QuranRoute {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (path === "/") return { name: "mushaf", halaman: null };
  if (path === "/tentang") return { name: "tentang" };
  if (path === "/privasi") return { name: "privasi" };
  if (path === "/ketentuan") return { name: "ketentuan" };
  const halaman = /^\/halaman\/(\d{1,3})$/.exec(path);
  if (halaman) {
    const nomor = Number(halaman[1]);
    if (nomor >= HALAMAN_PERTAMA && nomor <= HALAMAN_TERAKHIR) return { name: "mushaf", halaman: nomor };
  }
  return { name: "not-found" };
}

/**
 * QF-7: the two legal pages must open without signing in, so they are the only routes the shell
 * renders before it has a session.
 */
export function routeTanpaMasuk(route: QuranRoute): boolean {
  return route.name === "privasi" || route.name === "ketentuan";
}

/** True on `quran.sabilulquran.or.id`; the same web bundle then shows the Al-Qur'an app. */
export function isQuranHost(hostname: string): boolean {
  return hostname === "quran.sabilulquran.or.id" || hostname.startsWith("quran.");
}

export function hrefHalaman(nomor: number): string {
  return `/halaman/${nomor}`;
}

/**
 * §8.4: a wide screen shows two pages side by side with the **odd page on the right**, as the
 * printed mushaf opens: 1 faces 2, 3 faces 4. The list is in reading order, and the row it fills
 * runs right to left, so the odd page comes first.
 */
export function spread(halaman: number, dua: boolean): number[] {
  if (!dua) return [halaman];
  const kanan = halaman % 2 === 1 ? halaman : halaman - 1;
  return kanan + 1 > HALAMAN_TERAKHIR ? [kanan] : [kanan, kanan + 1];
}

/** The next spread, in reading order: Arabic reads right to left, so "next" moves left. */
export function geser(halaman: number, arah: 1 | -1, dua: boolean): number {
  const langkah = dua ? 2 : 1;
  const tujuan = halaman + arah * langkah;
  return Math.min(HALAMAN_TERAKHIR, Math.max(HALAMAN_PERTAMA, tujuan));
}

/** Shorter than this is a tap or a tremble, not a page being turned. */
const GESER_MIN_PX = 60;

/**
 * The page turn a swipe asks for. The next page of a mushaf lies to the **left**, so the reader
 * pulls it in by swiping to the **right**, the opposite of a Latin book. 0 means no turn: too
 * short, or mostly vertical.
 */
export function arahGeser(dx: number, dy: number): 1 | -1 | 0 {
  if (Math.abs(dx) < GESER_MIN_PX || Math.abs(dx) < Math.abs(dy)) return 0;
  return dx > 0 ? 1 : -1;
}

/** The same direction on a keyboard: the left arrow goes to the page on the left, the next one. */
export function arahTombol(tombol: string): 1 | -1 | 0 {
  if (tombol === "ArrowLeft" || tombol === "PageDown") return 1;
  if (tombol === "ArrowRight" || tombol === "PageUp") return -1;
  return 0;
}
