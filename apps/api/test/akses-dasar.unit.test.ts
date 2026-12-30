import { describe, expect, it } from "vitest";

import { hitungRencana, jumlahLewat, kunciIdentitas } from "../src/modules/akses-dasar/rencana.js";
import type { AplikasiDasar, BarisAkses, OrangDirektori } from "../src/modules/akses-dasar/types.js";

const ISSUER = "https://login.sabilulquran.or.id/realms/sq-staff";

const aplikasi: AplikasiDasar[] = [
  { kunci: "hcis", nama: "HCIS", aktif: true, aksesDasar: true, cabutSaatKeluar: true },
  { kunci: "kerja-sq", nama: "Kerja SQ", aktif: true, aksesDasar: true, cabutSaatKeluar: true },
  { kunci: "aset-sq", nama: "Aset SQ", aktif: true, aksesDasar: false, cabutSaatKeluar: true },
  { kunci: "organ", nama: "Portal Organ", aktif: true, aksesDasar: false, cabutSaatKeluar: false },
  { kunci: "tidur", nama: "Belum jalan", aktif: false, aksesDasar: true, cabutSaatKeluar: true },
];

function orang(id: string, aktif: boolean, subjects: string[]): OrangDirektori {
  return { id: `hcis:employee:${id}`, aktif, identitas: subjects.map((subject) => ({ issuer: ISSUER, subject })) };
}

function baris(subject: string, kunci: string, status: "active" | "revoked", sumber: "manual" | "otomatis"): BarisAkses {
  return { identitas: { issuer: ISSUER, subject }, kunci, status, sumber };
}

const kosong = { aplikasi, orang: [], akses: [], adminPlatform: [], bolehCabut: true, issuerHub: ISSUER };

describe("rencana akses dasar", () => {
  it("memberi setiap aplikasi dasar yang aktif kepada pegawai aktif berakun", () => {
    const rencana = hitungRencana({ ...kosong, orang: [orang("a", true, ["sub-a"])] });
    expect(rencana.beri.map((langkah) => langkah.kunci).sort()).toEqual(["hcis", "kerja-sq"]);
    expect(rencana.cabut).toEqual([]);
    expect(rencana.pegawaiAktif).toBe(1);
    expect(rencana.pegawaiAktifBerakun).toBe(1);
  });

  it("tidak memberi apa pun kepada pegawai aktif yang belum punya Akun SQ", () => {
    const rencana = hitungRencana({ ...kosong, orang: [orang("a", true, [])] });
    expect(rencana.beri).toEqual([]);
    expect(rencana.lewat.tanpa_akun).toBe(1);
    expect(rencana.pegawaiAktifBerakun).toBe(0);
  });

  it("tidak mengembalikan akses yang pernah dicabut manusia", () => {
    const rencana = hitungRencana({
      ...kosong,
      orang: [orang("a", true, ["sub-a"])],
      akses: [baris("sub-a", "kerja-sq", "revoked", "manual")],
    });
    expect(rencana.beri.map((langkah) => langkah.kunci)).toEqual(["hcis"]);
    expect(rencana.lewat.dicabut_manual).toBe(1);
  });

  it("mengembalikan akses yang dicabut penyelaras sendiri", () => {
    const rencana = hitungRencana({
      ...kosong,
      orang: [orang("a", true, ["sub-a"])],
      akses: [baris("sub-a", "kerja-sq", "revoked", "otomatis")],
    });
    expect(rencana.beri.map((langkah) => langkah.kunci).sort()).toEqual(["hcis", "kerja-sq"]);
  });

  it("tidak menulis ulang akses yang sudah aktif", () => {
    const rencana = hitungRencana({
      ...kosong,
      orang: [orang("a", true, ["sub-a"])],
      akses: [baris("sub-a", "hcis", "active", "manual"), baris("sub-a", "kerja-sq", "active", "otomatis")],
    });
    expect(rencana.beri).toEqual([]);
    expect(jumlahLewat(rencana.lewat)).toBe(0);
  });

  it("mencabut semua aplikasi bertanda cabut saat pegawai tidak lagi aktif, kecuali organ", () => {
    const rencana = hitungRencana({
      ...kosong,
      orang: [orang("a", false, ["sub-a"])],
      akses: [
        baris("sub-a", "hcis", "active", "otomatis"),
        baris("sub-a", "aset-sq", "active", "manual"),
        baris("sub-a", "organ", "active", "manual"),
      ],
    });
    expect(rencana.cabut.map((langkah) => langkah.kunci).sort()).toEqual(["aset-sq", "hcis"]);
    expect(rencana.beri).toEqual([]);
  });

  it("tidak pernah mencabut akses Platform Administrator", () => {
    const rencana = hitungRencana({
      ...kosong,
      orang: [orang("a", false, ["sub-a"])],
      akses: [baris("sub-a", "hcis", "active", "otomatis")],
      adminPlatform: [{ issuer: ISSUER, subject: "sub-a" }],
    });
    expect(rencana.cabut).toEqual([]);
    expect(rencana.lewat.admin_platform).toBe(1);
  });

  it("tidak mencabut apa pun ketika pengaman putaran menutup pencabutan", () => {
    const rencana = hitungRencana({
      ...kosong,
      bolehCabut: false,
      orang: [orang("a", false, ["sub-a"]), orang("b", true, ["sub-b"])],
      akses: [baris("sub-a", "hcis", "active", "otomatis")],
    });
    expect(rencana.cabut).toEqual([]);
    expect(rencana.lewat.pencabutan_ditahan).toBe(1);
    // Pemberian tetap jalan: menahannya tidak membuat siapa pun lebih aman.
    expect(rencana.beri.length).toBe(2);
  });

  it("tidak menyentuh identitas yang tidak tertaut ke seorang pegawai", () => {
    const rencana = hitungRencana({
      ...kosong,
      orang: [orang("a", true, ["sub-a"])],
      akses: [
        baris("3e3cd2ca-organ", "organ", "active", "manual"),
        baris("3e3cd2ca-organ", "hcis", "active", "manual"),
      ],
    });
    const disentuh = [...rencana.beri, ...rencana.cabut].map((langkah) => langkah.identitas.subject);
    expect(disentuh).not.toContain("3e3cd2ca-organ");
  });

  it("memakai bentuk issuer yang sudah tersimpan, supaya tidak lahir baris kembar", () => {
    const rencana = hitungRencana({
      ...kosong,
      orang: [{ id: "hcis:employee:a", aktif: true, identitas: [{ issuer: `${ISSUER}/`, subject: "sub-a" }] }],
      akses: [baris("sub-a", "hcis", "active", "manual")],
    });
    expect(rencana.beri).toEqual([{ identitas: { issuer: ISSUER, subject: "sub-a" }, kunci: "kerja-sq" }]);
  });

  it("menyamakan issuer dengan dan tanpa garis miring penutup", () => {
    expect(kunciIdentitas({ issuer: `${ISSUER}/`, subject: "x" })).toBe(kunciIdentitas({ issuer: ISSUER, subject: "x" }));
  });

  it("tidak memberi aplikasi dasar yang statusnya nonaktif", () => {
    const rencana = hitungRencana({ ...kosong, orang: [orang("a", true, ["sub-a"])] });
    expect(rencana.beri.map((langkah) => langkah.kunci)).not.toContain("tidur");
  });

  it("menulis baris baru dengan bentuk issuer Hub, bukan bentuk apa adanya dari HCIS", () => {
    // Pemeriksaan akses mencocokkan issuer huruf demi huruf: satu garis miring penutup dari feed
    // HCIS akan membuat pemberian tercatat tetapi tidak pernah berlaku bagi pegawainya.
    const rencana = hitungRencana({
      ...kosong,
      orang: [{ id: "hcis:employee:a", aktif: true, identitas: [{ issuer: `${ISSUER}/`, subject: "sub-baru" }] }],
    });
    expect(rencana.beri.every((langkah) => langkah.identitas.issuer === ISSUER)).toBe(true);
  });

  it("tidak memindahkan identitas dari issuer asing ke realm Hub", () => {
    const asing = "https://idp-lain.example.test/realms/x";
    const rencana = hitungRencana({
      ...kosong,
      orang: [{ id: "hcis:employee:a", aktif: true, identitas: [{ issuer: asing, subject: "sub-asing" }] }],
    });
    expect(rencana.beri.every((langkah) => langkah.identitas.issuer === asing)).toBe(true);
  });

  it("mencabut setiap baris kembar, masing-masing dengan bentuk issuer-nya sendiri", () => {
    const rencana = hitungRencana({
      ...kosong,
      orang: [orang("a", false, ["sub-a"])],
      akses: [
        baris("sub-a", "hcis", "active", "manual"),
        { identitas: { issuer: `${ISSUER}/`, subject: "sub-a" }, kunci: "hcis", status: "active" as const, sumber: "otomatis" as const },
      ],
    });
    expect(rencana.cabut.map((langkah) => langkah.identitas.issuer).sort()).toEqual([ISSUER, `${ISSUER}/`]);
  });
});
