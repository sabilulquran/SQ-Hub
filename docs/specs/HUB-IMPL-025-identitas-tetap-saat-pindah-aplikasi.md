# HUB-IMPL-025 — Identitas tetap saat pindah aplikasi (lapis 1)

**Status:** ACCEPTED 2026-12-18, bersama [ADR-0019](../architecture/adr/0019-identitas-tetap-saat-pindah-aplikasi-dan-akun-ganda.md) D1–D7.
**Berlaku untuk:** setiap aplikasi SQ Suite yang memasukkan staf lewat realm `sq-staff` — SQ Hub dan modul di prosesnya (Kerja SQ, Kirim SQ, Sekretariat SQ, Al-Qur'an, Portal Organ), HCIS, Kesiswaan SQ, Aset SQ, sisi staf Karir SQ, sisi staf Keluarga SQ, sisi staf SPMB SQ. Satu PR per repo, masing-masing mengacu ID ini.
**Di luar cakupan:** daftar akun dan pindah akun (lapis 2, HUB-IMPL-026), realm eksternal pelamar dan keluarga, klien seluler.

## 1. Hasil yang diharapkan

Orang yang berpindah dari aplikasi SQ Suite mana pun ke aplikasi lain lewat peluncur **tidak pernah** berakhir sebagai akun lain tanpa memilihnya. Bila aplikasi tujuan tidak bisa membuka akun yang sama tanpa masuk ulang, ia berhenti di layar "Akun berbeda" dan menyebutkan akun yang tersedia.

Uji penerimaan utama (kasus owner): sesi HCIS milik A, sesi SSO Akun SQ milik B, ketuk Kerja SQ di peluncur HCIS → Kerja SQ **tidak** membuat sesi untuk B; layar "Akun berbeda" muncul dan menyebut B.

## 2. Sidik akun

```text
sidik(issuer, sub) = base64url_tanpa_padding( SHA-256( "sq-akun/v1\n" + issuer_tanpa_garis_miring_penutup + "\n" + sub ) )[0:22]
```

Vektor uji (wajib ada di uji setiap repo, supaya semua repo menghitung hal yang sama):

| issuer | sub | sidik |
| --- | --- | --- |
| `https://login.sabilulquran.or.id/realms/sq-staff` | `00000000-0000-4000-8000-000000000001` | `b5rtPigRsBqUdEFW_JQAG7` |
| `https://login.sabilulquran.or.id/realms/sq-staff/` | `00000000-0000-4000-8000-000000000001` | `b5rtPigRsBqUdEFW_JQAG7` |
| `https://login.sabilulquran.or.id/realms/sq-staff` | `00000000-0000-4000-8000-000000000002` | `CO3mkVcZnL590LQXbQN--T` |

Garis miring penutup issuer dibuang berapa pun jumlahnya. Membandingkan sidik memakai perbandingan waktu-tetap. Sidik yang tidak cocok pola `^[A-Za-z0-9_-]{22}$` diperlakukan seperti tidak ada (perilaku lama), bukan galat.

Nilai sidik tidak ditulis ke log aplikasi.

## 3. Tautan peluncur

- `POST /internal/v1/application-access/launcher` (HUB-IMPL-022 §3) menambah kolom **`launchUrl`** pada setiap aplikasi: `canonicalUrl` dengan parameter `akun=<sidik identitas yang diminta>` ditambahkan (parameter lain di `canonicalUrl` dipertahankan). Kolom lama tidak berubah.
- `GET /workspace` SQ Hub menambah `launchUrl` dengan cara yang sama, dan `hubUrl` = `https://hub.sabilulquran.or.id/?akun=<sidik>` untuk baris SQ Hub dan "Lihat semua aplikasi" di aplikasi lain.
- Setiap peluncur memakai `launchUrl` bila ada, `canonicalUrl` bila tidak (Hub lama, atau daftar gagal dimuat). Tautan ke SQ Hub di peluncur dan menu akun ikut membawa `akun`. Aplikasi yang membangun daftarnya sendiri menghitung sidik dari sesinya sendiri di server; sidik tidak pernah dihitung dari data yang dikirim peramban.

## 4. Pintu masuk aplikasi

### 4.1 Di peramban

Saat aplikasi dimuat dengan `?akun=` di alamat mana pun:

1. hapus `akun` (dan `ganti`) dari bilah alamat dengan `history.replaceState`;
2. bila nilainya berpola sidik, pindah (`location.replace`) ke rute mulai masuk server aplikasi itu dengan `akun`, `ganti` bila ada, dan alamat tujuan (path + query sisa) sebagai parameter kembali milik aplikasi itu;
3. bila tidak berpola sidik, abaikan.

Pemeriksaan ini terjadi **sebelum** aplikasi memakai sesinya untuk memuat data.

### 4.2 Rute mulai masuk

Rute yang sudah ada menerima `akun` dan `ganti=1`. Alamat kembali tetap divalidasi seperti sekarang (path relatif di aplikasi sendiri).

| Sesi aplikasi di peramban | `ganti` | Tindakan |
| --- | --- | --- |
| sah, sidik sama | — | `302` ke alamat kembali. Tidak ada OIDC. |
| sah, sidik beda | tidak | `302` ke layar "Akun berbeda" (§5) dengan catatan jenis `sesi-lokal` |
| sah, sidik beda | `1` | akhiri sesi lokal itu (cabut di server + hapus cookie), lalu mulai OIDC dengan sidik yang diharapkan |
| tidak ada / tidak sah | — | mulai OIDC dengan sidik yang diharapkan |

"Mulai OIDC dengan sidik yang diharapkan" = alur yang sudah ada, ditambah `expectedFingerprint` di data transaksi OIDC yang disimpan server. **Tidak** menambah `prompt`, `login_hint`, atau `max_age` ke permintaan otorisasi.

### 4.3 Callback

Setelah token tervalidasi dan **sebelum** pemeriksaan akses aplikasi atau pembuatan sesi:

- transaksi tanpa `expectedFingerprint` → perilaku lama;
- sidik identitas yang kembali sama → perilaku lama;
- berbeda → **tidak membuat sesi**, tidak mengakhiri sesi lain, tidak menyimpan token. Simpan catatan "akun berbeda" (§5.1) dengan jenis `sso`, lalu `302` ke layar.

Penolakan dicatat di log dengan kode tetap `OIDC_EXPECTED_ACCOUNT_MISMATCH`, tanpa sidik, `sub`, nama, atau token.

### 4.4 Naik verifikasi

Permintaan naik verifikasi selalu membawa sidik sesi yang sedang dipakai sebagai `expectedFingerprint`. Bila callback menerima akun lain: tolak dengan kode `OIDC_STEP_UP_ACCOUNT_MISMATCH` dan arahkan ke kategori galat step-up yang sudah ada; tidak ada layar pilihan, sesi yang sedang dipakai tidak berubah.

## 5. Layar "Akun berbeda"

### 5.1 Catatan di server

- Disimpan di penyimpanan transaksi OIDC aplikasi (atau tabel setara), dikunci hash token acak yang dibawa cookie host-only `HttpOnly; Secure; SameSite=Lax` bernama `<awalan aplikasi>_akun_beda`, umur 10 menit, sekali pakai untuk tindakan (membaca untuk menampilkan boleh berulang sampai kedaluwarsa).
- Isi: `jenis` (`sso` atau `sesi-lokal`), `sidikDiminta`, `namaTersedia` (nama tampilan akun yang kembali dari Keycloak, atau pemilik sesi lokal), `namaDiminta` (hanya bila aplikasi menemukan pemilik `sidikDiminta` di data penggunanya sendiri — boleh `null`), `kembali`.
- Tidak menyimpan token, `sub` akun lain, NIP, atau email.

### 5.2 API

| Rute | Perilaku |
| --- | --- |
| `GET …/auth/akun-beda` | `200 {"aplikasi": "<nama aplikasi>", "jenis": "sso" \| "sesi-lokal", "namaTersedia": "…", "namaDiminta": "…" \| null}`; `404 {"error":"AKUN_BEDA_NOT_FOUND"}` bila tidak ada/kedaluwarsa. `Cache-Control: no-store`. |
| `POST …/auth/akun-beda/pakai-yang-diminta` | `Origin` wajib sama dengan aplikasi. Hapus catatan. **Jenis `sso`:** tulis cookie lanjutan host-only `HttpOnly; Secure; SameSite=Lax` `<awalan aplikasi>_akun_lanjut` (umur 10 menit, berisi token acak yang menunjuk catatan server `{sidikDiminta, kembali}`), lalu jawab `200 {"redirect": "<URL logout Akun SQ>"}` — logout OIDC (RP-initiated) dengan `client_id` dan `post_logout_redirect_uri` **yang sudah terdaftar** untuk klien itu (tidak ada perubahan klien Keycloak). Keycloak menampilkan konfirmasi keluarnya sendiri karena tidak ada `id_token_hint` untuk akun itu; itu disengaja. Saat rute mulai berikutnya dijalankan **tanpa** `akun`, ia membaca dan menghapus cookie lanjutan lebih dulu, lalu bekerja seolah dipanggil dengan `akun=<sidikDiminta>&ganti=1` dan alamat kembali dari catatan. **Jenis `sesi-lokal`:** jawab `200 {"redirect": "<rute mulai>?akun=<sidikDiminta>&ganti=1&…"}`. |
| `POST …/auth/akun-beda/lanjut` | `Origin` wajib. Hapus catatan. **Jenis `sso`:** `200 {"redirect": "<rute mulai tanpa akun>"}` (masuk dengan akun SSO yang ada). **Jenis `sesi-lokal`:** `200 {"redirect": "<alamat kembali>"}`. |

Permintaan tanpa `Origin` yang benar dijawab `403 {"error":"ORIGIN_REJECTED"}`.

### 5.3 Teks

| Unsur | Teks |
| --- | --- |
| Judul | **Akun berbeda** |
| Isi, jenis `sso` | Anda membuka {Aplikasi} dari aplikasi lain dengan akun yang berbeda. Akun SQ di peramban ini sedang masuk sebagai **{namaTersedia}**. |
| Isi, jenis `sesi-lokal` | Anda membuka {Aplikasi} dari aplikasi lain dengan akun yang berbeda. Di {Aplikasi}, Anda sedang masuk sebagai **{namaTersedia}**. |
| Akun yang diminta | **{namaDiminta}**, atau "akun yang Anda pakai di aplikasi sebelumnya" bila `null` |
| Tombol utama | Masuk dengan {namaDiminta \| "akun yang tadi"} |
| Keterangan di bawah tombol utama, jenis `sso` | {namaTersedia} akan dikeluarkan dari Akun SQ di peramban ini. |
| Tombol kedua | Lanjut sebagai {namaTersedia} |
| Tautan | Batal — ke SQ Hub |

Mengikuti Desain C dan pola satu langkah per layar (UX-FLOW-001): kartu tengah di halaman tanpa navigasi aplikasi, tanpa peluncur.

## 6. Aturan §8 kebijakan autentikasi

Ganti butir "Aplikasi juga harus memeriksa identitas saat pengguna datang dari Akun SQ…" dengan bunyi di ADR-0019 D5. Aplikasi yang sudah mengakhiri sesi identitas lain di callback (HCIS AUTH-016) tetap melakukannya **hanya** pada login tanpa `expectedFingerprint` atau yang sidiknya cocok.

## 7. Per aplikasi

| Aplikasi | Repo | Rute mulai (param kembali) | Tempat layar |
| --- | --- | --- | --- |
| SQ Hub, Akun SQ | SQ-Hub | `/api/auth/oidc/start` (`returnTo`) | `apps/web` |
| Kerja SQ, Kirim SQ, Sekretariat SQ, Al-Qur'an, Portal Organ | SQ-Hub | `/api/auth/oidc/start` di host masing-masing | `apps/web`, shell modul |
| HCIS | hcisysq | `/api/auth/oidc/start` (`returnTo`) | `apps/web` |
| Kesiswaan SQ | kesiswaan | `/auth/login` (`returnTo`) | `apps/web` |
| Aset SQ | aset | `/auth/login` (`return`) | `apps/web` |
| Karir SQ (staf) | karir | `/api/staf/auth/login` (`return`) | `apps/web` |
| Keluarga SQ (staf) | keluarga | `/api/staf/auth/login` (`returnTo`) | `apps/web`; tidak punya peluncur, tetapi tetap menerima `akun` |
| SPMB SQ (staf) | spmb | `/api/staf/auth/login` (`returnTo`) | `apps/web` |

Modul di proses SQ Hub mendapatkan §4.2–4.4 dari `HubAuthService` sekaligus; tiap modul menambah rute §5.2 di host-nya.

## 8. Uji wajib per repo

1. Vektor sidik §2 (termasuk issuer bergaris miring penutup).
2. Rute mulai: empat baris tabel §4.2, termasuk bahwa sesi lokal yang beda **tidak** dipakai tanpa `ganti=1` dan **dicabut di server** dengan `ganti=1`.
3. Callback: sidik beda → tidak ada sesi baru, tidak ada `Set-Cookie` sesi, catatan dibuat; sidik sama → sesi dibuat; tanpa sidik → perilaku lama.
4. §5.2: tanpa `Origin` → 403; catatan kedaluwarsa → 404; tindakan memakai catatan sekali saja.
5. Peramban: parameter `akun` dihapus dari alamat dan diteruskan ke rute mulai sebelum data dimuat; nilai tak berpola diabaikan.
6. Peluncur: memakai `launchUrl` bila ada.
7. Uji regresi kasus owner (§1) gagal tanpa perubahan ini.

## 9. Rilis

Setiap aplikasi dirilis lewat jalur rilisnya yang biasa. Urutan yang aman: aplikasi tujuan (penerima `akun`) boleh dirilis kapan saja, karena tanpa `launchUrl` mereka berperilaku lama; SQ Hub (yang mulai mengirim `launchUrl`) boleh dirilis kapan saja, karena peluncur lama mengabaikan kolom baru. Tidak ada perubahan Keycloak. Migrasi skema hanya bila penyimpanan transaksi OIDC sebuah aplikasi tidak bisa memuat catatan §5.1; bila perlu, migrasi itu hanya menambah tabel.
