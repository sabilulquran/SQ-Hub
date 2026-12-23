import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { Terjemahan } from "@/quran/AyatSheet";
import { Ketentuan, Privasi } from "@/quran/Legal";
import { TentangMushaf } from "@/quran/TentangMushaf";
import { BingkaiHias, ubin } from "@/quran/Ornamen";
import { QuranRequestError, cariSurah, namaFont, type Edisi, type Halaman, type Surah } from "@/quran/api";
import { Geser, Kepala, KendaliPenuh, PESAN_BELUM, klasifikasiKegagalan } from "@/quran/QuranApp";
import {
  TINGGI_HALAMAN_CQI,
  barisDirata,
  barisPenuh,
  fitSama,
  glyphBasmalah,
  lebarDasar,
  potongPerAyat,
  skalaBaris,
  surahHalaman,
  tinggiBaris,
} from "@/quran/MushafHalaman";
import { ketukGanda } from "@/quran/layar-penuh";
import {
  HALAMAN_TERAKHIR,
  arahGeser,
  arahTombol,
  geser,
  isQuranHost,
  resolveQuranRoute,
  routeTanpaMasuk,
  spread,
} from "@/quran/routes";

describe("Al-Qur'an host routing (QURAN-IMPL-001 §3)", () => {
  it("claims only the quran. host", () => {
    expect(isQuranHost("quran.sabilulquran.or.id")).toBe(true);
    expect(isQuranHost("quran.localhost")).toBe(true);
    expect(isQuranHost("hub.sabilulquran.or.id")).toBe(false);
    expect(isQuranHost("kerja.sabilulquran.or.id")).toBe(false);
  });

  it("membuka mushaf di akar dan di /halaman/{n}", () => {
    expect(resolveQuranRoute("/")).toEqual({ name: "mushaf", halaman: null });
    expect(resolveQuranRoute("/halaman/45")).toEqual({ name: "mushaf", halaman: 45 });
    expect(resolveQuranRoute("/halaman/604")).toEqual({ name: "mushaf", halaman: 604 });
  });

  it("menolak nomor halaman di luar 1..604, bukan menjepitnya diam-diam", () => {
    expect(resolveQuranRoute("/halaman/0").name).toBe("not-found");
    expect(resolveQuranRoute("/halaman/605").name).toBe("not-found");
    expect(resolveQuranRoute("/halaman/abc").name).toBe("not-found");
  });

  it("QF-7: hanya privasi dan ketentuan yang boleh dibuka tanpa masuk", () => {
    expect(routeTanpaMasuk(resolveQuranRoute("/privasi"))).toBe(true);
    expect(routeTanpaMasuk(resolveQuranRoute("/ketentuan"))).toBe(true);
    expect(routeTanpaMasuk(resolveQuranRoute("/"))).toBe(false);
    expect(routeTanpaMasuk(resolveQuranRoute("/tentang"))).toBe(false);
  });
});

describe("§8.4 dua halaman berdampingan, ganjil di kanan", () => {
  it("satu halaman di HP", () => {
    expect(spread(45, false)).toEqual([45]);
    expect(spread(604, false)).toEqual([604]);
  });

  it("di layar lebar satu bentangan selalu mulai dari halaman ganjil", () => {
    // Barisnya mengalir dari kanan, jadi yang pertama di daftar adalah yang di kanan.
    expect(spread(45, true)).toEqual([45, 46]);
    expect(spread(46, true)).toEqual([45, 46]);
    expect(spread(47, true)).toEqual([47, 48]);
  });

  it("Al-Fatihah berhadapan dengan awal Al-Baqarah, seperti di mushaf cetak", () => {
    expect(spread(1, true)).toEqual([1, 2]);
    expect(spread(2, true)).toEqual([1, 2]);
  });

  it("dua halaman terakhir berpasangan", () => {
    expect(spread(604, true)).toEqual([603, 604]);
  });
});

describe("§8.4 geser halaman", () => {
  it("melangkah dua halaman di layar lebar, satu di HP", () => {
    expect(geser(44, 1, true)).toBe(46);
    expect(spread(geser(1, 1, true), true)).toEqual([3, 4]);
    expect(spread(geser(2, 1, true), true)).toEqual([3, 4]);
    expect(spread(geser(3, -1, true), true)).toEqual([1, 2]);
    expect(geser(44, 1, false)).toBe(45);
    expect(geser(46, -1, true)).toBe(44);
  });

  it("berhenti di ujung, tidak melewati 1 atau 604", () => {
    expect(geser(1, -1, true)).toBe(1);
    expect(geser(HALAMAN_TERAKHIR, 1, true)).toBe(HALAMAN_TERAKHIR);
  });
});

describe("§8.4 arah mushaf: halaman berikutnya ada di kiri", () => {
  it("geser ke kanan membuka halaman berikutnya, ke kiri kembali", () => {
    expect(arahGeser(120, 5)).toBe(1);
    expect(arahGeser(-120, 5)).toBe(-1);
  });

  it("ketukan dan gerakan tegak tidak membalik halaman", () => {
    expect(arahGeser(30, 0)).toBe(0);
    expect(arahGeser(80, 200)).toBe(0);
  });

  it("panah kiri di papan ketik menuju halaman di kiri", () => {
    expect(arahTombol("ArrowLeft")).toBe(1);
    expect(arahTombol("ArrowRight")).toBe(-1);
    expect(arahTombol("PageDown")).toBe(1);
    expect(arahTombol("PageUp")).toBe(-1);
    expect(arahTombol("a")).toBe(0);
  });

  it("panah tombol menunjuk ke luar, ke sisi halamannya", () => {
    const berikutnya = renderToStaticMarkup(<Geser arah={1} onKlik={() => undefined} mati={false} />);
    expect(berikutnya).toContain("lucide-chevron-left");
    expect(berikutnya.indexOf("<svg")).toBeLessThan(berikutnya.indexOf("<span"));
    const sebelumnya = renderToStaticMarkup(<Geser arah={-1} onKlik={() => undefined} mati={false} />);
    expect(sebelumnya).toContain("lucide-chevron-right");
    expect(sebelumnya.indexOf("<svg")).toBeGreaterThan(sebelumnya.indexOf("<span"));
  });
});

describe("§8.4 ketuk dua kali", () => {
  const awal = { x: 200, y: 400, saat: 1000 };

  it("dua ketukan cepat di tempat yang sama", () => {
    expect(ketukGanda(awal, { x: 210, y: 395, saat: 1220 })).toBe(true);
  });

  it("ketukan pertama, yang terlalu lama, atau yang berjauhan bukan ketukan ganda", () => {
    expect(ketukGanda(null, awal)).toBe(false);
    expect(ketukGanda(awal, { x: 200, y: 400, saat: 1400 })).toBe(false);
    expect(ketukGanda(awal, { x: 300, y: 400, saat: 1100 })).toBe(false);
  });
});

describe("§8.4 layar penuh", () => {
  it("saat baru masuk memberi tahu cara memunculkan tombolnya lagi", () => {
    const html = (petunjuk: boolean) => renderToStaticMarkup(
      <KendaliPenuh tampak petunjuk={petunjuk} nomor="3" onBalik={() => undefined} diAwal={false} diAkhir={false} onKeluar={() => undefined} />,
    );
    expect(html(true)).toContain("Ketuk layar dua kali");
    expect(html(false)).not.toContain("Ketuk layar dua kali");
  });

  const kendali = (tampak: boolean) => renderToStaticMarkup(
    <KendaliPenuh tampak={tampak} nomor="3–4" onBalik={() => undefined} diAwal={false} diAkhir={false} onKeluar={() => undefined} />,
  );

  it("punya jalan keluar dan tombol berikutnya di sebelah kiri", () => {
    const html = kendali(true);
    expect(html).toContain("Keluar");
    expect(html.indexOf("Berikutnya")).toBeLessThan(html.indexOf("Sebelumnya"));
  });

  it("saat tersembunyi tidak menghalangi ketukan pada ayat", () => {
    expect(kendali(false)).toContain("pointer-events-none");
    expect(kendali(true)).not.toContain("pointer-events-none");
  });
});

const SURAH: Surah[] = [
  { nomor: 1, nama_arab: "الفاتحة", nama_latin: "Al-Fatihah", arti: "Pembukaan", jumlah_ayat: 7, tempat_turun: "makkiyah", halaman_awal: 1 },
  { nomor: 2, nama_arab: "البقرة", nama_latin: "Al-Baqarah", arti: "Sapi Betina", jumlah_ayat: 286, tempat_turun: "madaniyah", halaman_awal: 2 },
  { nomor: 18, nama_arab: "الكهف", nama_latin: "Al-Kahf", arti: "Gua", jumlah_ayat: 110, tempat_turun: "makkiyah", halaman_awal: 293 },
];

describe("§8.4 pencarian nama surah dalam huruf Latin dan Arab", () => {
  it("mencari dengan huruf Latin, tanpa peduli huruf besar atau tanda hubung", () => {
    expect(cariSurah(SURAH, "kahf").map((s) => s.nomor)).toEqual([18]);
    expect(cariSurah(SURAH, "AL BAQARAH").map((s) => s.nomor)).toEqual([2]);
    expect(cariSurah(SURAH, "al-fatihah").map((s) => s.nomor)).toEqual([1]);
  });

  it("mencari dengan huruf Arab", () => {
    expect(cariSurah(SURAH, "الكهف").map((s) => s.nomor)).toEqual([18]);
  });

  it("mencari dengan artinya, karena itu yang diingat sebagian orang", () => {
    expect(cariSurah(SURAH, "gua").map((s) => s.nomor)).toEqual([18]);
  });

  it("nomor surah langsung menunjuk satu surah", () => {
    expect(cariSurah(SURAH, "18").map((s) => s.nomor)).toEqual([18]);
  });
});

describe("nama font per halaman", () => {
  it("satu nama per halaman per edisi, aman dipakai di CSS", () => {
    expect(namaFont("qcf-v2-1441.v1", 45)).toBe("QCF-qcf-v2-1441-v1-45");
    expect(namaFont("qcf-v2-1441.v1", 45)).not.toBe(namaFont("qcf-v2-1441.v1", 46));
  });
});

const EDISI: Edisi = {
  edisi: "qcf-v2-1441.v1",
  mushaf: { nama: "QCF V2", keterangan: "King Fahd Complex Mushaf 1441 hijri print.", halaman: 604, baris_per_halaman: 15, qirat: "Hafs" },
  jumlah: { halaman: 604, surah: 114, ayat: 6236, font: 604 },
  navigasi: { juz: [1], hizb: [1] },
  dibangun_pada: "2026-12-15T07:00:00.000Z",
  disinkron_pada: "2026-12-15T07:00:00.000Z",
  quranenc: null,
  atribusi: "uji",
};

describe("§8.4 Tentang mushaf ini memuat seluruh atribusi", () => {
  const markup = renderToStaticMarkup(<TentangMushaf edisi={EDISI} />);

  it("menyebut Tanzil beserta tautannya (syarat L-1)", () => {
    expect(markup).toContain("Tanzil Project");
    expect(markup).toContain("https://tanzil.net");
  });

  it("memakai kalimat yang diminta Quran Foundation, apa adanya (QF-6)", () => {
    expect(markup).toContain("Quran fonts provided by Quran Foundation.");
  });

  it("menyebut versi isi dan kapan terakhir disegarkan", () => {
    expect(markup).toContain("qcf-v2-1441.v1");
    expect(markup).toContain("15 Desember 2026");
  });

  it("mengatakan terjemah belum dipasang, bukan diam saja", () => {
    expect(markup).toContain("Terjemah belum dipasang");
  });

  it("mengakui ornamennya gambar sendiri, bukan ukiran mushaf cetaknya", () => {
    expect(markup).toContain("Ukiran asli mushaf cetaknya");
    expect(markup).toContain("gambar kami sendiri");
    expect(markup).toContain("huruf Arab perangkat Anda");
  });

  it("tidak pernah menampilkan jam membaca (QURAN-001 §9.2)", () => {
    expect(markup).not.toMatch(/jam membaca|lama membaca|menit membaca/i);
  });
});

describe("terjemah pada lembar ayat (§2.4)", () => {
  const terjemah = {
    surah: 4, id: "id-kemenag", versi: "1.0.1", penerbit: "Kementerian Agama RI", sumber: "QuranEnc.com",
    items: [{ ayat: "4:1", teks: "Teks terjemah.[1]", catatan: "isi catatan" }],
  };
  const layar = renderToStaticMarkup(<Terjemahan ayat="4:1" isi={{ status: "ada", terjemah, teks: "Teks terjemah.[1]" }} />);

  it("teksnya utuh, dan catatan kakinya tidak ditampilkan (owner, 23 Des 2026)", () => {
    expect(layar).toContain("Teks terjemah.[1]");
    expect(layar).not.toContain("isi catatan");
  });

  it("menyebut penerbit, sumber, dan versi, dengan tautan ke ayat itu di sumbernya", () => {
    expect(layar).toContain("Kementerian Agama RI");
    expect(layar).toContain("versi 1.0.1");
    expect(layar).toContain('href="https://quranenc.com/id/browse/indonesian_affairs/4/1"');
  });
});

describe("murattal: kredit dan privasi (§2.7)", () => {
  it("menyebut Quran Foundation dan nama qarinya", () => {
    const layar = renderToStaticMarkup(<TentangMushaf edisi={{ ...EDISI, audio: [{ id: "a", nama: "Qari Contoh" }] }} />);
    expect(layar).toContain("Quran Foundation");
    expect(layar).toContain("Qari Contoh");
    expect(renderToStaticMarkup(<TentangMushaf edisi={EDISI} />)).not.toContain("Murattal");
  });

  it("kebijakan privasi mengatakan rekamannya diambil peramban langsung dari luar yayasan", () => {
    expect(renderToStaticMarkup(<Privasi />)).toMatch(/langsung dari server Quran Foundation/);
  });
});

describe("QF-7 dua halaman yang bisa dibuka tanpa masuk", () => {
  it("kebijakan privasi menyebut apa yang tidak disimpan", () => {
    const markup = renderToStaticMarkup(<Privasi />);
    expect(markup).toContain("Lama Anda membaca tidak pernah ditampilkan");
    expect(markup).toContain("tidak masuk ke log server");
    expect(markup).not.toContain("/api/");
  });

  it("ketentuan penggunaan melarang menyebarkan ulang isi mushaf", () => {
    const markup = renderToStaticMarkup(<Ketentuan />);
    expect(markup).toContain("disebarkan ulang");
    expect(markup).toContain("Developer Terms");
    expect(markup).not.toContain("/api/");
  });

});

describe("kegagalan muat pertama dibedakan menurut apa yang bisa pembaca lakukan", () => {
  it("404 berarti modulnya belum dinyalakan, bukan gangguan sesaat", () => {
    expect(klasifikasiKegagalan(new QuranRequestError(404, "NOT_FOUND", "Tidak ditemukan"))).toBe("belum");
  });

  it("layarnya tidak menyuruh mencoba lagi, karena mencoba lagi tidak mengubah apa pun", () => {
    // Satu kebohongan kecil di layar membuat pembaca menunggu sesuatu yang tidak akan terjadi
    // dengan menunggu. Yang benar: tidak ada yang perlu ia lakukan.
    expect(PESAN_BELUM.isi).not.toMatch(/coba lagi/i);
    expect(PESAN_BELUM.isi).toContain("Tidak ada yang perlu Anda lakukan");
  });

  it("dua halaman QF-7 tetap ditawarkan ketika mushafnya belum terbuka", () => {
    expect(PESAN_BELUM.tautan.map((t) => t.href)).toEqual(["/privasi", "/ketentuan"]);
  });

  it("401 menuju masuk, 403 ditolak, salinan basi tetap dibedakan", () => {
    expect(klasifikasiKegagalan(new QuranRequestError(401, "UNAUTHORIZED", "x"))).toBe("masuk");
    expect(klasifikasiKegagalan(new QuranRequestError(403, "FORBIDDEN", "x"))).toBe("ditolak");
    expect(klasifikasiKegagalan(new QuranRequestError(503, "content_stale", "x"))).toBe("basi");
    expect(klasifikasiKegagalan(new TypeError("jaringan putus"))).toBe("gagal");
  });
});

describe("rangka Al-Qur'an: peluncur dan menu akun (sq-core-app-shell.md)", () => {
  const sesi = { displayName: "Pembaca Mushaf", username: "pembaca" };

  it("memasang peluncur di baris kanan header, jadi jalan kembali ke SQ Hub tidak hilang", () => {
    const html = renderToStaticMarkup(<Kepala sesi={sesi} peluncur={null} onKeluar={() => undefined} />);
    expect(html).toContain('aria-label="Buka peluncur aplikasi"');
    expect(html).toContain('aria-label="Menu akun Pembaca Mushaf"');
    // Urutan yang ditetapkan: peluncur dulu, menu akun sesudahnya.
    expect(html.indexOf("Buka peluncur aplikasi")).toBeLessThan(html.indexOf("Menu akun"));
  });

  it("header yang sama dipakai saat belum ada context: nama diambil dari sesi", () => {
    const html = renderToStaticMarkup(<Kepala sesi={sesi} peluncur={null} onKeluar={() => undefined} />);
    expect(html).toContain("Pembaca Mushaf");
    expect(html).toContain("Akun SQ");
  });

  it("tanpa sesi: peluncur tetap ada, menu akun tidak dipaksakan", () => {
    const html = renderToStaticMarkup(<Kepala sesi={null} peluncur={null} onKeluar={() => undefined} />);
    expect(html).toContain('aria-label="Buka peluncur aplikasi"');
    expect(html).not.toContain("Menu akun");
  });
});

describe("baris mushaf dipotong per ayat, bukan per kata", () => {
  const kata = (glyph: string, ayat: string, posisi: number) =>
    ({ glyph, ayat, posisi, jenis: "kata" }) as const;

  it("menyatukan kata berurutan dari ayat yang sama", () => {
    const potongan = potongPerAyat([kata("ﭑ", "2:1", 1), kata("ﭒ", "2:1", 2), kata("ﭓ", "2:2", 1)]);
    expect(potongan).toEqual([
      { ayat: "2:1", glyph: "ﭑ ﭒ" },
      { ayat: "2:2", glyph: "ﭓ" },
    ]);
  });

  it("memisahkan lagi kalau ayatnya kembali muncul setelah ayat lain", () => {
    // Tidak terjadi dalam satu baris mushaf, tapi aturannya harus tetap jujur pada datanya:
    // menggabungkan yang terpisah akan memindahkan kata ke tempat yang salah di baris.
    const potongan = potongPerAyat([kata("ﭑ", "2:1", 1), kata("ﭒ", "2:2", 1), kata("ﭓ", "2:1", 2)]);
    expect(potongan.map((p) => p.ayat)).toEqual(["2:1", "2:2", "2:1"]);
  });

  it("baris kosong tidak menghasilkan potongan", () => {
    expect(potongPerAyat([])).toEqual([]);
  });
});

describe("ukuran baris dipaskan ke lebar halaman", () => {
  it("tidak mengubah apa pun kalau baris terlebar sudah muat", () => {
    expect(skalaBaris([300, 280, 310], 320)).toBe(1);
    expect(skalaBaris([320], 320)).toBe(1);
  });

  it("mengecilkan sesuai baris terlebar, bukan rata-rata", () => {
    // Satu baris yang terlalu lebar menentukan ukuran seluruh halaman: mushaf diset satu ukuran,
    // dan baris yang mengecil sendiri-sendiri akan terlihat seperti halaman yang goyah.
    expect(skalaBaris([200, 400], 300)).toBeCloseTo(0.75, 5);
  });

  it("halaman yang ditengahkan tidak pernah dibesarkan", () => {
    // Halaman 1 dan 2 memang diset sempit di dalam bingkai medali. Membesarkannya akan membuat
    // dua halaman berdampingan tampil dalam dua ukuran.
    expect(skalaBaris([100, 120], 400)).toBe(1);
  });

  it("halaman yang dirata dibesarkan sampai baris terlebar menyentuh ukuran", () => {
    // Inilah yang membuat perataan nyaris tak terasa: QCF memberi tiap baris satu halaman lebar
    // potong yang sama, jadi membawa baris terlebar ke tepi membawa semuanya.
    expect(skalaBaris([380, 400], 440, true)).toBeCloseTo(1.1, 5);
    expect(skalaBaris([400], 300, true)).toBeCloseTo(0.75, 5);
  });

  it("tidak pernah melewati batas atas dan bawah", () => {
    // 500/250 = 2 kalau tidak dibatasi; satu halaman aneh tidak boleh meledakkan hurufnya.
    expect(skalaBaris([200, 250], 500, true)).toBe(1.35);
    expect(skalaBaris([10_000], 320, true)).toBeGreaterThanOrEqual(0.4);
    expect(skalaBaris([10_000], 320)).toBeGreaterThanOrEqual(0.4);
  });

  it("aman saat belum ada yang bisa diukur", () => {
    expect(skalaBaris([], 320)).toBe(1);
    expect(skalaBaris([300], 0)).toBe(1);
  });
});

describe("mushaf Madinah: halaman mana yang dirata", () => {
  it("halaman 1 dan 2 ditengahkan, bukan dirata", () => {
    // Al-Fatihah dan awal Al-Baqarah dicetak di dalam bingkai medali: barisnya pendek dan
    // ditengahkan. Merata keduanya akan merentangkan baris tiga kata ke seluruh lebar halaman.
    expect(barisDirata(1)).toBe(false);
    expect(barisDirata(2)).toBe(false);
  });

  it("halaman 3 ke atas dirata penuh", () => {
    // Tanda pengenal mushaf Madinah: tiap baris mulai dan berakhir di tempat yang sama.
    expect(barisDirata(3)).toBe(true);
    expect(barisDirata(255)).toBe(true);
    expect(barisDirata(604)).toBe(true);
  });
});

describe("baris yang terlalu pendek tidak direntangkan", () => {
  it("baris yang sudah hampir penuh tetap dirata", () => {
    // Keadaan normal sebuah halaman mushaf: QCF memotong tiap baris satu halaman ke lebar yang
    // sama, jadi setelah dipaskan semuanya duduk di dekat tepi.
    expect(barisPenuh(500, 1.08, 544)).toBe(true);
    expect(barisPenuh(544, 1, 544)).toBe(true);
    expect(barisPenuh(381, 1, 544)).toBe(true);
  });

  it("baris yang jauh lebih pendek ditengahkan, bukan direnggangkan", () => {
    // 214 dari 544: merentangkannya membuka jurang di antara katanya. Satu baris yang tidak
    // seperti yang lain lebih baik terlihat ditengahkan daripada membuat seluruh halaman
    // tampak sengaja dibuat begitu.
    expect(barisPenuh(214, 1, 544)).toBe(false);
    expect(barisPenuh(380, 1, 544)).toBe(false);
  });

  it("aman sebelum ada yang terukur", () => {
    expect(barisPenuh(undefined, 1, 544)).toBe(false);
    expect(barisPenuh(500, 1, 0)).toBe(false);
    expect(barisPenuh(Number.NaN, 1, 544)).toBe(false);
  });
});

describe("halaman dipaskan ke tinggi layar", () => {
  it("proporsinya adalah jumlah seluruh bagian tingginya, bukan angka kira-kira", () => {
    // 5,2 (kepala) + 2 x 4,2 (pita bingkai dan selanya) + 15 x 9,2 (baris) + 7 (kaki).
    expect(TINGGI_HALAMAN_CQI).toBeCloseTo(158.6, 5);
  });

  it("jarak baris mengikuti layar yang lebih tinggi, tidak pernah di bawah irama halaman", () => {
    expect(tinggiBaris(TINGGI_HALAMAN_CQI)).toBeCloseTo(9.2, 5);
    expect(tinggiBaris(100)).toBe(9.2);
    expect(tinggiBaris(Number.NaN)).toBe(9.2);
    expect(tinggiBaris(183)).toBeGreaterThan(10);
    expect(tinggiBaris(400)).toBe(11.5);
  });

  it("lebih tinggi daripada lebar, seperti halaman mushaf cetak", () => {
    // Inilah sebabnya halaman harus mengambil ukurannya dari tinggi yang tersedia: dipaskan ke
    // lebar saja, ia selalu lebih tinggi dari layar dan pembaca harus menggulir untuk menamatkan
    // satu halaman lalu menggulir balik untuk membaliknya.
    expect(TINGGI_HALAMAN_CQI).toBeGreaterThan(100);
  });
});

describe("ukuran huruf dihitung dari yang benar-benar tergambar", () => {
  it("lebar yang sama diperoleh dari ukuran tergambar mana pun", () => {
    // Baris 503 px pada 27 px; saat tergambar di 13,5 px ia 251,5 px. Dulu kode menganggap ukuran
    // yang diminta sudah dipakai, dan setiap putaran mengecilkan huruf sekali lagi.
    expect(lebarDasar(503, 27, 27)).toBeCloseTo(503, 5);
    expect(lebarDasar(251.5, 13.5, 27)).toBeCloseTo(503, 5);
  });

  it("tanpa ukuran yang terbaca hasilnya bukan angka, bukan tebakan", () => {
    expect(lebarDasar(503, 0, 27)).toBeNaN();
    expect(lebarDasar(503, Number.NaN, 27)).toBeNaN();
  });
});

describe("ornamen halaman", () => {
  const kata = (ayat: string, posisi: number, jenis = "kata") => ({ glyph: `g${posisi}`, ayat, jenis, posisi });
  const halaman = (baris: unknown[]) => ({ nomor: 1, juz: [1], hizb: [1], baris }) as unknown as Halaman;

  it("basmalah diambil dari empat kata QS. 1:1, tanpa nomor ayatnya", () => {
    const awal = halaman([
      { nomor: 1, jenis: "kepala_surah", surah: 1, kata: [] },
      { nomor: 2, jenis: "ayat", kata: [1, 2, 3, 4].map((p) => kata("1:1", p)).concat(kata("1:1", 5, "akhir_ayat")) },
      { nomor: 3, jenis: "ayat", kata: [kata("1:2", 1)] },
    ]);
    expect(glyphBasmalah(awal)).toBe("g1 g2 g3 g4");
  });

  it("basmalah yang tidak utuh tidak dipakai", () => {
    expect(glyphBasmalah(halaman([{ nomor: 2, jenis: "ayat", kata: [kata("1:1", 1)] }]))).toBeNull();
  });

  it("nama surah di atas bingkai adalah surah baris pertama halaman", () => {
    const h = halaman([
      { nomor: 1, jenis: "ayat", kata: [kata("4:176", 1)] },
      { nomor: 6, jenis: "kepala_surah", surah: 5, kata: [] },
    ]);
    expect(surahHalaman(h)).toBe(4);
    expect(surahHalaman(halaman([]))).toBeNull();
  });

  it("motif pita selalu utuh, tidak terpotong di sudut", () => {
    const { jumlah, lebar } = ubin(92.8, 4.2);
    expect(Number.isInteger(jumlah)).toBe(true);
    expect(jumlah * lebar).toBeCloseTo(92.8, 5);
    expect(ubin(1, 4.2).jumlah).toBe(1);
  });

  it("bingkai tersembunyi dari pembaca layar dan tidak menahan ketukan", () => {
    const markup = renderToStaticMarkup(<BingkaiHias tinggi={146.4} pembuka={73.6} />);
    expect(markup).toContain('aria-hidden="true"');
    expect(markup).toContain("pointer-events-none");
    expect(markup).not.toMatch(/NaN|undefined/);
  });
});

describe("pengukuran berhenti saat tidak ada yang berubah", () => {
  const fit = (skala: number, lebar: [number, number][], ukur: number) => ({
    skala,
    lebar: new Map(lebar),
    ukur,
  });

  it("hasil yang sama menghentikan putaran ukur-pasang", () => {
    // Mengembalikan state lama, bukan salinan yang setara, adalah yang menghentikan putaran:
    // React melihat state yang sama dan tidak merender ulang.
    expect(fitSama(fit(1.2, [[1, 500]], 540), fit(1.2, [[1, 500]], 540))).toBe(true);
    expect(fitSama(fit(1.2, [[1, 500]], 540), fit(1.2009, [[1, 500.3]], 540))).toBe(true);
  });

  it("perubahan yang berarti tidak diabaikan", () => {
    expect(fitSama(fit(1.2, [[1, 500]], 540), fit(1.05, [[1, 500]], 540))).toBe(false);
    expect(fitSama(fit(1.2, [[1, 500]], 540), fit(1.2, [[1, 500]], 320))).toBe(false);
    expect(fitSama(fit(1.2, [[1, 500]], 540), fit(1.2, [[1, 500], [2, 480]], 540))).toBe(false);
    expect(fitSama(fit(1.2, [[1, 500]], 540), fit(1.2, [[2, 500]], 540))).toBe(false);
  });
});
