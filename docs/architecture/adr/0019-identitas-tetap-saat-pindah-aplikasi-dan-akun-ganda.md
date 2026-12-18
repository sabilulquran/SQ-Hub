# ADR-0019: Identitas Tetap Saat Pindah Aplikasi, dan Lebih dari Satu Akun SQ di Satu Peramban

**Status:** ACCEPTED (keputusan teknis, 2026-12-18; revisi 2 hari yang sama setelah review keamanan independen) atas permintaan Product Owner, dengan asumsi `DRAFT` yang ditandai di D9. Permintaan owner, kata-katanya sendiri: *"Kalau sekalian bisa add account kaya google aja bisa ngga? Tapi pastiin perpindahan dari aplikasi ke aplikasinya mulus ngga mengubah sesi. Misalnya ada 2 sesi, ketika dari hcis imad ke kerja bgga berubah ke sysadmin."*
**Date:** 2026-12-18
**Specification:** HUB-IMPL-025 (lapis 1, kontrak untuk semua aplikasi). Lapis 2 mendapat spesifikasinya sendiri (HUB-IMPL-026) sebelum dibangun.
**Amends:** `docs/security/staff-authentication-policy.md` §8, butir "Aplikasi juga harus memeriksa identitas saat pengguna datang dari Akun SQ" — lihat D5.
**Related:** ADR-0003 (Keycloak), ADR-0005 (migrasi auth HCIS), ADR-0012 D4 (naik verifikasi Portal Organ), ADR-0014 (istilah), HUB-IMPL-012 (perangkat tepercaya), HUB-IMPL-022 (daftar peluncur bersama), HCIS AUTH-016 (back-channel logout).

## Context

### Kejadian yang memicu (data production, 18 Desember 2026)

Owner membuka HCIS sebagai pegawai (akun A, punya akses Kerja SQ aktif). Dari peluncur HCIS ia mengetuk Kerja SQ. Sesi Kerja SQ yang terbentuk justru milik akun `sysadmin` (akun B, tanpa akses Kerja SQ), lalu Kerja SQ menolak.

Sebabnya: cookie sesi HCIS masih milik A, sedangkan sesi SSO Akun SQ di peramban yang sama sudah milik B (owner masuk sebagai B sehari sebelumnya untuk Kesiswaan). Tautan peluncur tidak membawa identitas apa pun, dan tidak satu pun aplikasi SQ Suite mengirim `login_hint`. Aplikasi tujuan memulai OIDC tanpa petunjuk, Keycloak menjawab dengan siapa pun yang dipegang sesi SSO-nya, dan aplikasi menerima jawaban itu.

Tidak ada yang rusak secara protokol. Setiap aplikasi bekerja sesuai rancangan: sesi aplikasi hidup sendiri setelah login, sedangkan sesi SSO bisa berganti di belakangnya. Yang hilang adalah satu aturan: **aplikasi tujuan tidak tahu akun mana yang dimaksud penggunanya.**

### Apa yang bisa dan tidak bisa dilakukan Keycloak 26.7.2

Diperiksa dari kode sumber tag `26.7.2` (sama dengan production, `keycloak-services-26.7.2.jar`) — bukan dari ingatan atau dokumentasi umum.

| Pertanyaan | Jawaban | Bukti |
| --- | --- | --- |
| Berapa sesi SSO yang bisa dipegang satu peramban di satu realm? | **Satu.** Hanya ada satu cookie identitas (`CookieType.IDENTITY`, nama `KEYCLOAK_IDENTITY`, path realm) dan isinya menunjuk satu user session. | `AuthenticationManager.createLoginCookie`, `authenticateIdentityCookie` |
| `login_hint` saat sesi SSO milik orang lain | **Diabaikan.** `CookieAuthenticator` memakai sesi SSO sebelum formulir mana pun dijalankan, dan tidak pernah membaca `login_hint`. Petunjuk hanya mengisi kolom nama pengguna ketika belum ada pengguna sama sekali. | `CookieAuthenticator.authenticate`; `UsernamePasswordForm.authenticate` (cabang `context.getUser() != null`) |
| `prompt=login` + `login_hint=B` saat SSO milik A | **Meminta kata sandi A, bukan B.** Autentikator cookie menetapkan pengguna A lebih dulu, lalu karena `prompt=login` ia hanya menandai "attempted"; formulir berikutnya menyembunyikan kolom nama pengguna dan memeriksa kata sandi untuk A. | `CookieAuthenticator` (`setUser` sebelum `requireReauthentication`); `OIDCLoginProtocol.requireReauthentication` |
| `prompt=select_account` | **Tidak didukung.** Konstantanya ada, tetapi tidak dibaca di jalur otorisasi; perilakunya sama dengan tanpa `prompt`. | `OIDCLoginProtocol` (hanya `isPromptLogin`), tidak ada rujukan lain |
| `id_token_hint` di endpoint otorisasi | **Tidak dibaca.** Hanya dipakai di endpoint logout (dan CIBA). | `AuthorizationEndpoint` tidak menyimpannya; satu-satunya pemakai `LogoutEndpoint` |
| Masuk sebagai B di peramban yang memegang SSO A | Ditolak dengan halaman "*You are already authenticated as different user*" bila Keycloak menemukan sesi A pada sesi otentikasi yang sama. | `AuthenticationProcessor.attachSession`, `Messages.DIFFERENT_USER_AUTHENTICATED` |
| Parameter tambahan di permintaan otorisasi | Disimpan sebagai catatan klien `client_request_param_<nama>` (dibatasi jumlah dan ukurannya), dapat dibaca autentikator buatan sendiri. | `AuthzEndpointRequestParser.extractAdditionalReqParams` |

Kesimpulannya membenarkan dugaan awal:

1. **Keycloak tidak bisa dipaksa menjawab dengan akun tertentu.** Tidak ada parameter standar yang membuat Keycloak menolak atau berganti ketika sesi SSO milik orang lain. Pemeriksaan "apakah ini akun yang dimaksud" harus dilakukan **aplikasi**, di callback, terhadap `sub` yang kembali.
2. **Keycloak tidak bisa memegang dua akun sekaligus di satu peramban.** Fitur "tambah akun seperti Google" tidak tersedia sebagai setelan; ia menuntut pihak yang memegang daftar akun (pialang akun) dan satu cara untuk memindahkan cookie SSO ke sesi akun lain tanpa mengakhiri sesi yang lama. Keduanya tidak ada di Keycloak bawaan.

## Decision

### D1 Dua lapis, lapis 1 lebih dulu

- **Lapis 1 — identitas tidak pernah berganti diam-diam.** Wajib di semua aplikasi SQ Suite yang masuk lewat realm `sq-staff`: modul SQ Hub (SQ Hub, Akun SQ, Kerja SQ, Kirim SQ, Sekretariat SQ, Al-Qur'an, Portal Organ) dan aplikasi di repo terpisah (HCIS, Kesiswaan SQ, Aset SQ, sisi staf Karir SQ, sisi staf Keluarga SQ, sisi staf SPMB SQ). Tidak membutuhkan perubahan Keycloak.
- **Lapis 2 — lebih dari satu Akun SQ di satu peramban.** SQ Hub menjadi pialang akun, dibantu satu provider Keycloak baru. Dibangun setelah lapis 1 di production.

Lapis 1 berdiri sendiri: tanpa lapis 2 pun kasus owner selesai, karena aplikasi tujuan berhenti dan bertanya alih-alih menjadi akun lain.

### D2 Prinsip: petunjuk identitas hanya bisa mempersempit

Sebuah tautan bisa menyatakan "saya mengharapkan akun X". Ia **tidak pernah** bisa memberi akses sebagai X. Akses selalu datang dari bukti OIDC yang baru (atau dari sesi aplikasi yang sudah ada), dan petunjuk hanya bisa menyebabkan aplikasi **menolak atau bertanya**. Karena itu tautan buatan orang lain paling jauh hanya membuat korban melihat layar pilihan, tidak pernah membuatnya masuk sebagai orang lain.

### D3 Sidik akun di tautan peluncur

Tautan antar-aplikasi membawa satu parameter: **`akun=<sidik>`**.

```text
sidik = base64url( SHA-256( "sq-akun/v1\n" + issuer + "\n" + sub ) ) dipotong 22 karakter
```

- `issuer` ditulis tanpa garis miring penutup (`https://login.sabilulquran.or.id/realms/sq-staff`).
- 22 karakter base64url = 132 bit. Cukup untuk membandingkan, tidak cukup untuk ditebak.
- **Bukan `sub` mentah, bukan nama pengguna.** Nama pengguna staf adalah NIP, dan `sub` adalah pengenal tetap seseorang; tautan masuk ke riwayat peramban, log akses, dan header `Referer`. Sidik bisa dibandingkan oleh aplikasi yang sudah mengenal `sub` (sesi lokalnya, atau `sub` yang baru kembali dari Keycloak), tetapi tidak membocorkan siapa pemiliknya kepada yang membaca log.
- Sumber sidik adalah **server** aplikasi asal, dari sesinya sendiri. Daftar peluncur bersama (HUB-IMPL-022) menambahkan kolom `launchUrl` = `canonicalUrl` + `?akun=<sidik>` untuk identitas yang diminta; aplikasi yang membangun peluncurnya sendiri memakai rumus yang sama. Tautan "SQ Hub" dan "Lihat semua aplikasi" ikut membawanya.

### D4 Pintu masuk di aplikasi tujuan

Setiap aplikasi menerima `akun` di dua tempat:

1. **Halaman aplikasi** (`canonicalUrl?akun=…`): kode peramban di awal memuat aplikasi menghapus parameter itu dari bilah alamat lalu berpindah ke rute masuk servernya sendiri dengan `akun` dan halaman tujuan.
2. **Rute mulai masuk** aplikasi (yang sudah ada, misalnya `/auth/oidc/start`): menerima `akun`, lalu memutuskan menurut tabel ini.

| Sesi aplikasi di peramban ini | Yang dilakukan rute mulai |
| --- | --- |
| Ada, sidiknya **sama** dengan `akun` | Langsung masuk. Tidak ada OIDC. |
| Ada, sidiknya **berbeda** | **Tidak dipakai diam-diam, dan tidak diakhiri oleh tautan.** Tampilkan layar "Akun berbeda" (D6), pilihan: lanjut dengan akun yang sudah masuk di aplikasi ini, atau pakai akun dari aplikasi sebelumnya. |
| Tidak ada | Mulai OIDC biasa (tanpa `prompt`), dan simpan `akun` di transaksi OIDC sebagai **sidik yang diharapkan**. |

Di callback, bila transaksinya membawa sidik yang diharapkan:

| Akun yang kembali dari Keycloak | Yang dilakukan callback |
| --- | --- |
| Sidiknya **sama** | Buat sesi seperti biasa. |
| Sidiknya **berbeda** | **Jangan buat sesi.** Simpan catatan singkat (paling lama 10 menit, terikat cookie `__Host-`) berisi nama tampilan dan sidik akun yang kembali serta sidik yang diminta, lalu tampilkan layar "Akun berbeda". |

Tanpa parameter `akun` perilaku tetap seperti sekarang: orang yang membuka aplikasi langsung dari bookmark masuk dengan akun SSO yang ada. Itu bukan pergantian diam-diam, karena tidak ada akun lain yang dimaksud.

Tidak ada parameter tautan yang mengakhiri sesi. Draf pertama ADR ini memuat `ganti=1` untuk itu; review keamanan menunjukkan bahwa rute `GET` yang mengakhiri sesi adalah logout paksa lewat tautan, jadi parameter itu dihapus. Sesi hanya diakhiri oleh tindakan `POST` di layar aplikasi itu sendiri (D6), atau, di lapis 2, diganti secara atomik di callback setelah akun yang kembali terbukti sama dengan yang dipilih.

### D5 Mengubah aturan §8 kebijakan autentikasi

§8 saat ini meminta: *"bila identitas yang terbukti berbeda dengan sesi aplikasi yang sedang dipegang browser, sesi lama diakhiri sebelum yang baru dibuat."* Aturan itu menutup celah logout yang tidak sampai, tetapi juga yang membuat pergantian akun terjadi tanpa suara. Bunyinya diubah menjadi:

> Bila identitas yang terbukti berbeda dengan sesi aplikasi yang dipegang peramban, sesi lama **tidak pernah** dipakai untuk identitas baru, dan identitas baru **tidak pernah** dipakai tanpa diketahui pengguna bila ia datang membawa petunjuk akun lain (ADR-0019 D4). Tanpa petunjuk, sesi lama diakhiri sebelum yang baru dibuat, seperti sebelumnya.

### D6 Layar "Akun berbeda"

Satu layar, isinya sama di semua aplikasi (teks persisnya di HUB-IMPL-025):

- Judul: **"Akun berbeda"**.
- Kalimat: *"Anda membuka {Aplikasi} dari aplikasi lain dengan akun yang berbeda. Akun SQ di peramban ini sedang masuk sebagai {Nama akun yang tersedia} ({nama pengguna disamarkan})."* Nama pengguna yang disamarkan ikut ditampilkan karena akun pribadi dan akun admin orang yang sama sering bernama tampilan sama.
- Akun yang diminta disebut "akun yang Anda pakai di aplikasi sebelumnya", tanpa nama. Menampilkan namanya berarti setiap orang yang memegang sidik bisa memakai layar ini untuk mencari nama pemiliknya. Di lapis 2 namanya datang dari daftar akun peramban itu sendiri.
- Tiga tindakan:
  1. **"Masuk dengan akun yang tadi"** (utama). Mengakhiri sesi SSO yang sedang aktif di Akun SQ lewat logout OIDC, lalu kembali ke rute mulai dengan `akun` yang sama. Layar menyebutkan akibatnya: *"{Nama akun yang tersedia} akan dikeluarkan dari Akun SQ dan dari aplikasi lain yang memakai akun itu di peramban ini."* (back-channel logout mengakhiri sesi akun itu di aplikasi lain). Di lapis 2, bila akun yang tadi ada di daftar akun peramban ini, tindakan ini menjadi pindah akun tanpa kata sandi (D8).
  2. **"Lanjut sebagai {Nama akun yang tersedia}"**. Pilihan sadar. Rute mulai dijalankan ulang dengan `akun` = sidik akun yang **ditampilkan**, sehingga bila sesi SSO berganti di antara menampilkan dan mengetuk, aplikasi berhenti lagi alih-alih menjadi akun ketiga.
  3. **"Batal"** — kembali ke SQ Hub dengan `akun` = sidik yang diminta, supaya SQ Hub pun tidak menjadi akun lain.
- Tindakan 1 dan 2 dikirim dengan `POST` dan diperiksa asal permintaannya (`Origin` sama dengan aplikasi itu), seperti rute Akun SQ yang mengubah keadaan.

### D7 Naik verifikasi (step-up) terikat akun yang sedang dipakai

Permintaan naik verifikasi (Portal Organ, ADR-0012 D4, dan aplikasi lain yang kelak memakainya) hanya bisa dimulai dari sesi yang sah, mengabaikan `akun`, dan mengikat `issuer` + `sub` sesi itu di server. Bila berhasil, sesi lama diganti secara atomik. Bila Keycloak menjawab dengan akun lain, callback **menolak** (tanpa layar pilihan): keputusan tidak boleh diambil oleh akun yang berbeda dari akun yang memulainya. Hari ini Portal Organ memulai step-up tanpa sidik apa pun, sehingga akun lain yang sedang memegang SSO bisa menyelesaikan step-up dan menjadi sesi Portal Organ; celah itu ditutup oleh lapis 1.

### D8 Lapis 2: SQ Hub sebagai pialang akun

**Daftar akun di peramban ini.** SQ Hub menyimpan daftar akun yang pernah berhasil masuk di peramban tertentu:

- cookie host-only `__Host-sq_hub_akun` di `hub.sabilulquran.or.id`, isinya token acak; tabel `hub_browser_accounts` menyimpan hash token, `issuer`, `sub`, nama tampilan, nama pengguna yang disamarkan, waktu ditambahkan dan terakhir dipakai, dan status (masuk / sudah keluar);
- daftar hanya bertambah lewat **login yang berhasil** di peramban itu, tidak pernah dari tautan atau parameter.

**Provider Keycloak `sq-account-switch`.** Satu autentikator baru di browser flow, sebelum autentikator cookie, aktif hanya bila permintaan otorisasi membawa parameter `sq_akun_tiket`:

- **Kunci lanjut per akun.** Setiap login penuh yang berhasil menulis satu cookie `SQ_AKUN_<8 hex hash user>` di host Akun SQ (HttpOnly, Secure, path realm, umur = umur sesi SSO), berisi nilai acak yang hash-nya dicatat di user session. Inilah yang membuat satu peramban bisa "memegang" beberapa sesi: sesi Keycloak masing-masing akun tetap hidup di server, dan peramban menyimpan kunci untuk melanjutkannya.
- **Tiket pindah** dibuat SQ Hub saat pengguna memilih akun: JWS bertanda tangan kunci SQ Hub (Keycloak memegang kunci publiknya), umur 60 detik, sekali pakai (`jti` dicatat di penyimpanan sekali-pakai Keycloak), berisi `sub` dan `sid` sesi Keycloak akun tujuan, klien yang meminta, dan hash `state` permintaan otorisasi ini.
- Autentikator menerima tiket hanya bila: tanda tangan dan umur sah, `jti` belum pernah dipakai, klien dan `state` cocok, user session `sid` masih hidup dan milik `sub`, dan **peramban ini membawa kunci lanjut yang cocok untuk sesi itu**. Syarat tambahan: penggunanya aktif, sesi itu lolos `AuthenticationManager.isSessionValid`, `notBefore` pengguna dan realm dihormati, tidak ada required action yang tertunda, dan permintaan **tidak** membawa `prompt=login`, `max_age`, atau `acr_values` — permintaan seperti itu (naik verifikasi) tidak pernah dijawab dengan sesi lama. Bila semuanya cocok, ia melekatkan sesi akun tujuan dan Keycloak menulis ulang `KEYCLOAK_IDENTITY` ke sesi itu. Sesi akun yang lama tidak diakhiri.
- **Bila satu syarat gagal, ia tidak boleh sekadar mundur.** Mundur ("attempted") akan membuat autentikator cookie berikutnya memasukkan peramban sebagai pemegang SSO sekarang — justru pergantian diam-diam yang ingin dicegah. Jadi kegagalan menjalankan reset yang sama dengan mode tambah (sesi otentikasi baru, cookie identitas dikosongkan, user session lama tetap hidup), lalu menampilkan formulir masuk dengan `login_hint` akun tujuan. Callback SQ Hub tetap memeriksa `sub` yang kembali terhadap `sub` tiket (`expectedIssuer`/`expectedSubject` yang sudah ada); tidak sama → ditolak, tidak ada pergantian.
- Tiket yang dicuri tidak berguna tanpa kunci lanjut di peramban yang sama, dan kunci lanjut tidak berguna tanpa tiket yang ditandatangani SQ Hub untuk `state` transaksi yang sedang berjalan.
- Tiket hanya untuk klien SQ Hub (hanya SQ Hub yang tahu `state`-nya), membawa `iss` SQ Hub, `aud` issuer realm, `typ` sendiri, dan `kid` untuk rotasi kunci. `sid` tiap akun disimpan di `hub_browser_accounts` dari klaim `sid` ID token.
- Nama cookie kunci lanjut bukan hash tetap per pengguna (itu label yang bisa dilacak) melainkan HMAC dengan rahasia realm atas pengguna dan peramban. Untuk akun yang wajib MFA (kebijakan §4), kunci lanjut berumur sesi peramban saja dan pindah ke akun itu setelah 4 jam tidak dipakai meminta kata sandi lagi (`DRAFT`).
- **Mode tambah.** Tiket berjenis `tambah` membuat autentikator mengakhiri cookie identitas dan sesi otentikasi peramban ini **tanpa** mengakhiri user session yang lama, lalu memulai ulang alur sehingga formulir masuk kosong muncul. Ini menghindari penolakan "*already authenticated as different user*".
- Perangkat tepercaya (HUB-IMPL-012) diubah agar mengingat lebih dari satu akun per peramban; sekarang satu cookie `SQ_TRUSTED_DEVICE` hanya untuk satu pengguna, sehingga masuk sebagai akun kedua menghapus kepercayaan akun pertama.

**Pemilih akun di SQ Hub** (`/akun/pilih?untuk=<aplikasi>&kembali=<url>`): daftar akun di peramban ini (nama, nama pengguna yang disamarkan, tanda "Sedang dipakai" atau "Sudah keluar"), tombol "Tambah akun", dan "Kelola akun di perangkat ini". Memilih akun (`POST` dengan pemeriksaan `Origin`) → SQ Hub membuat tiket → Keycloak melekatkan sesi akun itu → SQ Hub memastikan `sub` yang kembali sama → SQ Hub mengarahkan kembali ke aplikasi asal dengan `akun=<sidik>`. `kembali` harus beralamat `https` dengan origin yang persis sama dengan `canonicalUrl` sebuah aplikasi di Registry. Aplikasi asal yang masih memegang sesi akun lama menampilkan layar "Akun berbeda" jenis `sesi-lokal`; spesifikasi lapis 2 boleh menggantinya dengan penggantian atomik di callback setelah sidik terbukti sama, tetapi tidak lewat parameter tautan.

**Menu akun di semua aplikasi** mendapat "Pindah akun" (membuka pemilih akun SQ Hub untuk aplikasi ini) dan "Tambah akun". Pindah akun mengganti sesi aplikasi **itu saja**; aplikasi lain tetap memakai akun yang sedang dipakainya, karena sesi tiap aplikasi berdiri sendiri. Itulah yang membuat "dua sesi" owner bisa berdampingan: HCIS sebagai A dan Kesiswaan sebagai B. Lapis 1 menjaga perpindahan di antara keduanya.

### D9 Keluar, back-channel logout, dan perangkat bersama

**Keluar.**

| Tindakan | Akibat |
| --- | --- |
| "Keluar" di menu akun aplikasi (lapis 1 dan 2) | Seperti sekarang (§8): sesi aplikasi dan sesi SSO akun itu berakhir; aplikasi lain yang lahir dari sesi SSO yang sama diakhiri lewat back-channel logout. Di lapis 2 akun itu ditandai "Sudah keluar" di daftar dan kunci lanjutnya dihapus. Akun lain di daftar tidak tersentuh. |
| "Keluar dari semua akun" (lapis 2, pemilih akun) | SQ Hub mengakhiri setiap sesi Keycloak di daftar menurut `sid`-nya lewat klien admin yang sudah ada (sehingga back-channel logout berjalan untuk tiap akun), menghapus semua kunci lanjut, dan mengosongkan daftar. |
| "Hapus dari perangkat ini" | Seperti keluar, lalu barisnya dihapus dari daftar. |

**Back-channel logout** tidak berubah bentuknya: logout token membawa `sid`, dan aplikasi mengakhiri sesi milik `sid` itu saja. Pindah akun **tidak** mengirim logout untuk akun yang ditinggalkan, karena sesinya memang tidak berakhir.

**Perangkat bersama** (komputer kantor yang dipakai bergantian) — asumsi **`DRAFT`**, diambil tanpa aturan tertulis, dilaporkan ke owner:

- paling banyak **5 akun** per peramban; akun keenam menggeser akun yang paling lama tidak dipakai (dan keluar darinya);
- baris daftar yang **30 hari** tidak dipakai dihapus; baris "Sudah keluar" dihapus setelah **7 hari**;
- daftar hanya menampilkan **nama tampilan dan nama pengguna yang disamarkan** (misalnya `1987••••12`), tanpa foto, unit, atau email;
- pindah ke akun yang tidak membawa kunci lanjut di peramban ini, atau yang sesi SSO-nya sudah habis, selalu meminta kata sandi (dan kode bila perangkat belum dipercaya untuk akun itu);
- "Ingat saya" tetap pilihan per login; akun yang masuk tanpa "Ingat saya" kehilangan kunci lanjutnya ketika peramban ditutup, sama seperti `KEYCLOAK_IDENTITY`.

### D10 Risiko keamanan dan penangkalnya

| Risiko | Penangkal |
| --- | --- |
| **Pengalihan identitas lewat tautan buatan orang lain** (tautan berisi `akun` milik orang lain) | D2: petunjuk hanya mempersempit. Sidik orang lain membuat korban melihat layar "Akun berbeda", bukan masuk sebagai orang lain. Nama akun yang diminta tidak ditampilkan. Tidak ada parameter tautan yang mengakhiri sesi. |
| **Cookie catatan ditanam dari subdomain saudara** | Semua cookie baru memakai awalan `__Host-` (tanpa `Domain`, `Path=/`, `Secure`), sehingga tidak bisa ditanam dari `*.sabilulquran.or.id` lain. |
| **Pengalihan terbuka lewat alamat kembali** | Satu aturan validasi dengan vektor uji untuk semua repo (HUB-IMPL-025 §6), dijalankan sebelum disimpan dan sebelum dipakai. |
| **Logout paksa lewat tautan** | Tindakan yang mengakhiri sesi SSO hanya lewat `POST` dengan `Origin` sendiri dari layar aplikasi, bukan dari parameter tautan. |
| **Kebocoran nama akun lain di perangkat bersama** | D9: batas 5 akun, kedaluwarsa 30/7 hari, nama pengguna disamarkan, "Hapus dari perangkat ini", "Keluar dari semua akun". Daftar terikat cookie host-only di `hub.` dan tidak bisa dibaca aplikasi lain. |
| **CSRF pada pindah akun** | Pemilih akun memakai `POST` dengan pemeriksaan `Origin` dan token formulir; tiket pindah terikat `state` transaksi OIDC milik peramban itu, dan callback SQ Hub menolak tanpa cookie transaksinya. Sasaran pindah selalu akun yang sudah ada di daftar peramban itu sendiri. |
| **Tiket pindah dicuri dari log atau riwayat** | Umur 60 detik, sekali pakai, terikat `state`, dan tidak berguna tanpa kunci lanjut HttpOnly di host Akun SQ peramban yang sama. |
| **Provider Keycloak buatan sendiri salah** | Provider kecil dengan satu tugas; uji unit untuk setiap syarat penolakan; uji integrasi di fixture Keycloak CI; review keamanan independen sebelum merge; dipasang lewat skrip yang mencadangkan flow lama dan bisa memulihkannya. Bila provider gagal atau dicabut, alur mundur ke formulir masuk biasa: lebih lambat, tidak pernah lebih longgar. |
| **Sidik di log** | Sidik bukan `sub` dan bukan NIP; tidak membuka identitas tanpa daftar `sub`. Log aplikasi tidak mencatat nilainya. |

### D10a Yang tidak diputuskan di sini

- Bentuk visual layar pemilih akun dan "Akun berbeda" mengikuti Desain C dan ditetapkan di spesifikasinya.
- Klien seluler (MOBILE-001 HCIS) tidak memakai peluncur peramban; tidak berubah.
- Realm eksternal (Karir untuk pelamar, Keluarga untuk wali) tidak ikut: penggunanya bukan staf dan tidak berpindah antar-aplikasi staf.

## Consequences

- Kasus owner tertutup oleh lapis 1 saja: dari HCIS sebagai A ke Kerja SQ tidak pernah berakhir sebagai B tanpa B dipilih.
- Setiap aplikasi menambah satu parameter di rute mulai, satu pemeriksaan di callback, dan satu layar. Aplikasi di dalam proses SQ Hub mendapatkannya sekaligus lewat `HubAuthService`.
- Lapis 2 menambah satu provider Keycloak buatan sendiri di samping `sq-trusted-device`. Itu biaya pemeliharaan nyata setiap kali Keycloak dinaikkan versinya; provider ini bersandar pada `AuthenticationFlowContext.attachUserSession` dan penyimpanan sekali-pakai, keduanya API SPI publik.
- Pengguna yang membuka aplikasi lewat bookmark tetap masuk dengan akun SSO yang ada. Itu disengaja (D4).

## Alternatives considered

- **`login_hint` saja.** Diabaikan Keycloak saat sesi SSO ada (Context). Tetap dikirim di lapis 2 saat formulir masuk memang muncul, sebagai kemudahan, bukan sebagai pengaman.
- **`prompt=login` setiap pindah aplikasi.** Meminta kata sandi akun SSO yang sedang aktif, bukan akun yang dimaksud, dan merusak SSO untuk semua orang.
- **Selalu menolak bila berbeda, tanpa layar pilihan.** Aman, tetapi orang yang memang ingin berganti tidak punya jalan selain keluar dari Akun SQ sendiri.
- **Token exchange (RFC 8693) dari SQ Hub ke aplikasi tujuan.** Menuntut setiap aplikasi menerima token dari jalur baru di luar alur kode otorisasi; itu protokol buatan sendiri di tujuh repo, bukan satu provider di satu tempat.
- **Host Keycloak kedua untuk realm yang sama.** Mengubah `iss`, sedangkan identitas teknis SQ Suite adalah `issuer + sub`.
