import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { bangunEdisi, EDISI } from "../../../scripts/quran/build.mjs";
import { HALAMAN_FIXTURE, bangunFixture } from "../../../scripts/quran/sumber/fixture.mjs";
import { lepasBasmalah, potongAwalanBasmalah, samakan } from "../../../scripts/quran/normalisasi.mjs";
import { tolakJikaDalamGit } from "../../../scripts/quran/fetch-qf.mjs";
import { verifikasi } from "../../../scripts/quran/verify.mjs";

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
