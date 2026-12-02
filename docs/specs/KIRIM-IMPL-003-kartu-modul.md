# KIRIM-IMPL-003 — Kirim SQ: kartu WhatsApp per modul dan akses otomatis

**Status:** ACCEPTED (permintaan Product Owner 2026-11-03, dijalankan di bawah aturan owner 2026-10-26/27: "jalan terus, keputusan teknis diambil agent dan dilaporkan"). Keputusan yang belum tertulis di dokumen lain dicatat di §10; yang berstatus `DRAFT` boleh diubah owner kapan saja tanpa migrasi.
**Produk:** SQ Hub — modul `kirim` (Kirim SQ)
**Owner produk:** Kepala HCM (`kirim_admin`)
**Tanggal:** 2026-11-03
**Depends on:**
- [KIRIM-IMPL-001](KIRIM-IMPL-001-r1-nomor-dan-kirim.md) dan [KIRIM-IMPL-002](KIRIM-IMPL-002-r2-api-percakapan.md): kontrak, data, enkripsi, worker tetap berlaku kecuali disebut lain di sini
- [ADR-0011](../architecture/adr/0011-kirim-sq-shared-whatsapp-capability.md) dengan amandemen 2026-10-19
- HUB-IMPL-002 (Application Registry), HUB-IMPL-009 (Application Access)
- Mockup layar: https://claude.ai/artifact/5jipYDznwVYnyzuXCvhfJ1 (privat milik owner)

## 1. Masalah

Permintaan owner, 3 November 2026:

> "harusnya modul yg memang bisa ada integrasi WA tuh ada cardnya, jadi kode dan yg lainnya tuh ngga perlu input manual. misalnya card Keuangan, kalau kosong cukup icon + tambah whatsapp. kalau sudah tersambung baru deh detailnya muncul."
>
> "dan ada pilihan disambung. misalnya hcis dan karir dipisah cardnya. tapi di kirim pas + tuh bisa scan nomor baru, atau sambung dengan nomor aktif yg ada di situ."

Keadaan sebelum spesifikasi ini:

| Langkah menyambungkan modul | Cara lama | Masalah |
| --- | --- | --- |
| Membuat nomor | Layar Nomor: ketik kode, label, pemilik, provider, tenant | Isian teknis manual |
| Mendaftarkan modul pemakai | CLI `kirim:admin consumer add --nama --client-id` oleh operator | Tidak ada di layar |
| Memberi izin kirim lewat nomor modul lain | CLI `kirim:admin route add` | Tidak ada di layar; tidak terlihat bahwa nomor dipakai bersama |
| Token modul | Mapper audience `sq-hub-kirim` ditambahkan owner di Keycloak per client, lalu secret client **disalin** ke `KIRIM_CLIENT_SECRET` final.env modul | Butuh kata sandi admin Keycloak untuk setiap modul baru; salinan secret kedua |
| Rahasia webhook | Dibuat operator, ditulis ke `KIRIM_CONSUMER_SECRET_<NAMA>` final.env Hub **dan** disalin ke `KIRIM_WEBHOOK_SECRET` final.env modul | Rahasia yang sama di dua berkas, disalin tangan |
| Nomor yang dipakai | `KIRIM_DEVICE=<kode>` di final.env modul | Kode diketik di final.env |

## 2. Hasil yang diinginkan

1. Halaman utama Kirim SQ (`/`) menjadi **WhatsApp modul**: satu kartu untuk setiap aplikasi di registry SQ Hub yang ditandai bisa memakai WhatsApp. HCIS dan Karir SQ punya kartu sendiri walaupun memakai nomor yang sama.
2. Kartu kosong: ikon modul, nama, dan tombol **+ Tambah WhatsApp** yang menawarkan:
   - **Sambungkan nomor baru**: Kirim SQ membuat nomornya sendiri (kode, label, provider, tenant) lalu langsung membuka pindai QR atau kode pairing. Nomor menjadi milik modul ini.
   - **Pakai nomor yang sudah aktif**: memilih dari daftar nomor aktif; modul ikut mengirim lewat nomor itu. Pilihan "boleh juga mengirim kode verifikasi" (bawaan mati).
3. Kartu tersambung: nomor tersamar, provider, antrean modul ini (antre, gagal hari ini), jam kirim, laju, status, dan:
   - kartu **pemilik nomor**: Pasang (bila belum tersambung), Ubah, Jeda/Lanjutkan antrean, Impor riwayat, Putuskan, Nonaktifkan, dan keterangan "Dipakai juga oleh …" bila nomornya dipakai modul lain;
   - kartu **pemakai nomor bersama**: keterangan "Memakai nomor milik …", Ubah (hanya izin kode verifikasi), dan **Putuskan dari <modul>**.
4. Tidak ada isian kode nomor, client id, atau secret di layar mana pun, dan **tidak ada kredensial Kirim yang disalin ke final.env aplikasi pemakai** (§6).

## 3. Data (migration `0013_kirim_module_cards.sql`, aditif)

| Tabel | Kolom baru | Isi |
| --- | --- | --- |
| `applications` | `machine_client_id` text null, unik bila terisi | Client credentials milik aplikasi itu sendiri untuk memanggil SQ Hub (pola `<app>-api` yang sudah ada: `hcis-api`, `karir-sq-api`, `spmb-api`, `keluarga-sq-api`). Bukan secret |
| `applications` | `whatsapp_capable` boolean, bawaan `false` | Aplikasi mendapat kartu di Kirim SQ. `CHECK (NOT whatsapp_capable OR machine_client_id IS NOT NULL)` |
| `kirim_consumers` | `application_key` text null, unik, FK `applications(application_key)` | Kartu milik pemakai ini |
| `kirim_consumers` | `nomor_device_id` uuid null, FK `kirim_devices` | Nomor yang dipakai modul bila permintaan kirim tidak menyebut `device` |
| `kirim_consumers` | `webhook_secret_enc` text null | Rahasia webhook yang dibuat Kirim SQ, terenkripsi dengan kunci data Kirim (AAD per baris, seperti kolom `_enc` lain) |

Constraint lama `kirim_consumers_check` (`webhook_url` dan `webhook_secret_ref` harus sama-sama ada) diganti: `webhook_url` butuh salah satu dari `webhook_secret_ref` atau `webhook_secret_enc`; `webhook_secret_ref` tetap butuh `webhook_url`.

**Isi awal (bagian dari migration, tanpa nilai yang ditulis keras):**

1. `kirim_consumers.application_key` diisi bila `nama` sama dengan `application_key`, atau dengan `application_key` tanpa akhiran `-sq` (`karir` → `karir-sq`). Production: `hcis`, `karir`, `spmb`, `keluarga`.
2. `applications.machine_client_id` dan `whatsapp_capable = true` diisi dari `kirim_consumers.client_id` yang tertaut. Aset SQ dan Kirim SQ tetap `false`.
3. `nomor_device_id`: nomor milik pemakai itu bila tepat satu dan tidak nonaktif; bila tidak ada, satu-satunya nomor yang punya rute untuknya. Production: HCIS → `hcis`, SPMB → `spmb`, Karir → `hcis`, Keluarga → `spmb`.

Tidak ada baris yang dihapus dan tidak ada rute yang diubah, jadi pengiriman Karir, SPMB, dan Keluarga berjalan seperti sebelumnya.

**Recovery plan:** dump database Hub sebelum migrasi (runbook rilis Hub). Migration berjalan dalam satu transaksi. Rollback aplikasi ke rilis sebelumnya aman: kolom baru diabaikan kode lama, dan constraint baru lebih longgar daripada yang lama hanya untuk baris yang memakai `webhook_secret_enc`. Kode lama yang membaca konsumen dengan `webhook_url` dan tanpa `webhook_secret_ref` menganggap rahasia kosong: webhook tidak dikirim tanpa tanda tangan, tetapi diulang lalu berakhir `habis` (event hilang bagi modul itu). Karena itu jangan memakai `PUT /sambungan/webhook` sebelum rilis ini dinyatakan stabil.

## 4. API admin baru (`/api/admin/kirim`, sesi `kirim-sq`, `kirim_admin`)

| Method + path | Fungsi |
| --- | --- |
| `GET /modules` | `modules[]`: `application_key`, `nama`, `peran` (`kosong`, `pemilik`, `pemakai`), `nomor` (bentuk `GET /devices`) bila tersambung, `jenis` yang diizinkan, `antrean` modul ini, `dipakai_juga_oleh[]`, `pemilik_nomor`. Ditambah `devices` dan `peringatan` seperti `GET /devices`; layar memakainya untuk pilihan "Pakai nomor yang sudah aktif" |
| `POST /modules/:app/nomor-baru` | Hanya untuk kartu kosong. Membuat/menautkan pemakai, membuat nomor dengan kode otomatis (`application_key` tanpa `-sq`; bila terpakai `-2`, `-3`, …), label "Nomor <nama aplikasi>", provider `jalurpesan` bila mesin terkonfigurasi (tenant = kode) atau `log` bila tidak. Mengisi `nomor_device_id`. Jawaban: kartu |
| `POST /modules/:app/pakai-nomor` | `{ device, kode_verifikasi }`. Nomor harus aktif dan bukan milik modul ini. Membuat rute `notifikasi` (dan `kode` bila dicentang; dicabut bila tidak), mengisi `nomor_device_id`. Dipakai juga oleh Ubah pada kartu pemakai |
| `POST /modules/:app/putuskan` | `{ alasan }`. **Pemakai:** rute modul ini ke nomor itu dihapus dan `nomor_device_id` dikosongkan; nomor tetap tersambung untuk pemiliknya. **Pemilik:** ditolak `409 nomor_dipakai_modul_lain` bila modul lain masih memakai nomor itu; bila tidak, sesi WhatsApp dilepas seperti `POST /devices/:kode/disconnect` dan kartu menampilkan "Pasang" lagi |

Perubahan perilaku endpoint lama:

- Menonaktifkan nomor mengosongkan kartu pemiliknya, sehingga "+ Tambah WhatsApp" muncul lagi.
- `POST /devices/:kode/disconnect` dan `/deactivate` ditolak `409 nomor_dipakai_modul_lain` bila nomor dipakai modul selain pemiliknya (rute atau `nomor_device_id`). Menghentikan semua pengiriman darurat tetap bisa lewat **Jeda antrean**, yang berlaku untuk semua modul di nomor itu dan bisa dibatalkan.
- `POST /devices` tetap ada untuk uji dan pemulihan, tetapi layar tidak lagi menampilkan form "Tambah nomor". Nomor yang tidak dipegang kartu mana pun tidak tampil (§13).
- Mengganti pemilik nomor lewat Ubah memindahkan kartu: kartu pemilik baru menampilkan nomor itu, kartu pemilik lama dikosongkan kecuali ia masih punya rute ke nomor itu.

Setiap perubahan menulis `kirim_audit` (`kartu.nomor_baru`, `kartu.pakai_nomor`, `kartu.putuskan`).

## 5. API pemakai (`/internal/kirim`, loopback)

- `POST /messages` dan `POST /media`: `device` **opsional**. Tanpa `device`, Kirim SQ memakai `nomor_device_id` modul itu; bila kosong → `422 device_not_connected` ("Modul ini belum tersambung ke WhatsApp. Sambungkan di kartu modul di Kirim SQ."). Dengan `device`, perilaku lama berlaku (aturan rute tidak berubah).
- `GET /sambungan` → `{ modul, nomor: { kode, status, nomor_tersamar, peran } | null, jenis: [...], webhook: { url, secret } | null }`. Modul tahu nomor dan rahasia webhooknya tanpa membaca final.env.
- `PUT /sambungan/webhook` `{ url }` → modul mendaftarkan alamat webhooknya sendiri, hanya pada path tetap `/internal/kirim/webhook` (atau `/api/internal/kirim/webhook`) di `http://127.0.0.1:<port>` atau `https://*.sabilulquran.or.id`, tanpa query. Batas path ini mencegah secret mesin yang bocor dipakai mengarahkan POST bertanda tangan ke layanan loopback lain. Operator tetap memakai aturan D-4 lewat CLI. Bila belum ada rahasia, Kirim SQ membuat 32 byte acak dan menyimpannya terenkripsi. Jawaban sama dengan `GET`.
- Penanda tangan webhook memakai `webhook_secret_enc` bila ada, lalu `webhook_secret_ref` (env) bila tidak.
- Token dari client yang terdaftar sebagai `machine_client_id` aplikasi `whatsapp_capable` yang aktif tetapi belum punya baris pemakai: baris pemakai dibuat otomatis (nama dari kunci aplikasi), lalu `GET /sambungan` menjawab `nomor: null` dan `POST /messages` tanpa `device` menjawab `422 device_not_connected` sampai kartunya disambungkan. Client lain tetap `403 consumer_unknown`.

## 6. Akses otomatis tanpa salin kredensial

| Kebutuhan | Cara baru |
| --- | --- |
| Identitas modul | Client credentials **milik modul sendiri** yang sudah ada di final.env-nya untuk memanggil SQ Hub (`SQ_HUB_MACHINE_CLIENT_ID/SECRET` atau padanannya). Tidak ada client atau secret baru |
| Audience token | Kirim SQ menerima audience `sq-hub-kirim` **atau** audience mesin SQ Hub `sq-hub-api` (`KIRIM_TOKEN_AUDIENCE=sq-hub-kirim,sq-hub-api`). Client `<app>-api` sudah memegang `sq-hub-api`, jadi modul baru tidak butuh mapper Keycloak dan tidak butuh kata sandi admin Keycloak (keputusan K-1, §10) |
| Izin kirim | Diputuskan di Kirim SQ, bukan di Keycloak: token yang masuk lewat audience `sq-hub-api` harus token service account (klaim `client_id` = `azp`; token pengguna ditolak). Token dengan audience `sq-hub-kirim` dikecualikan karena audience itu hanya dipasang owner per client service account; `spmb-api` dan `keluarga-sq-api` (diperiksa 2026-11-03) tidak membawa klaim `client_id`, client harus `machine_client_id` aplikasi di registry **saat ini** (aplikasi `active` dan `whatsapp_capable`; mengganti client di registry langsung memutus client lama), pemakai `aktif`, dan kartunya tersambung (`nomor_device_id` atau rute) |
| Nomor | Dari kartu (`nomor_device_id`); modul tidak lagi mengirim `device` |
| Rahasia webhook | Dibuat dan disimpan Kirim SQ; modul membacanya lewat `GET /sambungan` dengan tokennya sendiri |

Yang tetap ditulis di final.env modul hanya alamat non-rahasia (`KIRIM_BASE_URL`, bila tidak diturunkan dari alamat SQ Hub yang sudah ada) dan saklar adapter.

Batas yang tetap berlaku: rute `/internal/kirim/*` hanya loopback dan diblokir di edge; staf tidak pernah memegang token ini; `kirim_admin` tidak membaca isi chat.

Tidak ada client Keycloak baru, jadi tidak ada service account baru untuk daftar FGAP deny D-DRIFT-1.

## 7. Migrasi keadaan production

| Modul | Sebelum | Sesudah rilis Hub | Langkah lanjutan di modul |
| --- | --- | --- | --- |
| HCIS | Pemakai `hcis` (client `hcis-api`) memiliki nomor `hcis`; HCIS belum mengirim | Kartu HCIS: pemilik, "Dipakai juga oleh Karir SQ" | HCIS-side §8 |
| Karir SQ | Rute `notifikasi` + `kode` ke `hcis`; `KIRIM_DEVICE=hcis`, `KIRIM_WEBHOOK_SECRET`, `KIRIM_CLIENT_SECRET` di final.env | Kartu Karir: pemakai nomor `hcis`, kode diizinkan. Tetap jalan dengan konfigurasi lamanya | Adapter Karir membaca `GET /sambungan`, lalu tiga kunci itu dihapus (tindak lanjut di repo Karir) |
| SPMB SQ | Pemilik `spmb`; rute `kode` ke `spmb`; tiga kunci di final.env | Kartu SPMB: pemilik, "Dipakai juga oleh Keluarga" | Sama, di repo SPMB |
| Keluarga | Rute `kode` ke `spmb`; tanpa webhook | Kartu Keluarga: pemakai nomor `spmb`, kode saja | Sama, di repo Keluarga |

Saat rilis, operator menjalankan `kirim:admin consumer import-secret --nama karir --reason …` dan `--nama spmb`: rahasia webhook dari env Hub disalin **oleh proses Hub** ke `webhook_secret_enc` (nilai sama, tidak dicetak), sehingga `GET /sambungan` menyerahkan rahasia yang sama dengan yang sudah dipegang Karir dan SPMB. Sesudah semua modul membaca dari `GET /sambungan`, `KIRIM_CONSUMER_SECRET_*` boleh dihapus dari final.env Hub.

## 8. Konsumen pertama: HCIS

Aplikasi HCIS dipindah dari adapter `log` ke `kirim` dengan mekanisme §6 (perubahan di repo HCIS, spec `docs/domain/meeting-calendar.md` §9.2 dan I-10):

- token dengan `SQ_HUB_MACHINE_CLIENT_ID/SECRET` yang sudah ada, endpoint token diturunkan dari `OIDC_ISSUER`, alamat Kirim dari asal `SQ_HUB_APPLICATION_ACCESS_URL`; `device` tidak dikirim;
- **pengaman uji coba**: selama HCIS belum live ke staf, pesan sungguhan hanya dikirim ke nomor di `WHATSAPP_ALLOWLIST` (hanya nomor owner). Nomor lain dicatat `SKIPPED` dengan alasan `not_allowlisted`, tanpa panggilan ke Kirim SQ. Satu saklar mencabutnya: `WHATSAPP_RECIPIENT_MODE=all` (bawaan `allowlist`).

## 9. Uji

- Migration: isi awal menautkan pemakai lama dengan benar; dijalankan dua kali tetap sama; kartu aplikasi tanpa pemakai kosong.
- Admin: daftar kartu (kosong, pemilik, pemakai, dipakai bersama); nomor baru membuat kode otomatis dan menolak kartu yang sudah tersambung; pakai nomor menolak nomor nonaktif dan nomor milik sendiri; putuskan pemakai tidak menyentuh rute pemilik atau modul lain; putuskan/nonaktifkan pemilik ditolak `409` saat nomor dipakai bersama; audit tertulis.
- Pemakai: kirim tanpa `device` memakai nomor kartu; tanpa kartu → `422 device_not_connected`; token audience `sq-hub-api` diterima; client tak terdaftar → `403`; `GET`/`PUT /sambungan` membuat rahasia sekali, menolak URL di luar D-4, dan rahasia itu yang dipakai menandatangani webhook.
- Layar: kartu kosong, pemilik bersama, pemakai; dialog tambah dua pilihan; teks Putuskan untuk nomor bersama; lebar 390 px.

## 10. Keputusan

| # | Topik | Status | Keputusan |
| --- | --- | --- | --- |
| K-1 | Audience token pemakai | DIPUTUSKAN (agent, 2026-11-03, alasan teknis; owner boleh membalik lewat env tanpa rilis) | Terima `sq-hub-kirim` dan `sq-hub-api`. Izin per modul dijaga Kirim SQ lewat registry dan kartu. Alternatif: tetap `sq-hub-kirim` saja, dan setiap modul baru butuh owner menambah mapper Keycloak dengan kata sandi admin |
| K-2 | Daftar modul berkartu | DIPUTUSKAN | Dari registry: `applications.whatsapp_capable`. Aplikasi baru ditandai operator lewat `kirim:admin module set --app <key> --whatsapp true --machine-client <client>` saat didaftarkan (tercatat di `kirim_audit`) |
| K-3 | Putuskan pada nomor bersama | DIPUTUSKAN (aturan owner 3 Nov) | Putuskan di kartu pemakai hanya melepas modul itu. Pemilik tidak bisa memutus atau menonaktifkan nomor yang masih dipakai modul lain; lepaskan modul lain dulu atau pindahkan pemilik lewat Ubah. Darurat: Jeda antrean |
| K-4 | Izin kode verifikasi untuk pemakai nomor bersama | DRAFT | Bawaan mati; dicentang per kartu. Alasan: kode menembus jam kirim |
| K-5 | Satu modul satu nomor | DRAFT | Kartu menampilkan satu nomor. Rute lama ke nomor lain tetap berlaku tetapi tidak tampil di kartu |
| K-6 | Allowlist HCIS | DIPUTUSKAN (owner) | Hanya nomor owner sampai owner menyatakan go-live; saklar `WHATSAPP_RECIPIENT_MODE=all` |

## 11. Addendum 2026-11-05: Sambungkan ulang, peringatan Nonaktifkan, satu nomor per WhatsApp

**Status:** ACCEPTED (tugas dari sesi induk K3.2, 2026-11-05, di bawah aturan owner 2026-10-26/27). Keputusan agent yang belum tertulis di dokumen lain dicatat di §11.5.

### Kejadian yang memicu (2026-11-05 11.25–11.29 WIB)

1. Owner melepas tautan nomor SPMB di HP lalu mencoba memindai QR baru untuk nomor `spmb`. Pemindaian gagal karena JalurPesan sedang restart.
2. Owner menekan **Nonaktifkan**. Kartu SPMB kosong, lalu "+ Tambah WhatsApp → Sambungkan nomor baru" membuat nomor kedua `spmb-2` (audit `kartu.nomor_baru`, `nomor.provision spmb-2`) yang dipindai dengan WhatsApp yang sama.
3. Kartu dan rute SPMB serta Keluarga pindah ke `spmb-2`, sementara inbox SPMB membaca nomor `spmb`; pesan masuk berhenti.
4. Ops memperbaiki di database: `spmb.provider_ref` = `spmb-2` (tenant JalurPesan yang memegang sesi), kartu dan rute kembali ke `spmb`, baris ganda dihapus (audit `nomor.gabung_duplikat`, `nomor.hapus_duplikat`). Cursor event JalurPesan global, jadi mengganti `provider_ref` aman.

Akar masalah: layar tidak punya cara memindai ulang nomor yang sudah ada, **Pasang** gagal pada sesi yang perlu di-reset, Nonaktifkan tidak menjelaskan akibatnya, dan kartu bisa membuat nomor kedua untuk WhatsApp yang sama tanpa peringatan.

### 11.1 Sambungkan ulang

`POST /devices/:kode/sambung-ulang` `{ mode: "qr" | "kode", phone?, alasan, perangkat_baru?: false }`, `Cache-Control: no-store`.

- Berlaku untuk nomor `jalurpesan` berstatus `terputus`, `menunggu_pairing`, atau `tersambung`. `belum_dipasang` memakai **Pasang**; `nonaktif` → `422 device_inactive`; `log` → `409 pairing_not_applicable`. `alasan` wajib (memutus sesi yang mungkin masih berjalan).
- Kirim SQ memanggil JalurPesan `POST /device/reset` pada tenant nomor itu (menghapus kredensial dan identitas sesi lalu membuka sesi QR baru; juga jalan saat mesin meminta `recoveryAction: "reset"` dan saat HP sudah melepas tautan). Bila tenant tidak punya perangkat (`404`), perangkat disiapkan lagi di tenant yang sama (`PUT /device`). Lalu QR atau kode pairing diminta seperti Pasang.
- **Nomor yang sama tetap dipakai**: `kode`, percakapan, kartu modul, rute, dan antrean tidak berubah. Status menjadi `menunggu_pairing` (pemakai menerima `device.status`). Jawaban: `{ nomor, mode, qr | pairing_code }`; QR dan kode tidak disimpan, dicatat log, atau diaudit.
- `perangkat_baru: true` (pilihan lanjutan, "bila Sambungkan ulang biasa tetap gagal"): Kirim SQ memilih tenant `<kode>-2`, `-3`, … yang tidak dipakai nomor lain dan belum dikenal mesin, menyiapkannya, lalu mengganti `provider_ref` nomor yang sama di akhir transaksi, persis seperti perbaikan manual 5 November. Tenant lama dibiarkan di mesin (dibersihkan operator bila perlu).
- Mesin restart (`engine_unavailable`): server mencoba lagi dua kali (jeda 1,5 dan 3 detik); layar lalu mencoba lagi sendiri tiga kali dengan hitung mundur 15 detik dan teks "Mesin WhatsApp sedang dinyalakan ulang … Jangan Nonaktifkan nomor ini", lalu tombol **Coba lagi**. Pesan galat `engine_unavailable` di admin API menjadi "Mesin WhatsApp sedang tidak tersedia, mungkin sedang dinyalakan ulang. Tunggu sekitar satu menit lalu coba lagi." dan `session_reset_required` menunjuk ke Sambungkan ulang.
- Audit `nomor.sambung_ulang` (berhasil/gagal) dengan `mode`, `perangkat_baru`, `alasan`, `status_sebelumnya`, dan `tenant_lama`/`tenant_baru` bila berganti tenant.
- Layar: kartu pemilik menampilkan **Pasang** hanya untuk `belum_dipasang`, dan **Pasang ulang** untuk tiga status di atas (namanya diubah 2026-12-02, lihat §11.1a). Dialog menjelaskan bahwa tidak ada nomor baru yang dibuat dan memperingatkan bila nomor sedang tersambung.

### 11.1a Sambungkan ulang yang benar-benar menyambungkan (2026-12-02)

`POST /devices/:kode/sambungkan` (tanpa isi), `Cache-Control: no-store`.

**Masalahnya.** Tombol **Sambungkan ulang** di §11.1 tidak menyambungkan apa pun: ia memanggil `/device/reset`, yang **menghapus kunci sesi WhatsApp** nomor itu dan meminta pindai QR baru — dan melakukannya **tanpa logout**, sehingga WhatsApp tidak pernah tahu dan perangkat tertaut tetap terdaftar di HP. Runbook mesin §4 bahkan menjanjikan sebaliknya ("memakai kunci sesi yang sudah ada; tidak perlu memindai apa pun"). Akibatnya, tiap usaha perbaikan membuang sesi yang masih sehat, menyisakan perangkat tertaut yatim di HP, dan memakan satu dari **empat** slot perangkat tertaut yang diizinkan WhatsApp. Per 2026-12-02 satu akun WhatsApp yayasan memegang tiga sesi tersimpan milik kita sekaligus, dan penghitung perangkatnya sudah mencapai `:98`.

**Perbaikannya.** Dua perbaikan dipisahkan, dengan nama yang jujur:

| Tombol | Jalur | Yang terjadi pada sesi | Perlu QR |
| --- | --- | --- | --- |
| **Sambungkan ulang** | `POST /devices/:kode/sambungkan` → mesin `POST /device/connect` | dipakai apa adanya | tidak |
| **Pasang ulang** | `POST /devices/:kode/sambung-ulang` (§11.1) → mesin `POST /device/reset` | dibuang | ya |

- Berlaku untuk nomor mesin (`jalurpesan`/`wa`) yang pernah dipasang. `belum_dipasang` → `409 belum_dipasang` (pakai **Pasang**); `nonaktif` → `422 device_inactive`; `log` → `409 pairing_not_applicable`. **Tanpa alasan**: tidak ada yang diputus atau dibuang.
- Jawaban: status langsung nomor itu, sama bentuknya dengan `GET /devices/:kode/status`. Bila mesin menjawab bahwa sesinya memang sudah tidak ada, statusnya `menunggu_pairing` dan layar menawarkan **Pasang ulang**.
- Audit `nomor.sambungkan` (berhasil/gagal) dengan `status_sebelumnya`.
- Layar: **Sambungkan ulang** hanya muncul untuk nomor berstatus `terputus` — nomor yang sedang hidup tidak perlu diperbaiki. **Pasang ulang** muncul untuk ketiga status di §11.1. Dialognya berjalan sendiri begitu dibuka dan hanya melaporkan hasilnya; tidak ada yang perlu diputuskan.

### 11.2 Nonaktifkan memperingatkan dan meminta konfirmasi

- `GET /devices/:kode/pemakaian` → `{ kartu: [nama modul], rute: [{ modul, jenis }] }`: kartu yang `nomor_device_id`-nya nomor ini dan rute ke nomor ini, pemilik termasuk.
- `POST /devices/:kode/deactivate` `{ alasan, konfirmasi?: false }`. Aturan K-3 tetap lebih dulu (`409 nomor_dipakai_modul_lain` bila modul lain memakai nomor). Bila masih ada kartu atau rute (misalnya kartu pemiliknya sendiri) dan `konfirmasi` tidak `true` → `409 konfirmasi_diperlukan` dengan `dipakai` dan pesan yang menyarankan Sambungkan ulang. Audit `nomor.nonaktif` mencatat `dipakai`.
- Layar: dialog Nonaktifkan menampilkan kartu yang dikosongkan dan rute yang berhenti, tautan **Sambungkan ulang** ("WhatsApp-nya hanya terlepas atau gagal dipindai?"), dan kotak centang "Saya paham …" yang wajib dicentang sebelum tombol Nonaktifkan aktif.

### 11.3 Satu nomor Kirim per WhatsApp

Data (migration `0015_kirim_device_nomor_hmac.sql`, aditif): kolom `kirim_devices.nomor_hmac` = HMAC lookup Kirim dari `pn:+<digit>`, sama dengan HMAC nomor di `kirim_optouts`. Diisi saat status mesin dibaca dan, untuk nomor lama (termasuk nonaktif), dari `nomor_enc` saat Hub start. Nomor utuh tidak pernah keluar ke layar; yang dibandingkan hanya HMAC. Kolom `kirim_events.provider_ref` mencatat tenant setiap event (baris lama diisi tenant nomornya saat ini, jadi cursor production tidak bergeser): nomor mesin menomori event lintas semua tenant, sehingga cursor tarik sebuah nomor adalah cursor tertinggi **dari tenant yang dipakainya sekarang**, dan nomor yang pindah tenant mulai dari 0 di tenant itu.

1. **Mencegah dari kartu.** `POST /modules/:app/nomor-baru` ditolak `409 nomor_modul_ada` (dengan daftar `nomor`) bila modul sudah memiliki nomor, nonaktif termasuk, kecuali `{ nomor_berbeda: true }`. Kartu membawa `nomor_lama[]` (nomor milik modul selain nomor kartunya). Dialog "+ Tambah WhatsApp" menaruh **Pakai nomor lama <modul>** di urutan pertama dan terpilih; **Sambungkan nomor baru** baru aktif setelah admin mencentang "WhatsApp yang akan dipindai berbeda dari …". Audit `kartu.nomor_baru` mencatat `nomor_berbeda_dari`.
2. **Pakai nomor lama.** `POST /modules/:app/pakai-nomor-lama` `{ device }`: hanya nomor milik modul itu (`422 nomor_bukan_milik_modul`). Nomor nonaktif menjadi `terputus` (`log` → `tersambung`) dengan percakapan, rute, dan tenant yang sama; kartu menautkannya lagi; layar langsung membuka Sambungkan ulang bila belum tersambung. Audit `kartu.pakai_nomor_lama`.
3. **Mendeteksi saat dipindai.** Nomor yang lebih baru, tertaut ke WhatsApp yang sama dengan nomor yang lebih dulu ada (status apa pun), dan **belum pernah menerima pesan masuk** **ditahan** (nomor yang sudah menerima pesan tidak pernah ditahan, supaya pasangan lama yang sudah berjalan tidak tiba-tiba berhenti; peringatan `nomor_sama` tetap tampil di status): event mesinnya tidak ditarik dan direktori grup/kontaknya tidak disegarkan, sehingga percakapan tidak terbelah; event menunggu di mesin. Kirim keluar tidak ditahan. `GET /devices/:kode/status` membawa `nomor_sama[]` (`kode`, `label`, `status`, `lebih_dulu`); `GET /devices` dan kartu membawa `nomor_ganda` per nomor dan `peringatan.nomor_ganda`. Dialog pemasangan dan kartu menampilkan peringatan dengan tombol **Pakai nomor yang ada**.
4. **Pakai nomor yang ada.** `POST /devices/:kode/pakai-nomor-yang-ada` `{ ke, alasan }`: `kode` = nomor ganda yang lebih baru, `ke` = nomor yang lebih dulu ada dengan HMAC sama (`409 nomor_tidak_sama` / `nomor_lebih_baru` bila tidak). Keduanya pada mesin yang sama. ~~Milik modul yang sama (`409 pemilik_berbeda`)~~: sejak 2026-11-24 pemilik berbeda diatur §17. Nomor ganda tidak boleh sudah punya percakapan, pesan, antrean, media, grup, impor, opt-out, atau foto (`409 nomor_sudah_berisi`, perlu operator). Dalam satu transaksi: event dan kartu/rute nomor ganda pindah ke `ke`, nomor ganda dihapus, `ke.provider_ref` diganti tenant nomor ganda, dan status `ke` mengikuti status nomor ganda. Event nomor ganda tetap bertanda tenantnya, jadi `ke` menarik event yang ditahan dari cursor tenant itu (0 bila belum ada), bukan dari cursor tenant lamanya. Audit `nomor.gabung_duplikat` (objek `ke`) dan `nomor.hapus_duplikat` (objek nomor ganda), nama aksi yang sama dengan perbaikan manual.
5. Perbaikan samping: kode nomor baru tidak boleh sama dengan tenant yang sudah dipegang nomor lain (setelah 5 November `spmb` memakai tenant `spmb-2`, jadi nomor baru SPMB berikutnya tidak boleh berkode `spmb-2`).

### 11.4 Uji

- Sambungkan ulang: kode, percakapan, kartu, dan rute sama sesudahnya; perubahan `provider_ref` bersamaan ditolak `409 conflict`; `/device/reset` dipanggil; 503 sekali dicoba lagi; mode kode pairing; tenant hilang disiapkan ulang; `perangkat_baru` memilih tenant bebas dan mengganti `provider_ref` saja; QR/kode tidak tersimpan.
- Nonaktifkan: `pemakaian`, `409 konfirmasi_diperlukan` tanpa konfirmasi dan tanpa perubahan/audit, berhasil dengan konfirmasi; K-3 tetap lebih dulu.
- Nomor ganda: kartu kosong menolak nomor baru tanpa `nomor_berbeda` dan tidak membuat baris; pakai nomor lama mengaktifkan nomor yang sama; nomor kedua dengan WhatsApp sama ditahan, pesan masuknya tidak masuk sebelum digabung dan masuk ke nomor lama sesudahnya walaupun nomor lama sudah mencatat cursor yang lebih tinggi di tenantnya; nomor yang sudah menerima pesan tidak ditahan; arah gabung yang salah dan nomor ganda yang sudah berisi ditolak.
- Layar: Pasang vs Sambungkan ulang per status, dialog sambung ulang (alasan wajib, peringatan tersambung, coba lagi), peringatan Nonaktifkan, Tambah dengan nomor lama di depan, peringatan nomor ganda.

### 11.5 Keputusan

| # | Topik | Status | Keputusan |
| --- | --- | --- | --- |
| K-7 | Nonaktifkan pada nomor yang dipakai kartu pemiliknya sendiri | DIPUTUSKAN (agent, permintaan sesi induk) | Boleh, setelah peringatan dan centang konfirmasi. K-3 untuk modul lain tidak berubah |
| K-8 | Nomor ganda yang sudah menyimpan percakapan atau antrean | DRAFT | Tidak digabung dari layar; operator memindahkan data dengan dry-run seperti 5 November. Alasan: memindahkan percakapan yang bentrok butuh aturan gabung riwayat yang belum ada. Batas yang diketahui: kirim keluar tidak ditahan, jadi bila kartu sudah mengirim lewat nomor ganda (nomor baru yang dibuat dengan `nomor_berbeda`), penggabungan dari layar ditolak `nomor_sudah_berisi`; status kirim nomor yang ditahan juga baru masuk setelah digabung. Karena itu pencegahan di kartu (§11.3 butir 1) adalah pengaman utamanya |
| K-9 | Tenant lama setelah `perangkat_baru` atau gabung | DRAFT | Dibiarkan di mesin; operator menghapusnya bila perlu. Kirim SQ tidak menghapus perangkat mesin otomatis |
| K-10 | Coba ulang saat mesin restart | DRAFT | Server 2× (1,5 dan 3 detik), layar 3× tiap 15 detik. Watchdog JalurPesan biasanya pulih dalam ±1 menit |

**Recovery plan:** dump database Hub sebelum migrasi (runbook rilis). Migration 0015 aditif dan berjalan dalam satu transaksi; rollback aplikasi ke rilis sebelumnya aman karena kode lama tidak membaca `nomor_hmac`. Nomor yang sedang ditahan pada rilis ini kembali ditarik normal oleh kode lama (perilaku sebelum addendum).

## 12. Addendum 2026-11-07: Ganti nomor WhatsApp dari kartu modul

**Status:** ACCEPTED (permintaan owner 2026-11-07, "kan kartu modul, bukan kartu nomor"). Keputusan agent dicatat di §12.4.

### Kejadian yang memicu (2026-11-07 12.12–12.13 WIB)

Owner ingin SPMB memakai nomor WhatsApp lain. Kartu SPMB tidak punya jalan untuk itu, jadi owner menempuh Putuskan Keluarga → Putuskan nomor SPMB (keluar dari WhatsApp) → Nonaktifkan → kartu kosong → **Pakai nomor yang sudah aktif** (satu-satunya nomor aktif: HCIS) untuk SPMB dan Keluarga. Akibatnya nomor SPMB nonaktif tanpa kartu, **Sambungkan ulang** hilang karena nomornya nonaktif, kotak masuk SPMB (yang membaca nomor `spmb`) tuli, dan kode SPMB keluar dari nomor HCIS. Ops mengembalikan `spmb` ke `terputus` (audit `nomor.aktif_lagi`) tanpa memindah kartu.

Akar masalah: layar memperlakukan pergantian WhatsApp sebagai pergantian **nomor Kirim**, padahal modul (dan kotak masuk SPMB yang memakai kode nomor tetap) membutuhkan nomor Kirim yang sama dengan WhatsApp yang berbeda. Mesin sudah bisa melakukannya lewat Sambungkan ulang (§11.1), tetapi tidak ditawarkan sebagai "ganti nomor".

### 12.1 Ganti nomor WhatsApp

- Kartu pemilik dengan nomor `jalurpesan` berstatus `terputus`, `menunggu_pairing`, atau `tersambung` menampilkan **Ganti nomor WhatsApp**.
- Bila modul lain ikut mengirim lewat nomor itu, dialog menyebutnya: mereka ikut pindah ke WhatsApp yang baru.
- Tombol itu membuka dialog Sambungkan ulang dalam mode ganti: judul "Ganti nomor WhatsApp <modul>", alasan terisi "Ganti nomor WhatsApp" (boleh diubah), penjelasan bahwa kartu, kode nomor, riwayat percakapan, rute, dan antrean tetap, peringatan bahwa WhatsApp lama dilepas, pesan ke nomor lama tidak masuk lagi, dan nomor di brosur/situs/tautan wa.me diganti sendiri. Petunjuk pindai menyebut "HP dengan nomor WhatsApp yang baru".
- API tetap `POST /devices/:kode/sambung-ulang`, dengan field tambahan `ganti_nomor?: false` yang hanya dicatat di audit `nomor.sambung_ulang` (berhasil dan gagal). Pekerjaan mesinnya sama dengan Sambungkan ulang.
- Dialog Putuskan, Nonaktifkan, dan Ubah pada nomor milik sebuah kartu menampilkan "Mau memakai nomor WhatsApp lain untuk modul ini? **Ganti nomor WhatsApp** saja: kartu, percakapan, dan rutenya tetap."
- Teks Sambungkan ulang biasa menambahkan "Memindai dari HP lain berarti mengganti nomor WhatsApp-nya."

### 12.2 Kembali ke nomor sendiri dan pindah nomor pinjaman tanpa Putuskan

- `POST /modules/:app/pakai-nomor-lama` dan `POST /modules/:app/pakai-nomor`: bila kartu sedang memakai nomor **modul lain**, nomor itu dilepas dalam transaksi yang sama (rute modul ini ke nomor itu dihapus), lalu kartu menautkan nomor tujuan. Audit `kartu.pakai_nomor_lama` / `kartu.pakai_nomor` mencatat `dilepas: <kode>`. Kartu yang memakai nomornya **sendiri** tetap ditolak `409 kartu_sudah_tersambung`, dengan pesan yang menunjuk ke Ganti nomor WhatsApp. Pada langkah yang sama, rute modul ini ke nomor lain yang bukan miliknya dan bukan nomor tujuan (misalnya sisa rute ke nomor yang dinonaktifkan) ikut dihapus; audit mencatatnya sebagai `rute_lama: [kode]`. Nomor kartu dibaca ulang dengan kunci baris (`FOR UPDATE`) di dalam transaksi, supaya penggabungan nomor ganda (§11.3 butir 4) yang berjalan bersamaan tidak meninggalkan rute ke nomor yang tidak lagi dipakai. Pesan yang sudah antre di nomor yang dilepas tetap dikirim dari nomor itu (sama dengan Putuskan, K-3).
- **Ubah** pada kartu pemakai menawarkan **Pakai nomor lama <modul>** (bila modul punya nomor) dan **Tetap memakai nomor modul lain** dengan pilihan semua nomor aktif yang bukan milik modul itu, nomor yang sedang dipakai di urutan pertama.
- ~~Di "Nomor tanpa kartu modul", nomor yang dimiliki modul yang kartunya kosong atau sedang meminjam nomor lain menampilkan "Nomor milik <modul> …" dan **Pakai lagi untuk <modul>** (`pakai-nomor-lama`); dialognya menjelaskan modul belum bisa mengirim sampai dipindai, lalu Sambungkan ulang terbuka langsung bila nomor belum tersambung.~~ Dihapus di §13; kembali ke nomor sendiri lewat **Ubah** atau **Tambah WhatsApp** di kartu modul (pilihan "Pakai nomor lama").

### 12.3 Uji

- Web: tombol Ganti nomor WhatsApp hanya pada kartu pemilik dengan status yang bisa disambung ulang; teks dialog mode ganti; petunjuk Ganti nomor di peringatan Nonaktifkan; Pakai lagi di daftar nomor tanpa kartu; Ubah kartu pemakai menawarkan nomor lama dan nomor aktif lain.
- API: kartu pemakai pindah ke nomor ketiga lalu kembali ke nomornya sendiri yang nonaktif tanpa Putuskan, rute nomor pinjaman terhapus, audit `dilepas`; kartu pemilik tetap ditolak; Sambungkan ulang dengan `ganti_nomor` mempertahankan kode, kartu, dan rute serta mencatat `ganti_nomor` di audit.

### 12.4 Keputusan

| # | Topik | Status | Keputusan |
| --- | --- | --- | --- |
| K-11 | Ganti WhatsApp sebuah modul | DIPUTUSKAN (agent, atas keluhan owner) | Memakai nomor Kirim yang sama (Sambungkan ulang), bukan nomor baru, supaya kode nomor yang dibaca modul (misalnya kotak masuk SPMB) dan riwayat percakapan tetap. Percakapan dari nomor lama dan nomor baru tercampur per kontak di nomor Kirim yang sama |
| K-12 | Nomor pinjaman saat kartu pindah | DIPUTUSKAN (agent) | Dilepas otomatis dalam satu transaksi; nomor milik sendiri tidak pernah dilepas otomatis |
| K-13 | Nomor publik modul (brosur, situs, tautan wa.me) setelah ganti | DRAFT | Diganti sendiri oleh admin modul; Kirim SQ hanya mengingatkan di dialog |

**Recovery plan:** tidak ada migration. Rollback aplikasi ke rilis sebelumnya aman: field `ganti_nomor` ditolak kode lama hanya bila layar baru masih terbuka (muat ulang halaman).

## 13. Addendum 2026-11-08: layar hanya berisi kartu modul

Owner (8 November): yang diminta adalah kartu koneksi WhatsApp per modul yang punya fitur WhatsApp, yang menunjukkan apakah fitur WhatsApp modul itu terhubung ke nomor aktif. Daftar "Nomor tanpa kartu modul" tidak pernah diminta; itu keputusan agent di versi pertama dokumen ini (§4). Nomor mana yang dipakai sebuah modul, termasuk menumpang nomor modul lain untuk pengujian, adalah pilihan admin dan tidak dianggap masalah.

- Layar Kirim hanya menampilkan kartu modul. Daftar "Nomor tanpa kartu modul", kartu nomornya, dan tombol **Pakai lagi untuk <modul>** dihapus.
- Peringatan di atas kartu (nomor terputus, nomor ganda) hanya menyebut nomor yang dipakai sebuah kartu.
- Nomor yang tidak dipegang kartu tetap ada di data dan tetap bisa dipilih lewat **Pakai nomor yang sudah aktif** (bila aktif) atau **Pakai nomor lama** (milik modul itu). API tidak berubah.

| No | Keputusan | Status | Isi |
|---|---|---|---|
| K-14 | Isi layar Kirim | DIPUTUSKAN (owner) | Kartu per modul saja; tidak ada kartu nomor |

## 14. Addendum 2026-11-08: modul memakai nomor di kartunya seperti pemiliknya

Kejadian: kartu SPMB dipindah ke nomor HCIS untuk uji (7 November). Kotak masuk CS SPMB tetap membaca nomor `spmb` yang sudah keluar dari WhatsApp, jadi tidak menerima pesan sama sekali. Pesan ke nomor HCIS (26 pesan sampai 8 November) tidak terlihat di CS SPMB, karena hanya pemilik nomor yang boleh membaca percakapan (KIRIM-001 §3.3).

Keputusan owner (opsi A): nomor yang dipakai bersama diperlakukan seperti **satu HP yang dipakai bersama**. Modul yang kartunya ada di sebuah nomor melihat semua chat di nomor itu.

- Aturan akses: modul boleh memakai nomor bila ia pemiliknya **atau** nomor itu ada di kartunya (`kirim_consumers.nomor_device_id`). Aturan ini dipakai untuk semua jalur §6 di KIRIM-IMPL-002, yaitu daftar dan isi percakapan, balas, buka percakapan, media, grup, label chat, balasan cepat, jam usaha, katalog, tindakan pesan, foto profil, dan jangan-hubungi bercakupan nomor. Modul yang hanya punya rute (tanpa kartu di nomor itu) tetap `403 not_owner`.
- Webhook: event nomor (`message.received`, `group.message.received`, `message.sent`, `message.edited`, `message.deleted`, `message.reaction`, `call.logged`) dikirim ke pemilik dan ke setiap modul aktif yang kartunya di nomor itu. `message.status` untuk pesan modul lain juga dikirim ke mereka, tanpa `ref`.
- Akses ikut kartu. Begitu kartu pindah, modul tidak bisa lagi memakai nomor lama (`403`/`404`). Sejak §15, riwayat chat nomor lama tetap bisa dibaca. Balasan yang sudah lolos pemeriksaan tepat saat kartu dipindah masih bisa masuk antrean (jendela sangat singkat, diterima).
- Event hanya dikirim ke modul yang juga lolos `requireConsumer`: aktif, dan aplikasinya di registry aktif dan boleh memakai WhatsApp.
- Sebelum rilis, kartu yang menunjuk nomor milik modul lain diperiksa di production: migrasi 0013 dan pemindahan pemilik bisa meninggalkan kartu seperti itu, dan sejak §14 kartu itu berarti akses baca.
- Balasan petugas dari modul pemakai tercatat atas nama modul itu. Modul lain di nomor yang sama melihatnya dari `message.status` dan daftar pesan, tidak dari `message.sent`.
- SPMB membaca nomor kartunya dari `GET /internal/kirim/sambungan` setiap menit (`KIRIM_DEVICE_SPMB` hanya nilai awal). Kotak masuk, notifikasi, kode, dan jangan-hubungi mengikuti nomor itu. Sejak §15, sinkron WhatsApp Business juga berjalan di nomor mana pun. Event dari nomor lain membuat SPMB membaca kartunya lagi sebelum dibuang, supaya event pertama setelah kartu pindah tidak hilang; selama kartu belum pernah terbaca, event itu dijawab 5xx agar Kirim SQ mengirim ulang. Saat kartu pindah, semua jangan-hubungi dikirim ulang ke nomor yang baru.

| No | Keputusan | Status | Isi |
|---|---|---|---|
| K-15 | Siapa melihat chat di nomor bersama | DIPUTUSKAN (owner, opsi A) | Semua modul yang kartunya di nomor itu melihat semua chat nomor itu |
| K-16 | Sinkron WhatsApp Business saat SPMB menumpang | DIGANTI §15 (G-1, G-6) | Tidak berjalan. Id balasan cepat dan label milik HP masing-masing, jadi menyinkronkan ke HP lain bisa menggandakan atau menimpa |
| K-17 | Jangan-hubungi dari modul pemakai | DRAFT | Berlaku di nomor yang dipakai, sehingga juga menahan pesan modul lain lewat nomor itu ke kontak tersebut. Persetujuan penerima lebih penting daripada pemisahan modul |
| K-18 | Chat masuk saat SPMB menumpang nomor modul lain | DIGANTI §15 (G-1) | Tampil di kotak masuk CS SPMB, tetapi tidak menjadi peminat baru dan tidak mendapat sapaan atau balasan di luar jam otomatis. Kontak nomor itu bukan kontak SPMB |
| K-19 | Chat dari nomor yang sudah tidak dipakai SPMB | DIGANTI §15 (G-4) | Tetap tampil sebagai riwayat dan bisa dibaca. Membalas ditolak (`OLD_NUMBER`) karena akan keluar lewat HP yang bukan milik SPMB lagi atau tidak tersambung. Petugas memulai chat baru ke kontak itu. Ganti nomor WhatsApp pada kode yang sama (§12) tidak terkena |

## 15. Addendum 2026-11-08: aturan ganti nomor, netral nomor

Koreksi owner: sistem tidak perlu tahu apakah sebuah nomor "nomor SPMB" atau nomor modul lain. Semua nomor diperlakukan sama, dan yang diatur adalah aturan saat nomor diganti. Untuk data aplikasi, polanya mengikuti WhatsApp saat ganti nomor: chat dan datanya tetap ada, lalu dilanjutkan dari nomor yang baru.

**Aturan**

| No | Aturan |
|---|---|
| G-1 | Kartu modul satu-satunya penentu. Modul mengirim, menerima, dan menyinkronkan hanya lewat nomor di kartunya sekarang, dan berperilaku sama di nomor mana pun: peminat baru, sapaan, balasan di luar jam, balasan cepat, label, jam di profil, dan jangan-hubungi. Modul tidak membaca `peran` dari `/sambungan` untuk menentukan perilaku. |
| G-2 | Ada dua cara mengganti nomor, dan hasilnya sama. Pertama, **Ganti nomor WhatsApp**: HP atau nomor baru dipasang pada kode yang sama (§12). Kedua, **pindah kartu**: kartu modul diarahkan ke nomor lain. Modul mengikuti perubahan itu dalam satu menit, dan juga saat dinyalakan ulang. |
| G-3 | Data aplikasi ikut modul, bukan ikut nomor. Peminat, pemegang chat, status, catatan internal, label, pesan terjadwal, pengaturan pribadi petugas, dan jejak penanganan tidak hilang dan tidak berubah karena ganti nomor. |
| G-4 | Riwayat pesan nomor lama tetap bisa dibaca modul. Hub mencatat setiap nomor yang pernah ada di kartu modul (`kirim_kartu_riwayat`) dan memberi akses **baca saja** ke percakapan, pesan, media, dan fotonya, terbatas pada pesan dan media yang masuk sebelum kartu meninggalkan nomor itu (`sampai`). Mengirim, membuka chat, dan menerima event tetap hanya lewat nomor di kartu sekarang. |
| G-5 | Satu kontak satu chat. Chat kontak di nomor lama dilanjutkan ke chat kontak itu di nomor baru, dan riwayat nomor lama tampil di bawah pesan nomor baru. Penggabungan terjadi saat (a) petugas membalas chat lama, sehingga pesan keluar dari nomor baru; (b) kontak menulis ke nomor baru; atau (c) kartu pindah, ketika chat yang sudah ada di nomor baru ditarik otomatis. Alamat chat lama tetap membuka chat yang sama. |
| G-6 | Isi HP bukan data aplikasi. Id balasan cepat dan label WhatsApp Business milik satu HP, jadi tautannya dicatat per nomor (`<kode>:<id>`). Di HP nomor baru, balasan cepat aplikasi dipasang sebagai balasan baru. Balasan cepat yang ada di HP nomor baru ikut masuk ke aplikasi, karena nomor yang dipakai bersama diperlakukan sebagai satu HP (K-15). |
| G-7 | Jangan-hubungi dikirim ulang ke nomor baru (§14). |
| G-8 | Kontak yang hanya dikenal lewat LID WhatsApp, tanpa nomor telepon, tidak bisa dilanjutkan otomatis. Balasan ditolak dengan `NO_NUMBER`, dan petugas memulai chat baru. Pesan terjadwal ke kontak seperti itu dibatalkan dengan alasan yang sama. |
| G-9 | Pesan yang masuk ke nomor lama setelah kartu pindah tidak masuk ke modul, kecuali kartu kembali ke nomor itu. Pesannya tetap tersimpan di Hub. |

**Pelaksanaan**

- Hub (migrasi 0017): `kirim_kartu_riwayat` diisi pemicu setiap kali `nomor_device_id` berubah, dan diisi awal dari kartu yang ada. Akses baca memakai `readsNumberSql`; akses lain tetap memakai `usesNumberSql` (§14).
- SPMB (migrasi 0036): kolom `wa_conversations.contact_hmac`, tabel `wa_conversation_previous`, dan kunci asing ke `wa_conversations` diubah menjadi `ON UPDATE CASCADE`. Melanjutkan chat dilakukan dalam satu transaksi: baris diganti nama, atau digabung ke baris yang sudah ada di nomor baru (pengaturan dan label yang bentrok memakai milik chat baru). Tautan peminat ikut pindah. Setiap kelanjutan dicatat sebagai audit `wa.conversation_continued`.
- `inbox:backfill` berjalan otomatis saat kartu pindah dan saat SPMB mulai. Perintah ini menarik chat nomor kartu, menggabungkan kontak yang sama, dan melengkapi `contact_hmac` chat lama dari Hub. Menjalankannya lagi tidak mengubah apa pun.
- Review independen: penerusan pesan juga dilanjutkan dari nomor sekarang; pemeriksaan unit dan pemegang diulang pada chat hasil gabungan; `contact_hmac` diambil dari Kirim SQ, tidak dari nomor peminat yang bisa diubah; dan sebuah chat yang digabung hanya membawa status menunggu dari chat lama bila belum ada balasan sesudahnya. Saat kontak yang sama punya chat di dua unit, catatan dan label chat lama ikut ke unit chat yang sekarang (DRAFT: satu kontak satu chat lebih diutamakan).
- Keterbatasan: pada Ganti nomor WhatsApp di kode yang sama (G-2, cara pertama), tautan balasan cepat di HP lama masih dianggap milik HP baru. Penanganannya menunggu Hub memberi tanda HP per kode.

## 16. Addendum 2026-11-23: Hapus dan Sambungkan ke nomor yang ada di kartu nomor aplikasi luar

**Status:** ACCEPTED (permintaan owner 2026-11-23, di bawah aturan owner 2026-10-26/27). Keputusan agent dicatat di §16.3.

Owner: kartu tambahan (nomor aplikasi luar) perlu opsi **Hapus** kalau nomornya tidak terkoneksi, dan opsi **Sambungkan ke nomor yang ada** — "perlakukan kaya kartu aplikasi": saat nomor yang dipindai ternyata WhatsApp yang sudah ada di Kirim, nomor baru malah terbaca sebagai nomor ganda dan menyangkut tanpa jalan keluar di kartunya.

### 16.1 Hapus nomor aplikasi luar

- `POST /gerbang/nomor/:kode/hapus`: menghapus satu nomor aplikasi luar beserta kunci API dan rutenya. Kartunya hilang dari layar. Hanya nomor **tanpa sesi WhatsApp hidup** yang boleh dihapus: nomor tanpa mesin (`provider = log`), atau yang berstatus `belum_dipasang`, `terputus`, atau `nonaktif`. Nomor `tersambung`/`menunggu_pairing` ditolak `409 nomor_tersambung` (Putuskan dulu). Nomor yang sudah punya percakapan, antrean, atau data lain milik sendiri ditolak `409 nomor_sudah_berisi` (butuh operator, sama seperti batas gabung §11.3). Nomor yang masih dipakai aplikasi lain (rute/kartu konsumen lain) ditolak `409 nomor_dipakai_modul_lain`. Milik pemakai `aplikasi-luar` saja; bukan nomor di kartu itu → `404`. Audit `gerbang.nomor_hapus` (`status`, `provider`).
- Perangkat di mesin **tidak** dihapus otomatis (konsisten dengan K-9): operator menghapusnya bila perlu.
- Kartu: tombol **Hapus** muncul saat nomor tidak terkoneksi (termasuk kartu nonaktif), dengan konfirmasi "tidak bisa dibatalkan".

### 16.2 Sambungkan ke nomor yang ada (nomor ganda)

- Deteksi nomor ganda (§11.3) sudah berlaku untuk nomor aplikasi luar (`nomor_ganda` dibawa kartunya), tetapi kartunya belum menampilkan jalan keluar. Kini kartu nomor luar menampilkan peringatan nomor ganda dengan tombol **Sambungkan ke nomor yang ada**, memanggil `POST /devices/:kode/pakai-nomor-yang-ada` yang sudah ada (§11.3 butir 4). Kedua nomor milik pemakai `aplikasi-luar` yang sama, jadi syarat `pemilik_berbeda` terpenuhi.
- Perbaikan: `pakai-nomor-yang-ada` kini menghapus kunci API nomor ganda (yang lebih baru) dalam transaksi gabung. Kunci terikat ke nomor lewat `kirim_api_keys.device_id` **tanpa** `ON DELETE CASCADE`, jadi tanpa ini penggabungan nomor luar akan gagal `23503`. Nomor yang lebih dulu ada (`ke`) tetap memakai kuncinya sendiri. Audit `nomor.hapus_duplikat` menambah `kunci_dihapus` bila ada.

### 16.3 Keputusan

| Kode | Keputusan | Status | Alasan |
| --- | --- | --- | --- |
| L-1 | "Sambungkan ke nomor yang ada" = penggabungan nomor ganda (§11.3) yang ditampilkan di kartu nomor luar, bukan berbagi satu WhatsApp antar dua kunci/kartu | DRAFT | Identitas kartu nomor luar = satu device (kode). Dua kartu berbagi satu device/WhatsApp butuh beberapa kunci per device dan memecah identitas `kode` di seluruh layar (kunci, Ubah, Putuskan, Hapus jadi ambigu). Bila owner memang ingin dua integrasi luar memakai satu nomor WhatsApp, itu perubahan model tersendiri dan ditinjau terpisah |
| L-2 | Hapus hanya untuk nomor tanpa sesi hidup, dan tanpa data sendiri | — | Nomor `tersambung` dilepas dulu lewat Putuskan; data/percakapan butuh operator (sama dengan batas gabung K-8) |

## 17. Addendum 2026-11-24: Pakai nomor yang ada lintas aplikasi, dan alamat API publik

**Status:** ACCEPTED (permintaan owner 2026-11-24, di bawah aturan owner 2026-10-26/27). Keputusan agent dicatat di §17.5 sebagai DRAFT.

Kejadian production 2026-11-24: nomor aplikasi luar **Google App Script** (`luar`) dipindai ke WhatsApp yang sama dengan **Nomor HCIS** (`hcis`, milik HCIS, dipakai juga Karir, Keluarga, SPMB). Nomor itu memang yang ingin dipakai untuk pengiriman payroll dari Google Apps Script. Dialog "Pakai Nomor HCIS?" muncul, tetapi tombolnya gagal `409 pemilik_berbeda` ("Nomor HCIS milik aplikasi lain…"), padahal pemilik berbeda adalah keadaan yang memang ingin diselesaikan. Di saat yang sama Google Apps Script memanggil `POST https://kirim.sabilulquran.or.id/api/v1/messages` dan mendapat `404 Route POST:/v1/messages not found`: edge meneruskan `/api/*` tanpa `/api` ke Hub, tetapi Hub belum punya route `/v1/*` (alamat itu masih "rancangan" di dokumentasi).

### 17.1 Akar masalah

- `pakai-nomor-yang-ada` (§11.3 butir 4) hanya mendukung dua nomor milik pemakai yang sama. Pemilik berbeda ditolak, dan tidak ada aturan siapa memiliki apa sesudahnya. Untuk nomor aplikasi luar, sekadar menghapus syarat itu akan memutus aplikasinya: kunci API melekat pada nomor (`kirim_api_keys.device_id`) dan gabung lama **menghapus** kunci nomor ganda (§16.2).
- Gabung lama selalu memindahkan sesi nomor ganda ke nomor lama. Bila nomor lama masih tersambung (seperti `hcis`), sesi lamanya tertinggal hidup di mesin tanpa baris nomor: dua sesi untuk satu WhatsApp.
- Route publik `/v1/*` belum didaftarkan.

### 17.2 Aturan transfer

`POST /devices/:kode/pakai-nomor-yang-ada` `{ ke, alasan }` (syarat §11.3 tetap: WhatsApp sama, `ke` lebih dulu ada, mesin sama, nomor ganda belum berisi data):

1. **Satu pemilik.** `ke` tetap milik pemiliknya. Pemilik nomor ganda menjadi **pemakai** `ke` (§14): mendapat rute `notifikasi` (hak yang dulu ia punya karena memiliki nomor ganda), ditambah rute yang ia punya di nomor ganda. Kartu yang menunjuk nomor ganda pindah menunjuk `ke` dengan rute `notifikasi`.
2. **Nomor aplikasi luar membawa kuncinya.** Bila nomor ganda milik kartu Aplikasi luar dan `ke` milik aplikasi lain: kunci API (aktif dan riwayatnya) pindah ke `ke` dengan `nama_aplikasi` = label nomor ganda, webhook nomor ganda pindah ke `ke` (rahasia disegel ulang untuk baris barunya), dan antrean webhook-nya ikut. Aplikasi luar tidak mengubah apa pun. `ke` hanya boleh memegang satu kunci luar (`409 nomor_sudah_berkunci`, indeks unik kunci aktif per nomor). Nomor aplikasi tidak pernah digabung ke nomor aplikasi luar (`409 pemilik_berbeda`), konsisten dengan `pemilik_terkunci`.
3. **Satu sesi.** Bila `ke` `tersambung`, sesinya tetap dipakai dan sesi nomor ganda dikeluarkan dari WhatsApp (`logout`) **sebelum** langkah basis data; pesan nomor ganda sudah diterima `ke` karena tertaut ke WhatsApp yang sama. Bila `ke` tidak tersambung, sesi nomor ganda pindah ke `ke` dan pesan yang ditahan ditarik dari tenantnya (perilaku 2026-11-05).
4. **Atomik.** Semua perubahan basis data dalam satu transaksi dengan kunci baris kedua nomor dan pemeriksaan ulang di dalamnya; kegagalan mana pun membatalkan semuanya. Langkah mesin (logout) berjalan sesudah pemeriksaan dan sebelum transaksi, idempoten, sehingga percobaan ulang aman. Gagal logout → tidak ada yang berubah, audit `hasil = gagal`.
5. **Klik ganda.** Panggilan kedua untuk pasangan yang sudah digabung menjawab `200` dengan `ke` tanpa perubahan atau audit baru.
6. **Review independen 2026-11-24 (diperbaiki sebelum merge).** (a) Kunci di nomor milik aplikasi lain tidak boleh membuat opt-out `cakupan: device` (D-5: hanya pemilik nomor; jika boleh, kiriman HCIS/Karir/Keluarga/SPMB ke kontak itu ikut berhenti) → `403 not_owner`; opt-out `cakupan: consumer` tetap boleh. (b) Kunci ikut **pemegangnya**, bukan pemilik nomor ganda: kunci luar yang sudah menumpang di nomor modul ikut pindah juga; hanya antara dua nomor milik kartu Aplikasi luar sendiri kunci nomor ganda dibuang (§16.2). (c) Logout sesi ganda diaudit sendiri (`nomor.lepas_sesi_ganda`, di luar transaksi) agar tercatat walau gabung gagal. (d) Bila `ke` tersambung lagi di antara pemeriksaan dan kunci baris pada jalur `pindah` → `409 conflict`, coba lagi. (e) Nama tenant yang ditinggalkan di mesin (gabung, Hapus nomor luar, atau tenant di `kirim_events`) tidak pernah diberikan ke nomor baru (`freeIdentifier`), sehingga sisa event-nya tidak bisa masuk ke nomor lain; audit `gerbang.nomor_hapus` kini mencatat `tenant`.
7. **Audit.** `nomor.gabung_duplikat` (objek `ke`): `dari`, `sesi` (`tetap`/`pindah`), `tenant_dilepas` atau `tenant_lama`/`tenant_baru`, `pemilik_tetap`/`pemakai_baru` bila pemilik berbeda, `kunci_pindah` (awalan), `alasan`, aktor manusia. `nomor.hapus_duplikat` tetap.

### 17.3 Kartu

- Kartu Aplikasi luar kini juga menampilkan nomor aplikasi lain yang dipakainya dengan kunci (`peran: "pemakai"`, `nama_aplikasi`), mis. **Google App Script · memakai Nomor HCIS**: status dan nomor tersamar nomor itu, kunci API (lihat, salin, putar ulang, cabut), antrean milik aplikasi luar itu saja, Dokumentasi API, dan **Hapus**. Tanpa Pasang, Sambungkan ulang, Ubah, atau Putuskan: sesi WhatsApp milik kartu pemiliknya. Dengan begitu tidak ada kunci hidup yang tidak bisa diputar atau dicabut dari layar (temuan review 2026-11-17).
- **Hapus** pada kartu pemakai = **lepas** (`POST /gerbang/nomor/:kode/hapus`): kunci dicabut (riwayat tetap), rute dan webhook aplikasi luar di nomor itu dihapus, nomor dan sesinya tidak tersentuh. Audit `gerbang.nomor_lepas`.
- Kartu pemilik menyebut pemakai luar dengan namanya ("dipakai juga oleh Google App Script"), bukan nama teknis `aplikasi-luar`. Putuskan nomor pemilik tetap ditolak selama aplikasi luar memakainya (K-3).
- Dialog "Pakai <nomor>?" menjelaskan apa yang benar-benar terjadi: sesi mana yang tetap, siapa pemiliknya, bahwa aplikasi luar tetap memakai kunci yang sama dan kartunya tetap ada. Kalimat lama "kartu … dihapus" tidak lagi benar untuk nomor aplikasi luar.

### 17.4 Alamat API publik

- `https://kirim.sabilulquran.or.id/api/v1/*` → edge memotong `/api` → Hub `/v1/*` (tanpa perubahan edge; `/api/internal/*` tetap `404`). Route: `GET /v1/sambungan`, `PUT /v1/sambungan/webhook`, `POST /v1/messages`, `GET /v1/messages/:id`, `POST`/`DELETE /v1/optouts`, `POST /v1/media`.
- **Hanya kunci API `krm_…`.** Tanpa header, token Keycloak, atau kunci tak dikenal/dicabut → `401 unauthenticated` (bukan `404`). API modul (token Keycloak) dan percakapan/grup tetap loopback.
- Handler, service, dan antrean sama dengan `/internal/kirim/*`: validasi payload, `Idempotency-Key` per nomor, rute, opt-out, kuota harian gerbang, jam kirim dan laju per nomor, audit. Tidak ada pembatas laju per permintaan tambahan; kunci 24 bita acak tidak bisa ditebak, dan kuota harian membatasi volume.

### 17.5 Keputusan

| Kode | Keputusan | Status | Alasan |
| --- | --- | --- | --- |
| T-1 | Pemilik berbeda: `ke` tetap milik pemiliknya, pemilik nomor ganda menjadi pemakai | DRAFT | Satu pemilik aktif; nomor yang sudah dipakai banyak aplikasi (HCIS) tidak berpindah tangan diam-diam |
| T-2 | Kunci luar ikut pindah, bukan diputar | DRAFT | Aplikasi luar yang sudah berjalan tidak perlu diubah; pemutaran tetap tersedia dari kartunya |
| T-3 | `ke` tersambung → sesinya tetap, sesi nomor ganda di-logout lebih dulu | DRAFT | Sesi yang dipakai banyak aplikasi tidak diganti; tidak ada sesi yatim di mesin. Logout lebih dulu agar kegagalan bisa diulang dari layar |
| T-4 | Satu kunci luar per nomor | DRAFT | Indeks unik yang ada; owner 2026-11-23 tidak memerlukan dua integrasi luar di satu nomor ("tinggal bikin API") |
| T-5 | `/v1` hanya untuk kunci API | DRAFT | Token mesin modul tidak perlu dan tidak boleh lewat internet |

**Recovery plan:** tanpa migration. Rollback aplikasi ke rilis sebelumnya aman untuk kiriman: kode lama mengabaikan `nama_aplikasi` dan rute pemakai, dan kunci yang sudah dipindah tetap bekerja (otentikasi lewat `device_id` kunci). Batasnya: di kode lama kunci di nomor milik aplikasi lain tidak tampil di kartu mana pun, jadi pencabutannya lewat operator. Data hasil gabung tidak dikembalikan otomatis; dump database sebelum rilis tersedia.

## Riwayat

| Tanggal | Perubahan |
| --- | --- |
| 2026-11-03 | Versi pertama atas permintaan owner; mockup dibagikan ke owner |
| 2026-11-03 | Review independen: token service account wajib, client mengikuti registry, kartu kosong saat nomor nonaktif, path webhook mandiri dibatasi |
| 2026-11-05 | §11: Sambungkan ulang, konfirmasi Nonaktifkan, satu nomor per WhatsApp (kejadian SPMB 5 November) |
| 2026-11-05 | Review independen §11: cursor event per tenant (`kirim_events.provider_ref`), penahanan hanya untuk nomor tanpa pesan masuk, cek `provider_ref` bersamaan di Sambungkan ulang, batas gabung dicatat di K-8 |
| 2026-11-07 | §12: Ganti nomor WhatsApp dari kartu modul, kembali ke nomor sendiri dan pindah nomor pinjaman tanpa Putuskan (kejadian SPMB 7 November) |
| 2026-11-07 | Review independen §12: kunci baris kartu, hapus sisa rute ke nomor lain (`rute_lama`), sebut modul yang ikut pindah saat ganti nomor, teks Pakai lagi sesuai status nomor |
| 2026-11-08 | §13: daftar "Nomor tanpa kartu modul" dihapus atas koreksi owner; layar hanya kartu modul |
| 2026-11-08 | §14: modul memakai nomor di kartunya seperti pemiliknya (opsi A owner); event nomor ke semua modul di nomor itu |
| 2026-11-08 | §15: aturan ganti nomor yang netral nomor; data aplikasi ikut modul, riwayat nomor lama tetap terbaca, satu kontak satu chat; K-16, K-18, K-19 diganti |
| 2026-11-16 | K-2 dari GUI: Pusat Admin mengisi `whatsapp_capable`, `machine_client_id`, dan jenis aplikasi (`modul`/`luar`, migration `0022_applications_kind.sql`); aplikasi luar mendapat kartu dengan aturan modul (amandemen ADR-0011 2026-11-16, panduan `docs/kirim/panduan-api-gateway-aplikasi-luar.md`) |
| 2026-11-17 | Kartu per aplikasi luar (baris 2026-11-16) dibatalkan owner. Gantinya satu kartu generik **Aplikasi luar** milik pemakai `aplikasi-luar` dengan beberapa nomor, kunci API `krm_…` milik tiap nomor, dibuat bersama nomornya, tampil di pop-up untuk disalin, bisa diputar ulang dan dicabut tanpa memutus WhatsApp, tanpa nama aplikasi (`kirim_api_keys`, migration 0023 dan 0024; koreksi owner 2026-11-17), webhook per nomor, dan dokumentasi publik `/dokumentasi-api`. §13 dan §15 tetap: tidak ada kartu nomor, tidak ada logika nomor siapa. Amandemen ADR-0011 2026-11-17 |
| 2026-11-24 | §17: **Pakai nomor yang ada lintas aplikasi** (kejadian Google App Script ↔ Nomor HCIS): pemilik `ke` tetap, pemilik nomor ganda menjadi pemakai; kunci dan webhook nomor luar ikut pindah; sesi `ke` yang tersambung dipertahankan dan sesi ganda di-logout; klik ganda idempoten; kartu pemakai luar dengan Hapus = lepas. Alamat publik `/api/v1/*` aktif untuk kunci API |
| 2026-11-23 | §16: kartu nomor aplikasi luar mendapat **Hapus** (nomor tanpa sesi hidup, `POST /gerbang/nomor/:kode/hapus`) dan **Sambungkan ke nomor yang ada** (penggabungan nomor ganda §11.3 ditampilkan di kartu); `pakai-nomor-yang-ada` menghapus kunci API nomor ganda agar gabung nomor luar tidak gagal `23503` |
| 2026-11-17 | Bentuk kartu aplikasi luar diubah owner: **bukan satu kartu gabungan berisi daftar nomor**. Satu ubin **Tambah nomor** (isinya hanya itu), lalu **tiap nomor luar menjadi kartu sendiri** sejajar dan sebentuk dengan kartu aplikasi (status, nomor tersamar, antrean, jam kirim dan laju, aksi yang setara). Manajemen kunci API pindah ke kartu nomor itu sebagai pop-up, bersama tautan `/dokumentasi-api`. Tombol "Kelola nomor dan kunci" dan kartu gabungannya dihapus. `/modules` membawa ringkasan kunci tiap nomor (awalan, dibuat, terakhir dipakai) tetapi **tidak pernah nilai kuncinya**, yang hanya dibaca sekali di pop-up nomor itu. §13 dan §15 tetap: aplikasi tidak punya kartu nomor; yang dapat kartu per nomor hanya nomor aplikasi luar. Baris `luar` yang kosong dihapus dari production. Kartu nomor luar memberi tombol **Ubah**, maka pemilik nomor aplikasi luar dikunci: `PATCH /devices/{kode}` menolak memindahkan nomor keluar dari pemakai `aplikasi-luar` atau masuk ke sana (`409 pemilik_terkunci`), karena kuncinya terikat ke nomor tetapi diperiksa terhadap pemakai itu, sehingga nomor yang berpindah akan tetap mengirim dengan kunci yang tidak bisa dicabut dari layar mana pun. Nomor tanpa mesin (`provider = log`) tidak diberi tombol Pasang, Sambungkan ulang, atau Putuskan |
