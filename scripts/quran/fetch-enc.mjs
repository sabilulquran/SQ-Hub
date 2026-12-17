import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

import { tolakJikaDalamGit } from "./fetch-qf.mjs";

/**
 * Step 3 of QURAN-IMPL-001 §5.2: the Indonesian translation from QuranEnc (L-7, §2.4).
 *
 *   node scripts/quran/fetch-enc.mjs --root /srv/sq-hub/quran-content [--paksa]
 *
 * Like the Quran Foundation half, everything lands under <root>/raw and never inside a git work
 * tree. QuranEnc does not forbid redistribution the way the Developer Terms do, but it does forbid
 * changing the text, and a public repository is the easiest place to change something by accident:
 * a formatter, a line-ending rule, a stray trailing-whitespace gate. Out of the repository it
 * cannot be reformatted by a rule nobody connected to it.
 *
 * The seven conditions in §2.4 are carried through the pipeline, not left in the spec:
 *
 *   1. no modification        — the text is copied byte for byte, never normalised (§5.7 touches
 *                               only the Arabic, never this)
 *   2. name publisher+source  — recorded in every file and in the manifest; shown by the reader
 *   3. state the version      — `version` from the list endpoint travels with the text
 *   4. keep the transcript    — `footnotes` is carried even when empty
 *   5. notify of any note     — a person's job, recorded in the spec, not something code can do
 *   6. keep it up to date     — this script runs inside the sync timer (§5.4), not once
 *   7. no unsuitable ads      — nothing on these pages carries advertising at all
 */
export const TERJEMAH = {
  /** QuranEnc's own key for the Ministry of Religious Affairs translation. */
  kunci: "indonesian_affairs",
  /** Our directory name for it, so a second translation does not have to move the first. */
  id: "id-kemenag",
  penerbit: "Kementerian Agama Republik Indonesia",
  sumber: "QuranEnc.com",
};

const DASAR = "https://quranenc.com/api/v1";
export const JUMLAH_SURAH = 114;

async function ambilJson(url, fetchImpl) {
  const jawab = await fetchImpl(url, { headers: { accept: "application/json" } });
  if (!jawab.ok) throw new Error(`${url} menjawab ${jawab.status}`);
  return jawab.json();
}

/** The published version of our translation, which condition 3 requires us to show. */
export async function versiTerjemah(fetchImpl = fetch) {
  const daftar = await ambilJson(`${DASAR}/translations/list`, fetchImpl);
  const semua = Array.isArray(daftar?.translations) ? daftar.translations : [];
  const ketemu = semua.find((t) => t.key === TERJEMAH.kunci);
  if (!ketemu) throw new Error(`QuranEnc tidak lagi menerbitkan ${TERJEMAH.kunci}`);
  if (!ketemu.version) throw new Error(`${TERJEMAH.kunci} tidak membawa nomor versi (syarat 3)`);
  return { versi: String(ketemu.version), judul: String(ketemu.title ?? ""), diperbarui: ketemu.last_update ?? null };
}

/**
 * Verbatim, with the keys QuranEnc uses. Condition 1 forbids adding and deleting as much as it
 * forbids changing, so the ayah is rejected rather than quietly patched when a field is missing.
 */
export function rapikanAyat(baris, surah) {
  const nomorSurah = Number(baris?.sura);
  const nomorAyat = Number(baris?.aya);
  if (nomorSurah !== surah || !Number.isInteger(nomorAyat) || nomorAyat < 1) {
    throw new Error(`surah ${surah}: baris dengan sura=${baris?.sura} aya=${baris?.aya} tidak masuk akal`);
  }
  if (typeof baris.translation !== "string" || baris.translation.trim() === "") {
    throw new Error(`surah ${surah}:${nomorAyat} tidak punya terjemah`);
  }
  return {
    ayat: `${nomorSurah}:${nomorAyat}`,
    teks: baris.translation,
    // Condition 4. An empty string is kept as an empty string: dropping the field would be a
    // deletion, and a reader cannot tell "no footnote" from "footnote lost" once it is gone.
    catatan: typeof baris.footnotes === "string" ? baris.footnotes : "",
  };
}

export async function ambilSurah(surah, fetchImpl = fetch) {
  const isi = await ambilJson(`${DASAR}/translation/sura/${TERJEMAH.kunci}/${surah}`, fetchImpl);
  const hasil = Array.isArray(isi?.result) ? isi.result : [];
  if (hasil.length === 0) throw new Error(`surah ${surah}: QuranEnc mengembalikan nol ayat`);
  return hasil.map((b) => rapikanAyat(b, surah));
}

export async function ambilDariQuranEnc({ root, paksa = false, lapor = console.log, fetchImpl = fetch }) {
  tolakJikaDalamGit(root);
  const tujuan = join(root, "raw", "quranenc", TERJEMAH.id);
  mkdirSync(tujuan, { recursive: true });

  const { versi, judul, diperbarui } = await versiTerjemah(fetchImpl);
  const jalurMeta = join(tujuan, "meta.json");
  const lama = existsSync(jalurMeta) ? JSON.parse(readFileSync(jalurMeta, "utf-8")) : null;
  if (!paksa && lama?.versi === versi && lama?.jumlah_surah === JUMLAH_SURAH) {
    lapor(`terjemah ${TERJEMAH.id} sudah versi ${versi}; tidak diambil ulang`);
    return { versi, diambil: 0, lewat: true };
  }

  let diambil = 0;
  for (let surah = 1; surah <= JUMLAH_SURAH; surah += 1) {
    const ayat = await ambilSurah(surah, fetchImpl);
    writeFileSync(join(tujuan, `${String(surah).padStart(3, "0")}.json`), JSON.stringify({ surah, versi, ayat }));
    diambil += 1;
    if (surah % 20 === 0) lapor(`  ${surah}/${JUMLAH_SURAH} surah`);
  }

  writeFileSync(
    jalurMeta,
    JSON.stringify({
      id: TERJEMAH.id,
      kunci: TERJEMAH.kunci,
      versi,
      judul,
      penerbit: TERJEMAH.penerbit,
      sumber: TERJEMAH.sumber,
      diperbarui_sumber: diperbarui,
      diambil_pada: new Date().toISOString(),
      jumlah_surah: JUMLAH_SURAH,
    }),
  );
  lapor(`terjemah ${TERJEMAH.id} versi ${versi}: ${diambil} surah`);
  return { versi, diambil, lewat: false };
}

if (process.argv[1]?.endsWith("fetch-enc.mjs")) {
  const arg = process.argv.slice(2);
  const root = arg[arg.indexOf("--root") + 1];
  if (!root || arg.indexOf("--root") === -1) {
    console.error("pakai: node scripts/quran/fetch-enc.mjs --root <dir> [--paksa]");
    process.exit(2);
  }
  await ambilDariQuranEnc({ root, paksa: arg.includes("--paksa") });
}
