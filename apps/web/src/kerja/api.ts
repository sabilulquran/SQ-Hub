import { rememberHubUrl } from "@/components/hubLink";
import type { WorkspaceApplication } from "@/types";

/** Browser contract for `/api/kerja/*` and `/api/admin/kerja/*` (KERJA-IMPL-001 §2, §8). */

export type Peran = "pj" | "anggota" | "peninjau";
export type JenisSelesai = "tuntas" | "batal" | "ditunda";
export type Kategori = "akan" | "dikerjakan" | "selesai" | "batal";
export type Warna = "abu" | "merah" | "oranye" | "kuning" | "hijau" | "teal" | "biru" | "ungu" | "merah-muda";

export interface Orang {
  id: string;
  nama: string;
  aktif: boolean;
}

export interface KerjaContext {
  displayName: string;
  orang: { id: string; nama: string } | null;
  directoryTersedia: boolean;
  /** KERJA-IMPL-002 §7.1: false while no source of WhatsApp numbers exists. */
  waTersedia: boolean;
  pengelola: boolean;
  /** KERJA-IMPL-006 §4: budget versions waiting for this person's decision. */
  persetujuanMenunggu?: number;
}

export interface Label {
  id: string;
  nama: string;
  warna: Warna;
}

export interface KartuRingkas {
  id: string;
  ruangId: string;
  ruangNama: string;
  papanId: string;
  papanNama: string;
  kolomId: string;
  kolomNama: string;
  judul: string;
  mulaiPada: string | null;
  tenggatPada: string | null;
  selesaiJenis: JenisSelesai | null;
  arsip: boolean;
  posisi: string;
  label: Label[];
  orang: Orang[];
  ceklis: { selesai: number; total: number };
  komentar: number;
  lampiran: number;
}

export interface TugasSaya extends KartuRingkas {
  ditugaskanKeSaya: boolean;
  butirSaya: Array<{ id: string; nama: string; tenggatPada: string | null; selesai: boolean }>;
  tenggatEfektif: string | null;
  lewatTenggat: boolean;
}

export interface RuangRingkas {
  id: string;
  jenis: "tetap" | "panitia";
  nama: string;
  status: "aktif" | "arsip";
  berakhirPada: string | null;
  akanBerakhir: boolean;
  peran: Peran;
  kartuTerbuka: number;
  kartuLewatTenggat: number;
  /** KERJA-IMPL-002 §19.1: unread among the room's newest pengumuman; absent from an older API. */
  pengumumanBaru?: number;
}

export interface RuangDetail {
  id: string;
  jenis: "tetap" | "panitia";
  nama: string;
  unit: { id: string; nama: string | null } | null;
  status: "aktif" | "arsip";
  berakhirPada: string | null;
  peranSaya: Peran;
  papan: Array<{ id: string; nama: string }>;
  anggota: Array<Orang & { peran: Peran }>;
  kuota: { terpakai: number; batas: number };
  pengumumanBaru?: number;
}

export interface Papan {
  id: string;
  nama: string;
  /** `jenis` is absent from an older API (KERJA-IMPL-006 §2). */
  ruang: { id: string; nama: string; status: "aktif" | "arsip"; peranSaya: Peran; pengumumanBaru?: number; jenis?: "tetap" | "panitia" };
  papanRuang: Array<{ id: string; nama: string }>;
  label: Label[];
  anggota: Array<Orang & { peran: Peran }>;
  kategoriPerluTinjau: boolean;
  kolom: Array<{ id: string; nama: string; kategori: Kategori; menandaiSelesai: boolean; ditinjau: boolean; kartu: KartuRingkas[] }>;
}

/** KERJA-IMPL-002 §20: what can carry an apresiasi. */
export type JenisApresiasi = "kartu" | "komentar" | "lampiran" | "pengumuman";

/** KERJA-IMPL-002 §20: the apresiasi of one object, as this viewer sees it. */
export interface Apresiasi {
  /** How many people have given one. */
  jumlah: number;
  olehSaya: boolean;
  /** Whether this viewer may give one, or take back their own. */
  bisaSaya: boolean;
  pemberi: Orang[];
}

export interface Lampiran {
  id: string;
  nama: string;
  mime: string;
  ukuran: number;
  diunggahOleh: Orang;
  diunggahPada: string;
  diArsip: boolean;
  /** KERJA-IMPL-002 §20; absent from an older API. */
  apresiasi?: Apresiasi;
  /** KERJA-IMPL-003 §7.4: visible to the requester. False on every non-request card. */
  untukPengaju: boolean;
}

export interface Komentar {
  id: string;
  penulis: Orang;
  isi: string;
  dihapus: boolean;
  dibuatPada: string;
  disuntingPada: string | null;
  milikSaya: boolean;
  apresiasi?: Apresiasi;
  /** KERJA-IMPL-003 §11: which lane this comment is on. Permanent once written (D-6). */
  untukPengaju: boolean;
}

export interface KartuDetail {
  /** KERJA-IMPL-003 §11: present only on a card that came through a door. */
  pengaju?: {
    nama: string;
    pintuNama: string;
    dimintaPada: string | null;
    isian: Array<{ nama: string; nilai: string | string[] | null }>;
  } | null;
  id: string;
  /** `jenis` is absent from an older API. */
  ruang: { id: string; nama: string; peranSaya: Peran; status: "aktif" | "arsip"; jenis?: "tetap" | "panitia" };
  papan: { id: string; nama: string };
  kolom: { id: string; nama: string };
  judul: string;
  uraian: string;
  mulaiPada: string | null;
  tenggatPada: string | null;
  selesai: { jenis: JenisSelesai; pada: string; oleh: Orang } | null;
  arsip: boolean;
  dibuatOleh: Orang;
  dibuatPada: string;
  label: Label[];
  orang: Orang[];
  /** KERJA-IMPL-006 §3.4: the kegiatan this card works on; absent from an older API. */
  kegiatan?: KegiatanRingkas | null;
  apresiasi?: Apresiasi;
  ceklis: Array<{
    id: string;
    nama: string;
    kemajuan: { selesai: number; total: number };
    butir: Array<{ id: string; nama: string; tenggatPada: string | null; selesai: boolean; orang: Orang[]; lampiran: Lampiran[] }>;
  }>;
  komentar: Array<Komentar & { balasan: Komentar[] }>;
  lampiran: Lampiran[];
  riwayat: Array<{ aksi: string; aktor: Orang; pada: string; lama: Record<string, unknown> | null; baru: Record<string, unknown> | null }>;
}

export interface Notifikasi {
  id: string;
  jenis: "mulai_h1hari" | "mulai_h1jam" | "tenggat_h1hari" | "tenggat_h1jam" | "penugasan" | "sebutan";
  kartuId: string;
  judul: string;
  ruang: string;
  dibuatPada: string;
  dibaca: boolean;
  tenggatPada: string | null;
  mulaiPada: string | null;
}

export interface Calon {
  id: string;
  nama: string;
  unit: string | null;
  saran: Peran;
}

/** KERJA-IMPL-002 §21: a saved filter, of Tugas Saya or of one room. */
export type Penyaring =
  | { ruang?: string; status: "terbuka" | "selesai" | "semua" }
  | { papan: string; label?: string; orang?: string };

export interface Tampilan {
  id: string;
  nama: string;
  penyaring: Penyaring;
  /** False when the filter names a room, board, label or person that is no longer there (§21.2). */
  tersedia: boolean;
}

export interface DaftarTampilan {
  items: Tampilan[];
  /** How many tampilan one person keeps here (§21.3). */
  batas: number;
}

export class KerjaRequestError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "KerjaRequestError";
  }
}

type Method = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

async function request<T>(base: string, path: string, init: { method?: Method; body?: unknown } = {}): Promise<T> {
  const response = await fetch(`${base}${path}`, {
    method: init.method ?? "GET",
    credentials: "same-origin",
    cache: "no-store",
    headers: { Accept: "application/json", ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}) },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
  if (!response.ok) {
    const payload = (await response.json().catch(() => ({}))) as { error?: string; message?: string };
    throw new KerjaRequestError(response.status, payload.error ?? "unknown", payload.message ?? "Permintaan gagal.");
  }
  return (await response.json()) as T;
}

/** Same-origin JSON call; the session is the host-only `sq_kerja_session` cookie. */
export function kerjaFetch<T>(path: string, init: { method?: Method; body?: unknown } = {}): Promise<T> {
  return request<T>("/api/kerja", path, init);
}

export function kerjaAdminFetch<T>(path: string, init: { method?: Method; body?: unknown } = {}): Promise<T> {
  return request<T>("/api/admin/kerja", path, init);
}

/** KERJA-IMPL-002 §8 (D-15): one action over many cards. The server checks each card on its own
 * (§10): a card the viewer may not change is skipped and only counted, never changed. */
export interface HasilMassal {
  diubah: number;
  dilewati: number;
}

export type TindakanMassal =
  | { tindakan: "tugaskan"; kartu: string[]; orang: string[] }
  | { tindakan: "pindahkan"; kartu: string[]; kolom_id: string }
  | { tindakan: "beri_label"; kartu: string[]; label: string[] }
  | { tindakan: "tutup"; kartu: string[]; jenis: JenisSelesai }
  | { tindakan: "arsipkan"; kartu: string[] };

export function kerjaMassal(body: TindakanMassal): Promise<HasilMassal> {
  return kerjaFetch<HasilMassal>("/massal", { method: "POST", body });
}

/** §9: one file per request; size, kind and quota are checked by the server. */
export async function kerjaUpload(path: string, file: File): Promise<{ id: string; nama: string }> {
  const form = new FormData();
  form.append("berkas", file, file.name);
  const response = await fetch(`/api/kerja${path}`, { method: "POST", credentials: "same-origin", body: form, headers: { Accept: "application/json" } });
  if (!response.ok) {
    const payload = (await response.json().catch(() => ({}))) as { error?: string; message?: string };
    throw new KerjaRequestError(response.status, payload.error ?? "unknown", payload.message ?? "Unggahan gagal.");
  }
  return (await response.json()) as { id: string; nama: string };
}

export function lampiranUrl(id: string, unduh = false): string {
  return `/api/kerja/lampiran/${encodeURIComponent(id)}${unduh ? "?unduh=1" : ""}`;
}

// ---- KERJA-IMPL-003 (R2.1): permintaan ke ruang lain ----

export type JenisIsian = "teks" | "angka" | "uang" | "tanggal" | "pilihan" | "pilihan_ganda";
export type StatusPengaju = "diajukan" | "diterima" | "dikerjakan" | "ditunda" | "selesai";

export interface IsianPintu {
  id: string;
  nama: string;
  jenis: JenisIsian;
  wajib: boolean;
  pilihan: string[] | null;
}

export interface PintuTerbuka {
  id: string;
  nama: string;
  ruangNama: string;
  uraianBaku: string;
  isian: IsianPintu[];
}

export interface PermintaanRingkas {
  id: string;
  judul: string;
  uraian: string;
  dimintaPada: string | null;
  tenggatPada: string | null;
  diarsipkan: boolean;
  bolehBatal: boolean;
  status: StatusPengaju;
  pintu: { id: string; nama: string; ruangNama: string };
  selesai: { jenis: JenisSelesai; alasan: string | null; pada: string | null } | null;
}

export interface Permintaan extends PermintaanRingkas {
  penanggungJawab: Array<{ nama: string }>;
  isian: Array<{ nama: string; jenis: JenisIsian; nilai: string | string[] | null }>;
  komentar: Array<{ id: string; penulisNama: string; isi: string; dibuatPada: string; indukId: string | null }>;
  lampiran: Array<{ id: string; nama: string; mime: string; ukuran: number; diunggahPada: string; milikSaya: boolean }>;
}

export interface NotifikasiPengaju {
  belumDibaca: number;
  items: Array<{
    id: string;
    jenis: string;
    permintaanId: string;
    judul: string;
    pintuNama: string;
    status: StatusPengaju;
    dibuatPada: string;
    dibacaPada: string | null;
  }>;
}

/** The requester's own download route: a member's `/lampiran/:id` answers 404 to them. */
export function permintaanLampiranUrl(id: string, unduh = false): string {
  return `/api/kerja/permintaan/lampiran/${encodeURIComponent(id)}${unduh ? "?unduh=1" : ""}`;
}

/** §5.1: a door a penanggung jawab opens, as its own room sees it. */
export interface PintuKelola {
  id: string;
  nama: string;
  uraianBaku: string;
  papanId: string;
  kolomMasukId: string;
  aktif: boolean;
  permintaan: number;
  isian: Array<IsianPintu & { urutan: number }>;
}

/**
 * Who this browser is signed in as, whatever Kerja then decides about them (sq-core-app-shell.md).
 * Read from the session alone, so the account menu and the refusal screen can name the account
 * even when `/context` answers 403. Display name and username only — never the NIP or the NIK.
 */
export interface SesiKerja {
  displayName: string;
  username: string | null;
}

/** Null when nobody is signed in or the session cannot be read; then no account menu is shown. */
export async function loadKerjaSesi(): Promise<SesiKerja | null> {
  try {
    const body = await kerjaFetch<SesiKerja>("/sesi");
    return typeof body.displayName === "string" ? body : null;
  } catch {
    return null;
  }
}

/** HUB-IMPL-022: any failure returns null and the launcher shows the Kerja tile only. */
export async function loadKerjaLauncher(): Promise<WorkspaceApplication[] | null> {
  try {
    const body = await kerjaFetch<{ applications: WorkspaceApplication[] | null; hubUrl?: unknown }>("/launcher");
    // HUB-IMPL-025 §3: links back to SQ Hub carry this session's account.
    rememberHubUrl(body.hubUrl);
    return Array.isArray(body.applications) ? body.applications : null;
  } catch {
    return null;
  }
}

export function errorMessage(error: unknown, fallback = "Permintaan gagal. Coba lagi."): string {
  return error instanceof KerjaRequestError ? error.message : fallback;
}

/** KERJA-IMPL-002 §6: cetakan. `jadwal` set = "Tugas berulang", null = "Paket tugas". */
export type Jadwal =
  | { jenis: "harian" }
  | { jenis: "mingguan"; hari: number }
  | { jenis: "bulanan"; tanggal: number }
  | { jenis: "tahunan"; tanggal: number; bulan: number };

/** KERJA-IMPL-005 §3: a role rule on a baku card. A named person stays in `orang`. */
export type PeranJenis = "POSITION" | "UNIT" | "SUBJECT_MANAGER" | "SUBJECT";
export type Penugasan = { jenis: "POSITION" | "UNIT"; ref: string } | { jenis: "SUBJECT_MANAGER" | "SUBJECT" };
/** As the server shows it: `tersedia` false when the seat or unit is no longer active in the Directory. */
export type PenugasanTampil = Penugasan & { label: string; nama: string; tersedia: boolean };
/** The role-rule picker (pj only): names of active seats and units, no people. */
export interface PilihanPeran {
  jabatan: Array<{ id: string; nama: string; unit: string | null }>;
  unit: Array<{ id: string; nama: string }>;
}

export interface CetakanRingkas {
  id: string;
  nama: string;
  /** The server adds `sejak`, the day the schedule started counting (§6.3); it is never sent back. */
  jadwal: (Jadwal & { sejak?: string }) | null;
  lahirHMinus: number;
  aktif: boolean;
  terakhirJalanPada: string | null;
  berikutnya: { periode: string; lahirPada: string } | null;
}

export interface DaftarCetakan {
  peranSaya: Peran;
  batas: { kartu: number; butir: number };
  items: Array<CetakanRingkas & { jumlahKartu: number }>;
}

export interface CetakanKartu {
  id: string;
  papan: { id: string; nama: string };
  /** `tersedia` false: the column was removed or now closes cards; the card is born in the board's first open column. */
  kolom: { id: string; nama: string; tersedia: boolean };
  judul: string;
  uraian: string;
  mulaiOffsetHari: number | null;
  tenggatOffsetHari: number | null;
  /** `anggota` false: this person left the room and is skipped when the cetakan runs. */
  orang: Array<Orang & { anggota: boolean }>;
  penugasan: PenugasanTampil | null;
  label: Label[];
  ceklis: Array<{ nama: string; butir: Array<{ nama: string; offsetHari: number | null }> }>;
}

export interface CetakanDetail extends CetakanRingkas {
  ruang: { id: string; nama: string; status: "aktif" | "arsip"; peranSaya: Peran };
  dibuatOleh: Orang;
  dibuatPada: string;
  batas: { kartu: number; butir: number };
  kartu: CetakanKartu[];
  /** KERJA-IMPL-005 §4: `tanggalAcuan` is day H of that run (null before the field existed); `subjek` whom it was about. */
  jalan: Array<{ pada: string; oleh: Orang; periode: string | null; kartuDibuat: number; tanggalAcuan: string | null; subjek: Orang | null }>;
}

export interface CetakanBody {
  nama: string;
  jadwal: Jadwal | null;
  lahir_h_minus: number;
  kartu: Array<{
    kolom_id: string;
    judul: string;
    uraian: string;
    mulai_offset_hari: number | null;
    tenggat_offset_hari: number | null;
    orang: string[];
    penugasan: Penugasan | null;
    label: string[];
    ceklis: Array<{ nama: string; butir: Array<{ nama: string; offset_hari: number | null }> }>;
  }>;
}

/** KERJA-IMPL-005 §4: what a paket tugas is run for. Both optional. */
export interface JalanBody {
  tanggal_acuan?: string;
  subjek?: string;
}

/** KERJA-IMPL-002 §19: pengumuman ruang and penanda terbaca. */
export interface Pengumuman {
  id: string;
  penulis: Orang;
  /** Server-cleaned HTML. */
  isi: string;
  dibuatPada: string;
  /** How many of the room's current members have read it. */
  dibaca: number;
  dibacaSaya: boolean;
  apresiasi?: Apresiasi;
}

export interface DaftarPengumuman {
  peranSaya: Peran;
  /** The room's current members, every role: who a pengumuman is for. */
  anggota: number;
  items: Pengumuman[];
  /** Cursor for the next (older) page, or null on the last one. */
  berikutnya: string | null;
}

export interface PembacaPengumuman {
  sudah: Array<Orang & { peran: Peran; pada: string }>;
  belum: Array<Orang & { peran: Peran }>;
}

/** Someone who opened a card, with the first time they did. */
export type Pembaca = Orang & { pada: string };

/** KERJA-IMPL-006: program, kegiatan, baris anggaran rencana (ADR-0017 dimensions). */
export interface KegiatanRingkas {
  id: string;
  nama: string;
  program: { id: string; kode: string; nama: string };
}

export type StatusProgram = "aktif" | "selesai" | "batal";

export interface KemajuanKartu {
  terbuka: number;
  tuntas: number;
  batal: number;
  ditunda: number;
}

export interface DaftarProgram {
  ruang: { id: string; nama: string; jenis: "tetap" | "panitia"; status: "aktif" | "arsip"; peranSaya: Peran };
  tahun: number[];
  dapatMembuat: boolean;
  items: Array<{
    id: string; kode: string; tahun: number; nama: string; status: StatusProgram; mulai: string | null; selesai: string | null;
    rencana: number; kegiatan: number; kemajuan: KemajuanKartu;
    /** KERJA-IMPL-006 §5.2: active indicators and how many reached their target. */
    indikator: { total: number; tercapai: number };
  }>;
}

export interface BarisAnggaran {
  id: string;
  uraian: string;
  pos: string;
  posNama: string;
  posAktif: boolean;
  sumberDana: string;
  sumberDanaNama: string;
  sumberDanaAktif: boolean;
  volume: number;
  satuan: string;
  hargaSatuan: number;
  jumlah: number;
  /** "YYYY-MM" or null. */
  bulan: string | null;
}

export interface ProgramDetail {
  id: string;
  kode: string;
  tahun: number;
  nama: string;
  uraian: string;
  mulai: string | null;
  selesai: string | null;
  status: StatusProgram;
  unit: { id: string; nama: string | null };
  ruang: { id: string; nama: string; peranSaya: Peran; status: "aktif" | "arsip" };
  dapatKelola: boolean;
  dapatKerja: boolean;
  katalog: string;
  kegiatan: Array<{ id: string; nama: string; uraian: string; mulai: string | null; selesai: string | null; total: number; kemajuan: KemajuanKartu; baris: BarisAnggaran[] }>;
  total: number;
  perPos: Array<{ pos: string; nama: string; jenis: "pendapatan" | "belanja"; rencana: number; realisasi: number }>;
  perSumberDana: Array<{ kode: string; nama: string; pembatasan: "tanpa" | "dengan"; rencana: number }>;
  realisasi: { tersambung: boolean; total: number };
}

export interface KatalogDimensi {
  katalog: string;
  sumberDana: Array<{ kode: string; nama: string; pembatasan: "tanpa" | "dengan"; aktif: boolean }>;
  pos: Array<{ kode: string; nama: string; jenis: "pendapatan" | "belanja"; akunEksternal: string | null; aktif: boolean }>;
}

export interface BarisBody {
  uraian: string;
  pos: string;
  sumber_dana: string;
  volume: number;
  satuan: string;
  harga_satuan: number;
  bulan: string | null;
}

// ---- KERJA-IMPL-006 tahap B: budget versions ----

export type StatusVersi = "diajukan" | "disetujui" | "ditolak" | "ditarik";

/** KERJA-IMPL-006 tahap C (§5). */
export type PeriodeJenis = "bulan" | "triwulan" | "semester" | "tahun";
export type JenisNilai = "baseline" | "target" | "aktual";

export interface IndikatorRingkas {
  id: string; nama: string; satuan: string; periodeJenis: PeriodeJenis; arah: "naik" | "turun"; aktif: boolean;
  baseline: { periode: string; nilai: number } | null;
  target: { periode: string; nilai: number } | null;
  aktual: { periode: string; nilai: number } | null;
  capaian: number | null;
  tercapai: boolean;
}

export interface DaftarIndikator {
  dapatKerja: boolean;
  items: IndikatorRingkas[];
}

export interface RiwayatIndikator {
  id: string; nama: string; satuan: string;
  /** More values exist than the newest 500 shown. */
  terpotong: boolean;
  items: Array<{ id: string; jenis: JenisNilai; periode: string; nilai: number; catatan: string; dicatatOleh: Orang; dicatatPada: string }>;
}

export interface DaftarVersi {
  berlaku: { id: string; nomor: number; total: number } | null;
  dapatMengajukan: boolean;
  items: Array<{
    id: string; nomor: number; status: StatusVersi; total: number;
    diajukanOleh: Orang; diajukanPada: string; diputusOleh: Orang | null; diputusPada: string | null; penyetuju: Orang[];
  }>;
}

export interface VersiDetail {
  id: string;
  nomor: number;
  status: StatusVersi;
  berlaku: boolean;
  total: number;
  catatan: string;
  program: { id: string; kode: string; nama: string; tahun: number; status: StatusProgram };
  unit: { id: string; nama: string | null };
  ruang: { id: string; nama: string; anggota: boolean };
  diajukanOleh: Orang;
  diajukanPada: string;
  penyetuju: Orang[];
  dasar: { aturan: "unit_induk" | "ruang_program"; unit: string | null };
  diputusOleh: Orang | null;
  diputusPada: string | null;
  alasan: string | null;
  dapatMemutus: boolean;
  dapatMenarik: boolean;
  katalog: string;
  kegiatan: Array<{
    id: string; nama: string; total: number;
    baris: Array<{ uraian: string; pos: string; posNama: string; sumberDana: string; sumberDanaNama: string; volume: number; satuan: string; hargaSatuan: number; jumlah: number; bulan: string | null }>;
  }>;
  perPos: Array<{ pos: string; nama: string; jenis: string; rencana: number }>;
  perSumberDana: Array<{ kode: string; nama: string; pembatasan: string; rencana: number }>;
}

export interface PersetujuanItem {
  id: string; nomor: number; status: StatusVersi; total: number;
  program: { kode: string; nama: string }; ruang: string; unit: string | null;
  diajukanOleh: Orang; diajukanPada: string; diputusPada: string | null;
}

export interface DaftarPersetujuan {
  menunggu: PersetujuanItem[];
  diputus: PersetujuanItem[];
}
