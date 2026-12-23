import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, unlinkSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { QARI, periksaQari, salinAudio, susunQari, ambilAudio } from "../../../scripts/quran/audio.mjs";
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

describe("audio murattal (§2.7)", () => {
  const q = QARI[0]!;
  const baris = (surah: number, waktu: [number, number][]) => [
    { record_type: "chapter_audio_file", chapter_id: surah, audio_url: `https://download.quranicaudio.com/x/${surah}.mp3` },
    ...waktu.map(([dari, sampai], i) => ({ record_type: "audio_segment", verse_key: `${surah}:${i + 1}`, timestamp_from: dari, timestamp_to: sampai })),
  ];

  it("edisi memuat qari yang datanya ada, dan awal tiap halaman serta juz", async () => {
    tukarCurrent(root);
    const index = await new QuranContent({ root, staleHours: 336 }).muat();
    expect(index.manifest.audio).toEqual([{ id: q.id, nama: q.nama }]);
    expect(index.manifest.berkas[`audio/${q.id}.json`]?.ukuran).toBeGreaterThan(0);
    expect(index.manifest.navigasi?.ayat_halaman?.[0]).toBe("1:1");
    expect(index.manifest.navigasi?.ayat_juz).toHaveLength(30);
    expect(index.manifest.navigasi?.ayat_juz?.[1]).toBe("2:142");
  });

  it("sebuah ayat berlangsung sampai ayat berikutnya mulai", () => {
    expect(susunQari(q, baris(1, [[0, 4000], [4200, 9000]]), [2]).surah[0]!.batas).toEqual([0, 4200, 9000]);
  });

  it("membetulkan ayat berpanjang nol dan ayat yang bertumpang di sumbernya", () => {
    // 14:17 dan 60:12 pada rekaman Alafasy.
    expect(susunQari(q, baris(1, [[391122, 404942], [405131, 405262], [431215, 457249]]), [3]).surah[0]!.batas).toEqual([391122, 405131, 431215, 457249]);
    expect(susunQari(q, baris(1, [[343480, 370440], [364870, 414730], [420800, 446500]]), [3]).surah[0]!.batas).toEqual([343480, 370440, 420800, 446500]);
  });

  it("menolak qari yang berlubang atau rekamannya di luar Quran Foundation", () => {
    expect(() => susunQari(q, baris(1, [[0, 4000]]), [2])).toThrow(/1:2 tanpa waktu/);
    expect(() => susunQari(q, [], [2])).toThrow(/tanpa rekaman/);
    expect(periksaQari({ surah: [{ url: "https://contoh.test/1.mp3", batas: [0, 4000] }] }, [1])).toEqual(["surah 1: alamat rekaman tidak dikenal"]);
  });

  it("qari yang rusak atau terlalu lama tanpa sinkron ditinggalkan, mushafnya tetap jadi", () => {
    const lain = mkdtempSync(join(tmpdir(), "quran-audio-"));
    try {
      bangunFixture({ root: lain });
      const token = join(lain, "raw", "qf", ".sync-token-audio");
      const lama = new Date(Date.now() - 400 * 3_600_000);
      utimesSync(token, lama, lama);
      const { manifest } = bangunEdisi({ root: lain, lapor: () => {} });
      expect(manifest.audio).toBeNull();
      expect(verifikasi({ root: lain }).lulus).toBe(true);
      unlinkSync(token);
      expect(salinAudio({ root: lain, tujuan: lain, jumlahAyat: [7], lapor: () => {} })).toBeNull();
    } finally {
      rmSync(lain, { recursive: true, force: true });
    }
  });

  it("menyegarkan hanya qari yang berubah, dan membuang rincian per kata", async () => {
    const dir = mkdtempSync(join(tmpdir(), "quran-audio-"));
    const diminta: unknown[] = [];
    const sumber = {
      sinkron: async (sumberDaya: string[], token: string | null) => {
        diminta.push([sumberDaya, token]);
        return { mutasi: token ? [{ resource_id: 3, snapshot_url: "x" }] : [], tokenBerikut: "t1" };
      },
      snapshot: async (_grup: string, id: number) => {
        diminta.push(id);
        return { records: [{ record_type: "audio_segment", verse_key: "1:1", timestamp_from: 0, timestamp_to: 5, segments: [[1, 0, 5]] }] };
      },
    };
    try {
      await ambilAudio({ sumber, rawQf: dir, lapor: () => {} });
      await ambilAudio({ sumber, rawQf: dir, lapor: () => {} });
      expect(diminta).toEqual([[["chapter_recitations:3,6,7"], null], 7, 3, 6, [["chapter_recitations:3,6,7"], "t1"], 3]);
      expect(existsSync(join(dir, ".sync-token-audio"))).toBe(true);
      expect(readFileSync(join(dir, "chapter_recitations-7.json"), "utf-8")).not.toContain("segments");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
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
