import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { AksesDasarView, kalimatPutaran } from "@/AksesDasarCard";
import { PilihanTarikOtomatis, pesanSimpanDasar } from "@/AksesDasarTarik";
import type { AksesDasarPutaran, AksesDasarRingkasan } from "@/types";

function putaran(ubah: Partial<AksesDasarPutaran> = {}): AksesDasarPutaran {
  return {
    id: "p1",
    selesaiPada: "2026-12-30T04:00:00.000Z",
    mode: "tulis",
    hasil: "selesai",
    sebab: null,
    diberi: 12,
    dicabut: 1,
    dilewati: 3,
    akanDicabut: 1,
    pegawaiAktif: 97,
    rincian: { akanDiberi: 12 },
    ...ubah,
  };
}

function ringkasan(ubah: Partial<AksesDasarRingkasan> = {}): AksesDasarRingkasan {
  return {
    setelan: { mode: "tulis", batasPencabutan: 5, lanjutkanSampai: null, diperbaruiPada: "2026-12-30T00:00:00.000Z", diperbaruiOleh: "uji" },
    putaran: [putaran()],
    pengingat: [],
    pengingatTersedia: true,
    ...ubah,
  };
}

describe("kartu akses dasar", () => {
  it("mengatakan dengan jelas bahwa mode laporan belum mengubah apa pun", () => {
    const html = renderToStaticMarkup(<AksesDasarView data={ringkasan({
      setelan: { mode: "laporan", batasPencabutan: 5, lanjutkanSampai: null, diperbaruiPada: "", diperbaruiOleh: "" },
      putaran: [putaran({ mode: "laporan", diberi: 0, dicabut: 0, rincian: { akanDiberi: 14 } })],
    })} />);
    expect(html).toContain("Laporan saja");
    expect(html).toContain("Akan memberi 14 akses");
    expect(html).toContain("Belum ada yang diubah");
  });

  it("menjelaskan putaran yang tertahan dan menawarkan tombol lanjutkan", () => {
    const html = renderToStaticMarkup(<AksesDasarView
      data={ringkasan({ putaran: [putaran({ hasil: "tertahan", sebab: "batas_pencabutan", dicabut: 0, akanDicabut: 9 })] })}
      onLanjutkan={() => undefined}
    />);
    expect(html).toContain("berhenti sebelum mencabut siapa pun");
    expect(html).toContain("Lanjutkan pencabutan");
  });

  it("tidak menawarkan lanjutkan untuk tahanan yang bukan soal batas", () => {
    const html = renderToStaticMarkup(<AksesDasarView
      data={ringkasan({ putaran: [putaran({ hasil: "tertahan", sebab: "direktori_basi", dicabut: 0 })] })}
      onLanjutkan={() => undefined}
    />);
    expect(html).toContain("belum diperbarui dalam 15 menit");
    expect(html).not.toContain("Lanjutkan pencabutan");
  });

  it("menyebut orang yang aksesnya dicabut tetapi akunnya masih hidup", () => {
    const html = renderToStaticMarkup(<AksesDasarView data={ringkasan({
      pengingat: [{ displayName: "Orang Satu", username: "198801", dicabutPada: "2026-12-29T00:00:00.000Z", aplikasi: ["hcis", "kerja-sq"] }],
    })} />);
    expect(html).toContain("akun masih bisa dipakai masuk");
    expect(html).toContain("Orang Satu");
    expect(html).toContain("hcis, kerja-sq");
  });

  it("kalimat putaran menyebut nol dengan jujur ketika belum ada putaran", () => {
    expect(kalimatPutaran(undefined)).toContain("Belum ada putaran");
  });

  it("menyebut berapa orang yang akan kehilangan akses sebelum tombol lanjutkan ditekan", () => {
    const html = renderToStaticMarkup(<AksesDasarView
      data={ringkasan({ putaran: [putaran({ hasil: "tertahan", sebab: "batas_pencabutan", dicabut: 0, akanDicabut: 40 })] })}
      onLanjutkan={() => undefined}
    />);
    expect(html).toContain("mencabut akses 40 orang");
    expect(html).toContain("Lanjutkan pencabutan 40 orang");
  });

  it("tidak menawarkan lanjutkan pada mode laporan, karena izinnya tidak akan mengubah apa pun", () => {
    const html = renderToStaticMarkup(<AksesDasarView
      data={ringkasan({
        setelan: { mode: "laporan", batasPencabutan: 5, lanjutkanSampai: null, diperbaruiPada: "", diperbaruiOleh: "" },
        putaran: [putaran({ mode: "laporan", hasil: "tertahan", sebab: "batas_pencabutan", dicabut: 0, akanDicabut: 40 })],
      })}
      onLanjutkan={() => undefined}
    />);
    expect(html).not.toContain("Lanjutkan pencabutan");
  });

  it("menyediakan saklar mati tanpa menunggu rilis", () => {
    const html = renderToStaticMarkup(<AksesDasarView data={ringkasan()} onUbahMode={() => undefined} onJalankan={() => undefined} />);
    expect(html).toContain("Saklar");
    expect(html).toContain("Mati");
    expect(html).toContain("Jalankan sekarang");
  });

  it("mengakui daftar pengingat yang belum tentu lengkap", () => {
    const html = renderToStaticMarkup(<AksesDasarView data={ringkasan({ pengingatGagal: 3 })} />);
    expect(html).toContain("3 akun tidak bisa diperiksa sekarang");
  });
});

describe("menarik akses otomatis saat penanda dimatikan (HUB-IMPL-030 §3.5)", () => {
  it("menyebut berapa orang yang akan kehilangan akses, dan bahwa akses tangan tidak disentuh", () => {
    const html = renderToStaticMarkup(<PilihanTarikOtomatis kunci="kerja-sq" jumlah={8} aksesDasar={false} checked={false} onChange={() => undefined} />);
    expect(html).toContain("Tarik juga dari 8 orang");
    expect(html).toContain("tidak disentuh");
    expect(html).toContain("mendapatkannya kembali");
  });

  it("tidak muncul selama penandanya menyala, atau bila tidak ada yang bisa ditarik", () => {
    expect(renderToStaticMarkup(<PilihanTarikOtomatis kunci="kerja-sq" jumlah={8} aksesDasar checked={false} onChange={() => undefined} />)).toBe("");
    expect(renderToStaticMarkup(<PilihanTarikOtomatis kunci="kerja-sq" jumlah={0} aksesDasar={false} checked={false} onChange={() => undefined} />)).toBe("");
    expect(renderToStaticMarkup(<PilihanTarikOtomatis kunci="kerja-sq" jumlah={null} aksesDasar={false} checked={false} onChange={() => undefined} />)).toBe("");
  });

  it("tidak ditawarkan untuk HCIS, yang akses otomatisnya adalah pintu masuk hampir semua pegawai", () => {
    expect(renderToStaticMarkup(<PilihanTarikOtomatis kunci="hcis" jumlah={14} aksesDasar={false} checked={false} onChange={() => undefined} />)).toBe("");
  });

  it("melaporkan jumlah yang benar-benar ditarik sesudah disimpan", () => {
    expect(pesanSimpanDasar(null)).toBe("Penanda akses dasar disimpan.");
    expect(pesanSimpanDasar(0)).toContain("Tidak ada akses otomatis");
    expect(pesanSimpanDasar(8)).toContain("ditarik dari 8 orang");
  });
});
