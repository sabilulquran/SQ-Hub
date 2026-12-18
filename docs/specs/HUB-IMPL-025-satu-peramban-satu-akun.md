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
| `<prefix>_gerbang_cek` | host aplikasi, `Path=/; Secure; HttpOnly; SameSite=Lax`, `Max-Age=120` | pengaman: menandai bahwa pemeriksaan senyap baru saja dijalankan |
| `<prefix>_kabar_akun` | host aplikasi, `Path=/; Secure; SameSite=Lax`, **bukan** HttpOnly, `Max-Age=60` | memberi tahu peramban bahwa akunnya baru berganti; isinya hanya `1` |

Di lingkungan pengembangan (`COOKIE_SECURE=false` / host bukan `*.sabilulquran.or.id`) `Domain`
dan `Secure` tidak dipasang; `sq_gerbang` menjadi cookie host biasa.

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
   tidak bisa ditegakkan. (`backchannel.logout.session.required=true` membuat Keycloak selalu
   mengirimkannya.)
3. Bila transaksinya `silent` dan Keycloak menjawab galat `login_required` /
   `interaction_required`: cabut sesi lokal peramban ini, hapus `sq_gerbang`, lalu arahkan ke rute
   mulai biasa (tanpa `periksa`) dengan tujuan yang sama. Jangan tampilkan layar.
4. Cabut sesi lokal lama peramban ini bila ada (apa pun akunnya), lalu buat sesi baru dengan
   `oidc_sid` terisi.
5. Pasang: cookie sesi (tanpa Max-Age), `sq_gerbang`, `<prefix>_idt`, dan — hanya bila akun yang
   kembali **berbeda** dengan akun sesi lama yang baru dicabut — `<prefix>_kabar_akun=1`.
6. Arahkan ke tujuan.

### 4.3 Pemeriksaan tiap permintaan

Setiap tempat yang menyelesaikan sesi staf dari cookie wajib memakai satu fungsi bersama yang,
sesudah baris sesi ditemukan dan masih hidup, memeriksa:

| keadaan | hasil |
| --- | --- |
| `sq_gerbang` ada dan sama dengan penanda `oidc_sid` sesi | sesi dipakai seperti biasa |
| `sq_gerbang` ada tetapi berbeda | sesi **dicabut**, jawab 401 `GERBANG_BERUBAH` |
| `sq_gerbang` tidak ada, atau `oidc_sid` sesi kosong (sesi lama sebelum rilis ini) | sesi **tidak dipakai**, jawab 401 `GERBANG_PERLU_DIPERIKSA`; sesi tidak dicabut |
| `<prefix>_gerbang_cek` ada (pemeriksaan senyap baru saja berjalan) | sesi dipakai seperti biasa, dan kejadiannya dicatat di log (`gate.recheck_suppressed`) |

Baris terakhir adalah pengaman putaran: tanpa itu, cookie `sq_gerbang` palsu dari subdomain lain
bisa membuat peramban berputar antara aplikasi dan Keycloak. Dengan itu, satu perjalanan OIDC
sudah cukup untuk menenangkan keadaan selama 120 detik.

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
   terpasang.
4. Callback tanpa klaim `sid` ditolak dan tidak membuat sesi.
5. Pemeriksaan senyap yang dijawab `login_required` mencabut sesi lokal dan tidak membuat sesi.
6. Token logout: `sid` cocok → sesi berakhir; `sid` lain → tidak ada yang berakhir; token dengan
   `nonce` (ID token) ditolak; tanpa `sid` ditolak; `aud` klien lain ditolak; umur lebih dari 120
   detik ditolak.
7. Cookie sesi aplikasi dan `sq_gerbang` tidak membawa `Max-Age`; `sq_gerbang` membawa
   `Domain=sabilulquran.or.id` di production dan tidak membawanya di pengembangan.
8. Cookie `sq_gerbang` palsu tidak membuat putaran: sesudah satu pemeriksaan senyap, permintaan
   berikutnya dilayani (cookie `_gerbang_cek`).
9. Keluar memakai `id_token_hint` bila `<prefix>_idt` ada.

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
