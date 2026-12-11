import type { Apresiasi, Jadwal, JenisSelesai, Kategori, Notifikasi, Peran, Warna } from "@/kerja/api";

/**
 * KERJA-001 §13: stored in UTC, shown in Asia/Jakarta, 24-hour clock. Jakarta has no daylight
 * saving, so a `datetime-local` value is read as +07:00 and never through the device's zone.
 */
const ZONE = "Asia/Jakarta";

export function formatTanggal(iso: string | null, withTime = true): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("id-ID", {
    timeZone: ZONE,
    day: "numeric",
    month: "short",
    year: "numeric",
    ...(withTime ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23" as const } : {}),
  }).format(new Date(iso));
}

/** `2026-11-20T09:00` (WIB) for a `datetime-local` input. */
export function toWibInput(iso: string | null): string {
  if (!iso) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "00";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}

/** The reverse: a WIB `datetime-local` value to an ISO instant, or null when empty. */
export function fromWibInput(value: string): string | null {
  if (!value) return null;
  return `${value.length === 16 ? `${value}:00` : value}+07:00`;
}

/** The WIB calendar date of an instant, for "today" and "overdue" decisions. */
export function wibDate(iso: string): string {
  return toWibInput(iso).slice(0, 10);
}

export function relatifTenggat(iso: string | null, now = new Date()): { teks: string; nada: "lewat" | "dekat" | "biasa" } | null {
  if (!iso) return null;
  const ms = Date.parse(iso) - now.getTime();
  if (ms < 0) return { teks: `Lewat ${formatTanggal(iso)}`, nada: "lewat" };
  if (ms < 86_400_000) return { teks: `Tenggat ${formatTanggal(iso)}`, nada: "dekat" };
  return { teks: `Tenggat ${formatTanggal(iso)}`, nada: "biasa" };
}

export const JENIS_SELESAI: Record<JenisSelesai, string> = { tuntas: "Tuntas", batal: "Batal", ditunda: "Ditunda" };

/** §5.1 column categories: the label and dot shown on the board and the chip colour in Pengaturan. */
export const KATEGORI: Record<Kategori, { nama: string; kelas: string; titik: string }> = {
  akan: { nama: "Akan", kelas: "bg-muted text-muted-foreground", titik: "bg-muted-foreground" },
  dikerjakan: { nama: "Dikerjakan", kelas: "bg-info-soft text-info-ink", titik: "bg-info-ink" },
  selesai: { nama: "Selesai", kelas: "bg-success-soft text-success-ink", titik: "bg-success-ink" },
  batal: { nama: "Batal", kelas: "bg-warning-soft text-warning-ink", titik: "bg-warning-ink" },
};

/**
 * Whether a column's own name already states its category ("Sedang dikerjakan", "Selesai"). The
 * board then shows only the coloured dot, not a chip that repeats the word.
 */
export function namaMenyebutKategori(nama: string, kategori: Kategori): boolean {
  return nama.toLowerCase().includes(KATEGORI[kategori].nama.toLowerCase());
}
export const PERAN: Record<Peran, string> = { pj: "Penanggung jawab", anggota: "Anggota", peninjau: "Peninjau" };

export const NOTIFIKASI: Record<Notifikasi["jenis"], string> = {
  mulai_h1hari: "Dimulai besok",
  mulai_h1jam: "Dimulai satu jam lagi",
  tenggat_h1hari: "Tenggat besok",
  tenggat_h1jam: "Tenggat satu jam lagi",
  penugasan: "Ditugaskan kepada Anda",
  sebutan: "Anda disebut",
};

export const RIWAYAT: Record<string, string> = {
  dibuat: "membuat kartu",
  disalin: "membuat kartu ini dari salinan",
  pindah_kolom: "memindah kartu",
  tambah_orang: "menugaskan",
  lepas_orang: "melepas",
  ubah_tenggat: "mengubah tenggat",
  ubah_mulai: "mengubah tanggal mulai",
  ubah_judul: "mengubah judul",
  ubah_uraian: "mengubah uraian",
  ditutup: "menutup kartu",
  dibuka: "membuka kembali kartu",
  diarsipkan: "mengarsipkan kartu",
  dipulihkan: "memulihkan kartu",
  ubah_kegiatan: "mengubah kegiatan program",
};

/** KERJA-IMPL-006: whole rupiah, the way staff write it: "Rp1.250.000". */
export function formatRupiah(value: number): string {
  return `Rp${new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(value)}`;
}

/** "2026-12" as "Des 2026". */
export function formatBulan(value: string | null): string {
  if (!value) return "—";
  const [tahun, bulan] = value.split("-");
  return `${BULAN[Number(bulan) - 1]?.slice(0, 3) ?? ""} ${tahun}`;
}

/**
 * A number typed the Indonesian way: "." groups thousands and "," is the decimal point ("1.250,5").
 * A lone "." with other than three digits after it ("7.5") is read as a decimal point. Anything
 * else, such as "1,2,3" or "1.25.0", is refused (null) rather than guessed.
 */
export function bacaAngka(text: string): number | null {
  const value = text.replace(/\s/g, "");
  if (!/^-?\d[\d.,]*$/.test(value)) return null;
  let normal: string;
  if (value.includes(",")) {
    if (value.split(",").length > 2 || !/^-?\d{1,3}(\.\d{3})*,\d+$|^-?\d+,\d+$/.test(value)) return null;
    normal = value.replace(/\./g, "").replace(",", ".");
  } else if (/^-?\d{1,3}(\.\d{3})+$/.test(value)) {
    normal = value.replace(/\./g, "");
  } else if (/^-?\d+(\.\d+)?$/.test(value)) {
    normal = value;
  } else {
    return null;
  }
  const number = Number(normal);
  return Number.isFinite(number) ? number : null;
}

const TRIWULAN = ["I", "II", "III", "IV"] as const;

/** KERJA-IMPL-006 §5.1: a period start ("2026-07-01") named the way staff say it. */
export function formatPeriode(jenis: "bulan" | "triwulan" | "semester" | "tahun", periode: string): string {
  const tahun = periode.slice(0, 4);
  const bulan = Number(periode.slice(5, 7));
  if (jenis === "tahun") return tahun;
  if (jenis === "semester") return `Semester ${bulan < 7 ? 1 : 2} ${tahun}`;
  if (jenis === "triwulan") return `Triwulan ${TRIWULAN[Math.floor((bulan - 1) / 3)] ?? ""} ${tahun}`;
  return formatBulan(periode.slice(0, 7));
}

/** Label colours as token pairs that read in both themes. */
/** Label colours live in a small dot; the chip itself stays neutral so a card is not a row of coloured pills. */
export const WARNA: Record<Warna, { nama: string; titik: string }> = {
  abu: { nama: "Abu", titik: "bg-muted-foreground" },
  merah: { nama: "Merah", titik: "bg-danger-ink" },
  oranye: { nama: "Oranye", titik: "bg-cat-task" },
  kuning: { nama: "Kuning", titik: "bg-cat-pay" },
  hijau: { nama: "Hijau", titik: "bg-success-ink" },
  teal: { nama: "Teal", titik: "bg-cat-attendance" },
  biru: { nama: "Biru", titik: "bg-cat-leave" },
  ungu: { nama: "Ungu", titik: "bg-cat-service" },
  "merah-muda": { nama: "Merah muda", titik: "bg-[#c2477a] dark:bg-[#e58cb0]" },
};

/** The parts of a WIB date for the date tile: day number and short month. */
export function tanggalTile(iso: string): { hari: string; bulan: string; jam: string } {
  const parts = new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(iso));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return { hari: get("day"), bulan: get("month").replace(".", ""), jam: `${get("hour")}.${get("minute")}` };
}

export function ukuranBerkas(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2).replace(".", ",")} GB`;
}

// ── KERJA-IMPL-002 §6: cetakan ──────────────────────────────────

export const HARI = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"] as const;
export const BULAN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"] as const;

export function teksJadwal(jadwal: Jadwal): string {
  if (jadwal.jenis === "harian") return "Setiap hari";
  if (jadwal.jenis === "mingguan") return `Setiap ${HARI[jadwal.hari - 1] ?? "minggu"}`;
  if (jadwal.jenis === "bulanan") return `Setiap bulan, tanggal ${jadwal.tanggal}`;
  return `Setiap tahun, ${jadwal.tanggal} ${BULAN[jadwal.bulan - 1] ?? ""}`.trim();
}

/** A day offset from the "tanggal jalan" the way staff already say it: hari H, H+3, H−2. */
export function teksOffset(offset: number | null): string {
  if (offset === null) return "—";
  if (offset === 0) return "hari H";
  return offset > 0 ? `H+${offset}` : `H−${-offset}`;
}

/** A plain `YYYY-MM-DD` (already a WIB calendar date) as "25 Des 2026". */
export function formatHari(ymd: string): string {
  return formatTanggal(`${ymd}T00:00:00+07:00`, false);
}

/** KERJA-IMPL-002 §20: who gave an apresiasi, as a sentence. "Anda dan Wakasek Kurikulum", "Kepala SMPIT dan 2 lainnya". */
export function teksPemberi(nilai: Apresiasi, sayaId: string | null): string {
  const saya = nilai.olehSaya && sayaId !== null;
  const nama = saya
    ? ["Anda", ...nilai.pemberi.filter((orang) => orang.id !== sayaId).map((orang) => orang.nama)]
    : nilai.pemberi.map((orang) => orang.nama);
  if (nama.length <= 1) return nama[0] ?? "";
  return nama.length === 2 ? `${nama[0]} dan ${nama[1]}` : `${nama[0]} dan ${nama.length - 1} lainnya`;
}

/** §21: two saved filters are the same filter when every key they carry is the same. */
export function samaPenyaring(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((key) => a[key] === b[key]);
}
