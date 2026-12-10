import type { CetakanBody, CetakanDetail, CetakanRingkas, Jadwal, Papan, Penugasan, PeranJenis } from "@/kerja/api";
import { formatHari, teksJadwal } from "@/kerja/format";

/**
 * KERJA-IMPL-002 §6: the editor's working copy of a cetakan. The server always receives the whole
 * cetakan (PUT replaces its content), so the draft holds every baku card until "Simpan cetakan".
 */
export type JenisCetakan = "paket" | Jadwal["jenis"];

export interface DrafButir {
  nama: string;
  offset: number | null;
}

export interface DrafCeklis {
  nama: string;
  butir: DrafButir[];
}

/** KERJA-IMPL-005 §3: the editor's role rule. `ref` stays null until a seat or unit is picked. */
export interface DrafPenugasan {
  jenis: PeranJenis;
  ref: string | null;
  /** The picked seat or unit, for the screen only. */
  nama: string;
}

export const PERAN_LABEL: Record<PeranJenis, string> = {
  POSITION: "Pemegang jabatan",
  UNIT: "Pimpinan unit",
  SUBJECT_MANAGER: "Atasan langsung orang yang bersangkutan",
  SUBJECT: "Orang yang bersangkutan",
};

/** KERJA-IMPL-005 §5: why a card went to the person who ran the paket, or was born without anyone. */
export const ALASAN_LABEL: Record<string, string> = {
  PERSON_INACTIVE: "orangnya tidak aktif",
  POSITION_VACANT: "jabatannya kosong atau tidak aktif",
  UNIT_WITHOUT_LEADER: "unitnya tidak punya pimpinan",
  NO_MANAGER: "atasannya tidak tercatat",
  NO_SUBJECT: "tidak ada orang yang bersangkutan",
  NOT_ELIGIBLE: "orangnya bukan anggota ruang",
  RULE_INVALID: "aturan penugasannya tidak sah",
};

/** A rule that needs the person the run is about. */
export const perluSubjek = (jenis: PeranJenis | undefined | null): boolean => jenis === "SUBJECT" || jenis === "SUBJECT_MANAGER";

export interface DrafKartu {
  /** Stable list key; never sent. */
  kunci: string;
  papanId: string;
  kolomId: string;
  judul: string;
  uraian: string;
  mulai: number | null;
  tenggat: number | null;
  orang: string[];
  penugasan: DrafPenugasan | null;
  label: string[];
  ceklis: DrafCeklis[];
}

export interface Draf {
  nama: string;
  jenis: JenisCetakan;
  /** 1 = Senin … 7 = Minggu. */
  hari: number;
  tanggal: number;
  bulan: number;
  lahirHMinus: number;
  kartu: DrafKartu[];
}

/** §6.3: how many days ahead a card may be born, below the schedule's shortest interval. */
export const MAKS_LAHIR: Record<Jadwal["jenis"], number> = { harian: 0, mingguan: 6, bulanan: 27, tahunan: 60 };

let urut = 0;
export const kunciBaru = (): string => `k${++urut}`;

/** Cards are born only in columns that do not close them (§6.2). */
export function kolomTerbuka(papan: Papan | undefined): Papan["kolom"] {
  return (papan?.kolom ?? []).filter((kolom) => kolom.kategori === "akan" || kolom.kategori === "dikerjakan");
}

export function drafKosong(): Draf {
  return { nama: "", jenis: "paket", hari: 1, tanggal: 1, bulan: 1, lahirHMinus: 0, kartu: [] };
}

export function kartuKosong(papan: Papan | undefined): DrafKartu {
  return {
    kunci: kunciBaru(), papanId: papan?.id ?? "", kolomId: kolomTerbuka(papan)[0]?.id ?? "", judul: "", uraian: "",
    mulai: null, tenggat: null, orang: [], penugasan: null, label: [], ceklis: [],
  };
}

/**
 * The stored cetakan as a draft. What can no longer be saved is repaired here and reported in
 * `catatan`, so the author sees why the content changed: a default assignee who left the room is
 * dropped, and a card whose column is gone or now closes cards moves to the board's first open one.
 * A role rule whose seat or unit is no longer active is dropped too (KERJA-IMPL-005 §3).
 */
export function drafDari(detail: CetakanDetail, papan: Papan[]): { draf: Draf; catatan: string[] } {
  let orangLepas = 0;
  let kolomPindah = 0;
  let peranLepas = 0;
  const kartu = detail.kartu.map((item): DrafKartu => {
    const board = papan.find((entry) => entry.id === item.papan.id);
    const open = kolomTerbuka(board);
    const kolomId = item.kolom.tersedia && open.some((kolom) => kolom.id === item.kolom.id) ? item.kolom.id : open[0]?.id ?? "";
    if (kolomId !== item.kolom.id) kolomPindah += 1;
    const orang = item.orang.filter((person) => person.anggota).map((person) => person.id);
    orangLepas += item.orang.length - orang.length;
    const rule = item.penugasan;
    if (rule && !rule.tersedia) peranLepas += 1;
    const penugasan: DrafPenugasan | null = rule && rule.tersedia ? { jenis: rule.jenis, ref: "ref" in rule ? rule.ref : null, nama: rule.nama } : null;
    return {
      kunci: kunciBaru(), papanId: item.papan.id, kolomId, judul: item.judul, uraian: item.uraian,
      mulai: item.mulaiOffsetHari, tenggat: item.tenggatOffsetHari, orang, penugasan, label: item.label.map((label) => label.id),
      ceklis: item.ceklis.map((list) => ({ nama: list.nama, butir: list.butir.map((butir) => ({ nama: butir.nama, offset: butir.offsetHari })) })),
    };
  });
  const jadwal = detail.jadwal;
  const catatan: string[] = [];
  if (orangLepas > 0) catatan.push(`${orangLepas} penanggung jawab baku sudah bukan anggota ruang dan dilepas dari cetakan ini saat disimpan.`);
  if (peranLepas > 0) catatan.push(`${peranLepas} penugasan menurut peran menunjuk jabatan atau unit yang sudah tidak aktif dan dilepas dari cetakan ini saat disimpan.`);
  if (kolomPindah > 0) catatan.push(`${kolomPindah} kartu kolom tujuannya sudah dihapus atau kini menutup kartu; kolomnya diganti kolom terbuka pertama papan itu.`);
  return {
    draf: {
      nama: detail.nama,
      jenis: jadwal?.jenis ?? "paket",
      hari: jadwal?.jenis === "mingguan" ? jadwal.hari : 1,
      tanggal: jadwal?.jenis === "bulanan" || jadwal?.jenis === "tahunan" ? jadwal.tanggal : 1,
      bulan: jadwal?.jenis === "tahunan" ? jadwal.bulan : 1,
      lahirHMinus: detail.lahirHMinus,
      kartu,
    },
    catatan,
  };
}

export function jadwalDari(draf: Pick<Draf, "jenis" | "hari" | "tanggal" | "bulan">): Jadwal | null {
  if (draf.jenis === "paket") return null;
  if (draf.jenis === "harian") return { jenis: "harian" };
  if (draf.jenis === "mingguan") return { jenis: "mingguan", hari: draf.hari };
  if (draf.jenis === "bulanan") return { jenis: "bulanan", tanggal: draf.tanggal };
  return { jenis: "tahunan", tanggal: draf.tanggal, bulan: draf.bulan };
}

/** The request body: no `sejak` (the server owns it) and no empty checklist rows. */
export function badanDari(draf: Draf): CetakanBody {
  const jadwal = jadwalDari(draf);
  return {
    nama: draf.nama.trim(),
    jadwal,
    lahir_h_minus: jadwal ? Math.min(draf.lahirHMinus, MAKS_LAHIR[jadwal.jenis]) : 0,
    kartu: draf.kartu.map((kartu) => ({
      kolom_id: kartu.kolomId,
      judul: kartu.judul.trim(),
      uraian: kartu.uraian,
      mulai_offset_hari: kartu.mulai,
      tenggat_offset_hari: kartu.tenggat,
      orang: kartu.orang,
      penugasan: penugasanBadan(kartu.penugasan),
      label: kartu.label,
      ceklis: kartu.ceklis
        .map((list) => ({ nama: list.nama.trim(), butir: list.butir.filter((butir) => butir.nama.trim() !== "").map((butir) => ({ nama: butir.nama.trim(), offset_hari: butir.offset })) }))
        .filter((list) => list.nama !== ""),
    })),
  };
}

function penugasanBadan(rule: DrafPenugasan | null): Penugasan | null {
  if (!rule) return null;
  if (rule.jenis === "POSITION" || rule.jenis === "UNIT") return rule.ref ? { jenis: rule.jenis, ref: rule.ref } : null;
  return { jenis: rule.jenis };
}

export function jumlahButir(kartu: Pick<DrafKartu, "ceklis">): number {
  return kartu.ceklis.reduce((sum, list) => sum + list.butir.length, 0);
}

/** What stops one baku card from being used, in the words of the screen; null when it is fine. */
export function periksaKartu(kartu: DrafKartu, batasButir: number): string | null {
  if (kartu.judul.trim() === "") return "Isi judul kartu.";
  if (kartu.kolomId === "") return "Pilih kolom tujuan. Papan ini belum punya kolom yang terbuka.";
  if (kartu.mulai !== null && kartu.tenggat !== null && kartu.mulai > kartu.tenggat) return "Hari mulai tidak boleh sesudah hari tenggat.";
  if (kartu.penugasan && (kartu.penugasan.jenis === "POSITION" || kartu.penugasan.jenis === "UNIT") && !kartu.penugasan.ref) {
    return kartu.penugasan.jenis === "POSITION" ? "Pilih jabatan untuk penugasan menurut peran." : "Pilih unit untuk penugasan menurut peran.";
  }
  if (kartu.ceklis.some((list) => list.nama.trim() === "" && list.butir.some((butir) => butir.nama.trim() !== ""))) return "Beri nama pada ceklis yang punya butir.";
  if (jumlahButir(kartu) > batasButir) return `Satu kartu dibatasi ${batasButir} butir ceklis.`;
  return null;
}

export function periksaDraf(draf: Draf, batas: { kartu: number; butir: number }): string | null {
  if (draf.nama.trim() === "") return "Isi nama cetakan.";
  if (draf.kartu.length === 0) return "Tambahkan sedikitnya satu kartu.";
  if (draf.kartu.length > batas.kartu) return `Satu cetakan dibatasi ${batas.kartu} kartu.`;
  for (const [index, kartu] of draf.kartu.entries()) {
    const masalah = periksaKartu(kartu, batas.butir);
    if (masalah) return `Kartu ${index + 1}: ${masalah}`;
    // KERJA-IMPL-005 §3: a tugas berulang is about no one, so the two subject rules never find anyone.
    if (draf.jenis !== "paket" && perluSubjek(kartu.penugasan?.jenis)) {
      return `Kartu ${index + 1}: tugas berulang tidak punya orang yang bersangkutan. Pilih penugasan lain.`;
    }
  }
  return null;
}

// ── how the list and the detail describe a schedule ───────────────

export function teksLahir(item: Pick<CetakanRingkas, "jadwal" | "lahirHMinus">): string | null {
  if (!item.jadwal) return null;
  return item.lahirHMinus > 0 ? `${teksJadwal(item.jadwal)} · kartu lahir ${item.lahirHMinus} hari sebelumnya` : teksJadwal(item.jadwal);
}

export function teksBerikutnya(berikutnya: CetakanRingkas["berikutnya"]): string | null {
  if (!berikutnya) return null;
  return berikutnya.lahirPada === berikutnya.periode
    ? `Berikutnya lahir ${formatHari(berikutnya.periode)}`
    : `Berikutnya lahir ${formatHari(berikutnya.lahirPada)} untuk ${formatHari(berikutnya.periode)}`;
}
