import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Murattal audio (QURAN-IMPL-001 §2.7, QURAN-001 §6.4).
 *
 * What is kept here is only *where each ayah begins* in a reciter's recording, plus the address of
 * that recording. The recordings are never copied: Quran Foundation's Developer Terms let an app
 * play them from their own hosts and forbid re-hosting, so the reader's browser fetches them there.
 * The timings may be kept longer than a week only when they come through Content Sync, which is why
 * they travel the same road as the mushaf and not through a live API call.
 *
 * Three reciters, not every one there is (owner, 23 Dec 2026). The first is the default.
 */
export const QARI = [
  { id: "alafasy", qf: 7, nama: "Mishary Rashid Alafasy" },
  { id: "sudais", qf: 3, nama: "Abdurrahman As-Sudais" },
  { id: "husary", qf: 6, nama: "Mahmoud Khalil Al-Husary" },
];
export const SUMBER_DAYA_AUDIO = [`chapter_recitations:${QARI.map((q) => q.qf).sort((a, b) => a - b).join(",")}`];

/** The hosts Quran Foundation serves recitations from; an address anywhere else is not played. */
const HOST_AUDIO = new Set([
  "download.quranicaudio.com",
  "audio.qurancdn.com",
  "verses.quran.com",
  "verses.quran.foundation",
]);

/** The same outage allowance the mushaf has (QURAN_SYNC_STALE_HOURS). */
const KEDALUWARSA_JAM = 336;

/**
 * Keep the timings fresh. Its own sync token, because a token only answers for the resources it was
 * issued for, and because a reciter that cannot be fetched must never hold back the mushaf.
 */
export async function ambilAudio({ sumber, rawQf, lapor = console.log }) {
  mkdirSync(rawQf, { recursive: true });
  const tokenPath = join(rawQf, ".sync-token-audio");
  const lengkap = QARI.every((q) => existsSync(jalurMentah(rawQf, q)));
  const tokenLama = lengkap && existsSync(tokenPath) ? readFileSync(tokenPath, "utf-8").trim() || null : null;
  const { mutasi, tokenBerikut } = await sumber.sinkron(SUMBER_DAYA_AUDIO, tokenLama);
  const berubah = new Set(mutasi.filter((m) => m.snapshot_url).map((m) => Number(m.resource_id)));

  let diambil = 0;
  for (const q of QARI) {
    if (tokenLama && !berubah.has(q.qf)) continue;
    const snap = await sumber.snapshot("chapter_recitations", q.qf);
    // The word-by-word segments are nine tenths of the file and nothing here reads them.
    const records = (snap.records ?? []).map((r) =>
      r.record_type === "audio_segment"
        ? { record_type: r.record_type, verse_key: r.verse_key, timestamp_from: r.timestamp_from, timestamp_to: r.timestamp_to }
        : { record_type: r.record_type, chapter_id: r.chapter_id, audio_url: r.audio_url },
    );
    writeFileSync(jalurMentah(rawQf, q), JSON.stringify({ resource_id: q.qf, records }));
    diambil += 1;
  }
  if (tokenBerikut) writeFileSync(tokenPath, `${tokenBerikut}\n`);
  lapor(`audio: ${diambil} qari diperbarui, ${QARI.length - diambil} tetap`);
}

const jalurMentah = (rawQf, q) => join(rawQf, `chapter_recitations-${q.qf}.json`);

/**
 * One reciter as the player reads it: per surah the address, and the moments its ayahs begin, in
 * milliseconds, closed by the moment the last one ends. An ayah therefore always runs up to the
 * next one, which is how a recitation is heard and also mends the few rows where the source gives
 * an ayah a zero length or lets two overlap (14:17 and 60:12 of Alafasy).
 *
 * Throws when anything is missing: a reciter with a hole in it is left out, never played wrong.
 */
export function susunQari(q, records, jumlahAyat) {
  const alamat = new Map();
  const waktu = new Map();
  for (const r of records) {
    if (r.record_type === "chapter_audio_file") alamat.set(r.chapter_id, r.audio_url);
    else if (r.record_type === "audio_segment") waktu.set(r.verse_key, r);
  }
  const surah = jumlahAyat.map((jumlah, i) => {
    const nomor = i + 1;
    const url = alamat.get(nomor);
    if (!url) throw new Error(`surah ${nomor} tanpa rekaman`);
    const batas = [];
    let akhir = 0;
    for (let a = 1; a <= jumlah; a += 1) {
      const r = waktu.get(`${nomor}:${a}`);
      if (!r || !Number.isFinite(r.timestamp_from) || !Number.isFinite(r.timestamp_to)) throw new Error(`${nomor}:${a} tanpa waktu`);
      batas.push(Math.round(Math.max(r.timestamp_from, akhir)));
      akhir = Math.max(akhir, r.timestamp_to);
    }
    batas.push(Math.round(akhir));
    return { url, batas };
  });
  const isi = { id: q.id, nama: q.nama, surah };
  const masalah = periksaQari(isi, jumlahAyat);
  if (masalah.length) throw new Error(masalah.slice(0, 3).join("; "));
  return isi;
}

/** Shared by the build and gate C-14, so the two cannot disagree about what a good reciter is. */
export function periksaQari(isi, jumlahAyat) {
  const masalah = [];
  if (isi.surah?.length !== jumlahAyat.length) return [`${isi.surah?.length ?? 0} surah, seharusnya ${jumlahAyat.length}`];
  isi.surah.forEach((s, i) => {
    let u = null;
    try {
      u = new URL(s.url);
    } catch {
      /* reported below */
    }
    if (u?.protocol !== "https:" || !HOST_AUDIO.has(u.hostname)) masalah.push(`surah ${i + 1}: alamat rekaman tidak dikenal`);
    if (s.batas.length !== jumlahAyat[i] + 1) masalah.push(`surah ${i + 1}: ${s.batas.length - 1} ayat, seharusnya ${jumlahAyat[i]}`);
    const mundur = s.batas.findIndex((b, a) => a > 0 && !(b - s.batas[a - 1] >= 300));
    if (mundur > 0) masalah.push(`${i + 1}:${mundur} tidak punya panjang yang wajar`);
  });
  return masalah;
}

/**
 * The reciters, copied into the edition one small file each. The mushaf does not depend on them:
 * one that is missing, broken or too long without a sync is left out and said so in the log.
 */
export function salinAudio({ root, tujuan, jumlahAyat, lapor = console.log, saat = new Date() }) {
  const rawQf = join(root, "raw", "qf");
  const token = join(rawQf, ".sync-token-audio");
  if (!existsSync(token)) {
    lapor("audio belum diambil; edisi dibangun tanpa audio");
    return null;
  }
  const umurJam = (saat.getTime() - statSync(token).mtimeMs) / 3_600_000;
  if (umurJam > KEDALUWARSA_JAM) {
    lapor(`audio terakhir disinkron ${Math.round(umurJam)} jam lalu; edisi dibangun tanpa audio`);
    return null;
  }
  const dipakai = [];
  for (const q of QARI) {
    try {
      const isi = susunQari(q, JSON.parse(readFileSync(jalurMentah(rawQf, q), "utf-8")).records, jumlahAyat);
      mkdirSync(join(tujuan, "audio"), { recursive: true });
      writeFileSync(join(tujuan, "audio", `${q.id}.json`), JSON.stringify(isi));
      dipakai.push({ id: q.id, nama: q.nama });
    } catch (e) {
      lapor(`audio ${q.id} dilewati: ${e.message}`);
    }
  }
  lapor(`audio: ${dipakai.map((q) => q.id).join(", ") || "tidak ada"}`);
  return dipakai.length ? dipakai : null;
}
