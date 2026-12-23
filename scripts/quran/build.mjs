import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync, readFileSync, readdirSync, copyFileSync, existsSync, rmSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

import { salinAudio } from "./audio.mjs";
import { BENTUK_PEMBUKA, JUMLAH_HALAMAN, periksaBarisKosong, petaAyat, susunHalaman } from "./edisi.mjs";
import { tolakJikaDalamGit } from "./fetch-qf.mjs";
import { TERJEMAH } from "./fetch-enc.mjs";

/**
 * Steps 4 and 5 of QURAN-IMPL-001 §5.2: turn <root>/raw into one complete, checksummed edition
 * directory. Nothing is hand-edited here or afterwards; to change the output, change this file
 * and run it again.
 *
 *   node scripts/quran/build.mjs --root /srv/sq-hub/quran-content
 *
 * The edition is named for the print it actually is. Quran Foundation's `mushafs:1` describes
 * itself as the King Fahd Complex 1441 H print (QCF V2), not the 1421 H print this spec first
 * assumed (§5.7), and the build refuses to run if that description ever stops matching.
 */
export const EDISI = "qcf-v2-1441.v1";
const NAMA_MUSHAF = "QCF V2";
const TAHUN_CETAK = "1441";
const surahIdPath = fileURLToPath(new URL("../../content/surah-id.json", import.meta.url));

export function bangunEdisi({ root, surahId = JSON.parse(readFileSync(surahIdPath, "utf-8")), lapor = console.log, saat = new Date() }) {
  tolakJikaDalamGit(root);
  const rawQf = join(root, "raw", "qf");
  const core = JSON.parse(readFileSync(join(rawQf, "quran_core-1.json"), "utf-8"));
  const mushaf = JSON.parse(readFileSync(join(rawQf, "mushafs-1.json"), "utf-8"));

  const info = mushaf.records.find((r) => r.record_type === "mushaf");
  if (!info) throw new Error("snapshot mushafs:1 tidak memuat baris mushaf");
  if (!String(info.name).startsWith(NAMA_MUSHAF) || !String(info.description ?? "").includes(TAHUN_CETAK)) {
    throw new Error(`mushafs:1 bukan ${NAMA_MUSHAF} ${TAHUN_CETAK} H lagi: ${info.name} / ${info.description}`);
  }

  const ayatMeta = petaAyat(core.records);
  const halamanMentah = mushaf.records.filter((r) => r.record_type === "mushaf_page");
  const kata = mushaf.records.filter((r) => r.record_type === "mushaf_word");
  const halaman = susunHalaman({ halaman: halamanMentah, kata, ayatMeta });

  const { masalah, bentuk } = periksaBarisKosong(halaman, halamanMentah);
  if (masalah.length) throw new Error(`baris kepala surah/basmalah tidak cocok:\n  ${masalah.slice(0, 5).join("\n  ")}`);
  const bentukLengkap = halaman.length === JUMLAH_HALAMAN;
  if (bentukLengkap && JSON.stringify(bentuk) !== JSON.stringify(BENTUK_PEMBUKA)) {
    throw new Error(`bentuk pembuka surah berubah: ${JSON.stringify(bentuk)} vs ${JSON.stringify(BENTUK_PEMBUKA)}`);
  }

  // Built beside the edition that is being served, never on top of it.
  //
  // This used to delete the edition directory first and write into the hole. Two things follow
  // from that, and the sync timer of §5.4 turns both from unlikely into scheduled: for the minute
  // or two of a build nobody can read the mushaf, and a build that throws halfway leaves `current`
  // pointing at a half-deleted edition until a person notices. Now `current` keeps pointing at the
  // old copy until `verify.mjs --tukar` moves it, and a failed build leaves nothing but a stray
  // directory the next successful one clears away.
  const tujuan = join(root, namaBangunan(saat));
  if (existsSync(tujuan)) rmSync(tujuan, { recursive: true });
  mkdirSync(join(tujuan, "pages"), { recursive: true });
  mkdirSync(join(tujuan, "fonts", "v2"), { recursive: true });

  for (const h of halaman) {
    writeFileSync(join(tujuan, "pages", `${String(h.halaman).padStart(3, "0")}.json`), JSON.stringify(h));
  }

  // The opening page of each surah comes from this layout, not from Tanzil: the two disagree on
  // 25 page boundaries (§5.7, QURAN-A-07) and the page a reader sees is this one.
  const halamanAwalQf = new Map();
  for (const h of halaman) {
    for (const kunci of h.ayat) {
      const [s, a] = kunci.split(":").map(Number);
      if (a === 1 && !halamanAwalQf.has(s)) halamanAwalQf.set(s, h.halaman);
    }
  }
  const bedaHalamanAwal = [];
  const surahs = surahId.items.map((s) => {
    const qf = halamanAwalQf.get(s.nomor) ?? null;
    if (qf !== null && qf !== s.halaman_awal) bedaHalamanAwal.push(`${s.nomor}: tanzil ${s.halaman_awal} vs qf ${qf}`);
    return { ...s, halaman_awal: qf ?? s.halaman_awal, halaman_awal_tanzil: s.halaman_awal };
  });
  writeFileSync(join(tujuan, "surahs.json"), JSON.stringify({ edisi: EDISI, jumlah_surah: surahs.length, items: surahs }));
  if (bedaHalamanAwal.length) lapor(`halaman awal surah berbeda dari Tanzil pada ${bedaHalamanAwal.length} surah (QURAN-A-07)`);

  // The ayahs this edition actually carries, read off the built pages — the same set gate C-11
  // holds the translation to, so build and gate cannot disagree about what is missing.
  const kunciEdisi = new Set(halaman.flatMap((h) => h.ayat));
  const terjemah = salinTerjemah({ root, tujuan, kunciEdisi, lapor });

  const audio = salinAudio({ root, tujuan, jumlahAyat: surahs.map((s) => s.jumlah_ayat), lapor });

  const asalFont = join(root, "raw", "fonts", "v2");
  let font = 0;
  if (existsSync(asalFont)) {
    for (const nama of readdirSync(asalFont)) {
      if (!nama.endsWith(".woff2")) continue;
      copyFileSync(join(asalFont, nama), join(tujuan, "fonts", "v2", nama));
      font += 1;
    }
  }

  // Checksum AND size. The size is not decoration: Hub sends it as Content-Length when it streams
  // the file, and /package hands it to an offline client to show progress against. A manifest that
  // records only the checksum made Hub send `Content-Length: undefined`, which cut every response
  // short — the body arrived truncated and the reader saw a blank failure with nothing in the log
  // but "stream closed prematurely". Keep both, and keep C-7 checking both.
  const berkas = {};
  for (const rel of daftarBerkas(tujuan)) {
    const isi = readFileSync(join(tujuan, rel));
    berkas[rel] = { sha256: createHash("sha256").update(isi).digest("hex"), ukuran: isi.byteLength };
  }
  // §8.4 needs the page each juz and each hizb begins on. Those numbers are read off the pages
  // that were just built — never typed from memory — so a repagination moves them with the data
  // instead of leaving the jump menu pointing at the wrong page.
  //
  // The player also needs the first ayah of each page and each juz: to play "this page" or "this
  // juz", and to turn the page when the recitation reaches the next one.
  const navigasi = {
    juz: mulaiPenanda(halaman, "juz", 30),
    hizb: mulaiPenanda(halaman, "hizb", 60),
    ayat_halaman: halaman.map((h) => h.ayat[0]),
    ayat_juz: ayatAwalJuz(ayatMeta),
  };

  const manifest = {
    edisi: EDISI,
    navigasi,
    mushaf: { nama: info.name, keterangan: info.description, halaman: info.pages_count, baris_per_halaman: info.lines_per_page, qirat: info.qirat?.name ?? null },
    audio,
    lengkap: halaman.length === JUMLAH_HALAMAN && font === JUMLAH_HALAMAN,
    jumlah: { halaman: halaman.length, surah: surahs.length, ayat: ayatMeta.size, font },
    dibangun_pada: new Date().toISOString(),
    sumber: {
      qf_sync_pada: waktuSinkron(rawQf),
      qf_schema: mushaf.schema_version ?? null,
      // QuranEnc condition 3: the version number travels with the text, from here to the manifest
      // to `/edition` to the reader's screen. An edition built without a translation says so with
      // `null` rather than leaving the field out, so a missing translation cannot read as "not
      // recorded yet".
      quranenc: terjemah ? { [terjemah.id]: terjemah.versi } : null,
    },
    atribusi: "Layout and fonts: Quran Foundation. Verse text cross-checked against Tanzil (CC BY 3.0).",
    berkas,
  };
  writeFileSync(join(tujuan, "manifest.json"), JSON.stringify(manifest, null, 2));
  lapor(`edisi ${EDISI}: ${halaman.length} halaman, ${surahs.length} surah, ${ayatMeta.size} ayat, ${font} font`);
  return { tujuan, dir: basename(tujuan), manifest, bedaHalamanAwal, bentuk, terjemah };
}

/** A build directory: the edition name, then the moment it was built. */
export function namaBangunan(saat = new Date()) {
  return `${EDISI}.${saat.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z")}`;
}

/**
 * Every directory in `root` that holds a build of this edition, newest name last. The plain
 * edition name is included: editions built before builds were timestamped sit there, and they
 * are still perfectly good editions.
 */
export function daftarBangunan(root) {
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((e) => e.isDirectory() && (e.name === EDISI || e.name.startsWith(`${EDISI}.`)))
    .map((e) => e.name)
    .sort();
}

/** The one a gate should be run against: the newest build on disk. */
export function bangunanTerbaru(root) {
  const semua = daftarBangunan(root);
  return semua.length === 0 ? null : semua[semua.length - 1];
}

/**
 * The translation, copied into the edition one file per surah.
 *
 * Copied, not processed: QuranEnc condition 1 forbids modification, addition and deletion, so the
 * text and its footnotes go through untouched and the only thing this adds is the bookkeeping the
 * other conditions require — publisher, source and version, in every file.
 *
 * An edition can be built without it. The translation is a second source with its own release
 * cycle, and a mushaf with no translation is still a mushaf; a build that refused would mean one
 * unreachable upstream takes the Arabic down with it.
 */
function salinTerjemah({ root, tujuan, kunciEdisi, lapor }) {
  const asal = join(root, "raw", "quranenc", TERJEMAH.id);
  const jalurMeta = join(asal, "meta.json");
  if (!existsSync(jalurMeta)) {
    lapor(`terjemah ${TERJEMAH.id} belum diambil; edisi dibangun tanpa terjemah`);
    return null;
  }
  const meta = JSON.parse(readFileSync(jalurMeta, "utf-8"));
  const dir = join(tujuan, "translations", TERJEMAH.id);
  mkdirSync(dir, { recursive: true });

  let surah = 0;
  let ayat = 0;
  for (let n = 1; n <= 114; n += 1) {
    const nama = `${String(n).padStart(3, "0")}.json`;
    const berkas = join(asal, nama);
    if (!existsSync(berkas)) continue;
    const isi = JSON.parse(readFileSync(berkas, "utf-8"));
    // Only ayahs this edition actually has. A fixture edition carries four pages, and a
    // translation file for a surah that is not in it would fail C-11 for being unmatched.
    const items = (isi.ayat ?? []).filter((a) => kunciEdisi.has(a.ayat));
    if (items.length === 0) continue;
    writeFileSync(
      join(dir, nama),
      JSON.stringify({
        surah: n,
        id: meta.id,
        versi: meta.versi,
        penerbit: meta.penerbit,
        sumber: meta.sumber,
        jumlah_ayat: items.length,
        items,
      }),
    );
    surah += 1;
    ayat += items.length;
  }
  if (surah === 0) {
    lapor(`terjemah ${TERJEMAH.id} tidak memuat satu pun ayat edisi ini; edisi dibangun tanpa terjemah`);
    return null;
  }
  lapor(`terjemah ${TERJEMAH.id} versi ${meta.versi}: ${surah} surah, ${ayat} ayat`);
  return { id: meta.id, versi: meta.versi, surah, ayat };
}

/**
 * The first page carrying each marker, 1..jumlah. A complete edition must have every one of them
 * and they must only move forward; anything else means the page data changed shape, and failing
 * the build is better than a jump menu that silently points somewhere else.
 */
function mulaiPenanda(halaman, kunci, jumlah) {
  const mulai = new Array(jumlah).fill(0);
  for (const h of halaman) {
    for (const n of h[kunci] ?? []) {
      if (n >= 1 && n <= jumlah && (mulai[n - 1] === 0 || h.halaman < mulai[n - 1])) mulai[n - 1] = h.halaman;
    }
  }
  if (halaman.length !== JUMLAH_HALAMAN) return mulai;
  const hilang = mulai.findIndex((v) => v === 0);
  if (hilang !== -1) throw new Error(`${kunci} ${hilang + 1} tidak ada di halaman mana pun`);
  for (let i = 1; i < mulai.length; i += 1) {
    if (mulai[i] < mulai[i - 1]) throw new Error(`${kunci} ${i + 1} mulai sebelum ${kunci} ${i}`);
  }
  return mulai;
}

/** The ayah each juz begins with, in mushaf order. */
function ayatAwalJuz(ayatMeta) {
  const awal = [];
  for (const [, m] of [...ayatMeta].sort(([a], [b]) => a - b)) if (m.juz && !awal[m.juz - 1]) awal[m.juz - 1] = m.kunci;
  return awal;
}

function waktuSinkron(rawQf) {
  const p = join(rawQf, ".sync-token");
  return existsSync(p) ? new Date(statSync(p).mtimeMs).toISOString() : null;
}

export function daftarBerkas(dir, prefix = "") {
  const keluar = [];
  for (const entri of readdirSync(join(dir, prefix), { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entri.name}` : entri.name;
    if (entri.isDirectory()) keluar.push(...daftarBerkas(dir, rel));
    else if (rel !== "manifest.json") keluar.push(rel);
  }
  return keluar.sort();
}

if (process.argv[1]?.endsWith("build.mjs")) {
  const i = process.argv.indexOf("--root");
  const root = i === -1 ? process.env.QURAN_CONTENT_ROOT : process.argv[i + 1];
  if (!root) {
    console.error("pakai: build.mjs --root <QURAN_CONTENT_ROOT>");
    process.exit(2);
  }
  try {
    bangunEdisi({ root });
  } catch (e) {
    console.error(`gagal: ${e.message}`);
    process.exit(1);
  }
}
