import { describe, expect, it } from "vitest";

import { samarkanSurel } from "../src/modules/staff-activation/service.js";

/**
 * ACT-PAR-001 — alamat yang muncul di panel HC. Bentuknya kecil, tetapi inilah satu-satunya
 * tempat alamat surel pegawai menyeberang ke layar, jadi ia tidak boleh membuka seluruh nama dan
 * tidak boleh menyebut domain yang salah dengan yakin.
 */
describe("samarkanSurel", () => {
  it("menutup nama, menyisakan paling banyak dua huruf", () => {
    expect(samarkanSurel("pegawai@contoh.test")).toBe("pe\u2022\u2022\u2022\u2022\u2022@contoh.test");
  });

  it("tetap menutup sedikitnya satu huruf pada nama yang pendek", () => {
    // "ab@x.id" dulu menjadi "ab\u2022@x.id": seluruh nama terbaca, dan tanda samarnya mengarang
    // huruf ketiga yang tidak ada.
    expect(samarkanSurel("ab@x.id")).toBe("a\u2022@x.id");
    expect(samarkanSurel("a@x.id")).toBe("\u2022@x.id");
    expect(samarkanSurel("abc@x.id")).toBe("ab\u2022@x.id");
  });

  it("menolak alamat yang bukan satu alamat", () => {
    // "a@b@c.id" dulu menjadi "a\u2022@b" -- menyebut domain yang salah, lebih buruk daripada diam.
    expect(samarkanSurel("a@b@c.id")).toBeNull();
    expect(samarkanSurel("tanpa-at")).toBeNull();
    expect(samarkanSurel("@x.id")).toBeNull();
    expect(samarkanSurel("a@")).toBeNull();
    expect(samarkanSurel("")).toBeNull();
  });

  it("tidak pernah mengembalikan nama utuh", () => {
    for (const nama of ["a", "ab", "abc", "abcd", "pegawai.sangat.panjang"]) {
      const hasil = samarkanSurel(`${nama}@contoh.test`);
      expect(hasil).not.toBeNull();
      expect(hasil!.split("@")[0]).not.toBe(nama);
      expect(hasil).toContain("\u2022");
    }
  });
});
