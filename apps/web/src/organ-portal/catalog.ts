import type { GovernanceChart, GovernanceMetric } from "@/types";

/**
 * ORGAN-IMPL-001 §3 (owner, 2026-12-21): what the Portal Organ shows about the rest of SQ Suite.
 *
 * Two kinds of thing live here, and they must never be confused with one another:
 *
 *  - `status` and `reportState`: the real standing of each application, taken from
 *    `docs/product/struktur-sq-suite.md` (STRUKTUR-001) and checked against the server on
 *    CHECKED_ON. This is honest, dated information about the plan, not live data.
 *  - `sample`: an EXAMPLE report. Every figure in it is invented. It exists so the organ can see
 *    the shape of the report an application will publish, and it is rendered only through
 *    `SamplePanel`, which stamps it "Contoh tampilan" and watermarks every chart. Nothing here is
 *    ever rendered as if it were a real figure.
 *
 * Real figures never pass through this file. They arrive from each application's own
 * `/governance/summary`, as `GovernanceSnapshot.cards`.
 */

/** The day the statuses below were last checked against production. */
export const CATALOG_CHECKED_ON = "2026-12-21";

export type AppStatus = "jalan" | "terpasang" | "dibangun" | "rancangan";

export type ReportState =
  /** The application publishes its report to this portal today; its card holds real figures. */
  | "aktif"
  /** The application runs, but has not published a report face yet. */
  | "disiapkan"
  /** The application itself does not exist yet. */
  | "rencana"
  /** §3 rule 1: nothing for the organ to oversee. */
  | "tidak-perlu";

export interface SuiteApplication {
  key: string;
  name: string;
  /** What the application looks after, in one short phrase. */
  bidang: string;
  status: AppStatus;
  reportState: ReportState;
  /**
   * The real standing today, in the organ's own words: what the application is and how far it has
   * been rolled out. Never why its figures are small or nil — owner, 2026-12-21: "kalau memang
   * aplikasinya sudah hidup tapi masih nol biarkan nol". A line that reads as a defence of an
   * empty card does not belong here.
   */
  keadaan: string;
  /** What the organ will see once the report is live (STRUKTUR-001 §4). */
  isiLaporan: string;
  /** An invented example of that report. Absent where no report is planned. */
  sample?: { metrics: GovernanceMetric[]; chart: GovernanceChart };
}

const SAMPLE_AS_OF = "contoh";

/** `Omit` over a union keeps only the shared keys, so it has to distribute over the chart kinds. */
type ChartSpec = GovernanceChart extends infer Kind ? (Kind extends GovernanceChart ? Omit<Kind, "dataAsOf"> : never) : never;

function chart(spec: ChartSpec): GovernanceChart {
  return { ...spec, dataAsOf: SAMPLE_AS_OF } as GovernanceChart;
}

const BULAN = ["2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"];

/**
 * STRUKTUR-001 §5.2 and §4, in the order the organ reads them: the applications already
 * reporting first, then those being prepared, then those still on the drawing board.
 */
export const SUITE_APPLICATIONS: SuiteApplication[] = [
  {
    key: "hcis",
    name: "HCIS",
    bidang: "Kepegawaian",
    status: "terpasang",
    reportState: "aktif",
    keadaan:
      "Terpasang di production dan sudah melapor ke portal ini dengan data sungguhan; pembukaan ke seluruh pegawai masih disiapkan.",
    isiLaporan: "Ringkasan SDM, daftar pegawai, persetujuan cuti.",
  },
  {
    key: "aset-sq",
    name: "Aset SQ",
    bidang: "Aset dan serah terima",
    status: "jalan",
    reportState: "aktif",
    keadaan: "Berjalan di production; laporannya sudah tersambung ke portal ini.",
    isiLaporan: "Ringkasan aset: jumlah, kondisi, dan pemegangnya.",
  },
  {
    key: "karir-sq",
    name: "Karir SQ",
    bidang: "Rekrutmen",
    status: "jalan",
    reportState: "aktif",
    keadaan: "Berjalan di production; laporannya sudah tersambung ke portal ini.",
    isiLaporan: "Ringkasan rekrutmen dan keputusan kebutuhan tenaga.",
  },
  {
    key: "kesiswaan-sq",
    name: "Kesiswaan SQ",
    bidang: "Murid, kelas, asrama",
    status: "jalan",
    reportState: "disiapkan",
    keadaan: "Tahap pertama berjalan sejak 17 Desember 2026: induk murid, rombel, kamar, dan penetapan pembina. Kehadiran menyusul.",
    isiLaporan: "Jumlah murid per unit, mutasi masuk dan keluar, serta kehadiran.",
    sample: {
      metrics: [
        { key: "murid", label: "Murid aktif", value: 612, unit: "orang", headline: true },
        { key: "rombel", label: "Rombongan belajar", value: 24, unit: "unit" },
        { key: "masuk", label: "Mutasi masuk tahun ini", value: 37, unit: "orang" },
        { key: "keluar", label: "Mutasi keluar tahun ini", value: 9, unit: "orang" },
      ],
      chart: chart({
        key: "murid-unit",
        kind: "ranking",
        title: "Murid per unit",
        unit: "orang",
        items: [
          { label: "Pesantren Tahfizh", value: 236 },
          { label: "SDIT", value: 198 },
          { label: "Taman Tahfizh", value: 112 },
          { label: "Madrasah Diniyah", value: 66 },
        ],
      }),
    },
  },
  {
    key: "spmb-sq",
    name: "SPMB SQ",
    bidang: "Penerimaan murid baru",
    status: "jalan",
    reportState: "disiapkan",
    keadaan: "Berjalan untuk panitia (peminat dan kotak masuk WhatsApp); pendaftaran keluarga sudah terpasang dan menunggu dibuka.",
    isiLaporan: "Ringkasan pendaftaran: peminat, pendaftar, hasil seleksi, dan daftar ulang.",
    sample: {
      metrics: [
        { key: "pendaftar", label: "Pendaftar", value: 410, unit: "orang", headline: true },
        { key: "diterima", label: "Diterima", value: 265, unit: "orang" },
        { key: "daftar-ulang", label: "Sudah daftar ulang", value: 231, unit: "orang" },
        { key: "kuota", label: "Keterisian kuota", value: 88, unit: "persen" },
      ],
      chart: chart({
        key: "corong",
        kind: "stages",
        title: "Perjalanan pendaftar",
        unit: "orang",
        items: [
          { label: "Peminat", value: 740 },
          { label: "Mendaftar", value: 410 },
          { label: "Ikut seleksi", value: 352 },
          { label: "Diterima", value: 265 },
          { label: "Daftar ulang", value: 231 },
        ],
      }),
    },
  },
  {
    key: "keluarga-sq",
    name: "Keluarga SQ",
    bidang: "Portal keluarga dan Kartu Siswa",
    status: "terpasang",
    reportState: "disiapkan",
    keadaan: "Terpasang di production (akun keluarga dan Kartu Siswa); pembukaan ke keluarga belum dijadwalkan.",
    isiLaporan: "Jumlah keluarga yang sudah memakai portal dan Kartu Siswa yang terbit.",
    sample: {
      metrics: [
        { key: "keluarga", label: "Keluarga aktif", value: 448, unit: "unit", headline: true },
        { key: "kartu", label: "Kartu Siswa terbit", value: 596, unit: "item" },
        { key: "login", label: "Keluarga sudah masuk", value: 71, unit: "persen" },
      ],
      chart: chart({
        key: "pemakaian",
        kind: "trend",
        title: "Keluarga yang sudah masuk portal",
        unit: "unit",
        periods: BULAN,
        series: [{ key: "keluarga", label: "Keluarga", mark: "line", values: [48, 126, 203, 268, 301, 318] }],
      }),
    },
  },
  {
    key: "sekretariat-sq",
    name: "Sekretariat SQ",
    bidang: "Surat dan arsip SK",
    status: "jalan",
    reportState: "disiapkan",
    keadaan: "Sudah dinyalakan di production: nomor surat, surat masuk, dan arsip SK.",
    isiLaporan: "Ringkasan surat keluar dan masuk, serta SK yang berlaku.",
    sample: {
      metrics: [
        { key: "keluar", label: "Surat keluar bulan ini", value: 63, unit: "item", headline: true },
        { key: "masuk", label: "Surat masuk belum didisposisi", value: 7, unit: "item", tone: "attention" },
        { key: "sk", label: "SK berlaku", value: 184, unit: "item" },
      ],
      chart: chart({
        key: "surat-bulan",
        kind: "trend",
        title: "Surat keluar dan masuk per bulan",
        unit: "item",
        periods: BULAN,
        series: [
          { key: "keluar", label: "Keluar", mark: "bar", values: [41, 52, 48, 57, 60, 63] },
          { key: "masuk", label: "Masuk", mark: "bar", values: [28, 31, 25, 36, 33, 29] },
        ],
      }),
    },
  },
  {
    key: "kerja-sq",
    name: "Kerja SQ",
    bidang: "Papan kerja unit dan kepanitiaan",
    status: "jalan",
    reportState: "disiapkan",
    keadaan: "Tahap pertama berjalan di production: papan kerja unit dan kepanitiaan.",
    isiLaporan: "Pekerjaan yang lewat tenggat, beban per unit, dan penyerapan anggaran kegiatan.",
    sample: {
      metrics: [
        { key: "berjalan", label: "Pekerjaan berjalan", value: 86, unit: "item", headline: true },
        { key: "lewat", label: "Lewat tenggat", value: 11, unit: "item", tone: "attention" },
        { key: "serapan", label: "Serapan anggaran kegiatan", value: 62, unit: "persen" },
      ],
      chart: chart({
        key: "beban-unit",
        kind: "composition",
        title: "Pekerjaan per unit",
        unit: "item",
        parts: [
          { key: "jalan", label: "Berjalan" },
          { key: "lewat", label: "Lewat tenggat" },
        ],
        items: [
          { label: "Pesantren Tahfizh", values: [24, 3] },
          { label: "SDIT", values: [21, 5] },
          { label: "General Affair", values: [17, 2] },
          { label: "Sekretariat", values: [13, 1] },
        ],
      }),
    },
  },
  {
    key: "keuangan",
    name: "Keuangan",
    bidang: "Tagihan, SPP, kas dan bank, anggaran",
    status: "rancangan",
    reportState: "rencana",
    keadaan: "Masih rancangan (KEU-001); aplikasinya belum dibangun.",
    isiLaporan: "Laporan keuangan yayasan: penerimaan, pengeluaran, dan posisi anggaran.",
    sample: {
      metrics: [
        { key: "penerimaan", label: "Penerimaan bulan ini", value: 486000000, unit: "rupiah", headline: true },
        { key: "pengeluaran", label: "Pengeluaran bulan ini", value: 421000000, unit: "rupiah" },
        { key: "tunggakan", label: "Tunggakan SPP", value: 52000000, unit: "rupiah", tone: "attention" },
        { key: "serapan", label: "Serapan anggaran tahun ini", value: 74, unit: "persen" },
      ],
      chart: chart({
        key: "kas",
        kind: "trend",
        title: "Penerimaan dan pengeluaran per bulan",
        unit: "rupiah",
        periods: BULAN,
        series: [
          { key: "penerimaan", label: "Penerimaan", mark: "bar", values: [452000000, 467000000, 441000000, 478000000, 470000000, 486000000] },
          { key: "pengeluaran", label: "Pengeluaran", mark: "line", values: [403000000, 418000000, 409000000, 432000000, 414000000, 421000000] },
        ],
      }),
    },
  },
  {
    key: "sosial-dakwah",
    name: "Sosial & Dakwah",
    bidang: "Donasi, beasiswa, bantuan",
    status: "rancangan",
    reportState: "rencana",
    keadaan: "Masih rancangan (SOS-001); aplikasinya belum dibangun.",
    isiLaporan: "Laporan donasi yang masuk dan penyalurannya, serta beasiswa yang berjalan.",
    sample: {
      metrics: [
        { key: "donasi", label: "Donasi tahun ini", value: 318000000, unit: "rupiah", headline: true },
        { key: "donatur", label: "Donatur aktif", value: 164, unit: "orang" },
        { key: "beasiswa", label: "Anak asuh berjalan", value: 48, unit: "orang" },
        { key: "salur", label: "Sudah disalurkan", value: 81, unit: "persen" },
      ],
      chart: chart({
        key: "donasi-bulan",
        kind: "trend",
        title: "Donasi masuk per bulan",
        unit: "rupiah",
        periods: BULAN,
        series: [{ key: "donasi", label: "Donasi", mark: "bar", values: [41000000, 38000000, 52000000, 47000000, 63000000, 58000000] }],
      }),
    },
  },
  {
    key: "rapat-sq",
    name: "Rapat SQ",
    bidang: "Rapat, notulen, daftar keputusan",
    status: "rancangan",
    reportState: "rencana",
    keadaan: "Masih rancangan; aplikasinya belum dibangun.",
    isiLaporan: "Daftar keputusan rapat dan tindak lanjutnya.",
    sample: {
      metrics: [
        { key: "rapat", label: "Rapat tahun ini", value: 54, unit: "item", headline: true },
        { key: "keputusan", label: "Keputusan tercatat", value: 139, unit: "item" },
        { key: "belum", label: "Tindak lanjut belum selesai", value: 23, unit: "item", tone: "attention" },
      ],
      chart: chart({
        key: "tindak-lanjut",
        kind: "target",
        title: "Tindak lanjut keputusan per organ",
        unit: "item",
        items: [
          { label: "Pengurus", target: 68, actual: 55 },
          { label: "Pengawas", target: 24, actual: 21 },
          { label: "Pembina", target: 12, actual: 9 },
        ],
      }),
    },
  },
  {
    key: "sq-learning-center",
    name: "SQ Learning Center",
    bidang: "Pelatihan dan pengembangan pegawai",
    status: "rancangan",
    reportState: "rencana",
    keadaan: "Masih rancangan (LND-001, ADR-0018); kodenya kini berada di dalam HCIS dan akan dipindahkan.",
    isiLaporan: "Penyelesaian pelatihan wajib dan jam pelatihan per unit.",
    sample: {
      metrics: [
        { key: "wajib", label: "Penyelesaian pelatihan wajib", value: 76, unit: "persen", headline: true },
        { key: "jam", label: "Rata-rata jam pelatihan", value: 18, unit: "hari" },
        { key: "belum", label: "Pegawai belum ikut sama sekali", value: 14, unit: "orang", tone: "attention" },
      ],
      chart: chart({
        key: "pelatihan-unit",
        kind: "target",
        title: "Penyelesaian pelatihan wajib per unit",
        unit: "persen",
        items: [
          { label: "Pesantren Tahfizh", target: 100, actual: 84 },
          { label: "SDIT", target: 100, actual: 79 },
          { label: "General Affair", target: 100, actual: 68 },
          { label: "Taman Tahfizh", target: 100, actual: 61 },
        ],
      }),
    },
  },
  {
    key: "kirim-sq",
    name: "Kirim SQ",
    bidang: "Kirim WhatsApp resmi untuk semua aplikasi",
    status: "jalan",
    reportState: "tidak-perlu",
    keadaan: "Berjalan di production sebagai layanan bersama.",
    isiLaporan: "Tidak perlu laporan sendiri: yang melapor adalah aplikasi pengirimnya (STRUKTUR-001 §3).",
  },
  {
    key: "al-quran",
    name: "Al-Qur'an",
    bidang: "Mushaf dan papan tilawah",
    status: "jalan",
    reportState: "tidak-perlu",
    keadaan: "Halaman depan berjalan; isi mushaf belum terpasang.",
    isiLaporan: "Tidak perlu laporan: bacaan pribadi (STRUKTUR-001 §3).",
  },
  {
    key: "akun-sq",
    name: "Akun SQ dan Admin SQ",
    bidang: "Login, SSO, akses, dan peran",
    status: "jalan",
    reportState: "tidak-perlu",
    keadaan: "Berjalan di production; menjadi pintu masuk semua aplikasi, termasuk portal ini.",
    isiLaporan: "Tidak perlu laporan: aplikasi platform (STRUKTUR-001 §3).",
  },
];

export const STATUS_LABEL: Record<AppStatus, string> = {
  jalan: "Berjalan",
  terpasang: "Terpasang, belum dibuka",
  dibangun: "Dibangun, belum dinyalakan",
  rancangan: "Rancangan",
};

export const REPORT_STATE_LABEL: Record<ReportState, string> = {
  aktif: "Laporan aktif",
  disiapkan: "Laporan disiapkan",
  rencana: "Aplikasi belum dibangun",
  "tidak-perlu": "Tanpa laporan organ",
};

/** The applications whose report is not live yet but is planned: what the sample sections show. */
export function plannedReports(): Array<SuiteApplication & { sample: NonNullable<SuiteApplication["sample"]> }> {
  return SUITE_APPLICATIONS.filter(
    (application): application is SuiteApplication & { sample: NonNullable<SuiteApplication["sample"]> } =>
      application.sample !== undefined,
  );
}

export interface SuiteCounts {
  /** Applications already installed on the production server, opened to their users or not. */
  diProduction: number;
  laporanAktif: number;
  laporanDisiapkan: number;
  belumDibangun: number;
}

/**
 * `liveKeys` are the applications whose card really arrived in this snapshot, so "Laporan aktif"
 * counts what the member can see right now rather than what the catalogue hopes for.
 */
export function suiteCounts(liveKeys: ReadonlySet<string>): SuiteCounts {
  return {
    diProduction: SUITE_APPLICATIONS.filter((application) => application.status === "jalan" || application.status === "terpasang").length,
    laporanAktif: SUITE_APPLICATIONS.filter((application) => liveKeys.has(application.key)).length,
    laporanDisiapkan: SUITE_APPLICATIONS.filter((application) => application.reportState === "disiapkan").length,
    belumDibangun: SUITE_APPLICATIONS.filter((application) => application.reportState === "rencana").length,
  };
}
