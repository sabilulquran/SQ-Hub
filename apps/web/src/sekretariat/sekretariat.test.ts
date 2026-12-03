import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { readListQuery } from "@/components/useListQuery";
import { BUKU_DEFAULTS, BUKU_QUERY } from "@/sekretariat/AdminPages";
import { parseSender, tanggalRingkas } from "@/sekretariat/format";
import { KOTAK_DEFAULTS, KOTAK_QUERY, KotakPage, Pager, pagerLast } from "@/sekretariat/KotakPages";
import { isSekretariatHost, resolveSekretariatRoute } from "@/sekretariat/routes";
import { REGISTER_DEFAULTS } from "@/sekretariat/SuratPages";

describe("Sekretariat routes (SEK-IMPL-001 §9, SEK-IMPL-003)", () => {
  it("resolves every page", () => {
    const id = "00000000-0000-4000-8000-000000000001";
    expect(resolveSekretariatRoute("/")).toEqual({ name: "beranda" });
    expect(resolveSekretariatRoute("/ringkasan")).toEqual({ name: "beranda" });
    expect(resolveSekretariatRoute("/surat-keluar")).toEqual({ name: "surat-keluar" });
    expect(resolveSekretariatRoute("/buku")).toEqual({ name: "buku" });
    expect(resolveSekretariatRoute(`/kotak/${id}`)).toEqual({ name: "kotak", kotakId: id });
    expect(resolveSekretariatRoute(`/surat-masuk/${id}`)).toEqual({ name: "surat-masuk", suratMasukId: id });
    expect(resolveSekretariatRoute(`/penerbit/${id}/surat`)).toEqual({ name: "penerbit-surat", penerbitId: id });
    expect(resolveSekretariatRoute(`/surat/${id}`)).toEqual({ name: "surat", suratId: id });
    expect(resolveSekretariatRoute("/lainnya")).toEqual({ name: "not-found" });
  });

  it("gives every settings concern its own page instead of one long stack", () => {
    expect(resolveSekretariatRoute("/pengaturan")).toEqual({ name: "pengaturan", bagian: "kotak-masuk" });
    for (const bagian of ["kotak-masuk", "penerbit", "petugas", "disposisi", "nomor-awal"] as const) {
      expect(resolveSekretariatRoute(`/pengaturan/${bagian}`)).toEqual({ name: "pengaturan", bagian });
    }
    expect(resolveSekretariatRoute("/pengaturan/rahasia")).toEqual({ name: "not-found" });
  });

  it("sends every link on Pengaturan › Kotak masuk somewhere other than that page itself", async () => {
    const source = await readFile(fileURLToPath(new URL("./MailboxPage.tsx", import.meta.url)), "utf8");
    const hrefs = [...source.matchAll(/href="([^"]+)"/g)].map((match) => match[1]!);
    expect(hrefs).toEqual(expect.arrayContaining(["/pengaturan/penerbit", "/pengaturan/petugas", "/pengaturan/disposisi"]));
    for (const href of hrefs) {
      expect(resolveSekretariatRoute(href)).not.toEqual({ name: "pengaturan", bagian: "kotak-masuk" });
      expect(resolveSekretariatRoute(href)).not.toEqual({ name: "not-found" });
    }
  });

  it("matches only the sekretariat host", () => {
    expect(isSekretariatHost("sekretariat.sabilulquran.or.id")).toBe(true);
    expect(isSekretariatHost("kerja.sabilulquran.or.id")).toBe(false);
    expect(isSekretariatHost("hub.sabilulquran.or.id")).toBe(false);
  });
});

describe("Sekretariat inbox rows read like a mail client (SEK-IMPL-003)", () => {
  it("offers every status filter on phones in one picker, keeping the tabs from 640 px", () => {
    const context = { displayName: "Petugas", orang: null, directoryTersedia: true, pengelola: false, peran: null };
    const html = renderToStaticMarkup(createElement(KotakPage, { kotakId: "00000000-0000-4000-8000-000000000001", kotak: null, context, onChanged: () => undefined }));
    const picker = html.slice(html.indexOf('<select aria-label="Saring status"'), html.indexOf("</select>"));
    for (const label of ["Semua", "Baru", "Didisposisi", "Selesai", "Spam"]) expect(picker).toContain(`>${label}</option>`);
    expect(picker).toContain('class="sq-admin-input !mt-0 sm:hidden"');
    expect(html).toContain('role="tablist" aria-label="Saring status" class="hidden shrink-0 gap-1 sm:flex"');
  });

  it("splits a sender into name and address", () => {
    expect(parseSender("\"cPanel on sabilulquran.or.id\" <cpanel@sabilulquran.or.id>")).toEqual({ nama: "cPanel on sabilulquran.or.id", alamat: "cpanel@sabilulquran.or.id" });
    expect(parseSender("Dinas Pendidikan <dinas@example.go.id>")).toEqual({ nama: "Dinas Pendidikan", alamat: "dinas@example.go.id" });
    expect(parseSender("<tanpa.nama@example.id>")).toEqual({ nama: "tanpa.nama@example.id", alamat: "tanpa.nama@example.id" });
  });

  it("keeps a typed sender of a physical letter as it is", () => {
    expect(parseSender("Kantor Kemenag Kota")).toEqual({ nama: "Kantor Kemenag Kota", alamat: null });
    expect(parseSender("  ")).toEqual({ nama: "(tanpa pengirim)", alamat: null });
  });

  it("dates rows by time today, day and month this year, a short date before that", () => {
    const now = new Date("2026-11-18T08:00:00Z"); // 15.00 WIB
    expect(tanggalRingkas("2026-11-18T02:30:00Z", now)).toMatch(/^09[.:]30$/);
    expect(tanggalRingkas("2026-10-22T03:37:00Z", now)).toMatch(/^22 Okt/);
    expect(tanggalRingkas("2025-12-31T03:00:00Z", now)).toBe("31/12/25");
  });

  it("uses the Jakarta calendar day, not the browser's", () => {
    // 18.00 UTC on the 17th is already 01.00 WIB on the 18th, so it is "today".
    expect(tanggalRingkas("2026-11-17T18:00:00Z", new Date("2026-11-18T08:00:00Z"))).toMatch(/^01[.:]00$/);
  });
});

describe("Sekretariat lists keep their place in the URL (audit rute 2026-12-02)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("reads the inbox page, status and search from the URL and ignores an unknown status", () => {
    expect(readListQuery("?status=spam&cari=rapat&halaman=3", KOTAK_DEFAULTS, KOTAK_QUERY)).toEqual({ halaman: 3, status: "spam", cari: "rapat" });
    expect(readListQuery("?status=rahasia&halaman=-2", KOTAK_DEFAULTS, KOTAK_QUERY)).toEqual(KOTAK_DEFAULTS);
    expect(readListQuery("?jenis=07&tahun=2026&status=dibatalkan&halaman=2", BUKU_DEFAULTS, BUKU_QUERY)).toEqual({ halaman: 2, jenis: "07", tahun: "2026", status: "dibatalkan" });
    expect(readListQuery("?halaman=4", REGISTER_DEFAULTS)).toEqual({ halaman: 4 });
  });

  it("opens the inbox with the status and search a reload or link brings back", () => {
    vi.stubGlobal("window", { location: { href: "https://sekretariat.example/kotak/x?status=spam&cari=rapat", search: "?status=spam&cari=rapat", pathname: "/kotak/x" } });
    const context = { displayName: "Petugas", orang: null, directoryTersedia: true, pengelola: false, peran: null };
    const html = renderToStaticMarkup(createElement(KotakPage, { kotakId: "00000000-0000-4000-8000-000000000001", kotak: null, context, onChanged: () => undefined }));
    expect(html).toContain('value="rapat"');
    const picker = html.slice(html.indexOf('<select aria-label="Saring status"'), html.indexOf("</select>"));
    expect(picker).toContain('<option value="spam" selected="">Spam</option>');
    expect(html).toMatch(/role="tab" aria-selected="true"[^>]*>Spam</);
  });

  it("never reads a page past the end as a range beyond the total", () => {
    const html = renderToStaticMarkup(createElement(Pager, { page: 99, total: 103, pageSize: 25, onPage: () => undefined }));
    expect(html).toContain("101–103 dari 103");
    expect(html).toMatch(/aria-label="Halaman berikutnya" disabled=""/);
    expect(pagerLast(0, 25)).toBe(1);
  });

  it("points the register's eyebrow at Surat keluar, not the removed Ringkasan (SEK-IMPL-003 T-3)", async () => {
    const source = await readFile(fileURLToPath(new URL("./SuratPages.tsx", import.meta.url)), "utf8");
    expect(source).not.toMatch(/>\s*(Ke )?Ringkasan\s*</);
    expect(source).toContain('href="/surat-keluar"');
    expect(resolveSekretariatRoute("/surat-keluar")).toEqual({ name: "surat-keluar" });
  });
});

describe("Sign-in wording across the Hub-process apps (Desain C: Akun SQ)", () => {
  it("names the sign-in service Akun SQ, never Akun Sabilul Qur'an, in Kirim SQ, Portal Organ, Kerja SQ and Sekretariat SQ", async () => {
    for (const folder of ["../kirim/", "../organ-portal/", "../kerja/", "./"]) {
      const root = fileURLToPath(new URL(folder, import.meta.url));
      for (const name of await readdir(root)) {
        if (!/\.tsx?$/.test(name) || name.includes(".test.")) continue;
        const source = await readFile(join(root, name), "utf8");
        expect(source, `${folder}${name}`).not.toContain("Akun Sabilul Qur");
      }
    }
  });
});
