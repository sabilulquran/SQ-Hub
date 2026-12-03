import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { KartuDetail, Papan, TugasSaya } from "@/kerja/api";
import { formatTanggal, fromWibInput, toWibInput } from "@/kerja/format";
import { KartuPanel } from "@/kerja/KartuPanel";
import { KerjaAppView } from "@/kerja/KerjaApp";
import { PapanPage } from "@/kerja/PapanPage";
import { isKerjaHost, resolveKerjaRoute } from "@/kerja/routes";
import { cariApiQuery, KERJA_MAX_PAGE, KERJA_PAGE_SIZE, kerjaFreshPageClamp, kerjaPageClamp, kerjaPageQuery, kerjaRangeText } from "@/kerja/RuangPages";
import { RuangListPage, TUGAS_DEFAULTS, TugasPage, tugasApiQuery } from "@/kerja/TugasPage";

const ID = "22222222-2222-4222-8222-222222222222";
const person = (n: number, nama: string) => ({ id: `hcis:employee:00000000-0000-4000-9000-00000000000${n}`, nama, aktif: true });
const KEPALA = person(1, "Kepala SMPIT");
const KABID = person(4, "Kepala Bidang");

const board = (peranSaya: "pj" | "anggota" | "peninjau"): Papan => ({
  id: ID, nama: "Papan kerja", ruang: { id: ID, nama: "SMPIT", status: "aktif", peranSaya }, papanRuang: [{ id: ID, nama: "Papan kerja" }],
  label: [{ id: "l1", nama: "Penting", warna: "merah" }], anggota: [{ ...KEPALA, peran: "pj" }, { ...KABID, peran: "peninjau" }],
  kolom: [
    { id: "k1", nama: "Akan dikerjakan", menandaiSelesai: false, kartu: [{
      id: "c1", ruangId: ID, ruangNama: "SMPIT", papanId: ID, papanNama: "Papan kerja", kolomId: "k1", kolomNama: "Akan dikerjakan", judul: "Susun jadwal ujian",
      mulaiPada: null, tenggatPada: "2026-11-20T02:00:00Z", selesaiJenis: null, arsip: false, posisi: "1024", label: [{ id: "l1", nama: "Penting", warna: "merah" }],
      orang: [KEPALA], ceklis: { selesai: 1, total: 3 }, komentar: 2, lampiran: 0,
    }] },
    { id: "k2", nama: "Selesai", menandaiSelesai: true, kartu: [] },
  ],
});

const detail = (peranSaya: "pj" | "peninjau"): KartuDetail => ({
  id: "c1", ruang: { id: ID, nama: "SMPIT", peranSaya, status: "aktif" }, papan: { id: ID, nama: "Papan kerja" }, kolom: { id: "k1", nama: "Akan dikerjakan" },
  judul: "Susun jadwal ujian", uraian: "<p>Per jenjang.</p>", mulaiPada: null, tenggatPada: "2026-11-20T02:00:00Z", selesai: null, arsip: false,
  dibuatOleh: KEPALA, dibuatPada: "2026-11-01T02:00:00Z", label: [], orang: [KEPALA], ceklis: [], komentar: [], lampiran: [],
  riwayat: [{ aksi: "dibuat", aktor: KEPALA, pada: "2026-11-01T02:00:00Z", lama: null, baru: null }],
});

// Audit 2026-12-03: Cari and Arsip page through the server instead of stopping at 100/200 cards.
describe("Kerja Cari and Arsip pages", () => {
  const cari = { dicari: "1", q: "rapat guru", status: "semua", orang: "", label: "", arsip: "false", tenggat_dari: "", tenggat_sampai: "", page: 3 };

  it("asks the server for one page of 50 by limit/offset and sends only the filters that are set", () => {
    expect(kerjaPageQuery(1)).toBe("limit=50&offset=0");
    expect(kerjaPageQuery(3)).toBe("limit=50&offset=100");
    expect(cariApiQuery(cari)).toBe("q=rapat+guru&status=semua&arsip=false&limit=50&offset=100");
    expect(cariApiQuery({ ...cari, q: "", status: "tuntas", page: 1 })).toBe("status=tuntas&arsip=false&limit=50&offset=0");
  });

  it("names the range shown and sends an empty later page back to page 1", () => {
    expect(KERJA_PAGE_SIZE).toBe(50);
    expect(kerjaRangeText(1, 50)).toBe("Kartu 1–50");
    expect(kerjaRangeText(3, 7)).toBe("Kartu 101–107");
    expect(kerjaRangeText(2, 0)).toBeNull();
    expect(kerjaPageClamp(4, 0)).toBe(1);
    expect(kerjaPageClamp(1, 0)).toBeNull();
    expect(kerjaPageClamp(2, 10)).toBeNull();
  });

  it("clamps only on data loaded for the page now asked, never on the previous page's data", () => {
    // Page 4 asked, page 3's (non-empty or empty) data still shown for one render: no move.
    expect(kerjaFreshPageClamp(4, 0, "ruang?3", "ruang?4")).toBeNull();
    expect(kerjaFreshPageClamp(4, 0, null, "ruang?4")).toBeNull();
    expect(kerjaFreshPageClamp(4, null, "ruang?4", "ruang?4")).toBeNull();
    // Page 4's own empty data: back to page 1.
    expect(kerjaFreshPageClamp(4, 0, "ruang?4", "ruang?4")).toBe(1);
    expect(kerjaFreshPageClamp(4, 3, "ruang?4", "ruang?4")).toBeNull();
  });

  it("never asks past the server's offset limit (100,000)", () => {
    expect(KERJA_MAX_PAGE).toBe(2001);
    expect(kerjaPageQuery(KERJA_MAX_PAGE)).toBe("limit=50&offset=100000");
  });
});

// Audit 2026-12-03: Tugas Saya was cut at 300 before the overdue-first sort; it now pages through the server.
describe("Kerja Tugas Saya paging", () => {
  const base = board("pj").kolom[0]!.kartu[0]!;
  const task = (id: string, extra: Partial<TugasSaya> = {}): TugasSaya => ({
    ...base, id, judul: `Tugas ${id}`, ditugaskanKeSaya: true, butirSaya: [], tenggatEfektif: null, lewatTenggat: false, ...extra,
  });
  const nextDisabled = /<button[^>]*disabled=""[^>]*>Berikutnya<\/button>/;
  const prevDisabled = /<button[^>]*disabled=""[^>]*>Sebelumnya<\/button>/;

  it("asks for one page of 50 by limit/offset, status first, and drops a malformed room from an edited URL", () => {
    expect(tugasApiQuery(TUGAS_DEFAULTS)).toBe("status=terbuka&limit=50&offset=0");
    expect(tugasApiQuery({ ruang: ID, status: "semua", page: 3 })).toBe(`status=semua&ruang=${ID}&limit=50&offset=100`);
    expect(tugasApiQuery({ ruang: "../x", status: "selesai", page: 1 })).toBe("status=selesai&limit=50&offset=0");
  });

  it("shows the range and an enabled Berikutnya while more tasks exist, with totals from the server", () => {
    const html = renderToStaticMarkup(<TugasPage preview={{
      ruang: [], items: [task("a", { lewatTenggat: true, tenggatEfektif: "2026-11-01T02:00:00Z" }), task("b")],
      page: { offset: 0, limit: 50, hasMore: true }, ringkasan: { lewatTenggat: 12, tujuhHari: 3, tanpaTenggat: 40 },
    }} />);
    expect(html).toContain('aria-label="Halaman tugas"');
    expect(html).toContain("Kartu 1–2");
    expect(html).toMatch(prevDisabled);
    expect(html).not.toMatch(nextDisabled);
    // The tiles count every matching task, not the two on this page.
    expect(html).toContain(">12</dd>");
    expect(html).toContain(">40</dd>");
  });

  it("reads page and filters from the URL (Back, reload) and disables Berikutnya on the last page", () => {
    vi.stubGlobal("window", { location: { search: `?halaman=2&status=semua&ruang=${ID}` } });
    try {
      const html = renderToStaticMarkup(<TugasPage preview={{ ruang: [{ id: ID, nama: "SMPIT" }], items: [task("c")], page: { offset: 50, limit: 50, hasMore: false } }} />);
      expect(html).toContain("Kartu 51–51");
      expect(html).toMatch(nextDisabled);
      expect(html).not.toMatch(prevDisabled);
      expect(html).toMatch(/<option value="semua" selected="">/);
      expect(html).toContain(`<option value="${ID}" selected="">`);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("shows no pager when everything fits one page, and no empty state while an empty later page goes back to 1", () => {
    const single = renderToStaticMarkup(<TugasPage preview={{ ruang: [], items: [task("d")], page: { offset: 0, limit: 50, hasMore: false } }} />);
    expect(single).not.toContain("Halaman tugas");
    vi.stubGlobal("window", { location: { search: "?halaman=4" } });
    try {
      const past = renderToStaticMarkup(<TugasPage preview={{ ruang: [], items: [], page: { offset: 150, limit: 50, hasMore: false }, ringkasan: null }} />);
      expect(past).not.toContain("buat kartu pertama");
      expect(past).toContain("Halaman 4");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("Kerja host routing (KERJA-IMPL-001 §2, §8)", () => {
  it("serves Kerja only on the kerja. host and resolves its pages", () => {
    expect(isKerjaHost("kerja.sabilulquran.or.id")).toBe(true);
    expect(isKerjaHost("kirim.sabilulquran.or.id")).toBe(false);
    expect(resolveKerjaRoute("/")).toEqual({ name: "tugas" });
    expect(resolveKerjaRoute("/ruang/")).toEqual({ name: "ruang-daftar" });
    expect(resolveKerjaRoute(`/papan/${ID}`)).toEqual({ name: "papan", papanId: ID });
    expect(resolveKerjaRoute(`/ruang/${ID}/pengaturan`)).toEqual({ name: "pengaturan", ruangId: ID });
    expect(resolveKerjaRoute("/papan/../../etc")).toEqual({ name: "not-found" });
  });
});

describe("Asia/Jakarta, 24-hour clock (KERJA-001 §13)", () => {
  it("round-trips a WIB input value and never shows AM/PM", () => {
    expect(fromWibInput("2026-11-20T09:00")).toBe("2026-11-20T09:00:00+07:00");
    expect(toWibInput("2026-11-20T02:00:00Z")).toBe("2026-11-20T09:00");
    expect(toWibInput("2026-11-19T17:30:00Z")).toBe("2026-11-20T00:30");
    expect(fromWibInput("")).toBeNull();
    const shown = formatTanggal("2026-11-20T13:30:00Z");
    // Indonesian style writes 20.30; either way the clock is 24-hour.
    expect(shown).toMatch(/20[.:]30/);
    expect(shown).not.toMatch(/AM|PM/);
  });
});

describe("Kerja shell and pages", () => {
  it("shows the Kerja lockup without the SQ abbreviation, and Pengelola only to kerja_admin", () => {
    const ready = { status: "ready" as const, context: { displayName: "Kepala SMPIT", orang: { id: KEPALA.id, nama: KEPALA.nama }, directoryTersedia: true, pengelola: false } };
    const html = renderToStaticMarkup(<KerjaAppView state={ready} route={{ name: "not-found" }} />);
    expect(html).toContain(">Kerja</p>");
    expect(html).not.toContain("Kerja SQ");
    expect(html).toContain('href="/ruang"');
    expect(html).not.toContain('href="/pengelola"');
    const admin = renderToStaticMarkup(<KerjaAppView state={{ ...ready, context: { ...ready.context, pengelola: true } }} route={{ name: "not-found" }} />);
    expect(admin).toContain('href="/pengelola"');
  });

  it("explains a refusal and a missing Directory person instead of showing empty pages", () => {
    expect(renderToStaticMarkup(<KerjaAppView state={{ status: "forbidden", code: "kerja_access_denied", message: "" }} route={{ name: "tugas" }} />)).toContain("Anda belum punya akses aplikasi Kerja");
    const html = renderToStaticMarkup(<KerjaAppView state={{ status: "ready", context: { displayName: "X", orang: null, directoryTersedia: true, pengelola: false } }} route={{ name: "tugas" }} />);
    expect(html).toContain("belum tercatat di Organization Directory");
  });

  it("puts overdue tasks first and gives an empty state with a first step", () => {
    const base = board("pj").kolom[0]!.kartu[0]!;
    const html = renderToStaticMarkup(<TugasPage preview={{ ruang: [], items: [
      { ...base, id: "a", judul: "Lewat", ditugaskanKeSaya: true, butirSaya: [], tenggatEfektif: "2026-11-01T02:00:00Z", lewatTenggat: true },
      { ...base, id: "b", judul: "Nanti", ditugaskanKeSaya: false, butirSaya: [{ id: "i", nama: "Bagian saya", tenggatPada: null, selesai: false }], tenggatEfektif: null, lewatTenggat: false },
    ] }} />);
    expect(html.indexOf("Lewat tenggat")).toBeLessThan(html.indexOf("Nanti"));
    expect(html).toContain("Bagian saya");
    const empty = renderToStaticMarkup(<TugasPage preview={{ ruang: [], items: [] }} />);
    expect(empty).toContain("buat kartu pertama");
    expect(renderToStaticMarkup(<RuangListPage preview={{ items: [] }} />)).toContain("Anda belum menjadi anggota ruang mana pun");
  });

  it("lets pj and anggota add cards but keeps the board read-only for a reviewer", () => {
    const pj = renderToStaticMarkup(<PapanPage papanId={ID} preview={board("pj")} />);
    expect(pj).toContain("Susun jadwal ujian");
    expect(pj).toContain("Tambah kartu");
    expect(pj).toContain("Pengaturan");
    const reviewer = renderToStaticMarkup(<PapanPage papanId={ID} preview={board("peninjau")} />);
    expect(reviewer).not.toContain("Tambah kartu");
    expect(reviewer).not.toContain("Pengaturan");
  });

  it("lets a phone pick any column from one picker with counts, not a strip that hides the last ones", () => {
    const html = renderToStaticMarkup(<PapanPage papanId={ID} preview={board("pj")} />);
    expect(html).not.toContain('role="tablist"');
    const picker = html.slice(html.indexOf("<select", html.indexOf(">Kolom</span>")));
    const options = picker.slice(0, picker.indexOf("</select>"));
    expect(options).toContain("Akan dikerjakan (1)");
    expect(options).toContain("Selesai (0)");
    expect(options).toMatch(/<option value="0" selected="">/);
  });

  it("shows card actions by role", () => {
    const pj = renderToStaticMarkup(<KartuPanel kartuId="c1" preview={{ detail: detail("pj"), papan: board("pj") }} />);
    expect(pj).toContain("Tutup kartu");
    expect(pj).toContain("Kirim komentar");
    expect(pj).toContain("Unggah lampiran");
    const reviewer = renderToStaticMarkup(<KartuPanel kartuId="c1" preview={{ detail: detail("peninjau"), papan: board("peninjau") }} />);
    expect(reviewer).toContain("kartu hanya bisa dibaca");
    expect(reviewer).not.toContain("Tutup kartu");
    expect(reviewer).not.toContain("Kirim komentar");
  });
});

describe("Kerja routes reachable and whole-page states (audit rute 2026-12-02)", () => {
  it("links the board to Arsip ruang beside Cari and Berkas, so /ruang/{id}/arsip is not reachable by URL only (KERJA-IMPL-001 §8)", () => {
    for (const peran of ["pj", "anggota", "peninjau"] as const) {
      const html = renderToStaticMarkup(<PapanPage papanId={ID} preview={board(peran)} />);
      expect(html).toContain(`href="/ruang/${ID}/arsip"`);
      expect(resolveKerjaRoute(`/ruang/${ID}/arsip`)).toEqual({ name: "arsip", ruangId: ID });
      expect(html.indexOf(`/ruang/${ID}/berkas`)).toBeLessThan(html.indexOf(`/ruang/${ID}/arsip`));
    }
  });

  it("gives the access check, sign-in error and not-found screens their h1", () => {
    const ready = { status: "ready" as const, context: { displayName: "Kepala SMPIT", orang: { id: KEPALA.id, nama: KEPALA.nama }, directoryTersedia: true, pengelola: false } };
    expect(renderToStaticMarkup(<KerjaAppView state={ready} route={{ name: "not-found" }} />)).toMatch(/<h1[^>]*>Halaman tidak ditemukan<\/h1>/);
    expect(renderToStaticMarkup(<KerjaAppView state={{ status: "loading" }} route={{ name: "tugas" }} />)).toMatch(/<h1[^>]*>Memeriksa akses Kerja<\/h1>/);
    const error = renderToStaticMarkup(<KerjaAppView state={{ status: "error", message: "Akun SQ belum dapat dihubungi. Coba lagi beberapa saat." }} route={{ name: "tugas" }} onRetry={() => undefined} />);
    expect(error).toMatch(/<h1[^>]*>Kerja belum dapat dibuka<\/h1>/);
    expect(error).toContain("Coba lagi");
  });
});
