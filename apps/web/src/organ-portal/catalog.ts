import { parseFigure, type PanelChart } from "@/organ-portal/panels";

/**
 * ORGAN-IMPL-001 §3.2: what the Portal Organ shows about SQ Suite beyond the figures the
 * applications themselves publish. From the design the owner approved on 21 Dec 2026
 * (`_rencana/dasbor-organ-grafis/Main.dc.html`).
 *
 * EVERY FIGURE IN THIS FILE IS INVENTED. There is deliberately no field by which an entry could
 * claim to be real: a real figure can only reach the portal through an application's own
 * `/governance/summary`, as `GovernanceSnapshot.cards`. So anything drawn from this file is
 * marked `contoh`, and the mark cannot be lost by editing data here.
 *
 * What it is for: the organ asked to see the shape of the reports SQ Suite will publish,
 * including for applications that do not exist yet. An example report shows that shape. It is
 * never a claim about the Yayasan.
 *
 * Two rules the owner set on 21 Dec 2026 bind what may be written here:
 *  - An application that is live but whose figures are nil keeps its nil. No sentence here
 *    explains a zero away; the explanation is only for what has not been built.
 *  - No personal data, ever: no NIK or NIP, no individual pay, no address, no telephone number,
 *    no pupil or family name. The people named in the examples do not exist.
 */

/** The day the statuses below were last checked against production. */
export const CATALOG_CHECKED_ON = "2026-12-21";

export type AppStatus =
  /** Running in production and in use. */
  | "jalan"
  /** Installed in production; the roll-out to its users is still under way. */
  | "terpasang"
  /** Not built yet. */
  | "rancangan";

export const STATUS_LABEL: Record<AppStatus, string> = {
  jalan: "Berjalan",
  terpasang: "Terpasang",
  rancangan: "Belum dibangun",
};

export interface SuiteReport {
  slug: string;
  title: string;
  /**
   * The portal already shows this content today, somewhere; the plan gives it an address of its
   * own. Everything else would be new.
   */
  existing?: boolean;
  desc: string;
  columns: string[];
  rows: string[][];
  /**
   * Which column becomes the bar chart above the table, counted from zero. Left out, the first
   * column whose every cell reads as a figure is used.
   */
  chartColumn?: number;
  /** What the portal deliberately withholds. Empty where there is nothing to withhold. */
  hidden: string;
  /** Where tapping one row of the table would lead, once that third level exists. */
  next?: { route: string; desc: string };
}

export interface SuitePanel {
  title: string;
  sub: string;
  /** Width in the twelve-column grid, where the alternating default is too narrow to read. */
  span?: 4 | 5 | 7 | 12;
  chart: PanelChart;
}

export interface SuiteApplication {
  key: string;
  name: string;
  status: AppStatus;
  /** What the application looks after, in one sentence. Not a defence of its figures. */
  ket: string;
  /** The headline of its row in the application list. */
  head: { value: string; label: string };
  /** One line on the movement behind the headline. */
  delta?: string;
  kpis: Array<{ label: string; value: string; sub: string; attention?: boolean }>;
  panels: SuitePanel[];
  reports: SuiteReport[];
}

const M = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
const W = ["P1", "P2", "P3", "P4", "P5", "P6", "P7", "P8", "P9", "P10", "P11", "P12"];

/**
 * The fifteen applications of SQ Suite, in the order STRUKTUR-001 lists them: those running
 * first, then those installed, then those still on the drawing board.
 */
export const SUITE_APPLICATIONS: SuiteApplication[] = [
  {
    key: "hcis",
    name: "HCIS",
    status: "terpasang",
    ket: "Kepegawaian: data pegawai, kehadiran, cuti, kontrak, penilaian, dan penggajian.",
    head: { value: "97", label: "pegawai aktif" },
    kpis: [
      { label: "Hadir hari ini", value: "91%", sub: "88 dari 97" },
      { label: "Kontrak berakhir 3 bulan", value: "4", sub: "orang" },
    ],
    panels: [
      {
        title: "Kehadiran pegawai",
        sub: "Rata-rata per bulan, dua belas bulan terakhir.",
        span: 5,
        chart: { kind: "area", unit: "%", periods: M, series: [{ label: "Hadir", values: [90, 91, 89, 92, 93, 91, 88, 90, 92, 93, 92, 91] }] },
      },
      {
        title: "Kehadiran per unit dan hari",
        sub: "Persen hadir pekan ini.",
        span: 7,
        chart: {
          kind: "heat",
          columns: ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab"],
          rows: [
            { label: "SDIT Tahfizh", values: [95, 94, 93, 92, 90, 86] },
            { label: "Pesantren Tahfizh", values: [92, 93, 91, 90, 89, 88] },
            { label: "General Affair", values: [97, 96, 96, 95, 93, 80] },
            { label: "Taman Tahfizh", values: [94, 92, 93, 91, 88, 84] },
          ],
        },
      },
      {
        title: "Kontrak yang berakhir",
        sub: "Jumlah kontrak berakhir per bulan, enam bulan ke depan.",
        chart: { kind: "cols", items: [["Jan", 1], ["Feb", 2], ["Mar", 1], ["Apr", 0], ["Mei", 1], ["Jun", 1]].map(([label, value]) => ({ label: label as string, value: value as number })) },
      },
    ],
    reports: [
      {
        slug: "pegawai",
        title: "Lihat pegawai",
        existing: true,
        desc: "Daftar pegawai aktif, bisa dicari dan disaring per unit. Daftar ini sudah ada hari ini di halaman rincian HCIS; di sini ia mendapat alamat sendiri.",
        columns: ["Nama", "Unit", "Jabatan", "Status", "Mulai kerja"],
        rows: [
          ["Ahmad F.", "SDIT Tahfizh", "Guru Matematika", "Tetap", "Jul 2019"],
          ["Siti N.", "Pesantren Tahfizh", "Pengajar tahfizh", "Kontrak", "Jan 2023"],
          ["Budi S.", "General Affair", "Staf Keuangan", "Tetap", "Mar 2021"],
        ],
        hidden: "NIK, alamat, nomor telepon, dan gaji perorangan.",
      },
      {
        slug: "kehadiran",
        title: "Kehadiran",
        desc: "Rekap kehadiran bulan berjalan per unit.",
        columns: ["Unit", "Hadir", "Terlambat", "Izin atau sakit", "Tanpa keterangan"],
        rows: [
          ["SDIT Tahfizh", "93%", "4%", "2%", "1%"],
          ["Pesantren Tahfizh", "90%", "6%", "3%", "1%"],
          ["Taman Tahfizh", "95%", "2%", "3%", "0%"],
        ],
        hidden: "Jam masuk dan pulang perorangan.",
        next: { route: "/aplikasi/hcis/kehadiran/sdit-tahfizh", desc: "kehadiran satu unit, per pekan" },
      },
      {
        slug: "cuti",
        title: "Cuti dan izin",
        desc: "Berapa orang sedang tidak masuk dan pengajuan yang menunggu persetujuan.",
        columns: ["Unit", "Sedang cuti", "Menunggu persetujuan", "Sisa cuti rata-rata"],
        rows: [
          ["SDIT Tahfizh", "2", "1", "7 hari"],
          ["Pesantren Tahfizh", "1", "0", "8 hari"],
          ["General Affair", "1", "2", "6 hari"],
        ],
        hidden: "Alasan cuti perorangan.",
      },
      {
        slug: "kontrak",
        title: "Kontrak dan masa kerja",
        desc: "Kontrak yang akan berakhir, diurutkan dari yang terdekat.",
        columns: ["Nama", "Unit", "Jenis", "Berakhir", "Sisa"],
        rows: [
          ["Siti N.", "Pesantren Tahfizh", "PKWT", "31 Jan 2027", "41 hari"],
          ["Rina A.", "SDIT Tahfizh", "PKWT", "28 Feb 2027", "69 hari"],
          ["Dedi K.", "Taman Tahfizh", "PKWT", "15 Mar 2027", "84 hari"],
        ],
        hidden: "Isi perjanjian kerja dan besaran upah.",
      },
      {
        slug: "kinerja",
        title: "Penilaian kinerja",
        desc: "Hasil penilaian periode terakhir, per unit.",
        columns: ["Unit", "Sudah dinilai", "Rata-rata", "Belum dinilai"],
        rows: [
          ["SDIT Tahfizh", "43", "B+", "3"],
          ["Pesantren Tahfizh", "20", "B", "2"],
          ["Taman Tahfizh", "9", "A−", "0"],
        ],
        hidden: "Nilai dan catatan perorangan.",
        next: { route: "/aplikasi/hcis/kinerja/sdit-tahfizh", desc: "sebaran nilai satu unit" },
      },
      {
        slug: "biaya",
        title: "Biaya pegawai",
        chartColumn: 2,
        desc: "Total penggajian per unit per bulan.",
        columns: ["Unit", "Pegawai", "Total bulan ini", "Dari bulan lalu"],
        rows: [
          ["SDIT Tahfizh", "46", "Rp 158 jt", "+1,2%"],
          ["Pesantren Tahfizh", "22", "Rp 61 jt", "0%"],
          ["General Affair", "12", "Rp 44 jt", "−0,8%"],
        ],
        hidden: "Gaji perorangan dan slip gaji.",
      },
    ],
  },
  {
    key: "kesiswaan-sq",
    name: "Kesiswaan SQ",
    status: "jalan",
    ket: "Induk murid, rombongan belajar, kamar asrama, dan pembina.",
    head: { value: "412", label: "murid aktif" },
    delta: "naik 18 dari tahun lalu",
    kpis: [
      { label: "Murid aktif", value: "412", sub: "di 2 unit" },
      { label: "Rombongan belajar", value: "18", sub: "kelas" },
      { label: "Keterisian asrama", value: "86%", sub: "344 dari 400 tempat" },
      { label: "Kamar melebihi kapasitas", value: "3", sub: "kamar", attention: true },
    ],
    panels: [
      {
        title: "Murid per tingkat",
        sub: "Jumlah murid aktif tiap tingkat.",
        chart: {
          kind: "cols",
          items: [
            { label: "Kelas 7", value: 96 },
            { label: "Kelas 8", value: 90 },
            { label: "Kelas 9", value: 82 },
            { label: "Paket A", value: 38 },
            { label: "Paket B", value: 58 },
            { label: "Paket C", value: 48 },
          ],
        },
      },
      {
        title: "Keterisian asrama",
        sub: "Tempat tidur terisi dari kapasitas.",
        chart: {
          kind: "ring",
          percent: 86,
          caption: "344 dari 400 tempat terisi",
          items: [
            { label: "Asrama putra", percent: 90, note: "180 dari 200" },
            { label: "Asrama putri", percent: 82, note: "164 dari 200" },
          ],
        },
      },
      {
        title: "Keterisian per kamar",
        sub: "Persen terisi tiap kamar. Di atas 100 berarti melebihi kapasitas.",
        span: 12,
        chart: {
          kind: "heat",
          columns: ["Kamar 01", "Kamar 02", "Kamar 03", "Kamar 04", "Kamar 05", "Kamar 06"],
          rows: [
            { label: "Putra A", values: [100, 108, 92, 83, 100, 92] },
            { label: "Putra B", values: [92, 100, 83, 75, 92, 108] },
            { label: "Putri A", values: [90, 80, 100, 70, 90, 80] },
            { label: "Putri B", values: [90, 110, 80, 80, 70, 90] },
          ],
        },
      },
    ],
    reports: [
      {
        slug: "murid",
        title: "Lihat murid",
        chartColumn: 4,
        desc: "Jumlah murid per unit dan rombongan belajar.",
        columns: ["Unit", "Rombel", "Putra", "Putri", "Jumlah"],
        rows: [
          ["SMPIT", "7A", "16", "14", "30"],
          ["SMPIT", "7B", "15", "15", "30"],
          ["PKBM", "Paket B-1", "12", "10", "22"],
        ],
        hidden: "Nama, alamat, dan data keluarga murid.",
        next: { route: "/aplikasi/kesiswaan-sq/murid/smpit-7a", desc: "ringkasan satu rombel" },
      },
      {
        slug: "asrama",
        title: "Asrama",
        chartColumn: 3,
        desc: "Keterisian tiap gedung dan kamar, beserta pembinanya.",
        columns: ["Gedung", "Kamar", "Kapasitas", "Terisi", "Pembina"],
        rows: [
          ["Putra A", "A-01", "12", "12", "Ust. Hasan"],
          ["Putra A", "A-02", "12", "13", "Ust. Hasan"],
          ["Putri B", "B-01", "10", "9", "Usth. Aminah"],
        ],
        hidden: "Nama penghuni kamar.",
      },
      {
        slug: "kehadiran",
        title: "Kehadiran murid",
        desc: "Menyusul setelah modul kehadiran dibangun.",
        columns: ["Unit", "Hadir", "Sakit", "Izin", "Alpa"],
        rows: [
          ["SMPIT", "96%", "2%", "1%", "1%"],
          ["PKBM", "92%", "3%", "3%", "2%"],
        ],
        hidden: "Kehadiran perorangan.",
      },
    ],
  },
  {
    key: "spmb-sq",
    name: "SPMB SQ",
    status: "jalan",
    ket: "Penerimaan murid baru: dari peminat sampai daftar ulang.",
    head: { value: "863", label: "peminat tercatat" },
    delta: "78 pendaftar baru pekan ini",
    kpis: [
      { label: "Peminat tercatat", value: "863", sub: "tahun ajaran 2027/2028" },
      { label: "Berkas lengkap", value: "512", sub: "59% dari peminat" },
      { label: "Diterima", value: "240", sub: "dari kuota 280" },
      { label: "Belum daftar ulang", value: "37", sub: "dari yang diterima", attention: true },
    ],
    panels: [
      {
        title: "Perjalanan pendaftar",
        sub: "Dari peminat sampai daftar ulang, tahun ajaran 2027/2028.",
        chart: {
          kind: "funnel",
          items: [
            { label: "Peminat", value: 863 },
            { label: "Mengisi formulir", value: 640 },
            { label: "Berkas lengkap", value: 512 },
            { label: "Ikut tes", value: 430 },
            { label: "Diterima", value: 240 },
            { label: "Daftar ulang", value: 203 },
          ],
        },
      },
      {
        title: "Pendaftar baru per pekan",
        sub: "Dua belas pekan terakhir.",
        chart: { kind: "area", periods: W, series: [{ label: "Pendaftar", values: [22, 31, 28, 40, 52, 61, 58, 74, 69, 83, 91, 78] }] },
      },
      {
        title: "Asal pendaftar",
        sub: "Kota dan kabupaten terbanyak.",
        chart: {
          kind: "bars",
          items: [
            { label: "Kab. Cirebon", value: 402 },
            { label: "Kota Cirebon", value: 188 },
            { label: "Kuningan", value: 96 },
            { label: "Majalengka", value: 71 },
            { label: "Indramayu", value: 58 },
            { label: "Lainnya", value: 48 },
          ],
        },
      },
    ],
    reports: [
      {
        slug: "pendaftar",
        title: "Lihat pendaftar",
        chartColumn: 2,
        desc: "Jumlah pendaftar per jenjang dan gelombang.",
        columns: ["Jenjang", "Gelombang", "Mendaftar", "Diterima", "Sisa kuota"],
        rows: [
          ["SMPIT", "Gelombang 1", "310", "120", "20"],
          ["SMPIT", "Gelombang 2", "145", "60", "20"],
          ["PKBM", "Gelombang 1", "185", "60", "0"],
        ],
        hidden: "Nama anak, orang tua, dan nomor telepon.",
        next: { route: "/aplikasi/spmb-sq/pendaftar/smpit-1", desc: "satu gelombang, per tahap" },
      },
      {
        slug: "asal",
        title: "Asal pendaftar",
        desc: "Dari kota dan kabupaten mana pendaftar datang.",
        columns: ["Kota atau kabupaten", "Pendaftar", "Bagian"],
        rows: [
          ["Kab. Cirebon", "402", "47%"],
          ["Kota Cirebon", "188", "22%"],
          ["Kuningan", "96", "11%"],
        ],
        hidden: "Alamat rumah.",
      },
      {
        slug: "pembayaran",
        title: "Biaya pendaftaran",
        chartColumn: 2,
        desc: "Pembayaran formulir dan daftar ulang yang sudah masuk.",
        columns: ["Jenis", "Tagihan", "Lunas", "Belum"],
        rows: [
          ["Formulir", "640", "598", "42"],
          ["Daftar ulang", "240", "203", "37"],
        ],
        hidden: "Bukti transfer perorangan.",
      },
    ],
  },
  {
    key: "keluarga-sq",
    name: "Keluarga SQ",
    status: "terpasang",
    ket: "Portal orang tua: akun keluarga dan Kartu Siswa.",
    head: { value: "58%", label: "keluarga sudah masuk" },
    kpis: [
      { label: "Akun keluarga", value: "386", sub: "disiapkan" },
      { label: "Sudah masuk portal", value: "58%", sub: "224 keluarga" },
      { label: "Kartu Siswa terbit", value: "412", sub: "kartu" },
    ],
    panels: [
      {
        title: "Keluarga yang sudah masuk portal",
        sub: "Dari seluruh akun keluarga yang disiapkan.",
        chart: {
          kind: "ring",
          percent: 58,
          caption: "224 dari 386 keluarga",
          items: [
            { label: "SMPIT", percent: 61, note: "153 dari 251" },
            { label: "PKBM", percent: 52, note: "71 dari 135" },
          ],
        },
      },
      {
        title: "Keluarga yang masuk per pekan",
        sub: "Dua belas pekan terakhir.",
        chart: { kind: "area", periods: W, series: [{ label: "Keluarga", values: [40, 52, 61, 58, 70, 66, 81, 90, 84, 96, 110, 104] }] },
      },
    ],
    reports: [
      {
        slug: "pemakaian",
        title: "Pemakaian portal",
        chartColumn: 3,
        desc: "Berapa keluarga yang sudah masuk, per rombel.",
        columns: ["Unit", "Rombel", "Keluarga", "Sudah masuk"],
        rows: [
          ["SMPIT", "7A", "30", "21"],
          ["SMPIT", "7B", "30", "17"],
          ["PKBM", "Paket B-1", "22", "11"],
        ],
        hidden: "Nama dan nomor orang tua.",
      },
      {
        slug: "kartu",
        title: "Kartu Siswa",
        desc: "Kartu yang sudah terbit dan yang perlu dicetak ulang.",
        columns: ["Unit", "Terbit", "Cetak ulang", "Belum"],
        rows: [
          ["SMPIT", "268", "4", "0"],
          ["PKBM", "144", "1", "0"],
        ],
        hidden: "Foto dan data murid.",
      },
    ],
  },
  {
    key: "aset-sq",
    name: "Aset SQ",
    status: "jalan",
    ket: "Inventaris: apa yang dimiliki, di mana, dan siapa pemegangnya.",
    head: { value: "1.240", label: "aset tercatat" },
    kpis: [
      { label: "Aset tercatat", value: "1.240", sub: "barang" },
      { label: "Nilai perolehan", value: "Rp 3,8 M", sub: "seluruh aset" },
      { label: "Dipegang pegawai", value: "212", sub: "barang" },
      { label: "Rusak atau hilang", value: "17", sub: "barang", attention: true },
    ],
    panels: [
      {
        title: "Aset per lokasi",
        sub: "Jumlah barang tercatat.",
        chart: {
          kind: "bars",
          items: [
            { label: "Gedung SMPIT", value: 480 },
            { label: "Asrama", value: 390 },
            { label: "Kantor Yayasan", value: 210 },
            { label: "PKBM", value: 160 },
          ],
        },
      },
      {
        title: "Kondisi aset",
        sub: "Bagian tiap kondisi dari 1.240 barang.",
        chart: {
          kind: "seg",
          unit: " barang",
          items: [
            { label: "Baik", value: 1150 },
            { label: "Diperbaiki", value: 73 },
            { label: "Rusak", value: 12 },
            { label: "Hilang", value: 5 },
          ],
        },
      },
    ],
    reports: [
      {
        slug: "aset",
        title: "Lihat aset",
        chartColumn: 1,
        desc: "Jumlah dan nilai aset per kategori.",
        columns: ["Kategori", "Jumlah", "Nilai perolehan", "Kondisi baik"],
        rows: [
          ["Elektronik", "214", "Rp 1,1 M", "94%"],
          ["Mebel", "760", "Rp 0,9 M", "97%"],
          ["Kendaraan", "6", "Rp 1,2 M", "100%"],
        ],
        hidden: "Nomor seri dan dokumen pembelian.",
        next: { route: "/aplikasi/aset-sq/aset/elektronik", desc: "daftar barang satu kategori" },
      },
      {
        slug: "kondisi",
        title: "Kondisi dan perbaikan",
        desc: "Barang rusak, hilang, atau sedang diperbaiki.",
        columns: ["Barang", "Lokasi", "Kondisi", "Sejak"],
        rows: [
          ["Proyektor R-204", "Gedung SMPIT", "Rusak", "12 Nov 2026"],
          ["Laptop L-031", "Kantor Yayasan", "Diperbaiki", "2 Des 2026"],
        ],
        hidden: "Biaya perbaikan per vendor.",
      },
      {
        slug: "pemegang",
        title: "Pemegang aset",
        chartColumn: 2,
        desc: "Barang yang sedang dipegang pegawai, per unit.",
        columns: ["Unit", "Pemegang", "Barang", "Belum dikembalikan"],
        rows: [
          ["SMPIT", "38", "96", "2"],
          ["Kantor Yayasan", "12", "54", "0"],
        ],
        hidden: "Nama pemegang.",
      },
    ],
  },
  {
    key: "karir-sq",
    name: "Karir SQ",
    status: "jalan",
    ket: "Rekrutmen: lowongan, pelamar, dan tahap seleksi.",
    head: { value: "3", label: "lowongan dibuka" },
    kpis: [
      { label: "Lowongan dibuka", value: "3", sub: "posisi" },
      { label: "Pelamar", value: "74", sub: "bulan ini" },
      { label: "Menunggu keputusan", value: "9", sub: "pelamar", attention: true },
    ],
    panels: [
      {
        title: "Pelamar per tahap",
        sub: "Semua lowongan yang sedang dibuka.",
        chart: {
          kind: "funnel",
          items: [
            { label: "Melamar", value: 74 },
            { label: "Lolos berkas", value: 31 },
            { label: "Wawancara", value: 14 },
            { label: "Diterima", value: 3 },
          ],
        },
      },
      {
        title: "Pelamar per lowongan",
        sub: "Bulan ini.",
        chart: {
          kind: "bars",
          items: [
            { label: "Musyrif asrama", value: 33 },
            { label: "Guru IPA", value: 28 },
            { label: "Staf TU", value: 13 },
          ],
        },
      },
    ],
    reports: [
      {
        slug: "lowongan",
        title: "Lowongan",
        chartColumn: 3,
        desc: "Posisi yang dibuka dan sudah berapa lama.",
        columns: ["Posisi", "Unit", "Dibuka", "Pelamar"],
        rows: [
          ["Guru IPA", "SMPIT", "1 Des 2026", "28"],
          ["Musyrif asrama", "Asrama", "20 Nov 2026", "33"],
          ["Staf TU", "PKBM", "10 Des 2026", "13"],
        ],
        hidden: "Nama dan berkas pelamar.",
      },
      {
        slug: "pelamar",
        title: "Pelamar per tahap",
        desc: "Jumlah pelamar di tiap tahap, per lowongan.",
        columns: ["Posisi", "Melamar", "Lolos berkas", "Wawancara", "Diterima"],
        rows: [
          ["Guru IPA", "28", "12", "5", "1"],
          ["Musyrif asrama", "33", "14", "6", "2"],
        ],
        hidden: "Nilai wawancara perorangan.",
      },
    ],
  },
  {
    key: "sekretariat-sq",
    name: "Sekretariat SQ",
    status: "jalan",
    ket: "Persuratan: nomor surat, surat masuk, disposisi, dan arsip.",
    head: { value: "46", label: "surat bulan ini" },
    kpis: [
      { label: "Surat keluar", value: "28", sub: "bulan ini" },
      { label: "Surat masuk", value: "18", sub: "bulan ini" },
      { label: "Belum didisposisi", value: "7", sub: "surat", attention: true },
    ],
    panels: [
      {
        title: "Surat masuk dan keluar",
        sub: "Per bulan, dua belas bulan terakhir.",
        chart: {
          kind: "area",
          periods: M,
          series: [
            { label: "Surat keluar", values: [14, 18, 16, 21, 19, 24, 17, 22, 20, 25, 27, 28] },
            { label: "Surat masuk", values: [9, 11, 10, 14, 12, 13, 10, 15, 11, 14, 17, 18] },
          ],
        },
      },
      {
        title: "Surat keluar per jenis",
        sub: "Tahun ini.",
        chart: {
          kind: "bars",
          items: [
            { label: "Keterangan", value: 204 },
            { label: "Undangan", value: 88 },
            { label: "Keputusan", value: 27 },
          ],
        },
      },
    ],
    reports: [
      {
        slug: "surat-masuk",
        title: "Surat masuk",
        desc: "Surat yang diterima dan status disposisinya.",
        columns: ["Tanggal", "Dari", "Perihal", "Disposisi"],
        rows: [
          ["18 Des", "Dinas Pendidikan", "Undangan rapat koordinasi", "Sudah"],
          ["19 Des", "Kemenag Kabupaten", "Pendataan lembaga", "Belum"],
        ],
        hidden: "Isi surat yang ditandai rahasia.",
      },
      {
        slug: "surat-keluar",
        title: "Surat keluar",
        chartColumn: 2,
        desc: "Surat yang diterbitkan, per jenis.",
        columns: ["Jenis", "Bulan ini", "Tahun ini"],
        rows: [
          ["Keputusan", "3", "27"],
          ["Undangan", "9", "88"],
          ["Keterangan", "16", "204"],
        ],
        hidden: "Isi surat yang ditandai rahasia.",
      },
      {
        slug: "disposisi",
        title: "Disposisi tertunda",
        desc: "Surat yang menunggu tindak lanjut, dari yang terlama.",
        columns: ["Surat", "Menunggu di", "Sejak"],
        rows: [
          ["Permohonan data", "Kepala TU", "5 hari"],
          ["Pendataan lembaga", "Kepala SMPIT", "2 hari"],
        ],
        hidden: "",
      },
    ],
  },
  {
    key: "kerja-sq",
    name: "Kerja SQ",
    status: "jalan",
    ket: "Papan kerja: program, tugas, dan anggaran tiap unit.",
    head: { value: "24", label: "program berjalan" },
    delta: "78% selesai tepat waktu",
    kpis: [
      { label: "Program berjalan", value: "24", sub: "di 4 unit" },
      { label: "Selesai tepat waktu", value: "78%", sub: "triwulan ini" },
      { label: "Anggaran terserap", value: "64%", sub: "dari rencana" },
      { label: "Tugas terlambat", value: "11", sub: "tugas", attention: true },
    ],
    panels: [
      {
        title: "Kemajuan program utama",
        sub: "Persen pekerjaan selesai tiap program.",
        chart: {
          kind: "meters",
          items: [
            { label: "Pelatihan guru", percent: 85, note: "PKBM · tenggat Jan 2027" },
            { label: "Akreditasi 2027", percent: 70, note: "SMPIT · tenggat Mar 2027" },
            { label: "Penerimaan murid baru", percent: 62, note: "Kantor Yayasan · tenggat Jul 2027" },
            { label: "Renovasi asrama putra", percent: 45, note: "Asrama · tenggat Jun 2027" },
            { label: "Wisuda tahfizh", percent: 20, note: "SMPIT · tenggat Mei 2027" },
          ],
        },
      },
      {
        title: "Tugas selesai per pekan",
        sub: "Dua belas pekan terakhir.",
        chart: { kind: "area", periods: W, series: [{ label: "Selesai", values: [18, 22, 19, 25, 28, 24, 30, 27, 33, 31, 36, 34] }] },
      },
      {
        title: "Pekerjaan terbuka per unit",
        sub: "Tugas yang belum selesai.",
        chart: {
          kind: "bars",
          items: [
            { label: "SMPIT", value: 42 },
            { label: "Kantor Yayasan", value: 31 },
            { label: "Asrama", value: 27 },
            { label: "PKBM", value: 19 },
          ],
        },
      },
    ],
    reports: [
      {
        slug: "program",
        title: "Program kerja",
        chartColumn: 3,
        desc: "Program tiap unit dan kemajuannya. Inilah cara organ melihat isi Kerja tanpa perlu akun di aplikasi Kerja.",
        columns: ["Program", "Unit", "Penanggung jawab", "Kemajuan", "Tenggat"],
        rows: [
          ["Akreditasi 2027", "SMPIT", "Kepala SMPIT", "70%", "Mar 2027"],
          ["Renovasi asrama putra", "Asrama", "Kepala Asrama", "45%", "Jun 2027"],
          ["Wisuda tahfizh", "SMPIT", "Koord. Tahfizh", "20%", "Mei 2027"],
        ],
        hidden: "Percakapan dan lampiran di dalam papan kerja.",
        next: { route: "/aplikasi/kerja-sq/program/akreditasi-2027", desc: "ringkasan satu program" },
      },
      {
        slug: "anggaran",
        title: "Anggaran program",
        chartColumn: 2,
        desc: "Rencana dan realisasi anggaran per program.",
        columns: ["Program", "Rencana", "Terpakai", "Sisa"],
        rows: [
          ["Akreditasi 2027", "Rp 85 jt", "Rp 52 jt", "Rp 33 jt"],
          ["Renovasi asrama putra", "Rp 420 jt", "Rp 180 jt", "Rp 240 jt"],
        ],
        hidden: "",
      },
      {
        slug: "terlambat",
        title: "Tugas terlambat",
        desc: "Tugas yang melewati tenggat, per unit.",
        columns: ["Unit", "Terlambat", "Terlama"],
        rows: [
          ["SMPIT", "5", "12 hari"],
          ["Kantor Yayasan", "4", "9 hari"],
          ["Asrama", "2", "3 hari"],
        ],
        hidden: "Nama pemegang tugas.",
      },
    ],
  },
  {
    key: "kirim-sq",
    name: "Kirim SQ",
    status: "jalan",
    ket: "Layanan pengirim pesan WhatsApp dan surel untuk semua aplikasi.",
    head: { value: "2.180", label: "pesan bulan ini" },
    kpis: [
      { label: "Pesan terkirim", value: "2.180", sub: "bulan ini" },
      { label: "Sampai ke penerima", value: "97%", sub: "dari yang dikirim" },
      { label: "Gagal kirim", value: "61", sub: "pesan", attention: true },
    ],
    panels: [
      {
        title: "Pesan terkirim per pekan",
        sub: "WhatsApp dan surel, dua belas pekan terakhir.",
        chart: { kind: "area", periods: W, series: [{ label: "Pesan", values: [310, 340, 295, 420, 480, 455, 510, 560, 530, 610, 640, 590] }] },
      },
      {
        title: "Pesan per aplikasi pengirim",
        sub: "Bulan ini.",
        chart: {
          kind: "bars",
          items: [
            { label: "SPMB SQ", value: 1240 },
            { label: "HCIS", value: 520 },
            { label: "Keluarga SQ", value: 310 },
            { label: "Karir SQ", value: 110 },
          ],
        },
      },
    ],
    reports: [
      {
        slug: "pengiriman",
        title: "Pengiriman",
        chartColumn: 1,
        desc: "Jumlah pesan per aplikasi dan tingkat sampainya.",
        columns: ["Aplikasi", "Terkirim", "Sampai", "Gagal"],
        rows: [
          ["SPMB SQ", "1.240", "98%", "22"],
          ["HCIS", "520", "95%", "26"],
          ["Keluarga SQ", "310", "97%", "9"],
        ],
        hidden: "Isi pesan dan nomor penerima.",
      },
    ],
  },
  {
    key: "al-quran",
    name: "Al-Qur'an",
    status: "jalan",
    ket: "Mushaf dan, bila diputuskan, catatan hafalan murid.",
    head: { value: "4,2 juz", label: "rata-rata hafalan" },
    kpis: [
      { label: "Menyetor pekan ini", value: "318", sub: "dari 412 murid" },
      { label: "Rata-rata hafalan", value: "4,2 juz", sub: "SMPIT" },
      { label: "Di bawah target", value: "46", sub: "murid", attention: true },
    ],
    panels: [
      {
        title: "Rata-rata hafalan per tingkat",
        sub: "Dalam juz.",
        chart: {
          kind: "cols",
          items: [
            { label: "Kelas 7", value: 2.4 },
            { label: "Kelas 8", value: 5 },
            { label: "Kelas 9", value: 7.1 },
          ],
        },
      },
      {
        title: "Murid yang menyetor per pekan",
        sub: "Dua belas pekan terakhir.",
        chart: { kind: "area", periods: W, series: [{ label: "Menyetor", values: [280, 292, 301, 288, 305, 310, 298, 312, 320, 315, 322, 318] }] },
      },
    ],
    reports: [
      {
        slug: "hafalan",
        title: "Capaian hafalan",
        chartColumn: 1,
        desc: "Usulan. Perlu diputuskan dulu apakah hafalan dicatat di aplikasi ini atau di Kesiswaan.",
        columns: ["Rombel", "Murid", "Rata-rata", "Capai target"],
        rows: [
          ["9A", "28", "7,1 juz", "82%"],
          ["8A", "30", "5,0 juz", "73%"],
          ["7A", "30", "2,4 juz", "77%"],
        ],
        hidden: "Capaian per murid.",
      },
    ],
  },
  {
    key: "akun-sq",
    name: "Akun SQ dan Admin SQ",
    status: "jalan",
    ket: "Pintu masuk semua aplikasi: satu akun untuk semuanya.",
    head: { value: "31", label: "akun aktif" },
    kpis: [
      { label: "Akun aktif", value: "31", sub: "dari 104 yang disiapkan" },
      { label: "Masuk 7 hari terakhir", value: "24", sub: "orang" },
      { label: "Menunggu aktivasi", value: "73", sub: "belum membuat kata sandi", attention: true },
    ],
    panels: [
      {
        title: "Akun yang sudah aktif",
        sub: "Dari seluruh akun pegawai yang disiapkan.",
        chart: {
          kind: "ring",
          percent: 30,
          caption: "31 dari 104 akun",
          items: [
            { label: "Kantor Yayasan", percent: 60, note: "9 dari 15" },
            { label: "SMPIT", percent: 27, note: "12 dari 44" },
            { label: "PKBM", percent: 25, note: "6 dari 24" },
          ],
        },
      },
      {
        title: "Akun berakses per aplikasi",
        sub: "Berapa akun memegang akses.",
        chart: {
          kind: "bars",
          items: [
            { label: "HCIS", value: 9 },
            { label: "Aset SQ", value: 3 },
            { label: "Karir SQ", value: 3 },
            { label: "Kesiswaan SQ", value: 2 },
            { label: "SPMB SQ", value: 2 },
          ],
        },
      },
    ],
    reports: [
      {
        slug: "aktivasi",
        title: "Status aktivasi",
        chartColumn: 2,
        desc: "Berapa akun yang sudah aktif di tiap unit.",
        columns: ["Unit", "Disiapkan", "Sudah aktif", "Belum"],
        rows: [
          ["SMPIT", "44", "12", "32"],
          ["PKBM", "24", "6", "18"],
          ["Kantor Yayasan", "15", "9", "6"],
        ],
        hidden: "Kata sandi dan riwayat masuk perorangan.",
      },
      {
        slug: "akses",
        title: "Akses per aplikasi",
        desc: "Berapa akun memegang akses ke tiap aplikasi, dan berapa pengelolanya.",
        columns: ["Aplikasi", "Akun berakses", "Pengelola"],
        rows: [
          ["HCIS", "9", "2"],
          ["Kesiswaan SQ", "2", "1"],
          ["Portal Organ", "1", "—"],
        ],
        hidden: "",
      },
    ],
  },
  {
    key: "keuangan",
    name: "Keuangan",
    status: "rancangan",
    ket: "Penerimaan, pengeluaran, SPP, dan anggaran.",
    head: { value: "Rp 1,2 M", label: "penerimaan bulan ini" },
    kpis: [
      { label: "Penerimaan", value: "Rp 1,2 M", sub: "bulan ini" },
      { label: "Pengeluaran", value: "Rp 0,9 M", sub: "bulan ini" },
      { label: "Saldo kas dan bank", value: "Rp 2,4 M", sub: "akhir bulan" },
      { label: "Tunggakan SPP", value: "Rp 186 jt", sub: "94 murid", attention: true },
    ],
    panels: [
      {
        title: "Penerimaan dan pengeluaran",
        sub: "Per bulan, dua belas bulan terakhir.",
        chart: {
          kind: "area",
          unit: "jt",
          periods: M,
          series: [
            { label: "Penerimaan", values: [980, 1010, 1040, 990, 1060, 1100, 1020, 1090, 1080, 1150, 1120, 1200] },
            { label: "Pengeluaran", values: [860, 880, 910, 900, 930, 890, 940, 960, 920, 950, 930, 900] },
          ],
        },
      },
      {
        title: "Serapan anggaran per unit",
        sub: "Realisasi terhadap anggaran tahun berjalan.",
        chart: {
          kind: "meters",
          items: [
            { label: "Kantor Yayasan", percent: 58, note: "Rp 0,7 M dari Rp 1,2 M" },
            { label: "Asrama", percent: 54, note: "Rp 1,5 M dari Rp 2,8 M" },
            { label: "SMPIT", percent: 50, note: "Rp 3,1 M dari Rp 6,2 M" },
            { label: "PKBM", percent: 47, note: "Rp 0,9 M dari Rp 1,9 M" },
          ],
        },
      },
      {
        title: "Tunggakan SPP per unit",
        sub: "Jumlah yang belum dibayar.",
        chart: {
          kind: "bars",
          unit: "jt",
          items: [
            { label: "SMPIT", value: 128 },
            { label: "PKBM", value: 58 },
          ],
        },
      },
    ],
    reports: [
      {
        slug: "arus-kas",
        title: "Arus kas",
        desc: "Penerimaan dan pengeluaran per pos.",
        columns: ["Pos", "Bulan ini", "Tahun berjalan", "Dari anggaran"],
        rows: [
          ["SPP", "Rp 820 jt", "Rp 4,7 M", "96%"],
          ["Donasi", "Rp 140 jt", "Rp 0,8 M", "110%"],
          ["Gaji", "Rp 310 jt", "Rp 1,8 M", "99%"],
        ],
        hidden: "Rincian transaksi satu per satu.",
      },
      {
        slug: "tunggakan",
        title: "Tunggakan SPP",
        chartColumn: 2,
        desc: "Tunggakan per unit dan umurnya.",
        columns: ["Unit", "Murid menunggak", "Jumlah", "Lebih dari 3 bulan"],
        rows: [
          ["SMPIT", "61", "Rp 128 jt", "14"],
          ["PKBM", "33", "Rp 58 jt", "9"],
        ],
        hidden: "Nama murid dan keluarga yang menunggak.",
      },
      {
        slug: "anggaran",
        title: "Realisasi anggaran",
        chartColumn: 3,
        desc: "Rencana dan realisasi per unit.",
        columns: ["Unit", "Anggaran", "Realisasi", "Serapan"],
        rows: [
          ["SMPIT", "Rp 6,2 M", "Rp 3,1 M", "50%"],
          ["Asrama", "Rp 2,8 M", "Rp 1,5 M", "54%"],
        ],
        hidden: "",
      },
    ],
  },
  {
    key: "sosial-dakwah",
    name: "Sosial & Dakwah",
    status: "rancangan",
    ket: "Donasi, penyaluran, dan kegiatan dakwah.",
    head: { value: "Rp 140 jt", label: "donasi bulan ini" },
    kpis: [
      { label: "Donasi masuk", value: "Rp 140 jt", sub: "bulan ini" },
      { label: "Disalurkan", value: "Rp 96 jt", sub: "bulan ini" },
      { label: "Penerima manfaat", value: "312", sub: "orang" },
    ],
    panels: [
      {
        title: "Donasi masuk per bulan",
        sub: "Dalam juta rupiah, enam bulan terakhir.",
        chart: {
          kind: "cols",
          items: [
            { label: "Jul", value: 70 },
            { label: "Agu", value: 88 },
            { label: "Sep", value: 95 },
            { label: "Okt", value: 120 },
            { label: "Nov", value: 110 },
            { label: "Des", value: 140 },
          ],
        },
      },
      {
        title: "Penyaluran per program",
        sub: "Bagian tiap program dari Rp 96 jt bulan ini.",
        chart: {
          kind: "seg",
          unit: " jt",
          items: [
            { label: "Beasiswa tahfizh", value: 70 },
            { label: "Santunan", value: 26 },
          ],
        },
      },
    ],
    reports: [
      {
        slug: "donasi",
        title: "Donasi",
        chartColumn: 1,
        desc: "Donasi masuk per program.",
        columns: ["Program", "Bulan ini", "Donatur"],
        rows: [
          ["Beasiswa tahfizh", "Rp 82 jt", "41"],
          ["Wakaf asrama", "Rp 58 jt", "17"],
        ],
        hidden: "Nama donatur yang meminta dirahasiakan.",
      },
      {
        slug: "penyaluran",
        title: "Penyaluran",
        chartColumn: 1,
        desc: "Ke mana dana disalurkan.",
        columns: ["Program", "Disalurkan", "Penerima"],
        rows: [
          ["Beasiswa tahfizh", "Rp 70 jt", "56 murid"],
          ["Santunan", "Rp 26 jt", "256 orang"],
        ],
        hidden: "Nama penerima.",
      },
    ],
  },
  {
    key: "rapat-sq",
    name: "Rapat SQ",
    status: "rancangan",
    ket: "Agenda, notula, keputusan rapat, dan tindak lanjutnya.",
    head: { value: "23", label: "tindak lanjut terbuka" },
    kpis: [
      { label: "Rapat", value: "6", sub: "bulan ini" },
      { label: "Keputusan tercatat", value: "139", sub: "tahun ini" },
      { label: "Tindak lanjut belum selesai", value: "23", sub: "butir", attention: true },
    ],
    panels: [
      {
        title: "Tindak lanjut yang selesai",
        sub: "Per organ, tahun ini.",
        chart: {
          kind: "meters",
          items: [
            { label: "Pembina", percent: 88, note: "22 dari 25 butir" },
            { label: "Pengurus", percent: 84, note: "71 dari 85 butir" },
            { label: "Pengawas", percent: 79, note: "23 dari 29 butir" },
          ],
        },
      },
      {
        title: "Keputusan rapat per bulan",
        sub: "Enam bulan terakhir.",
        chart: {
          kind: "cols",
          items: [
            { label: "Jul", value: 9 },
            { label: "Agu", value: 12 },
            { label: "Sep", value: 10 },
            { label: "Okt", value: 14 },
            { label: "Nov", value: 13 },
            { label: "Des", value: 11 },
          ],
        },
      },
    ],
    reports: [
      {
        slug: "keputusan",
        title: "Keputusan rapat",
        chartColumn: 2,
        desc: "Keputusan per rapat. Terhubung ke menu Keputusan yang sudah ada di portal ini.",
        columns: ["Rapat", "Tanggal", "Keputusan", "Selesai"],
        rows: [
          ["Pengurus", "12 Des", "8", "5"],
          ["Pembina", "2 Des", "3", "3"],
        ],
        hidden: "Notula yang ditandai tertutup.",
      },
      {
        slug: "tindak-lanjut",
        title: "Tindak lanjut",
        desc: "Butir yang belum selesai, dari yang terlama.",
        columns: ["Butir", "Penanggung jawab", "Tenggat", "Status"],
        rows: [
          ["Revisi RKAT 2027", "Bendahara", "31 Des", "Berjalan"],
          ["SK pembina asrama", "Sekretaris", "20 Des", "Terlambat"],
        ],
        hidden: "",
      },
    ],
  },
  {
    key: "sq-learning-center",
    name: "SQ Learning Center",
    status: "rancangan",
    ket: "Pelatihan pegawai: materi wajib dan penyelesaiannya.",
    head: { value: "72%", label: "pelatihan wajib selesai" },
    kpis: [
      { label: "Pelatihan wajib selesai", value: "72%", sub: "seluruh pegawai" },
      { label: "Sedang berjalan", value: "4", sub: "pelatihan" },
      { label: "Belum ikut sama sekali", value: "14", sub: "pegawai", attention: true },
    ],
    panels: [
      {
        title: "Penyelesaian pelatihan wajib",
        sub: "Per unit.",
        chart: {
          kind: "meters",
          items: [
            { label: "SMPIT", percent: 80, note: "33 dari 41 pegawai" },
            { label: "Asrama", percent: 71, note: "15 dari 21 pegawai" },
            { label: "Kantor Yayasan", percent: 69, note: "9 dari 13 pegawai" },
            { label: "PKBM", percent: 64, note: "14 dari 22 pegawai" },
          ],
        },
      },
      {
        title: "Peserta pelatihan per bulan",
        sub: "Enam bulan terakhir.",
        chart: {
          kind: "cols",
          items: [
            { label: "Jul", value: 18 },
            { label: "Agu", value: 24 },
            { label: "Sep", value: 31 },
            { label: "Okt", value: 27 },
            { label: "Nov", value: 36 },
            { label: "Des", value: 42 },
          ],
        },
      },
    ],
    reports: [
      {
        slug: "pelatihan",
        title: "Pelatihan",
        chartColumn: 1,
        desc: "Pelatihan yang berjalan dan pesertanya.",
        columns: ["Pelatihan", "Peserta", "Selesai", "Tenggat"],
        rows: [
          ["Orientasi pegawai baru", "12", "9", "31 Des"],
          ["Perlindungan anak", "97", "70", "31 Jan"],
        ],
        hidden: "Nilai ujian perorangan.",
      },
    ],
  },
];

export function findApplication(key: string): SuiteApplication | undefined {
  return SUITE_APPLICATIONS.find((application) => application.key === key);
}

export function findReport(application: SuiteApplication, slug: string): SuiteReport | undefined {
  return application.reports.find((report) => report.slug === slug);
}

/**
 * The bar chart above a report's table, drawn from one of the table's own columns so the two can
 * never disagree. The column is the one named in `chartColumn`, else the first after the label
 * whose every cell reads as a figure. A table with no such column gets no chart.
 */
export function reportChart(report: SuiteReport): { title: string; chart: PanelChart } | null {
  let column = report.chartColumn ?? 0;
  if (!column) {
    for (let candidate = 1; candidate < report.columns.length && !column; candidate += 1) {
      if (report.rows.every((row) => !Number.isNaN(parseFigure(row[candidate])))) column = candidate;
    }
  }
  if (!column || report.rows.some((row) => Number.isNaN(parseFigure(row[column])))) return null;
  // Where the first column repeats, as a unit does across its classes, the bar is named by the
  // first two columns together, so two bars never carry the same label.
  const unique = new Set(report.rows.map((row) => row[0])).size === report.rows.length;
  return {
    title: `${report.columns[column]} per ${(report.columns[unique ? 0 : 1] ?? "").toLowerCase()}`,
    chart: {
      kind: "bars",
      items: report.rows.map((row) => ({
        label: unique ? row[0]! : `${row[0]} · ${row[1]}`,
        value: parseFigure(row[column]),
        display: row[column]!,
      })),
    },
  };
}

/**
 * The example panels the Ringkasan draws, chosen so the page shows a variety of shapes. Only
 * applications that publish nothing real appear here: where an application already reports, the
 * Ringkasan draws its real charts instead, and an example of the same quantity beside them
 * would only invite the reader to compare an invented figure with a true one.
 */
export const OVERVIEW_PANELS: Array<{ key: string; panel: number }> = [
  { key: "spmb-sq", panel: 0 },
  { key: "keuangan", panel: 0 },
  { key: "kesiswaan-sq", panel: 1 },
  { key: "kerja-sq", panel: 0 },
  { key: "sekretariat-sq", panel: 0 },
  { key: "kirim-sq", panel: 1 },
  { key: "akun-sq", panel: 0 },
];

/** The lamps on the Ringkasan. Every one of these is an example, like everything else here. */
export const OVERVIEW_ALERTS: Array<{ key: string; value: string; text: string; report?: string }> = [
  { key: "spmb-sq", value: "37 murid diterima", text: "belum daftar ulang", report: "pembayaran" },
  { key: "kesiswaan-sq", value: "3 kamar asrama", text: "melebihi kapasitas", report: "asrama" },
  { key: "kerja-sq", value: "11 tugas", text: "melewati tenggat", report: "terlambat" },
  { key: "akun-sq", value: "73 akun", text: "belum diaktifkan", report: "aktivasi" },
  { key: "sekretariat-sq", value: "7 surat", text: "belum didisposisi", report: "disposisi" },
  { key: "keuangan", value: "94 murid", text: "menunggak SPP", report: "tunggakan" },
];

export interface SuiteCounts {
  diProduction: number;
  laporanNyata: number;
  contohLaporan: number;
  belumDibangun: number;
}

/** The four figures above the application list. `liveKeys` is what really reported today. */
export function suiteCounts(liveKeys: ReadonlySet<string>): SuiteCounts {
  return {
    diProduction: SUITE_APPLICATIONS.filter((a) => a.status !== "rancangan").length,
    laporanNyata: SUITE_APPLICATIONS.filter((a) => liveKeys.has(a.key)).length,
    contohLaporan: SUITE_APPLICATIONS.reduce((sum, a) => sum + a.reports.length, 0),
    belumDibangun: SUITE_APPLICATIONS.filter((a) => a.status === "rancangan").length,
  };
}
