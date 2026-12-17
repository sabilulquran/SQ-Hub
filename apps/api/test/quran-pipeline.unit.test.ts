import { mkdtempSync, readdirSync, rmSync, statSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { bangunEdisi, bangunanTerbaru, daftarBangunan, EDISI } from "../../../scripts/quran/build.mjs";
import { HALAMAN_FIXTURE, bangunFixture } from "../../../scripts/quran/sumber/fixture.mjs";
import { lepasBasmalah, potongAwalanBasmalah, samakan } from "../../../scripts/quran/normalisasi.mjs";
import { tolakJikaDalamGit } from "../../../scripts/quran/fetch-qf.mjs";
import { bersihkanBangunanLama, tukarCurrent, verifikasi } from "../../../scripts/quran/verify.mjs";
import { rapikanAyat } from "../../../scripts/quran/fetch-enc.mjs";
import { QuranContent } from "../src/modules/quran/content.js";

/**
 * QURAN-IMPL-001 §5.6: the content gate, run end to end against the `fixture` source.
 *
 * No licensed copy may live in this repository (QF-3), so CI cannot run the gate against the
 * real mushaf. What it can do — and what this file does — is run the same pipeline and the same
 * thirteen checks over a mushaf built from the Tanzil copy that is in the repository, and prove
 * that the checks themselves work. The full run happens on Mi8 and its report is kept in
 * `sq-core-ops`.
 */
const root = mkdtempSync(join(tmpdir(), "quran-fixture-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("pipeline konten dengan sumber fixture", () => {
  const fixture = bangunFixture({ root });
  const { manifest } = bangunEdisi({ root, lapor: () => {} });
  const gate = verifikasi({ root });

  it("membangun satu edisi dari sumber fixture", () => {
    expect(fixture.halaman).toEqual(HALAMAN_FIXTURE);
    expect(manifest.edisi).toBe(EDISI);
    expect(manifest.jumlah.halaman).toBe(HALAMAN_FIXTURE.length);
  });

  it("menandai edisi fixture sebagai tidak lengkap, supaya C-1/C-2 tidak lulus palsu", () => {
    expect(manifest.lengkap).toBe(false);
    const dilewati = gate.hasil.filter((h) => h.dilewati).map((h) => h.id);
    expect(dilewati).toContain("C-1");
    expect(dilewati).toContain("C-2");
  });

  it("seluruh gate konten lolos", () => {
    const gagal = gate.hasil.filter((h) => !h.lulus);
    expect(gagal.map((h) => `${h.id}: ${h.pesan}`)).toEqual([]);
    expect(gate.lulus).toBe(true);
  });

  it("C-12 benar-benar membandingkan dua ejaan, bukan teks dengan dirinya sendiri", () => {
    const c12 = gate.hasil.find((h) => h.id === "C-12");
    expect(c12?.dilewati).toBeFalsy();
    expect(c12?.pesan).toMatch(/6236 ayat dibandingkan/);
  });

  it("menolak membangun di dalam git, supaya konten berlisensi tidak pernah masuk repositori", () => {
    expect(() => tolakJikaDalamGit(join(root, "..", "..", "..", "hub"))).not.toThrow();
    expect(() => tolakJikaDalamGit(process.cwd())).toThrow(/QF-3/);
  });
});

describe("normalisasi N-1 sampai N-4 (§5.7)", () => {
  it("menyamakan alif khanjariyah dengan dan tanpa tatwil (N-1)", () => {
    expect(samakan("الرَّحْمَـٰن")).toBe(
      samakan("الرَّحْمَٰن"),
    );
  });

  it("membuang tanda waqaf yang hanya ada di satu penerbit (N-2)", () => {
    expect(samakan("رَيْبَ ۛ فِيه")).toBe(samakan("رَيْبَ فِيه"));
  });

  it("melepas basmalah tempelan pada ayat 1, kecuali surah 1 dan 9 (N-3)", () => {
    const teks = "بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ الٓمٓ";
    expect(lepasBasmalah(teks, 2, 1)).toBe(samakan("الٓمٓ"));
    expect(lepasBasmalah(teks, 1, 1)).toBe(samakan(teks));
    expect(lepasBasmalah(teks, 9, 1)).toBe(samakan(teks));
  });

  it("mengenali basmalah bertasydid pada surah 95 dan 97, yang pernah menyesatkan", () => {
    const bertasydid = "بِّسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ وَٱلتِّينِ";
    expect(potongAwalanBasmalah(bertasydid, 95, 1)).toBe("وَٱلتِّينِ");
    expect(lepasBasmalah(bertasydid, 95, 1)).toBe(samakan("وَٱلتِّينِ"));
  });
});

/**
 * The seam the pipeline and the server meet at. Both sides used to be tested on their own, each
 * against a manifest it wrote itself — and they disagreed about what a manifest entry is.
 * `build.mjs` wrote a bare checksum string; the server read `.ukuran` off it, got `undefined`,
 * and sent `Content-Length: undefined`. Every response was cut short. Nothing failed loudly:
 * the log said "stream closed prematurely" and the reader got a blank screen.
 *
 * So this crosses the seam on purpose: a manifest built by the real pipeline, read by the real
 * server class, checked against the real files on disk.
 */
describe("manifest yang dibangun pipeline bisa dipakai penyaji konten", () => {
  // Langkah terakhir pipeline: `current` menunjuk edisi yang gate-nya lolos. Penyaji membaca
  // lewat tautan itu, bukan lewat nama direktorinya, persis seperti di server.
  tukarCurrent(root);
  const content = new QuranContent({ root, staleHours: 336 });

  it("tiap catatan berkas memuat checksum dan ukuran yang benar", async () => {
    const index = await content.muat();
    const nama = Object.keys(index.manifest.berkas);
    expect(nama.length).toBeGreaterThan(0);

    for (const rel of nama) {
      const berkas = content.berkas(index, rel);
      expect(berkas.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(berkas.ukuran).toBe(statSync(berkas.jalur).size);
    }
  });

  it("menolak edisi yang catatannya tidak memuat ukuran, alih-alih memotong jawaban", async () => {
    const index = await content.muat();
    const rusak = {
      ...index,
      manifest: { ...index.manifest, berkas: { "surahs.json": { sha256: "a".repeat(64) } as never } },
    };
    expect(() => content.berkas(rusak, "surahs.json")).toThrow(/edisi_rusak|tidak lengkap/i);
  });
});

describe("terjemah QuranEnc (L-7, tujuh syarat di §2.4)", () => {
  const baris = { id: "1", sura: "1", aya: "2", arabic_text: "…", translation: "Segala puji bagi Allah", footnotes: "" };

  it("menyalin teks dan catatan apa adanya", () => {
    // Syarat 1 melarang mengubah, menambah, dan menghapus. Jadi yang diuji di sini bukan rapi
    // atau tidaknya, melainkan bahwa tidak ada yang disentuh — termasuk spasi di ujung.
    const tegang = { ...baris, translation: "  Segala puji  bagi Allah  ", footnotes: "Lihat QS 2:1." };
    expect(rapikanAyat(tegang, 1)).toEqual({
      ayat: "1:2",
      teks: "  Segala puji  bagi Allah  ",
      catatan: "Lihat QS 2:1.",
    });
  });

  it("menyimpan catatan kosong sebagai string kosong, bukan membuangnya", () => {
    // Syarat 4. Kalau fieldnya hilang, pembaca tidak bisa membedakan "tidak ada catatan" dari
    // "catatannya hilang di jalan".
    expect(rapikanAyat(baris, 1).catatan).toBe("");
  });

  it("menolak ayat tanpa terjemah daripada mengisinya sendiri", () => {
    expect(() => rapikanAyat({ ...baris, translation: "" }, 1)).toThrow(/tidak punya terjemah/);
    expect(() => rapikanAyat({ ...baris, translation: "   " }, 1)).toThrow(/tidak punya terjemah/);
  });

  it("menolak baris yang bukan milik surah yang diminta", () => {
    expect(() => rapikanAyat(baris, 2)).toThrow(/tidak masuk akal/);
    expect(() => rapikanAyat({ ...baris, aya: "0" }, 1)).toThrow(/tidak masuk akal/);
  });
});

describe("C-11 benar-benar menolak terjemah yang bolong", () => {
  it("gagal ketika satu surah kehilangan terjemahnya", () => {
    const sendiri = mkdtempSync(join(tmpdir(), "quran-c11-"));
    try {
      bangunFixture({ root: sendiri });
      bangunEdisi({ root: sendiri, lapor: () => {} });
      const dir = join(sendiri, bangunanTerbaru(sendiri)!, "translations", "id-kemenag");
      const satu = readdirSync(dir)[0];
      expect(satu).toBeDefined();
      unlinkSync(join(dir, satu));

      const gate = verifikasi({ root: sendiri, lapor: () => {} });
      const c11 = gate.hasil.find((h) => h.id === "C-11");
      expect(c11?.lulus).toBe(false);
      expect(c11?.pesan).toMatch(/ayat tanpa terjemah/);
      expect(gate.lulus).toBe(false);
    } finally {
      rmSync(sendiri, { recursive: true, force: true });
    }
  });
});

describe("satu bangunan tidak pernah menimpa yang sedang dilayani", () => {
  it("membangun di sebelahnya, lalu menukar current, lalu membuang yang lama", () => {
    const sendiri = mkdtempSync(join(tmpdir(), "quran-atomik-"));
    try {
      bangunFixture({ root: sendiri });
      const pertama = bangunEdisi({ root: sendiri, lapor: () => {} });
      tukarCurrent(sendiri, pertama.dir);
      expect(readdirSync(sendiri)).toContain(pertama.dir);

      // Bangunan kedua: yang pertama HARUS masih utuh selama ini, karena itulah yang sedang
      // dibaca orang. Dulu direktorinya dihapus lebih dulu, jadi mushafnya hilang selama build.
      const kedua = bangunEdisi({ root: sendiri, lapor: () => {}, saat: new Date(Date.now() + 60_000) });
      expect(kedua.dir).not.toBe(pertama.dir);
      expect(readdirSync(sendiri)).toContain(pertama.dir);
      expect(verifikasi({ root: sendiri, lapor: () => {} }).edisi).toBe(kedua.dir);

      tukarCurrent(sendiri, kedua.dir);
      const dibuang = bersihkanBangunanLama(sendiri, kedua.dir);
      expect(dibuang).toContain(pertama.dir);
      expect(daftarBangunan(sendiri)).toEqual([kedua.dir]);
    } finally {
      rmSync(sendiri, { recursive: true, force: true });
    }
  });
});
