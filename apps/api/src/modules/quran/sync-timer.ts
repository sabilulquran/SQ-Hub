import { spawn } from "node:child_process";
import type { Pool } from "pg";

import { bacaStatusSinkron, type QuranSyncStatus } from "./content.js";
import { writeAudit, type Db } from "./db.js";
import type { QuranLog } from "./module.js";

/**
 * QURAN-IMPL-001 §5.4, the sync timer.
 *
 * Developer Terms give a synced copy seven days before it may no longer be used, so the default
 * interval is six — close enough to stay inside it, far enough not to pull a 150 MB snapshot every
 * night for a mushaf that has not changed since 1441 H. QuranEnc condition 6 rides along: the
 * translation is fetched by the same run, so "update to the latest version" is a schedule rather
 * than a promise.
 *
 * It runs the pipeline as a **child process**, never in this one. `build.mjs` reads and writes a
 * hundred megabytes with synchronous fs calls; importing it here would freeze the event loop for
 * minutes and hold the whole edition in this process's heap, which §11 forbids. A child also means
 * a failed build cannot take Hub down with it.
 *
 * What it never does is swap `current`. Only `verify.mjs --tukar` does that, and only after the
 * gate has passed; the timer's part ends at running the pipeline and recording what happened.
 */
export interface QuranSyncTimerConfig {
  /** The pipeline runner on disk, e.g. /srv/sq-hub/quran-tools/jalankan.sh. */
  perintah: string;
  /** Hours since the last successful sync before a run is due. */
  selangJam: number;
  /** How often to wake and look. */
  bangunJam?: number;
  /** A run that has not finished by now is a run that is stuck. */
  batasMenit?: number;
}

const JAM = 3_600_000;

/**
 * Is a run due?
 *
 * A copy that has never synced is due at once: it is either a fresh install or a status row that
 * was lost, and both want a sync rather than a wait of six days to find out.
 */
export function perluSinkron(status: QuranSyncStatus, sekarang: number, selangJam: number): boolean {
  if (!status.terakhirPada) return true;
  return sekarang - status.terakhirPada.getTime() >= selangJam * JAM;
}

export async function catatSinkron(
  db: Db,
  hasil: { berhasil: boolean; keterangan: string; gagalSebelumnya: number },
  sekarang: Date = new Date(),
): Promise<void> {
  // A failed run leaves `last_synced_at` alone. It is the age of the copy we are serving, not the
  // age of the last attempt, and §5.5 turns that age into `503 content_stale`: moving it on a
  // failure would quietly hide a copy going stale behind a timer that keeps trying.
  const nilai = hasil.berhasil
    ? { last_synced_at: sekarang.toISOString(), gagal_berturut: 0, terakhir: hasil.keterangan }
    : { gagal_berturut: hasil.gagalSebelumnya + 1, gagal_terakhir_pada: sekarang.toISOString(), terakhir: hasil.keterangan };

  await db.query(
    `INSERT INTO quran_status (kunci, nilai, diperbarui_pada) VALUES ('sinkron', $1::jsonb, now())
     ON CONFLICT (kunci) DO UPDATE SET nilai = quran_status.nilai || $1::jsonb, diperbarui_pada = now()`,
    [JSON.stringify(nilai)],
  );
  await writeAudit(db, {
    aktor: "system:quran-sync",
    aksi: hasil.berhasil ? "sinkron_selesai" : "sinkron_gagal",
    objekJenis: "konten",
    objekRef: "sinkron",
    alasan: hasil.keterangan,
  });
}

export function jalankanPerintah(
  perintah: string,
  batasMenit: number,
): Promise<{ berhasil: boolean; keterangan: string }> {
  return new Promise((resolve) => {
    const anak = spawn(perintah, [], { stdio: ["ignore", "pipe", "pipe"] });
    // Only the tail is kept. The pipeline prints a line per gate and several per step, and the
    // whole of it has no business sitting in this process's memory or in an audit row.
    let ekor = "";
    const simpan = (potong: Buffer) => {
      ekor = (ekor + potong.toString("utf-8")).slice(-2000);
    };
    anak.stdout?.on("data", simpan);
    anak.stderr?.on("data", simpan);

    const pembatas = setTimeout(() => {
      anak.kill("SIGKILL");
    }, batasMenit * 60_000);

    anak.on("error", (galat: Error) => {
      clearTimeout(pembatas);
      resolve({ berhasil: false, keterangan: `tidak bisa dijalankan: ${galat.message}` });
    });
    anak.on("close", (kode, sinyal) => {
      clearTimeout(pembatas);
      const akhir = ekor.trim().split("\n").slice(-3).join(" | ").slice(0, 400);
      if (sinyal) resolve({ berhasil: false, keterangan: `dihentikan (${sinyal}) setelah ${batasMenit} menit: ${akhir}` });
      else if (kode === 0) resolve({ berhasil: true, keterangan: akhir || "selesai" });
      else resolve({ berhasil: false, keterangan: `keluar ${kode}: ${akhir}` });
    });
  });
}

export interface QuranSyncTimer {
  /** One pass of the decision: is a run due, and if so, run it. Exported so tests can drive it. */
  sekali(): Promise<"belum_waktunya" | "sedang_jalan" | "berhasil" | "gagal">;
  mulai(): void;
  berhenti(): void;
}

export function buatTimerSinkron(input: {
  pool: Pool;
  config: QuranSyncTimerConfig;
  log?: QuranLog;
  jalankan?: (perintah: string, batasMenit: number) => Promise<{ berhasil: boolean; keterangan: string }>;
  sekarang?: () => number;
}): QuranSyncTimer {
  const { pool, config } = input;
  const log: QuranLog = (entry, pesan) => input.log?.(entry, pesan);
  const jalankan = input.jalankan ?? jalankanPerintah;
  const sekarang = input.sekarang ?? Date.now;
  const bangunJam = config.bangunJam ?? 6;
  const batasMenit = config.batasMenit ?? 45;

  let jadwal: NodeJS.Timeout | null = null;
  let sedangJalan = false;

  async function sekali(): Promise<"belum_waktunya" | "sedang_jalan" | "berhasil" | "gagal"> {
    // A pipeline run takes minutes and rewrites the edition directory. Two at once would have the
    // second one reading files the first is in the middle of replacing.
    //
    // The flag is claimed before the first `await`, not after reading the status: the body of an
    // async function runs to its first await synchronously, so this is the only place the check
    // and the claim cannot be split by another tick arriving in between. Claiming it after the
    // status query let two ticks both wait on that query and both go on to run the pipeline.
    if (sedangJalan) return "sedang_jalan";
    sedangJalan = true;
    try {
      const status = await bacaStatusSinkron(pool);
      if (!perluSinkron(status, sekarang(), config.selangJam)) return "belum_waktunya";

      log({ perintah: config.perintah }, "quran sync: mulai");
      const hasil = await jalankan(config.perintah, batasMenit);
      await catatSinkron(pool, { ...hasil, gagalSebelumnya: status.gagalBerturut }, new Date(sekarang()));
      log({ berhasil: hasil.berhasil, keterangan: hasil.keterangan }, "quran sync: selesai");
      return hasil.berhasil ? "berhasil" : "gagal";
    } finally {
      sedangJalan = false;
    }
  }

  return {
    sekali,
    mulai() {
      if (jadwal) return;
      jadwal = setInterval(() => {
        void sekali().catch((galat: unknown) => {
          // A sync that throws must never take the API process with it: the copy on disk is still
          // being served, and §5.5 is what decides when that stops being acceptable.
          log({ galat: galat instanceof Error ? galat.message : String(galat) }, "quran sync: gagal di luar pipeline");
        });
      }, bangunJam * JAM);
      // The timer is not a reason to keep the process alive during a shutdown.
      jadwal.unref?.();
    },
    berhenti() {
      if (jadwal) clearInterval(jadwal);
      jadwal = null;
    },
  };
}
