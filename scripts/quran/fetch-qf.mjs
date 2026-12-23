import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

import { ambilAudio } from "./audio.mjs";
import { bukaSumberQf } from "./sumber/qf.mjs";

/**
 * Steps 1 and 2 of QURAN-IMPL-001 §5.2: Content Sync for `quran_core:1` and `mushafs:1`, then
 * the 604 per-page fonts.
 *
 *   node scripts/quran/fetch-qf.mjs --root /srv/sq-hub/quran-content [--lewati-font]
 *
 * Everything lands under <root>/raw, which is outside the repository (QF-3: SQ-Hub is public).
 * The script refuses to write inside a git work tree, because one wrong --root would put
 * licensed content somewhere a push would publish it.
 */
export const SUMBER_DAYA = ["quran_core:1", "mushafs:1"];

export function tolakJikaDalamGit(root) {
  let d = root;
  for (let i = 0; i < 12; i += 1) {
    if (existsSync(join(d, ".git"))) {
      throw new Error(`--root berada di dalam git (${d}); konten berlisensi tidak boleh masuk repositori (QF-3)`);
    }
    const naik = join(d, "..");
    if (naik === d) break;
    d = naik;
  }
}

export async function ambilDariQf({ root, env = process.env, lewatiFont = false, lapor = console.log }) {
  tolakJikaDalamGit(root);
  const sumber = bukaSumberQf({
    clientId: env.QURAN_QF_CLIENT_ID,
    clientSecret: env.QURAN_QF_CLIENT_SECRET,
    lingkungan: env.QURAN_QF_ENV || "production",
    scopes: env.QURAN_QF_SCOPES,
  });
  if (sumber.lingkungan !== "production") {
    lapor(`PERINGATAN: lingkungan ${sumber.lingkungan} hanya memuat surah 1 dan 2 (QURAN-A-06)`);
  }

  const rawQf = join(root, "raw", "qf");
  mkdirSync(rawQf, { recursive: true });

  const tokenPath = join(rawQf, ".sync-token");
  const tokenLama = existsSync(tokenPath) ? readFileSync(tokenPath, "utf-8").trim() || null : null;
  const { mutasi, adaLagi, tokenBerikut } = await sumber.sinkron(SUMBER_DAYA, tokenLama);
  lapor(`sinkron: ${mutasi.length} mutasi, has_more=${adaLagi}, token ${tokenLama ? "lanjutan" : "bootstrap"}`);

  // A resource whose rows changed arrives as a snapshot_url; a freshness marker carries none.
  const perluSnapshot = new Set();
  for (const m of mutasi) {
    if (m.snapshot_url) perluSnapshot.add(`${m.resource_group}:${m.resource_id}`);
  }
  if (!tokenLama) for (const s of SUMBER_DAYA) perluSnapshot.add(s);

  const terunduh = [];
  for (const kunci of perluSnapshot) {
    const [grup, id] = kunci.split(":");
    const snap = await sumber.snapshot(grup, id);
    const path = join(rawQf, `${grup}-${id}.json`);
    writeFileSync(path, JSON.stringify(snap));
    terunduh.push({ kunci, baris: snap.records?.length ?? 0 });
    lapor(`snapshot ${kunci}: ${snap.records?.length ?? 0} baris`);
  }

  if (tokenBerikut) writeFileSync(tokenPath, `${tokenBerikut}\n`);

  try {
    await ambilAudio({ sumber, rawQf, lapor });
  } catch (e) {
    // The recitations are an extra. The mushaf goes on without them, on the last copy it has.
    lapor(`PERINGATAN: audio belum bisa disinkron (${e.message})`);
  }

  let font = 0;
  if (!lewatiFont) {
    const dirFont = join(root, "raw", "fonts", "v2");
    mkdirSync(dirFont, { recursive: true });
    for (let n = 1; n <= 604; n += 1) {
      const path = join(dirFont, `p${n}.woff2`);
      if (existsSync(path)) continue;
      writeFileSync(path, await sumber.font(n));
      font += 1;
      if (font % 100 === 0) lapor(`font: ${font} diunduh`);
    }
    lapor(`font: ${font} baru diunduh`);
  }

  return { mutasi: mutasi.length, terunduh, font, tokenBerikut, waktu: new Date().toISOString() };
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("fetch-qf.mjs")) {
  const arg = (nama, bawaan) => {
    const i = process.argv.indexOf(nama);
    return i === -1 ? bawaan : process.argv[i + 1];
  };
  const root = arg("--root", process.env.QURAN_CONTENT_ROOT);
  if (!root) {
    console.error("pakai: fetch-qf.mjs --root <QURAN_CONTENT_ROOT> [--lewati-font]");
    process.exit(2);
  }
  ambilDariQf({ root, lewatiFont: process.argv.includes("--lewati-font") }).then(
    (hasil) => console.log(`selesai: ${JSON.stringify({ ...hasil, tokenBerikut: hasil.tokenBerikut ? "<tersimpan>" : null })}`),
    (e) => {
      console.error(`gagal: ${e.message}`);
      process.exit(1);
    },
  );
}
