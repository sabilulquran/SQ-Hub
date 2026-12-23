import type { WorkspaceApplication } from "@/types";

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
  navigasi: {
    juz: number[];
    hizb: number[];
    /** The first ayah of each page and of each juz; absent on editions built before the player. */
    ayat_halaman?: string[];
    ayat_juz?: string[];
  } | null;
  dibangun_pada: string;
  disinkron_pada: string;
  quranenc: Record<string, string> | null;
  /** The reciters that can be played; null while the edition carries no timings. */
  audio?: { id: string; nama: string }[] | null;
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

/**
 * Who this browser is signed in as, whatever Al-Qur'an then decides about them
 * (sq-core-app-shell.md). Read from the session alone, so the account menu stands on the refusal
 * screen too. Display name and username only — never the NIP or the NIK.
 */
export interface SesiQuran {
  displayName: string;
  username: string | null;
}

/** Null when nobody is signed in or the session cannot be read; then no account menu is shown. */
export async function muatSesi(): Promise<SesiQuran | null> {
  try {
    const body = await quranFetch<SesiQuran>("/sesi");
    return typeof body.displayName === "string" ? body : null;
  } catch {
    return null;
  }
}

/** HUB-IMPL-022: any failure returns null and the launcher shows the Al-Qur'an tile only. */
export async function muatPeluncur(): Promise<WorkspaceApplication[] | null> {
  try {
    const body = await quranFetch<{ applications: WorkspaceApplication[] | null }>("/launcher");
    return Array.isArray(body.applications) ? body.applications : null;
  } catch {
    return null;
  }
}

export const muatContext = () => quranFetch<QuranContext>("/context");
export const muatEdisi = () => quranFetch<Edisi>("/edition");
export const muatSurah = () => quranFetch<{ edisi: string; items: Surah[] }>("/surahs");
export const muatHalaman = (nomor: number) => quranFetch<Halaman>(`/pages/${nomor}`);

export interface Terjemah {
  surah: number;
  id: string;
  /** QuranEnc condition 3: shown wherever the translation is shown, never only in a manifest. */
  versi: string;
  penerbit: string;
  sumber: string;
  items: { ayat: string; teks: string; catatan: string }[];
}

/**
 * One surah's translation, kept once it has been fetched.
 *
 * A reader taps ayah after ayah down the same page, and those ayahs are nearly always from the
 * same surah; fetching the file each time would be the same bytes over and over on a connection
 * that may be paying for them by the megabyte. The cache is per load, not stored: a new edition
 * means a new page load anyway.
 */
const terjemahTersimpan = new Map<number, Promise<Terjemah>>();

export function muatTerjemah(surah: number): Promise<Terjemah> {
  const ada = terjemahTersimpan.get(surah);
  if (ada) return ada;
  const janji = quranFetch<Terjemah>(`/surahs/${surah}/translation`).catch((kegagalan: unknown) => {
    // A failure must not be remembered: the next tap should ask again, not replay the error.
    terjemahTersimpan.delete(surah);
    throw kegagalan;
  });
  terjemahTersimpan.set(surah, janji);
  return janji;
}

/** One reciter: per surah the recording's address, and when each ayah begins, closed by the end. */
export interface DataQari {
  id: string;
  nama: string;
  surah: { url: string; batas: number[] }[];
}

const qariTersimpan = new Map<string, Promise<DataQari>>();

/** Kept once fetched, like the translation above; a failure is forgotten so the next tap asks again. */
export function muatQari(id: string): Promise<DataQari> {
  const ada = qariTersimpan.get(id);
  if (ada) return ada;
  const janji = quranFetch<DataQari>(`/audio/${encodeURIComponent(id)}`).catch((kegagalan: unknown) => {
    qariTersimpan.delete(id);
    throw kegagalan;
  });
  qariTersimpan.set(id, janji);
  return janji;
}

export function lupakanTerjemah(): void {
  terjemahTersimpan.clear();
}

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
