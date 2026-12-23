import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { join, resolve, sep } from "node:path";

import type { Pool } from "pg";

import { QuranError } from "./db.js";

/**
 * QURAN-IMPL-001 §5.3, §5.5, §8.1 and §11: reading the built edition from disk and serving it.
 *
 * §11 is the rule this file exists to keep: the content is read from per-page static files and
 * is **never** loaded into memory as a whole. What may stay in memory is the small index — the
 * live edition, its manifest, and the 1,209-entry file map with their checksums — about 150 kB.
 * Pages and fonts are streamed from disk per request and never cached in the process.
 */
export const JUMLAH_HALAMAN = 604;

export interface QuranManifest {
  edisi: string;
  lengkap: boolean;
  mushaf: { nama: string; keterangan: string; halaman: number; baris_per_halaman: number; qirat: string };
  jumlah: { halaman: number; surah: number; ayat: number; font: number };
  /** §8.4: the page each juz (30) and each hizb (60) begins on, read off the built pages. */
  navigasi?: { juz: number[]; hizb: number[]; ayat_halaman?: string[]; ayat_juz?: string[] };
  /** The reciters this edition carries timings for; the recordings themselves are never here. */
  audio?: { id: string; nama: string }[] | null;
  dibangun_pada: string;
  sumber: { qf_sync_pada: string; qf_schema: number; quranenc?: Record<string, string> };
  atribusi: string;
  berkas: Record<string, { sha256: string; ukuran: number }>;
}

export interface QuranIndex {
  edisi: string;
  akar: string;
  manifest: QuranManifest;
  dibacaPada: number;
}

export interface QuranSyncStatus {
  terakhirPada: Date | null;
  gagalBerturut: number;
}

export interface QuranContentConfig {
  root: string;
  staleHours: number;
}

/**
 * The index is re-read when `current` changes, so a sync that swaps the symlink is picked up
 * without restarting Hub. The check is a stat of the symlink, not a read of the manifest.
 */
export class QuranContent {
  private index: QuranIndex | null = null;
  private diperiksaPada = 0;

  constructor(
    private readonly config: QuranContentConfig,
    private readonly sekarang: () => number = Date.now,
  ) {}

  /** The live edition, re-read at most once every 30 seconds. Throws when none is installed. */
  async muat(): Promise<QuranIndex> {
    const current = join(this.config.root, "current");
    const now = this.sekarang();
    if (this.index && now - this.diperiksaPada < 30_000) return this.index;

    let mtime: number;
    try {
      mtime = (await stat(current)).mtimeMs;
    } catch {
      this.index = null;
      throw new QuranError(503, "content_missing", "Isi mushaf belum terpasang di server ini.");
    }
    this.diperiksaPada = now;
    if (this.index && this.index.dibacaPada >= mtime) return this.index;

    let manifest: QuranManifest;
    try {
      manifest = JSON.parse(await readFile(join(current, "manifest.json"), "utf-8")) as QuranManifest;
    } catch {
      // A half-written edition is never served: verify.mjs only swaps `current` after the gate
      // passes, so reaching here means something outside the pipeline touched the directory.
      this.index = null;
      throw new QuranError(503, "content_unreadable", "Isi mushaf tidak bisa dibaca.");
    }
    this.index = { edisi: manifest.edisi, akar: current, manifest, dibacaPada: this.sekarang() };
    return this.index;
  }

  /**
   * §5.5: a copy that could not be refreshed within QURAN_SYNC_STALE_HOURS **and** whose last
   * syncs failed is refused with an honest sentence, rather than served quietly as if current.
   * Both conditions are required: Developer Terms allow serving the last synced copy through an
   * outage, so a long quiet spell alone is not staleness.
   */
  periksaKedaluwarsa(status: QuranSyncStatus): void {
    if (status.gagalBerturut <= 0 || !status.terakhirPada) return;
    const umurJam = (this.sekarang() - status.terakhirPada.getTime()) / 3_600_000;
    if (umurJam < this.config.staleHours) return;
    const tanggal = status.terakhirPada.toISOString().slice(0, 10);
    throw new QuranError(503, "content_stale", `Isi mushaf belum bisa disegarkan sejak ${tanggal}.`);
  }

  /** Resolves a path inside the live edition, refusing anything that escapes it. */
  berkas(index: QuranIndex, relatif: string): { jalur: string; sha256: string; ukuran: number } {
    const catatan = index.manifest.berkas[relatif];
    if (!catatan) throw new QuranError(404, "tidak_ditemukan", "Berkas tidak ada dalam edisi ini.");
    const akar = resolve(index.akar);
    const jalur = resolve(join(akar, relatif));
    // The name came from the manifest, not from the request, so this cannot currently fail —
    // it is here so that a future caller that forgets to look the name up still cannot escape.
    if (jalur !== akar && !jalur.startsWith(akar + sep)) {
      throw new QuranError(404, "tidak_ditemukan", "Berkas tidak ada dalam edisi ini.");
    }
    // A manifest that records no usable size is a broken edition, not a servable one. Saying so
    // here turns it into one clear error; letting it through turned it into `Content-Length:
    // undefined`, a truncated body, and a reader staring at a blank failure.
    if (typeof catatan.sha256 !== "string" || !Number.isInteger(catatan.ukuran) || catatan.ukuran < 0) {
      throw new QuranError(503, "edisi_rusak", "Edisi mushaf tidak lengkap di server ini.");
    }
    return { jalur, sha256: catatan.sha256, ukuran: catatan.ukuran };
  }

  aliran(jalur: string): NodeJS.ReadableStream {
    // 16 kB rather than Node's 64 kB default. Measured on Mi8 against the real edition, §11's
    // round of 40 pages and 40 fonts at once, ten times over: the stream buffers are what grows
    // the process, and the allocator gives those pages back slowly. Same harness, same box,
    // this path before and after: RSS +44.2 MB against +38.0 MB, with `arrayBuffers` back at
    // its starting value both times and the JS heap flat, so nothing is retained either way.
    // A page font is 160 kB, so this is ten reads instead of three: cheap where memory is the
    // scarce thing and the disk is local.
    return createReadStream(jalur, { highWaterMark: 16 * 1024 });
  }
}

/** §5.4 bookkeeping, written by the sync timer in Q2c and read here on every content request. */
export async function bacaStatusSinkron(pool: Pool): Promise<QuranSyncStatus> {
  const result = await pool.query<{ nilai: { last_synced_at?: string; gagal_berturut?: number } }>(
    "SELECT nilai FROM quran_status WHERE kunci = 'sinkron'",
  );
  const nilai = result.rows[0]?.nilai;
  if (!nilai?.last_synced_at) return { terakhirPada: null, gagalBerturut: 0 };
  return {
    terakhirPada: new Date(nilai.last_synced_at),
    gagalBerturut: Number(nilai.gagal_berturut ?? 0),
  };
}

/** `pages/045.json` from 45. The zero padding is the pipeline's, so it lives in one place. */
export function namaBerkasHalaman(nomor: number): string {
  return `pages/${String(nomor).padStart(3, "0")}.json`;
}

export function namaBerkasFont(halaman: number): string {
  // Unpadded, as the Quran Foundation CDN names them (§5.7): p1.woff2, not p001.woff2.
  return `fonts/v2/p${halaman}.woff2`;
}

export function namaBerkasAudio(qari: string): string {
  return `audio/${qari}.json`;
}

/** R1 ships one translation; the id is in the path so a second one need not move the first. */
export const TERJEMAH_BAWAAN = "id-kemenag";

export function namaBerkasTerjemah(surah: number, id: string = TERJEMAH_BAWAAN): string {
  return `translations/${id}/${String(surah).padStart(3, "0")}.json`;
}
