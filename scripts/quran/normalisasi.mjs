/**
 * The four presentational differences between Quran Foundation's `text_uthmani` and the Tanzil
 * Uthmani edition in `content/tanzil/` (QURAN-IMPL-001 §5.7, N-1…N-4). None of them changes a
 * letter; with all four applied the two agree on 6.236 of 6.236 ayahs, which is what gate C-12
 * asserts.
 *
 * Nothing here is applied to content that is served. It exists only so two publishers' spellings
 * can be compared. The Tanzil terms forbid changing their text, so the comparison normalises a
 * copy in memory and never writes one back.
 */

/** N-1: Quran Foundation carries the dagger alif on a tatweel; Tanzil writes it bare. */
const TATWEEL = /ـ/g;
/** N-2: Quranic annotation signs (waqf marks). The plain Tanzil Uthmani edition omits them. */
const TANDA_WAQAF = /[ۖ-ۭ]/g;
/** N-4: marks of the same canonical combining class, which NFC leaves in their written order. */
const HARAKAT = /[ً-ٰٟ۟-۪ۨ-ۭ]/;

/** N-3: Tanzil's txt-2 export prefixes the basmalah onto ayah 1 of every surah but 1 and 9. */
export const BASMALAH = "بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ";

function buang(teks) {
  return teks.normalize("NFC").replace(TATWEEL, "").replace(TANDA_WAQAF, "").replace(/\s+/g, " ").trim();
}

function urutkanHarakat(teks) {
  const keluar = [];
  let rentetan = [];
  for (const ch of teks) {
    if (HARAKAT.test(ch)) {
      rentetan.push(ch);
      continue;
    }
    if (rentetan.length) {
      keluar.push(...rentetan.sort());
      rentetan = [];
    }
    keluar.push(ch);
  }
  if (rentetan.length) keluar.push(...rentetan.sort());
  return keluar.join("");
}

/** The comparable form of one ayah's text, whichever publisher it came from. */
export function samakan(teks) {
  return urutkanHarakat(buang(teks));
}

/**
 * Tanzil's ayah 1 with its basmalah prefix removed, for every surah that carries one.
 * Surahs 95 and 97 write that prefix with a shadda on the ba', so the prefix is matched after
 * normalisation rather than by its literal spelling — without that, those two ayahs read as
 * different when they are not (QURAN-IMPL-001 §5.7).
 */
export function lepasBasmalah(teksTanzil, surah, ayat) {
  const t = samakan(teksTanzil);
  if (!punyaAwalanBasmalah(surah, ayat)) return t;
  for (const ejaan of EJAAN_BASMALAH) {
    const b = samakan(ejaan);
    if (t.startsWith(b)) return t.slice(b.length).trim();
  }
  return t;
}

/** Surahs whose ayah 1 carries the prefix in Tanzil's export: all but al-Fatihah and at-Tawbah. */
export function punyaAwalanBasmalah(surah, ayat) {
  return ayat === 1 && surah !== 1 && surah !== 9;
}

/** Both spellings Tanzil uses: the plain one, and surah 95 and 97's shadda on the ba'. */
export const EJAAN_BASMALAH = [BASMALAH, "\u0628\u0651" + BASMALAH.slice(1)];

/**
 * The same prefix removed from text that stays verbatim, rather than from a normalised copy.
 * The fixture uses this so that it omits the basmalah exactly where Quran Foundation does, which
 * keeps gate C-12 comparing two spellings instead of comparing a text with itself.
 */
export function potongAwalanBasmalah(teks, surah, ayat) {
  if (!punyaAwalanBasmalah(surah, ayat)) return teks;
  const kata = teks.split(" ");
  const empat = samakan(kata.slice(0, 4).join(" "));
  return EJAAN_BASMALAH.some((ejaan) => samakan(ejaan) === empat) ? kata.slice(4).join(" ") : teks;
}
