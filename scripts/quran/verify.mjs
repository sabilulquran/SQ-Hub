import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, symlinkSync, rmSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

import { BARIS_PER_HALAMAN, BEDA_HALAMAN_TANZIL, JUMLAH_HALAMAN, petaAyat } from "./edisi.mjs";
import { bangunanTerbaru, daftarBangunan, daftarBerkas, EDISI } from "./build.mjs";
import { lepasBasmalah, samakan } from "./normalisasi.mjs";
import { periksaQari } from "./audio.mjs";
import { bacaMetadata, bacaTeksUthmani } from "./tanzil.mjs";

/**
 * Step 6 of QURAN-IMPL-001 §5.2 and the content gate of §5.6: C-1 to C-14 against a built
 * edition. Step 7 — pointing `current` at it — happens only when every check passes, so content
 * that fails verification is never served.
 *
 *   node scripts/quran/verify.mjs --root /srv/sq-hub/quran-content [--tukar]
 *
 * An edition whose manifest says `lengkap: false` is a fixture: the checks that count to 604 or
 * 114 are reported as skipped rather than failed, and every structural check still runs. That is
 * how CI proves the gate works without a licensed copy in the repository (QF-3).
 */
const TANDA_WOFF2 = Buffer.from("wOF2");

export function verifikasi({ root, edisi = bangunanTerbaru(root) ?? EDISI, teksTanzil = null }) {
  const dir = join(root, edisi);
  const hasil = [];
  const catat = (id, lulus, pesan) => hasil.push({ id, lulus, pesan });
  const lewati = (id, pesan) => hasil.push({ id, lulus: true, dilewati: true, pesan });

  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf-8"));
  const lengkap = manifest.lengkap === true;
  const surahs = JSON.parse(readFileSync(join(dir, "surahs.json"), "utf-8"));
  const namaHalaman = readdirSync(join(dir, "pages")).filter((n) => n.endsWith(".json")).sort();
  const halaman = namaHalaman.map((n) => JSON.parse(readFileSync(join(dir, "pages", n), "utf-8")));

  // C-1 / C-2 / C-3: counts and per-surah ayah counts, against the repository's Tanzil copy.
  const tanzil = teksTanzil ?? bacaTeksUthmani();
  const jumlahTanzil = new Map();
  for (const a of tanzil.ayat) jumlahTanzil.set(a.surah, (jumlahTanzil.get(a.surah) ?? 0) + 1);
  if (lengkap) catat("C-1", surahs.items.length === 114, `${surahs.items.length} surah`);
  else lewati("C-1", "fixture: jumlah surah tidak lengkap");
  if (lengkap) catat("C-2", manifest.jumlah.ayat === 6236, `${manifest.jumlah.ayat} ayat`);
  else lewati("C-2", "fixture: jumlah ayat tidak lengkap");
  const bedaJumlah = surahs.items.filter((s) => jumlahTanzil.get(s.nomor) !== s.jumlah_ayat);
  catat("C-3", bedaJumlah.length === 0, `${surahs.items.length - bedaJumlah.length}/${surahs.items.length} jumlah ayat cocok dengan Tanzil`);

  // C-4: page numbers, no gap and no duplicate.
  const nomor = halaman.map((h) => h.halaman);
  const unik = new Set(nomor);
  const berurut = nomor.every((n, i) => i === 0 || n > nomor[i - 1]);
  if (lengkap) catat("C-4", unik.size === JUMLAH_HALAMAN && berurut && nomor[0] === 1 && nomor.at(-1) === JUMLAH_HALAMAN, `${unik.size} halaman`);
  else catat("C-4", unik.size === nomor.length && berurut, `fixture: ${unik.size} halaman, berurut dan tanpa ganda`);

  // C-5: the line rule as it really is (§5.7) — the metadata says 15 and nothing exceeds it.
  const barisSalah = halaman.filter((h) => h.baris.length !== BARIS_PER_HALAMAN || h.baris.some((b) => b.nomor > BARIS_PER_HALAMAN));
  catat("C-5", barisSalah.length === 0 && manifest.mushaf.baris_per_halaman === BARIS_PER_HALAMAN,
    `baris_per_halaman=${manifest.mushaf.baris_per_halaman}, ${barisSalah.length} halaman menyimpang`);

  // C-6: page starts against Tanzil's page index. The two layouts disagree on exactly 25 pages
  // (§5.7, QURAN-A-07); the count is frozen here, so a change on either side fails the gate.
  // Only the count is pinned: a list of Quran Foundation's page starts would be their data, and
  // QF-3 keeps that out of this repository.
  const tanzilHalaman = new Map(bacaMetadata().halaman.map((h) => [h.nomor, `${h.surah}:${h.ayat}`]));
  const tanpaAyat = halaman.filter((h) => h.ayat.length === 0);
  const bedaAwal = halaman.filter((h) => tanzilHalaman.has(h.halaman) && h.ayat[0] !== tanzilHalaman.get(h.halaman));
  if (lengkap) {
    catat("C-6", tanpaAyat.length === 0 && bedaAwal.length === BEDA_HALAMAN_TANZIL,
      `${halaman.length - bedaAwal.length} awal halaman sama dengan Tanzil, ${bedaAwal.length} berbeda (dibekukan pada ${BEDA_HALAMAN_TANZIL})`);
  } else {
    catat("C-6", tanpaAyat.length === 0, `fixture: ${halaman.length} halaman punya ayat pembuka, ${bedaAwal.length} berbeda dari Tanzil`);
  }

  // C-7: every file's checksum AND recorded size match what is on disk. The size matters as much
  // as the checksum: Hub sends it as Content-Length, so a wrong or missing one truncates the
  // response instead of failing it, and the reader is left with a blank screen.
  const beda = [];
  const ukuranBeda = [];
  for (const rel of daftarBerkas(dir)) {
    const isi = readFileSync(join(dir, rel));
    const catatan = manifest.berkas[rel];
    if (catatan?.sha256 !== createHash("sha256").update(isi).digest("hex")) beda.push(rel);
    if (!Number.isInteger(catatan?.ukuran) || catatan.ukuran !== isi.byteLength) ukuranBeda.push(rel);
  }
  const hilang = Object.keys(manifest.berkas).filter((rel) => !existsSync(join(dir, rel)));
  catat(
    "C-7",
    beda.length === 0 && hilang.length === 0 && ukuranBeda.length === 0,
    `${Object.keys(manifest.berkas).length} berkas, ${beda.length} checksum berbeda, ${ukuranBeda.length} ukuran berbeda, ${hilang.length} hilang`,
  );

  // C-8: each ayah key sits in exactly one unbroken run of pages.
  const rentang = new Map();
  for (const h of halaman) {
    for (const kunci of h.ayat) {
      const r = rentang.get(kunci);
      if (!r) rentang.set(kunci, { dari: h.halaman, sampai: h.halaman });
      else if (h.halaman === r.sampai + 1) r.sampai = h.halaman;
      else r.putus = true;
    }
  }
  const putus = [...rentang.entries()].filter(([, r]) => r.putus).map(([k]) => k);
  catat("C-8", putus.length === 0, `${rentang.size} kunci ayat, ${putus.length} tersebar tidak bersambung`);

  // C-9: every page has words, and every word carries a glyph.
  const tanpaKata = halaman.filter((h) => !h.baris.some((b) => b.kata.length));
  const tanpaGlyph = halaman.filter((h) => h.baris.some((b) => b.kata.some((k) => !k.glyph)));
  catat("C-9", tanpaKata.length === 0 && tanpaGlyph.length === 0, `${tanpaKata.length} halaman tanpa kata, ${tanpaGlyph.length} halaman dengan kata tanpa glyph`);

  // C-10: the fonts, named p1.woff2 … p604.woff2 with no zero padding (§5.7).
  const dirFont = join(dir, "fonts", "v2");
  const font = existsSync(dirFont) ? readdirSync(dirFont).filter((n) => n.endsWith(".woff2")) : [];
  const namaSalah = font.filter((n) => !/^p([1-9]\d{0,2})\.woff2$/.test(n));
  const rusak = font.filter((n) => {
    const p = join(dirFont, n);
    if (statSync(p).size === 0) return true;
    const buf = Buffer.alloc(4);
    const fd = readFileSync(p);
    fd.copy(buf, 0, 0, 4);
    return !buf.equals(TANDA_WOFF2);
  });
  if (lengkap) catat("C-10", font.length === JUMLAH_HALAMAN && namaSalah.length === 0 && rusak.length === 0, `${font.length} font, ${namaSalah.length} nama salah, ${rusak.length} tidak terbaca sebagai woff2`);
  else catat("C-10", namaSalah.length === 0 && rusak.length === 0, `fixture: ${font.length} font, ${namaSalah.length} nama salah, ${rusak.length} tidak terbaca sebagai woff2`);

  // C-11: the translation. Three things are checked, and the third is the one that matters: not
  // that files exist, but that every ayah this edition carries has a translation. A file that is
  // present but short leaves a reader with blank verses and nothing in any log.
  const dirTerjemah = join(dir, "translations");
  if (!existsSync(dirTerjemah)) {
    lewati("C-11", "terjemah QuranEnc belum dipasang pada edisi ini");
  } else {
    const id = readdirSync(dirTerjemah).filter((n) => statSync(join(dirTerjemah, n)).isDirectory());
    const masalah = [];
    let diperiksa = 0;
    let versi = null;
    const adaTerjemah = new Set();
    for (const t of id) {
      for (const nama of readdirSync(join(dirTerjemah, t))) {
        const isi = JSON.parse(readFileSync(join(dirTerjemah, t, nama), "utf-8"));
        if (!isi.versi) masalah.push(`${t}/${nama}: tanpa nomor versi (syarat 3 QuranEnc)`);
        else if (versi && versi !== isi.versi) masalah.push(`${t}/${nama}: versi ${isi.versi} berbeda dari ${versi}`);
        else versi = isi.versi;
        if (!isi.penerbit || !isi.sumber) masalah.push(`${t}/${nama}: tanpa penerbit atau sumber (syarat 2)`);
        for (const a of isi.items ?? []) {
          diperiksa += 1;
          adaTerjemah.add(a.ayat);
          if (typeof a.teks !== "string" || a.teks.trim() === "") masalah.push(`${t}/${nama}: ${a.ayat} kosong`);
          if (typeof a.catatan !== "string") masalah.push(`${t}/${nama}: ${a.ayat} tanpa catatan (syarat 4)`);
        }
      }
    }
    const tanpaTerjemah = [...rentang.keys()].filter((k) => !adaTerjemah.has(k));
    const jumlahSurahOk = !lengkap || id.every((t) => readdirSync(join(dirTerjemah, t)).length === 114);
    catat(
      "C-11",
      masalah.length === 0 && tanpaTerjemah.length === 0 && jumlahSurahOk && diperiksa > 0,
      `${id.join(", ") || "tidak ada"} versi ${versi ?? "?"}: ${diperiksa} ayat, ${tanpaTerjemah.length} ayat tanpa terjemah, ${masalah.length} masalah${masalah.length ? ` (${masalah.slice(0, 3).join("; ")})` : ""}`,
    );
  }

  // C-12: the Arabic text, against Tanzil, after the four normalisations of §5.7. The text is
  // read from the raw snapshot, which stays outside git with the rest of the licensed copy.
  const corePath = join(root, "raw", "qf", "quran_core-1.json");
  if (!existsSync(corePath)) {
    lewati("C-12", "raw/qf/quran_core-1.json tidak ada, teks tidak bisa dibandingkan");
  } else {
    const core = petaAyat(JSON.parse(readFileSync(corePath, "utf-8")).records);
    const teksQf = new Map();
    for (const m of core.values()) if (m.teks) teksQf.set(m.kunci, m.teks);
    const bedaTeks = [];
    for (const a of tanzil.ayat) {
      const q = teksQf.get(`${a.surah}:${a.ayat}`);
      if (q === undefined) continue;
      if (samakan(q) !== lepasBasmalah(a.teks, a.surah, a.ayat)) bedaTeks.push(`${a.surah}:${a.ayat}`);
    }
    catat("C-12", bedaTeks.length === 0 && teksQf.size > 0,
      `${teksQf.size} ayat dibandingkan, ${bedaTeks.length} berbeda${bedaTeks.length ? `: ${bedaTeks.slice(0, 5).join(", ")}` : ""}`);
  }

  // C-13: the derived surah-header and basmalah lines (§5.7), re-checked on the built pages.
  const barisSalahJenis = halaman.filter((h) => h.baris.some((b) => b.jenis !== "ayat" && b.kata.length));
  catat("C-13", barisSalahJenis.length === 0, `${barisSalahJenis.length} halaman punya baris bukan-ayat yang berisi kata`);

  // C-14: every reciter the manifest offers has a recording and a moment for each of the 6,236
  // ayahs, counted against Tanzil. A gap here would highlight one ayah while another is recited.
  if (!manifest.audio) {
    lewati("C-14", "audio belum dipasang pada edisi ini");
  } else {
    const perSurah = [...jumlahTanzil.entries()].sort(([a], [b]) => a - b).map(([, n]) => n);
    const masalah = manifest.audio.flatMap((q) =>
      periksaQari(JSON.parse(readFileSync(join(dir, "audio", `${q.id}.json`), "utf-8")), perSurah).map((m) => `${q.id} ${m}`),
    );
    catat("C-14", masalah.length === 0, `${manifest.audio.map((q) => q.id).join(", ")}: ${masalah.length} masalah${masalah.length ? ` (${masalah.slice(0, 3).join("; ")})` : ""}`);
  }

  return { lulus: hasil.every((h) => h.lulus), hasil, lengkap, edisi };
}

export function tukarCurrent(root, edisi = bangunanTerbaru(root) ?? EDISI) {
  const tautan = join(root, "current");
  if (existsSync(tautan)) rmSync(tautan, { recursive: true, force: true });
  // A relative "dir" symlink is what Mi8 gets, so `current/` resolves without the edition name
  // being written anywhere. Windows refuses that without elevation, and falls back to a junction,
  // which needs an absolute target — the pipeline runs on Mi8, but the tests run on both.
  if (process.platform === "win32") symlinkSync(resolve(root, edisi), tautan, "junction");
  else symlinkSync(edisi, tautan, "dir");
  return tautan;
}

/**
 * The older builds, removed only after `current` already points at the new one.
 *
 * Order matters more than tidiness here: a reader whose request landed on the old directory keeps
 * reading from an open file handle, while every request after the swap goes to the new one. Doing
 * this before the swap would be the old behaviour under another name.
 */
export function bersihkanBangunanLama(root, edisiAktif) {
  const dibuang = [];
  for (const nama of daftarBangunan(root)) {
    if (nama === edisiAktif) continue;
    rmSync(join(root, nama), { recursive: true, force: true });
    dibuang.push(nama);
  }
  return dibuang;
}

if (process.argv[1]?.endsWith("verify.mjs")) {
  const arg = (nama, bawaan) => {
    const i = process.argv.indexOf(nama);
    return i === -1 ? bawaan : process.argv[i + 1];
  };
  const root = arg("--root", process.env.QURAN_CONTENT_ROOT);
  if (!root) {
    console.error("pakai: verify.mjs --root <QURAN_CONTENT_ROOT> [--edisi <nama>] [--tukar]");
    process.exit(2);
  }
  try {
    const { lulus, hasil, lengkap, edisi } = verifikasi({ root, edisi: arg("--edisi", bangunanTerbaru(root) ?? EDISI) });
    for (const h of hasil) console.log(`${h.lulus ? (h.dilewati ? "LEWAT" : "LULUS") : "GAGAL"}  ${h.id}  ${h.pesan}`);
    console.log(`\nedisi ${edisi}, ${lengkap ? "lengkap" : "fixture"}: ${lulus ? "gate lolos" : "GATE GAGAL"}`);
    if (!lulus) process.exit(1);
    if (process.argv.includes("--tukar")) {
      console.log(`current -> ${tukarCurrent(root, edisi)} (${edisi})`);
      const dibuang = bersihkanBangunanLama(root, edisi);
      if (dibuang.length) console.log(`bangunan lama dibuang: ${dibuang.join(", ")}`);
    }
  } catch (e) {
    console.error(`gagal: ${e.message}`);
    process.exit(1);
  }
}
