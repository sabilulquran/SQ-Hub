import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { QuranBeranda } from "@/quran/QuranBeranda";
import { isQuranHost, resolveQuranRoute } from "@/quran/routes";

describe("Al-Qur'an host routing (QURAN-IMPL-001 §3, potongan Q1)", () => {
  it("claims only the quran. host", () => {
    expect(isQuranHost("quran.sabilulquran.or.id")).toBe(true);
    expect(isQuranHost("quran.localhost")).toBe(true);
    expect(isQuranHost("hub.sabilulquran.or.id")).toBe(false);
    expect(isQuranHost("kerja.sabilulquran.or.id")).toBe(false);
    expect(isQuranHost("kesiswaan.sabilulquran.or.id")).toBe(false);
  });

  it("serves the landing page at the root and nothing else in R0", () => {
    expect(resolveQuranRoute("/")).toBe("beranda");
    expect(resolveQuranRoute("")).toBe("beranda");
    expect(resolveQuranRoute("/mushaf")).toBe("not-found");
    expect(resolveQuranRoute("/papan")).toBe("not-found");
  });
});

describe("Al-Qur'an landing page (QURAN-IMPL-001 potongan Q1)", () => {
  const markup = renderToStaticMarkup(<QuranBeranda />);

  it("says plainly that the application is not open yet", () => {
    expect(markup).toContain("Sedang dibangun");
    expect(markup).toContain("Mushafnya belum terbuka");
  });

  it("names what R1 will hold (QURAN-001 §13)", () => {
    for (const heading of ["Mushaf Madinah", "Tanda terakhir baca", "Bookmark", "Papan tilawah"]) {
      expect(markup).toContain(heading);
    }
  });

  it("says why no ayah is shown yet, which is the licence gate (QURAN-IMPL-001 §2)", () => {
    expect(markup).toContain("setelah izin tiap sumber tercatat");
  });

  it("shows no Qur'an text at all, because no content is licensed and installed yet", () => {
    // Arabic letters would mean an ayah, a surah name in Arabic, or a basmalah slipped in.
    expect(markup).not.toMatch(/[؀-ۿ]/u);
  });

  it("sends families to Keluarga SQ, since this address is for staff first (QURAN-001 §10)", () => {
    expect(markup).toContain("https://keluarga.sabilulquran.or.id/");
    expect(markup).toContain("untuk pegawai lebih dulu");
  });

  it("offers no sign-in and calls no API in R0 (Q1 closes /api/* at the edge)", () => {
    expect(markup).not.toContain("Masuk dengan Akun SQ<");
    expect(markup).not.toContain("/api/");
  });
});
