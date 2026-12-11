import { describe, expect, it } from "vitest";

import { addDays, diffDays, duePeriod, maxLahirHMinus, periodAfter, periodOnOrBefore, upcomingPeriod } from "../src/modules/kerja/cetakan.js";
import { loadKerjaConfig } from "../src/modules/kerja/config.js";
import { sanitizeHtml, safeHref } from "../src/modules/kerja/html.js";
import { awalPeriode, nilaiCreateSchema, periodeSaatIni, ringkas } from "../src/modules/kerja/indikator.js";
import { detectKind, safeFilename } from "../src/modules/kerja/lampiran.js";
import { jakartaDate, jakartaHour } from "../src/modules/kerja/ruang.js";
import { KerjaWaKeluar, logSender, nomorBelumAda, nomorDariDirectory, satuBaris, teksPengingat, teksPengumuman, teksPenugasan, waktuWib, type NomorWa, type WaPesan, type WhatsAppSender } from "../src/modules/kerja/wa.js";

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

describe("KERJA-IMPL-002 \u00a77: what leaves for WhatsApp, and who gets it", () => {
  const ORIGIN = "https://kerja.sabilulquran.or.id";
  const KARTU = { id: "11111111-1111-4111-8111-111111111111", judul: "Susun jadwal ujian akhir semester", tenggatPada: "2026-12-14T02:00:00Z" };

  it("\u00a77.2: a reminder carries the title, the deadline in WIB, and the link \u2014 nothing else", () => {
    const besok = teksPengingat(ORIGIN, KARTU, "h1hari");
    expect(besok).toContain("Susun jadwal ujian akhir semester");
    expect(besok).toContain("besok");
    expect(besok).toContain("WIB");
    // 02:00 UTC is 09.00 in Jakarta, and the reader is in Jakarta.
    expect(besok).toContain("09");
    expect(besok).toContain(`${ORIGIN}/kartu/${KARTU.id}`);
    expect(teksPengingat(ORIGIN, KARTU, "h1jam")).toContain("satu jam lagi");
  });

  it("\u00a77.2 (D-18): an assignment names the room and the assigner, and a pengumuman only its first line", () => {
    const tugas = teksPenugasan(ORIGIN, { ...KARTU, ruangNama: "SMPIT Tahfizh" }, "Kepala SMPIT");
    expect(tugas).toContain("Kepala SMPIT");
    expect(tugas).toContain("SMPIT Tahfizh");
    expect(tugas).toContain(`${ORIGIN}/kartu/${KARTU.id}`);
    // §7.2 allows the FIRST line only. `satuBaris` collapses newlines, so truncating after it
    // would have carried a later paragraph — about pay, say — out to WhatsApp.
    const umum = teksPengumuman(ORIGIN, { ruangId: KARTU.id, ruangNama: "SMPIT Tahfizh", isi: "Rapat Senin pukul 08.00\nGaji Desember cair tanggal 28" });
    expect(umum).toContain("Rapat Senin pukul 08.00");
    expect(umum).not.toContain("Gaji");
    expect(umum).not.toContain("28");
    expect(umum).toContain(`${ORIGIN}/ruang/${KARTU.id}/pengumuman`);
    // A first line longer than the limit is still cut at it.
    expect(teksPengumuman(ORIGIN, { ruangId: KARTU.id, ruangNama: "R", isi: `${"a".repeat(300)}\nrahasia` })).not.toContain("rahasia");
  });

  it("a long line is cut at the limit with an ellipsis, and a short one is left alone", () => {
    expect(satuBaris("  dua   spasi\nbaris ", 100)).toBe("dua spasi baris");
    const panjang = satuBaris("a".repeat(300), 200);
    expect(panjang).toHaveLength(200);
    expect(panjang.endsWith("\u2026")).toBe(true);
    expect(waktuWib("2026-12-14T02:00:00Z")).toMatch(/WIB$/);
  });

  it("\u00a77.1: with no Directory at all there is no number and the port says so", () => {
    expect(nomorBelumAda().nomor(PERSON)).toBeNull();
    // The screens read this: a switch that cannot do anything is not offered.
    expect(nomorBelumAda().tersedia()).toBe(false);
  });

  it("\u00a77.1: the Directory is the address book, and only an active person has an address", () => {
    const LAIN = "hcis:employee:00000000-0000-4000-8000-000000000999";
    const KELUAR = "hcis:employee:00000000-0000-4000-8000-000000000888";
    const buku = nomorDariDirectory({
      people: new Map([
        [PERSON, { aktif: true, nomorWa: "+628111000000" }],
        // HCIS already nulls the number of someone who has left; this is the second lock, because
        // a stale projection must not keep sending work reminders to an ex-employee.
        [KELUAR, { aktif: false, nomorWa: "+628111000001" }],
        [LAIN, { aktif: true, nomorWa: null }],
      ]),
    });
    expect(buku.nomor(PERSON)).toBe("+628111000000");
    expect(buku.nomor(KELUAR)).toBeNull();
    expect(buku.nomor(LAIN)).toBeNull();
    expect(buku.nomor("hcis:employee:00000000-0000-4000-8000-000000000777")).toBeNull();
    expect(buku.tersedia()).toBe(true);
  });

  it("\u00a77.1: a number in the wrong shape costs that person a message, not the snapshot", () => {
    // The shared contract lets these through on purpose: rejecting them there would reject the
    // whole snapshot and stop the Directory for every application, not just this one.
    for (const salah of ["08111000000", "628111000000", "+60123456789", "+62811", "  ", "+6281100000000000"]) {
      const buku = nomorDariDirectory({ people: new Map([[PERSON, { aktif: true, nomorWa: salah }]]) });
      expect(buku.nomor(PERSON)).toBeNull();
      expect(buku.tersedia()).toBe(false);
    }
    // Surrounding whitespace is HCIS being untidy, not a different number.
    const rapi = nomorDariDirectory({ people: new Map([[PERSON, { aktif: true, nomorWa: " +628111000000 " }]]) });
    expect(rapi.nomor(PERSON)).toBe("+628111000000");
  });

  it("\u00a77.1: a Directory that carries no number at all is the same as having none", () => {
    const kosong = nomorDariDirectory({ people: new Map([[PERSON, { aktif: true, nomorWa: null }]]) });
    expect(kosong.tersedia()).toBe(false);
    expect(kosong.nomor(PERSON)).toBeNull();
  });

  const fakePool = (rows: Array<{ person_id: string; wa_pengingat: boolean; wa_penugasan: boolean }>) =>
    ({ query: async () => ({ rows }) }) as never;
  const buku = (nomor: string | null): NomorWa => ({ nomor: () => nomor, tersedia: () => nomor !== null });
  const perekam = (): WhatsAppSender & { dikirim: WaPesan[] } => {
    const dikirim: WaPesan[] = [];
    return { dikirim, kirim: async (pesan) => { dikirim.push(...pesan); return { terkirim: pesan.length, galat: null }; } };
  };

  it("\u00a74.2: a switch that is off stops its own messages and leaves the other alone", async () => {
    const sender = perekam();
    const keluar = new KerjaWaKeluar(
      fakePool([{ person_id: PERSON, wa_pengingat: false, wa_penugasan: true }]),
      sender, async () => buku("628123"), () => undefined,
    );
    const terkirim = await keluar.kirim([
      { personId: PERSON, sakelar: "waPengingat", ref: "a", text: "pengingat" },
      { personId: PERSON, sakelar: "waPenugasan", ref: "b", text: "penugasan" },
    ]);
    expect(terkirim).toBe(1);
    expect(sender.dikirim.map((item) => item.ref)).toEqual(["b"]);
  });

  it("\u00a77.1: someone the Directory has no number for is skipped, not failed", async () => {
    const sender = perekam();
    const keluar = new KerjaWaKeluar(fakePool([]), sender, async () => buku(null), () => undefined);
    expect(await keluar.kirim([{ personId: PERSON, sakelar: "waPengingat", ref: "a", text: "x" }])).toBe(0);
    expect(sender.dikirim).toEqual([]);
  });

  it("\u00a77.3: a sender that throws is one lost message and one log line, never an exception", async () => {
    const lines: Array<Record<string, unknown>> = [];
    const meledak: WhatsAppSender = { kirim: async () => { throw new Error("Kirim SQ tidak dapat dihubungi."); } };
    const keluar = new KerjaWaKeluar(fakePool([]), meledak, async () => buku("628123"), (_line, fields) => lines.push(fields));
    expect(await keluar.kirim([
      { personId: PERSON, sakelar: "waPengingat", ref: "a", text: "x" },
      { personId: PERSON, sakelar: "waPengingat", ref: "b", text: "y" },
    ])).toBe(0);
    // One line for the whole run, not one per card (\u00a77.3), and it names counts, not numbers or text.
    expect(lines).toEqual([{ diminta: 2, terkirim: 0, sebab: "Kirim SQ tidak dapat dihubungi." }]);
  });

  it("the log adapter never writes a number or the message itself", async () => {
    const lines: Array<Record<string, unknown>> = [];
    const hasil = await logSender((_line, fields) => lines.push(fields)).kirim([{ to: "628123456789", text: "rahasia", ref: "a" }]);
    expect(hasil).toEqual({ terkirim: 1, galat: null });
    expect(lines).toEqual([{ ref: "a", panjang: 7 }]);
  });
});

describe("KERJA-IMPL-006 §5: indicator periods and capaian", () => {
  const v = (jenis: "baseline" | "target" | "aktual", periode: string, nilai: number) => ({ jenis, periode, nilai });

  it("knows where each kind of period starts", () => {
    expect(awalPeriode("triwulan", "2026-10-01")).toBe(true);
    expect(awalPeriode("triwulan", "2026-11-01")).toBe(false);
    expect(awalPeriode("semester", "2026-07-01")).toBe(true);
    expect(awalPeriode("tahun", "2026-07-01")).toBe(false);
    expect(periodeSaatIni("triwulan", "2026-11-10")).toBe("2026-10-01");
    expect(periodeSaatIni("semester", "2026-06-30")).toBe("2026-01-01");
    expect(periodeSaatIni("bulan", "2026-11-10")).toBe("2026-11-01");
  });

  it("refuses values with more than four decimals and periods that are not a first day", () => {
    expect(nilaiCreateSchema.safeParse({ jenis: "aktual", periode: "2026-07-01", nilai: 1.2345 }).success).toBe(true);
    expect(nilaiCreateSchema.safeParse({ jenis: "aktual", periode: "2026-07-01", nilai: 1.23456 }).success).toBe(false);
    expect(nilaiCreateSchema.safeParse({ jenis: "aktual", periode: "2026-07-02", nilai: 1 }).success).toBe(false);
    // Review #288: years outside the database CHECK are a 400; large values keep the decimal check real.
    expect(nilaiCreateSchema.safeParse({ jenis: "aktual", periode: "1999-01-01", nilai: 1 }).success).toBe(false);
    expect(nilaiCreateSchema.safeParse({ jenis: "aktual", periode: "2101-01-01", nilai: 1 }).success).toBe(false);
    expect(nilaiCreateSchema.safeParse({ jenis: "aktual", periode: "2100-01-01", nilai: 1 }).success).toBe(true);
    expect(nilaiCreateSchema.safeParse({ jenis: "aktual", periode: "2026-07-01", nilai: 950000000000.12345 }).success).toBe(false);
  });

  it("takes the latest correction, clamps capaian, and leaves it empty when target equals baseline", () => {
    const corrected = ringkas("naik", "semester", [v("baseline", "2026-01-01", 10), v("target", "2026-01-01", 20), v("aktual", "2026-01-01", 5), v("aktual", "2026-01-01", 15)], "2026-03-01");
    expect(corrected).toMatchObject({ aktual: { nilai: 15 }, capaian: 50, tercapai: false });
    expect(ringkas("naik", "semester", [v("baseline", "2026-01-01", 10), v("target", "2026-01-01", 20), v("aktual", "2026-01-01", 2)], "2026-03-01").capaian).toBe(0);
    expect(ringkas("naik", "semester", [v("baseline", "2026-01-01", 0), v("target", "2026-01-01", 1), v("aktual", "2026-01-01", 50)], "2026-03-01").capaian).toBe(999);
    expect(ringkas("turun", "tahun", [v("baseline", "2026-01-01", 5), v("target", "2026-01-01", 5), v("aktual", "2026-01-01", 4)], "2026-03-01")).toMatchObject({ capaian: null, tercapai: true });
    // Rounded down: just short of the target never reads as 100%.
    expect(ringkas("naik", "tahun", [v("baseline", "2026-01-01", 0), v("target", "2026-01-01", 10000), v("aktual", "2026-01-01", 9999)], "2026-03-01")).toMatchObject({ capaian: 99.9, tercapai: false });
    // A target on the wrong side of the baseline for the direction gives no capaian.
    expect(ringkas("naik", "tahun", [v("baseline", "2026-01-01", 10), v("target", "2026-01-01", 5), v("aktual", "2026-01-01", 12)], "2026-03-01")).toMatchObject({ capaian: null, tercapai: true });
    // An actual without a target for its period has no capaian.
    expect(ringkas("naik", "semester", [v("baseline", "2026-01-01", 1), v("target", "2026-01-01", 5), v("aktual", "2026-07-01", 4)], "2026-08-01")).toMatchObject({ target: null, capaian: null, tercapai: false });
  });

  it("without actuals shows the target of the current or next period, else the last one", () => {
    const values = [v("target", "2026-01-01", 10), v("target", "2026-07-01", 20), v("target", "2027-01-01", 30)];
    expect(ringkas("naik", "semester", values, "2026-08-15").target).toEqual({ periode: "2026-07-01", nilai: 20 });
    expect(ringkas("naik", "semester", values, "2027-09-01").target).toEqual({ periode: "2027-01-01", nilai: 30 });
  });
});
