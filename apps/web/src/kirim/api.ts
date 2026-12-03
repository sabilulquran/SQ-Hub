import type { WorkspaceApplication } from "@/types";

/** Browser contract for `/api/admin/kirim/*` (KIRIM-IMPL-001 §6.4, KIRIM-IMPL-002 §12). No message bodies or full numbers. */

export type DeviceStatus = "belum_dipasang" | "menunggu_pairing" | "tersambung" | "terputus" | "nonaktif";
export type OutboxStatus = "antre" | "diserahkan" | "terkirim" | "dibaca" | "gagal" | "dibatalkan";

export interface KirimContext {
  displayName: string;
}

export interface KirimDevice {
  kode: string;
  label: string;
  pemilik: string;
  /** KIRIM-IMPL-005: `wa` is the Yayasan's own engine, `jalurpesan` the one it replaces. */
  provider: "log" | "jalurpesan" | "wa";
  provider_ref: string | null;
  status: DeviceStatus;
  nomor_tersamar: string | null;
  antrean_dijeda: boolean;
  rate_per_menit: number;
  jam_kirim_mulai: string;
  jam_kirim_selesai: string;
  status_berubah_at: string;
  antrean?: { antre: number; gagal_hari_ini: number };
  /** KIRIM-IMPL-003 §11.3: the older number with the same WhatsApp; this one's inbox is held. */
  nomor_ganda?: { kode: string; label: string } | null;
}

export interface KirimDeviceList {
  devices: KirimDevice[];
  peringatan: { terputus: string[]; webhook_habis: number; nomor_ganda?: string[] };
}

/** KIRIM-IMPL-003 §4: one card per WhatsApp-capable registry application. */
export interface KirimModuleCard {
  application_key: string;
  nama: string;
  peran: "kosong" | "pemilik" | "pemakai";
  nomor: KirimDevice | null;
  jenis: Array<"notifikasi" | "kode">;
  antrean: { antre: number; gagal_hari_ini: number };
  dipakai_juga_oleh: string[];
  pemilik_nomor: string | null;
  /** KIRIM-IMPL-003 §11.3: other numbers this module owns, nonaktif ones included. */
  nomor_lama?: Array<{ kode: string; label: string; status: DeviceStatus; nomor_tersamar: string | null }>;
}

export interface KirimModuleList extends KirimDeviceList {
  modules: KirimModuleCard[];
  /** ADR-0011 amendment 2026-11-17: the one "Aplikasi luar" card for applications outside SQ Suite. */
  gerbang?: KirimGatewayCard;
}

/** The number's own API key as the pop-up shows it; `kunci` is null only for a key made before migration 0024. */
export interface KirimGatewayKey {
  awalan: string;
  kunci: string | null;
  dibuat_at: string;
  terakhir_dipakai_at: string | null;
}

/**
 * KIRIM-IMPL-003 §17: `pemilik` = one of the card's own numbers; `pemakai` = another application's
 * number an outside application sends through with its key (after "Pakai nomor yang ada"). The
 * session of a `pemakai` number belongs to its owner's card. `nama_aplikasi` names that application.
 */
interface KirimGatewayRole {
  peran?: "pemilik" | "pemakai";
  nama_aplikasi?: string | null;
}

export interface KirimGatewayNumber extends KirimDevice, KirimGatewayRole {
  kunci: KirimGatewayKey | null;
  webhook_terdaftar?: boolean;
}

/** What a card shows about a number's key: never the key itself, which is read once in the pop-up. */
export type KirimGatewayKeySummary = Omit<KirimGatewayKey, "kunci">;

/** One outside number as its own card (owner decision 2026-11-17), beside the application cards. */
export interface KirimGatewayCardNumber extends KirimDevice, KirimGatewayRole {
  kunci: KirimGatewayKeySummary | null;
  webhook_terdaftar?: boolean;
}

/** The title of an outside number's card: the application's name on a number it only uses. */
export function gatewayCardTitle(nomor: Pick<KirimGatewayCardNumber, "label" | "peran" | "nama_aplikasi">): string {
  return nomor.peran === "pemakai" ? nomor.nama_aplikasi ?? "Aplikasi luar" : nomor.label;
}

export interface KirimGatewayCard {
  nama: string;
  keterangan: string;
  nomor: KirimGatewayCardNumber[];
}

export interface KirimGatewayDetail {
  nama: string;
  keterangan: string;
  nomor: KirimGatewayNumber[];
}

export interface KirimConsumer {
  nama: string;
  client_id: string;
  webhook_url: string | null;
  kuota_harian: number;
  aktif: boolean;
}

export interface KirimQueueItem {
  id: string;
  pemakai: string;
  ref: string | null;
  jenis: "notifikasi" | "kode";
  nomor: string;
  tujuan: string;
  status: OutboxStatus;
  percobaan: number;
  error_code: string | null;
  dry_run: boolean;
  created_at: string;
  updated_at: string;
}

export interface KirimQueuePage {
  items: KirimQueueItem[];
  page: number;
  has_more: boolean;
}

export interface KirimQueueSummary {
  per_nomor: Array<{ nomor: string } & Record<OutboxStatus, number>>;
  webhook_habis: number;
  ukuran: { tabel_kirim_messages: number; tabel_kirim_media: number; folder_media: number; disk_bebas: number | null };
}

export interface KirimOptout {
  id: string;
  nomor_tersamar: string | null;
  cakupan: "semua" | "device" | "consumer";
  nomor: string | null;
  modul: string | null;
  alasan: string;
  sumber: "admin" | "consumer";
  dibuat: string;
  bisa_dihapus: boolean;
}

export interface KirimOptoutPage {
  page: number;
  /** Sent by the server since audit 2026-12-03; older servers leave it out (then a full page means "maybe more"). */
  has_more?: boolean;
  optouts: KirimOptout[];
}

/** Page size of every Kirim admin list (server QUEUE_PAGE_SIZE). */
export const KIRIM_PAGE_SIZE = 50;

/** Whether a next page exists: the server's has_more when present, else the old full-page guess. */
export function kirimHasMore(page: { has_more?: boolean }, rows: number): boolean {
  return page.has_more ?? rows >= KIRIM_PAGE_SIZE;
}

/** "Baris 51–100" for page 2; the Kirim lists have no total. Null for an empty page. */
export function kirimRangeText(page: number, rows: number): string | null {
  if (rows === 0) return null;
  const first = (page - 1) * KIRIM_PAGE_SIZE + 1;
  return `Baris ${first}–${first + rows - 1}`;
}

/** An empty page after the first (old link, rows removed meanwhile) goes back to page 1; there is no total to aim at. */
export function kirimPageClamp(page: number, rows: number): number | null {
  return page > 1 && rows === 0 ? 1 : null;
}

export interface KirimActivity {
  id: string;
  aktor: { jenis: string; ref: string };
  petugas: string | null;
  aksi: string;
  objek: { jenis: string; ref: string };
  hasil: "berhasil" | "gagal";
  metadata: Record<string, unknown>;
  waktu: string;
}

export interface KirimActivityPage {
  page: number;
  has_more?: boolean;
  aktivitas: KirimActivity[];
}

export interface KirimActivitySummary {
  harian: Array<{ hari: string; nomor: string; modul: string | null; otomatis: number; petugas: number; dari_hp: number; masuk: number; gagal: number }>;
  akses_isi: Array<{ hari: string; aksi: string; jumlah: number }>;
  percakapan_ganda: Array<{ nomor: string; jumlah: number }>;
}

export interface KirimHistoryImports {
  impor_perangkat_tersedia: boolean;
  /** KIRIM-IMPL-002 §10.3. */
  impor_salinan_tersedia?: boolean;
  ringkasan: { antre: number; berjalan: number; selesai: number; gagal: number; dimasukkan: number; ganda: number; dilewati: number };
  impor: Array<{ id: string; jalur: "perangkat" | "ekspor" | "salinan"; status: string; dimasukkan: number; ganda: number; dilewati: number; galat: string | null; dibuat: string; selesai: string | null }>;
}

export interface KirimExportPreview {
  pesan: number;
  dilewati: number;
  nama: Array<{ nama: string; jumlah: number }>;
  pratinjau: Array<{ waktu: string; nama: string; isi: string }>;
}

export type PairingResult = { mode: "qr"; qr: string | null } | { mode: "kode"; pairing_code: string };

export interface LiveStatus {
  status: DeviceStatus;
  nomor_tersamar: string | null;
  qr: string | null;
  /** Other Kirim numbers linked to the same WhatsApp; `lebih_dulu` = linked before this one. */
  nomor_sama?: Array<{ kode: string; label: string; status: DeviceStatus; lebih_dulu: boolean }>;
}

/** KIRIM-IMPL-003 §11.2: what still uses a number, shown before Nonaktifkan. */
export interface DeviceUsage {
  kartu: string[];
  rute: Array<{ modul: string; jenis: "notifikasi" | "kode" }>;
}

export class KirimRequestError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "KirimRequestError";
  }
}

/** Same-origin JSON call; the session is the host-only `sq_kirim_session` cookie. */
export async function kirimFetch<T>(path: string, init: { method?: "GET" | "POST" | "PATCH" | "DELETE"; body?: unknown } = {}): Promise<T> {
  const response = await fetch(`/api/admin/kirim${path}`, {
    method: init.method ?? "GET",
    credentials: "same-origin",
    cache: "no-store",
    headers: { Accept: "application/json", ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}) },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
  if (!response.ok) {
    const payload = (await response.json().catch(() => ({}))) as { error?: { code?: string; message?: string } };
    throw new KirimRequestError(response.status, payload.error?.code ?? "unknown", payload.error?.message ?? "Permintaan gagal.");
  }
  return (await response.json()) as T;
}

/**
 * HUB-IMPL-022: the signed-in person's applications for the header launcher. Any failure
 * (no session, SQ Hub list unavailable, network) returns null, and the launcher shows Kirim SQ only.
 */
export async function loadKirimLauncher(): Promise<WorkspaceApplication[] | null> {
  try {
    const body = await kirimFetch<{ applications: WorkspaceApplication[] | null }>("/launcher");
    return Array.isArray(body.applications) ? body.applications : null;
  } catch {
    return null;
  }
}
