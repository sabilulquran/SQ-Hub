# HUB-IMPL-025 — Satu peramban, satu akun (SQ-GATE)

**Status:** ACCEPTED — revisi 2, 2026-12-18. Revisi 1 ("identitas tetap saat pindah aplikasi",
sidik akun di tautan peluncur + layar "Akun berbeda") **dicabut seluruhnya** dan tidak pernah
sampai ke production.
**ADR:** ADR-0019 revisi 3.
**Berlaku untuk:** semua aplikasi SQ Suite yang masuk lewat realm `sq-staff` — modul SQ Hub
(SQ Hub, Kerja SQ, Kirim SQ, Sekretariat SQ, Al-Qur'an, Portal Organ) dan aplikasi di repo
terpisah (HCIS, Kesiswaan SQ, Aset SQ, sisi staf Karir SQ, sisi staf Keluarga SQ, sisi staf
SPMB SQ). **Tidak berlaku** untuk sisi keluarga/pelamar (realm `sq-keluarga`, `sq-karir`) dan
untuk sesi perangkat Android SPMB (token pembawa, bukan peramban).

## 1. Aturan

Akun yang dipegang Akun SQ (sesi SSO Keycloak) adalah **satu-satunya kebenaran**. Satu peramban
memegang satu akun. Yang harus dialami pengguna:

| | Yang harus terjadi |
| --- | --- |
| a | Membuka aplikasi mana pun tanpa sesi → **langsung** ke halaman login Akun SQ, tanpa layar perantara bertombol, lalu kembali ke halaman yang dituju. |
| b | Sesudah masuk di satu aplikasi, membuka aplikasi lain (peluncur atau alamat langsung) langsung masuk sebagai akun yang sama, tanpa mengetik dan tanpa klik tambahan. Layar hanya boleh muncul bila percobaan masuk gagal. |
| c | Begitu akun di gerbang berganti atau berakhir, sesi aplikasi milik akun lama di peramban itu tidak bisa dipakai lagi di aplikasi mana pun. Aplikasi yang sesinya gugur mengikuti akun gerbang secara senyap, dengan pemberitahuan sekali tampil. Tidak ada layar memilih akun. |
| d | Keluar dari satu aplikasi berarti keluar dari semua. |

## 2. Yang sudah diukur pada Keycloak 26.7.2

Diukur pada Keycloak 26.7.2 asli yang dijalankan lokal (bukan production), realm uji, empat klien.

1. Satu peramban hanya bisa memegang satu sesi SSO. Dengan cookie Keycloak utuh, masuk sebagai
   orang lain ditolak Keycloak sendiri (`different_user_authenticated`), dan `prompt=login`
   meminta kata sandi akun yang sedang dipegang, bukan akun yang diketik.
2. Token back-channel logout hanya dikirim ke klien yang punya `backchannel.logout.url`,
   `backchannel.logout.session.required=true` **dan** `frontchannelLogout=false`.
3. Keycloak **tidak** mengirim apa pun saat sesi SSO kedaluwarsa sendiri.
4. Bila cookie Keycloak hilang (peramban ditutup) sementara cookie aplikasi masih hidup, masuk
   sebagai akun lain membuat sesi SSO baru sedangkan sesi lama tetap hidup di server tanpa
   pemberitahuan apa pun. Inilah kejadian 18 Desember 2026.
5. Keluar tanpa `id_token_hint` hanya menampilkan halaman konfirmasi Keycloak dan tidak
   mengakhiri sesi apa pun.
6. `prompt=none` menjawab kode bila sesi SSO hidup, dan `error=login_required` bila tidak.

## 3. Penanda gerbang

```text
penanda = base64url( SHA-256( "sq-gerbang/v1\n" + sid ) ) dipotong 16 karakter
```

`sid` adalah klaim `sid` ID token: pengenal sesi SSO, acak dan berganti setiap sesi SSO baru.

Vektor uji (wajib direproduksi persis oleh tiap aplikasi):

| `sid` | penanda |
| --- | --- |
| `f1a2b3c4-0000-4000-8000-000000000001` | `mr-3rnlOjc8n0zXH` |
| `3c4d5e6f-0000-4000-8000-000000000002` | `p09GRkqM46mGl0nY` |

Penanda **bukan identitas**: ia tidak menyebut siapa pun dan berganti juga ketika orang yang sama
masuk lagi. Ia hanya menjawab satu pertanyaan: "apakah sesi SSO yang melahirkan sesi aplikasi ini
masih sesi SSO yang sama dengan yang dipegang peramban sekarang?"

Cookie:

| cookie | tempat | sifat |
| --- | --- | --- |
| `sq_gerbang` | `Domain=sabilulquran.or.id; Path=/; Secure; HttpOnly; SameSite=Lax`, **tanpa Max-Age** | ditulis tiap aplikasi sesudah callback OIDC berhasil; dihapus saat keluar |
| `<prefix>_idt` | host aplikasi, `Path=/; Secure; HttpOnly; SameSite=Lax`, tanpa Max-Age | ID token terakhir, hanya untuk `id_token_hint` saat keluar |
| `__Host-<prefix>_gerbang_cek` | host aplikasi, `Path=/; Secure; HttpOnly; SameSite=Lax`, **tanpa `Domain`**, `Max-Age=120` | pengaman putaran. **Isinya bukan `1`**, melainkan *saksi*: ringkasan gerbang persis seperti yang dilihat perjalanan OIDC itu (lihat §4.3). Awalan `__Host-` wajib, lihat di bawah |
| `<prefix>_kabar_akun` | host aplikasi, `Path=/; Secure; SameSite=Lax`, **bukan** HttpOnly, `Max-Age=60` | memberi tahu peramban bahwa akunnya baru berganti; isinya hanya `1` |

Di lingkungan pengembangan (`COOKIE_SECURE=false` / host bukan `*.sabilulquran.or.id`) `Domain`
dan `Secure` tidak dipasang; `sq_gerbang` menjadi cookie host biasa.

`sq_gerbang` **tidak boleh** memakai awalan `__Host-`: awalan itu melarang atribut `Domain`,
padahal penanda memang sengaja dipasang di domain induk — cookie yang terikat satu host tidak
memberi tahu `kerja.` apa pun tentang gerbang yang baru saja dilewati `hub.`.

**Nama cookie penanda harus bisa diatur, satu nama per lingkungan.** Penanda dibagi menurut
*domain*, bukan menurut penyebaran: staging ada di `hub-staging.sabilulquran.or.id` dengan realm
`sq-staff-staging`, jadi peramban yang membuka staging dan production sekaligus akan melihat dua
sesi SSO yang tidak berhubungan menulis cookie yang sama, dan keduanya akan saling mencabut sesi
tanpa henti. Aturannya:

- semua aplikasi dalam **satu** lingkungan wajib memakai nama yang sama;
- dua lingkungan yang berbagi domain induk wajib memakai nama yang **berbeda**.

Di SQ Hub namanya diatur lewat `HUB_GATE_COOKIE_NAME`, default `sq_gerbang`; staging memakai
`sq_gerbang_staging`.

**Cookie jeda wajib memakai awalan `__Host-`.** Kebalikan dari penanda, dan alasannya justru
karena penanda dipasang di domain induk: `sq_gerbang` terkirim ke **server** setiap subdomain
`*.sabilulquran.or.id`, jadi subdomain mana pun yang dikuasai penyerang — atau satu XSS di salah
satu aplikasi SQ — bisa membaca penanda yang sedang berlaku, menghitung saksinya sendiri dengan
rumus di bawah, lalu memasang cookie jeda bernama sama dengan `Domain=sabilulquran.or.id;
Path=/api`. Cookie ber-path lebih spesifik dikirim lebih dulu, dan aplikasi tidak pernah bisa
menimpanya karena ia menulis `Path=/`. Hasilnya baris 3 pada tabel §4.3 meloloskan sesi akun lama
**terus-menerus**: lubang 120 detik yang ditutup rilis ini, dipasang kembali secara permanen.

Awalan `__Host-` menutupnya karena peramban menolak cookie berawalan itu yang dipasang dengan
atribut `Domain`. Awalan itu mensyaratkan `Secure` dan `Path=/`, yang memang sudah dipakai.

Di lingkungan pengembangan tanpa HTTPS awalan itu tidak bisa dipakai, jadi ia dipasang bersyarat
mengikuti bendera `secure` yang sama dengan atribut cookie lain. Nama tanpa awalan hanya sah di
sana. Karena cookie ini berumur 120 detik dan tidak pernah dibaca aplikasi lain, pergantian
namanya tidak perlu masa peralihan.

**Cookie jeda hanya dipasang pada navigasi tingkat atas dari origin sendiri.** Awalan `__Host-`
menutup satu jalan saja — tetangga tidak bisa *menulis* cookie itu. Tetangga tidak perlu
menulisnya: ia bisa menyuruh aplikasinya sendiri yang menulis. Rute mulai senyap adalah `GET`,
tidak menuntut cookie sesi, tidak menuntut bukti bahwa ada 401 yang mendahuluinya, dan sebagai
metode aman ia dilewati penjaga CSRF. Karena `evil.sabilulquran.or.id` dan `karir.sabilulquran
.or.id` **same-site**, `SameSite=Lax` tidak menghalangi apa pun: satu
`fetch(url, {credentials: "include", redirect: "manual"})` dari halaman tetangga memasang saksi
atas gerbang yang sedang berlaku, tanpa navigasi, tanpa menyelesaikan perjalanan OIDC, dan tanpa
terlihat. Dipanggil tiap 60 detik, ia menahan baris 3 tetap cocok selamanya — sekali lagi lubang
120 detik, permanen, lewat pintu yang berbeda.

Karena itu saksi hanya ditulis **di rute mulai senyap** bila permintaannya
`Sec-Fetch-Site: same-origin` **dan** `Sec-Fetch-Mode: navigate`. Alur yang sebenarnya memang
begitu: penanganan 401 memakai `location.replace`, yaitu navigasi tingkat atas dari halaman
aplikasi itu sendiri. Peramban yang tidak mengirim header itu tidak mendapat jedanya; akibat
terburuknya satu perjalanan OIDC tambahan, bukan kehilangan keamanan.

**Callback dikecualikan, dan harus dikecualikan.** Callback datang dari
`login.sabilulquran.or.id`, jadi `Sec-Fetch-Site`-nya tidak akan pernah `same-origin`. Nilainya
`same-site`, bukan `cross-site`: Akun SQ berbagi satu *registrable domain* dengan aplikasinya
(`or.id` ada di Public Suffix List, jadi `sabilulquran.or.id` yang menentukan). Uji yang meniru
kiriman Keycloak harus memakai `same-site`; fixture ber-`cross-site` menguji keadaan yang tidak
pernah terjadi. Menuntut syarat itu di sana akan mematikan saksi pada **setiap** callback yang
berhasil, padahal §4.2 langkah 5 justru mewajibkannya — dan akibatnya pengaman putaran hilang
sama sekali. Callback tidak perlu syarat ini karena ia sudah punya pengamannya sendiri: ia
menghabiskan cookie transaksi sekali pakai beserta `state`-nya, jadi tetangga tidak bisa
mengemudikannya. Syarat `Sec-Fetch-*` dipasang persis di satu tempat yang bisa disalahgunakan,
yaitu rute mulai senyap.

Dua aturan ini bersama-sama menjawab pertanyaan yang berbeda: `__Host-` menjawab *siapa yang boleh
menulis cookie itu*, `Sec-Fetch-*` menjawab *siapa yang boleh meminta aplikasi menulisnya*.

**Saksi** (isi `<prefix>_gerbang_cek`):

```text
saksi = base64url( SHA-256( "sq-gerbang-cek/v1\n" + nilai-penanda-urut-unik-dipisah-"\n" ) ) dipotong 16 karakter
```

Ringkasan, bukan nilainya sendiri, karena peramban bisa mengirim cookie bernama sama lebih dari
sekali (lihat §4.3), jadi yang harus dibandingkan adalah seluruh himpunannya. Urutan kirim tidak
diperhitungkan.

**Cookie sesi aplikasi berubah menjadi cookie sesi peramban** (tanpa `Max-Age`), sama seperti
cookie identitas Keycloak. Batas idle dan batas maksimum di server tidak berubah.

## 4. Alur

### 4.1 Rute mulai masuk

Rute mulai yang sudah ada di tiap aplikasi (tabel §7) menerima dua parameter:

- `returnTo` / `return` — seperti sekarang, dengan pemeriksaan yang sudah ada;
- `periksa=1` — jalankan sebagai **pemeriksaan senyap**: permintaan otorisasi memakai
  `prompt=none`, dan transaksinya ditandai `silent`.

Tidak ada parameter lain. Tidak ada parameter yang mengakhiri sesi.

### 4.2 Callback

1. Selesaikan OIDC seperti sekarang (state, nonce, PKCE, `iss`, `sub`, `nonce`).
2. Baca klaim `sid`. **Bila `sid` tidak ada, tolak** (`OIDC_SID_MISSING`): tanpa `sid` aturan ini
   tidak bisa ditegakkan sama sekali — tidak ada yang bisa dicocokkan, baik oleh pemeriksaan
   gerbang maupun oleh back-channel logout.

   Tidak perlu jalur mundur dan tidak perlu rilis peralihan. Diperiksa langsung pada sumber
   Keycloak 26.7.2 (18 Des 2026): `TokenManager` memanggil `token.setSessionId(userSession.getId())`
   tanpa syarat, dan `idToken.setSessionId(accessToken.getSessionId())` juga tanpa syarat. `sid`
   selalu ada pada ID token, **tidak** bergantung pada `backchannel.logout.session.required`.
   Pengukuran di realm uji lokal cocok dengan pembacaan sumber itu.
3. Bila transaksinya `silent` dan Keycloak menjawab galat `login_required` /
   `interaction_required`: cabut sesi lokal peramban ini, hapus `sq_gerbang`, lalu arahkan ke rute
   mulai biasa (tanpa `periksa`) dengan tujuan yang sama. Jangan tampilkan layar.
4. Cabut sesi lokal lama peramban ini bila ada (apa pun akunnya), lalu buat sesi baru dengan
   `oidc_sid` terisi.
5. Pasang: cookie sesi (tanpa Max-Age), `sq_gerbang`, `<prefix>_idt`, `<prefix>_gerbang_cek`
   berisi saksi gerbang **sebelum** callback ini (§4.3), dan — hanya bila akun yang kembali
   **berbeda** dengan akun sesi lama yang baru dicabut — `<prefix>_kabar_akun=1`.

   Identitas sesi lama dibaca sebelum dicabut dan tanpa saringan "masih hidup": pemeriksaan
   gerbang mungkin sudah mengakhiri barisnya sesaat sebelumnya, dan §5 tetap harus tahu akun siapa
   itu. Yang dibaca hanya issuer dan subject — bukan nama, surel, atau token.
6. Arahkan ke tujuan.

### 4.3 Pemeriksaan tiap permintaan

Setiap tempat yang menyelesaikan sesi staf dari cookie wajib memakai satu fungsi bersama yang,
sesudah baris sesi ditemukan dan masih hidup, memeriksa:

Urutan pemeriksaannya mengikat, dari atas ke bawah:

| urut | keadaan | hasil |
| --- | --- | --- |
| 1 | **salah satu** nilai `sq_gerbang` sama dengan penanda `oidc_sid` sesi | sesi dipakai seperti biasa |
| 2 | `oidc_sid` sesi kosong (sesi lama sebelum rilis ini) | sesi **tidak dipakai**, jawab 401 `GERBANG_PERLU_DIPERIKSA`; sesi tidak dicabut. Tidak ada tenggang: pengaman putaran pun tidak berlaku di sini |
| 3 | `<prefix>_gerbang_cek` ada **dan saksinya sama persis** dengan gerbang sekarang | sesi dipakai seperti biasa, dan kejadiannya dicatat di log (`gate.recheck_suppressed`) |
| 4 | `sq_gerbang` ada (dan tidak satu pun cocok) | sesi **dicabut**, jawab 401 `GERBANG_BERUBAH` |
| 5 | `sq_gerbang` tidak ada sama sekali | sesi **tidak dipakai**, jawab 401 `GERBANG_PERLU_DIPERIKSA`; sesi tidak dicabut |

**Baca semua nilai `sq_gerbang`, bukan yang pertama.** Aplikasi hanya pernah menulis penanda di
`Path=/`, tetapi subdomain tetangga di domain induk yang sama bisa menanam `sq_gerbang` di path
yang lebih dalam, dan RFC 6265 membuat peramban mengirim yang lebih dalam lebih dulu. Membaca
nilai pertama saja berarti memberi tetangga mana pun penolakan layanan permanen: nilai yang tidak
bisa dicocokkan dan tidak bisa ditimpa, yang mengakhiri setiap sesi staf setiap kali pengaman
habis, selamanya.

**Pengaman putaran (baris 3) menyimpan saksi, bukan tanda `1`.** Tanpa itu ada lubang 120 detik:
pegawai A masuk pukul 10:00:00 (pengaman hidup sampai 10:02:00); 10:00:40 B keluar-masuk di SQ Hub
sehingga `sq_gerbang` berganti; 10:00:45 tab yang masih terbuka meminta sesuatu — dan aplikasi
menjawab **200 sebagai A** sampai 10:02:00, lengkap dengan izin tulisnya. Itu persis yang dilarang
§1c dan §6.3. Dengan saksi, pengaman hanya berlaku selama gerbangnya **tidak berubah sejak
perjalanan OIDC terakhir**: begitu `sq_gerbang` bergerak, baris 3 tidak berlaku lagi dan sesi
berakhir pada permintaan itu juga.

Yang tetap dijaga pengaman: `sq_gerbang` palsu yang **tetap sama** (subdomain tetangga menimpa
cookie kita dengan nama, domain, dan path yang sama), dan peramban yang memang tidak menyimpan
cookie domain induk. Pada keduanya satu perjalanan OIDC menenangkan keadaan selama 120 detik, dan
tidak ada putaran.

Saksinya dicatat dua kali, dengan isi yang sama: saat pemeriksaan senyap berangkat (`periksa=1`),
supaya pemeriksaan yang tidak pernah kembali tidak langsung memicu pemeriksaan kedua; dan saat
setiap callback berhasil, karena 401 `GERBANG_BERUBAH` menurut §4.4 memakai rute mulai biasa —
bukan `periksa=1` — sehingga tanpa ini jalur itu tidak pernah memasang pengamannya.

Pencabutan di baris 4 ditulis ke audit dengan alamat IP dan user agent permintaannya, sama seperti
keluar biasa.

**Batas yang diketahui: penanda hanya berubah ketika sebuah aplikasi menyelesaikan callback.**
Tidak ada yang menulis `sq_gerbang` selain langkah 5 di §4.2. Jadi akun yang diganti langsung di
`login.sabilulquran.or.id`, tanpa kembali lewat aplikasi mana pun, tidak terlihat oleh pemeriksaan
ini: gerbang masih memegang penanda sesi SSO yang lama. Yang menangkap keadaan itu adalah
back-channel logout (§4.6) — Keycloak mengakhiri sesi SSO lama dan mengumumkannya, dan pengumuman
itu mengakhiri setiap baris sesi dengan `sid` tersebut. Keduanya saling melengkapi dan keduanya
wajib: pemeriksaan gerbang menangkap pergantian yang lewat aplikasi, back-channel logout
menangkap yang tidak.

### 4.4 Yang dilakukan peramban

Saat memuat halaman, aplikasi memanggil rute sesinya seperti sekarang. Jawabannya:

| jawaban | tindakan di peramban |
| --- | --- |
| 200 | tampilkan aplikasi; bila cookie `<prefix>_kabar_akun` ada, tampilkan pemberitahuan sekali lalu hapus cookienya |
| 401 `GERBANG_PERLU_DIPERIKSA` | `location.replace(<rute mulai>?periksa=1&returnTo=<halaman sekarang>)` |
| 401 lainnya (`UNAUTHENTICATED`, `GERBANG_BERUBAH`) | `location.replace(<rute mulai>?returnTo=<halaman sekarang>)` |
| 401 sesudah kembali dengan tanda gagal (`?masuk=gagal`, `?authError=…`) | tampilkan layar gagal yang sudah ada, jangan mengarahkan lagi |

Tidak ada lagi layar bertombol "Masuk dengan Akun SQ" pada keadaan normal. Jeda pengaman yang
sudah ada (sessionStorage 60 detik) tetap dipakai untuk keadaan gagal.

### 4.5 Keluar

Cabut sesi lokal → hapus cookie sesi, `sq_gerbang` dan `<prefix>_idt` → arahkan peramban ke
`end_session` Keycloak dengan `id_token_hint` dari `<prefix>_idt` dan
`post_logout_redirect_uri` yang sudah terdaftar. Keycloak mengakhiri sesi SSO, dan back-channel
logout mengakhiri sesi aplikasi lain.

Bila `<prefix>_idt` tidak ada (sesi lama), kirim `client_id` saja; Keycloak akan menampilkan
halaman konfirmasinya sendiri. Itu keadaan peralihan, bukan rancangan.

### 4.6 Penerima back-channel logout

`POST <prefix aplikasi>/auth/oidc/backchannel-logout`, badan `application/x-www-form-urlencoded`
berisi satu `logout_token`. Verifikasi (salinan HCIS AUTH-016, `logout-token.ts`):

- tanda tangan asimetris saja (RS/PS/ES), kunci dari JWKS realm, cache 12 jam;
- `iss` = issuer realm, `aud` = client id aplikasi ini;
- `iat` wajib, umur maksimum 120 detik, toleransi jam 30 detik, `jti` wajib;
- `events` wajib memuat `http://schemas.openid.net/event/backchannel-logout`;
- ada klaim `nonce` → tolak (itu ID token, bukan token logout);
- `sid` wajib ada dan berupa teks; token yang hanya menyebut `sub` ditolak.

Lalu: akhiri **semua** sesi aplikasi ini yang `oidc_sid`-nya sama. Jawab 200 (juga bila tidak ada
yang cocok), 400 untuk token tidak sah, 503 bila JWKS tidak terjangkau. Tidak ada cookie yang
dibaca atau dipasang. Rute ini tidak boleh membuat rute lain menerima badan formulir.

## 5. Teks yang dilihat pengguna

Pemberitahuan sekali tampil, di atas isi halaman, bisa ditutup, hilang sendiri sesudah 8 detik:

> **Anda sekarang masuk sebagai {Nama}.** Akun SQ di peramban ini berganti, jadi {Aplikasi}
> mengikutinya.

Nama yang ditampilkan adalah nama tampilan sesi yang baru. **Tanpa** NIP, NIK, email, atau nama
pengguna.

Layar gagal (hanya saat percobaan masuk gagal) tetap seperti sekarang, dan — sesuai aturan rangka
aplikasi — menyebut akun yang sedang dipakai dengan nama tampilan dan nama pengguna, tanpa
NIP/NIK.

## 6. Yang wajib dibuktikan uji otomatis tiap repo

1. Vektor penanda §3 direproduksi persis.
2. Sesi dengan penanda yang cocok dipakai; penanda berbeda → 401 `GERBANG_BERUBAH` dan baris sesi
   benar-benar dicabut; penanda hilang → 401 `GERBANG_PERLU_DIPERIKSA` tanpa mencabut.
3. Kasus owner: sesi aplikasi milik akun A, gerbang sudah milik B → aplikasi tidak pernah
   menjawab 200 sebagai A, dan sesudah pemeriksaan senyap sesinya milik B dengan cookie kabar
   terpasang. Ujinya **wajib menjalankan skenario di dalam 120 detik sesudah masuk, dengan cookie
   `<prefix>_gerbang_cek` tetap terpasang**. Uji yang menghapus pengamannya lebih dulu tidak
   membuktikan apa-apa.
4. Callback tanpa klaim `sid` ditolak dan tidak membuat sesi.
5. Pemeriksaan senyap yang dijawab `login_required` mencabut sesi lokal dan tidak membuat sesi.
6. Token logout: `sid` cocok → sesi berakhir; `sid` lain → tidak ada yang berakhir; token dengan
   `nonce` (ID token) ditolak; tanpa `sid` ditolak; `aud` klien lain ditolak; umur lebih dari 120
   detik ditolak.
7. Cookie sesi aplikasi dan `sq_gerbang` tidak membawa `Max-Age`; `sq_gerbang` membawa
   `Domain=sabilulquran.or.id` di production dan tidak membawanya di pengembangan.
8. Cookie `sq_gerbang` palsu yang tetap sama tidak membuat putaran: sesudah satu perjalanan OIDC,
   permintaan berikutnya dilayani (cookie `_gerbang_cek`). Sebaliknya, gerbang yang **berubah**
   sesudah perjalanan itu tetap mencabut sesi pada permintaan itu juga.
9. Keluar memakai `id_token_hint` bila `<prefix>_idt` ada.
10. Penanda dicocokkan terhadap **semua** nilai `sq_gerbang` di header, bukan yang pertama: nilai
    asing yang ditanam di depan tidak membuat sesi yang sah ditolak.
11. Tiap aplikasi meneruskan kode `GERBANG_PERLU_DIPERIKSA` dan `GERBANG_BERUBAH` apa adanya ke
    peramban, dan rute mulainya benar-benar mengubah `periksa=1` menjadi permintaan senyap.
12. Nama cookie penanda yang diatur lewat konfigurasi dipakai di semua tempat, dan nama berawalan
    `__Host-`/`__Secure-` ditolak.

Uji regresi untuk butir 3 harus dibuktikan gagal bila pemeriksaan gerbang dimatikan.

## 7. Tabel per aplikasi

| Aplikasi | klien Keycloak | rute mulai | rute callback | penerima back-channel | prefix cookie |
| --- | --- | --- | --- | --- | --- |
| SQ Hub | `sq-hub` | `/auth/oidc/start` | `/auth/callback` | `/auth/oidc/backchannel-logout` | `sq_hub` |
| Kerja SQ | klien modul Kerja | `/auth/oidc/start` (host Kerja) | `/auth/callback` (host Kerja) | `/internal/backchannel-logout/kerja` | `sq_kerja` |
| Kirim SQ | klien admin Kirim | `/auth/oidc/start` (host Kirim) | `/auth/callback` (host Kirim) | `/internal/backchannel-logout/kirim` | `sq_kirim` |
| Sekretariat SQ | `sekretariat-sq` | `/auth/oidc/start` (host Sekretariat) | `/auth/callback` (host Sekretariat) | `/internal/backchannel-logout/sekretariat` | `sq_sekretariat` |
| Al-Qur'an | klien modul Qur'an | `/auth/oidc/start` (host Al-Qur'an) | `/auth/callback` (host Al-Qur'an) | `/internal/backchannel-logout/quran` | `sq_quran` |
| Portal Organ | klien Portal Organ | `/auth/oidc/start` (host Organ) | `/auth/callback` (host Organ) | `/internal/backchannel-logout/organ` | `sq_organ` |
| HCIS | `hcis` | `/api/auth/oidc/start` | `/api/auth/callback` | `/api/auth/oidc/backchannel-logout` (sudah ada) | `hcis` |
| Kesiswaan SQ | `kesiswaan-sq` | `/auth/login` | `/auth/callback` | `/auth/oidc/backchannel-logout` | `kesiswaan_staff` |
| Aset SQ | `aset-sq` | `/auth/login` | `/auth/callback` | `/auth/oidc/backchannel-logout` | `aset_sq` |
| Karir SQ (staf) | `karir-sq` | `/api/staf/auth/login` | `/api/staf/auth/callback` | `/api/staf/auth/oidc/backchannel-logout` | `karir_staff` |
| Keluarga SQ (staf) | `keluarga-staff` | `/api/staf/auth/login` | `/api/staf/auth/callback` | `/api/staf/auth/oidc/backchannel-logout` | `keluarga_staff` |
| SPMB SQ (staf) | `spmb-sq` | `/api/staf/auth/login` | `/api/staf/auth/callback` | `/api/staf/auth/oidc/backchannel-logout` | `spmb_staff` |

Nama rute mulai dan callback yang sudah ada di tiap repo menang bila berbeda dari tabel ini; PR
yang menemukan perbedaan menuliskannya.

**Revisi 3 (18 Des 2026), penerima back-channel lima modul SQ Hub.** Rancangan pertama memberi
tiap modul jalur di bawah awalan jalurnya sendiri (`/api/kerja/auth/oidc/backchannel-logout` dan
seterusnya). Itu tidak bisa dipakai: kelima modul SQ Hub dipisahkan oleh *host constraint* Fastify,
bukan awalan jalur — masing-masing melayani `/auth/oidc/start` di hostnya sendiri. Keycloak
memanggil penerima lewat loopback (`http://127.0.0.1:3302/...`) tanpa header `Host` yang berarti,
jadi jalur ber-constraint tidak akan pernah cocok, sedangkan jalur lewat hostname publik membuat
keluar dari aplikasi bergantung pada terowongan Cloudflare. Karena itu tiap klien mendapat jalur
sendiri **tanpa constraint** di API SQ Hub, seperti pada tabel di atas. Tiap jalur memeriksa token
dengan id kliennya sendiri sebagai audience, lalu mengakhiri **setiap** baris `hub_sessions`
dengan `sid` itu — keenam klien sekaligus, karena semuanya berasal dari satu sesi SSO. Jalur-jalur
itu tidak membaca dan tidak menulis cookie apa pun.

## 8. Urutan penerapan

Penerima back-channel setiap aplikasi harus sudah hidup di production **sebelum** setelan klien
Keycloak diubah, supaya owner cukup satu kali membuat sesi admin Keycloak. Skrip
`sq-core-ops/scripts/mi8/sq-gate-backchannel-logout.sh` mengubah semua klien sekaligus dengan
`show`, `apply`, `restore` dan cadangan.
