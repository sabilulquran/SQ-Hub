# HUB-IMPL-025 — Identitas tetap saat pindah aplikasi (lapis 1)

**Status:** ACCEPTED 2026-12-18, bersama [ADR-0019](../architecture/adr/0019-identitas-tetap-saat-pindah-aplikasi-dan-akun-ganda.md) D1–D7. Revisi 2 (hari yang sama) memasukkan temuan review keamanan independen: `ganti` dihapus dari lapis 1, cookie catatan wajib `__Host-`, "Lanjut" dikunci ke sidik akun yang ditampilkan, aturan alamat kembali dan naik verifikasi diperjelas, nama akun yang diminta tidak ditampilkan.
**Berlaku untuk:** setiap aplikasi SQ Suite yang memasukkan staf lewat realm `sq-staff` — SQ Hub dan modul di prosesnya (Kerja SQ, Kirim SQ, Sekretariat SQ, Al-Qur'an, Portal Organ), HCIS, Kesiswaan SQ, Aset SQ, sisi staf Karir SQ, sisi staf Keluarga SQ, sisi staf SPMB SQ. Satu PR per repo, masing-masing mengacu ID ini.
**Di luar cakupan:** daftar akun dan pindah akun (lapis 2, HUB-IMPL-026), realm eksternal pelamar dan keluarga, klien seluler.

## 1. Hasil yang diharapkan

Orang yang berpindah dari aplikasi SQ Suite mana pun ke aplikasi lain lewat peluncur **tidak pernah** berakhir sebagai akun lain tanpa memilihnya. Bila aplikasi tujuan tidak bisa membuka akun yang sama tanpa masuk ulang, ia berhenti di layar "Akun berbeda" dan menyebutkan akun yang tersedia.

Uji penerimaan utama (kasus owner): sesi HCIS milik A, sesi SSO Akun SQ milik B, ketuk Kerja SQ di peluncur HCIS → Kerja SQ **tidak** membuat sesi untuk B; layar "Akun berbeda" muncul dan menyebut B.

## 2. Sidik akun

```text
sidik(issuer, sub) = base64url_tanpa_padding( SHA-256( "sq-akun/v1\n" + issuer_tanpa_garis_miring_penutup + "\n" + sub ) )[0:22]
```

- `issuer` selalu klaim `iss` yang sudah divalidasi dari token (atau yang tersimpan di sesi dari klaim itu), bukan URL konfigurasi internal. Semua garis miring penutup dibuang.
- Sesi lama tanpa `issuer` atau `sub` diperlakukan **tidak sah** untuk perbandingan ini (seperti tidak ada sesi).
- Membandingkan sidik memakai perbandingan waktu-tetap. Nilai yang tidak cocok pola `^[A-Za-z0-9_-]{22}$` diperlakukan seperti tidak ada (perilaku lama), bukan galat.
- Nilai sidik tidak ditulis ke log aplikasi. Sidik adalah **nama samaran**, bukan anonim: aplikasi yang memegang daftar `sub` bisa mencocokkannya.

Vektor uji (wajib ada di uji setiap repo, disalin persis):

| issuer | sub | sidik |
| --- | --- | --- |
| `https://login.sabilulquran.or.id/realms/sq-staff` | `00000000-0000-4000-8000-000000000001` | `b5rtPigRsBqUdEFW_JQAG7` |
| `https://login.sabilulquran.or.id/realms/sq-staff/` | `00000000-0000-4000-8000-000000000001` | `b5rtPigRsBqUdEFW_JQAG7` |
| `https://login.sabilulquran.or.id/realms/sq-staff` | `00000000-0000-4000-8000-000000000002` | `CO3mkVcZnL590LQXbQN--T` |

## 3. Tautan peluncur

- `POST /internal/v1/application-access/launcher` (HUB-IMPL-022 §3) menambah kolom **`launchUrl`** pada setiap aplikasi: `canonicalUrl` dengan parameter `akun=<sidik identitas yang diminta>` (parameter lain dipertahankan), dan kolom tingkat atas **`hubUrl`** = `https://hub.sabilulquran.or.id/?akun=<sidik>`. Kolom lama tidak berubah.
- `GET /workspace` SQ Hub menambah `launchUrl` dengan cara yang sama.
- Setiap peluncur memakai `launchUrl` bila ada, `canonicalUrl` bila tidak. Baris "SQ Hub", "Lihat semua aplikasi", dan tautan ke Akun SQ di menu akun memakai `hubUrl` (dengan path yang sesuai) bila ada. Sidik selalu dihitung di **server** dari sesi aplikasi itu sendiri, tidak pernah dari data peramban.

## 4. Pintu masuk aplikasi

### 4.1 Di peramban

Saat aplikasi dimuat, **sebelum** ia memakai sesinya untuk memuat data:

1. Bila alamat membawa `?akun=`: hapus parameter itu dari bilah alamat (`history.replaceState`). Bila nilainya berpola sidik, `location.replace` ke rute mulai masuk aplikasi dengan `akun` dan alamat kembali = path + query sisa. Bila tidak berpola, abaikan.
2. Bila tidak ada `akun` tetapi ada cookie penanda `__Host-<awalan>_akun_lanjut_ada=1` (§5.2, bukan HttpOnly, tidak berisi rahasia): `location.replace` ke rute mulai tanpa parameter.

### 4.2 Rute mulai masuk

Rute yang sudah ada menerima `akun`.

| Sesi aplikasi di peramban | Tindakan |
| --- | --- |
| sah, sidik sama dengan `akun` | `302` ke alamat kembali. Tidak ada OIDC. |
| sah, sidik beda | `302` ke layar "Akun berbeda" (§5) dengan catatan jenis `sesi-lokal`. Sesi lokal **tidak** diakhiri di sini. |
| tidak ada / tidak sah | mulai OIDC dengan sidik yang diharapkan |
| tanpa `akun`, ada cookie lanjutan (§5.2) | hapus cookie lanjutan dan penandanya, lalu bekerja seolah dipanggil dengan `akun` dan alamat kembali dari catatan lanjutan |
| tanpa `akun`, tanpa cookie lanjutan | perilaku lama |

`akun` eksplisit selalu menang atas cookie lanjutan, dan menghapusnya. Cookie lanjutan hanya dibaca rute mulai di host yang sama.

"Mulai OIDC dengan sidik yang diharapkan" = alur yang sudah ada, ditambah `expectedFingerprint` di data transaksi OIDC yang disimpan server (dan benar-benar tersimpan: uji repository/integrasi wajib membuktikan nilainya kembali saat callback). **Tidak** menambah `prompt`, `login_hint`, atau `max_age` ke permintaan otorisasi.

### 4.3 Callback

Setelah token tervalidasi dan **sebelum** pemeriksaan akses aplikasi atau pembuatan sesi:

- transaksi tanpa `expectedFingerprint` → perilaku lama;
- sidik identitas yang kembali sama → perilaku lama (termasuk mengakhiri sesi identitas lain yang dipegang peramban, kebijakan §8);
- berbeda → **tidak membuat sesi**, tidak mengakhiri sesi lain, tidak menyimpan token. Buat catatan jenis `sso` (§5.1), lalu `302` ke layar.

Penolakan dicatat di log dengan kode tetap `OIDC_EXPECTED_ACCOUNT_MISMATCH`, tanpa sidik, `sub`, nama, atau token.

### 4.4 Naik verifikasi

- Butuh sesi yang sah; tanpa sesi, jawab seperti rute terlindung lain (401 / ke halaman masuk), tidak memulai step-up.
- Mengabaikan `akun` dan cookie lanjutan.
- Mengikat `issuer` + `sub` sesi yang sedang dipakai di server (bukan hanya sidik). Akun lain di callback → ditolak dengan kategori galat step-up yang sudah ada; sesi yang sedang dipakai tidak berubah, tidak ada layar pilihan.
- Berhasil → sesi lama **diganti** secara atomik oleh sesi yang naik verifikasi, bukan dibiarkan berdampingan.

## 5. Layar "Akun berbeda"

### 5.1 Catatan di server

- Disimpan di penyimpanan server aplikasi, dikunci hash token acak yang dibawa cookie `__Host-<awalan>_akun_beda` (`HttpOnly; Secure; SameSite=Lax; Path=/`; tanpa `Secure` hanya di pengembangan lokal, dan saat itu tanpa awalan `__Host-`), umur 10 menit. Membaca untuk menampilkan boleh berulang sampai kedaluwarsa; setiap tindakan memakainya sekali.
- Isi: `jenis` (`sso` atau `sesi-lokal`), `sidikDiminta`, `sidikTersedia`, `namaTersedia` (nama tampilan akun yang kembali dari Keycloak, atau pemilik sesi lokal), `penggunaTersedia` (nama pengguna akun itu yang **disamarkan**: 4 karakter pertama, `••••`, 2 karakter terakhir; nama pengguna di bawah 8 karakter: karakter pertama, `••••`, karakter terakhir), `kembali`.
- Tidak menyimpan token, `sub`, NIP utuh, atau email.
- Nama akun yang diminta **tidak** ditampilkan di lapis 1: layar menyebutnya "akun yang Anda pakai di aplikasi sebelumnya". (Lapis 2 menampilkan nama dari daftar akun peramban itu sendiri.)

### 5.2 API

| Rute | Perilaku |
| --- | --- |
| `GET …/auth/akun-beda` | `200 {"aplikasi": "<nama aplikasi>", "jenis": "sso" \| "sesi-lokal", "namaTersedia": "…", "penggunaTersedia": "…" \| null}`; `404 {"error":"AKUN_BEDA_NOT_FOUND"}` bila tidak ada/kedaluwarsa. `Cache-Control: no-store`. |
| `POST …/auth/akun-beda/pakai-yang-diminta` | Konsumsi catatan. **Jenis `sesi-lokal`:** akhiri sesi lokal (cabut di server + hapus cookie), lalu `200 {"redirect": "<rute mulai>?akun=<sidikDiminta>&<kembali>"}`. **Jenis `sso`:** tulis cookie lanjutan `__Host-<awalan>_akun_lanjut` (HttpOnly, 10 menit, token acak yang menunjuk catatan server `{sidikDiminta, kembali}`) dan penanda `__Host-<awalan>_akun_lanjut_ada=1` (bukan HttpOnly, 10 menit), lalu `200 {"redirect": "<URL logout Akun SQ>"}` — logout OIDC dengan `client_id` dan `post_logout_redirect_uri` **yang sudah terdaftar** untuk klien itu. Keycloak menampilkan konfirmasi keluarnya sendiri karena tidak ada `id_token_hint` untuk akun itu; itu disengaja. Setelah kembali, halaman aplikasi melihat penanda (§4.1 butir 2) dan memulai masuk. |
| `POST …/auth/akun-beda/lanjut` | Konsumsi catatan. **Jenis `sso`:** `200 {"redirect": "<rute mulai>?akun=<sidikTersedia>&<kembali>"}` — dikunci ke akun yang **ditampilkan**, sehingga bila sesi SSO berganti di antara menampilkan dan mengetuk, aplikasi berhenti lagi alih-alih menjadi akun ketiga. **Jenis `sesi-lokal`:** `200 {"redirect": "<kembali>"}`. |

Kedua `POST` wajib `Origin` sama dengan aplikasi itu; tanpanya `403 {"error":"ORIGIN_REJECTED"}`. Catatan yang tidak ada/kedaluwarsa → `404 {"error":"AKUN_BEDA_NOT_FOUND"}`.

### 5.3 Teks

| Unsur | Teks |
| --- | --- |
| Judul | **Akun berbeda** |
| Isi, jenis `sso` | Anda membuka {Aplikasi} dari aplikasi lain dengan akun yang berbeda. Akun SQ di peramban ini sedang masuk sebagai **{namaTersedia}** ({penggunaTersedia}). |
| Isi, jenis `sesi-lokal` | Anda membuka {Aplikasi} dari aplikasi lain dengan akun yang berbeda. Di {Aplikasi}, Anda sedang masuk sebagai **{namaTersedia}** ({penggunaTersedia}). |
| Tombol utama | Masuk dengan akun yang tadi |
| Keterangan tombol utama, jenis `sso` | {namaTersedia} akan dikeluarkan dari Akun SQ dan dari aplikasi lain yang memakai akun itu di peramban ini. Anda akan diminta masuk lagi dengan akun yang tadi. |
| Tombol kedua | Lanjut sebagai {namaTersedia} |
| Tautan | Batal — ke SQ Hub, membawa `akun=<sidikDiminta>` |

Bagian `({penggunaTersedia})` dihilangkan bila tidak ada. Mengikuti Desain C dan pola satu langkah per layar (UX-FLOW-001): kartu tengah, tanpa navigasi aplikasi dan tanpa peluncur.

## 6. Alamat kembali

Satu aturan untuk semua repo, dijalankan **sebelum disimpan dan lagi sebelum dipakai**:

- diterima hanya bila diawali tepat satu `/` dan karakter kedua bukan `/` atau `\`;
- ditolak bila setelah satu kali decode persen masih diawali `//` atau `/\`, atau mengandung karakter kendali (`\r`, `\n`, `\t`, `\0`);
- yang ditolak diganti `/`, bukan galat.

Vektor uji: `/` ✓, `/rapat?id=1` ✓, `//evil.example` → `/`, `/\evil.example` → `/`, `/%2F%2Fevil.example` → `/`, `/%5Cevil.example` → `/`, `https://evil.example` → `/`, `/a%0d%0aSet-Cookie:x` → `/`. Aplikasi yang hari ini hanya menerima daftar tetap (SQ Hub: `/` dan `/account`) tetap memakai daftar itu.

## 7. Aturan §8 kebijakan autentikasi

Ganti butir "Aplikasi juga harus memeriksa identitas saat pengguna datang dari Akun SQ…" dengan bunyi di ADR-0019 D5. Aplikasi yang sudah mengakhiri sesi identitas lain di callback (HCIS AUTH-016) tetap melakukannya pada login tanpa `expectedFingerprint` atau yang sidiknya cocok.

## 8. Per aplikasi

| Aplikasi | Repo | Rute mulai (param kembali) | Awalan cookie |
| --- | --- | --- | --- |
| SQ Hub, Akun SQ | SQ-Hub | `/api/auth/oidc/start` (`returnTo`) | `sq_hub` |
| Kerja SQ, Kirim SQ, Sekretariat SQ, Al-Qur'an, Portal Organ | SQ-Hub | `/api/auth/oidc/start` di host masing-masing | `sq_kerja`, `sq_kirim`, `sq_sekretariat`, `sq_quran`, `sq_organ` |
| HCIS | hcisysq | `/api/auth/oidc/start` (`returnTo`) | `hcis` |
| Kesiswaan SQ | kesiswaan | `/auth/login` (`returnTo`) | `kesiswaan_staff` |
| Aset SQ | aset | `/auth/login` (`return`) | `aset_sq` |
| Karir SQ (staf) | karir | `/api/staf/auth/login` (`return`) | `karir_staff` |
| Keluarga SQ (staf) | keluarga | `/api/staf/auth/login` (`returnTo`) | `keluarga_staff` |
| SPMB SQ (staf) | spmb | `/api/staf/auth/login` (`returnTo`) | `spmb_staff` |

Modul di proses SQ Hub mendapatkan §4.2–4.3 dari `HubAuthService` sekaligus; tiap modul memasang rute §5.2 di host-nya. Keluarga SQ tidak punya peluncur, tetapi tetap menerima `akun`.

## 9. Uji wajib per repo

1. Vektor sidik §2.
2. Rute mulai: setiap baris tabel §4.2, termasuk bahwa sesi lokal yang beda **tidak** dipakai dan **tidak** diakhiri oleh rute mulai, dan bahwa `akun` eksplisit menghapus cookie lanjutan.
3. Callback: sidik beda → tidak ada sesi baru, tidak ada `Set-Cookie` sesi, catatan dibuat; sidik sama → sesi dibuat; tanpa sidik → perilaku lama. `expectedFingerprint` terbukti tersimpan dan terbaca kembali oleh penyimpanan yang sebenarnya.
4. §5.2: tanpa `Origin` → 403; catatan kedaluwarsa → 404; setiap tindakan memakai catatan sekali saja; "lanjut" jenis `sso` mengarah ke rute mulai dengan `akun=<sidikTersedia>`.
5. §6: semua vektor alamat kembali.
6. Peramban: `akun` dihapus dari alamat dan diteruskan ke rute mulai sebelum data dimuat; nilai tak berpola diabaikan; penanda lanjutan memulai masuk.
7. Peluncur memakai `launchUrl`/`hubUrl` bila ada.
8. Uji regresi kasus owner (§1), dibuktikan gagal tanpa perubahan ini.

## 10. Rilis

Setiap aplikasi dirilis lewat jalur rilisnya yang biasa. Urutannya bebas: aplikasi penerima tanpa `launchUrl` berperilaku lama, dan peluncur lama mengabaikan kolom baru. Tidak ada perubahan Keycloak. Migrasi skema hanya bila penyimpanan aplikasi tidak bisa memuat catatan §5.1 dan kolom `expectedFingerprint`; migrasi itu hanya menambah kolom/tabel dan dicadangkan sebelum dijalankan seperti biasa.
