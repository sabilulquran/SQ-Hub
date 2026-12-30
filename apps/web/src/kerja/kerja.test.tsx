import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { Apresiasi, Permintaan, PermintaanRingkas, PintuTerbuka, CetakanDetail, DaftarIndikator, IndikatorRingkas, DaftarPersetujuan, DaftarProgram, DaftarVersi, VersiDetail, DaftarTampilan, DaftarCetakan, DaftarPengumuman, KartuDetail, KartuRingkas, KatalogDimensi, Papan, PembacaPengumuman, ProgramDetail, RuangDetail } from "@/kerja/api";
import { TombolApresiasi } from "@/kerja/Apresiasi";
import { BilahTampilan } from "@/kerja/Tampilan";
import { Rincian } from "@/kerja/CetakanDialog";
import { badanDari, drafDari, drafKosong, kartuKosong, periksaDraf, periksaKartu, teksBerikutnya, teksLahir } from "@/kerja/cetakanDraf";
import { CetakanPage } from "@/kerja/CetakanPage";
import { bacaAngka, formatBulan, formatPeriode, formatRupiah, formatTanggal, fromWibInput, samaPenyaring, teksJadwal, teksOffset, teksPemberi, toWibInput } from "@/kerja/format";
import { IndikatorPanel } from "@/kerja/IndikatorPanel";
import { AjukanPage, PermintaanListPage, PermintaanPage } from "@/kerja/PermintaanPages";
import { KalenderPage } from "@/kerja/KalenderPage";
import { gantiBulan, geserKeHari, hariDalamPekan, kartuPadaHari, pekanDari, periode, rentangKartu, susunBatang, tambahHari, type Hari } from "@/kerja/kalender";
import { KartuPanel } from "@/kerja/KartuPanel";
import { KerjaAppView } from "@/kerja/KerjaApp";
import { BilahMassal } from "@/kerja/massal";
import { PapanPage } from "@/kerja/PapanPage";
import { PembacaDialog, PengumumanPage } from "@/kerja/PengumumanPage";
import { isKerjaHost, resolveKerjaRoute } from "@/kerja/routes";
import { PreferensiPage } from "@/kerja/PreferensiPage";
import { ProgramDetailPage, ProgramListPage } from "@/kerja/ProgramPage";
import { KerjaShell } from "@/kerja/KerjaShell";
import { PersetujuanPage, VersiPage, VersiPanel } from "@/kerja/VersiPage";
import { CardRows } from "@/kerja/RuangPages";
import { BelumPunyaRuang, RuangListPage, TugasPage } from "@/kerja/TugasPage";
import { primaryButton, secondaryButton } from "@/kerja/ui";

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
    expect(resolveKerjaRoute(`/ruang/${ID}/pengumuman`)).toEqual({ name: "pengumuman", ruangId: ID });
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

describe("menu akun dan peluncur di semua keadaan Kerja (sq-core-app-shell.md)", () => {
  const sesi = { displayName: "Pegawai Contoh", username: "sysadmin" };

  it("menampilkan menu akun saat memeriksa akses, bukan hanya saat sesi sah", () => {
    const html = renderToStaticMarkup(<KerjaAppView state={{ status: "loading" }} route={{ name: "tugas" }} sesi={sesi} onLogout={() => undefined} />);
    expect(html).toContain("Memeriksa akses Kerja");
    expect(html).toContain('aria-label="Menu akun Pegawai Contoh"');
    expect(html).toContain('aria-label="Buka peluncur aplikasi"');
  });

  it("menyebut akun yang ditolak dan cara pindah akun, tanpa menampilkan NIK atau NIP", () => {
    const html = renderToStaticMarkup(
      <KerjaAppView state={{ status: "forbidden", code: "kerja_access_denied", message: "" }} route={{ name: "tugas" }} sesi={sesi} onLogout={() => undefined} />,
    );
    expect(html).toContain("Anda belum punya akses aplikasi Kerja");
    expect(html).toContain("Anda masuk sebagai Pegawai Contoh (sysadmin)");
    expect(html).toContain("keluar lewat menu akun di kanan atas");
    // The refusal screen is also where someone must be able to leave the account.
    expect(html).toContain('aria-label="Menu akun Pegawai Contoh"');
    expect(html).not.toMatch(/\b\d{16}\b/);
  });

  it("tanpa sesi sama sekali: peluncur tetap ada, menu akun tidak dipaksakan", () => {
    const html = renderToStaticMarkup(<KerjaAppView state={{ status: "loading" }} route={{ name: "tugas" }} sesi={null} />);
    expect(html).toContain('aria-label="Buka peluncur aplikasi"');
    expect(html).not.toContain("aria-label=\"Menu akun");
  });
});

describe("Kerja shell and pages", () => {
  it("shows the Kerja lockup without the SQ abbreviation, and Pengelola only to kerja_admin", () => {
    const ready = { status: "ready" as const, context: { displayName: "Kepala SMPIT", orang: { id: KEPALA.id, nama: KEPALA.nama }, directoryTersedia: true, waTersedia: false, pengelola: false } };
    const html = renderToStaticMarkup(<KerjaAppView state={ready} route={{ name: "not-found" }} />);
    expect(html).toContain(">Kerja</p>");
    expect(html).not.toContain("Kerja SQ");
    expect(html).toContain('href="/ruang"');
    expect(html).not.toContain('href="/pengelola"');
    const admin = renderToStaticMarkup(<KerjaAppView state={{ ...ready, context: { ...ready.context, pengelola: true } }} route={{ name: "not-found" }} />);
    expect(admin).toContain('href="/pengelola"');
  });

  it("KERJA-DESIGN-001 L2: the board card leads with a date tile and keeps its accessible name", () => {
    const html = renderToStaticMarkup(<PapanPage papanId={ID} preview={board("pj")} />);
    // The tile says month and day; the footer keeps the clock, which a tile cannot show.
    expect(html).toContain('aria-label="Tenggat');
    expect(html).not.toContain("Lewat 9 Des");
    // §8: the card's own accessible name is still only its title.
    expect(html).toContain('aria-label="Susun jadwal ujian"');
  });

  it("KERJA-DESIGN-001 L3: the checklist bar gives way to the counter, which keeps its name", () => {
    const html = renderToStaticMarkup(<PapanPage papanId={ID} preview={board("pj")} />);
    expect(html).not.toContain('<div class="h-full rounded-full bg-brand-primary"');
    expect(html).toContain('aria-label="Ceklis 1 dari 3"');
    expect(html).toContain("1/3");
  });

  it("KERJA-DESIGN-001 L1: every screen head carries the tasks accent icon, and no button changes colour", () => {
    const html = renderToStaticMarkup(<TugasPage preview={{ ruang: [], items: [] }} />);
    expect(html).toContain("bg-cat-task-soft text-cat-task");
    // Desain C rule 1: action buttons stay teal. The accent is for icons, labels and markers.
    expect(primaryButton).not.toContain("cat-task");
    expect(secondaryButton).not.toContain("cat-task");
  });

  it("explains a refusal and a missing Directory person instead of showing empty pages", () => {
    expect(renderToStaticMarkup(<KerjaAppView state={{ status: "forbidden", code: "kerja_access_denied", message: "" }} route={{ name: "tugas" }} />)).toContain("Anda belum punya akses aplikasi Kerja");
    const html = renderToStaticMarkup(<KerjaAppView state={{ status: "ready", context: { displayName: "X", orang: null, directoryTersedia: true, waTersedia: false, pengelola: false } }} route={{ name: "tugas" }} />);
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
    // HUB-IMPL-030: dengan ruang, nasihatnya "buat kartu pertama"; tanpa ruang, penjelasan apa itu Kerja.
    const adaRuang = renderToStaticMarkup(<TugasPage preview={{ ruang: [{ id: "r", nama: "Ruang HCM" }], items: [] }} />);
    expect(adaRuang).toContain("buat kartu pertama");
    const tanpaRuang = renderToStaticMarkup(<TugasPage preview={{ ruang: [], items: [] }} />);
    expect(tanpaRuang).toContain("Anda belum ada di ruang mana pun");
    expect(tanpaRuang).not.toContain("buat kartu pertama");
    expect(renderToStaticMarkup(<RuangListPage preview={{ items: [] }} />)).toContain("Anda belum ada di ruang mana pun");
  });

  it("menawarkan pintu permintaan hanya bila ada yang terbuka", () => {
    const tanpa = renderToStaticMarkup(<BelumPunyaRuang preview={{ pintu: [] }} />);
    expect(tanpa).not.toContain("Ajukan permintaan ke unit lain");
    const ada = renderToStaticMarkup(
      <BelumPunyaRuang preview={{ pintu: [{ id: "p", nama: "Perbaikan sarana", ruangNama: "Umum", keterangan: null, isian: [] } as never] }} />,
    );
    expect(ada).toContain("Ajukan permintaan ke unit lain");
    expect(ada).toContain("/ajukan");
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
        orang: [{ ...KEPALA, anggota: true }, { ...KABID, anggota: false }], penugasan: null, label: [{ id: "l1", nama: "Penting", warna: "merah" }], ceklis: [{ nama: "Berkas", butir: [{ nama: "SK", offsetHari: -1 }, { nama: "", offsetHari: null }] }] },
      { id: "k-b", papan: { id: ID, nama: "Papan kerja" }, kolom: { id: "hilang", nama: "Menunggu", tersedia: false }, judul: "Cetak soal", uraian: "", mulaiOffsetHari: null, tenggatOffsetHari: null, orang: [], penugasan: null, label: [], ceklis: [] },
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
    // KERJA-IMPL-005 §3: a tugas berulang is about no one.
    const subjek = { ...baru, judul: "A", penugasan: { jenis: "SUBJECT_MANAGER" as const, ref: null, nama: "Atasan" } };
    expect(periksaDraf({ ...drafKosong(), nama: "X", kartu: [subjek] }, batas)).toBeNull();
    expect(periksaDraf({ ...drafKosong(), nama: "X", jenis: "harian", kartu: [subjek] }, batas))
      .toBe("Kartu 1: tugas berulang tidak punya orang yang bersangkutan. Pilih penugasan lain.");
  });

  it("KERJA-IMPL-005: shows each card's role rule and each run's day H, drops a gone seat when editing, and sends the rule", () => {
    const SEAT = "hcis:org-position:00000000-0000-4000-a000-000000000003";
    const berperan = detail("pj");
    berperan.kartu = [
      { ...berperan.kartu[0]!, penugasan: { jenis: "POSITION", ref: SEAT, label: "Pemegang jabatan", nama: "Staf Tata Usaha", tersedia: true } },
      { ...berperan.kartu[1]!, penugasan: { jenis: "UNIT", ref: "hcis:org-node:00000000-0000-4000-8000-000000000002", label: "Pimpinan unit", nama: "PKBM", tersedia: false } },
    ];
    berperan.jalan = [{ pada: "2026-11-20T02:00:00Z", oleh: KEPALA, periode: null, kartuDibuat: 2, tanggalAcuan: "2026-12-01", subjek: KABID }];
    const html = renderToStaticMarkup(
      <Rincian id="p1" ruang={ruang("pj")} batas={{ kartu: 20, butir: 20 }} versi={0} kotor={{ current: false }} onClose={noop} onChanged={noop} onJalankan={noop} preview={berperan} />,
    );
    expect(html).toContain("Menurut peran: Pemegang jabatan, Staf Tata Usaha");
    expect(html).toContain("Unit ini sudah tidak aktif di Direktori Organisasi.");
    expect(html).toContain("Hari H 1 Des 2026");
    expect(html).toContain(`tentang ${KABID.nama}`);

    const { draf, catatan } = drafDari(berperan, [board("pj")]);
    expect(draf.kartu[0]!.penugasan).toEqual({ jenis: "POSITION", ref: SEAT, nama: "Staf Tata Usaha" });
    expect(draf.kartu[1]!.penugasan).toBeNull();
    expect(catatan).toContain("1 penugasan menurut peran menunjuk jabatan atau unit yang sudah tidak aktif dan dilepas dari cetakan ini saat disimpan.");
    const body = badanDari({ ...draf, kartu: [draf.kartu[0]!, { ...draf.kartu[1]!, penugasan: { jenis: "SUBJECT_MANAGER", ref: null, nama: "" } }] });
    expect(body.kartu.map((kartu) => kartu.penugasan)).toEqual([{ jenis: "POSITION", ref: SEAT }, { jenis: "SUBJECT_MANAGER" }]);
    // A seat rule needs its seat before the card can be used.
    expect(periksaKartu({ ...draf.kartu[0]!, penugasan: { jenis: "POSITION", ref: null, nama: "" } }, 20)).toBe("Pilih jabatan untuk penugasan menurut peran.");
    expect(periksaKartu({ ...draf.kartu[0]!, penugasan: { jenis: "UNIT", ref: null, nama: "" } }, 20)).toBe("Pilih unit untuk penugasan menurut peran.");
  });

  it("§6.4: only the pj of the board's room gets Jadikan paket in the bulk bar", () => {
    const bar = (papan?: Papan) => renderToStaticMarkup(<BilahMassal kartu={["c1"]} {...(papan ? { papan } : {})} onSelesai={noop} onBatal={noop} />);
    expect(bar(board("pj"))).toContain('aria-label="Jadikan paket tugas"');
    expect(bar(board("anggota"))).not.toContain("Jadikan paket");
    // Tugas Saya spans rooms: no board, so no paket either.
    expect(bar()).not.toContain("Jadikan paket");
  });
});

describe("Pengumuman dan penanda terbaca (KERJA-IMPL-002 §19, §8, §9)", () => {
  type Peran = "pj" | "anggota" | "peninjau";
  const ruang = (peranSaya: Peran, status: "aktif" | "arsip" = "aktif"): RuangDetail => ({
    id: ID, jenis: "tetap", nama: "SMPIT", unit: null, status, berakhirPada: null, peranSaya, papan: [{ id: ID, nama: "Papan kerja" }],
    anggota: [{ ...KEPALA, peran: "pj" }, { ...KABID, peran: "peninjau" }], kuota: { terpakai: 0, batas: 1 },
  });
  const daftar = (peranSaya: Peran, berikutnya: string | null = null): DaftarPengumuman => ({
    peranSaya, anggota: 4, berikutnya,
    items: [
      { id: "u2", penulis: KEPALA, isi: "<p>Ralat: rapat <strong>Selasa</strong></p>", dibuatPada: "2026-12-02T02:00:00Z", dibaca: 1, dibacaSaya: false },
      { id: "u1", penulis: KEPALA, isi: "<p>Rapat Senin</p>", dibuatPada: "2026-12-01T02:00:00Z", dibaca: 3, dibacaSaya: true },
    ],
  });
  const page = (peran: Peran, status: "aktif" | "arsip" = "aktif", data = daftar(peran)) => renderToStaticMarkup(<PengumumanPage ruangId={ID} preview={{ ruang: ruang(peran, status), daftar: data }} />);
  const count = (html: string, needle: string) => html.split(needle).length - 1;

  it("§9: every role reads, only the pj of an active room gets Tulis pengumuman", () => {
    const pj = page("pj");
    expect(pj).toContain("Tulis pengumuman");
    expect(pj).toContain("<strong>Selasa</strong>");
    expect(pj).toContain(`href="/papan/${ID}"`);
    for (const peran of ["anggota", "peninjau"] as const) {
      const html = page(peran);
      expect(html).toContain("Rapat Senin");
      expect(html).not.toContain("Tulis pengumuman");
    }
    const arsip = page("pj", "arsip");
    expect(arsip).toContain("Ruang ini diarsipkan");
    expect(arsip).toContain("Rapat Senin");
    expect(arsip).not.toContain("Tulis pengumuman");
  });

  it("§19.2: marks what the reader has not read as Baru and says how many of the room have read each", () => {
    const html = page("anggota");
    expect(count(html, ">Baru</span>")).toBe(1);
    expect(html).toContain("Dibaca 1 dari 4");
    expect(html).toContain("Dibaca 3 dari 4");
    // A reader who has left the room since is never shown as more than the room holds.
    const lebih = page("anggota", "aktif", { ...daftar("anggota"), anggota: 2 });
    expect(lebih).toContain("Dibaca 2 dari 2");
    expect(lebih).not.toContain("Dibaca 3 dari 2");
    expect(html).not.toContain("Muat yang lebih lama");
    expect(page("anggota", "aktif", daftar("anggota", "u1"))).toContain("Muat yang lebih lama");
  });

  it("§8: an empty list tells the pj what to write and tells the others who writes", () => {
    const kosong = (peran: Peran, status: "aktif" | "arsip" = "aktif") => page(peran, status, { ...daftar(peran), items: [] });
    expect(kosong("pj")).toContain("Tulis kabar yang perlu diketahui seluruh anggota ruang");
    expect(count(kosong("pj"), "Tulis pengumuman</button>")).toBe(2);
    expect(kosong("anggota")).toContain("Penanggung jawab ruang menulis pengumuman di sini.");
    expect(kosong("anggota")).not.toContain("Tulis pengumuman");
    expect(kosong("pj", "arsip")).not.toContain("Tulis pengumuman");
  });

  it("§19.2: the readers pop-up lists who has read, with role and time, and who has not", () => {
    const pembaca: PembacaPengumuman = {
      sudah: [{ ...KEPALA, peran: "pj", pada: "2026-12-01T02:00:00Z" }],
      belum: [{ ...KABID, peran: "peninjau" }, { ...person(2, "Wakasek"), peran: "anggota" }],
    };
    const html = renderToStaticMarkup(<PembacaDialog pengumumanId="u1" preview={pembaca} />);
    expect(html).toContain("Dibaca 1 dari 3");
    expect(html.indexOf("Sudah membaca")).toBeLessThan(html.indexOf("Kepala SMPIT"));
    expect(html.indexOf("Kepala SMPIT")).toBeLessThan(html.indexOf("Belum membaca"));
    expect(html.indexOf("Belum membaca")).toBeLessThan(html.indexOf("Kepala Bidang"));
    expect(html).toContain("1 Des 2026");
    const semua = renderToStaticMarkup(<PembacaDialog pengumumanId="u1" preview={{ sudah: pembaca.sudah, belum: [] }} />);
    expect(semua).toContain("Semua anggota ruang sudah membaca.");
    const belum = renderToStaticMarkup(<PembacaDialog pengumumanId="u1" preview={{ sudah: [], belum: pembaca.belum }} />);
    expect(belum).toContain("Belum ada yang membaca.");
  });

  it("§8: the board and the room list say how many pengumuman are unread, and say nothing at zero", () => {
    const papan = (baru?: number) => renderToStaticMarkup(<PapanPage papanId={ID} preview={{ ...board("peninjau"), ruang: { ...board("peninjau").ruang, ...(baru === undefined ? {} : { pengumumanBaru: baru }) } }} />);
    expect(papan(2)).toContain(`href="/ruang/${ID}/pengumuman"`);
    expect(papan(2)).toContain(", 2 belum dibaca");
    expect(papan(0)).toContain(`href="/ruang/${ID}/pengumuman"`);
    expect(papan(0)).not.toContain("belum dibaca");
    // An API that does not send the count yet is read as none.
    expect(papan()).not.toContain("belum dibaca");

    const tile = (baru: number) => renderToStaticMarkup(<RuangListPage preview={{ items: [{ id: ID, jenis: "tetap", nama: "SMPIT", status: "aktif", berakhirPada: null, akanBerakhir: false, peran: "anggota", kartuTerbuka: 3, kartuLewatTenggat: 0, pengumumanBaru: baru }] }} />);
    expect(tile(1)).toContain("1 pengumuman baru");
    expect(tile(0)).not.toContain("pengumuman baru");
  });

  it("§8 Kartu: Dibaca oleh names who opened the card, to every role", () => {
    const panel = (peran: "pj" | "peninjau", dibaca?: Array<typeof KEPALA & { pada: string }>) => renderToStaticMarkup(
      <KartuPanel kartuId="c1" preview={{ detail: detail(peran), papan: board(peran), ...(dibaca ? { dibaca } : {}) }} />,
    );
    const dibaca = [{ ...KEPALA, pada: "2026-12-01T02:00:00Z" }, { ...KABID, pada: "2026-12-02T02:00:00Z" }];
    for (const peran of ["pj", "peninjau"] as const) {
      const html = panel(peran, dibaca);
      expect(html).toContain("Dibaca oleh");
      expect(html).toContain("Kepala SMPIT, Kepala Bidang");
      expect(html).toContain("Lihat nama dan waktu");
    }
    expect(panel("pj")).toContain("Belum ada yang membuka kartu ini");
  });
});

describe("Tampilan tersimpan (KERJA-IMPL-002 §21, §8)", () => {
  const daftar = (items: DaftarTampilan["items"], batas = 20): DaftarTampilan => ({ items, batas });
  const TUGAS = daftar([
    { id: "t1", nama: "Lewat tenggat saja", penyaring: { status: "terbuka" }, tersedia: true },
    { id: "t2", nama: "Semua di SMPIT", penyaring: { ruang: ID, status: "semua" }, tersedia: true },
    { id: "t3", nama: "Ruang lama", penyaring: { ruang: "hilang", status: "terbuka" }, tersedia: false },
  ]);
  const bilah = (data: DaftarTampilan, penyaring: Record<string, string>) =>
    renderToStaticMarkup(<BilahTampilan basis="" penyaring={penyaring as never} onPakai={() => undefined} preview={data} />);

  it("§21.1: draws the saved filters and marks the one on screen now", () => {
    const html = bilah(TUGAS, { status: "terbuka" });
    expect(html).toContain("Lewat tenggat saja");
    expect(html).toContain("Semua di SMPIT");
    expect(html).toContain("Simpan tampilan");
    expect(html).toContain("Atur");
    // Exactly one chip is pressed: the one whose filter is the filter on screen.
    expect(html.split('aria-pressed="true"').length - 1).toBe(1);
    expect(bilah(TUGAS, { ruang: ID, status: "semua" }).split('aria-pressed="true"').length - 1).toBe(1);
    // A filter nobody saved marks none, and never the stale one.
    expect(bilah(TUGAS, { status: "selesai" })).not.toContain('aria-pressed="true"');
    expect(bilah(daftar([TUGAS.items[2]!]), { ruang: "hilang", status: "terbuka" })).not.toContain('aria-pressed="true"');
  });

  it("§21.2: says which tampilan needs its filter saved again", () => {
    expect(bilah(TUGAS, { status: "terbuka" })).toContain("(perlu diperbarui)");
    expect(bilah(daftar(TUGAS.items.slice(0, 2)), { status: "terbuka" })).not.toContain("(perlu diperbarui)");
  });

  it("§21.3: stops at the cap and says how to make room", () => {
    const penuh = daftar(Array.from({ length: 3 }, (_, n) => ({ id: `p${n}`, nama: `Tampilan ${n}`, penyaring: { status: "semua" as const }, tersedia: true })), 3);
    const html = bilah(penuh, { status: "terbuka" });
    expect(html).toContain("Sudah ada 3 tampilan di sini");
    expect(html).toMatch(/Simpan tampilan[\s\S]{0,40}?<\/button>/);
    expect(html.split("disabled").length - 1).toBeGreaterThan(0);
    expect(bilah(TUGAS, { status: "terbuka" })).not.toContain("Sudah ada");
  });

  it("§8: an empty bar still offers to save, and nothing else", () => {
    const html = bilah(daftar([]), { status: "terbuka" });
    expect(html).toContain("Simpan tampilan");
    expect(html).not.toContain("Atur");
    expect(html).not.toContain("aria-pressed");
  });

  it("§21: two filters are the same when every key matches", () => {
    expect(samaPenyaring({ status: "terbuka" }, { status: "terbuka" })).toBe(true);
    expect(samaPenyaring({ status: "terbuka" }, { status: "terbuka", ruang: ID })).toBe(false);
    expect(samaPenyaring({ papan: ID, label: "l1" }, { papan: ID, label: "l1" })).toBe(true);
    expect(samaPenyaring({ papan: ID, label: "l1" }, { papan: ID, label: "l2" })).toBe(false);
    expect(samaPenyaring({ papan: ID }, { papan: ID })).toBe(true);
  });

  it("§8: Tugas Saya and the board carry the bar above their list", () => {
    const tugas = renderToStaticMarkup(<TugasPage preview={{ items: [], ruang: [{ id: ID, nama: "SMPIT" }] }} tampilan={TUGAS} />);
    expect(tugas).toContain("Lewat tenggat saja");
    expect(tugas.indexOf("Lewat tenggat saja")).toBeLessThan(tugas.indexOf("Tidak ada tugas yang menunggu Anda"));
    const papan = renderToStaticMarkup(<PapanPage papanId={ID} preview={board("anggota")} tampilan={daftar([
      { id: "r1", nama: "Yang penting", penyaring: { papan: ID, label: "l1" }, tersedia: true },
    ])} />);
    expect(papan).toContain("Yang penting");
    expect(papan.indexOf("Yang penting")).toBeLessThan(papan.indexOf("Saring label"));
  });
});

describe("Apresiasi (KERJA-IMPL-002 §20, §8, §9)", () => {
  const WAKA = person(2, "Wakasek");
  const TU = person(3, "Operator TU");
  const nilai = (pemberi: Array<typeof KEPALA>, extra: Partial<Apresiasi> = {}): Apresiasi => ({ jumlah: pemberi.length, olehSaya: false, bisaSaya: true, pemberi, ...extra });
  const tombol = (value: Apresiasi | undefined, ringkas = false) => renderToStaticMarkup(<TombolApresiasi jenis="komentar" id="k1" nilai={value} untuk="Wakasek" ringkas={ringkas} />);

  it("says who gave in a sentence, with the viewer first", () => {
    expect(teksPemberi(nilai([]), KEPALA.id)).toBe("");
    expect(teksPemberi(nilai([WAKA]), KEPALA.id)).toBe("Wakasek");
    expect(teksPemberi(nilai([WAKA, TU]), KEPALA.id)).toBe("Wakasek dan Operator TU");
    expect(teksPemberi(nilai([WAKA, TU, KABID]), KEPALA.id)).toBe("Wakasek dan 2 lainnya");
    expect(teksPemberi(nilai([WAKA, KEPALA], { olehSaya: true }), KEPALA.id)).toBe("Anda dan Wakasek");
    expect(teksPemberi(nilai([KEPALA], { olehSaya: true }), KEPALA.id)).toBe("Anda");
    // Without knowing who the viewer is, the names stand as they are.
    expect(teksPemberi(nilai([WAKA, KEPALA], { olehSaya: true }), null)).toBe("Wakasek dan Kepala SMPIT");
  });

  it("§20.1: offers the button to who may give, names the receiver, and shows it pressed once given", () => {
    const belum = tombol(nilai([]));
    expect(belum).toContain('aria-pressed="false"');
    expect(belum).toContain('aria-label="Beri apresiasi untuk Wakasek"');
    expect(belum).not.toContain("dari ");
    const sudah = tombol(nilai([TU, KEPALA], { olehSaya: true }));
    expect(sudah).toContain('aria-pressed="true"');
    expect(sudah).toContain('aria-label="Tarik apresiasi Anda"');
    expect(sudah).toContain('<span class="tabular-nums">2</span>');
    expect(sudah).toContain("dari Operator TU dan Kepala SMPIT");
  });

  it("§9, §20.2: shows a count without a button to who may not give, and nothing when there is nothing", () => {
    const baca = tombol(nilai([WAKA], { bisaSaya: false }));
    expect(baca).not.toContain("<button");
    expect(baca).toContain('<span class="tabular-nums">1</span>');
    expect(baca).toContain("dari Wakasek");
    expect(tombol(nilai([], { bisaSaya: false }))).toBe("");
    expect(tombol(undefined)).toBe("");
    // The row form keeps the count and the names for a screen reader, without the word.
    const ringkas = tombol(nilai([WAKA]), true);
    expect(ringkas).not.toContain("<span>Apresiasi</span>");
    expect(ringkas).toContain('<span class="sr-only">dari Wakasek</span>');
    expect(ringkas).toContain('title="Beri apresiasi untuk Wakasek"');
  });

  it("§8: the card names who its apresiasi is for, and carries it on comments, attachments and pengumuman", () => {
    const kartu = (peran: "pj" | "peninjau", bisaSaya: boolean, pemberi: Array<typeof KEPALA> = []) => renderToStaticMarkup(<KartuPanel kartuId="c1" preview={{ papan: board(peran), detail: {
      ...detail(peran), apresiasi: nilai(pemberi, { bisaSaya }),
      komentar: [{ id: "m1", penulis: WAKA, isi: "<p>Siap</p>", dihapus: false, dibuatPada: "2026-12-01T02:00:00Z", disuntingPada: null, milikSaya: false, untukPengaju: false, apresiasi: nilai([TU], { bisaSaya }), balasan: [] }],
      lampiran: [{ id: "f1", nama: "jadwal.pdf", mime: "application/pdf", ukuran: 1000, diunggahOleh: TU, diunggahPada: "2026-12-01T02:00:00Z", diArsip: false, untukPengaju: false, apresiasi: nilai([], { bisaSaya }) }],
    } }} />);
    const pj = kartu("pj", true);
    expect(pj).toContain("Untuk Kepala SMPIT");
    expect(pj).toContain('aria-label="Beri apresiasi untuk Kepala SMPIT"');
    expect(pj).toContain('aria-label="Beri apresiasi untuk Wakasek"');
    expect(pj).toContain('title="Beri apresiasi untuk Operator TU"');
    // A peninjau sees what was given, and no section for a card nobody has appreciated.
    const peninjau = kartu("peninjau", false);
    expect(peninjau).not.toContain("Untuk Kepala SMPIT");
    expect(peninjau).not.toContain("Beri apresiasi");
    expect(peninjau).toContain("dari Operator TU");
    expect(kartu("peninjau", false, [WAKA])).toContain("Untuk Kepala SMPIT");
    // A card from an API that does not send apresiasi yet draws none.
    expect(renderToStaticMarkup(<KartuPanel kartuId="c1" preview={{ detail: detail("pj"), papan: board("pj") }} />)).not.toContain("apresiasi");

    const ruang: RuangDetail = { id: ID, jenis: "tetap", nama: "SMPIT", unit: null, status: "aktif", berakhirPada: null, peranSaya: "anggota", papan: [{ id: ID, nama: "Papan kerja" }], anggota: [{ ...KEPALA, peran: "pj" }], kuota: { terpakai: 0, batas: 1 } };
    const halaman = renderToStaticMarkup(<PengumumanPage ruangId={ID} preview={{ ruang, daftar: { peranSaya: "anggota", anggota: 4, berikutnya: null, items: [
      { id: "u1", penulis: KEPALA, isi: "<p>Rapat Senin</p>", dibuatPada: "2026-12-01T02:00:00Z", dibaca: 3, dibacaSaya: true, apresiasi: nilai([WAKA]) },
    ] } }} />);
    expect(halaman).toContain('aria-label="Beri apresiasi untuk Kepala SMPIT"');
    expect(halaman).toContain("dari Wakasek");
  });
});

describe("Kalender (KERJA-IMPL-002 §22)", () => {
  const kartu = (id: string, judul: string, extra: Partial<KartuRingkas> = {}) => ({
    id, ruangId: ID, ruangNama: "SMPIT", papanId: ID, papanNama: "Papan kerja", kolomId: "k1", kolomNama: "Akan dikerjakan", judul,
    mulaiPada: null, tenggatPada: null, selesaiJenis: null, arsip: false, posisi: "1024", label: [], orang: [],
    ceklis: { selesai: 0, total: 0 }, komentar: 0, lampiran: 0, ...extra,
  } as KartuRingkas);

  // 31 December 23.30 WIB is 16.30 UTC: the card belongs to 31 December, not to 1 January.
  const MALAM = kartu("c-malam", "Laporan akhir tahun", { tenggatPada: "2026-12-31T16:30:00Z" });
  const PEKAN = kartu("c-pekan", "Pekan penilaian", { mulaiPada: "2026-12-07T01:00:00Z", tenggatPada: "2026-12-11T09:00:00Z" });
  const TUTUP = kartu("c-tutup", "Rapat wali kelas", { tenggatPada: "2026-12-10T09:00:00Z", selesaiJenis: "tuntas" });
  const TANPA = kartu("c-tanpa", "Tinjau anggaran unit");

  const papanKalender = (peranSaya: "pj" | "anggota" | "peninjau" = "pj"): Papan => ({
    ...board(peranSaya),
    kolom: [
      { id: "k1", nama: "Akan dikerjakan", kategori: "akan", menandaiSelesai: false, ditinjau: true, kartu: [MALAM, PEKAN, TANPA] },
      { id: "k2", nama: "Selesai", kategori: "selesai", menandaiSelesai: true, ditinjau: true, kartu: [TUTUP] },
    ],
  });
  const render = (papan: Papan, extra: { modeAwal?: "bulan" | "pekan" } = {}) =>
    renderToStaticMarkup(<KalenderPage papanId={ID} preview={papan} hariIni="2026-12-04" jangkarAwal="2026-12-04" {...extra} />);

  it("§22.1: the calendar is a page of the board, and both views carry the switch", () => {
    expect(resolveKerjaRoute(`/papan/${ID}/kalender`)).toEqual({ name: "kalender", papanId: ID });
    expect(resolveKerjaRoute(`/papan/${ID}/kalender/`)).toEqual({ name: "kalender", papanId: ID });
    expect(resolveKerjaRoute(`/papan/${ID}/kalendar`)).toEqual({ name: "not-found" });
    for (const html of [render(papanKalender()), renderToStaticMarkup(<PapanPage papanId={ID} preview={board("pj")} />)]) {
      expect(html).toContain(`href="/papan/${ID}/kalender"`);
      expect(html).toContain(`href="/papan/${ID}"`);
    }
  });

  it("§22.2: a deadline late at night stays on its own WIB day", () => {
    expect(rentangKartu(MALAM)).toEqual({ mulai: "2026-12-31", tenggat: "2026-12-31" });
    expect(kartuPadaHari([MALAM], "2026-12-31")).toHaveLength(1);
    expect(kartuPadaHari([MALAM], "2027-01-01")).toHaveLength(0);
    // The same day in the grid and in the phone agenda, which read the same helper.
    expect(renderToStaticMarkup(<KalenderPage papanId={ID} preview={papanKalender()} hariIni="2026-12-31" jangkarAwal="2026-12-31" />)).toContain("Laporan akhir tahun");
  });

  it("§22.2: a card with a start and a deadline covers every day between them", () => {
    expect(rentangKartu(PEKAN)).toEqual({ mulai: "2026-12-07", tenggat: "2026-12-11" });
    expect(kartuPadaHari([PEKAN], "2026-12-06")).toHaveLength(0);
    expect(kartuPadaHari([PEKAN], "2026-12-09")).toHaveLength(1);
    expect(kartuPadaHari([PEKAN], "2026-12-12")).toHaveLength(0);
    // One bar, five days wide, not the same card drawn five times.
    const batang = susunBatang([PEKAN], periode("2026-12-07", "pekan").hari);
    expect(batang).toHaveLength(1);
    expect(batang[0]).toMatchObject({ kolom: 1, panjang: 5, baris: 0, lanjut: false });
  });

  it("§22.2: cards without a deadline wait in Belum bertanggal, closed ones are hidden", () => {
    const html = render(papanKalender());
    expect(html).toContain("Belum bertanggal");
    expect(html).toContain("Tinjau anggaran unit");
    expect(html).not.toContain("Rapat wali kelas");
    expect(html).toContain("Tampilkan yang selesai");
  });

  it("§22.3: dropping a card keeps its hour, and an undated card lands at 17.00", () => {
    // 16.00 WIB on the 10th dropped on the 15th is still 16.00; a 23.30 card stays 23.30.
    expect(geserKeHari(TUTUP, "2026-12-15")).toEqual({ tenggat_pada: "2026-12-15T16:00:00+07:00" });
    expect(geserKeHari(MALAM, "2026-12-15")).toEqual({ tenggat_pada: "2026-12-15T23:30:00+07:00" });
    expect(geserKeHari(TANPA, "2026-12-15")).toEqual({ tenggat_pada: "2026-12-15T17:00:00+07:00" });
    // Dropping on the day it already has changes nothing, so no request goes out.
    expect(geserKeHari(MALAM, "2026-12-31")).toBeNull();
  });

  it("§22.3: a bar moves whole, so its start never ends up after its deadline", () => {
    const geser = geserKeHari(PEKAN, "2026-12-18");
    expect(geser).toEqual({ tenggat_pada: "2026-12-18T16:00:00+07:00", mulai_pada: "2026-12-14T08:00:00+07:00" });
    const mundur = geserKeHari(PEKAN, "2026-12-09");
    expect(mundur?.mulai_pada).toBe("2026-12-05T08:00:00+07:00");
    expect(rentangKartu({ mulaiPada: mundur!.mulai_pada!, tenggatPada: mundur!.tenggat_pada })).toEqual({ mulai: "2026-12-05", tenggat: "2026-12-09" });
  });

  it("§22.3: a card whose start and deadline share a day still moves whole", () => {
    // 08.00 to 17.00 WIB on the same day: a one-day bar, not a card with only a deadline.
    const sehari = kartu("c-sehari", "Rapat pagi", { mulaiPada: "2026-12-10T01:00:00Z", tenggatPada: "2026-12-10T10:00:00Z" });
    expect(rentangKartu(sehari)).toEqual({ mulai: "2026-12-10", tenggat: "2026-12-10" });
    // Backwards: leaving mulai on the 10th would put the start after the deadline and the API refuses.
    expect(geserKeHari(sehari, "2026-12-09")).toEqual({ tenggat_pada: "2026-12-09T17:00:00+07:00", mulai_pada: "2026-12-09T08:00:00+07:00" });
    // Forwards: the card stays one day long instead of silently stretching to six.
    expect(geserKeHari(sehari, "2026-12-15")).toEqual({ tenggat_pada: "2026-12-15T17:00:00+07:00", mulai_pada: "2026-12-15T08:00:00+07:00" });
  });

  it("§22.3: a card with a start but no deadline lands wholly on the day it is dropped on", () => {
    const mulaiSaja = kartu("c-mulai", "Siapkan rapor", { mulaiPada: "2026-12-20T02:00:00Z" });
    // The calendar places cards by deadline, so this one waits in Belum bertanggal.
    expect(rentangKartu(mulaiSaja)).toBeNull();
    expect(geserKeHari(mulaiSaja, "2026-12-15")).toEqual({ tenggat_pada: "2026-12-15T17:00:00+07:00", mulai_pada: "2026-12-15T09:00:00+07:00" });
    // A start past 17.00 pulls the deadline up to its own hour, so it is never before the start.
    const malam = kartu("c-jaga", "Jaga malam", { mulaiPada: "2026-12-20T11:00:00Z" });
    expect(geserKeHari(malam, "2026-12-15")).toEqual({ tenggat_pada: "2026-12-15T18:00:00+07:00", mulai_pada: "2026-12-15T18:00:00+07:00" });
  });

  it("§22.4: months and weeks survive the turn of the year and a 31st", () => {
    expect(gantiBulan("2026-12-04", 1)).toBe("2027-01-01");
    expect(gantiBulan("2027-01-04", -1)).toBe("2026-12-01");
    expect(gantiBulan("2026-01-31", 1)).toBe("2026-02-01");
    expect(gantiBulan("2026-03-31", -1)).toBe("2026-02-01");
    // A week across New Year names both years, so the left date is not read as the year on the right.
    expect(periode("2025-12-31", "pekan").judul).toBe("29 Desember 2025 – 4 Januari 2026");
    expect(periode("2026-12-31", "pekan").judul).toBe("28 Desember 2026 – 3 Januari 2027");
  });

  it("§22.4: a peninjau can still open a card; only dragging is withheld", () => {
    const html = render(papanKalender("peninjau"));
    expect(html).toContain('role="button"');
    expect(html).toContain("Laporan akhir tahun");
    expect(html).not.toContain("Geser kartu ke sebuah tanggal");
  });

  it("§22.4: the grid runs in whole weeks from Monday, and names its period", () => {
    const bulan = periode("2026-12-04", "bulan");
    expect(bulan.judul).toBe("Desember 2026");
    expect(bulan.hari[0]).toBe("2026-11-30");
    expect(hariDalamPekan(bulan.hari[0]!)).toBe(0);
    expect(bulan.hari.length % 7).toBe(0);
    expect(bulan.hari.at(-1)).toBe("2027-01-03");
    expect(bulan.dalamPeriode("2026-11-30")).toBe(false);
    expect(bulan.dalamPeriode("2026-12-01")).toBe(true);
    expect(pekanDari(bulan.hari).every((pekan: Hari[]) => pekan.length === 7)).toBe(true);
    const pekan = periode("2026-12-04", "pekan");
    expect(pekan.hari).toEqual(Array.from({ length: 7 }, (_, n) => tambahHari("2026-11-30", n)));
    expect(pekan.judul).toBe("30 November – 6 Desember 2026");
  });

  it("§9: a peninjau reads the calendar but is never told to drag", () => {
    expect(render(papanKalender("peninjau"))).not.toContain("Geser kartu ke sebuah tanggal");
    expect(render(papanKalender("anggota"))).toContain("Geser kartu ke sebuah tanggal");
    const arsip = papanKalender("pj");
    expect(render({ ...arsip, ruang: { ...arsip.ruang, status: "arsip" } })).not.toContain("Geser kartu ke sebuah tanggal");
  });

  it("KERJA-DESIGN-001 L1: today wears the tasks accent on a raised surface, not the teal of the buttons", () => {
    const html = render(papanKalender());
    // `cat-task` on `cat-task-soft` is only 4.08:1 in light mode; on surface-raised it is 4.61:1.
    expect(html).toContain("border-cat-task bg-surface-raised");
    expect(html).not.toContain("bg-cat-task-soft/60");
    expect(html).toContain("text-cat-task");
  });

  it("KERJA-DESIGN-001 L6: today is a date tile, and the bars take the board card's shape", () => {
    const html = render(papanKalender());
    // The tile is built like ui.tsx DateTile: a quiet month strip over a large day.
    expect(html).toContain("border-cat-task bg-surface-raised leading-none");
    expect(html).toContain("font-bold tabular-nums text-cat-task");
    // The bar's radius now matches the card's, not the old smaller one.
    expect(html).not.toContain("overflow-hidden rounded-lg border px-2 py-1");
    expect(html).toContain("overflow-hidden rounded-xl border px-2 py-1");
    // §22.3: dragging a card onto a day still works at every width.
    expect(html).toContain("Geser kartu ke sebuah tanggal");
  });
});

describe("Pencarian lintas ruang (KERJA-IMPL-002 §23)", () => {
  const hasil: KartuRingkas[] = [
    {
      id: "c-1", ruangId: ID, ruangNama: "SMPIT", papanId: ID, papanNama: "Papan kerja", kolomId: "k1", kolomNama: "Akan dikerjakan",
      judul: "Akreditasi sekolah", mulaiPada: null, tenggatPada: null, selesaiJenis: null, arsip: false, posisi: "1024",
      label: [], orang: [], ceklis: { selesai: 0, total: 0 }, komentar: 0, lampiran: 0,
    },
    {
      id: "c-2", ruangId: "r-2", ruangNama: "Panitia SPMB 2027", papanId: "p-2", papanNama: "Persiapan", kolomId: "k2", kolomNama: "Selesai",
      judul: "Akreditasi berkas", mulaiPada: null, tenggatPada: null, selesaiJenis: null, arsip: false, posisi: "2048",
      label: [], orang: [], ceklis: { selesai: 0, total: 0 }, komentar: 0, lampiran: 0,
    },
  ];

  it("§23.3: a row names its room only when the rows can come from more than one", () => {
    const lintas = renderToStaticMarkup(<CardRows items={hasil} empty="kosong" ruang />);
    expect(lintas).toContain("SMPIT · Papan kerja · Akan dikerjakan");
    expect(lintas).toContain("Panitia SPMB 2027 · Persiapan · Selesai");
    // Inside one room the name is already in the page header, so the row does not repeat it.
    const satu = renderToStaticMarkup(<CardRows items={hasil} empty="kosong" />);
    expect(satu).toContain("Papan kerja · Akan dikerjakan");
    expect(satu).not.toContain("SMPIT · Papan kerja");
  });

  it("§23.3: an empty result says which scope was searched", () => {
    expect(renderToStaticMarkup(<CardRows items={[]} empty="Tidak ada kartu yang cocok di ruang yang Anda ikuti." ruang />))
      .toContain("Tidak ada kartu yang cocok di ruang yang Anda ikuti.");
  });
});

describe("Preferensi saya (KERJA-IMPL-002 \u00a78)", () => {
  it("shows both switches, each with what it actually turns off", () => {
    const html = renderToStaticMarkup(<PreferensiPage preview={{ waPengingat: true, waPenugasan: false }} />);
    expect(html).toContain("Pengingat tenggat lewat WhatsApp");
    expect(html).toContain("Pemberitahuan penugasan lewat WhatsApp");
    // \u00a714 nomor 11: the page says plainly that in-app notifications keep coming.
    expect(html).toContain("Pemberitahuan di dalam Kerja SQ tetap datang seperti biasa");
    // The off switch renders unchecked, the on one checked.
    expect(html.match(/checked/gu) ?? []).toHaveLength(1);
  });

  it("names no WhatsApp number, because Kerja SQ never holds one", () => {
    const html = renderToStaticMarkup(<PreferensiPage preview={{ waPengingat: true, waPenugasan: true }} />);
    expect(html).not.toMatch(/\+?62\d/u);
    expect(html).toContain("hanya judul, tenggat, dan tautannya");
  });
});

describe("Program dan anggaran (KERJA-IMPL-006 tahap A)", () => {
  const PRG = "33333333-3333-4333-8333-333333333333";
  const kemajuan = { terbuka: 1, tuntas: 2, batal: 0, ditunda: 0 };
  const program = (peranSaya: "pj" | "anggota" | "peninjau", status: ProgramDetail["status"] = "aktif"): ProgramDetail => ({
    id: PRG, kode: "PRG-2026-001", tahun: 2026, nama: "Pesantren kilat", uraian: "", mulai: "2026-12-01", selesai: "2026-12-20", status,
    unit: { id: "hcis:org-node:x", nama: "SMPIT" }, ruang: { id: ID, nama: "SMPIT", peranSaya, status: "aktif" },
    dapatKelola: peranSaya === "pj", dapatKerja: peranSaya !== "peninjau" && status === "aktif", katalog: "DIM-001 r0",
    kegiatan: [{
      id: "g1", nama: "Pelaksanaan", uraian: "", mulai: null, selesai: null, total: 600000, kemajuan,
      baris: [{ id: "b1", uraian: "Snack peserta", pos: "KONSUMSI", posNama: "Konsumsi", posAktif: true, sumberDana: "SPP", sumberDanaNama: "SPP murid", sumberDanaAktif: false, volume: 40, satuan: "kotak", hargaSatuan: 15000, jumlah: 600000, bulan: "2026-12" }],
    }],
    total: 600000,
    perPos: [{ pos: "KONSUMSI", nama: "Konsumsi", jenis: "belanja", rencana: 600000, realisasi: 0 }],
    perSumberDana: [{ kode: "SPP", nama: "SPP murid", pembatasan: "tanpa", rencana: 600000 }],
    realisasi: { tersambung: false, total: 0 },
  });
  const dimensi: KatalogDimensi = {
    katalog: "DIM-001 r0",
    sumberDana: [{ kode: "SPP", nama: "SPP murid", pembatasan: "tanpa", aktif: false }, { kode: "BOS", nama: "BOS", pembatasan: "dengan", aktif: true }],
    pos: [{ kode: "KONSUMSI", nama: "Konsumsi", jenis: "belanja", akunEksternal: null, aktif: true }],
  };
  const daftar = (peranSaya: "pj" | "anggota", jenis: "tetap" | "panitia" = "tetap"): DaftarProgram => ({
    ruang: { id: ID, nama: "SMPIT", jenis, status: "aktif", peranSaya }, tahun: [2026], dapatMembuat: peranSaya === "pj" && jenis === "tetap",
    items: [{ id: PRG, kode: "PRG-2026-001", tahun: 2026, nama: "Pesantren kilat", status: "aktif", mulai: null, selesai: null, rencana: 1250000, kegiatan: 2, kemajuan, indikator: { total: 3, tercapai: 2 } }],
  });

  it("writes money and months the way staff do", () => {
    expect(formatRupiah(1250000)).toBe("Rp1.250.000");
    expect(formatBulan("2026-12")).toBe("Des 2026");
    expect(formatBulan(null)).toBe("—");
    expect(resolveKerjaRoute(`/ruang/${ID}/program`)).toEqual({ name: "program-daftar", ruangId: ID });
    expect(resolveKerjaRoute(`/program/${PRG}`)).toEqual({ name: "program", programId: PRG });
  });

  it("§3.3: lists a room's programs with total and progress; only the pj of a permanent room creates one", () => {
    const pj = renderToStaticMarkup(<ProgramListPage ruangId={ID} preview={daftar("pj")} />);
    expect(pj).toContain("PRG-2026-001");
    expect(pj).toContain("Rp1.250.000");
    expect(pj).toContain("2 dari 3 kartu tuntas");
    expect(pj).toContain("2/3 indikator mencapai target");
    expect(pj).toContain("Program baru");
    expect(renderToStaticMarkup(<ProgramListPage ruangId={ID} preview={daftar("anggota")} />)).not.toContain("Program baru");
    expect(renderToStaticMarkup(<ProgramListPage ruangId={ID} preview={{ ...daftar("pj", "panitia"), items: [] }} />)).toContain("Program hanya ada di ruang tetap");
  });

  it("§3.3: shows the worksheet with every dimension by name; members edit lines, only the pj edits the program, a reviewer reads", () => {
    const page = (peran: "pj" | "anggota" | "peninjau", status: ProgramDetail["status"] = "aktif") => renderToStaticMarkup(<ProgramDetailPage programId={PRG} preview={{ program: program(peran, status), dimensi }} />);
    const pj = page("pj");
    expect(pj).toContain("PRG-2026-001");
    expect(pj).toContain("Konsumsi");
    expect(pj).toContain("SPP murid");
    expect(pj).toContain("(tidak dipakai lagi)");
    expect(pj).toContain("Rp600.000");
    expect(pj).toContain("Des 2026");
    expect(pj).toContain("Tambah baris");
    expect(pj).toContain(">Ubah</button>");
    expect(pj).toContain(`href="/api/kerja/program/${PRG}/ekspor.csv"`);
    expect(pj).toContain("Realisasi akan datang dari Keuangan");
    const anggota = page("anggota");
    expect(anggota).toContain("Tambah baris");
    expect(anggota).not.toContain(">Ubah</button>");
    const peninjau = page("peninjau");
    expect(peninjau).toContain("Snack peserta");
    expect(peninjau).not.toContain("Tambah baris");
    expect(peninjau).not.toContain("Hapus Snack peserta");
    const selesai = page("pj", "selesai");
    expect(selesai).toContain("hanya bisa dibaca");
    expect(selesai).not.toContain("Tambah baris");
  });

  it("§3.4: the card names its kegiatan, offers the picker to who may work, and the board links Program only in a permanent room", () => {
    const linked: KartuDetail = { ...detail("pj"), ruang: { ...detail("pj").ruang, jenis: "tetap" }, kegiatan: { id: "g1", nama: "Pelaksanaan", program: { id: PRG, kode: "PRG-2026-001", nama: "Pesantren kilat" } } };
    const html = renderToStaticMarkup(<KartuPanel kartuId="c1" preview={{ detail: linked, papan: board("pj") }} />);
    expect(html).toContain("Kegiatan program");
    expect(html).toContain(`href="/program/${PRG}"`);
    expect(html).toContain("Ganti kegiatan");
    const reviewer = renderToStaticMarkup(<KartuPanel kartuId="c1" preview={{ detail: { ...linked, ruang: { ...linked.ruang, peranSaya: "peninjau" } }, papan: board("peninjau") }} />);
    expect(reviewer).toContain("Pelaksanaan");
    expect(reviewer).not.toContain("Ganti kegiatan");
    const panitia = renderToStaticMarkup(<KartuPanel kartuId="c1" preview={{ detail: { ...detail("pj"), ruang: { ...detail("pj").ruang, jenis: "panitia" }, kegiatan: null }, papan: board("pj") }} />);
    expect(panitia).not.toContain("Kegiatan program");
    const tetap = board("pj");
    expect(renderToStaticMarkup(<PapanPage papanId={ID} preview={{ ...tetap, ruang: { ...tetap.ruang, jenis: "tetap" } }} />)).toContain(`href="/ruang/${ID}/program"`);
    expect(renderToStaticMarkup(<PapanPage papanId={ID} preview={board("pj")} />)).not.toContain(`href="/ruang/${ID}/program"`);
  });
});

describe("Versi anggaran (KERJA-IMPL-006 tahap B)", () => {
  const VERSI = "44444444-4444-4444-8444-444444444444";
  const PRG = "33333333-3333-4333-8333-333333333333";
  const orang = (nama: string) => ({ id: `hcis:employee:${nama}`, nama, aktif: true });
  const versi = (extra: Partial<VersiDetail> = {}): VersiDetail => ({
    id: VERSI, nomor: 2, status: "diajukan", berlaku: false, total: 600000, catatan: "Mohon cek honor",
    program: { id: PRG, kode: "PRG-2026-001", nama: "Pesantren kilat", tahun: 2026, status: "aktif" },
    unit: { id: "hcis:org-node:x", nama: "SMPIT" }, ruang: { id: ID, nama: "SMPIT", anggota: true },
    diajukanOleh: orang("Wakasek"), diajukanPada: "2026-12-01T02:00:00Z", penyetuju: [orang("Kepala Bidang")], dasar: { aturan: "unit_induk", unit: "Bidang Pendidikan" },
    diputusOleh: null, diputusPada: null, alasan: null, dapatMemutus: false, dapatMenarik: false, katalog: "DIM-001 r0",
    kegiatan: [{ id: "g1", nama: "Pelaksanaan", total: 600000, baris: [{ uraian: "Snack peserta", pos: "KONSUMSI", posNama: "Konsumsi", sumberDana: "SPP", sumberDanaNama: "SPP murid", volume: 40, satuan: "kotak", hargaSatuan: 15000, jumlah: 600000, bulan: "2026-12" }] }],
    perPos: [{ pos: "KONSUMSI", nama: "Konsumsi", jenis: "belanja", rencana: 600000 }],
    perSumberDana: [{ kode: "SPP", nama: "SPP murid", pembatasan: "tanpa", rencana: 600000 }],
    ...extra,
  });

  it("resolves the version and approval pages", () => {
    expect(resolveKerjaRoute(`/anggaran-versi/${VERSI}`)).toEqual({ name: "versi", versiId: VERSI });
    expect(resolveKerjaRoute("/persetujuan")).toEqual({ name: "persetujuan" });
  });

  it("§4.1: the program shows the version that applies, the history, and Ajukan only when allowed", () => {
    const daftar = (dapatMengajukan: boolean): DaftarVersi => ({
      berlaku: { id: "v1", nomor: 1, total: 500000 }, dapatMengajukan,
      items: [
        { id: VERSI, nomor: 2, status: "diajukan", total: 600000, diajukanOleh: orang("Wakasek"), diajukanPada: "2026-12-01T02:00:00Z", diputusOleh: null, diputusPada: null, penyetuju: [orang("Kepala Bidang")] },
        { id: "v1", nomor: 1, status: "disetujui", total: 500000, diajukanOleh: orang("Wakasek"), diajukanPada: "2026-11-01T02:00:00Z", diputusOleh: orang("Kepala Bidang"), diputusPada: "2026-11-02T02:00:00Z", penyetuju: [orang("Kepala Bidang")] },
      ],
    });
    const html = renderToStaticMarkup(<VersiPanel programId={PRG} preview={daftar(false)} />);
    expect(html).toContain("Anggaran yang berlaku");
    expect(html).toContain("Rp500.000");
    expect(html).toContain("Versi 1, disetujui");
    expect(html).toContain("Menunggu Kepala Bidang");
    expect(html).toContain(`href="/anggaran-versi/${VERSI}"`);
    expect(html).not.toContain("Ajukan versi");
    expect(renderToStaticMarkup(<VersiPanel programId={PRG} preview={daftar(true)} />)).toContain("Ajukan versi");
    expect(renderToStaticMarkup(<VersiPanel programId={PRG} preview={{ berlaku: null, dapatMengajukan: false, items: [] }} />)).toContain("Belum ada versi yang disetujui");
  });

  it("§4.3: only the candidate sees Setujui and Tolak; the submitter or pj sees Tarik; a frozen version reads only", () => {
    const calon = renderToStaticMarkup(<VersiPage versiId={VERSI} preview={versi({ dapatMemutus: true, ruang: { id: ID, nama: "SMPIT", anggota: false } })} />);
    expect(calon).toContain("Setujui");
    expect(calon).toContain("Tolak");
    expect(calon).not.toContain("Tarik");
    expect(calon).toContain('href="/persetujuan"');
    expect(calon).toContain("Penanggung jawab ruang Bidang Pendidikan");
    expect(calon).toContain("Snack peserta");
    expect(calon).toContain("Mohon cek honor");
    expect(calon).toContain(`href="/api/kerja/anggaran-versi/${VERSI}/ekspor.csv"`);
    const pengaju = renderToStaticMarkup(<VersiPage versiId={VERSI} preview={versi({ dapatMenarik: true })} />);
    expect(pengaju).toContain("Tarik");
    expect(pengaju).not.toContain("Setujui");
    expect(pengaju).toContain(`href="/program/${PRG}"`);
    const ditolak = renderToStaticMarkup(<VersiPage versiId={VERSI} preview={versi({ status: "ditolak", diputusOleh: orang("Kepala Bidang"), diputusPada: "2026-12-02T02:00:00Z", alasan: "Honor terlalu besar" })} />);
    expect(ditolak).toContain("Ditolak");
    expect(ditolak).toContain("Honor terlalu besar");
    expect(ditolak).not.toContain("Setujui");
    expect(renderToStaticMarkup(<VersiPage versiId={VERSI} preview={versi({ status: "disetujui", berlaku: true })} />)).toContain("Berlaku");
  });

  it("§7: version screens say they are loading before data arrives", () => {
    expect(renderToStaticMarkup(<VersiPage versiId={VERSI} />)).toContain("Memuat versi anggaran");
    expect(renderToStaticMarkup(<PersetujuanPage />)).toContain("Memuat persetujuan");
    expect(renderToStaticMarkup(<VersiPanel programId={PRG} />)).toContain("Memuat versi anggaran");
  });

  it("§2 /persetujuan: lists what waits for me, with an empty state; the tab shows only when something waits", () => {
    const item = { id: VERSI, nomor: 2, status: "diajukan" as const, total: 600000, program: { kode: "PRG-2026-001", nama: "Pesantren kilat" }, ruang: "SMPIT", unit: "SMPIT", diajukanOleh: orang("Wakasek"), diajukanPada: "2026-12-01T02:00:00Z", diputusPada: null };
    const penuh: DaftarPersetujuan = { menunggu: [item], diputus: [] };
    const html = renderToStaticMarkup(<PersetujuanPage preview={penuh} />);
    expect(html).toContain("PRG-2026-001 · Pesantren kilat");
    expect(html).toContain("Rp600.000");
    expect(renderToStaticMarkup(<PersetujuanPage preview={{ menunggu: [], diputus: [] }} />)).toContain("Tidak ada versi anggaran yang menunggu keputusan Anda");
    const menunggu = renderToStaticMarkup(<KerjaShell route={{ name: "tugas" }} persetujuan={2}>x</KerjaShell>);
    expect(menunggu).toContain('href="/persetujuan"');
    // The sidebar carries the count as a badge, and says it again for a screen reader.
    expect(menunggu).toContain("2 menunggu");
    expect(renderToStaticMarkup(<KerjaShell route={{ name: "tugas" }}>x</KerjaShell>)).not.toContain("Persetujuan");
  });
});

describe("Indikator program (KERJA-IMPL-006 tahap C)", () => {
  const PRG = "33333333-3333-4333-8333-333333333333";
  const item = (extra: Partial<IndikatorRingkas> = {}): IndikatorRingkas => ({
    id: "i1", nama: "Santri hafal 1 juz", satuan: "santri", periodeJenis: "semester", arah: "naik", aktif: true,
    baseline: { periode: "2026-01-01", nilai: 10 }, target: { periode: "2026-07-01", nilai: 20 }, aktual: { periode: "2026-07-01", nilai: 25 }, capaian: 150, tercapai: true,
    ...extra,
  });

  it("review #288: reads numbers the Indonesian way and refuses what it cannot read", () => {
    expect(bacaAngka("1.250")).toBe(1250);
    expect(bacaAngka("1.250,5")).toBe(1250.5);
    expect(bacaAngka("7,5")).toBe(7.5);
    expect(bacaAngka("7.5")).toBe(7.5);
    expect(bacaAngka("-3")).toBe(-3);
    expect(bacaAngka(" 12 ")).toBe(12);
    expect(bacaAngka("1.000.000")).toBe(1000000);
    for (const text of ["", "1,2,3", "1.25.0", "abc", "1,250.5", "12.50,5"]) expect(bacaAngka(text), text).toBeNull();
  });

  it("names periods the way staff do", () => {
    expect(formatPeriode("bulan", "2026-12-01")).toBe("Des 2026");
    expect(formatPeriode("triwulan", "2026-10-01")).toBe("Triwulan IV 2026");
    expect(formatPeriode("semester", "2026-07-01")).toBe("Semester 2 2026");
    expect(formatPeriode("tahun", "2026-01-01")).toBe("2026");
  });

  it("§5.2: one compact table with baseline, target, aktual and capaian; members record, reviewers read", () => {
    const daftar = (dapatKerja: boolean): DaftarIndikator => ({
      dapatKerja,
      items: [item(), item({ id: "i2", nama: "Santri absen", satuan: "%", arah: "turun", capaian: 75, tercapai: false }), item({ id: "i3", nama: "Wisudawan", aktual: null, capaian: null, tercapai: false })],
    });
    const html = renderToStaticMarkup(<IndikatorPanel programId={PRG} tahun={2026} preview={daftar(true)} />);
    expect(html).toContain("1 dari 3 mencapai target");
    expect(html).toContain("Santri hafal 1 juz");
    expect(html).toContain("Semester 2 2026");
    expect(html).toContain("150%");
    expect(html).toContain("makin rendah makin baik");
    expect(html).toContain("Belum ada aktual");
    expect(html).toContain("Catat nilai");
    expect(html).toContain("Tambah indikator");
    const peninjau = renderToStaticMarkup(<IndikatorPanel programId={PRG} tahun={2026} preview={daftar(false)} />);
    expect(peninjau).toContain("Riwayat");
    expect(peninjau).not.toContain("Catat nilai");
    expect(peninjau).not.toContain("Tambah indikator");
    expect(renderToStaticMarkup(<IndikatorPanel programId={PRG} tahun={2026} preview={{ dapatKerja: true, items: [] }} />)).toContain("Belum ada indikator");
    expect(renderToStaticMarkup(<IndikatorPanel programId={PRG} tahun={2026} />)).toContain("Memuat indikator");
  });
});

/**
 * KERJA-IMPL-003 §11. These screens are what a non-member sees, so the tests check as much for
 * what is NOT on them as for what is.
 */
describe("KERJA-IMPL-003 — layar pengaju", () => {
  const ANGGOTA = { id: "hcis:employee:00000000-0000-4000-9000-000000000002", nama: "Rina Marketing", aktif: true };
  const pintu: PintuTerbuka = {
    id: "p1", nama: "Permintaan desain", ruangNama: "Marketing, Komunikasi & Media",
    uraianBaku: "<p>Tuliskan keperluannya.</p>",
    isian: [{ id: "i1", nama: "Ukuran", jenis: "pilihan", wajib: true, pilihan: ["A3", "Banner"] }],
  };
  const ringkas: PermintaanRingkas = {
    id: "k1", judul: "Poster SPP", uraian: "<p>untuk pengumuman</p>", dimintaPada: "2026-12-20", tenggatPada: null,
    diarsipkan: false, bolehBatal: true, status: "diajukan",
    pintu: { id: "p1", nama: "Permintaan desain", ruangNama: "Marketing, Komunikasi & Media" }, selesai: null,
  };
  const penuh: Permintaan = {
    ...ringkas,
    penanggungJawab: [{ nama: "Rina Marketing" }],
    isian: [{ nama: "Ukuran", jenis: "pilihan", nilai: ["A3"] }],
    komentar: [{ id: "c1", penulisNama: "Rina Marketing", isi: "<p>sudah kami terima</p>", dibuatPada: "2026-12-14T03:00:00Z", indukId: null }],
    lampiran: [{ id: "l1", nama: "brief.txt", mime: "text/plain", ukuran: 12, diunggahPada: "2026-12-14T03:00:00Z", milikSaya: true }],
  };

  /**
   * The §11 rule everything else rests on: a member who writes on the wrong lane cannot take it
   * back. The lane must be visible on each comment and chosen before sending, with "internal"
   * the default a forgetful member lands on.
   */
  it("jalur komentar terlihat di kartu anggota, dan pilihannya bawaan internal", () => {
    const biasa = detail("pj");
    const permintaan: KartuDetail = {
      ...biasa,
      pengaju: { nama: "Bu Rina Keuangan", pintuNama: "Permintaan desain", dimintaPada: "2026-12-20", isian: [{ nama: "Ukuran", nilai: ["A3"] }] },
      komentar: [
        { id: "ci", penulis: ANGGOTA, isi: "<p>catatan internal</p>", dihapus: false, dibuatPada: "2026-12-14T03:00:00Z", disuntingPada: null, milikSaya: false, untukPengaju: false, balasan: [] },
        { id: "cp", penulis: ANGGOTA, isi: "<p>sudah kami terima</p>", dihapus: false, dibuatPada: "2026-12-14T04:00:00Z", disuntingPada: null, milikSaya: false, untukPengaju: true, balasan: [] },
      ],
      lampiran: [{
        id: "l9", nama: "hasil.pdf", mime: "application/pdf", ukuran: 2048,
        diunggahOleh: ANGGOTA,
        diunggahPada: "2026-12-14T03:00:00Z", diArsip: false, untukPengaju: true,
      }],
    };
    const html = renderToStaticMarkup(<KartuPanel kartuId="c1" preview={{ detail: permintaan, papan: board("pj") }} />);
    expect(html).toContain("Bu Rina Keuangan");
    expect(html).toContain("Permintaan desain");
    expect(html).toContain("Terbaca Bu Rina Keuangan");
    expect(html).toContain("Terlihat Bu Rina Keuangan");
    expect(html).toContain("Hanya anggota ruang ini");
    expect(html).toContain("Kirim komentar");
    expect(html).toContain("Sembunyikan");
    // §8: the requester's own words are not the room's to rewrite.
    expect(html).not.toContain("Sunting uraian");

    // On an ordinary card none of this appears: no lane picker, no mark, no panel.
    const polos = renderToStaticMarkup(<KartuPanel kartuId="c1" preview={{ detail: biasa, papan: board("pj") }} />);
    expect(polos).not.toContain("Hanya anggota ruang ini");
    expect(polos).not.toContain("Bagikan ke pengaju");
  });

  it("daftar pintu dikelompokkan per ruang, dan kosongnya tidak menuduh siapa pun", () => {
    const html = renderToStaticMarkup(<AjukanPage preview={{ pintu: [pintu] }} />);
    expect(html).toContain("Marketing, Komunikasi &amp; Media");
    expect(html).toContain("Permintaan desain");
    expect(html).toContain("1 isian");
    expect(renderToStaticMarkup(<AjukanPage preview={{ pintu: [] }} />)).toContain("Belum ada unit yang membuka permintaan");
  });

  it("daftar permintaan menyebut statusnya dengan kata yang dipakai pengaju", () => {
    const html = renderToStaticMarkup(<PermintaanListPage preview={{ permintaan: [ringkas] }} />);
    expect(html).toContain("Poster SPP");
    expect(html).toContain("Diajukan");
    expect(renderToStaticMarkup(<PermintaanListPage preview={{ permintaan: [] }} />)).toContain("belum mengirim permintaan");
  });

  it("rincian permintaan menampilkan isian, lampiran dan percakapan, tanpa apa pun milik ruang", () => {
    const html = renderToStaticMarkup(<PermintaanPage kartuId="k1" preview={penuh} />);
    expect(html).toContain("Rina Marketing");
    expect(html).toContain("sudah kami terima");
    expect(html).toContain("brief.txt");
    expect(html).toContain("/api/kerja/permintaan/lampiran/l1");
    expect(html).toContain("Batalkan permintaan");
    // The member download route is closed to them, so it must never be linked.
    expect(html).not.toContain("/api/kerja/lampiran/");
    expect(html).not.toContain("hcis:employee:");
  });

  /** D-13: the state owner asked for, and it must not read as finished. */
  it("permintaan yang ditunda tidak terbaca selesai, dan yang ditolak membawa alasannya", () => {
    const ditunda = renderToStaticMarkup(<PermintaanPage kartuId="k1" preview={{ ...penuh, status: "ditunda", bolehBatal: false }} />);
    expect(ditunda).toContain("Ditunda");
    expect(ditunda).not.toContain("Selesai");

    const ditolak = renderToStaticMarkup(<PermintaanPage kartuId="k1" preview={{
      ...penuh, status: "selesai", bolehBatal: false,
      selesai: { jenis: "batal", alasan: "Tidak ada desainer bulan ini.", pada: "2026-12-14T04:00:00Z" },
    }} />);
    expect(ditolak).toContain("Permintaan ditolak");
    expect(ditolak).toContain("Tidak ada desainer bulan ini.");
    // A closed request is read-only: no composer, no cancel.
    expect(ditolak).not.toContain("Batalkan permintaan");
    expect(ditolak).not.toContain("Tulis pesan untuk unit");
  });
});
