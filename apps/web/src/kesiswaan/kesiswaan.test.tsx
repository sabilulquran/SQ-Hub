import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { KesiswaanBeranda } from "@/kesiswaan/KesiswaanBeranda";
import { isKesiswaanHost, resolveKesiswaanRoute } from "@/kesiswaan/routes";

describe("Kesiswaan SQ host routing (KSW-IMPL-001 §3, §4)", () => {
  it("claims only the kesiswaan. host", () => {
    expect(isKesiswaanHost("kesiswaan.sabilulquran.or.id")).toBe(true);
    expect(isKesiswaanHost("kesiswaan.localhost")).toBe(true);
    expect(isKesiswaanHost("hub.sabilulquran.or.id")).toBe(false);
    expect(isKesiswaanHost("keluarga.sabilulquran.or.id")).toBe(false);
    expect(isKesiswaanHost("kerja.sabilulquran.or.id")).toBe(false);
  });

  it("serves the landing page at the root and nothing else in R0", () => {
    expect(resolveKesiswaanRoute("/")).toBe("beranda");
    expect(resolveKesiswaanRoute("")).toBe("beranda");
    expect(resolveKesiswaanRoute("/murid")).toBe("not-found");
    expect(resolveKesiswaanRoute("/kehadiran")).toBe("not-found");
  });
});

describe("Kesiswaan SQ landing page (KSW-IMPL-001 §5)", () => {
  const markup = renderToStaticMarkup(<KesiswaanBeranda />);

  it("says plainly that the application is not open yet", () => {
    expect(markup).toContain("Sedang dibangun");
    expect(markup).toContain("Pengisian data belum dibuka");
  });

  it("names the four units one register covers (KSW-D-02)", () => {
    for (const unit of ["Taman Tahfizh", "SDIT Tahfizh", "SMPIT", "PKBM"]) {
      expect(markup).toContain(unit);
    }
  });

  it("sends families to Keluarga SQ, since this address is for staff (KSW-D-01, KSW-A-11)", () => {
    expect(markup).toContain("https://keluarga.sabilulquran.or.id/");
    expect(markup).toContain("bukan untuk keluarga");
  });

  it("promises no tahfizh, which the vendor application holds (KSW-D-04)", () => {
    expect(markup).not.toContain("hafalan");
    expect(markup).not.toContain("Tahfizh</h3>");
  });

  it("offers no sign-in and calls no API in R0 (§3)", () => {
    expect(markup).not.toContain("Masuk dengan Akun SQ<");
    expect(markup).not.toContain("/api/");
  });
});
