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
    // Q1 wrote this expecting "/quran/v1/pages/245" — dropping the query but keeping the page
    // number, which is itself the reading record §10 is about. Q3 made that number a real path
    // segment, so the path is cut back to the route too.
    expect(safeLogUrl("/quran/v1/pages/245?terjemah=1")).toBe("/quran/v1/pages");
    expect(safeLogUrl("/quran/v1/surahs/18/translation")).toBe("/quran/v1/surahs");
    expect(safeLogUrl("/quran/v1/audio/alafasy")).toBe("/quran/v1/audio");
    expect(safeLogUrl("/quran/v1/content/qcf-v2-1441.v1/fonts/v2/p245.woff2")).toBe("/quran/v1/content");
    expect(safeLogUrl("/quran/v1/scoreboards?scope=unit:biro-quran&at=2026-12-15")).toBe("/quran/v1/scoreboards");
    expect(safeLogUrl("/admin/quran/pengelola?page=2")).toBe("/admin/quran/pengelola");
  });

  it("tidak mengubah rute lain", () => {
    expect(safeLogUrl("/health")).toBe("/health");
  });
});
