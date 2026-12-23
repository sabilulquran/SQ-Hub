import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DataQari } from "@/quran/api";
import { Pemutar, SETELAN_AWAL, UrutanAyat, berikutnya, posisi, potongan } from "@/quran/pemutar";

/** Three small surahs of 3, 2 and 4 ayahs, every ayah two seconds long. */
const SURAH = [{ jumlah_ayat: 3 }, { jumlah_ayat: 2 }, { jumlah_ayat: 4 }];
const DATA: DataQari = {
  id: "a",
  nama: "A",
  surah: SURAH.map((s, i) => ({ url: `https://contoh.test/${i + 1}.mp3`, batas: Array.from({ length: s.jumlah_ayat + 1 }, (_, n) => n * 2000) })),
};
const urutan = new UrutanAyat(SURAH);

/** An <audio> that plays only when the test moves its clock. */
class AudioPalsu extends EventTarget {
  preload = "";
  paused = true;
  ended = false;
  seeking = false;
  error: unknown = null;
  readyState = 0;
  defaultPlaybackRate = 1;
  playbackRate = 1;
  currentTime = 0;
  riwayat: string[] = [];
  private alamat = "";
  get src() {
    return this.alamat;
  }
  set src(v: string) {
    this.alamat = v;
    this.readyState = 0;
    this.currentTime = 0;
    this.ended = false;
    this.playbackRate = this.defaultPlaybackRate;
    this.riwayat.push(v.slice(-5));
  }
  play() {
    this.paused = false;
    this.ended = false;
    return Promise.resolve();
  }
  pause() {
    this.paused = true;
  }
  siap() {
    this.readyState = 4;
    this.dispatchEvent(new Event("loadedmetadata"));
    this.dispatchEvent(new Event("playing"));
  }
  sampai(detik: number) {
    this.currentTime = detik;
    this.dispatchEvent(new Event("timeupdate"));
  }
}

describe("urutan ayat", () => {
  it("nomor dan kunci saling berbalik", () => {
    expect(["1:1", "1:3", "2:1", "3:4"].map((k) => urutan.nomor(k))).toEqual([1, 3, 4, 9]);
    for (let n = 1; n <= urutan.jumlah; n += 1) expect(urutan.nomor(urutan.kunci(n))).toBe(n);
  });

  it("surah, halaman, dan juz adalah rentang dari ayat pertama ke ayat terakhirnya", () => {
    expect(urutan.rentangSurah(2)).toEqual({ dari: 4, sampai: 5 });
    expect(urutan.rentangSurah(3)).toEqual({ dari: 6, sampai: 9 });
    const halaman = ["1:1", "2:1", "3:2"];
    expect(urutan.rentangBagian(halaman, 1)).toEqual({ dari: 1, sampai: 3 });
    expect(urutan.rentangBagian(halaman, 1, 2)).toEqual({ dari: 1, sampai: 6 });
    expect(urutan.rentangBagian(halaman, 3)).toEqual({ dari: 7, sampai: 9 });
  });

  it("menemukan halaman tempat sebuah ayat berada", () => {
    expect([1, 3, 4, 6, 7, 9].map((n) => posisi([1, 4, 7], n) + 1)).toEqual([1, 1, 2, 2, 3, 3]);
  });
});

describe("yang diputar sesudah satu ayat selesai", () => {
  const jalan = (rentang: { dari: number; sampai: number }, setelan: Parameters<typeof berikutnya>[2], batas = 20) => {
    const urut: number[] = [];
    let kini: ReturnType<typeof berikutnya> = { ayat: rentang.dari, ayatKe: 1, rentangKe: 1 };
    while (kini && urut.length < batas) {
      urut.push(kini.ayat);
      kini = berikutnya(kini, rentang, setelan);
    }
    return urut;
  };

  it("sekali jalan berhenti di ayat terakhir", () => {
    expect(jalan({ dari: 2, sampai: 4 }, SETELAN_AWAL)).toEqual([2, 3, 4]);
    expect(jalan({ dari: 5, sampai: 5 }, SETELAN_AWAL)).toEqual([5]);
  });

  it("mengulang tiap ayat, seluruh rentang, atau keduanya", () => {
    expect(jalan({ dari: 2, sampai: 3 }, { ulangAyat: 3, ulangRentang: 1 })).toEqual([2, 2, 2, 3, 3, 3]);
    expect(jalan({ dari: 2, sampai: 3 }, { ulangAyat: 1, ulangRentang: 2 })).toEqual([2, 3, 2, 3]);
    expect(jalan({ dari: 2, sampai: 3 }, { ulangAyat: 2, ulangRentang: 2 })).toEqual([2, 2, 3, 3, 2, 2, 3, 3]);
  });

  it("terus-menerus tidak pernah selesai sendiri", () => {
    expect(jalan({ dari: 2, sampai: 3 }, { ulangAyat: 1, ulangRentang: "terus" })).toHaveLength(20);
  });
});

describe("pemutar", () => {
  let audio: AudioPalsu;
  let pemutar: Pemutar;
  const tenang = () => vi.advanceTimersByTimeAsync(0);
  const kini = () => [pemutar.baca().keadaan, pemutar.baca().ayat];

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("window", globalThis);
    audio = new AudioPalsu();
    pemutar = new Pemutar(urutan, "a", () => Promise.resolve(DATA), () => audio as unknown as HTMLAudioElement);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const mulai = async (dari: number, sampai: number) => {
    pemutar.siapkan();
    await tenang();
    pemutar.mulai({ dari, sampai });
    audio.siap();
  };

  it("melompat ke awal ayatnya setelah rekaman terbuka, bukan sebelumnya", async () => {
    pemutar.siapkan();
    await tenang();
    pemutar.mulai({ dari: 2, sampai: 2 });
    expect(audio.currentTime).toBe(0);
    audio.siap();
    expect(audio.currentTime).toBe(2);
    expect(kini()).toEqual(["main", 2]);
  });

  it("satu ayat berhenti tepat di akhirnya", async () => {
    await mulai(2, 2);
    audio.sampai(3.9);
    expect(kini()).toEqual(["main", 2]);
    audio.sampai(4);
    expect(kini()).toEqual(["mati", null]);
    expect(audio.paused).toBe(true);
  });

  it("ayat berikutnya di surah yang sama menyambung tanpa melompat", async () => {
    await mulai(1, 3);
    audio.sampai(2.05);
    expect(kini()).toEqual(["main", 2]);
    expect(audio.currentTime).toBe(2.05);
    expect(audio.riwayat).toEqual(["1.mp3"]);
  });

  it("berpindah rekaman saat surahnya habis, juga bila rekamannya selesai lebih dulu", async () => {
    await mulai(3, 6);
    audio.ended = true;
    audio.dispatchEvent(new Event("ended"));
    // Basmalah surah berikutnya diambil dari 1:1, dan bilah sudah menyebut surah itu.
    expect(kini()).toEqual(["memuat", 4]);
    audio.siap();
    audio.sampai(2);
    expect(kini()).toEqual(["memuat", 4]);
    audio.siap();
    audio.sampai(2.1);
    audio.sampai(4.1);
    expect(kini()).toEqual(["memuat", 6]);
    expect(audio.riwayat).toEqual(["1.mp3", "2.mp3", "1.mp3"]);
  });

  it("basmalah dibaca di awal surah, sekali, dan tidak untuk satu ayat yang diminta", async () => {
    pemutar.atur({ ulangAyat: 2, jeda: 1 });
    await mulai(4, 5);
    expect(audio.riwayat).toEqual(["1.mp3"]);
    audio.sampai(2);
    audio.siap();
    expect(audio.riwayat).toEqual(["1.mp3", "2.mp3"]);
    expect([audio.currentTime, audio.paused, ...kini()]).toEqual([0, false, "main", 4]);
    audio.sampai(2);
    await vi.advanceTimersByTimeAsync(2000);
    expect(audio.riwayat).toEqual(["1.mp3", "2.mp3"]);
    pemutar.berhenti();
    audio.riwayat = [];
    await mulai(6, 6);
    expect(audio.riwayat).toEqual(["3.mp3"]);
  });

  it("At-Taubah tidak dibuka dengan basmalah", async () => {
    const sepuluh = Array.from({ length: 10 }, () => ({ jumlah_ayat: 2 }));
    const data: DataQari = { ...DATA, surah: sepuluh.map((_, i) => ({ url: `https://contoh.test/s${i + 1}.mp3`, batas: [0, 2000, 4000] })) };
    pemutar = new Pemutar(new UrutanAyat(sepuluh), "a", () => Promise.resolve(data), () => audio as unknown as HTMLAudioElement);
    await mulai(17, 18);
    expect(audio.src).toBe("https://contoh.test/s9.mp3");
    await mulai(19, 20);
    expect(audio.src).toBe("https://contoh.test/s1.mp3");
  });

  it("jeda antarayat diam sepanjang ayatnya, lalu mulai ayat berikutnya", async () => {
    pemutar.atur({ jeda: 1, kecepatan: 0.5 });
    await mulai(1, 2);
    audio.sampai(2);
    expect(audio.paused).toBe(true);
    await vi.advanceTimersByTimeAsync(3900);
    expect(kini()).toEqual(["main", 1]);
    await vi.advanceTimersByTimeAsync(200);
    expect(pemutar.baca().ayat).toBe(2);
    expect(audio.paused).toBe(false);
  });

  it("dijeda di tengah keheningan, lanjutnya ke ayat yang memang gilirannya", async () => {
    pemutar.atur({ jeda: 1, ulangAyat: 2 });
    await mulai(1, 2);
    audio.sampai(2.02);
    pemutar.jeda();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(kini()).toEqual(["jeda", 1]);
    pemutar.lanjut();
    expect(audio.currentTime).toBe(0);
    expect(pemutar.baca().ayat).toBe(1);
  });

  it("jeda biasa melanjutkan dari tempatnya", async () => {
    await mulai(1, 3);
    audio.sampai(1.2);
    pemutar.jeda();
    pemutar.lanjut();
    await tenang();
    expect(audio.currentTime).toBe(1.2);
    expect(kini()).toEqual(["main", 1]);
  });

  it("yang menjeda dari luar, seperti telepon masuk, terlihat sebagai jeda", async () => {
    await mulai(1, 3);
    audio.pause();
    audio.dispatchEvent(new Event("pause"));
    expect(kini()).toEqual(["jeda", 1]);
  });

  it("tombol maju dan mundur tidak keluar dari rentangnya", async () => {
    await mulai(1, 2);
    pemutar.lompat(-1);
    expect(pemutar.baca().ayat).toBe(1);
    pemutar.lompat(1);
    pemutar.lompat(1);
    expect(pemutar.baca().ayat).toBe(2);
  });

  it("berhenti otomatis di akhir ayat, bukan di tengahnya", async () => {
    pemutar.atur({ tidur: 15, ulangRentang: "terus" });
    await mulai(1, 3);
    await vi.advanceTimersByTimeAsync(15 * 60_000 + 1);
    expect(pemutar.baca().keadaan).toBe("main");
    audio.sampai(2);
    expect(pemutar.baca().keadaan).toBe("mati");
  });

  it("kecepatan bertahan saat rekamannya berganti", async () => {
    pemutar.atur({ kecepatan: 1.25 });
    await mulai(3, 4);
    audio.sampai(6);
    expect(audio.playbackRate).toBe(1.25);
  });

  it("data yang belum tiba ditunggu, dan jawaban yang terlambat dibuang", async () => {
    let jawab: (d: DataQari) => void = () => undefined;
    pemutar = new Pemutar(urutan, "a", () => new Promise((r) => (jawab = r)), () => audio as unknown as HTMLAudioElement);
    pemutar.mulai({ dari: 1, sampai: 1 });
    // Suara senyap dulu, di dalam ketukan: Safari menolak suara yang mulai sesudahnya.
    expect(audio.paused).toBe(false);
    pemutar.berhenti();
    jawab(DATA);
    await tenang();
    expect(kini()).toEqual(["mati", null]);
    expect(audio.riwayat).not.toContain("1.mp3");
  });

  it("gagal mengambil data atau rekaman terlihat, dan bisa dicoba lagi", async () => {
    let gagal = true;
    pemutar = new Pemutar(urutan, "a", () => (gagal ? Promise.reject(new Error("x")) : Promise.resolve(DATA)), () => audio as unknown as HTMLAudioElement);
    pemutar.mulai({ dari: 1, sampai: 1 });
    await tenang();
    expect(kini()).toEqual(["gagal", 1]);
    gagal = false;
    pemutar.lanjut();
    await tenang();
    audio.siap();
    expect(kini()).toEqual(["main", 1]);
    audio.error = {};
    audio.dispatchEvent(new Event("error"));
    expect(kini()).toEqual(["gagal", 1]);
  });

  it("berganti qari mengulang ayat yang sedang dibaca dengan suara barunya", async () => {
    const lain: DataQari = { ...DATA, surah: DATA.surah.map((s, i) => ({ ...s, url: `https://contoh.test/b${i + 1}.mp3` })) };
    pemutar = new Pemutar(urutan, "a", (q) => Promise.resolve(q === "a" ? DATA : lain), () => audio as unknown as HTMLAudioElement);
    await mulai(2, 3);
    pemutar.atur({ qari: "b" });
    await tenang();
    expect(audio.src).toBe("https://contoh.test/b1.mp3");
    expect(pemutar.baca().ayat).toBe(2);
  });

  it("potongan ayat diambil dari rekaman surahnya", () => {
    expect(potongan(DATA, urutan, 5)).toEqual({ url: "https://contoh.test/2.mp3", dari: 2000, sampai: 4000 });
  });
});
