import type { ActorRef, IdentityRef } from "../application-access/types.js";

/** HUB-IMPL-030 §5: saklar penyelaras. `laporan` menghitung tanpa menulis satu baris akses pun. */
export type ModePenyelaras = "mati" | "laporan" | "tulis";

export interface SetelanAksesDasar {
  mode: ModePenyelaras;
  /** DRAFT D: batas pencabutan satu putaran. 0 berarti tidak ada pencabutan otomatis sama sekali. */
  batasPencabutan: number;
  /** Izin sekali pakai dari tombol "Lanjutkan"; null bila tidak ada. */
  lanjutkanSampai: string | null;
  diperbaruiPada: string;
  diperbaruiOleh: string;
}

/** Aplikasi seperti yang dibaca penyelaras: hanya penanda yang ia pakai. */
export interface AplikasiDasar {
  kunci: string;
  nama: string;
  aktif: boolean;
  aksesDasar: boolean;
  cabutSaatKeluar: boolean;
}

/** Satu orang menurut Organization Directory, dengan identitas Akun SQ yang tertaut kepadanya. */
export interface OrangDirektori {
  id: string;
  aktif: boolean;
  identitas: IdentityRef[];
}

export interface BarisAkses {
  identitas: IdentityRef;
  kunci: string;
  status: "active" | "revoked";
  sumber: "manual" | "otomatis";
}

export type AlasanLewat =
  /** Akses pernah dicabut manusia; penyelaras tidak mengembalikannya (DRAFT B). */
  | "dicabut_manual"
  /** Orangnya Platform Administrator: tidak pernah dicabut otomatis. */
  | "admin_platform"
  /** Pegawai aktif yang belum punya Akun SQ: tidak diberi apa pun, tidak dibuatkan akun. */
  | "tanpa_akun"
  /** Pencabutan ditahan pengaman putaran ini. */
  | "pencabutan_ditahan";

export interface LangkahAkses {
  identitas: IdentityRef;
  kunci: string;
}

export interface Rencana {
  beri: LangkahAkses[];
  cabut: LangkahAkses[];
  /** Jumlah per sebab; identitasnya tidak disimpan, hanya dihitung (§10). */
  lewat: Record<AlasanLewat, number>;
  /** Jumlah pegawai aktif menurut Directory, dipakai pengaman penyusutan. */
  pegawaiAktif: number;
  /** Pegawai aktif yang punya sedikitnya satu identitas Akun SQ tertaut. */
  pegawaiAktifBerakun: number;
}

export interface HasilPutaran {
  id: string;
  mulaiPada: string;
  selesaiPada: string;
  mode: ModePenyelaras;
  hasil: "selesai" | "tertahan" | "dilewati" | "gagal";
  sebab: string | null;
  diberi: number;
  dicabut: number;
  dilewati: number;
  akanDicabut: number;
  pegawaiAktif: number;
  rincian: Record<string, unknown>;
  dipicuOleh: string;
}

export const AKTOR_PENYELARAS: ActorRef = { kind: "system", ref: "system:akses-dasar" };
export const ALASAN_BERI = "Akses dasar pegawai aktif (otomatis)";
export const ALASAN_CABUT = "Pegawai tidak lagi aktif di HCIS (otomatis)";
