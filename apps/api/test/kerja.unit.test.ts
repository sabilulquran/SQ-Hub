import { describe, expect, it } from "vitest";

import { addDays, diffDays, duePeriod, maxLahirHMinus, periodAfter, periodOnOrBefore, upcomingPeriod } from "../src/modules/kerja/cetakan.js";
import { loadKerjaConfig } from "../src/modules/kerja/config.js";
import { sanitizeHtml, safeHref } from "../src/modules/kerja/html.js";
import { detectKind, safeFilename } from "../src/modules/kerja/lampiran.js";
import { jakartaDate, jakartaHour } from "../src/modules/kerja/ruang.js";

const PERSON = "hcis:employee:00000000-0000-4000-8000-000000000001";

describe("KERJA-IMPL-001 §10 nomor 2: pasted HTML is cleaned", () => {
  it("drops script and style with their content", () => {
    const result = sanitizeHtml("<p>Halo<script>alert(1)</script><style>p{}</style></p>");
    expect(result.html).toBe("<p>Halo</p>");
    expect(result.text).toBe("Halo");
  });

  it("drops on* attributes, style and class", () => {
    expect(sanitizeHtml(`<p onclick="x()" style="color:red" class="a">a</p><img src=x onerror=alert(1)>`).html).toBe("<p>a</p>");
  });

  it("keeps only http(s) and mailto links", () => {
    expect(sanitizeHtml(`<a href="javascript:alert(1)">x</a>`).html).toBe("x");
    // PostgreSQL refuses NUL in text: it is dropped before anything else, also inside a tag name.
    expect(sanitizeHtml("<p>a\u0000b</p><scr\u0000ipt>alert(1)</script>")).toMatchObject({ html: "<p>ab</p>", text: "ab" });
    expect(sanitizeHtml(`<a href="java&#x09;script:alert(1)">x</a>`).html).toBe("x");
    expect(sanitizeHtml(`<a href=" JaVaScRiPt:alert(1)">x</a>`).html).toBe("x");
    expect(sanitizeHtml(`<a href="data:text/html,hi">x</a>`).html).toBe("x");
    expect(sanitizeHtml(`<a href="https://sabilulquran.or.id/?a=1&amp;b=2">x</a>`).html)
      .toBe(`<a href="https://sabilulquran.or.id/?a=1&amp;b=2" rel="noopener noreferrer nofollow" target="_blank">x</a>`);
    expect(safeHref("mailto:hcm@sabilulquran.or.id")).toBe("mailto:hcm@sabilulquran.or.id");
  });

  it("cleans HTML pasted from Word", () => {
    const word = `<!--[if gte mso 9]><xml><w:WordDocument></w:WordDocument></xml><![endif]-->
      <p class=MsoNormal style='mso-line-height-alt:12pt'><b>Rapat</b> <span style='font-family:Calibri'>kerja</span><o:p></o:p></p>`;
    const result = sanitizeHtml(word);
    expect(result.html).toBe("\n      <p><strong>Rapat</strong> kerja</p>");
    expect(result.text).toBe("Rapat kerja");
  });

  it("escapes stray brackets and decoded entities instead of opening tags", () => {
    expect(sanitizeHtml("a < b &lt;script&gt;").html).toBe("a &lt; b &lt;script&gt;");
    expect(sanitizeHtml("<p>x").html).toBe("<p>x</p>");
    expect(sanitizeHtml("</p></ul>x<li>").html).toBe("x<li></li>");
    expect(sanitizeHtml("<scr<script>ipt>alert(1)</script>").html).not.toContain("<script");
  });

  it("stays fast on hostile input (no rescan per unclosed bracket)", () => {
    for (const payload of ["<a ".repeat(13333), "<a \"".repeat(10000), "<!x".repeat(13000), "<?x".repeat(13000), "<script ".repeat(5000), "<a href='".repeat(8000)]) {
      const started = performance.now();
      const result = sanitizeHtml(payload);
      expect(performance.now() - started).toBeLessThan(150);
      expect(result.html).not.toMatch(/<(?!\/?(p|br|strong|em|u|s|ul|ol|li|blockquote|code|pre|a|span)\b)/);
    }
  });

  it("keeps mentions only for people the room allows", () => {
    const html = `<span data-sebut="${PERSON}">@Fulan</span> <span data-sebut="hcis:employee:00000000-0000-4000-8000-000000000009">@Lain</span>`;
    const result = sanitizeHtml(html, (id) => id === PERSON);
    expect(result.html).toBe(`<span data-sebut="${PERSON}">@Fulan</span> @Lain`);
    expect(result.mentions).toEqual([PERSON]);
  });
});

describe("KERJA-IMPL-001 §9: attachment kinds from the first bytes", () => {
  it("recognises allowed kinds and rejects disguised executables", () => {
    expect(detectKind(Buffer.from("%PDF-1.7\n"), "a.pdf")).toBe("application/pdf");
    expect(detectKind(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), "a.png")).toBe("image/png");
    expect(detectKind(Buffer.from([0x50, 0x4b, 0x03, 0x04]), "laporan.docx")).toMatch(/wordprocessingml/);
    expect(detectKind(Buffer.from("nama,nilai\nA,1\n"), "data.csv")).toBe("text/csv");
    expect(detectKind(Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03]), "surat.pdf")).toBeNull();
    expect(detectKind(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), "macro.exe")).toBeNull();
  });

  it("never lets a file name become a path", () => {
    expect(safeFilename("../../etc/passwd")).toBe("passwd");
    expect(safeFilename("C:\\Users\\x\\Laporan Mei.pdf")).toBe("Laporan Mei.pdf");
    expect(safeFilename("\u0000")).toBe("berkas");
  });
});

describe("KERJA-IMPL-001 §11 configuration", () => {
  it("is off by default and needs the OIDC client and media root when on", () => {
    expect(loadKerjaConfig({})).toBeNull();
    expect(() => loadKerjaConfig({ KERJA_ENABLED: "true" })).toThrow(/required/);
    const config = loadKerjaConfig({
      KERJA_ENABLED: "true", KERJA_OIDC_CLIENT_ID: "kerja-sq", KERJA_OIDC_CLIENT_SECRET: "test-secret",
      KERJA_PUBLIC_ORIGIN: "https://kerja.sabilulquran.or.id/", KERJA_MEDIA_ROOT: "/srv/sq-hub/kerja-media",
    })!;
    expect(config.publicOrigin).toBe("https://kerja.sabilulquran.or.id");
    expect(config.maxUploadBytes).toBe(25 * 1024 * 1024);
    // D-6: 1 GB per room by default.
    expect(config.roomQuotaBytes).toBe(1024 * 1024 * 1024);
    expect(config.minFreeDiskBytes).toBe(10 * 1024 * 1024 * 1024);
    // KERJA-IMPL-002 §11: D-15 and D-14.
    expect(config.massalMaxKartu).toBe(100);
    expect(config.cetakanMaxKartu).toBe(20);
  });
});

describe("Asia/Jakarta dates", () => {
  it("rolls over at midnight WIB, not UTC", () => {
    expect(jakartaDate(new Date("2026-11-10T16:59:00Z"))).toBe("2026-11-10");
    expect(jakartaDate(new Date("2026-11-10T17:00:00Z"))).toBe("2026-11-11");
    expect(jakartaHour(new Date("2026-11-10T22:00:00Z"))).toBe(5);
  });
});

describe("KERJA-IMPL-002 §6.3: cetakan periods", () => {
  it("finds the latest period on or before a date, and the next one after it", () => {
    expect(periodOnOrBefore({ jenis: "harian" }, "2026-11-10")).toBe("2026-11-10");
    expect(periodAfter({ jenis: "harian" }, "2026-12-31")).toBe("2027-01-01");
    // 10 Nov 2026 is a Tuesday (hari 2).
    expect(periodOnOrBefore({ jenis: "mingguan", hari: 2 }, "2026-11-10")).toBe("2026-11-10");
    expect(periodOnOrBefore({ jenis: "mingguan", hari: 5 }, "2026-11-10")).toBe("2026-11-06");
    expect(periodOnOrBefore({ jenis: "mingguan", hari: 7 }, "2026-11-10")).toBe("2026-11-08");
    expect(periodAfter({ jenis: "mingguan", hari: 2 }, "2026-11-10")).toBe("2026-11-17");
    expect(periodAfter({ jenis: "mingguan", hari: 1 }, "2026-11-10")).toBe("2026-11-16");
    expect(periodOnOrBefore({ jenis: "bulanan", tanggal: 15 }, "2027-01-10")).toBe("2026-12-15");
    expect(periodAfter({ jenis: "bulanan", tanggal: 5 }, "2026-12-05")).toBe("2027-01-05");
    expect(periodOnOrBefore({ jenis: "tahunan", tanggal: 17, bulan: 8 }, "2027-08-16")).toBe("2026-08-17");
    expect(periodAfter({ jenis: "tahunan", tanggal: 17, bulan: 8 }, "2026-08-17")).toBe("2027-08-17");
  });

  it("puts the 29th to 31st of a shorter month on that month's last day, never in the next month", () => {
    expect(periodOnOrBefore({ jenis: "bulanan", tanggal: 31 }, "2027-02-28")).toBe("2027-02-28");
    expect(periodOnOrBefore({ jenis: "bulanan", tanggal: 31 }, "2027-02-27")).toBe("2027-01-31");
    expect(periodOnOrBefore({ jenis: "bulanan", tanggal: 30 }, "2028-02-29")).toBe("2028-02-29");
    expect(periodOnOrBefore({ jenis: "bulanan", tanggal: 31 }, "2027-03-01")).toBe("2027-02-28");
    expect(periodAfter({ jenis: "bulanan", tanggal: 30 }, "2027-01-30")).toBe("2027-02-28");
    expect(periodAfter({ jenis: "bulanan", tanggal: 31 }, "2027-02-28")).toBe("2027-03-31");
    expect(periodOnOrBefore({ jenis: "tahunan", tanggal: 29, bulan: 2 }, "2027-03-01")).toBe("2027-02-28");
    expect(periodAfter({ jenis: "tahunan", tanggal: 29, bulan: 2 }, "2027-02-28")).toBe("2028-02-29");
  });

  it("bears a period H-n ahead, and never one dated before `sejak`", () => {
    const jadwal = { jenis: "bulanan", tanggal: 25, sejak: "2026-11-20" } as const;
    expect(duePeriod(jadwal, 7, "2026-11-17")).toBeNull();
    expect(duePeriod(jadwal, 7, "2026-11-18")).toBe("2026-11-25");
    expect(duePeriod(jadwal, 0, "2026-11-24")).toBeNull();
    expect(duePeriod(jadwal, 0, "2026-12-03")).toBe("2026-11-25");
    // Saved on the 26th: this month's 25th has passed and is not born late.
    expect(duePeriod({ ...jadwal, sejak: "2026-11-26" }, 7, "2026-11-26")).toBeNull();
    expect(upcomingPeriod(jadwal, 7, "2026-11-20", null)).toEqual({ periode: "2026-11-25", lahirPada: "2026-11-20" });
    expect(upcomingPeriod(jadwal, 7, "2026-11-20", "2026-11-25")).toEqual({ periode: "2026-12-25", lahirPada: "2026-12-18" });
    expect(upcomingPeriod({ ...jadwal, sejak: "2026-11-26" }, 0, "2026-11-26", null)).toEqual({ periode: "2026-12-25", lahirPada: "2026-12-25" });
    // n was lowered after December's card was born early: the screen must not offer a born period again.
    expect(upcomingPeriod(jadwal, 0, "2026-11-26", "2026-12-25")).toEqual({ periode: "2027-01-25", lahirPada: "2027-01-25" });
    // The cap stays below each schedule's shortest interval.
    expect([{ jenis: "harian" as const }, { jenis: "mingguan" as const, hari: 1 }, { jenis: "bulanan" as const, tanggal: 31 }, { jenis: "tahunan" as const, tanggal: 1, bulan: 7 }].map(maxLahirHMinus))
      .toEqual([0, 6, 27, 60]);
  });

  it("counts days on plain dates, across a year end", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2027-03-01", -1)).toBe("2027-02-28");
    expect(diffDays("2026-11-20", "2026-11-23")).toBe(3);
    expect(diffDays("2026-11-20", "2026-11-19")).toBe(-1);
  });
});
