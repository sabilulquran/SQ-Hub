import { describe, expect, it } from "vitest";

import { safeLogUrl } from "../src/app.js";
import { loadQuranConfig } from "../src/modules/quran/config.js";

const base = {
  QURAN_ENABLED: "true",
  QURAN_OIDC_CLIENT_ID: "quran-sq",
  QURAN_OIDC_CLIENT_SECRET: "secret",
  QURAN_PUBLIC_ORIGIN: "https://quran.sabilulquran.or.id/",
};

describe("QURAN-IMPL-001 §14 konfigurasi", () => {
  it("mati secara bawaan: tanpa QURAN_ENABLED tidak ada modul sama sekali", () => {
    expect(loadQuranConfig({})).toBeNull();
    expect(loadQuranConfig({ ...base, QURAN_ENABLED: "false" })).toBeNull();
  });

  it("menolak hidup setengah: nyala tanpa client OIDC adalah kesalahan, bukan diam", () => {
    expect(() => loadQuranConfig({ QURAN_ENABLED: "true" })).toThrow(/QURAN_OIDC_CLIENT_ID/);
    expect(() => loadQuranConfig({ ...base, QURAN_OIDC_CLIENT_SECRET: "" })).toThrow(/QURAN_OIDC_CLIENT_SECRET/);
  });

  it("membuang garis miring di ujung publicOrigin, supaya cocok dengan header Origin", () => {
    expect(loadQuranConfig(base)?.publicOrigin).toBe("https://quran.sabilulquran.or.id");
  });
});

describe("QURAN-IMPL-001 §10 log", () => {
  it("memotong query string rute Al-Qur'an: halaman dan kunci ayat adalah catatan bacaan seseorang", () => {
    expect(safeLogUrl("/quran/v1/pages/245?terjemah=1")).toBe("/quran/v1/pages/245");
    expect(safeLogUrl("/quran/v1/scoreboards?scope=unit:biro-quran&at=2026-12-15")).toBe("/quran/v1/scoreboards");
    expect(safeLogUrl("/admin/quran/pengelola?page=2")).toBe("/admin/quran/pengelola");
  });

  it("tidak mengubah rute lain", () => {
    expect(safeLogUrl("/health")).toBe("/health");
  });
});
