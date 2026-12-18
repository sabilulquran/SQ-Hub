# ADR-0019: Satu peramban, satu akun

**Status:** ACCEPTED — **revisi 3, 2026-12-18**, atas keputusan Product Owner yang membatalkan
rencana "tambah akun ala Google". Kata-katanya: *"jangan ala google deh. tetap 1 peramban 1 akun
aja biar ngga beban storage. yg pasti perbaiki sistem keycloacknya."*
**Date:** 2026-12-18
**Specification:** HUB-IMPL-025 revisi 2 (`docs/specs/HUB-IMPL-025-satu-peramban-satu-akun.md`).
**Amends:** `docs/security/staff-authentication-policy.md` §8 — lihat D5.
**Supersedes:** revisi 1 dan 2 ADR ini (sidik akun di tautan peluncur, layar "Akun berbeda", dan
lapis 2 "lebih dari satu Akun SQ di satu peramban"). Semuanya **dibatalkan** dan tidak pernah
sampai ke production.
**Related:** ADR-0003 (Keycloak), ADR-0005 (migrasi auth HCIS), ADR-0012 D4 (naik verifikasi
Portal Organ), ADR-0014 (istilah), HUB-IMPL-022 (daftar peluncur bersama), HCIS AUTH-016
(back-channel logout).

## Context

### Kejadian yang memicu (production, 18 Desember 2026)

Dari HCIS sebagai pegawai A, owner mengetuk Kerja SQ di peluncur. Sesi Kerja SQ yang terbentuk
milik `sysadmin` (akun B), lalu Kerja SQ menolak. Pola kebalikannya juga ia alami: masuk sebagai
sysadmin lewat Kesiswaan, lalu HCIS meminta masuk lagi; keluar dan masuk sebagai akun lain, lalu
Kesiswaan masih memegang akun yang lama.

Sebabnya satu: **cookie sesi tiap aplikasi berumur 12 jam, sedangkan cookie identitas Keycloak
adalah cookie sesi peramban.** Menutup peramban membunuh sesi SSO tetapi tidak membunuh sesi
aplikasi, sehingga akun lama hidup berdampingan dengan akun baru.

### Yang terukur pada Keycloak 26.7.2

Diukur pada Keycloak 26.7.2 asli yang dijalankan lokal dengan realm uji dan empat klien
(ringkasannya di HUB-IMPL-025 §2); production tidak disentuh.

| Pertanyaan | Jawaban terukur |
| --- | --- |
| Berapa sesi SSO per peramban per realm? | Satu. Masuk sebagai orang lain saat cookie Keycloak utuh ditolak Keycloak (`different_user_authenticated`). |
| `prompt=login` + nama pengguna lain | Tetap meminta kata sandi akun yang sedang dipegang; `sid` tidak berubah. |
| Siapa yang menerima back-channel logout? | Hanya klien dengan `backchannel.logout.url`, `backchannel.logout.session.required=true` dan `frontchannelLogout=false`. |
| Sesi SSO kedaluwarsa sendiri | **Tidak ada pemberitahuan apa pun** ke aplikasi. |
| Cookie Keycloak hilang, cookie aplikasi hidup, lalu masuk sebagai akun lain | Sesi SSO baru lahir, sesi lama tetap hidup di server, tidak ada token logout, sesi menumpuk. |
| Keluar tanpa `id_token_hint` | Halaman konfirmasi Keycloak; tidak ada yang berakhir. |
| `prompt=none` | Kode bila SSO hidup; `login_required` bila tidak. |
| Baris di `offline_user_session` | Bukan bukti offline token: tabel itu juga menampung sesi biasa (`OFFLINE_FLAG='0'`). Tidak ada aplikasi SQ Suite yang meminta `offline_access`. |

Kesimpulan: Keycloak tidak bisa diminta memberi tahu aplikasi bahwa gerbangnya berganti, kecuali
pada keluar eksplisit. Aplikasi harus bisa menanyakannya sendiri, dan harus berhenti memegang
sesi lebih lama daripada gerbangnya.

## Decision

### D1 Satu peramban, satu akun

Tidak ada daftar akun, tidak ada pemilih akun, tidak ada penyimpanan akun per peramban. Sesi SSO
Akun SQ adalah satu-satunya kebenaran. Lapis 2 dibatalkan; HUB-IMPL-026 tidak jadi ditulis.

### D2 Sesi aplikasi tidak boleh hidup lebih lama daripada gerbangnya

Cookie sesi tiap aplikasi menjadi **cookie sesi peramban** (tanpa `Max-Age`), sejajar dengan
cookie identitas Keycloak. Batas idle dan maksimum di server tidak berubah.

### D3 Penanda gerbang, bukan sidik akun

Satu cookie di domain induk, `sq_gerbang`, berisi
`base64url(SHA-256("sq-gerbang/v1\n" + sid))[0:16]` — sidik **sesi SSO**, bukan identitas
seseorang. Ia tidak menyebut siapa pun, berganti tiap sesi SSO baru, dan tidak pernah dipakai
untuk memberi akses: satu-satunya yang bisa dilakukannya adalah membuat aplikasi **bertanya
ulang** kepada Keycloak.

Revisi 1 menaruh sidik **akun** di tautan peluncur. Itu dicabut: ia hanya menjaga perpindahan
yang lewat peluncur, membocorkan pembanding identitas ke riwayat peramban dan log, dan tidak
menjawab aplikasi yang dibuka langsung dari bookmark.

### D4 Satu pemeriksaan senyap

Sesi aplikasi hanya sah selama penanda cocok dengan `sid`-nya. Tidak cocok atau tidak ada →
aplikasi menjalankan satu pemeriksaan `prompt=none`: akun yang sama → lanjut diam-diam; akun lain
→ sesi diganti dengan pemberitahuan sekali tampil "Anda sekarang masuk sebagai …";
`login_required` → sesi dicabut dan pengguna dibawa ke halaman login. Tidak ada layar memilih
akun, dan layar "Akun berbeda" tiga pilihan dari revisi 1 dibatalkan.

Pengaman putaran: cookie sekali pakai berumur 120 detik per aplikasi, supaya cookie penanda palsu
dari subdomain lain paling jauh memaksa satu perjalanan OIDC.

### D5 Mengubah aturan §8 kebijakan autentikasi

> Sesi aplikasi berakhir bersama sesi Akun SQ yang melahirkannya. Aplikasi mengikat `sid` sesi
> SSO pada sesinya, menolak memakai sesi yang `sid`-nya tidak lagi dipegang peramban (penanda
> gerbang), dan menerima back-channel logout untuk mengakhiri sesi yang `sid`-nya berakhir. Bila
> identitas yang terbukti berbeda dengan sesi aplikasi yang dipegang peramban, sesi lama selalu
> diakhiri sebelum yang baru dibuat.

### D6 Keluar memakai `id_token_hint`

Tiap aplikasi menyimpan ID token terakhir di cookie HttpOnly berumur sesi peramban dan
mengirimkannya saat keluar, supaya tidak ada halaman konfirmasi dan sesi SSO benar-benar berakhir
— yang kemudian mengakhiri sesi aplikasi lain lewat back-channel logout.

### D7 Naik verifikasi tetap terikat akun yang sedang dipakai

Permintaan naik verifikasi hanya boleh dimulai dari sesi yang sah dan mengikat `issuer`+`sub`
sesi itu; callback menolak bila Keycloak menjawab akun lain. Terukur: `prompt=login` tidak
mengubah `sid`, jadi naik verifikasi tidak mengganggu aplikasi lain.

### D8 Setelan Keycloak

Setiap klien peramban realm `sq-staff` mendapat `backchannel.logout.url` ke penerima
aplikasinya, `backchannel.logout.session.required=true`, dan `frontchannelLogout=false`.
Diterapkan satu kali lewat skrip ops yang mencadangkan setelan lama dan bisa memulihkannya.

## Consequences

- Menutup peramban berarti masuk lagi di semua aplikasi. Ini konsekuensi yang disengaja: sesi
  aplikasi tidak lagi hidup sendirian.
- Setiap aplikasi membayar paling banyak satu perjalanan OIDC senyap per sesi peramban.
- Tidak ada layar tambahan di jalur normal; layar hanya muncul bila percobaan masuk gagal.
- Saat rilis, semua sesi yang ada kehilangan kesahihannya (tidak punya `sid`) dan setiap orang
  masuk sekali lagi.

## Asumsi `DRAFT`

Diambil tanpa aturan tertulis dan dilaporkan ke owner:

- cookie sesi aplikasi dan penanda berumur sesi peramban;
- jeda pengaman pemeriksaan senyap 120 detik;
- pemberitahuan "Anda sekarang masuk sebagai …" hilang sendiri sesudah 8 detik;
- sisi keluarga (realm `sq-keluarga`) dan pelamar (`sq-karir`) tidak ikut aturan ini;
- Portal Organ ikut aturan ini seperti aplikasi lain.
