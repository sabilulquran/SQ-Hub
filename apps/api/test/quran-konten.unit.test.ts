import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { bangunSurahId, serialisasi } from "../../../scripts/quran/build-surah-id.mjs";
import { bacaMetadata, bacaTeksUthmani, halamanAwalSurah, ordinal } from "../../../scripts/quran/tanzil.mjs";

/**
 * QURAN-IMPL-001 §5.6, bagian gate konten yang bisa berjalan penuh di CI hari ini: C-1, C-2, C-3,
 * dan sisi Tanzil dari C-6. C-4, C-5, C-7–C-11 menunggu tata letak dan font dari Quran Foundation;
 * C-12 menunggu tata letak itu untuk dibandingkan.
 */
const meta = bacaMetadata();
const teks = bacaTeksUthmani();
const surahId = JSON.parse(readFileSync(fileURLToPath(new URL("../../../content/surah-id.json", import.meta.url)), "utf-8")) as {
  jumlah_surah: number;
  jumlah_ayat: number;
  items: Array<{ nomor: number; nama_arab: string; nama_latin: string; arti: string; jumlah_ayat: number; tempat_turun: string; halaman_awal: number }>;
};

describe("C-1 — 114 surah", () => {
  it("metadata, teks, dan tabel nama semuanya 114", () => {
    expect(meta.surah).toHaveLength(114);
    expect(new Set(teks.ayat.map((a) => a.surah)).size).toBe(114);
    expect(surahId.items).toHaveLength(114);
    expect(surahId.jumlah_surah).toBe(114);
  });

  it("nomor surah 1 sampai 114 tanpa bolong atau ganda", () => {
    expect(meta.surah.map((s) => s.nomor)).toEqual(Array.from({ length: 114 }, (_, i) => i + 1));
    expect(surahId.items.map((s) => s.nomor)).toEqual(Array.from({ length: 114 }, (_, i) => i + 1));
  });
});

describe("C-2 — 6.236 ayat", () => {
  it("teks Uthmani berisi tepat 6.236 baris ayat", () => {
    expect(teks.ayat).toHaveLength(6236);
  });

  it("metadata dan tabel nama sampai pada angka yang sama", () => {
    expect(meta.surah.reduce((total, s) => total + s.jumlahAyat, 0)).toBe(6236);
    expect(surahId.jumlah_ayat).toBe(6236);
  });

  it("tidak ada ayat kosong, dan tiap ayat muncul sekali", () => {
    const kunci = new Set<string>();
    for (const a of teks.ayat) {
      expect(a.teks.trim().length).toBeGreaterThan(0);
      const k = `${a.surah}:${a.ayat}`;
      expect(kunci.has(k)).toBe(false);
      kunci.add(k);
    }
    expect(kunci.size).toBe(6236);
  });
});

describe("C-3 — jumlah ayat tiap surah, 114 angka satu per satu", () => {
  it("teks Uthmani cocok dengan metadata, surah demi surah", () => {
    const dariTeks = new Map<number, number>();
    for (const a of teks.ayat) dariTeks.set(a.surah, (dariTeks.get(a.surah) ?? 0) + 1);
    const beda = meta.surah.filter((s) => dariTeks.get(s.nomor) !== s.jumlahAyat);
    expect(beda.map((s) => `${s.nomor}: metadata ${s.jumlahAyat} vs teks ${dariTeks.get(s.nomor)}`)).toEqual([]);
  });

  it("tabel nama Indonesia cocok dengan metadata, surah demi surah", () => {
    const beda = surahId.items.filter((item) => item.jumlah_ayat !== meta.surah[item.nomor - 1]!.jumlahAyat);
    expect(beda.map((item) => `${item.nomor} ${item.nama_latin}`)).toEqual([]);
  });

  it("nomor ayat tiap surah berurutan dari 1 tanpa lompatan", () => {
    const rusak: string[] = [];
    let surahBerjalan = 0;
    let berikutnya = 1;
    for (const a of teks.ayat) {
      if (a.surah !== surahBerjalan) {
        surahBerjalan = a.surah;
        berikutnya = 1;
      }
      if (a.ayat !== berikutnya) rusak.push(`${a.surah}:${a.ayat} seharusnya ${berikutnya}`);
      berikutnya += 1;
    }
    expect(rusak).toEqual([]);
  });
});

describe("C-6 — sisi Tanzil: 604 awal halaman", () => {
  it("604 halaman, nomor 1 sampai 604 tanpa bolong atau ganda", () => {
    expect(meta.halaman).toHaveLength(604);
    expect(meta.halaman.map((h) => h.nomor)).toEqual(Array.from({ length: 604 }, (_, i) => i + 1));
  });

  it("tiap awal halaman menunjuk ayat yang benar-benar ada", () => {
    const ada = new Set(teks.ayat.map((a) => `${a.surah}:${a.ayat}`));
    const hilang = meta.halaman.filter((h) => !ada.has(`${h.surah}:${h.ayat}`));
    expect(hilang.map((h) => `halaman ${h.nomor} → ${h.surah}:${h.ayat}`)).toEqual([]);
  });

  it("awal halaman maju terus, tidak pernah mundur", () => {
    let sebelumnya = 0;
    for (const h of meta.halaman) {
      const sekarang = ordinal(meta, h.surah, h.ayat);
      expect(sekarang).toBeGreaterThan(sebelumnya);
      sebelumnya = sekarang;
    }
  });

  it("halaman 1 mulai dari Al-Fatihah 1 dan halaman 604 dari Al-Ikhlas 1", () => {
    expect(meta.halaman[0]).toMatchObject({ nomor: 1, surah: 1, ayat: 1 });
    expect(meta.halaman[603]).toMatchObject({ nomor: 604, surah: 112, ayat: 1 });
  });

  it("30 juz dan 240 rubu' hizb, seperti mushaf cetak", () => {
    expect(meta.juz).toHaveLength(30);
    expect(meta.hizb).toHaveLength(240);
  });
});

describe("QURAN-A-01 — tabel nama surah milik SQ", () => {
  it("sama persis dengan hasil build; tidak ada yang diedit tangan", () => {
    const dibangun = serialisasi(bangunSurahId());
    const tersimpan = readFileSync(fileURLToPath(new URL("../../../content/surah-id.json", import.meta.url)), "utf-8");
    expect(tersimpan).toBe(dibangun);
  });

  it("tiap surah punya nama Latin, arti, dan tempat turun yang terisi", () => {
    for (const item of surahId.items) {
      expect(item.nama_latin.trim().length).toBeGreaterThan(0);
      expect(item.arti.trim().length).toBeGreaterThan(0);
      expect(["makkiyah", "madaniyah"]).toContain(item.tempat_turun);
      expect(item.nama_arab.trim().length).toBeGreaterThan(0);
    }
  });

  it("halaman awal tiap surah berada di 1..604 dan tidak pernah mundur", () => {
    let sebelumnya = 0;
    for (const item of surahId.items) {
      expect(item.halaman_awal).toBeGreaterThanOrEqual(1);
      expect(item.halaman_awal).toBeLessThanOrEqual(604);
      expect(item.halaman_awal).toBeGreaterThanOrEqual(sebelumnya);
      sebelumnya = item.halaman_awal;
    }
  });

  it("menyebut Al-Falaq dan An-Nas Makkiyah, dan itu pilihan sadar", () => {
    // Pemeriksaan silang 2026-12-15 (spec §2.5): satu daftar Indonesia lain menyebut kedua surah
    // ini Madaniyah. Itu perselisihan ulama yang nyata tentang al-Mu'awwizatain, bukan salah
    // salin. Kita mengikuti Tanzil dan label mushaf cetak Kemenag. Tes ini ada supaya nilainya
    // tidak pernah berubah diam-diam; mengubahnya adalah keputusan owner, bukan perapihan data.
    expect(surahId.items[112]).toMatchObject({ nomor: 113, nama_latin: "Al-Falaq", tempat_turun: "makkiyah" });
    expect(surahId.items[113]).toMatchObject({ nomor: 114, nama_latin: "An-Nas", tempat_turun: "makkiyah" });
  });

  it("cocok dengan sepuluh halaman pembuka yang diperiksa langsung di mushaf cetak", () => {
    // Dicocokkan dengan Mushaf Madinah 604 halaman, 15 baris.
    const dicek: Record<number, number> = { 2: 2, 3: 50, 4: 77, 18: 293, 36: 440, 55: 531, 67: 562, 78: 582, 112: 604, 114: 604 };
    for (const [surah, halaman] of Object.entries(dicek)) {
      expect(`${surah} → ${surahId.items[Number(surah) - 1]!.halaman_awal}`).toBe(`${surah} → ${halaman}`);
      expect(halamanAwalSurah(meta, Number(surah))).toBe(halaman);
    }
  });
});

describe("L-1 dan L-2 — syarat Tanzil", () => {
  it("blok hak cipta Tanzil masih utuh di teks Uthmani", () => {
    const blok = teks.blokHakCipta.join("\n");
    expect(blok).toContain("PLEASE DO NOT REMOVE OR CHANGE THIS COPYRIGHT BLOCK");
    expect(blok).toContain("Tanzil Quran Text (Uthmani, Version 1.1)");
    expect(blok).toContain("Creative Commons Attribution 3.0");
    expect(blok).toContain("CHANGING IT IS NOT ALLOWED");
    expect(blok).toContain("tanzil.net");
  });

  it("metadata membawa pernyataan lisensinya sendiri", () => {
    expect(meta.lisensi).toBe("cc-by");
  });
});
