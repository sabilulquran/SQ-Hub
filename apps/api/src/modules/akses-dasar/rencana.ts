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
  /**
   * Bentuk issuer milik SQ Hub sendiri (`KEYCLOAK_ISSUER` sesudah dinormalkan oleh config).
   * Baris akses baru ditulis dengan bentuk ini, bukan dengan bentuk apa adanya dari snapshot
   * HCIS: pemeriksaan akses mencocokkan issuer persis huruf demi huruf, jadi satu garis miring
   * penutup di feed HCIS sudah cukup membuat ratusan pemberian tercatat tetapi tidak berlaku.
   */
  issuerHub: string;
}

/**
 * Issuer dibandingkan tanpa garis miring penutup, seperti `KerjaDirectory` membandingkannya.
 */
export function kunciIdentitas(identity: IdentityRef): string {
  return `${normalkan(identity.issuer)}\n${identity.subject}`;
}

function normalkan(issuer: string): string {
  return issuer.replace(/\/+$/, "");
}

function kunciBaris(identity: IdentityRef, aplikasi: string): string {
  return `${kunciIdentitas(identity)}\n${aplikasi}`;
}

export function hitungRencana(masukan: MasukanRencana): Rencana {
  // Semua baris yang cocok, bukan hanya yang terakhir: satu identitas bisa punya dua baris untuk
  // aplikasi yang sama bila issuer-nya pernah tersimpan dengan dan tanpa garis miring penutup.
  // Membuang salah satunya berarti mencabut separuh dan mengira sudah selesai.
  const barisPer = new Map<string, BarisAkses[]>();
  for (const baris of masukan.akses) {
    const kunci = kunciBaris(baris.identitas, baris.kunci);
    const daftar = barisPer.get(kunci);
    if (daftar) daftar.push(baris);
    else barisPer.set(kunci, [baris]);
  }

  const issuerHub = normalkan(masukan.issuerHub);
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
    // Baris baru ditulis dengan issuer Hub sendiri bila yang datang dari HCIS memang issuer yang
    // sama; issuer asing (tidak seharusnya ada) dibiarkan apa adanya supaya tidak diam-diam
    // dipindahkan ke realm Hub.
    const identitas = orang.identitas.map((ref) => ({
      issuer: normalkan(ref.issuer) === issuerHub ? masukan.issuerHub : ref.issuer,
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
          const baris = barisPer.get(kunciBaris(ref, aplikasi.kunci)) ?? [];
          if (baris.some((entry) => entry.status === "active")) continue;
          if (baris.some((entry) => entry.status === "revoked" && entry.sumber === "manual")) {
            // DRAFT B: pencabutan tangan lengket. Hanya manusia yang bisa mengembalikannya.
            lewat.dicabut_manual += 1;
            continue;
          }
          // Baris yang sudah ada ditulis ulang pada bentuk issuer-nya sendiri, supaya `ON CONFLICT`
          // kena dan tidak lahir baris kedua di sebelahnya.
          const adaBaris = baris[0];
          beri.push({ identitas: adaBaris ? adaBaris.identitas : ref, kunci: aplikasi.kunci });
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
        const baris = barisPer.get(kunciBaris(ref, aplikasi.kunci)) ?? [];
        for (const entry of baris) {
          if (entry.status !== "active") continue;
          if (!masukan.bolehCabut) {
            lewat.pencabutan_ditahan += 1;
            continue;
          }
          // Bentuk issuer baris itu sendiri, bukan bentuk yang dinormalkan: pencabutan harus kena
          // baris yang benar-benar ada, bukan membuat baris `revoked` kedua di sebelahnya.
          cabut.push({ identitas: entry.identitas, kunci: aplikasi.kunci });
        }
      }
    }
  }

  return { beri, cabut, lewat, pegawaiAktif, pegawaiAktifBerakun };
}

export function jumlahLewat(lewat: Record<AlasanLewat, number>): number {
  return Object.values(lewat).reduce((total, nilai) => total + nilai, 0);
}
