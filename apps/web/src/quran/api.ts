/** Browser contract for `/api/quran/v1/*` (QURAN-IMPL-001 §8.1). */

export class QuranRequestError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface QuranContext {
  displayName: string;
  pengelola: boolean;
  /** null when no edition is installed, unreadable, or too stale to serve (§5.5). */
  edisi: string | null;
}

export interface Edisi {
  edisi: string;
  mushaf: { nama: string; keterangan: string; halaman: number; baris_per_halaman: number; qirat: string };
  jumlah: { halaman: number; surah: number; ayat: number; font: number };
  /** The page each juz and each hizb begins on, built from the pages themselves (§8.4). */
  navigasi: { juz: number[]; hizb: number[] } | null;
  dibangun_pada: string;
  disinkron_pada: string;
  quranenc: Record<string, string> | null;
  atribusi: string;
}

export interface Surah {
  nomor: number;
  nama_arab: string;
  nama_latin: string;
  arti: string;
  jumlah_ayat: number;
  tempat_turun: "makkiyah" | "madaniyah";
  halaman_awal: number;
}

export type JenisBaris = "ayat" | "kepala_surah" | "basmalah" | "kosong";

export interface Kata {
  glyph: string;
  ayat: string;
  jenis: "kata" | "akhir";
  posisi: number;
}

export interface Baris {
  nomor: number;
  jenis: JenisBaris;
  surah?: number;
  basmalah_sebaris?: boolean;
  kata: Kata[];
}

export interface Halaman {
  halaman: number;
  juz: number[];
  hizb: number[];
  baris: Baris[];
}

async function quranFetch<T>(path: string): Promise<T> {
  const response = await fetch(`/api/quran/v1${path}`, {
    headers: { accept: "application/json" },
    credentials: "same-origin",
  });
  if (!response.ok) {
    let code = "gagal";
    let message = "Al-Qur'an belum dapat dibuka. Silakan coba lagi.";
    try {
      const body = (await response.json()) as { error?: string; message?: string };
      code = body.error ?? code;
      message = body.message ?? message;
    } catch {
      /* a body that is not JSON tells us nothing more than the status already did */
    }
    throw new QuranRequestError(response.status, code, message);
  }
  return (await response.json()) as T;
}

export const muatContext = () => quranFetch<QuranContext>("/context");
export const muatEdisi = () => quranFetch<Edisi>("/edition");
export const muatSurah = () => quranFetch<{ edisi: string; items: Surah[] }>("/surahs");
export const muatHalaman = (nomor: number) => quranFetch<Halaman>(`/pages/${nomor}`);

/**
 * §8.4: the font of a page is loaded on its own and cached by the browser, and the pages either
 * side are loaded ahead. The URL carries the edition, so the bytes at it never change and the
 * response is `immutable` — a page revisited later costs nothing.
 */
const dimuat = new Map<string, Promise<void>>();

export function namaFont(edisi: string, halaman: number): string {
  return `QCF-${edisi.replace(/[^a-z0-9]/gi, "-")}-${halaman}`;
}

export function muatFont(edisi: string, halaman: number): Promise<void> {
  const nama = namaFont(edisi, halaman);
  const ada = dimuat.get(nama);
  if (ada) return ada;
  const url = `/api/quran/v1/content/${encodeURIComponent(edisi)}/fonts/v2/p${halaman}.woff2`;
  const janji = (async () => {
    const face = new FontFace(nama, `url(${url}) format('woff2')`);
    await face.load();
    document.fonts.add(face);
  })().catch((error: unknown) => {
    // A page whose font failed is retried next time rather than remembered as broken for good.
    dimuat.delete(nama);
    throw error;
  });
  dimuat.set(nama, janji);
  return janji;
}

/** Only `nama_latin` and `nama_arab` are searched: the surah list is small and already loaded. */
export function cariSurah(items: Surah[], kata: string): Surah[] {
  const q = kata.trim().toLowerCase();
  if (!q) return items;
  const angka = Number(q);
  if (Number.isInteger(angka) && angka >= 1 && angka <= 114) return items.filter((s) => s.nomor === angka);
  const polos = (teks: string) => teks.toLowerCase().replace(/[^a-z0-9؀-ۿ]/g, "");
  const cari = polos(q);
  return items.filter(
    (s) => polos(s.nama_latin).includes(cari) || polos(s.arti).includes(cari) || s.nama_arab.includes(q),
  );
}
