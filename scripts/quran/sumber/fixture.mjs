import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { QARI } from "../audio.mjs";
import { bacaMetadata, bacaTeksUthmani, ordinal } from "../tanzil.mjs";
import { punyaBarisBasmalah } from "../edisi.mjs";
import { potongAwalanBasmalah } from "../normalisasi.mjs";

/**
 * The `fixture` content source (QURAN-IMPL-001 §3): a small mushaf in Quran Foundation's record
 * shape, built from the Tanzil copy that is already in this repository under CC BY 3.0.
 *
 * It exists so the pipeline and the whole content gate can run in CI, where no licensed copy may
 * ever live (QF-3). It is deliberately not a forgery of Quran Foundation's data: the glyphs are
 * Tanzil's own words, and the mushaf record says it is a fixture. What it does reproduce exactly
 * is the *shape* — including the surah-header and basmalah lines that carry no words, which is
 * the part of the real data most likely to break (§5.7).
 */
export const HALAMAN_FIXTURE = [1, 2, 45, 604];
const BARIS_MAKS = 15;
const WOFF2 = Buffer.from([0x77, 0x4f, 0x46, 0x32, 0x00, 0x01, 0x00, 0x00]);

export function bangunFixture({ root, halamanDipilih = HALAMAN_FIXTURE }) {
  const meta = bacaMetadata();
  const { ayat } = bacaTeksUthmani();
  const ordinalHalaman = meta.halaman.map((h) => ({ nomor: h.nomor, mulai: ordinal(meta, h.surah, h.ayat) }));

  // verse_id is Tanzil's absolute ayah ordinal, so the fixture's ids behave like the real ones.
  // Quran Foundation keeps the basmalah out of ayah 1 and gives it its own line; Tanzil's txt-2
  // export prefixes it (N-3). The fixture follows Quran Foundation, so gate C-12 still has real
  // work to do instead of comparing a text with itself.
  const ayatOrdinal = new Map();
  ayat.forEach((a, i) => ayatOrdinal.set(i + 1, { ...a, teks: potongAwalanBasmalah(a.teks, a.surah, a.ayat) }));

  const verses = ayat.map((a, i) => ({
    id: i + 1,
    chapter_id: a.surah,
    verse_number: a.ayat,
    verse_key: `${a.surah}:${a.ayat}`,
    juz_number: cariNomor(meta.juz, meta, a),
    hizb_number: cariNomor(meta.hizb, meta, a),
    rub_el_hizb_number: cariNomor(meta.hizb, meta, a),
    sajdah_type: null,
    text_uthmani: ayatOrdinal.get(i + 1).teks,
    record_type: "verse",
  }));
  const chapters = meta.surah.map((s) => ({
    id: s.nomor,
    chapter_number: s.nomor,
    name_arabic: s.namaArab,
    name_simple: s.namaTanzil,
    verses_count: s.jumlahAyat,
    record_type: "chapter",
  }));

  const halamanRec = [];
  const kataRec = [];
  let idKata = 1;
  for (const nomor of halamanDipilih) {
    const mulai = ordinalHalaman.find((h) => h.nomor === nomor)?.mulai;
    const berikut = ordinalHalaman.find((h) => h.nomor === nomor + 1)?.mulai ?? ayat.length + 1;
    if (!mulai) throw new Error(`Halaman ${nomor} tidak ada di metadata Tanzil`);
    const isi = [];
    for (let o = mulai; o < berikut; o += 1) isi.push({ id: o, ...ayatOrdinal.get(o) });

    // Surahs opening on this page need their header line, and a basmalah line where they have
    // one — and those lines sit where the surah begins, not all at the top of the page. Page 587
    // of the real mushaf opens two surahs that way, so the fixture has to do the same or it
    // would never exercise gate C-13.
    const mulaiSurah = [...new Set(isi.filter((a) => a.ayat === 1).map((a) => a.surah))];
    let dipesan = 0;
    for (const su of mulaiSurah) dipesan += punyaBarisBasmalah(su) ? 2 : 1;

    // Words grouped by surah, because a surah always starts on a fresh line.
    const kelompok = [];
    for (const a of isi) {
      const potong = a.teks.split(" ").filter(Boolean);
      const kata = potong.map((teks, i) => ({ ayat: a, teks, posisi: i + 1 }));
      kata.push({ ayat: a, teks: "\u06dd", posisi: potong.length + 1, akhir: true });
      const akhir = kelompok[kelompok.length - 1];
      if (akhir && akhir.surah === a.surah) akhir.kata.push(...kata);
      else kelompok.push({ surah: a.surah, mulaiSurah: a.ayat === 1, kata });
    }

    // Share the lines that are left between the groups, by weight, at least one line each.
    const tersedia = BARIS_MAKS - dipesan;
    if (tersedia < kelompok.length) throw new Error(`Fixture halaman ${nomor} tidak muat dalam ${BARIS_MAKS} baris`);
    const total = kelompok.reduce((n, g) => n + g.kata.length, 0);
    let sisa = tersedia;
    kelompok.forEach((g, i) => {
      g.baris = i === kelompok.length - 1 ? sisa : Math.max(1, Math.min(sisa - (kelompok.length - 1 - i), Math.round((g.kata.length / total) * tersedia)));
      sisa -= g.baris;
    });

    let baris = 0;
    for (const g of kelompok) {
      if (g.mulaiSurah) baris += punyaBarisBasmalah(g.surah) ? 2 : 1;
      const perBaris = Math.ceil(g.kata.length / g.baris);
      g.kata.forEach((k, i) => {
        const barisKata = baris + 1 + Math.floor(i / perBaris);
        if (barisKata > BARIS_MAKS) throw new Error(`Fixture halaman ${nomor} melewati ${BARIS_MAKS} baris`);
        kataRec.push({
          id: idKata,
          mushaf_id: 1,
          word_id: idKata,
          verse_id: k.ayat.id,
          text: k.teks,
          char_type_id: k.akhir ? 3 : 1,
          char_type_name: k.akhir ? "end" : "word",
          page_number: nomor,
          line_number: barisKata,
          position_in_verse: k.posisi,
          position_in_line: (i % perBaris) + 1,
          position_in_page: i + 1,
          css_class: null,
          css_style: null,
          record_type: "mushaf_word",
        });
        idKata += 1;
      });
      baris += g.baris;
    }

    const mapping = {};
    for (const a of isi) {
      const k = String(a.surah);
      mapping[k] = mapping[k] ? `${mapping[k].split("-")[0]}-${a.ayat}` : `${a.ayat}-${a.ayat}`;
    }
    halamanRec.push({
      id: 1000 + nomor,
      mushaf_id: 1,
      page_number: nomor,
      verses_count: isi.length,
      verse_mapping: mapping,
      record_type: "mushaf_page",
    });
  }

  const rawQf = join(root, "raw", "qf");
  mkdirSync(rawQf, { recursive: true });
  writeFileSync(join(rawQf, "quran_core-1.json"), JSON.stringify({ resource_group: "quran_core", resource_id: 1, schema_version: "fixture", records: [...chapters, ...verses] }));
  writeFileSync(join(rawQf, "mushafs-1.json"), JSON.stringify({
    resource_group: "mushafs",
    resource_id: 1,
    schema_version: "fixture",
    records: [
      {
        id: 1,
        name: "QCF V2 (fixture)",
        description: "Fixture dari Tanzil untuk tes; berdiri menggantikan cetakan King Fahd Complex 1441 hijri.",
        pages_count: 604,
        lines_per_page: BARIS_MAKS,
        default_font_name: "v2",
        qirat: { id: 1, name: "Hafs" },
        record_type: "mushaf",
      },
      ...halamanRec,
      ...kataRec,
    ],
  }));

  const dirFont = join(root, "raw", "fonts", "v2");
  mkdirSync(dirFont, { recursive: true });
  for (const nomor of halamanDipilih) writeFileSync(join(dirFont, `p${nomor}.woff2`), WOFF2);

  // The ayahs these pages actually carry — the same set C-11 will hold the translation to.
  const kunciDipakai = new Set(
    kataRec.map((k) => {
      const a = ayatOrdinal.get(k.verse_id);
      return `${a.surah}:${a.ayat}`;
    }),
  );
  const terjemah = tulisTerjemahFixture({ root, kunciAyat: kunciDipakai });

  // One reciter, three seconds an ayah, so C-14 has real work to do in CI. No recording is involved.
  const qari = QARI[0];
  writeFileSync(join(rawQf, `chapter_recitations-${qari.qf}.json`), JSON.stringify({
    resource_id: qari.qf,
    records: [
      ...meta.surah.map((s) => ({ record_type: "chapter_audio_file", chapter_id: s.nomor, audio_url: `https://download.quranicaudio.com/fixture/${s.nomor}.mp3` })),
      ...ayat.map((a) => ({ record_type: "audio_segment", verse_key: `${a.surah}:${a.ayat}`, timestamp_from: (a.ayat - 1) * 3000, timestamp_to: a.ayat * 3000 })),
    ],
  }));
  writeFileSync(join(rawQf, ".sync-token-audio"), "fixture\n");

  return { halaman: halamanDipilih, kata: kataRec.length, ayat: verses.length, terjemah };
}

/**
 * A stand-in translation, in QuranEnc's shape, so gate C-11 has real work to do in CI.
 *
 * The words are visibly not a translation of anything. The Kemenag text is a second party's work
 * under its own conditions (§2.4) and does not belong in a public repository any more than the
 * mushaf layout does; what CI needs is the *shape*, and a line that announces itself as a fixture
 * can never be mistaken for scripture if one ever escapes into a screenshot.
 */
export function tulisTerjemahFixture({ root, kunciAyat }) {
  const dir = join(root, "raw", "quranenc", "id-kemenag");
  mkdirSync(dir, { recursive: true });
  const perSurah = new Map();
  for (const kunci of kunciAyat) {
    const [surah] = kunci.split(":").map(Number);
    if (!perSurah.has(surah)) perSurah.set(surah, []);
    perSurah.get(surah).push({ ayat: kunci, teks: `(terjemah fixture ${kunci})`, catatan: "" });
  }
  for (const [surah, ayat] of perSurah) {
    ayat.sort((a, b) => Number(a.ayat.split(":")[1]) - Number(b.ayat.split(":")[1]));
    writeFileSync(join(dir, `${String(surah).padStart(3, "0")}.json`), JSON.stringify({ surah, versi: "fixture-1.0.1", ayat }));
  }
  writeFileSync(
    join(dir, "meta.json"),
    JSON.stringify({
      id: "id-kemenag",
      kunci: "indonesian_affairs",
      versi: "fixture-1.0.1",
      judul: "Fixture, bukan terjemah sungguhan",
      penerbit: "Fixture",
      sumber: "Fixture",
      diambil_pada: "2026-12-17T00:00:00.000Z",
      jumlah_surah: perSurah.size,
    }),
  );
  return { surah: perSurah.size, ayat: kunciAyat.size };
}

function cariNomor(daftar, meta, a) {
  const target = ordinal(meta, a.surah, a.ayat);
  let hasil = 1;
  for (const d of daftar) {
    if (ordinal(meta, d.surah, d.ayat) <= target) hasil = d.nomor;
    else break;
  }
  return hasil;
}
