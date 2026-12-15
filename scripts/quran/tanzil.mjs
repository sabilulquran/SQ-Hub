import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * Reader for the two Tanzil files in `content/tanzil/` (QURAN-IMPL-001 §5, L-1 and L-2).
 * Parsing only — nothing here edits, normalises or "fixes" the text. The Tanzil terms allow
 * verbatim copies and forbid changing it, so the only thing this module may do is read.
 */
const root = fileURLToPath(new URL("../../content/tanzil/", import.meta.url));

export function bacaTeksUthmani(path = `${root}quran-uthmani.txt`) {
  const raw = readFileSync(path, "utf-8");
  const ayat = [];
  for (const line of raw.split(/\r?\n/)) {
    if (line === "" || line.startsWith("#")) continue;
    const parts = line.split("|");
    if (parts.length !== 3) throw new Error(`Baris Tanzil tidak berbentuk surah|ayat|teks: ${line.slice(0, 40)}`);
    ayat.push({ surah: Number(parts[0]), ayat: Number(parts[1]), teks: parts[2] });
  }
  return { ayat, blokHakCipta: raw.split(/\r?\n/).filter((line) => line.startsWith("#")) };
}

export function bacaMetadata(path = `${root}quran-data.xml`) {
  const xml = readFileSync(path, "utf-8");
  const surah = [...xml.matchAll(/<sura index="(\d+)" ayas="(\d+)" start="(\d+)" name="([^"]+)" tname="([^"]+)" ename="([^"]+)" type="([^"]+)"/g)]
    .map((m) => ({ nomor: Number(m[1]), jumlahAyat: Number(m[2]), mulai: Number(m[3]), namaArab: m[4], namaTanzil: m[5], tipe: m[7] }));
  const halaman = [...xml.matchAll(/<page index="(\d+)" sura="(\d+)" aya="(\d+)"/g)]
    .map((m) => ({ nomor: Number(m[1]), surah: Number(m[2]), ayat: Number(m[3]) }));
  const juz = [...xml.matchAll(/<juz index="(\d+)" sura="(\d+)" aya="(\d+)"/g)]
    .map((m) => ({ nomor: Number(m[1]), surah: Number(m[2]), ayat: Number(m[3]) }));
  const hizb = [...xml.matchAll(/<quarter index="(\d+)" sura="(\d+)" aya="(\d+)"/g)]
    .map((m) => ({ nomor: Number(m[1]), surah: Number(m[2]), ayat: Number(m[3]) }));
  const lisensi = /<quran[^>]*license="([^"]+)"/.exec(xml)?.[1] ?? null;
  return { surah, halaman, juz, hizb, lisensi };
}

/**
 * The absolute ayah ordinal (1-based) of surah:ayat, used to put page starts and surah starts on
 * one line. Tanzil's `start` attribute is the 0-based offset of each surah's first ayah.
 */
export function ordinal(meta, surah, ayat) {
  const s = meta.surah[surah - 1];
  if (!s || s.nomor !== surah) throw new Error(`Surah ${surah} tidak ada di metadata`);
  return s.mulai + ayat;
}

/** The page a surah opens on: the last page that starts at or before its first ayah. */
export function halamanAwalSurah(meta, surah) {
  const target = ordinal(meta, surah, 1);
  let hasil = 1;
  for (const h of meta.halaman) {
    if (ordinal(meta, h.surah, h.ayat) <= target) hasil = h.nomor;
    else break;
  }
  return hasil;
}
