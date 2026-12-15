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

      // Where each surah that opens here puts its first word, and therefore where its
      // header and basmalah lines sit.
      const jenisBaris = new Map();
      for (const surah of surahMulaiDi(p)) {
        const pertama = kataHalaman.find((w) => ayatMeta.get(w.verse_id)?.surah === surah);
        if (!pertama) continue;
        const kepala = pertama.line_number - (punyaBarisBasmalah(surah) ? 2 : 1);
        if (kepala >= 1 && !barisKata.has(kepala)) jenisBaris.set(kepala, { jenis: "kepala_surah", surah });
        if (punyaBarisBasmalah(surah) && kepala + 1 >= 1 && !barisKata.has(kepala + 1)) {
          jenisBaris.set(kepala + 1, { jenis: "basmalah", surah });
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
 * The derivation above, checked rather than trusted: every surah that opens on a page must have
 * its header line, and its basmalah line where it has one, and no line may hold both a word and
 * a marker. Returns the pages that do not fit, which the build treats as a failure.
 */
export function periksaBarisKosong(halamanSusun, halamanMentah) {
  const mentah = new Map(halamanMentah.map((p) => [p.page_number, p]));
  const masalah = [];
  for (const h of halamanSusun) {
    const mulai = surahMulaiDi(mentah.get(h.halaman) ?? {});
    for (const surah of mulai) {
      const kepala = h.baris.find((b) => b.jenis === "kepala_surah" && b.surah === surah);
      if (!kepala) {
        masalah.push(`halaman ${h.halaman}: surah ${surah} mulai di sini tanpa baris kepala surah`);
        continue;
      }
      if (punyaBarisBasmalah(surah) && !h.baris.some((b) => b.jenis === "basmalah" && b.surah === surah)) {
        masalah.push(`halaman ${h.halaman}: surah ${surah} tanpa baris basmalah`);
      }
    }
    for (const b of h.baris) {
      if (b.jenis !== "ayat" && b.kata.length) masalah.push(`halaman ${h.halaman} baris ${b.nomor}: baris bukan ayat tetapi berisi kata`);
    }
  }
  return masalah;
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
