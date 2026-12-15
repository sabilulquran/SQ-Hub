import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { bacaMetadata, halamanAwalSurah } from "./tanzil.mjs";

/**
 * Builds `content/surah-id.json` (QURAN-IMPL-001 §2.5, QURAN-A-01).
 *
 *   node scripts/quran/build-surah-id.mjs [--check]
 *
 * Two inputs, kept apart on purpose:
 *   - facts from Tanzil's metadata: Arabic name, ayah count, Makkiyah/Madaniyah, opening page;
 *   - `nama-surah-id.txt`, SQ's own 114 lines of Latin name and Indonesian meaning.
 *
 * Nothing here is hand-edited in the output. Change `nama-surah-id.txt` and run this again.
 * `--check` rebuilds and compares instead of writing, which is what CI runs.
 */
const namaPath = fileURLToPath(new URL("./nama-surah-id.txt", import.meta.url));
const keluaranPath = fileURLToPath(new URL("../../content/surah-id.json", import.meta.url));

export function bangunSurahId() {
  const meta = bacaMetadata();
  const nama = new Map();
  for (const line of readFileSync(namaPath, "utf-8").trim().split(/\r?\n/)) {
    const [nomor, latin, arti] = line.split("|");
    if (!nomor || !latin || !arti) throw new Error(`Baris nama surah tidak lengkap: ${line}`);
    nama.set(Number(nomor), { latin, arti });
  }
  if (nama.size !== 114) throw new Error(`nama-surah-id.txt harus 114 baris, ada ${nama.size}`);

  const items = meta.surah.map((s) => {
    const id = nama.get(s.nomor);
    if (!id) throw new Error(`Surah ${s.nomor} tidak punya nama Indonesia`);
    return {
      nomor: s.nomor,
      nama_arab: s.namaArab,
      nama_latin: id.latin,
      nama_tanzil: s.namaTanzil,
      arti: id.arti,
      jumlah_ayat: s.jumlahAyat,
      tempat_turun: s.tipe === "Meccan" ? "makkiyah" : "madaniyah",
      halaman_awal: halamanAwalSurah(meta, s.nomor),
    };
  });

  return {
    _spec: "QURAN-IMPL-001 §2.5 (QURAN-A-01)",
    _catatan: "Dibangun oleh scripts/quran/build-surah-id.mjs. Jangan diedit tangan. nama_arab, jumlah_ayat, tempat_turun, dan halaman_awal berasal dari metadata Tanzil (content/tanzil/LISENSI.md). nama_latin dan arti ditulis sendiri mengikuti mushaf cetak Kemenag dan berstatus DRAFT sampai dicocokkan halaman per halaman.",
    _sumber_fakta: "Tanzil Project — https://tanzil.net/docs/quran_metadata",
    jumlah_surah: items.length,
    jumlah_ayat: items.reduce((total, item) => total + item.jumlah_ayat, 0),
    items,
  };
}

export function serialisasi(data) {
  return `${JSON.stringify(data, null, 2)}\n`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const teks = serialisasi(bangunSurahId());
  if (process.argv.includes("--check")) {
    const ada = readFileSync(keluaranPath, "utf-8");
    if (ada !== teks) {
      console.error("content/surah-id.json tidak sama dengan hasil build. Jalankan: node scripts/quran/build-surah-id.mjs");
      process.exit(1);
    }
    console.log("content/surah-id.json cocok dengan hasil build");
  } else {
    writeFileSync(keluaranPath, teks, "utf-8");
    console.log(`content/surah-id.json ditulis (${teks.length} bita)`);
  }
}
