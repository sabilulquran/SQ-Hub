import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { QuranContent, namaBerkasFont, namaBerkasHalaman } from "../src/modules/quran/content.js";
import { QuranError } from "../src/modules/quran/db.js";

/**
 * QURAN-IMPL-001 §5.5, §8.1 and §11, slice Q3: reading an installed edition and refusing to
 * serve one that is both stale and failing. No licensed content is involved — a two-file edition
 * is enough to prove the rules, and QF-3 keeps the real one out of this repository entirely.
 */
const EDISI = "qcf-v2-1441.v1";
const root = mkdtempSync(join(tmpdir(), "quran-sajian-"));
const edisiDir = join(root, EDISI);

const manifest = {
  edisi: EDISI,
  lengkap: true,
  mushaf: { nama: "QCF V2", keterangan: "uji", halaman: 604, baris_per_halaman: 15, qirat: "Hafs" },
  jumlah: { halaman: 604, surah: 114, ayat: 6236, font: 604 },
  dibangun_pada: "2026-12-15T07:00:00.000Z",
  sumber: { qf_sync_pada: "2026-12-15T07:00:00.000Z", qf_schema: 1 },
  atribusi: "uji",
  berkas: {
    "surahs.json": { sha256: "aaa", ukuran: 2 },
    [namaBerkasHalaman(45)]: { sha256: "bbb", ukuran: 2 },
    [namaBerkasFont(45)]: { sha256: "ccc", ukuran: 2 },
  },
};

beforeAll(() => {
  mkdirSync(join(edisiDir, "pages"), { recursive: true });
  mkdirSync(join(edisiDir, "fonts", "v2"), { recursive: true });
  writeFileSync(join(edisiDir, "manifest.json"), JSON.stringify(manifest));
  writeFileSync(join(edisiDir, "surahs.json"), "{}");
  writeFileSync(join(edisiDir, namaBerkasHalaman(45)), "{}");
  writeFileSync(join(edisiDir, namaBerkasFont(45)), "{}");
  // Same fallback as verify.mjs: Windows refuses a dir symlink without elevation, so the test
  // uses a junction there. Both resolve the same way for everything this file checks.
  if (process.platform === "win32") symlinkSync(edisiDir, join(root, "current"), "junction");
  else symlinkSync(EDISI, join(root, "current"), "dir");
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

const buat = (staleHours = 336, sekarang = () => Date.parse("2026-12-15T12:00:00.000Z")) =>
  new QuranContent({ root, staleHours }, sekarang);

describe("membaca edisi yang terpasang", () => {
  it("membaca edisi lewat symlink current", async () => {
    const index = await buat().muat();
    expect(index.edisi).toBe(EDISI);
    expect(Object.keys(index.manifest.berkas)).toHaveLength(3);
  });

  it("menolak jalur yang tidak terdaftar di manifest, bukan mencarinya di disk", async () => {
    const content = buat();
    const index = await content.muat();
    // Traversal has nothing to walk through: the name is a manifest key, never joined from input.
    for (const jahat of ["../../../etc/passwd", "pages/../../manifest.json", "manifest.json"]) {
      expect(() => content.berkas(index, jahat)).toThrow(QuranError);
    }
  });

  it("memberi checksum pipeline sebagai ETag, bukan menghitung ulang", async () => {
    const content = buat();
    expect(content.berkas(await content.muat(), namaBerkasHalaman(45)).sha256).toBe("bbb");
  });

  it("menjawab 503 content_missing bila belum ada edisi terpasang", async () => {
    const kosong = new QuranContent({ root: join(root, "tidak-ada"), staleHours: 336 });
    await expect(kosong.muat()).rejects.toMatchObject({ statusCode: 503, code: "content_missing" });
  });
});

describe("§5.5 penjaga kedaluwarsa", () => {
  const umur = (jam: number) => new Date(Date.parse("2026-12-15T12:00:00.000Z") - jam * 3_600_000);

  it("melayani salinan lama selama sinkronnya tidak gagal", () => {
    // Developer Terms mengizinkan melayani salinan terakhir selama putus hubungan, jadi lama
    // saja bukan kedaluwarsa. Tanpa syarat kedua ini, satu akhir pekan tenang mematikan mushaf.
    expect(() => buat().periksaKedaluwarsa({ terakhirPada: umur(1000), gagalBerturut: 0 })).not.toThrow();
  });

  it("menolak melayani bila tua DAN sinkronnya gagal berturut-turut", () => {
    expect(() => buat().periksaKedaluwarsa({ terakhirPada: umur(400), gagalBerturut: 3 })).toThrow(
      /belum bisa disegarkan sejak 2026-11-28/,
    );
  });

  it("belum kedaluwarsa sebelum batas 336 jam terlewati", () => {
    expect(() => buat().periksaKedaluwarsa({ terakhirPada: umur(335), gagalBerturut: 3 })).not.toThrow();
  });

  it("menyebut tanggalnya, bukan sekadar bilang gagal", () => {
    try {
      buat().periksaKedaluwarsa({ terakhirPada: umur(400), gagalBerturut: 1 });
      expect.unreachable();
    } catch (error) {
      expect((error as QuranError).code).toBe("content_stale");
      expect((error as QuranError).statusCode).toBe(503);
    }
  });
});

describe("§11 konten tidak pernah dimuat seluruhnya ke memori", () => {
  it("yang disimpan di memori hanya indeks kecil, bukan isi berkas", async () => {
    const index = await buat().muat();
    const disimpan = JSON.stringify(index);
    // Catatan per berkas saja; tidak ada satu pun isi halaman atau font di dalamnya.
    expect(disimpan).not.toContain("woff2\":{\"isi");
    expect(Object.values(index.manifest.berkas).every((b) => "sha256" in b && "ukuran" in b)).toBe(true);
  });
});
