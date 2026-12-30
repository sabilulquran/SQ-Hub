import { loadFoundationConfig } from "../config.js";
import { createPool } from "../db/pool.js";
import { PgApplicationAccessRepository } from "../modules/application-access/repository.js";
import { ApplicationAccessService } from "../modules/application-access/service.js";
import { PgAksesDasarRepository } from "../modules/akses-dasar/repository.js";
import { PenyelarasAksesDasar } from "../modules/akses-dasar/service.js";
import { AKTOR_PENYELARAS, ALASAN_CABUT, type ModePenyelaras } from "../modules/akses-dasar/types.js";
import { PgOrganizationDirectory } from "../modules/organization-directory/repository.js";

/**
 * HUB-IMPL-030 §11: `npm run akses-dasar -- <perintah>`.
 *
 *   keadaan                 saklar, putaran terakhir, dan jumlah baris otomatis
 *   jalankan [--laporan]    satu putaran sekarang; `--laporan` menghitung tanpa menulis
 *   mode <mati|laporan|tulis>
 *   batas <angka>           batas pencabutan satu putaran
 *   lanjutkan               izin sekali pakai untuk melewati batas, berlaku 30 menit
 *   pulihkan [--apply]      cabut kembali setiap akses yang diberi penyelaras ini
 *
 * `pulihkan --apply` sengaja melewati batas pencabutan, kunci putaran, dan kekebalan Platform
 * Administrator: ia adalah jalan mundur, bukan putaran biasa (§11).
 *
 * Yang dicetak hanya angka, kunci aplikasi, dan delapan karakter pertama sebuah subject —
 * tidak pernah nama, NIP, nomor, atau alamat surel (§10).
 */
const config = loadFoundationConfig();
const pool = createPool(config.databaseUrl);
const repository = new PgAksesDasarRepository(pool);
const akses = new ApplicationAccessService(new PgApplicationAccessRepository(pool));
const penyelaras = new PenyelarasAksesDasar({
  repository,
  akses,
  direktori: new PgOrganizationDirectory(pool),
  issuerHub: config.keycloakIssuer,
  kunci: () => pool.connect(),
  log: (entry, message) => console.log(message, JSON.stringify(entry)),
});

const [perintah = "keadaan", ...sisa] = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
const bendera = new Set(process.argv.slice(2).filter((arg) => arg.startsWith("--")));
const oleh = `cli:${process.env.USER ?? process.env.USERNAME ?? "operator"}`;
const aktorCli = { kind: "system", ref: oleh } as const;
const alasanCli = sisa.slice(1).join(" ").trim() || "perubahan dari CLI";

function potong(subject: string): string {
  return `${subject.slice(0, 8)}…`;
}

try {
  switch (perintah) {
    case "keadaan": {
      const [setelan, putaran, otomatis] = await Promise.all([
        repository.bacaSetelan(),
        repository.daftarPutaran(5),
        repository.aksesOtomatisAktif(),
      ]);
      console.log("setelan:", JSON.stringify(setelan));
      console.log(`akses otomatis yang masih aktif: ${otomatis.length}`);
      const perAplikasi = new Map<string, number>();
      for (const baris of otomatis) perAplikasi.set(baris.kunci, (perAplikasi.get(baris.kunci) ?? 0) + 1);
      for (const [kunci, jumlah] of [...perAplikasi].sort()) console.log(`  ${kunci}: ${jumlah}`);
      console.log("putaran terakhir:");
      for (const entry of putaran) {
        console.log(`  ${entry.selesaiPada} ${entry.mode}/${entry.hasil}${entry.sebab ? ` (${entry.sebab})` : ""}` +
          ` diberi=${entry.diberi} dicabut=${entry.dicabut} akanDicabut=${entry.akanDicabut}` +
          ` dilewati=${entry.dilewati} pegawaiAktif=${entry.pegawaiAktif} ${JSON.stringify(entry.rincian)}`);
      }
      break;
    }
    case "jalankan": {
      const hasil = await penyelaras.jalankan({
        dipicuOleh: oleh,
        ...(bendera.has("--laporan") ? { paksaLaporan: true } : {}),
      });
      console.log(hasil ? JSON.stringify(hasil, null, 2) : "tidak ada putaran: saklar `mati`, atau putaran lain sedang berjalan");
      break;
    }
    case "mode": {
      const mode = sisa[0];
      if (mode !== "mati" && mode !== "laporan" && mode !== "tulis") throw new Error("mode harus mati, laporan, atau tulis");
      console.log(JSON.stringify(await repository.simpanSetelan({ mode: mode as ModePenyelaras, actor: aktorCli, alasan: alasanCli })));
      break;
    }
    case "batas": {
      const batas = Number(sisa[0]);
      if (!Number.isInteger(batas) || batas < 0 || batas > 10000) throw new Error("batas harus bilangan bulat 0..10000");
      console.log(JSON.stringify(await repository.simpanSetelan({ batasPencabutan: batas, actor: aktorCli, alasan: alasanCli })));
      break;
    }
    case "lanjutkan": {
      const sampai = new Date(Date.now() + 30 * 60 * 1000);
      console.log(JSON.stringify(await repository.simpanSetelan({ lanjutkanSampai: sampai, actor: aktorCli, alasan: `lanjutkan — ${alasanCli}` })));
      break;
    }
    case "pulihkan": {
      // Jalan pulih §11: setiap baris yang dibuka penyelaras ini ditutup kembali. Baris yang
      // diberikan manusia tidak tersentuh, karena `sumber`-nya bukan `otomatis`.
      const baris = await repository.aksesOtomatisAktif();
      console.log(`${baris.length} akses otomatis aktif${bendera.has("--apply") ? "" : " (laporan saja; tambahkan --apply untuk mencabut)"}`);
      for (const entry of baris) {
        console.log(`  ${entry.kunci} ${potong(entry.identitas.subject)}`);
        if (!bendera.has("--apply")) continue;
        await akses.setAccessOtomatis({
          identity: entry.identitas,
          applicationKey: entry.kunci,
          status: "revoked",
          reason: `${ALASAN_CABUT} — pemulihan HUB-IMPL-030`,
          actor: AKTOR_PENYELARAS,
        });
      }
      break;
    }
    default:
      throw new Error(`perintah tidak dikenal: ${perintah}`);
  }
} finally {
  await pool.end();
}
