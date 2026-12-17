# Daftar periksa aplikasi baru SQ Suite

**Status:** berlaku sejak 18 Desember 2026. Dibuat karena aturan rangka aplikasi
([sq-core-app-shell.md](../design/sq-core-app-shell.md), ACCEPTED 16 Oktober 2026) sudah tertulis
rapi tetapi tidak pernah diperiksa, sehingga aplikasi baru melanggarnya tanpa ketahuan: aplikasi
Al-Qur'an terbit tanpa peluncur sama sekali, jadi dari dalamnya tidak ada jalan kembali ke
aplikasi lain, dan Kerja menyembunyikan menu akun justru di layar tolak.

Berlaku untuk setiap aplikasi web SQ Suite di repositori mana pun (SQ-Hub, Kesiswaan SQ, HCIS, dan
yang berikutnya). Butir bertanda **(diperiksa)** gagal di CI bila dilanggar, di repositori yang
memuat pemeriksaannya; sisanya ditinjau manusia saat review.

## 1. Tempatnya dulu

- [ ] Aplikasi sudah masuk matriks [STRUKTUR-001](../product/struktur-sq-suite.md) (§5): portal,
      wajah, host, repositori, cara jalan menurut ADR-0014 D6.
- [ ] Punya satu specification ID (`<APP>-IMPL-00x`) di `docs/specs/` sebelum implementasi
      (AGENTS.md §2). Jangan mulai dari kode.
- [ ] Kepemilikan data eksplisit: prefix tabel sendiri, aturan sendiri, dijangkau aplikasi lain
      hanya lewat contract.

## 2. Rangka aplikasi (app shell)

Rujukan: [sq-core-app-shell.md](../design/sq-core-app-shell.md) bagian "Wajib untuk aplikasi baru".

- [ ] **(diperiksa)** Header memuat `AppLauncher` **dan** `AccountMenu`, berurutan
      Notifikasi → Peluncur → Menu akun. Tidak ada kontrol lain di baris kanan itu.
- [ ] **(diperiksa)** Peluncur tampil di semua keadaan, termasuk layar muat dan layar tolak, dan
      tidak bergantung pada hasil pemeriksaan akses.
- [ ] Menu akun tampil di semua keadaan selama ada sesi; absen hanya bila benar-benar belum masuk.
- [ ] Layar tolak menyebut akun yang sedang dipakai (nama tampilan, dan username bila ada) dan
      cara pindah akun. **Tidak** menampilkan NIP atau NIK.
- [ ] Ada rute `GET /api/<aplikasi>/sesi` yang hanya membaca cookie sesi, tanpa pemeriksaan
      Application Access, dan menjawab `{ displayName, username }` saja.
- [ ] Ada rute `GET /api/<aplikasi>/launcher` (HUB-IMPL-022) yang juga hanya butuh sesi; kegagalan
      apa pun menjawab daftar kosong, bukan halaman galat.
- [ ] Sidebar hanya navigasi: tidak ada kartu profil, tombol Keluar, atau kotak penjelasan.
- [ ] Ponsel: bilah bawah paling banyak 5 tujuan, yang terakhir "Lainnya"; menu akun terbuka
      sebagai bottom sheet.
- [ ] Rincian satu item terbuka sebagai pop-up, tidak menggeser halaman di belakangnya.

## 3. Identitas dan akses

- [ ] Masuk lewat Akun SQ (OIDC), cookie sesi host-only milik aplikasi sendiri.
- [ ] Gerbang pertama: Application Access milik aplikasi; gagal tertutup (tidak terbaca = ditolak).
- [ ] Peran di dalam aplikasi milik aplikasi itu sendiri, bukan role Keycloak.
- [ ] Tidak ada token di `localStorage`/`sessionStorage` (sudah dijaga `security.test.ts`).

## 4. Pemeriksaan otomatis

- [ ] Repositori ini punya uji yang gagal bila sebuah rangka aplikasi kehilangan peluncur atau menu
      akun. Di SQ-Hub: `apps/web/src/app-shell.test.ts`. Repositori baru menyalin pola yang sama.
- [ ] Pengecualian ditulis eksplisit di dalam uji itu beserta alasannya, bukan dilewati diam-diam.

## 5. Sebelum rilis

- [ ] Tangkapan layar terang dan gelap: desktop, area administrasi (bila ada), dan 390 px dengan
      sheet "Lainnya" terbuka.
- [ ] STRUKTUR-001 §5 diperbarui bila status aplikasi berubah.
- [ ] Wajah Laporan untuk Portal Organ sudah direncanakan, atau alasan pengecualiannya tercatat
      (STRUKTUR-001 §3).
