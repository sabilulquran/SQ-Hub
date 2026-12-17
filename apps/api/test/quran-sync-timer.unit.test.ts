import { describe, expect, it, vi } from "vitest";

import { buatTimerSinkron, catatSinkron, perluSinkron } from "../src/modules/quran/sync-timer.js";
import { loadQuranConfig } from "../src/modules/quran/config.js";

/**
 * QURAN-IMPL-001 §5.4. The decision the timer makes is small and the consequence of getting it
 * wrong is not: too eager and we pull a 150 MB snapshot nightly, too slow and the seven-day window
 * in the Developer Terms closes while the copy on disk keeps being served.
 */
const jam = (n: number) => new Date(Date.UTC(2026, 11, 17, 0, 0, 0) + n * 3_600_000);
const SEKARANG = jam(200).getTime();

describe("kapan sinkron dijalankan", () => {
  it("salinan yang belum pernah sinkron dijalankan sekarang juga", () => {
    // Entah instalasi baru entah baris status yang hilang; keduanya ingin disinkron, bukan
    // menunggu enam hari untuk tahu yang mana.
    expect(perluSinkron({ terakhirPada: null, gagalBerturut: 0 }, SEKARANG, 144)).toBe(true);
  });

  it("belum waktunya selama belum lewat selangnya", () => {
    expect(perluSinkron({ terakhirPada: jam(200 - 143), gagalBerturut: 0 }, SEKARANG, 144)).toBe(false);
    expect(perluSinkron({ terakhirPada: jam(200 - 0.5), gagalBerturut: 0 }, SEKARANG, 144)).toBe(false);
  });

  it("jalan tepat saat selangnya terlewati", () => {
    expect(perluSinkron({ terakhirPada: jam(200 - 144), gagalBerturut: 0 }, SEKARANG, 144)).toBe(true);
    expect(perluSinkron({ terakhirPada: jam(200 - 500), gagalBerturut: 0 }, SEKARANG, 144)).toBe(true);
  });

  it("kegagalan sebelumnya tidak membuatnya jalan lebih cepat", () => {
    // Sinkron yang gagal berulang akan mengulang kegagalannya; mengulanginya tiap enam jam hanya
    // menambah beban ke pihak yang sedang bermasalah. Penjaga §5.5 yang mengurus salinan basi.
    expect(perluSinkron({ terakhirPada: jam(190), gagalBerturut: 9 }, SEKARANG, 144)).toBe(false);
  });
});

function poolPalsu(nilai: Record<string, unknown> | null) {
  const query = vi.fn(async (teks: string) => {
    if (teks.includes("FROM quran_status")) return { rows: nilai ? [{ nilai }] : [] };
    return { rows: [] };
  });
  return { query } as unknown as Parameters<typeof catatSinkron>[0] & { query: typeof query };
}

describe("apa yang dicatat setelah satu putaran", () => {
  it("sinkron berhasil memajukan last_synced_at dan menolkan hitungan gagal", async () => {
    const db = poolPalsu(null);
    await catatSinkron(db, { berhasil: true, keterangan: "gate lolos", gagalSebelumnya: 3 }, jam(200));
    const nilai = JSON.parse(db.query.mock.calls[0]![1]![0] as string);
    expect(nilai.gagal_berturut).toBe(0);
    expect(nilai.last_synced_at).toBe(jam(200).toISOString());
  });

  it("sinkron gagal TIDAK memajukan last_synced_at", async () => {
    // Ini inti §5.5. last_synced_at adalah umur salinan yang sedang dilayani, bukan umur percobaan
    // terakhir. Memajukannya saat gagal akan menyembunyikan salinan yang membasi di balik timer
    // yang rajin mencoba — dan 503 content_stale tidak akan pernah muncul.
    const db = poolPalsu({ last_synced_at: jam(100).toISOString(), gagal_berturut: 2 });
    await catatSinkron(db, { berhasil: false, keterangan: "keluar 1", gagalSebelumnya: 2 }, jam(200));
    const nilai = JSON.parse(db.query.mock.calls[0]![1]![0] as string);
    expect(nilai.last_synced_at).toBeUndefined();
    expect(nilai.gagal_berturut).toBe(3);
  });

  it("tiap putaran meninggalkan jejak audit", async () => {
    const db = poolPalsu(null);
    await catatSinkron(db, { berhasil: false, keterangan: "keluar 2", gagalSebelumnya: 0 }, jam(200));
    const audit = db.query.mock.calls.find((c) => String(c[0]).includes("quran_audit"));
    expect(audit).toBeDefined();
    expect((audit![1] as unknown[])[1]).toBe("sinkron_gagal");
  });
});

describe("satu putaran timer", () => {
  const config = { perintah: "/srv/sq-hub/quran-tools/jalankan.sh", selangJam: 144 };

  it("tidak menjalankan apa pun kalau belum waktunya", async () => {
    const jalankan = vi.fn();
    const pool = poolPalsu({ last_synced_at: jam(199).toISOString(), gagal_berturut: 0 });
    const timer = buatTimerSinkron({ pool: pool as never, config, jalankan, sekarang: () => SEKARANG });
    expect(await timer.sekali()).toBe("belum_waktunya");
    expect(jalankan).not.toHaveBeenCalled();
  });

  it("tidak pernah menjalankan dua putaran sekaligus", async () => {
    // Satu putaran menulis ulang direktori edisi. Dua sekaligus berarti yang kedua membaca berkas
    // yang sedang diganti yang pertama.
    const tertahan: { lepaskan?: () => void } = {};
    const jalankan = vi.fn(
      () =>
        new Promise<{ berhasil: boolean; keterangan: string }>((resolve) => {
          tertahan.lepaskan = () => resolve({ berhasil: true, keterangan: "selesai" });
        }),
    );
    const pool = poolPalsu(null);
    const timer = buatTimerSinkron({ pool: pool as never, config, jalankan, sekarang: () => SEKARANG });

    const pertama = timer.sekali();
    // Tik kedua datang sebelum yang pertama sempat memanggil pipeline — persis keadaan yang dulu
    // meloloskan keduanya, karena penjaganya dipasang setelah await pertama.
    expect(await timer.sekali()).toBe("sedang_jalan");

    await vi.waitFor(() => expect(tertahan.lepaskan).toBeTypeOf("function"));
    tertahan.lepaskan!();
    expect(await pertama).toBe("berhasil");
    expect(jalankan).toHaveBeenCalledTimes(1);
  });

  it("pipeline yang gagal dilaporkan gagal, bukan dilempar ke pemanggil", async () => {
    const jalankan = vi.fn(async () => ({ berhasil: false, keterangan: "keluar 1: C-11 gagal" }));
    const pool = poolPalsu(null);
    const timer = buatTimerSinkron({ pool: pool as never, config, jalankan, sekarang: () => SEKARANG });
    expect(await timer.sekali()).toBe("gagal");
  });
});

describe("konfigurasi timer", () => {
  const dasar = {
    QURAN_ENABLED: "true",
    QURAN_OIDC_CLIENT_ID: "quran-sq",
    QURAN_OIDC_CLIENT_SECRET: "rahasia",
    QURAN_PUBLIC_ORIGIN: "https://quran.sabilulquran.or.id",
  };

  it("tanpa QURAN_SYNC_COMMAND tidak ada timer sama sekali", () => {
    const config = loadQuranConfig({ ...dasar, QURAN_CONTENT_ROOT: "/srv/sq-hub/quran-content" } as NodeJS.ProcessEnv);
    expect(config?.sinkron).toBeNull();
  });

  it("tanpa QURAN_CONTENT_ROOT juga tidak, karena tidak ada tempat menulisnya", () => {
    const config = loadQuranConfig({ ...dasar, QURAN_SYNC_COMMAND: "/srv/x.sh" } as NodeJS.ProcessEnv);
    expect(config?.sinkron).toBeNull();
  });

  it("selang bawaan 144 jam, di bawah batas tujuh hari Developer Terms", () => {
    const config = loadQuranConfig({
      ...dasar,
      QURAN_CONTENT_ROOT: "/srv/sq-hub/quran-content",
      QURAN_SYNC_COMMAND: "/srv/sq-hub/quran-tools/jalankan.sh",
    } as NodeJS.ProcessEnv);
    expect(config?.sinkron).toEqual({ perintah: "/srv/sq-hub/quran-tools/jalankan.sh", selangJam: 144 });
    expect(config!.sinkron!.selangJam).toBeLessThan(168);
  });

  it("menolak selang yang melewati batas tujuh hari", () => {
    expect(() =>
      loadQuranConfig({
        ...dasar,
        QURAN_CONTENT_ROOT: "/srv/sq-hub/quran-content",
        QURAN_SYNC_COMMAND: "/srv/x.sh",
        QURAN_SYNC_INTERVAL_HOURS: "200",
      } as NodeJS.ProcessEnv),
    ).toThrow();
  });
});
