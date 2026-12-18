> **RETIRED / ARCHIVED — DO NOT DEPLOY — DO NOT RECREATE.** Staging references and staging commands in this document are historical evidence. The production VPS is production-only by owner decision of 2 October 2026. See the permanent-retirement runbook; historical staging instructions do not authorize deployment.

# SQ Hub Staff Authentication Policy

**Status:** ACCEPTED
**Date:** 2026-08-27, amended 11 December 2026 (§6.1), 17 December 2026 (§8) and 18 December 2026 (§8, ADR-0019)
**Applies to:** internal Staff identities using Akun SQ / Keycloak

## Goal
Memberikan pengalaman login yang sederhana untuk Staff sekaligus menetapkan baseline keamanan yang konsisten untuk HCIS, SPMB Admin, SQ Hub, dan aplikasi internal berikutnya.

## 1. Identity key vs login identifier
Aplikasi tidak boleh memakai NIP, email, atau username sebagai technical foreign key identitas.

Technical identity key adalah pasangan OIDC `issuer` + `subject (sub)` yang diperlakukan sebagai opaque stable identifier.

Human login identifier:
- **Employee:** NIP/`employee_number` adalah username utama ketika tersedia.
- **Employee:** email yang unik dan sudah diverifikasi boleh diterima sebagai alternatif login.
- **Staff tanpa NIP:** email yang unik dan sudah diverifikasi menjadi username utama sampai ada identifier bisnis lain yang benar-benar dibutuhkan.
- **NIK tidak boleh digunakan sebagai username/login identifier.**
- Jangan membuat nomor Staff paralel hanya untuk kebutuhan authentication.

Username/email boleh berubah sesuai lifecycle bisnis; aplikasi domain tetap mengikat principal berdasarkan `issuer + sub`, bukan string login.

## 2. Account provisioning
- Akun SQ/Keycloak adalah pemilik credential dan authentication lifecycle.
- SQ Hub adalah pemilik Application Access.
- Domain application tidak membuat password Staff sendiri.
- Account baru harus memiliki email yang dapat digunakan untuk activation/recovery sebelum self-service recovery diaktifkan.
- Employee identity menggunakan NIP dari Employee master sebagai kandidat username; jangan menduplikasi NIP ke identifier bisnis baru.

## 3. Password policy
Baseline awal:
- minimum 12 karakter;
- password tidak boleh sama dengan username/NIP;
- gunakan password blacklist/common-password protection yang tersedia pada provider bila operasionalnya terkelola dengan baik;
- tidak mewajibkan kombinasi artifisial huruf besar + kecil + angka + simbol jika panjang sudah memenuhi baseline;
- tidak ada rotasi password periodik hanya berdasarkan umur;
- password wajib diganti setelah reset administratif, indikasi compromise, atau perubahan security policy yang memang membutuhkan reset.

Password lama HCIS tidak menjadi credential Akun SQ setelah migration cutover.

## 4. MFA policy
### Wajib MFA sejak Foundation v1
MFA wajib untuk identity yang memiliki salah satu kategori akses berikut:
- Keycloak/Akun SQ administrator;
- SQ Hub platform administrator atau pengelola Application Access;
- HCIS Super Admin;
- administrator aplikasi/domain;
- role yang dapat melihat atau mengubah data berisiko tinggi milik orang lain, termasuk payroll/payslip organisasi, finance administration, credential, security policy, access-control configuration, atau personal-data administration yang sensitif;
- Human Capital/Employee-master administrator yang dapat melakukan perubahan terhadap data pegawai lintas unit/organisasi.

Domain boleh mewajibkan MFA untuk role tambahan berdasarkan risiko.

### Staff biasa
Untuk Staff tanpa akses sensitif/privileged, MFA boleh diaktifkan secara sukarela pada Foundation v1. Enforcement untuk seluruh Staff dapat diputuskan kemudian setelah enrollment/support experience terbukti baik.

### Faktor awal
- TOTP authenticator adalah faktor kedua baseline awal.
- Recovery codes wajib tersedia untuk akun yang diwajibkan MFA.
- Passkey/WebAuthn boleh digunakan dan didorong setelah UAT perangkat/browser; belum menjadi satu-satunya metode recovery pada Foundation v1.
- SMS OTP bukan baseline MFA SQ Hub.

## 5. Login failure / brute-force protection
- Keycloak brute-force protection wajib diaktifkan.
- Baseline operasional awal: setelah 5 kegagalan berurutan, berikan temporary lock/wait sekitar 15 menit; konfigurasi final divalidasi pada staging agar tidak mudah menimbulkan denial-of-service terhadap akun Staff.
- Permanent lock otomatis tidak digunakan sebagai default.
- Security events yang relevan harus dapat diaudit tanpa menyimpan password/token.

## 6. Session policy
Baseline Foundation v1:
- **SSO Session Idle:** 8 jam.
- **SSO Session Max:** 12 jam.
- **Remember Me:** menyala untuk realm staf `sq-staff` atas keputusan owner 11 Desember 2026, dengan idle 12 jam dan masa maksimal 7 hari (`ssoSessionIdleTimeoutRememberMe` 43.200 detik, `ssoSessionMaxLifespanRememberMe` 604.800 detik). Hanya berlaku bagi yang mencentang "Ingat saya"; yang tidak mencentang tetap pada 8 jam/12 jam di atas. Setelan realmnya diterapkan menurut urutan di §6.1, bukan seketika keputusan dibuat.
- **Access token lifespan:** 5 menit sebagai baseline; aplikasi tidak menggunakan access-token lifetime sebagai UX session lifetime.
- Aplikasi boleh mempunyai server-side application session, tetapi lifetime absolutnya tidak boleh melampaui SSO max tanpa reauthentication.

Tujuannya adalah satu login untuk satu hari kerja normal, bukan login permanen lintas hari. Remember Me adalah pengecualian yang dipilih sadar, atas keputusan owner 11 Desember 2026, dan alasannya ada di §6.1.

### 6.1 Remember Me pada realm staf — keputusan owner 11 Desember 2026

Bagian ini berlaku sekarang. Spanduk di kepala dokumen menyangkut rujukan staging yang sudah
dipensiunkan, bukan kebijakan di bawahnya.

**Sebab.** Dengan Remember Me nonaktif, `AuthenticationManager.createLoginCookie` memakai
`maxAge = NewCookie.DEFAULT_MAX_AGE` (-1) dan hanya menggantinya bila `session.isRememberMe()`.
RESTEasy tidak menulis `Max-Age` untuk -1 dan tidak menulis `Expires` bila expiry null, jadi
`KEYCLOAK_IDENTITY` adalah cookie sesi peramban: ia mati begitu proses peramban ditutup. Cookie
sesi aplikasi SQ Suite justru bertahan 8–12 jam. Akibatnya peramban ditutup sebentar lalu dibuka
lagi: aplikasi yang sudah terbuka tetap "masuk", tetapi SSO sudah hilang, sehingga aplikasi
berikutnya meminta login penuh. Itulah keluhan "pindah aplikasi diminta login lagi".

**Nilai dan ruang lingkup.** `rememberMe = true`, idle 12 jam, maksimal 7 hari, hanya pada realm
`sq-staff`. Realm lain tidak berubah. Tidak ada pengecualian untuk akun istimewa: §4 mewajibkan MFA
bagi mereka, dan §6.1 ini berlaku realm-wide, termasuk akun yang memutus di Portal Organ.

**Yang ikut memanjang, bukan hanya `KEYCLOAK_IDENTITY`.**

| | Sebelum | Sesudah |
| --- | --- | --- |
| `KEYCLOAK_IDENTITY` (HttpOnly) | mati saat peramban ditutup | tersimpan di disk sampai 7 hari |
| `KEYCLOAK_SESSION` (**bukan** HttpOnly, dibaca JavaScript di origin Keycloak; isinya hash id sesi untuk iframe sesi OIDC, bukan kredensial yang bisa dipakai masuk) | 12 jam | 7 hari |
| `KEYCLOAK_REMEMBER_ME` | tidak ada | menyimpan username staf di disk **365 hari**; tidak dihapus oleh `rememberMe=false`, hanya oleh login berikutnya tanpa mencentang |
| Refresh token pada sesi yang diingat | 12 jam | 7 hari |

Offline session tidak diubah oleh keputusan ini, tetapi perlu diketahui saat menimbang risiko:
`offlineSessionIdleTimeout` 30 hari tanpa batas maksimal.

**Risiko yang diterima.** Sesi bertahan melewati penutupan peramban, hingga tujuh hari, dan
cookienya ada di disk. Perangkat yang hilang atau dipinjam bisa dipakai masuk jauh lebih lama
daripada sebelumnya.

**Perlindungan yang tersisa, apa adanya.** Di browser flow terikat `akun-sq-browser-trusted-device`,
sub-flow 2FA bersyarat berisi `OTP Form`, `WebAuthn Authenticator`, dan `Recovery Authentication
Code Form` yang **semuanya DISABLED**. Satu-satunya faktor kedua yang aktif adalah provider
internal `sq-trusted-device-otp` (HUB-IMPL-012) — yang justru bertugas **melewatkan** kode pada
perangkat yang sudah dipercaya. Jadi tidak ada OTP bawaan sebagai jaring pengaman, dan dua
mekanisme ini bertumpuk: cookie SSO tujuh hari di disk, di belakang mekanisme yang memang menekan
faktor kedua. Yang menahannya hanyalah kode yang diminta provider itu pada login penuh di perangkat
yang belum dipercaya.

Perlu ditegaskan arahnya, supaya tidak salah dibaca: kedua cacat HUB-IMPL-012 Rev 3 **membuang**
catatan perangkat tepercaya, sehingga akibatnya kode **lebih sering** diminta, bukan lebih jarang.
Tidak ada apa pun di Rev 2 atau Rev 3 yang membuat perangkat yang belum dipercaya bisa melewati
faktor kedua. Jadi Rev 3 bukan prasyarat keamanan untuk Remember Me. Alasan mengurutkannya lebih
dulu adalah: jangan mengubah dua perilaku masa hidup sesi sekaligus, dan daftar perangkat harus
berarti lebih dulu sebelum sesi tujuh hari bersandar padanya.

**Urutan penerapan.**

1. **Log kejadian realm lebih dulu.** `sq-staff` tidak pernah mencatat event sama sekali
   (`eventsEnabled=false`), sehingga §5 tidak terpenuhi dan tidak ada apa pun untuk mengawasi
   paparan yang lebih panjang ini — termasuk tidak ada cara memastikan ulang diagnosis di atas dari
   log. Nyalakan dulu.
2. **Pastikan step-up LoA sudah bersih.** Sub-flow `organ-stepup-loa2` sudah dicabut pada 11
   Desember 2026, tetapi `acr.loa.map` masih menempel di client `sq-organ`; lihat
   `docs/operations/ORGAN-IMPL-001-r2-keycloak.md` §1. Perlu diketahui: mencabut step-up itu juga
   **mematikan gerbang level 2 Portal Organ**, yang bergantung pada kesegaran `acr=2`. Jadi ini
   bukan sekadar pengurangan risiko, dan R2 tidak boleh dinyalakan sampai struktur yang benar
   dipasang.
3. **Rilis perbaikan perangkat tepercaya** (HUB-IMPL-012 Rev 3) ke image Keycloak.
4. Baru **nyalakan Remember Me**.

`sq-core-ops` `staff-session-policy.sh` menjalankan langkah 1 dan 4, dan menolak langkah 4 selama
rollback LoA belum tuntas — baik karena masih ada kondisi Level of Authentication yang hidup di
flow mana pun, maupun karena masih ada client yang membawa `acr.loa.map`. Hari ini yang kedua yang
berlaku: tidak ada kondisi yang hidup, tetapi `sq-organ` masih membawa map-nya.

**Mencabut.** `rememberMe = false` **mengakhiri seketika setiap sesi yang diingat**:
`AuthenticationManager.isSessionValid` menolak sesi yang dibuat dengan remember me ketika realm
sudah mematikannya, jadi permintaan berikutnya dari sesi itu gagal. Access token yang sudah
diterbitkan tetap berlaku sampai habis, paling lama 5 menit — penting bila ini dipakai menanggapi
perangkat yang hilang. Sesi milik orang yang tidak
pernah mencentang kotaknya tidak tersentuh, dan tidak perlu menghapus sesi lewat konsol —
menghapusnya justru akan mengeluarkan mereka juga. `KEYCLOAK_REMEMBER_ME` tetap ada sampai orang
itu login lagi tanpa mencentang.

## 7. Browser/OIDC session handling
Internal web application menggunakan standard OIDC Authorization Code flow. Untuk aplikasi yang memiliki backend:
- authorization-code exchange dan refresh-token handling dilakukan server-side;
- gunakan PKCE bila library/client flow mendukung dan sesuai konfigurasi;
- browser menyimpan hanya application session cookie yang `HttpOnly`, `Secure` di production, dan scoped ke application origin;
- jangan simpan access token atau refresh token di `localStorage`/`sessionStorage`;
- jangan memakai satu shared cookie untuk semua `*.sabilulquran.or.id`.

SSO terjadi karena aplikasi mempercayai session Akun SQ, bukan karena semua aplikasi berbagi cookie yang sama.

## 8. Logout
- Tombol **Keluar** harus mengakhiri application session dan Akun SQ SSO session.
- Logout dari satu aplikasi harus mengakhiri application session aplikasi lain yang lahir dari
  SSO session yang sama. Cookie sesi aplikasi hidup sendiri, jadi tanpa ini sesi lama masih bisa
  dibuka kembali setelah penggunanya keluar.
- Mekanismenya **OIDC back-channel logout**: klien diberi `backchannel.logout.url` dengan
  `backchannel.logout.session.required=true`, dan aplikasi mengakhiri sesi milik `sid` di logout
  token itu saja, bukan seluruh sesi penggunanya.
- `frontchannelLogout` pada klien yang memakai back-channel logout harus `false`. Diukur pada
  Keycloak 26.7.2: selama nilainya `true`, logout dari browser tidak pernah memanggil
  `backchannel.logout.url`, sehingga setelan itu tampak terpasang tetapi tidak berfungsi.
- Verifikasi logout token wajib asimetris (tolak HS256), mengikat `iss` dan `aud`, menuntut
  `sid` dan klaim `events` back-channel, menolak `nonce` (itu ciri ID token), dan membatasi umur
  token.
- **Satu peramban, satu akun** (ADR-0019 revisi 3, HUB-IMPL-025 revisi 2, 18 Desember 2026). Sesi
  aplikasi berakhir bersama sesi Akun SQ yang melahirkannya:
  - cookie sesi aplikasi adalah cookie sesi peramban (tanpa `Max-Age`), sejajar dengan cookie
    identitas Keycloak;
  - sesi aplikasi mengikat `sid` sesi SSO, dan hanya sah selama penanda gerbang `sq_gerbang` di
    domain induk cocok dengan `sid` itu;
  - tidak cocok atau tidak ada → aplikasi menjalankan satu pemeriksaan senyap `prompt=none` dan
    mengikuti jawabannya; akun yang berbeda menghasilkan sesi baru dengan pemberitahuan sekali
    tampil, bukan layar memilih akun;
  - bila identitas yang terbukti berbeda dengan sesi aplikasi yang dipegang peramban, sesi lama
    selalu diakhiri sebelum yang baru dibuat;
  - keluar mengirim `id_token_hint`, karena tanpa itu Keycloak hanya menampilkan halaman
    konfirmasi dan tidak ada sesi yang berakhir (terukur pada 26.7.2).
- SSO session yang berakhir karena **habis waktu** sengaja tidak mengusir sesi aplikasi: Keycloak
  tidak mengirim pemberitahuan untuknya, dan orang yang sedang bekerja tidak boleh terlempar keluar.
  Akibatnya sesi aplikasi dapat hidup lebih lama daripada SSO session asalnya, sampai TTL-nya sendiri.
- Menutup tab/browser bukan pengganti logout.

Status penerapan (17 Desember 2026): baru klien `hcis` yang memenuhi butir ini
(HCIS AUTH-016). Klien browser lain di realm `sq-staff` masih `frontchannelLogout=true` tanpa
`backchannel.logout.url`, jadi masih mungkin punya celah yang sama dan belum diuji satu per satu.

## 9. Recovery
- Self-service password recovery hanya melalui channel/flow yang telah diverifikasi.
- Admin tidak boleh mengetahui atau mengirimkan permanent password pengguna.
- Admin boleh memicu reset/required action yang memaksa pengguna membuat credential sendiri.
- Privileged account recovery harus menghasilkan audit event.
- Emergency/break-glass administration harus didokumentasikan sebelum production dan dilindungi MFA/credential custody yang terpisah dari akun harian.

## 10. Status and access
Authentication sukses tidak otomatis berarti semua aplikasi dapat dibuka.

Alur konseptual:
```text
Keycloak authenticates identity
        -> SQ Hub checks Application Access
        -> domain app resolves local principal
        -> domain app checks local role/permission/scope
```

Akun yang disabled pada **global identity lifecycle** tidak boleh memperoleh session baru. Domain-local suspension/application-access revocation tetap mengikuti owner masing-masing dan tidak boleh otomatis men-disable global identity.

Contoh: Staff dapat kehilangan akses HCIS tetapi tetap memiliki akses sah ke SPMB Admin. HCIS tidak berwenang mematikan Akun SQ global hanya karena status lokal HCIS berubah.

## 11. Review triggers
Policy ini harus direview jika:
- seluruh Staff akan diwajibkan MFA;
- passkey menjadi primary/passwordless login;
- mobile/native app diperkenalkan;
- session duration diubah signifikan;
- external identity (wali/siswa/applicant) disatukan dengan Staff realm;
- threat model atau compliance requirement berubah.
