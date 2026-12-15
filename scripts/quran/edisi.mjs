/**
 * Shapes Quran Foundation's snapshot rows into the edition laid out in QURAN-IMPL-001 §5.3.
 * Pure functions over records: nothing here fetches, and nothing writes.
 *
 * The one piece of real reasoning is which lines carry no words. The mushaf is 15 lines a page,
 * but `mushaf_word` only holds words, so a surah header and a basmalah line are simply absent
 * (§5.7: 116 pages have fewer than 15 line numbers in use). Their place is derived from where
 * each surah starts, and `periksaBarisKosong` then checks that derivation on every page, so a
 * change in Quran Foundation's shape fails the build instead of rendering a wrong page.
 */
export const BARIS_PER_HALAMAN = 15;
export const JUMLAH_HALAMAN = 604;
/**
 * Pages whose first ayah differs between this layout and Tanzil's page index, measured on
 * 2026-12-15 (QURAN-IMPL-001 §5.7, QURAN-A-07). Two legitimate paginations, not an error; the
 * count is pinned so that a change on either side fails gate C-6 instead of passing unnoticed.
 */
export const BEDA_HALAMAN_TANZIL = 25;

/**
 * How the 114 surah openings are set, measured on 2026-12-15 (§5.7). Counts, not a list of
 * Quran Foundation's rows: enough to catch a change in their data, nothing that redistributes it.
 */
export const BENTUK_PEMBUKA = { dua_baris: 94, satu_baris: 18, tanpa_basmalah: 2 };

/** Surahs opening on a page, from its verse_mapping: a mapping that starts at ayah 1. */
export function surahMulaiDi(halaman) {
  return Object.entries(halaman.verse_mapping ?? {})
    .filter(([, rentang]) => Number(String(rentang).split("-")[0]) === 1)
    .map(([surah]) => Number(surah))
    .sort((a, b) => a - b);
}

/** Al-Fatihah's basmalah is ayah 1 and at-Tawbah has none, so neither gets a basmalah line. */
export function punyaBarisBasmalah(surah) {
  return surah !== 1 && surah !== 9;
}

export function susunHalaman({ halaman, kata, ayatMeta }) {
  const perHalaman = new Map();
  for (const w of kata) {
    if (!perHalaman.has(w.page_number)) perHalaman.set(w.page_number, []);
    perHalaman.get(w.page_number).push(w);
  }

  return halaman
    .slice()
    .sort((a, b) => a.page_number - b.page_number)
    .map((p) => {
      const kataHalaman = (perHalaman.get(p.page_number) ?? [])
        .slice()
        .sort((a, b) => a.line_number - b.line_number || a.position_in_line - b.position_in_line);

      const barisKata = new Map();
      for (const w of kataHalaman) {
        if (!barisKata.has(w.line_number)) barisKata.set(w.line_number, []);
        barisKata.get(w.line_number).push(w);
      }

      // How many lines a surah's opening takes is the mushaf's typesetting decision, not
      // something to derive: of the 112 surahs that carry a basmalah, 94 are given two empty
      // lines (title band, then basmalah) and 18 are given one, with the basmalah drawn on the
      // band itself. So read what is there — count the empty lines above the surah's first word
      // — instead of assuming a number and rendering the wrong page where the assumption fails.
      const terisi = new Set(kataHalaman.map((w) => w.line_number));
      const jenisBaris = new Map();
      for (const surah of surahMulaiDi(p)) {
        const pertama = kataHalaman.find((w) => ayatMeta.get(w.verse_id)?.surah === surah);
        if (!pertama) continue;
        let kosong = 0;
        for (let ln = pertama.line_number - 1; ln >= 1 && !terisi.has(ln); ln -= 1) kosong += 1;
        if (kosong === 0) continue; // reported by periksaBarisKosong
        const basmalah = punyaBarisBasmalah(surah);
        if (basmalah && kosong >= 2) {
          jenisBaris.set(pertama.line_number - 2, { jenis: "kepala_surah", surah });
          jenisBaris.set(pertama.line_number - 1, { jenis: "basmalah", surah });
        } else {
          jenisBaris.set(pertama.line_number - 1, { jenis: "kepala_surah", surah, basmalah_sebaris: basmalah });
        }
      }


      const baris = [];
      for (let n = 1; n <= BARIS_PER_HALAMAN; n += 1) {
        const kataBaris = barisKata.get(n);
        if (kataBaris) {
          baris.push({
            nomor: n,
            jenis: "ayat",
            kata: kataBaris.map((w) => {
              const meta = ayatMeta.get(w.verse_id);
              return {
                glyph: w.text,
                ayat: meta ? `${meta.surah}:${meta.ayat}` : null,
                jenis: w.char_type_name === "end" ? "akhir_ayat" : "kata",
                posisi: w.position_in_line,
              };
            }),
          });
          continue;
        }
        const ditandai = jenisBaris.get(n);
        baris.push(ditandai ? { nomor: n, ...ditandai, kata: [] } : { nomor: n, jenis: "kosong", kata: [] });
      }

      const kunciAyat = [];
      const juz = new Set();
      const hizb = new Set();
      for (const w of kataHalaman) {
        const meta = ayatMeta.get(w.verse_id);
        if (!meta) continue;
        const kunci = `${meta.surah}:${meta.ayat}`;
        if (kunciAyat[kunciAyat.length - 1] !== kunci) kunciAyat.push(kunci);
        if (meta.juz) juz.add(meta.juz);
        if (meta.hizb) hizb.add(meta.hizb);
      }

      return {
        halaman: p.page_number,
        baris,
        ayat: [...new Set(kunciAyat)],
        juz: [...juz].sort((a, b) => a - b),
        hizb: [...hizb].sort((a, b) => a - b),
        font: `p${p.page_number}.woff2`,
      };
    });
}

/**
 * Gate C-13: every surah that opens on a page must have a title line, its basmalah must have a
 * place (its own line, or the title line), and no line may hold both a word and a marker.
 * Returns the problems, and the tally of opening shapes for the build to compare with
 * BENTUK_PEMBUKA — a change in Quran Foundation's typesetting then fails loudly.
 */
export function periksaBarisKosong(halamanSusun, halamanMentah) {
  const mentah = new Map(halamanMentah.map((p) => [p.page_number, p]));
  const masalah = [];
  const bentuk = { dua_baris: 0, satu_baris: 0, tanpa_basmalah: 0 };
  for (const h of halamanSusun) {
    for (const surah of surahMulaiDi(mentah.get(h.halaman) ?? {})) {
      const kepala = h.baris.find((b) => b.jenis === "kepala_surah" && b.surah === surah);
      if (!kepala) {
        masalah.push(`halaman ${h.halaman}: surah ${surah} mulai di sini tanpa baris kepala surah`);
        continue;
      }
      if (!punyaBarisBasmalah(surah)) bentuk.tanpa_basmalah += 1;
      else if (h.baris.some((b) => b.jenis === "basmalah" && b.surah === surah)) bentuk.dua_baris += 1;
      else if (kepala.basmalah_sebaris) bentuk.satu_baris += 1;
      else masalah.push(`halaman ${h.halaman}: surah ${surah} punya basmalah tetapi tidak ada tempatnya`);
    }
    for (const b of h.baris) {
      if (b.jenis !== "ayat" && b.kata.length) masalah.push(`halaman ${h.halaman} baris ${b.nomor}: baris bukan ayat tetapi berisi kata`);
    }
  }
  return { masalah, bentuk };
}

/** verse_id -> {surah, ayat, juz, hizb, rub, sajdah}, from a quran_core snapshot. */
export function petaAyat(records) {
  const peta = new Map();
  for (const v of records) {
    if (v.record_type !== "verse") continue;
    peta.set(v.id, {
      surah: v.chapter_id,
      ayat: v.verse_number,
      kunci: v.verse_key ?? `${v.chapter_id}:${v.verse_number}`,
      juz: v.juz_number ?? null,
      hizb: v.hizb_number ?? null,
      rub: v.rub_el_hizb_number ?? null,
      sajdah: v.sajdah_type ?? null,
      teks: v.text_uthmani ?? null,
    });
  }
  return peta;
}
