# KSW-IMPL-001 — Kesiswaan SQ R0: halaman depan

**Status:** `RELEASED` 2026-12-15 — `hub-09253a26-20261215` hidup di Mi8 sejak 04:58 UTC, blok edge terpasang 05:01 UTC; `kesiswaan.sabilulquran.or.id` menjawab 200. Runbook: `sq-core-ops` `runbooks/release-2026-12-15-kesiswaan-r0.md`. Kontrak implementasi untuk R0 saja. Mengizinkan implementasi di repository. Langkah production (blok edge dan rilis Hub) mengikuti aturan rilis owner 2026-10-27 dan dicatat di §7.
**Tanggal:** 2026-12-15
**Rancangan:** [KSW-001](../product/kesiswaan-sq-module-design.md)
**Terkait:** STRUKTUR-001 §5.2 · ADR-0014 D6 · [Desain C](../design/sq-core-design-system-c.md#cek-antarmuka) · `sq-core-ops` `scripts/mi8/directory-proxy.mjs`

## 1. Tujuan

Alamat `kesiswaan.sabilulquran.or.id` sudah mengarah ke Mi8 tetapi belum dilayani: pemeriksaan 2026-12-15 menjawab **421**, sama seperti `quran.` dan `keuangan.`. R0 membuat alamat itu menjawab dengan satu halaman yang menjelaskan untuk siapa aplikasi ini dan apa yang belum ada.

R0 **bukan** M1. Tidak ada induk murid, tidak ada data, tidak ada pengisian.

## 2. Batas

| Termasuk | Tidak termasuk |
| --- | --- |
| Satu halaman statis di `/` pada host `kesiswaan.` | Rute lain, menu, atau navigasi |
| Teks, tautan ke SQ Hub dan Keluarga SQ | Masuk dengan Akun SQ, sesi, cookie |
| Blok host di edge Mi8 | Tabel, migration, database, flag `*_ENABLED` |
| — | API, rute `/api/*` atau `/internal/*` |
| — | Client Keycloak, Application Access, peran |

## 3. Keputusan: R0 dilayani proses Hub

KSW-001 **KSW-D-11** menetapkan Kesiswaan SQ berjalan sebagai program dan database sendiri. Itu tetap berlaku untuk M1 dan seterusnya.

R0 adalah pengecualian yang sempit dan sengaja: **halaman tanpa data tidak memiliki apa pun**, sehingga tidak ada kepemilikan yang berpindah. Ia dilayani bundle web Hub yang sudah ada, seperti `kirim.`, `sekretariat.`, `kerja.`, dan `organ.`, dengan pemilihan berdasarkan hostname di `main.tsx`. Pola ini persis yang direncanakan Sosial & Dakwah: "R0 static homepage (no new process)".

Saat M1 dibangun, aplikasi mengambil alih hostname-nya sebagai program sendiri dan berkas R0 dihapus dari repo Hub. Tidak ada data yang perlu dipindahkan, karena R0 tidak menyimpan apa pun.

**KSW-D-13 (`DRAFT`):** R0 ditempatkan di proses Hub karena tidak memegang data; penempatan ini berakhir saat M1 dan tidak mengubah KSW-D-11.

## 4. Rute

| Host | Path | Hasil |
| --- | --- | --- |
| `kesiswaan.sabilulquran.or.id` | `/` | Halaman depan |
| `kesiswaan.sabilulquran.or.id` | lainnya | `not-found` — R0 belum punya halaman lain |
| Host lain | apa pun | Tidak terpengaruh; `isKesiswaanHost` hanya benar untuk `kesiswaan.` |

Berkas: `apps/web/src/kesiswaan/routes.ts`, `apps/web/src/kesiswaan/KesiswaanBeranda.tsx`, dirangkai di `apps/web/src/main.tsx`.

## 5. Isi halaman

Satu kolom, mengikuti Desain C: lockup "Kesiswaan", teal sebagai warna aksi, kartu radius 16 px, kontrol tinggi 44 px, dan mode gelap ikut setelan perangkat lewat token yang sudah ada.

| Bagian | Isi | Alasan |
| --- | --- | --- |
| Tanda keadaan | "Sedang dibangun" | Jujur sejak baris pertama; tidak menjanjikan tanggal |
| Judul dan ringkasan | Urusan murid **di luar kurikulum**, untuk guru, wali kelas, tata usaha, dan pengasuh | Arti "kesiswaan" (KSW-D-03) |
| Daftar unit | Taman Tahfizh, SDIT Tahfizh, SMPIT, PKBM | Satu induk untuk empat unit (KSW-D-02) |
| Yang akan diurus | Induk murid · Kehadiran dan perizinan · Asrama · Rapor terbit | Urutan tahap KSW-001 §8 |
| Kartu "Guru dan pengasuh" | Belum dibuka; nanti dengan Akun SQ di alamat ini. Tautan ke SQ Hub | Alamat ini pintu staf (KSW-D-03) |
| Kartu "Orang tua" | Alamat ini untuk petugas, bukan keluarga; laporan anak di Keluarga SQ. Tautan ke `keluarga.` | Jawaban atas kebingungan yang persis memicu penggantian nama |

**Tidak ditulis di halaman:** hafalan dan tahfizh (milik vendor, KSW-D-04), tanggal pembukaan, nama orang, dan angka apa pun tentang murid.

## 6. Uji

`apps/web/src/kesiswaan/kesiswaan.test.tsx`, dirender dengan `renderToStaticMarkup` seperti uji Kirim SQ:

1. `isKesiswaanHost` benar untuk `kesiswaan.` dan salah untuk `hub.`, `keluarga.`, `kerja.`;
2. `/` memberi `beranda`, path lain memberi `not-found`;
3. halaman memuat "Sedang dibangun" dan "Pengisian data belum dibuka";
4. keempat unit disebut;
5. tautan ke Keluarga SQ ada beserta kalimat bahwa alamat ini bukan untuk keluarga;
6. halaman tidak menyebut hafalan dan tidak memuat `/api/`.

Cek antarmuka Desain C dijalankan pada 320, 390, dan 1440 px; buktinya dilampirkan di PR.

## 7. Rilis

Tidak ada migration, jadi tidak ada backup database yang diperlukan. Dua langkah, urut:

1. **Rilis Hub** seperti biasa (bundle web). Belum ada perubahan yang terlihat karena edge belum merutekan hostname-nya.
2. **Blok host di edge**: tambahkan `kesiswaan.sabilulquran.or.id` ke `scripts/mi8/directory-proxy.mjs` menuju proses **web** Hub (3202), sejajar dengan blok `kerja.` dan `organ.`, lalu muat ulang proxy. Bedanya dengan kedua blok itu: R0 tidak punya API, jadi `/api/*` **dan** `/internal/*` dijawab 404 di edge, bukan diteruskan ke API Hub (3302). Jalur API baru dibuka saat M1, bersama programnya sendiri.

**Verifikasi:** `kesiswaan.sabilulquran.or.id/` menjawab 200 dan memuat judulnya; `hub.`, `kerja.`, `sekretariat.`, `organ.`, dan `keluarga.` tetap 200.

**Rollback:** hapus blok host dari proxy dan muat ulang; alamat kembali 421 dan tidak ada aplikasi lain yang terpengaruh. Tidak ada data yang perlu dipulihkan.

**Sesudah rilis:** STRUKTUR-001 §5.2 diperbarui — alamat `kesiswaan.` tidak lagi "usulan", dan statusnya menjadi "Halaman depan jalan (KSW-IMPL-001); M1 induk murid belum".

## 8. Risiko

| Risiko | Penanganan |
| --- | --- |
| Halaman depan disangka aplikasinya sudah jadi | Tanda "Sedang dibangun" dan kalimat "Pengisian data belum dibuka" ada di layar pertama |
| Orang tua mendarat di sini | Satu kartu khusus mengarahkan ke Keluarga SQ |
| Blok edge salah ketik dan mengenai host lain | Blok hostname sama persis seperti aplikasi lain; verifikasi §7 memeriksa lima host lama tetap 200 |
| R0 di proses Hub dianggap membatalkan KSW-D-11 | Dicatat sebagai pengecualian bertanggal di §3, berakhir saat M1 |
