import type { PoolClient } from "pg";

import type { ApplicationAccessService } from "../application-access/service.js";
import type { Projection } from "../organization-directory/repository.js";
import type { SyncAttempt } from "../organization-directory/repository.js";
import { hitungRencana, jumlahLewat } from "./rencana.js";
import type { PgAksesDasarRepository } from "./repository.js";
import { KUNCI_PUTARAN } from "./repository.js";
import {
  AKTOR_PENYELARAS,
  ALASAN_BERI,
  ALASAN_CABUT,
  type HasilPutaran,
  type OrangDirektori,
} from "./types.js";

/** Same freshness rule as HUB-IMPL-018 §11 and Kerja's directory view. */
const BASI_SETELAH_MS = 900_000;
/** DRAFT (§4.4 nomor 4): a drop of more than a tenth of the active workforce in one round. */
export const BATAS_PENYUSUTAN = 0.9;
/** A quiet round is only written down this often, so the log stays readable (§6). */
const DETAK_MS = 3_600_000;

export interface DepsPenyelaras {
  repository: PgAksesDasarRepository;
  akses: Pick<ApplicationAccessService, "setAccessOtomatis" | "getAccess">;
  direktori: { read(): Promise<Projection | null> };
  /** Issuer SQ Hub sendiri; baris akses baru ditulis dengan bentuk ini (§4.3). */
  issuerHub: string;
  /** Holds the round's advisory lock; released when the round ends. */
  kunci(): Promise<PoolClient>;
  now?: () => Date;
  log?: (entry: Record<string, unknown>, message: string) => void;
}

export interface PermintaanPutaran {
  dipicuOleh: string;
  /** The synchronization attempt that triggered this round, when there was one. */
  sinkron?: Pick<SyncAttempt, "result"> | null;
  /** CLI dry run: compute and record as a report even when the switch says `tulis`. */
  paksaLaporan?: boolean;
}

export class PenyelarasAksesDasar {
  constructor(private readonly deps: DepsPenyelaras) {}

  private get now(): Date {
    return (this.deps.now ?? (() => new Date()))();
  }

  /**
   * HUB-IMPL-030 §4: one reconciliation round. Returns null when the switch is off or another
   * round is already running — neither is worth a row in the log.
   */
  async jalankan(permintaan: PermintaanPutaran): Promise<HasilPutaran | null> {
    const setelan = await this.deps.repository.bacaSetelan();
    if (setelan.mode === "mati") return null;
    const mode = permintaan.paksaLaporan ? "laporan" : setelan.mode;
    const mulaiPada = this.now.toISOString();

    const client = await this.deps.kunci();
    let terkunci = false;
    try {
      const lock = await client.query<{ locked: boolean }>("SELECT pg_try_advisory_lock($1) AS locked", [KUNCI_PUTARAN]);
      terkunci = lock.rows[0]?.locked === true;
      if (!terkunci) return null;

      const projection = await this.deps.direktori.read();
      if (!projection) {
        return this.catat({
          mulaiPada, mode, hasil: "dilewati", sebab: "direktori_belum_ada",
          diberi: 0, dicabut: 0, dilewati: 0, akanDicabut: 0, pegawaiAktif: 0,
          rincian: {}, dipicuOleh: permintaan.dipicuOleh,
        }, true);
      }

      const orang: OrangDirektori[] = projection.snapshot.people.map((person) => ({
        id: person.id,
        aktif: person.active,
        identitas: person.identityRefs.map((ref) => ({ issuer: ref.issuer, subject: ref.subject })),
      }));
      const pegawaiAktif = orang.filter((entry) => entry.aktif).length;

      // §4.4: every reason a round may compute grants but refuse to take anything away.
      const basi = this.now.getTime() - Date.parse(projection.synchronizedAt) >= BASI_SETELAH_MS;
      const sebelumnya = await this.deps.repository.pegawaiAktifTerakhir();
      const menyusut = sebelumnya !== null && pegawaiAktif < sebelumnya * BATAS_PENYUSUTAN;
      const sebabTahan =
        permintaan.sinkron?.result === "FAILED" ? "sinkron_gagal"
        : basi ? "direktori_basi"
        : orang.length === 0 ? "direktori_kosong"
        : menyusut ? "penyusutan_tidak_wajar"
        : null;

      const [aplikasi, akses, adminPlatform] = await Promise.all([
        this.deps.repository.bacaAplikasi(),
        this.deps.repository.bacaAkses(),
        this.deps.repository.bacaAdminPlatform(),
      ]);

      const rencana = hitungRencana({
        aplikasi, orang, akses, adminPlatform, bolehCabut: sebabTahan === null,
        issuerHub: this.deps.issuerHub,
      });

      // DRAFT D: a round that would take access from more people than the limit stops before
      // revoking anyone and waits for an administrator. Grants are not held: they only ever add,
      // and holding them would make a careful round look like a broken one.
      const lanjutkanBerlaku =
        setelan.lanjutkanSampai !== null && Date.parse(setelan.lanjutkanSampai) > this.now.getTime();
      const lewatBatas = rencana.cabut.length > setelan.batasPencabutan && !lanjutkanBerlaku;
      const akanDicabut = rencana.cabut.length;
      if (lewatBatas) {
        rencana.lewat.pencabutan_ditahan += rencana.cabut.length;
        rencana.cabut = [];
      }
      const menulis = mode === "tulis";
      // Izinnya sekali pakai, jadi ia hanya boleh habis ketika pencabutan benar-benar ditulis.
      // Putaran mode `laporan` dan `--laporan` tidak menghabiskannya: admin yang menekan
      // "Lanjutkan" pada tahap laporan tidak kehilangan izinnya tanpa satu pun akses berubah.
      const memakaiLanjutkan = menulis && lanjutkanBerlaku && rencana.cabut.length > 0;
      if (memakaiLanjutkan) await this.deps.repository.pakaiLanjutkan();
      let diberi = 0;
      let dicabut = 0;
      let gagal = 0;
      if (menulis) {
        for (const langkah of rencana.beri) {
          try {
            const hasil = await this.deps.akses.setAccessOtomatis({
              identity: langkah.identitas, applicationKey: langkah.kunci,
              status: "active", reason: ALASAN_BERI, actor: AKTOR_PENYELARAS,
            });
            if (hasil === "diterapkan") diberi += 1;
          } catch (error) {
            // One failure never stops the rest of the round (§4.5).
            gagal += 1;
            this.deps.log?.({ event: "akses_dasar.langkah_gagal", arah: "beri", aplikasi: langkah.kunci, errorType: namaGalat(error) }, "akses dasar step failed");
          }
        }
        for (const langkah of rencana.cabut) {
          try {
            const hasil = await this.deps.akses.setAccessOtomatis({
              identity: langkah.identitas, applicationKey: langkah.kunci,
              status: "revoked", reason: ALASAN_CABUT, actor: AKTOR_PENYELARAS,
            });
            if (hasil === "diterapkan") dicabut += 1;
          } catch (error) {
            gagal += 1;
            this.deps.log?.({ event: "akses_dasar.langkah_gagal", arah: "cabut", aplikasi: langkah.kunci, errorType: namaGalat(error) }, "akses dasar step failed");
          }
        }
      }

      const sebab = lewatBatas ? "batas_pencabutan" : sebabTahan;
      const hasil: HasilPutaran["hasil"] = gagal > 0 ? "gagal" : lewatBatas || sebabTahan ? "tertahan" : "selesai";
      const perlu = rencana.beri.length > 0 || akanDicabut > 0 || sebab !== null;
      return this.catat({
        mulaiPada,
        mode,
        hasil,
        sebab,
        diberi,
        dicabut,
        dilewati: jumlahLewat(rencana.lewat),
        akanDicabut,
        pegawaiAktif,
        rincian: {
          // Counts and application keys only: no name, NIP, telephone, e-mail or OIDC subject (§10).
          akanDiberi: rencana.beri.length,
          ditulis: menulis,
          lanjutkanDipakai: memakaiLanjutkan,
          gagal,
          lewat: rencana.lewat,
          perAplikasi: perAplikasi(rencana.beri, rencana.cabut),
          pegawaiAktifBerakun: rencana.pegawaiAktifBerakun,
          direktoriVersi: projection.snapshot.version,
          direktoriAsOf: projection.snapshot.asOf,
        },
        dipicuOleh: permintaan.dipicuOleh,
      }, perlu);
    } finally {
      let lepasGagal: unknown = null;
      if (terkunci) {
        // Gagal melepas berarti koneksi ini masih memegang kunci. Mengembalikannya ke pool akan
        // memblokir setiap putaran berikutnya selama koneksi itu hidup, jadi ia dibuang.
        try { await client.query("SELECT pg_advisory_unlock($1)", [KUNCI_PUTARAN]); } catch (error) { lepasGagal = error; }
      }
      client.release(lepasGagal instanceof Error ? lepasGagal : undefined);
    }
  }

  /**
   * HUB-IMPL-030 §4.1: the basic set for one identity, at the moment an Akun SQ is provisioned
   * for a verified employee. This is the path that replaces the hand-written `hcis` grant.
   *
   * It does not wait for the Directory: HCIS has just verified the employee, and the Directory
   * may not carry the new identity link for another few minutes. It never revokes anything, and
   * it never reopens an access a person closed.
   *
   * With the switch at `mati` only `hcis` is given, exactly as before this specification.
   */
  async beriSaatProvisioning(input: {
    identity: { issuer: string; subject: string };
    aktor: { kind: "human" | "service" | "system"; ref: string };
    kunciHcis: string;
  }): Promise<{ hcis: "granted" | "already_active" | "revoked"; diberi: string[] }> {
    const setelan = await this.deps.repository.bacaSetelan();
    const aplikasi = await this.deps.repository.bacaAplikasi();
    // `hcis` selalu ikut: undangan HUB-IMPL-024 memang memberinya, dan mematikan penanda
    // `akses_dasar` pada `hcis` tidak boleh diam-diam menghentikan pemberian itu.
    const dasar = aplikasi.filter(
      (entry) => entry.aktif && (entry.kunci === input.kunciHcis || (setelan.mode !== "mati" && entry.aksesDasar)),
    );

    const diberi: string[] = [];
    for (const entry of dasar) {
      const hasil = await this.deps.akses.setAccessOtomatis({
        identity: input.identity,
        applicationKey: entry.kunci,
        status: "active",
        reason: ALASAN_BERI,
        actor: input.aktor,
      });
      if (hasil === "diterapkan") diberi.push(entry.kunci);
    }

    // HUB-IMPL-024 §4 keeps its three answers about `hcis` alone. "dilewati" means either the
    // access was already open or a person had closed it, and only the row itself tells which.
    if (diberi.includes(input.kunciHcis)) return { hcis: "granted", diberi };
    const terkini = await this.deps.akses.getAccess(input.identity, input.kunciHcis);
    return { hcis: terkini?.status === "active" ? "already_active" : "revoked", diberi };
  }

  /**
   * A round that found nothing to do and hit no guard is only written down once an hour, so the
   * "last round" card stays alive without filling the table with identical quiet rows.
   */
  private async catat(hasil: Omit<HasilPutaran, "id" | "selesaiPada">, perlu: boolean): Promise<HasilPutaran> {
    const lengkap = { ...hasil, selesaiPada: this.now.toISOString() };
    if (!perlu) {
      const [terakhir] = await this.deps.repository.daftarPutaran(1);
      const baru = !terakhir || this.now.getTime() - Date.parse(terakhir.selesaiPada) >= DETAK_MS;
      // Angka yang dikembalikan tetap angka putaran ini, tetapi `tersimpan: false` mengatakan
      // dengan jujur bahwa tidak ada baris baru yang ditulis dan id itu milik putaran sebelumnya.
      if (!baru) return { ...lengkap, id: terakhir.id, rincian: { ...lengkap.rincian, tersimpan: false } };
    }
    const disimpan = await this.deps.repository.catatPutaran(lengkap);
    this.deps.log?.({ event: "akses_dasar.putaran", ...ringkas(disimpan) }, "akses dasar round");
    return disimpan;
  }
}

function perAplikasi(beri: Array<{ kunci: string }>, cabut: Array<{ kunci: string }>) {
  const hitung: Record<string, { beri: number; cabut: number }> = {};
  for (const langkah of beri) {
    hitung[langkah.kunci] = { beri: (hitung[langkah.kunci]?.beri ?? 0) + 1, cabut: hitung[langkah.kunci]?.cabut ?? 0 };
  }
  for (const langkah of cabut) {
    hitung[langkah.kunci] = { beri: hitung[langkah.kunci]?.beri ?? 0, cabut: (hitung[langkah.kunci]?.cabut ?? 0) + 1 };
  }
  return hitung;
}

function ringkas(hasil: HasilPutaran) {
  return {
    putaran: hasil.id, mode: hasil.mode, hasil: hasil.hasil, sebab: hasil.sebab,
    diberi: hasil.diberi, dicabut: hasil.dicabut, dilewati: hasil.dilewati,
    akanDicabut: hasil.akanDicabut, pegawaiAktif: hasil.pegawaiAktif,
  };
}

function namaGalat(error: unknown): string {
  return error instanceof Error ? error.name : "unknown";
}
