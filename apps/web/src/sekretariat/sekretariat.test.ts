import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { parseSender, tanggalRingkas } from "@/sekretariat/format";
import { KotakPage } from "@/sekretariat/KotakPages";
import { isSekretariatHost, resolveSekretariatRoute } from "@/sekretariat/routes";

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
