import type { DataQari, Surah } from "@/quran/api";

/**
 * The murattal player (QURAN-001 §6.4), apart from React so its rules can be tested on their own.
 *
 * An ayah is a number here, 1 to 6236 in mushaf order, because everything the player does is
 * "from here to there": one ayah, a page, a surah, a juz and a memorising range are all the same
 * thing, a first and a last number. A recording is one file per surah, and an ayah is a stretch of
 * it, so moving on inside a surah needs no seek and there is no gap in the recitation.
 */
export type Ulang = 1 | 2 | 3 | 5 | "terus";
export type Rentang = { dari: number; sampai: number };

export interface Setelan {
  qari: string;
  ulangAyat: Ulang;
  ulangRentang: Ulang;
  /** Silence after each ayah, in lengths of that ayah: 0 for none, 1 to repeat it after the reciter. */
  jeda: 0 | 1;
  kecepatan: number;
  /** Minutes until the player stops by itself, at the end of the ayah it is on. 0 is never. */
  tidur: number;
}
export const SETELAN_AWAL: Omit<Setelan, "qari"> = { ulangAyat: 1, ulangRentang: 1, jeda: 0, kecepatan: 1, tidur: 0 };

export type Keadaan = "mati" | "memuat" | "main" | "jeda" | "gagal";
export interface Tampilan {
  keadaan: Keadaan;
  ayat: number | null;
  rentang: Rentang | null;
  setelan: Setelan;
}

/** The ayah number of `surah:ayat` and back, counted from the edition's own surah list. */
export class UrutanAyat {
  private readonly awal: number[] = [];
  readonly jumlah: number;

  constructor(surah: Pick<Surah, "jumlah_ayat">[]) {
    let n = 1;
    for (const s of surah) {
      this.awal.push(n);
      n += s.jumlah_ayat;
    }
    this.jumlah = n - 1;
  }

  nomor(kunci: string): number {
    const [surah = 0, ayat = 0] = kunci.split(":").map(Number);
    return (this.awal[surah - 1] ?? NaN) + ayat - 1;
  }

  bagian(nomor: number): { surah: number; ayat: number } {
    const i = posisi(this.awal, nomor);
    return { surah: i + 1, ayat: nomor - this.awal[i]! + 1 };
  }

  kunci(nomor: number): string {
    const { surah, ayat } = this.bagian(nomor);
    return `${surah}:${ayat}`;
  }

  rentangSurah(nomor: number): Rentang {
    return { dari: this.awal[nomor - 1]!, sampai: (this.awal[nomor] ?? this.jumlah + 1) - 1 };
  }

  /** From where one part begins to where the part after `akhir` begins: pages, or juz. */
  rentangBagian(mulai: string[], awal: number, akhir = awal): Rentang {
    const berikut = mulai[akhir];
    return { dari: this.nomor(mulai[awal - 1]!), sampai: berikut ? this.nomor(berikut) - 1 : this.jumlah };
  }
}

/** The last index whose value is not past `nilai`; the list only goes up. */
export function posisi(daftar: number[], nilai: number): number {
  let kiri = 0;
  let kanan = daftar.length - 1;
  while (kiri < kanan) {
    const tengah = Math.ceil((kiri + kanan) / 2);
    if (daftar[tengah]! <= nilai) kiri = tengah;
    else kanan = tengah - 1;
  }
  return kiri;
}

/** What follows an ayah that has just ended. */
export function berikutnya(
  kini: { ayat: number; ayatKe: number; rentangKe: number },
  rentang: Rentang,
  setelan: Pick<Setelan, "ulangAyat" | "ulangRentang">,
): { ayat: number; ayatKe: number; rentangKe: number } | null {
  const masih = (ke: number, batas: Ulang) => batas === "terus" || ke < batas;
  if (masih(kini.ayatKe, setelan.ulangAyat)) return { ...kini, ayatKe: kini.ayatKe + 1 };
  if (kini.ayat < rentang.sampai) return { ayat: kini.ayat + 1, ayatKe: 1, rentangKe: kini.rentangKe };
  if (masih(kini.rentangKe, setelan.ulangRentang)) return { ayat: rentang.dari, ayatKe: 1, rentangKe: kini.rentangKe + 1 };
  return null;
}

/** A tenth of a second of nothing. Safari only lets a page start sound inside a tap, so an element
 *  that must first wait for its data is started on this and then allowed to go on. */
const SENYAP = "data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQIAAACAgA==";
const DETAK_MS = 60;

export class Pemutar {
  private tampilan: Tampilan;
  private readonly pendengar = new Set<() => void>();
  private audio: HTMLAudioElement | null = null;
  private data: DataQari | null = null;
  private kini = { ayat: 0, ayatKe: 1, rentangKe: 1 };
  /** The basmalah that opens the surah of `kini` is being recited, before its first ayah. */
  private basmalah = false;
  /** Where to go once the recording says how long it is; until then its clock means nothing. */
  private tuju: number | null = null;
  /** The recording the element holds; empty while it holds none. */
  private sumber = "";
  /** What is in the element is not where `kini` is, so carrying on means starting that ayah. */
  private ulangiMulai = false;
  /** Bumped by every new start and stop, so an answer that comes late is dropped. */
  private giliran = 0;
  private detak: number | undefined;
  private hening: number | undefined;
  private tidurPada: number | null = null;

  constructor(
    private readonly urutan: UrutanAyat,
    qari: string,
    private readonly muat: (qari: string) => Promise<DataQari>,
    private readonly buatAudio: () => HTMLAudioElement = () => new Audio(),
  ) {
    this.tampilan = { keadaan: "mati", ayat: null, rentang: null, setelan: { ...SETELAN_AWAL, qari } };
  }

  langganan = (dengar: () => void) => {
    this.pendengar.add(dengar);
    return () => this.pendengar.delete(dengar);
  };
  baca = () => this.tampilan;

  private ubah(bagian: Partial<Tampilan>) {
    this.tampilan = { ...this.tampilan, ...bagian };
    for (const dengar of this.pendengar) dengar();
  }

  /** Fetched ahead when a play button comes on screen, so that the tap itself can start the sound. */
  siapkan(qari = this.tampilan.setelan.qari): void {
    void this.muat(qari).then((d) => {
      if (qari === this.tampilan.setelan.qari) this.data = d;
    }, () => undefined);
  }

  mulai(rentang: Rentang): void {
    this.ubah({ rentang });
    this.pasangTidur();
    this.kini = { ayat: rentang.dari, ayatKe: 1, rentangKe: 1 };
    this.basmalah = this.dibukaBasmalah();
    this.putar();
  }

  jeda(): void {
    // In the silence after an ayah the next one is already due, but the sound is still at the last.
    if (this.hening !== undefined || !this.data) this.ulangiMulai = true;
    this.hentikanJam();
    this.audio?.pause();
    this.ubah({ keadaan: "jeda" });
  }

  lanjut(): void {
    if (this.tampilan.ayat === null) return;
    if (this.tampilan.keadaan === "gagal" || this.ulangiMulai || this.audio?.ended) return this.putar();
    this.ubah({ keadaan: "memuat" });
    this.bunyikan();
  }

  lompat(arah: 1 | -1): void {
    const { rentang, ayat } = this.tampilan;
    if (!rentang || ayat === null) return;
    this.kini = { ...this.kini, ayat: Math.min(rentang.sampai, Math.max(rentang.dari, ayat + arah)), ayatKe: 1 };
    this.basmalah = false;
    this.putar();
  }

  berhenti(): void {
    this.giliran += 1;
    this.hentikanJam();
    this.audio?.pause();
    this.tuju = null;
    this.tidurPada = null;
    this.ubah({ keadaan: "mati", ayat: null, rentang: null });
  }

  atur(bagian: Partial<Setelan>): void {
    const lama = this.tampilan.setelan;
    const setelan = { ...lama, ...bagian };
    this.ubah({ setelan });
    if (this.audio && setelan.kecepatan !== lama.kecepatan) this.pasangKecepatan(this.audio);
    if (setelan.tidur !== lama.tidur) this.pasangTidur();
    if (setelan.qari !== lama.qari) {
      this.data = null;
      if (this.tampilan.keadaan === "main" || this.tampilan.keadaan === "memuat") this.putar();
      else {
        this.siapkan();
        // A paused ayah carries on in the new voice from its beginning, not from the old one's clock.
        this.ulangiMulai = true;
      }
    }
  }

  private pasangTidur() {
    const { tidur } = this.tampilan.setelan;
    this.tidurPada = tidur > 0 ? Date.now() + tidur * 60_000 : null;
  }

  private pasangKecepatan(a: HTMLAudioElement) {
    // Both: loading another recording puts `playbackRate` back to the default one.
    a.defaultPlaybackRate = this.tampilan.setelan.kecepatan;
    a.playbackRate = this.tampilan.setelan.kecepatan;
  }

  private elemen(): HTMLAudioElement {
    if (this.audio) return this.audio;
    const a = this.buatAudio();
    a.preload = "auto";
    a.addEventListener("loadedmetadata", () => {
      if (this.tuju === null || !this.sumber) return;
      a.currentTime = this.tuju / 1000;
      this.tuju = null;
    });
    a.addEventListener("playing", () => {
      if (!this.sumber || this.tampilan.keadaan !== "memuat") return;
      this.ubah({ keadaan: "main" });
      this.berdetak();
    });
    a.addEventListener("waiting", () => {
      if (this.tampilan.keadaan === "main") this.ubah({ keadaan: "memuat" });
    });
    // `timeupdate` still comes when the screen is off and the timer below is held back.
    a.addEventListener("timeupdate", () => this.periksa());
    a.addEventListener("ended", () => {
      const { keadaan } = this.tampilan;
      if (this.sumber && this.tuju === null && (keadaan === "main" || keadaan === "memuat")) this.selesaiAyat();
    });
    // Paused by something else: a phone call, the headphones coming out.
    a.addEventListener("pause", () => {
      if (this.tampilan.keadaan === "main" && !a.ended && this.hening === undefined) this.jeda();
    });
    a.addEventListener("error", () => {
      if (this.sumber && this.tampilan.keadaan !== "mati") this.gagal();
    });
    this.audio = a;
    return a;
  }

  private gagal() {
    this.hentikanJam();
    this.audio?.pause();
    this.ubah({ keadaan: "gagal" });
  }

  /** The recordings begin at the first ayah, so the basmalah comes from the same reciter's 1:1. Not
   *  for a single ayah that was asked for, nor before Al-Fatihah (its own) and At-Taubah (none). */
  private dibukaBasmalah(): boolean {
    const { rentang } = this.tampilan;
    const { surah, ayat } = this.urutan.bagian(this.kini.ayat);
    return ayat === 1 && this.kini.ayatKe === 1 && surah !== 1 && surah !== 9 && !!rentang && rentang.sampai > rentang.dari;
  }

  private potonganKini(data: DataQari) {
    return potongan(data, this.urutan, this.basmalah ? 1 : this.kini.ayat);
  }

  /** Start the current ayah from its first moment. */
  private putar() {
    this.hentikanJam();
    this.ulangiMulai = false;
    const giliran = (this.giliran += 1);
    const a = this.elemen();
    this.ubah({ keadaan: "memuat", ayat: this.kini.ayat });
    if (this.data) return this.arahkan(a, this.data);

    this.sumber = "";
    a.src = SENYAP;
    void a.play().catch(() => undefined);
    this.muat(this.tampilan.setelan.qari).then(
      (d) => {
        if (giliran !== this.giliran) return;
        this.data = d;
        // Paused while the timings were on their way: `lanjut` starts it.
        if (this.tampilan.keadaan === "memuat") this.arahkan(a, d);
      },
      () => {
        if (giliran === this.giliran) this.gagal();
      },
    );
  }

  private arahkan(a: HTMLAudioElement, data: DataQari) {
    const { url, dari } = this.potonganKini(data);
    if (this.sumber !== url || a.error) {
      this.tuju = dari;
      this.sumber = url;
      a.src = url;
      this.pasangKecepatan(a);
    } else if (a.readyState === 0) {
      this.tuju = dari;
    } else {
      this.tuju = null;
      a.currentTime = dari / 1000;
    }
    this.bunyikan();
  }

  private bunyikan() {
    const giliran = this.giliran;
    void this.elemen().play().then(
      () => {
        // Already playing when asked again: no "playing" event comes to say so.
        if (giliran === this.giliran && this.tampilan.keadaan === "memuat" && this.tuju === null && (this.audio?.readyState ?? 0) >= 3) {
          this.ubah({ keadaan: "main" });
          this.berdetak();
        }
      },
      (e: unknown) => {
        // A new recording asked for before this one began is not a failure.
        if (giliran !== this.giliran || (e as { name?: string })?.name === "AbortError") return;
        this.gagal();
      },
    );
  }

  private berdetak() {
    window.clearInterval(this.detak);
    this.detak = window.setInterval(() => this.periksa(), DETAK_MS);
  }

  private hentikanJam() {
    window.clearInterval(this.detak);
    window.clearTimeout(this.hening);
    this.detak = undefined;
    this.hening = undefined;
  }

  private periksa() {
    const a = this.audio;
    if (!a || !this.data || this.tampilan.keadaan !== "main" || this.tuju !== null || a.seeking || this.hening !== undefined) return;
    if (a.currentTime * 1000 >= this.potonganKini(this.data).sampai) this.selesaiAyat();
  }

  private selesaiAyat() {
    const { rentang, setelan } = this.tampilan;
    const a = this.audio;
    if (!rentang || !a || !this.data) return;
    if (this.basmalah) {
      this.basmalah = false;
      return this.putar();
    }
    const lewatWaktu = this.tidurPada !== null && Date.now() >= this.tidurPada;
    const lanjut = lewatWaktu ? null : berikutnya(this.kini, rentang, setelan);
    if (!lanjut) return this.berhenti();

    const lama = potongan(this.data, this.urutan, this.kini.ayat);
    const sambung = lanjut.ayat === this.kini.ayat + 1 && !a.ended && potongan(this.data, this.urutan, lanjut.ayat).url === lama.url;
    this.kini = lanjut;
    this.basmalah = this.dibukaBasmalah();
    if (setelan.jeda > 0) {
      a.pause();
      window.clearInterval(this.detak);
      this.hening = window.setTimeout(() => {
        this.hening = undefined;
        this.putar();
      }, ((lama.sampai - lama.dari) * setelan.jeda) / setelan.kecepatan);
      return;
    }
    // The next ayah of the same surah is already on its way out of the speaker.
    if (sambung) this.ubah({ ayat: lanjut.ayat });
    else this.putar();
  }
}

/** The stretch of recording that is one ayah, in milliseconds. */
export function potongan(data: DataQari, urutan: UrutanAyat, nomor: number): { url: string; dari: number; sampai: number } {
  const { surah, ayat } = urutan.bagian(nomor);
  const s = data.surah[surah - 1]!;
  return { url: s.url, dari: s.batas[ayat - 1]!, sampai: s.batas[ayat]! };
}
