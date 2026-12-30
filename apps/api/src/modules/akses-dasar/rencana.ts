import type { IdentityRef } from "../application-access/types.js";
import type { AlasanLewat, AplikasiDasar, BarisAkses, OrangDirektori, Rencana } from "./types.js";

/**
 * HUB-IMPL-030 §4: satu fungsi murni yang menghitung selisih antara "siapa seharusnya punya akses"
 * dan "siapa yang punya akses hari ini". Tidak membaca basis data, tidak menulis apa pun, dan
 * tidak tahu soal mode: pemanggilnya yang memutuskan apakah hasilnya diterapkan.
 *
 * Yang dihitung selalu berangkat dari daftar orang di Organization Directory. Identitas yang
 * tidak pernah tertaut ke seorang pegawai — akun organ yayasan, akun luar, akun uji — tidak
 * pernah muncul di `beri` maupun `cabut`, karena ia tidak pernah tersentuh perulangan ini.
 */
export interface MasukanRencana {
  aplikasi: AplikasiDasar[];
  orang: OrangDirektori[];
  akses: BarisAkses[];
  /** Identitas Platform Administrator yang keanggotaannya aktif; tidak pernah dicabut otomatis. */
  adminPlatform: IdentityRef[];
  /** Pengaman putaran: false berarti tidak ada pencabutan sama sekali pada putaran ini. */
  bolehCabut: boolean;
}

/**
 * Issuer dibandingkan tanpa garis miring penutup, seperti `KerjaDirectory` membandingkannya.
 * Penulisan tetap memakai bentuk yang sudah tersimpan bila barisnya ada, supaya satu identitas
 * tidak pernah berakhir sebagai dua baris yang hanya beda garis miring.
 */
export function kunciIdentitas(identity: IdentityRef): string {
  return `${identity.issuer.replace(/\/$/, "")}\n${identity.subject}`;
}

function kunciBaris(identity: IdentityRef, aplikasi: string): string {
  return `${kunciIdentitas(identity)}\n${aplikasi}`;
}

export function hitungRencana(masukan: MasukanRencana): Rencana {
  const barisPer = new Map<string, BarisAkses>();
  // Bentuk issuer yang sudah dipakai identitas ini di basis data, supaya penulisan memakai yang sama.
  const issuerTersimpan = new Map<string, string>();
  for (const baris of masukan.akses) {
    barisPer.set(kunciBaris(baris.identitas, baris.kunci), baris);
    issuerTersimpan.set(kunciIdentitas(baris.identitas), baris.identitas.issuer);
  }

  const admin = new Set(masukan.adminPlatform.map(kunciIdentitas));
  const dasar = masukan.aplikasi.filter((a) => a.aktif && a.aksesDasar);
  // Aplikasi nonaktif tetap ikut dicabut: statusnya bisa dinyalakan lagi kapan saja, dan baris
  // akses yang tertinggal pada orang yang sudah keluar akan hidup kembali bersamanya.
  const cabutSaatKeluar = masukan.aplikasi.filter((a) => a.cabutSaatKeluar);

  const beri: Rencana["beri"] = [];
  const cabut: Rencana["cabut"] = [];
  const lewat: Record<AlasanLewat, number> = {
    dicabut_manual: 0,
    admin_platform: 0,
    tanpa_akun: 0,
    pencabutan_ditahan: 0,
  };
  let pegawaiAktif = 0;
  let pegawaiAktifBerakun = 0;

  for (const orang of masukan.orang) {
    const identitas = orang.identitas.map((ref) => ({
      issuer: issuerTersimpan.get(kunciIdentitas(ref)) ?? ref.issuer,
      subject: ref.subject,
    }));

    if (orang.aktif) {
      pegawaiAktif += 1;
      if (identitas.length === 0) {
        // Pegawai aktif tanpa Akun SQ: tidak diberi apa pun dan tidak dibuatkan akun (§4.2).
        lewat.tanpa_akun += 1;
        continue;
      }
      pegawaiAktifBerakun += 1;
      for (const ref of identitas) {
        for (const aplikasi of dasar) {
          const baris = barisPer.get(kunciBaris(ref, aplikasi.kunci));
          if (baris?.status === "active") continue;
          if (baris?.status === "revoked" && baris.sumber === "manual") {
            // DRAFT B: pencabutan tangan lengket. Hanya manusia yang bisa mengembalikannya.
            lewat.dicabut_manual += 1;
            continue;
          }
          beri.push({ identitas: ref, kunci: aplikasi.kunci });
        }
      }
      continue;
    }

    for (const ref of identitas) {
      if (admin.has(kunciIdentitas(ref))) {
        // Platform Administrator tidak pernah dicabut otomatis, dan keanggotaan adminnya tidak
        // disentuh sama sekali oleh penyelaras ini (§4.4).
        lewat.admin_platform += 1;
        continue;
      }
      for (const aplikasi of cabutSaatKeluar) {
        const baris = barisPer.get(kunciBaris(ref, aplikasi.kunci));
        if (baris?.status !== "active") continue;
        if (!masukan.bolehCabut) {
          lewat.pencabutan_ditahan += 1;
          continue;
        }
        cabut.push({ identitas: ref, kunci: aplikasi.kunci });
      }
    }
  }

  return { beri, cabut, lewat, pegawaiAktif, pegawaiAktifBerakun };
}

export function jumlahLewat(lewat: Record<AlasanLewat, number>): number {
  return Object.values(lewat).reduce((total, nilai) => total + nilai, 0);
}
