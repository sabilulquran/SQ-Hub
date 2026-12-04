import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { CetakanDetail, DaftarCetakan, KartuDetail, Papan, RuangDetail } from "@/kerja/api";
import { Rincian } from "@/kerja/CetakanDialog";
import { badanDari, drafDari, drafKosong, kartuKosong, periksaDraf, teksBerikutnya, teksLahir } from "@/kerja/cetakanDraf";
import { CetakanPage } from "@/kerja/CetakanPage";
import { formatTanggal, fromWibInput, teksJadwal, teksOffset, toWibInput } from "@/kerja/format";
import { KartuPanel } from "@/kerja/KartuPanel";
import { KerjaAppView } from "@/kerja/KerjaApp";
import { BilahMassal } from "@/kerja/massal";
import { PapanPage } from "@/kerja/PapanPage";
import { isKerjaHost, resolveKerjaRoute } from "@/kerja/routes";
import { RuangListPage, TugasPage } from "@/kerja/TugasPage";

const ID = "22222222-2222-4222-8222-222222222222";
const person = (n: number, nama: string) => ({ id: `hcis:employee:00000000-0000-4000-9000-00000000000${n}`, nama, aktif: true });
const KEPALA = person(1, "Kepala SMPIT");
const KABID = person(4, "Kepala Bidang");

const board = (peranSaya: "pj" | "anggota" | "peninjau"): Papan => ({
  id: ID, nama: "Papan kerja", ruang: { id: ID, nama: "SMPIT", status: "aktif", peranSaya }, papanRuang: [{ id: ID, nama: "Papan kerja" }],
  label: [{ id: "l1", nama: "Penting", warna: "merah" }], anggota: [{ ...KEPALA, peran: "pj" }, { ...KABID, peran: "peninjau" }],
  kategoriPerluTinjau: false,
  kolom: [
    { id: "k1", nama: "Akan dikerjakan", kategori: "akan", menandaiSelesai: false, ditinjau: true, kartu: [{
      id: "c1", ruangId: ID, ruangNama: "SMPIT", papanId: ID, papanNama: "Papan kerja", kolomId: "k1", kolomNama: "Akan dikerjakan", judul: "Susun jadwal ujian",
      mulaiPada: null, tenggatPada: "2026-11-20T02:00:00Z", selesaiJenis: null, arsip: false, posisi: "1024", label: [{ id: "l1", nama: "Penting", warna: "merah" }],
      orang: [KEPALA], ceklis: { selesai: 1, total: 3 }, komentar: 2, lampiran: 0,
    }] },
    { id: "k2", nama: "Selesai", kategori: "selesai", menandaiSelesai: true, ditinjau: true, kartu: [] },
  ],
});

const detail = (peranSaya: "pj" | "peninjau"): KartuDetail => ({
  id: "c1", ruang: { id: ID, nama: "SMPIT", peranSaya, status: "aktif" }, papan: { id: ID, nama: "Papan kerja" }, kolom: { id: "k1", nama: "Akan dikerjakan" },
  judul: "Susun jadwal ujian", uraian: "<p>Per jenjang.</p>", mulaiPada: null, tenggatPada: "2026-11-20T02:00:00Z", selesai: null, arsip: false,
  dibuatOleh: KEPALA, dibuatPada: "2026-11-01T02:00:00Z", label: [], orang: [KEPALA], ceklis: [], komentar: [], lampiran: [],
  riwayat: [{ aksi: "dibuat", aktor: KEPALA, pada: "2026-11-01T02:00:00Z", lama: null, baru: null }],
});

describe("Kerja host routing (KERJA-IMPL-001 §2, §8)", () => {
  it("serves Kerja only on the kerja. host and resolves its pages", () => {
    expect(isKerjaHost("kerja.sabilulquran.or.id")).toBe(true);
    expect(isKerjaHost("kirim.sabilulquran.or.id")).toBe(false);
    expect(resolveKerjaRoute("/")).toEqual({ name: "tugas" });
    expect(resolveKerjaRoute("/ruang/")).toEqual({ name: "ruang-daftar" });
    expect(resolveKerjaRoute(`/papan/${ID}`)).toEqual({ name: "papan", papanId: ID });
    expect(resolveKerjaRoute(`/ruang/${ID}/pengaturan`)).toEqual({ name: "pengaturan", ruangId: ID });
    expect(resolveKerjaRoute(`/ruang/${ID}/cetakan`)).toEqual({ name: "cetakan", ruangId: ID });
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

  it("offers pilih-banyak to pj and anggota, never to a reviewer, and on Tugas Saya (KERJA-IMPL-002 §8)", () => {
    expect(renderToStaticMarkup(<PapanPage papanId={ID} preview={board("pj")} />)).toContain("Pilih</button>");
    expect(renderToStaticMarkup(<PapanPage papanId={ID} preview={board("anggota")} />)).toContain("Pilih</button>");
    expect(renderToStaticMarkup(<PapanPage papanId={ID} preview={board("peninjau")} />)).not.toContain("Pilih</button>");
    const tugas = renderToStaticMarkup(<TugasPage preview={{ ruang: [], items: [
      { ...board("pj").kolom[0]!.kartu[0]!, id: "a", judul: "X", ditugaskanKeSaya: true, butirSaya: [], tenggatEfektif: null, lewatTenggat: false },
    ] }} />);
    expect(tugas).toContain("Pilih</button>");
  });

  it("marks every column with its category but repeats it as a chip only when the name is silent (KERJA-IMPL-002 §8)", () => {
    const base = board("pj");
    const kartu = base.kolom[0]!.kartu[0]!;
    const html = renderToStaticMarkup(<PapanPage papanId={ID} preview={{ ...base, kolom: [
      base.kolom[0]!,
      { id: "k3", nama: "Menunggu tanda tangan", kategori: "dikerjakan", menandaiSelesai: false, ditinjau: true, kartu: [] },
      { ...base.kolom[1]!, kartu: [{ ...kartu, id: "c2", judul: "Rapat wali kelas", kolomId: "k2", kolomNama: "Selesai", selesaiJenis: "tuntas" }, { ...kartu, id: "c3", judul: "Ditunda dulu", kolomId: "k2", kolomNama: "Selesai", selesaiJenis: "ditunda" }] },
    ] }} />);
    // The chip is the only place a category name sits alone inside a rounded badge.
    expect(html).toContain("bg-info-soft text-info-ink\">Dikerjakan</span>");
    expect(html).not.toContain("bg-success-soft text-success-ink\">Selesai</span>");
    expect(html).toContain(", kategori Selesai</span>");
    expect(html).toContain('title="Kategori: Akan"');
    expect(html).toMatch(/line-through[^>]*>Rapat wali kelas</);
    expect(html).not.toMatch(/line-through[^>]*>Ditunda dulu</);
    expect(html).not.toMatch(/line-through[^>]*>Susun jadwal ujian</);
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

describe("Cetakan (KERJA-IMPL-002 §6, §8, §9)", () => {
  type Peran = "pj" | "anggota" | "peninjau";
  const ruang = (peranSaya: Peran, status: "aktif" | "arsip" = "aktif"): RuangDetail => ({
    id: ID, jenis: "tetap", nama: "SMPIT", unit: null, status, berakhirPada: null, peranSaya, papan: [{ id: ID, nama: "Papan kerja" }],
    anggota: [{ ...KEPALA, peran: "pj" }, { ...KABID, peran: "peninjau" }], kuota: { terpakai: 0, batas: 1 },
  });
  const daftar = (peranSaya: Peran): DaftarCetakan => ({
    peranSaya, batas: { kartu: 20, butir: 20 },
    items: [
      { id: "p1", nama: "Persiapan ujian", jadwal: null, lahirHMinus: 0, aktif: true, terakhirJalanPada: null, berikutnya: null, jumlahKartu: 3 },
      { id: "p2", nama: "Serah terima jabatan", jadwal: null, lahirHMinus: 0, aktif: false, terakhirJalanPada: null, berikutnya: null, jumlahKartu: 2 },
      { id: "b1", nama: "Laporan bulanan", jadwal: { jenis: "bulanan", tanggal: 25, sejak: "2026-09-01" }, lahirHMinus: 5, aktif: true, terakhirJalanPada: null, berikutnya: { periode: "2026-12-25", lahirPada: "2026-12-20" }, jumlahKartu: 1 },
    ],
  });
  const detail = (peranSaya: Peran, jadwal: CetakanDetail["jadwal"] = null): CetakanDetail => ({
    id: "p1", nama: "Persiapan ujian", jadwal, lahirHMinus: jadwal ? 5 : 0, aktif: true, terakhirJalanPada: null, berikutnya: jadwal ? { periode: "2026-12-25", lahirPada: "2026-12-20" } : null,
    ruang: { id: ID, nama: "SMPIT", status: "aktif", peranSaya }, dibuatOleh: KEPALA, dibuatPada: "2026-11-01T02:00:00Z", batas: { kartu: 20, butir: 20 },
    kartu: [
      { id: "k-a", papan: { id: ID, nama: "Papan kerja" }, kolom: { id: "k1", nama: "Akan dikerjakan", tersedia: true }, judul: "Susun jadwal", uraian: "", mulaiOffsetHari: null, tenggatOffsetHari: 3,
        orang: [{ ...KEPALA, anggota: true }, { ...KABID, anggota: false }], label: [{ id: "l1", nama: "Penting", warna: "merah" }], ceklis: [{ nama: "Berkas", butir: [{ nama: "SK", offsetHari: -1 }, { nama: "", offsetHari: null }] }] },
      { id: "k-b", papan: { id: ID, nama: "Papan kerja" }, kolom: { id: "hilang", nama: "Menunggu", tersedia: false }, judul: "Cetak soal", uraian: "", mulaiOffsetHari: null, tenggatOffsetHari: null, orang: [], label: [], ceklis: [] },
    ],
    jalan: [],
  });
  const count = (html: string, needle: string) => html.split(needle).length - 1;
  const noop = () => undefined;

  it("says a schedule and an offset the way staff do", () => {
    expect(teksJadwal({ jenis: "harian" })).toBe("Setiap hari");
    expect(teksJadwal({ jenis: "mingguan", hari: 5 })).toBe("Setiap Jumat");
    expect(teksJadwal({ jenis: "bulanan", tanggal: 25 })).toBe("Setiap bulan, tanggal 25");
    expect(teksJadwal({ jenis: "tahunan", tanggal: 17, bulan: 8 })).toBe("Setiap tahun, 17 Agustus");
    expect([null, 0, 3, -2].map(teksOffset)).toEqual(["—", "hari H", "H+3", "H−2"]);
    expect(teksLahir({ jadwal: { jenis: "bulanan", tanggal: 25 }, lahirHMinus: 5 })).toBe("Setiap bulan, tanggal 25 · kartu lahir 5 hari sebelumnya");
    expect(teksLahir({ jadwal: null, lahirHMinus: 0 })).toBeNull();
    expect(teksBerikutnya({ periode: "2026-12-25", lahirPada: "2026-12-20" })).toBe("Berikutnya lahir 20 Des 2026 untuk 25 Des 2026");
    expect(teksBerikutnya({ periode: "2026-12-25", lahirPada: "2026-12-25" })).toBe("Berikutnya lahir 25 Des 2026");
  });

  it("§9: every role reads the list, pj and anggota run a paket, only the pj makes a cetakan", () => {
    const page = (peran: Peran, status: "aktif" | "arsip" = "aktif") => renderToStaticMarkup(<CetakanPage ruangId={ID} preview={{ ruang: ruang(peran, status), daftar: daftar(peran) }} />);
    const pj = page("pj");
    expect(pj).toContain("Buat cetakan");
    // One button: the active paket. Not the switched-off paket, never the tugas berulang.
    expect(count(pj, "Jalankan sekarang</button>")).toBe(1);
    expect(pj).toContain("Nonaktif</span>");
    expect(pj).toContain("Berikutnya lahir 20 Des 2026 untuk 25 Des 2026");
    expect(pj).toContain('href="?cetakan=b1"');
    const anggota = page("anggota");
    expect(anggota).not.toContain("Buat cetakan");
    expect(count(anggota, "Jalankan sekarang</button>")).toBe(1);
    const peninjau = page("peninjau");
    expect(peninjau).toContain("Laporan bulanan");
    expect(peninjau).not.toContain("Jalankan sekarang");
    expect(peninjau).not.toContain("Buat cetakan");
    // An archived room shows its cetakan but offers nothing to press.
    const arsip = page("pj", "arsip");
    expect(arsip).toContain("Ruang ini diarsipkan");
    expect(arsip).not.toContain("Jalankan sekarang");
    expect(arsip).not.toContain("Buat cetakan");
  });

  it("§8: an empty list names the first step, and the board links to the page", () => {
    const kosong = (peran: Peran) => renderToStaticMarkup(<CetakanPage ruangId={ID} preview={{ ruang: ruang(peran), daftar: { ...daftar(peran), items: [] } }} />);
    expect(kosong("pj")).toContain("pilih beberapa kartu yang baru selesai, lalu tekan Jadikan paket");
    expect(kosong("anggota")).toContain("Penanggung jawab ruang bisa membuat paket tugas");
    expect(kosong("anggota")).not.toContain("Buat cetakan");
    expect(renderToStaticMarkup(<PapanPage papanId={ID} preview={board("peninjau")} />)).toContain(`href="/ruang/${ID}/cetakan"`);
  });

  it("shows one cetakan with what will not come along, and its actions by role", () => {
    const view = (peran: Peran, jadwal: CetakanDetail["jadwal"] = null) => renderToStaticMarkup(
      <Rincian id="p1" ruang={ruang(peran)} batas={{ kartu: 20, butir: 20 }} versi={0} kotor={{ current: false }} onClose={noop} onChanged={noop} onJalankan={noop} preview={detail(peran, jadwal)} />,
    );
    const pj = view("pj");
    expect(pj).toContain("Tenggat H+3");
    expect(pj).toContain("Kepala Bidang sudah bukan anggota ruang dan dilewati saat kartu lahir.");
    expect(pj).toContain("Kartu lahir di kolom terbuka pertama papan itu.");
    expect(pj).toContain("Belum pernah dijalankan.");
    for (const action of ["Jalankan sekarang", "Sunting</button>", "Nonaktifkan</button>"]) expect(pj).toContain(action);
    const anggota = view("anggota");
    expect(anggota).toContain("Jalankan sekarang");
    expect(anggota).not.toContain("Sunting</button>");
    expect(anggota).not.toContain("Nonaktifkan");
    const peninjau = view("peninjau");
    expect(peninjau).toContain("Susun jadwal");
    expect(peninjau).not.toContain("Jalankan sekarang");
    // A tugas berulang is never run with the button (§6.3), not even by the pj.
    const berulang = view("pj", { jenis: "bulanan", tanggal: 25, sejak: "2026-09-01" });
    expect(berulang).not.toContain("Jalankan sekarang");
    expect(berulang).toContain("Berikutnya lahir 20 Des 2026 untuk 25 Des 2026");
  });

  it("repairs what can no longer be saved when a cetakan is opened for editing, and sends a clean body", () => {
    const papan = board("pj");
    const { draf, catatan } = drafDari(detail("pj", { jenis: "bulanan", tanggal: 25, sejak: "2026-09-01" }), [papan]);
    // The assignee who left is dropped; the card whose column is gone moves to the first open column.
    expect(draf.kartu[0]!.orang).toEqual([KEPALA.id]);
    expect(draf.kartu[1]!.kolomId).toBe("k1");
    expect(catatan).toHaveLength(2);
    expect(draf).toMatchObject({ jenis: "bulanan", tanggal: 25, lahirHMinus: 5 });

    const body = badanDari({ ...draf, nama: "  Laporan  ", lahirHMinus: 40 });
    // No `sejak` (the server owns it), n capped below the monthly interval, the nameless butir dropped.
    expect(body.jadwal).toEqual({ jenis: "bulanan", tanggal: 25 });
    expect(body.lahir_h_minus).toBe(27);
    expect(body.nama).toBe("Laporan");
    expect(body.kartu[0]!.ceklis).toEqual([{ nama: "Berkas", butir: [{ nama: "SK", offset_hari: -1 }] }]);
    expect(badanDari({ ...draf, jenis: "paket" })).toMatchObject({ jadwal: null, lahir_h_minus: 0 });

    const batas = { kartu: 20, butir: 20 };
    expect(periksaDraf(drafKosong(), batas)).toBe("Isi nama cetakan.");
    expect(periksaDraf({ ...drafKosong(), nama: "X" }, batas)).toBe("Tambahkan sedikitnya satu kartu.");
    const baru = kartuKosong(papan);
    expect(baru.kolomId).toBe("k1");
    expect(periksaDraf({ ...drafKosong(), nama: "X", kartu: [baru] }, batas)).toBe("Kartu 1: Isi judul kartu.");
    expect(periksaDraf({ ...drafKosong(), nama: "X", kartu: [{ ...baru, judul: "A", mulai: 3, tenggat: 1 }] }, batas)).toBe("Kartu 1: Hari mulai tidak boleh sesudah hari tenggat.");
    expect(periksaDraf({ ...drafKosong(), nama: "X", kartu: [{ ...baru, judul: "A", tenggat: 0 }] }, batas)).toBeNull();
  });

  it("§6.4: only the pj of the board's room gets Jadikan paket in the bulk bar", () => {
    const bar = (papan?: Papan) => renderToStaticMarkup(<BilahMassal kartu={["c1"]} {...(papan ? { papan } : {})} onSelesai={noop} onBatal={noop} />);
    expect(bar(board("pj"))).toContain('aria-label="Jadikan paket tugas"');
    expect(bar(board("anggota"))).not.toContain("Jadikan paket");
    // Tugas Saya spans rooms: no board, so no paket either.
    expect(bar()).not.toContain("Jadikan paket");
  });
});
