import type { KartuRingkas } from "@/kerja/api";
import { wibDate } from "@/kerja/format";

/**
 * KERJA-IMPL-002 §22: the arithmetic behind the calendar view, kept apart from the screen so it
 * can be read and tested on its own.
 *
 * A "hari" here is always a WIB calendar date as `YYYY-MM-DD` (§22.2). Everything below is plain
 * string arithmetic on those dates through `Date.UTC`, never through the device's own zone, so a
 * card due 31 December 23.30 WIB lands on 31 December for a reader in any time zone.
 */
export type Hari = string;

export const HARI_PENDEK = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"] as const;

/** The jam a card gets when it is dragged out of "Belum bertanggal" (§22.3). `DRAFT` */
export const JAM_BAKU = 17;
const JAM_BAKU_TEKS = `${String(JAM_BAKU).padStart(2, "0")}:00:00`;

function parts(hari: Hari): [number, number, number] {
  return [Number(hari.slice(0, 4)), Number(hari.slice(5, 7)), Number(hari.slice(8, 10))];
}

function fromUtc(ms: number): Hari {
  return new Date(ms).toISOString().slice(0, 10);
}

function toUtc(hari: Hari): number {
  const [year, month, day] = parts(hari);
  return Date.UTC(year, month - 1, day);
}

export function tambahHari(hari: Hari, jumlah: number): Hari {
  return fromUtc(toUtc(hari) + jumlah * 86_400_000);
}

export function selisihHari(dari: Hari, sampai: Hari): number {
  return Math.round((toUtc(sampai) - toUtc(dari)) / 86_400_000);
}

/** Monday 0 … Sunday 6, the week as the staff read it (`HARI` in format.ts starts on Senin). */
export function hariDalamPekan(hari: Hari): number {
  return (new Date(toUtc(hari)).getUTCDay() + 6) % 7;
}

export function awalPekan(hari: Hari): Hari {
  return tambahHari(hari, -hariDalamPekan(hari));
}

export function awalBulan(hari: Hari): Hari {
  return `${hari.slice(0, 7)}-01`;
}

export function gantiBulan(hari: Hari, jumlah: number): Hari {
  const [year, month] = parts(hari);
  return fromUtc(Date.UTC(year, month - 1 + jumlah, 1)).slice(0, 10);
}

/** Today in WIB, the anchor for "Hari ini" and for marking the current day. */
export function hariIniWib(now: Date = new Date()): Hari {
  return wibDate(now.toISOString());
}

export type Mode = "bulan" | "pekan";

/**
 * The days a period covers, always whole weeks starting on Monday so the grid is rectangular.
 * A month therefore carries a few days of its neighbours; they are drawn faded, not hidden,
 * because a deadline on 1 December is still worth seeing while reading November.
 */
export function periode(jangkar: Hari, mode: Mode): { hari: Hari[]; judul: string; dalamPeriode: (hari: Hari) => boolean } {
  if (mode === "pekan") {
    const mulai = awalPekan(jangkar);
    const hari = Array.from({ length: 7 }, (_, index) => tambahHari(mulai, index));
    return { hari, judul: judulPekan(mulai), dalamPeriode: () => true };
  }
  const bulan = jangkar.slice(0, 7);
  const mulai = awalPekan(awalBulan(jangkar));
  const akhirBulan = tambahHari(gantiBulan(jangkar, 1), -1);
  const panjang = selisihHari(mulai, akhirBulan) + (7 - hariDalamPekan(akhirBulan));
  const hari = Array.from({ length: panjang }, (_, index) => tambahHari(mulai, index));
  return { hari, judul: namaBulan(jangkar), dalamPeriode: (item) => item.slice(0, 7) === bulan };
}

const BULAN_PANJANG = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];

export function namaBulan(hari: Hari): string {
  const [year, month] = parts(hari);
  return `${BULAN_PANJANG[month - 1]} ${year}`;
}

function judulPekan(mulai: Hari): string {
  const akhir = tambahHari(mulai, 6);
  const [tahunMulai, bulanMulai, tanggalMulai] = parts(mulai);
  const [tahunAkhir, bulanAkhir, tanggalAkhir] = parts(akhir);
  // A week across New Year names both years, so "29 Desember" is not read as the year on the right.
  const kiri = bulanMulai === bulanAkhir
    ? `${tanggalMulai}`
    : `${tanggalMulai} ${BULAN_PANJANG[bulanMulai - 1]}${tahunMulai === tahunAkhir ? "" : ` ${tahunMulai}`}`;
  return `${kiri} – ${tanggalAkhir} ${namaBulan(akhir)}`;
}

/** Where one card belongs: a single day, a span of days, or nowhere (§22.2). */
export function rentangKartu(kartu: Pick<KartuRingkas, "mulaiPada" | "tenggatPada">): { mulai: Hari; tenggat: Hari } | null {
  if (!kartu.tenggatPada) return null;
  const tenggat = wibDate(kartu.tenggatPada);
  const mulai = kartu.mulaiPada ? wibDate(kartu.mulaiPada) : tenggat;
  // A start after the deadline cannot happen through the API, but a stale page should not crash.
  return { mulai: mulai > tenggat ? tenggat : mulai, tenggat };
}

export function kartuPadaHari<T extends Pick<KartuRingkas, "mulaiPada" | "tenggatPada">>(kartu: T[], hari: Hari): T[] {
  return kartu.filter((item) => {
    const rentang = rentangKartu(item);
    return rentang !== null && rentang.mulai <= hari && hari <= rentang.tenggat;
  });
}

/**
 * §22.3: dropping a card on a day moves its deadline there and keeps the time of day. A card that
 * had no deadline gets JAM_BAKU; a card that spans days moves whole, so its start shifts by the
 * same number of days and the span is kept. Returns the PATCH body, or null when nothing moves.
 */
export function geserKeHari(
  kartu: Pick<KartuRingkas, "mulaiPada" | "tenggatPada">,
  hari: Hari,
): { tenggat_pada: string; mulai_pada?: string } | null {
  const rentang = rentangKartu(kartu);
  if (rentang === null) {
    // No deadline yet, so the card lands wholly on this day. One that already has a start brings
    // the start along at its own hour, and the deadline never lands before it.
    if (!kartu.mulaiPada) return { tenggat_pada: `${hari}T${JAM_BAKU_TEKS}+07:00` };
    const jamMulai = jamWib(kartu.mulaiPada);
    const jamTenggat = jamMulai > JAM_BAKU_TEKS ? jamMulai : JAM_BAKU_TEKS;
    return { tenggat_pada: `${hari}T${jamTenggat}+07:00`, mulai_pada: `${hari}T${jamMulai}+07:00` };
  }
  if (rentang.tenggat === hari) return null;
  const tenggat = `${hari}T${jamWib(kartu.tenggatPada!)}+07:00`;
  if (!kartu.mulaiPada) return { tenggat_pada: tenggat };
  // The span moves whole, by the same number of days, even when start and deadline share a day:
  // moving only the deadline would stretch a one-day card or push the start past it.
  const mulai = tambahHari(rentang.mulai, selisihHari(rentang.tenggat, hari));
  return { tenggat_pada: tenggat, mulai_pada: `${mulai}T${jamWib(kartu.mulaiPada)}+07:00` };
}

/** `HH:MM:SS` of an instant read in WIB, so a move keeps the hour the card already had. */
function jamWib(iso: string): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "00";
  return `${get("hour")}:${get("minute")}:${get("second")}`;
}

/** The period's days cut into weeks of seven; a period always starts on a Monday. */
export function pekanDari(hari: Hari[]): Hari[][] {
  const weeks: Hari[][] = [];
  for (let index = 0; index < hari.length; index += 7) weeks.push(hari.slice(index, index + 7));
  return weeks;
}

/** Which cards cross this week, in which column each starts, how wide, and on which lane. */
export function susunBatang(kartu: KartuRingkas[], hari: Hari[]): Array<{ card: KartuRingkas; kolom: number; panjang: number; baris: number; lanjut: boolean }> {
  const awal = hari[0]!;
  const akhir = hari[hari.length - 1]!;
  const potongan = kartu
    .map((card) => {
      const rentang = rentangKartu(card);
      if (rentang === null || rentang.tenggat < awal || rentang.mulai > akhir) return null;
      const mulai = rentang.mulai < awal ? awal : rentang.mulai;
      const selesai = rentang.tenggat > akhir ? akhir : rentang.tenggat;
      return { card, mulai: selisihHari(awal, mulai), selesai: selisihHari(awal, selesai), lanjut: rentang.tenggat > akhir || rentang.mulai < awal };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)
    .sort((a, b) => a.mulai - b.mulai || b.selesai - a.selesai || a.card.judul.localeCompare(b.card.judul));
  // Lanes: the first row whose last occupied day is behind this one, so no two bars overlap.
  const lanes: number[] = [];
  return potongan.map((item) => {
    let baris = lanes.findIndex((akhirLane) => akhirLane < item.mulai);
    if (baris === -1) baris = lanes.length;
    lanes[baris] = item.selesai;
    return { card: item.card, kolom: item.mulai + 1, panjang: item.selesai - item.mulai + 1, baris, lanjut: item.lanjut };
  });
}
