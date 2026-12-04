# KIRIM-IMPL-005 — Mesin WhatsApp internal Kirim SQ (`kirim-wa`) dan pemensiunan JalurPesan

**Status:** DRAFT → **dibangun** di repository (branch `feat/kirim-engine-wa`, 2026-11-17). Dijalankan di bawah aturan owner 2026-10-26/27 ("jalan terus, keputusan teknis diambil agent dan dilaporkan"). Nilai bertanda `DRAFT` boleh diubah owner lewat konfigurasi, tanpa migrasi.
**Produk:** SQ Hub — aplikasi `kirim` (Kirim SQ) + proses baru `kirim-wa`
**Owner produk:** Kepala HCM (`kirim_admin`)
**Tanggal:** 2026-11-17
**Depends on:**
- [ADR-0011](../architecture/adr/0011-kirim-sq-shared-whatsapp-capability.md) beserta **amandemen 2026-11-17** di dokumen yang sama (mesin internal sebagai proses worker; mencabut "No Baileys inside SQ Core")
- [KIRIM-IMPL-001](KIRIM-IMPL-001-r1-nomor-dan-kirim.md) §3.2 (kontrak penyedia internal), [KIRIM-IMPL-002](KIRIM-IMPL-002-r2-api-percakapan.md) §5.3, §6, §10.3, [KIRIM-IMPL-003](KIRIM-IMPL-003-kartu-modul.md) §11, [KIRIM-IMPL-004](KIRIM-IMPL-004-k3-2-aksi-pesan-panggilan-grup.md) §3, §6, §9, §11, §17
- Kontrak mesin JalurPesan (platform API `/api/v1/platform/tenants/:tenant/*`), yang **tetap menjadi kontrak** mesin internal

**Pemakai pertama:** nomor `luar` ("Aplikasi luar 2", dipakai Samijaya). Urutan cutover di §9.

---

## 1. Tujuan

Kirim SQ hari ini adalah gerbang: kunci API, kartu, antrean, jam kirim, daftar jangan hubungi, status, audit, dokumentasi. Mesin WhatsApp sebenarnya adalah **JalurPesan**, proses terpisah di Mi8 (web 3400, API 3401) yang menjalankan Baileys. JalurPesan memakai ±388 MB RSS (API 335 MB + web 53 MB) pada host dengan MemAvailable ±1,0 GB, membawa SQLite 261 MB + WAL 84 MB, UI admin, updater, backup, dan dasbor yang tidak dipakai Yayasan.

Spesifikasi ini memindahkan **lapisan WhatsApp saja** ke dalam rilis SQ Hub, sebagai **proses worker terpisah** bernama `kirim-wa`, lalu memensiunkan JalurPesan.

Yang **tidak** berubah:

1. Kontrak pemanggil API (`/internal/kirim/*`, kunci `krm_…`, dokumentasi publik). Tidak ada perubahan bagi Samijaya, SPMB, HCIS, Karir, Keluarga.
2. Antarmuka penyedia `apps/api/src/modules/kirim/providers/types.ts`. Mesin internal adalah **penyedia ketiga**, bukan pembongkaran Kirim SQ.
3. Riwayat percakapan di PostgreSQL (`kirim_*`). Tidak ada data yang dipindahkan atau dihapus.

---

## 2. Keputusan: worker terpisah, bukan di dalam proses API

Baileys adalah pustaka jaringan dengan state kriptografis dan parser protokol pihak ketiga. Kegagalan di sana (OOM, `uncaughtException` di stream WebSocket, loop libsignal) tidak boleh menjatuhkan SQ Hub, yang juga melayani Akun SQ, Portal Organ, Kerja SQ, Sekretariat SQ, dan Admin SQ.

**Keputusan:**

- Mesin internal berjalan sebagai proses Node tersendiri, `kirim-wa`, di dalam rilis SQ Hub (`apps/kirim-wa`). Satu proses untuk **semua** nomor; satu sesi WhatsApp ≈ 1 soket Baileys di heap yang sama.
- Proses API Hub tidak pernah meng-`import` Baileys. Ketergantungan `@whiskeysockets/baileys` hanya ada di `apps/kirim-wa/package.json`.
- Hub berbicara ke worker lewat **loopback TCP `127.0.0.1:3310`** dengan `Authorization: Bearer <KIRIM_WA_PLATFORM_KEY>`, memakai **kontrak platform yang sama persis dengan JalurPesan**. Alasan memilih TCP loopback, bukan unix socket: adaptor `jalurpesan.ts` yang sudah terbukti memakai `fetch(url)` global; unix socket menuntut dispatcher undici khusus di setiap pemanggilan, termasuk unggah multipart dan unduh stream. Soket hanya mendengar di `127.0.0.1`, tidak pernah dirutekan di edge (§12). Portnya 3310, bukan 3307: di Mi8, MariaDB milik stack WordPress sudah memakai 3307, dan ia menjawab sambungan TCP tanpa bicara HTTP — sehingga probe kesehatan di sana terlihat seperti "tidak ada yang jalan", bukan "sudah dipakai". Port bebas dipastikan dari daftar soket yang mendengar (`/proc/net/tcp`), bukan dari probe HTTP.
- Worker mati → Hub melihat `engine_unavailable`, antrean menahan pesan dan mencoba lagi; tidak ada pesan hilang. Watchdog konsol `server.samijaya.online` menyalakan ulang worker dalam ±2 menit, sama seperti layanan lain (§14).

**Batas memori.** Worker dijalankan dengan `--max-old-space-size=320` (`DRAFT`). Empat nomor pada JalurPesan hari ini memakai 335 MB termasuk SQLite, UI, dan updater yang tidak ikut pindah. Bila RSS worker melewati 400 MB dengan empat nomor tersambung, cutover dihentikan dan dilaporkan (§10).

---

## 3. Yang dipindahkan dari JalurPesan

Berkas berikut dipindahkan ke `apps/kirim-wa/src/` dengan perubahan sekecil mungkin (nama impor, logger, tanpa SQLite):

| Asal (JalurPesan `server/src/`) | Baris | Tujuan |
| --- | --- | --- |
| `whatsapp/service.ts` | 2496 | `wa/service.ts` — soket Baileys satu nomor: QR, kode pairing, reconnect, logout, kirim teks/media, terima, read receipt, aksi pesan, grup, bisnis, katalog, balasan cepat, label, riwayat |
| `whatsapp/device-manager.ts` | 930 | `wa/device-manager.ts` — pemilik semua soket, batas jumlah nomor aktif, pemulihan saat start |
| `whatsapp/message-changes.ts` | 461 | `wa/message-changes.ts` — normalisasi edit/hapus/reaksi dan agregator log panggilan |
| `whatsapp/native-read-service-factory.ts` | 231 | `wa/native-read-service-factory.ts` — read receipt dari HP sendiri dan pesan terkirim dari perangkat tertaut |
| `whatsapp/libsignal-console-redaction.ts` | 45 | `wa/libsignal-console-redaction.ts` — redaksi log libsignal (nomor tidak pernah masuk log) |
| `services/message-sender.ts` | 688 | `store/sender.ts` — idempotensi kirim, pending/stored result, galat idempotency |
| `services/media-service.ts` | 216 | `store/media.ts` |
| `services/history-import.ts` | 197 | `store/history.ts` |
| `services/send-safety.ts` | 104 | `wa/send-safety.ts` (tanpa perubahan) |
| `services/conversation-read-receipts.ts` | 100 | diserap ke `routes/read-receipts.ts` |
| `services/linked-device-sent.ts` | 66 | `store/linked-device-sent.ts` |
| `media/types.ts`, `conversations/identity.ts` | 61 + 147 | `wa/media-types.ts`, `wa/identity.ts` |

**Pustaka.** `@whiskeysockets/baileys` dipin **persis `7.0.0-rc14`** (tanpa `^`). Versi ini adalah `latest` di npm sejak 29 Juli 2026; 7.0.0 final belum ada. Pengelola berencana melepas libsignal karena lisensi GPLv3, sehingga rilis berikutnya dapat mengubah API dan lisensi. Kenaikan versi adalah keputusan tersendiri dengan uji ulang pairing.

**Yang tidak dipindahkan:** UI web JalurPesan, dasbor admin, updater, backup internal, kunci API per-device JalurPesan, multi-platform/tenant (worker hanya melayani satu platform: SQ Hub), dan SQLite 261 MB. Riwayat percakapan Yayasan sudah ada di PostgreSQL Hub.

---

## 4. Penyimpanan state

### 4.1 Auth state Baileys (di disk)

- Akar: `KIRIM_WA_AUTH_ROOT`, production `/srv/sq-hub/shared/kirim-wa/auth`, mode `0700`, pemilik `sqhub`.
- Satu folder per nomor, **dinamai kode nomor Kirim** (`kirim_devices.kode`, pola `^[a-z][a-z0-9-]{1,30}$`): `…/auth/<kode>/`. Isinya format `useMultiFileAuthState` bawaan Baileys (`creds.json`, `pre-key-*.json`, `session-*.json`, `app-state-sync-key-*.json`, …).
- Dinamai kode, bukan hash id internal seperti JalurPesan, supaya runbook non-engineer bisa dibaca dan dijalankan (§13 runbook, §9 cutover).
- Auth state **tidak pernah** masuk PostgreSQL, tidak pernah masuk log, dan tidak ikut `pg_dump`. Salinannya ikut set backup off-host Mi8 (`mi8_crypt`) sebagai bagian dari `/srv/sq-hub/shared`.

### 4.2 State operasional (PostgreSQL, database Hub)

Dipilih PostgreSQL yang sudah ada, bukan SQLite baru: satu jalur backup (`hub-release.sh` sudah men-dump sebelum migrasi), satu mesin penyimpanan untuk owner, dan tanpa dependensi native (`better-sqlite3` butuh kompilasi di chroot arm64). Biaya: dua koneksi backend tambahan (pool `max: 2`).

Tabel baru, prefiks `kirim_wa_` (migration `0025_kirim_engine_wa.sql`, §7). Worker **hanya** menyentuh tabel `kirim_wa_*`; ia tidak pernah membaca atau menulis `kirim_*` milik Hub. Batas ini dijaga oleh peran database tersendiri bila owner memisahkannya nanti; untuk sekarang dijaga oleh kode dan uji.

### 4.3 Media (di disk)

`KIRIM_WA_MEDIA_ROOT`, production `/srv/sq-hub/shared/kirim-wa/media`, `0700`. Berisi berkas media keluar yang diunggah Hub (sampai terkirim) dan media masuk yang diunduh dari WhatsApp (sampai Hub menyalinnya lewat `GET /media/:id`). Media masuk yang sudah disalin Hub dibersihkan setelah `KIRIM_WA_MEDIA_TTL_HOURS` (bawaan 72, `DRAFT`); Hub menyimpan salinannya sendiri di `/srv/sq-hub/kirim-media`.

### 4.4 Pemulihan setelah restart

Saat start, worker:

1. Membaca `kirim_wa_devices`. Nomor dengan `parked = true` dilewati (§9: nomor yang sengaja tidak boleh tersambung).
2. Untuk tiap nomor lain yang punya `creds.json` di folder auth-nya, membuka soket Baileys (`restoreIfAuthenticated` dari `device-manager.ts`). Tidak ada pemindaian QR ulang.
3. Melanjutkan `kirim_wa_events.cursor` dari nilai terakhir di database — cursor tidak pernah mundur, sehingga Hub tidak pernah melewatkan atau mengulang event.
4. Mengirim ulang pesan keluar yang masih `pending` di `kirim_wa_idempotency` **tidak** dilakukan: pesan yang statusnya belum pasti dilaporkan ke Hub sebagai `engine_unavailable` (dapat dicoba lagi dengan `Idempotency-Key` yang sama), dan idempotensi di worker mencegah kiriman ganda.

Urutan koneksi dibuat berurutan dengan jeda 3 detik antar-nomor (`DRAFT`), supaya empat soket tidak membuka serentak pada host 3,8 GB.

---

## 5. Kontrak worker ↔ Hub

Worker mengimplementasikan **himpunan bagian kontrak platform JalurPesan yang dipakai `providers/jalurpesan.ts`**, pada `http://127.0.0.1:3310/api/v1/platform/tenants/:kode/…`, autentikasi `Authorization: Bearer <KIRIM_WA_PLATFORM_KEY>`.

Karena bentuk permintaan, bentuk jawaban, dan kode status identik, penyedia baru di Hub adalah **turunan tipis** dari `JalurPesanProvider` (§6). Daftar lengkap rute yang wajib ada:

| Kelompok | Rute |
| --- | --- |
| Nomor | `PUT /device`, `GET /device`, `POST /device/connect`, `POST /device/pairing-code`, `POST /device/logout`, `POST /device/reset` |
| Kirim | `POST /messages` (teks atau `mediaId`, header `Idempotency-Key`), `POST /media?type=…` (multipart), `GET /media/:id` |
| Aksi | `POST /messages/:waId/{reaction,edit,delete}` |
| Baca | `POST /messages/read` |
| Event | `GET /events?after=&limit=` |
| Grup | `GET /groups`, `POST /groups`, `GET|POST /groups/:jid/...` (participants, subject, description, invite, invite/revoke, settings, requests, picture, leave, messages) |
| Kontak | `GET /contacts?page=&pageSize=`, `GET /profile-picture?jid=` |
| Riwayat | `POST /history-imports`, `GET /history-imports/:id`, `GET /history-imports/:id/messages`, `GET /history-chats` |
| Bisnis | `GET|PUT /business-profile`, `PUT /business-hours`, `GET /catalog`, produk, `GET|PUT|DELETE /quick-replies…`, `PUT /chat-labels` |
| Kesehatan | `GET /health` (tanpa autentikasi, hanya loopback) |

Semantik yang wajib dipertahankan karena Hub bergantung padanya:

- `POST /messages` menjawab `200 {messageId}` dengan **id pesan WhatsApp**, `409 {code:"idempotency_key_conflict"}` bila kunci yang sama dipakai untuk isi berbeda, `409` lain = nomor terputus, `404 {error:"Media not found"}` bila `mediaId` tak dikenal, `404` lain = nomor tidak ada, `429` = pengaman kirim (sementara), `400 {error:"Invalid recipient…"}` = nomor tujuan tidak sah.
- `GET /events` memberi `{events:[{eventId,cursor,type,deviceId,messageId,occurredAt,payload}],nextCursor,hasMore}` dengan `cursor` **naik monoton per worker** dan event terurut naik. Bentuk `payload` mengikuti KIRIM-IMPL-002 §6.1 dan KIRIM-IMPL-004 §6.2 (`{version, message|change|reaction|call}`), persis seperti yang dibaca `ingest.ts`.
- `GET /device` memberi `{device:{id,whatsappPhone,pairedAt,lastConnectedAt},liveState:{status,qr,jid,connectedAt}}`; `status` salah satu `disconnected|connecting|qr|connected`.
- `409 {recoveryAction:"reset"}` berarti sesi harus disambungkan ulang (pemetaan Hub: `session_reset_required`).

**Webhook dorong.** Worker juga memanggil `POST {KIRIM_WA_WEBHOOK_URL}` (Hub `/internal/kirim/engine/jalurpesan/webhook`) dengan tanda tangan `x-jalurpesan-signature` seperti sekarang, hanya untuk mempercepat tarikan; kebenaran tetap pada cursor. Rute Hub tidak diubah supaya satu rahasia dan satu jalur tetap berlaku untuk kedua mesin. (Nama rute dibiarkan historis; §13 runbook menyebutnya "jalur dorong mesin".)

---

## 6. Penyedia ketiga di Hub

```ts
export type ProviderName = "log" | "jalurpesan" | "wa";
```

- `apps/api/src/modules/kirim/providers/wa.ts`: `class WaEngineProvider extends JalurPesanProvider` dengan `readonly name = "wa"`, dikonfigurasi `KIRIM_WA_BASE_URL` + `KIRIM_WA_PLATFORM_KEY`. Tidak ada logika baru; satu-satunya perbedaan adalah nama dan tujuan.
- `providers/types.ts` tidak berubah selain `ProviderName`.
- `kirim_devices.provider` menerima `'wa'` (migration §7). **Sakelar penyedia tetap per nomor**, seperti yang sudah ada sejak KIRIM-IMPL-001.
- `module.ts`: `ingest`, `photos`, dan pemilihan penyedia tidak lagi menunjuk `providers.jalurpesan` secara khusus, melainkan menerima peta penyedia dan memilih **per nomor** dari `kirim_devices.provider` (§8.1).

---

## 7. Data

Migration `0025_kirim_engine_wa.sql`, aditif, tanpa pemindahan data:

1. `kirim_devices.provider`: `CHECK (provider IN ('log','jalurpesan','wa'))`.
2. `kirim_messages.provider`, `kirim_media_engine_refs.provider`, `kirim_events.provider`: idem (`kirim_media_engine_refs` dan `kirim_events` semula hanya `'jalurpesan'`).
3. **Indeks unik pesan menjadi lintas-mesin.** `kirim_messages_provider_message_idx` `(provider, device_id, provider_message_id)` diganti `kirim_messages_wa_message_idx` `(device_id, provider_message_id) WHERE provider <> 'log' AND provider_message_id IS NOT NULL`. Alasan di §8.2.
4. Tabel worker:

| Tabel | Isi |
| --- | --- |
| `kirim_wa_devices` | `kode` (PK), `wa_jid`, `wa_phone`, `wa_display_name`, `paired_at`, `last_connected_at`, `last_disconnect_*`, `requires_reset`, `parked`, `label` |
| `kirim_wa_events` | `id` (uuid), `cursor` (bigserial), `kode`, `type`, `message_id`, `occurred_at`, `payload_enc` |
| `kirim_wa_idempotency` | `kode` + `key` (PK), `fingerprint`, `state` (`pending`/`done`/`failed`), `result_enc`, `created_at` |
| `kirim_wa_media` | `id` (uuid), `kode`, `source`, `media_type`, `mime`, `size_bytes`, `sha256`, `path`, `created_at`, `expired_at` |
| `kirim_wa_messages` | indeks pesan untuk jangkar riwayat dan read receipt: `kode`, `wa_message_id`, `chat_jid`, `from_me`, `participant`, `occurred_at`, `message_type`, `body_enc`, `media_id` |
| `kirim_wa_history_imports` | `id`, `kode`, `chat_jid`, `source`, `state`, `requested_at`, `completed_at`, `reason` |

`payload_enc`, `result_enc`, dan `body_enc` disegel AES-256-GCM dengan `KIRIM_WA_DATA_KEYS` memakai `KirimCrypto` yang sudah ada (`apps/api/src/modules/kirim/crypto.ts`, diekspor lewat paket bersama). **Kunci worker berbeda dari kunci Hub**: worker tidak boleh bisa membaca `kirim_messages`, dan bocornya kunci worker tidak membuka riwayat Yayasan.

`kirim_wa_messages` dipangkas berkala: baris lebih tua dari `KIRIM_WA_MESSAGE_RETENTION_DAYS` (bawaan 400, `DRAFT`) dan tidak menjadi jangkar riwayat dihapus. Riwayat panjang tetap ada di `kirim_messages` milik Hub.

---

## 8. Konsistensi data saat nomor berpindah mesin

Ini bagian paling berisiko. Kasus yang pernah terjadi dan tidak boleh terulang: device duplikat `spmb-2` yang membuat kotak masuk SPMB tuli.

### 8.1 Satu baris nomor, selamanya

Pindah mesin adalah **`UPDATE kirim_devices SET provider = 'wa'` pada baris yang sama**. Tidak ada `INSERT`. Rute admin `POST /api/admin/kirim/devices/:kode/mesin` hanya boleh mengubah kolom `provider` (dan `provider_ref`, yang tetap sama dengan `kode`), tidak pernah membuat nomor baru, dan menolak bila:

- nomor sedang `nonaktif`;
- masih ada baris `kirim_outbox` berstatus `antri` atau `dikirim` untuk nomor itu (antrean harus kosong, §8.3);
- ada nomor lain yang `nomor_hmac`-nya sama dan tidak `nonaktif` (penjaga duplikat `spmb-2`).

Setiap perpindahan dicatat di `kirim_kartu_riwayat` dengan `jenis = 'mesin_diubah'` dan audit `kirim_audit`, berisi kode nomor, mesin lama, mesin baru, dan pelaku.

### 8.2 Id pesan WhatsApp adalah satu ruang nama

`provider_message_id` berisi **id pesan WhatsApp**, yang sama apa pun mesinnya. Indeks unik lama memasukkan `provider` ke dalam kunci, sehingga pesan yang sama bisa masuk dua kali bila nomor berpindah mesin di tengah percakapan (persis pola `spmb-2`). Indeks baru (§7 butir 3) mengabaikan `provider`, dan semua pencarian receipt/aksi di `ingest.ts`, `actions.ts`, dan `message-state.ts` mencocokkan `provider <> 'log'`, bukan `provider = 'jalurpesan'`.

### 8.3 Cursor event dan idempotensi

- Cursor sudah tersimpan per `(device_id, provider, provider_ref)` di `kirim_events` (lihat `ingest.ts` `pullPages`). Nomor yang pindah ke `wa` otomatis mulai dari cursor 0 di ruang mesin baru, sementara baris lama dengan `provider = 'jalurpesan'` tetap ada sebagai riwayat. Tidak ada event lama yang ditarik ulang karena mesin baru tidak punya event lama; tidak ada event baru yang terlewat karena cursor mesin baru selalu dari 0.
- Idempotensi kirim ada di sisi mesin. Pesan yang sedang terbang saat sakelar dipindah bisa berakhir tanpa catatan di mesin baru, sehingga percobaan ulang akan mengirim dua kali. Karena itu §8.1 menuntut antrean nomor itu kosong lebih dulu; rute sakelar menjeda antrean nomor (`antrean_dijeda = true`), menunggu sampai kosong, menukar mesin, lalu melepas jeda.
- Status pesan lama (`terkirim`, `dibaca`) tidak berubah. Receipt yang masih datang dari JalurPesan untuk pesan lama tidak akan tertarik lagi (nomor sudah tidak di-poll pada mesin itu); pesan yang sudah `terkirim` tetap `terkirim`.

### 8.4 Riwayat dan media

Media masuk yang sudah disalin Hub tetap di `/srv/sq-hub/kirim-media`. `kirim_media_engine_refs` berkunci `(media_id, device_id, provider)`, sehingga referensi media mesin lama dan mesin baru tidak bertabrakan: media keluar yang pernah diunggah ke JalurPesan akan diunggah sekali lagi ke mesin baru saat dipakai lagi.

---

## 9. Cutover per nomor

**Aturan:** satu nomor per langkah, tidak pernah dua. Setiap langkah berdiri sendiri dan punya jalur mundur.

Urutan (risiko terendah lebih dulu):

| # | Nomor | Kode | Pemakai | Alasan urutan |
| --- | --- | --- | --- | --- |
| 1 | Aplikasi luar 2 | `luar` | Samijaya (kunci API) | Satu pemakai, pesan OTP/notifikasi, tanpa kotak masuk petugas |
| 2 | Nomor SPMB SQ | `spmb-sq` | SPMB | Nomor SPMB kedua, lalu lintas lebih kecil |
| 3 | Nomor SPMB | `spmb` | SPMB | Kotak masuk petugas aktif |
| 4 | Nomor HCIS | `hcis` | HCIS, Karir, Keluarga | Paling banyak konsumen |

(Kode pasti dibaca dari production sebelum tiap langkah; tabel ini memakai kode yang terlihat saat spesifikasi ditulis.)

### 9.1 Memindahkan auth state (supaya tidak pindai QR ulang)

Satu sesi WhatsApp tidak boleh hidup di dua proses. Urutannya:

1. **Catat memori:** `MemAvailable` dan RSS JalurPesan API/web serta worker (§10).
2. **Parkir nomor di JalurPesan:** `UPDATE devices SET requires_session_reset = 1 WHERE id = '<id JalurPesan>'` pada `jalurpesan.sqlite`. Dengan ini `restoreIfAuthenticated()` melewatinya saat start, tanpa logout dan tanpa menghapus kredensial.
3. **Restart proses API JalurPesan.** Soket nomor itu mati; nomor lain menyambung kembali seperti biasa (Baileys memutar ulang pesan offline, dan cursor event Hub menjaga sisanya). Jangan memakai `POST /device/logout` atau `/device/reset`: keduanya membuang sesi dan memaksa pindai QR.
4. **Salin auth state:** `cp -a /srv/jalurpesan/shared/state/wa-devices/<sha256(idJalurPesan)>/. /srv/sq-hub/shared/kirim-wa/auth/<kode>/`, lalu `chown -R sqhub:sqhub` dan `chmod -R go-rwx`.
5. **Tukar mesin di Hub** lewat rute admin §8.1 (jeda antrean → tunggu kosong → `provider = 'wa'` → lepas jeda). Worker menyambung dengan kredensial yang disalin.
6. **Verifikasi:** status nomor `tersambung` di Kirim, `GET /health` worker 200, satu pesan uji terkirim lewat nomor itu, satu pesan masuk tercatat.
7. **Catat memori lagi** (§10).

**Jalur mundur** (urut, berhenti di yang berhasil):

- a. Tukar balik ke `jalurpesan` di Hub, hapus parkir di JalurPesan (`requires_session_reset = 0`), restart JalurPesan. Auth state asli JalurPesan tidak pernah dihapus pada langkah 4, jadi sesi lama masih sah.
- b. Bila sesi tidak mau hidup di mana pun: **pindai QR ulang** di kartu Kirim (Kelola nomor → Pasang). Riwayat percakapan tidak hilang; hanya sesi WhatsApp yang baru.

Gate sebelum nomor berikutnya: nomor yang baru pindah harus **stabil minimal 24 jam** (tersambung, tidak ada `device.status` terputus berulang, tidak ada lonjakan `kirim_outbox` gagal).

---

## 10. Pengukuran memori

Sebelum dan sesudah tiap cutover, dicatat di runbook:

```
grep MemAvailable /proc/meminfo
# RSS per proses, kB:
for p in $(pidof node); do printf '%s %s %s\n' "$p" "$(grep VmRSS /proc/$p/status | awk '{print $2}')" "$(readlink /proc/$p/cwd)"; done
```

Target akhir: JalurPesan mati, hemat ±335 MB (API) + ±53 MB (web), dikurangi RSS worker. **Bila MemAvailable justru turun setelah sebuah cutover, cutover berikutnya dihentikan dan dilaporkan ke owner** (ini gate ADR-0011 "Release gates" yang diperbarui).

---

## 11. Konfigurasi

Hub (`final.env`):

| Nama | Arti |
| --- | --- |
| `KIRIM_WA_BASE_URL` | `http://127.0.0.1:3310` |
| `KIRIM_WA_PLATFORM_KEY` | rahasia bersama Hub ↔ worker |

Worker (`final.env` yang sama, dibaca oleh proses worker):

| Nama | Bawaan | Arti |
| --- | --- | --- |
| `KIRIM_WA_PORT` | `3310` | hanya `127.0.0.1` |
| `KIRIM_WA_AUTH_ROOT` | — | folder auth state |
| `KIRIM_WA_MEDIA_ROOT` | — | folder media |
| `KIRIM_WA_DATA_KEYS` | — | `kid:base64(32 byte)`, kunci worker, **berbeda** dari `KIRIM_DATA_KEYS` |
| `KIRIM_WA_MAX_DEVICES` | `6` | pengaman jumlah soket |
| `KIRIM_WA_WEBHOOK_URL` | — | jalur dorong ke Hub |
| `KIRIM_WA_WEBHOOK_SECRET` | — | sama dengan `JALURPESAN_WEBHOOK_SECRET` Hub |
| `KIRIM_WA_MEDIA_TTL_HOURS` | `72` | `DRAFT` |
| `KIRIM_WA_MESSAGE_RETENTION_DAYS` | `400` | `DRAFT` |
| `KIRIM_WA_CONNECT_STAGGER_MS` | `3000` | `DRAFT` |

`JALURPESAN_BASE_URL` dan `JALURPESAN_PLATFORM_KEY` tetap ada sampai nomor terakhir pindah dan JalurPesan dipensiunkan; itulah yang membuat jalur mundur bisa ditempuh.

---

## 12. Akses dan privasi

- Worker mendengar hanya di `127.0.0.1:3310`; tidak ada rute edge, tidak ada hostname tunnel.
- Semua rute kecuali `/health` menuntut `Authorization: Bearer <KIRIM_WA_PLATFORM_KEY>`, dibandingkan dengan `timingSafeEqual`.
- Nomor telepon, isi pesan, QR, dan kode pairing **tidak pernah** masuk log worker. Redaksi konsol libsignal (`libsignal-console-redaction.ts`) dipasang sebelum Baileys dimuat.
- Isi pesan yang tersimpan di worker (indeks pesan, buffer impor riwayat, hasil idempotensi) disegel dengan kunci worker sendiri (§7).
- Worker tidak membaca tabel `kirim_*`. Hub tidak membaca tabel `kirim_wa_*`.

---

## 13. Uji

Dipindahkan dan disesuaikan dari JalurPesan `server/test/`:

| Uji JalurPesan | Menjadi |
| --- | --- |
| `device-manager.test.ts` | `apps/kirim-wa/test/device-manager.test.ts` |
| `whatsapp-reconnect.test.ts` | `apps/kirim-wa/test/reconnect.test.ts` |
| `libsignal-console-redaction.test.ts` | `apps/kirim-wa/test/libsignal-redaction.test.ts` |
| `send-safety.test.ts` | `apps/kirim-wa/test/send-safety.test.ts` |
| `outbound-reliability.test.ts` | `apps/kirim-wa/test/idempotency.test.ts` |
| `pairing-and-groups.test.ts` | `apps/kirim-wa/test/pairing-and-groups.test.ts` |
| `platform-api.test.ts`, `platform-read-receipts.test.ts`, `platform-group-management.test.ts` | `apps/kirim-wa/test/platform-api.test.ts` |
| `inbound-messages.test.ts`, `message-actions-and-calls.test.ts` | `apps/kirim-wa/test/events.test.ts` |
| `history-import.test.ts`, `history-bootstrap.test.ts` | `apps/kirim-wa/test/history.test.ts` |
| `media.test.ts` | `apps/kirim-wa/test/media.test.ts` |

Uji baru di Hub:

- `kirim-engine-switch.integration.test.ts`: sakelar per nomor (antrean harus kosong, penolakan nomor duplikat, pencatatan riwayat kartu), dan bahwa pesan dengan id WhatsApp sama tidak masuk dua kali saat nomor pindah mesin.
- `kirim-wa-provider.test.ts`: `WaEngineProvider` memakai base URL dan kunci sendiri, bukan JalurPesan.

---

## 14. Rilis

1. PR menyentuh autentikasi (kunci platform worker), izin (rute admin baru), dan migration → **satu putaran review independen** sebelum merge (aturan owner).
2. Rilis Hub lewat `hub-release.sh` seperti biasa: dump database dulu, dry-run migrasi, bukan jam 19 UTC, rollback otomatis bila tidak sehat.
3. `sq-core-launch.sh` mendapat layanan `kirim-wa`; `sq-core-worker.sh` mendapat gate `ready()`-nya (`GET http://127.0.0.1:3310/health` = 200) sehingga watchdog menyalakannya ulang dalam ±2 menit. `hub-release.sh` menulis ulang jalur rilis worker sama seperti `hub`.
4. Verifikasi kesehatan: 3301, 3302, 3303, 3304, 3305, 3306, 9000 = 200, ditambah 3310 untuk worker.
5. Cutover nomor satu per satu (§9), masing-masing dengan catatan memori.
6. **Pemensiunan JalurPesan** hanya setelah keempat nomor pindah dan stabil beberapa hari: proses `jalurpesan` web dan API dimatikan dan dicabut dari `sq-core-worker.sh`, **`/srv/jalurpesan` tidak dihapus** dan tetap menjadi jalur mundur. Penghapusan nanti menuntut backup state ke Drive `mi8_crypt` lebih dulu.

---

## 15. Dokumentasi untuk owner

- `docs/kirim/panduan-api-gateway-aplikasi-luar.md` dan halaman publik `kirim.sabilulquran.or.id/dokumentasi-api` **tidak berubah**: kontrak pemanggil tetap sama. Bila ternyata ada yang berubah, keduanya diperbarui bersamaan.
- Runbook baru `docs/kirim/runbook-mesin-whatsapp.md` untuk non-engineer: membaca status nomor, menyambungkan ulang sebuah nomor, apa yang terjadi setelah HP restart, kapan harus pindai QR, dan apa yang **tidak** boleh dilakukan (menghapus folder auth).

---

## 16. Jalannya di production (2026-11-17)

Rilis `hub-8418d324-20261117` lewat `hub-release.sh`: dump `/srv/sq-hub/backups/pre-hub-8418d324-20261117.dump`, dry-run migrasi bersih, `0025_kirim_engine_wa.sql` diterapkan, sehat 16 detik. Mesin `kirim-wa` berjalan di `127.0.0.1:3310`, diawasi `sq-core-worker.sh`.

**Cutover 1 — `luar-2` (Aplikasi luar 2, dipakai Samijaya), 2026-11-17 04:31 UTC.** Dilakukan persis menurut §9.1: nomor diparkir di JalurPesan (`requires_session_reset = 1`), API JalurPesan di-restart, folder auth disalin (830 berkas, 0,14 MB; **asal tidak dihapus**), mesin ditukar lewat `KirimAdminService.updateDevice` (antrean dijeda, tidak ada pesan menggantung, penjaga nomor ganda lolos). **Sesi tersambung kembali dalam 3 detik tanpa pindai QR.** Diuji: satu pesan ke nomor itu sendiri lewat mesin (id `3EB0461BC8D5EABF9AF983`, ulangan dengan kunci idempotensi sama tidak mengirim dua kali), lalu satu pesan ujung ke ujung memakai kunci API Samijaya lewat Kirim (id `3EB0DB7CAF0508F6E9DB0B`, tersimpan `provider = 'wa'`, `diserahkan` pada percobaan pertama).

| Ukuran (kB) | Sebelum | Sesudah |
| --- | --- | --- |
| MemAvailable | 961.580 | 1.026.408 |
| JalurPesan API | 169.520 | 136.088 |
| JalurPesan web | 53.276 | 53.276 |
| `kirim-wa` | 89.944 (0 sesi) | 96.724 (1 sesi) |

Memori **naik** 64 MB: JalurPesan melepas 33 MB, mesin memakai 7 MB untuk sesi yang sama. Gate §10 terlampaui dengan baik.

**Koreksi terhadap angka di §1.** JalurPesan API hari ini 136–169 MB, bukan 335 MB seperti perkiraan awal. Penghematan akhir setelah JalurPesan dimatikan karena itu diperkirakan **±190 MB (API + web) dikurangi RSS mesin**, bukan ±388 MB. Angka sebenarnya dicatat pada tiap cutover.

**Cutover 2 — `spmb`, 2026-11-17 04:42 UTC (ditarik ke depan, dengan alasan).** Nomor `spmb` di Kirim ternyata menunjuk tenant JalurPesan `spmb-2`, yang **tidak pernah dipasangkan**; sesi SPMB yang sebenarnya ada di tenant `spmb` (nomor yang sama, `+62851…78`), diparkir `requires_session_reset = 1`. Jadi WhatsApp SPMB sudah mati sebelum pekerjaan ini — sisa kejadian duplikat `spmb-2`. Gate stabilitas §9 ada untuk melindungi nomor yang **sedang bekerja**; nomor ini tidak bekerja, jadi memindahkannya tidak bisa memperburuk apa pun, sementara kalau kredensialnya masih hidup ia justru pulih. Folder auth tenant `spmb` disalin (4.942 berkas, 2,52 MB) dan mesin ditukar ke `wa`.

Hasilnya: WhatsApp menolak sesi itu dengan `logged_out` (401) — kredensialnya memang sudah mati, dan mesin benar menolak menyambung ulang sendiri (`requiresReset`). Kredensial mati dibersihkan lewat `POST /device/reset`, sehingga nomor itu sekarang `menunggu_pairing` dan **tinggal dipindai QR** oleh owner di kartu Kirim — hal yang tetap diperlukan pada mesin mana pun. Tidak ada risiko yang ditambahkan dan satu pertanyaan terjawab pasti.

**Sisa cutover.** `luar` belum pernah dipasangkan: perlu pindai QR apa pun mesinnya. `hcis` paling ramai (27 pesan masuk dalam 2 jam saat diperiksa) dan dipindah **terakhir**, setelah `luar-2` stabil ≥24 jam (gate §9); prosedurnya sama persis dengan §9.1 (tenant JalurPesan `hcis`, device `cf21436b-…`).

**Yang diverifikasi di production, bukan diasumsikan.** Mesin yang dibangun dari bundel rilis mencapai QR WhatsApp sungguhan sebelum menyentuh nomor mana pun; mesin dimatikan paksa dan pengawas Mi8 menyalakannya ulang dalam ±10 detik, lalu mesin **menyambungkan ulang sesi `luar-2` dari disk sendiri** (`restored: 1`), dengan port terbuka lebih dulu (§4.4); ulangan kirim dengan kunci idempotensi yang sama mengembalikan id pesan yang sama tanpa mengirim dua kali; semua kesehatan 200 (3301–3306, 9000, 3310).

## 17. Pelajaran cutover 2026-11-17 sore: menyalin auth state **tidak menjamin** bebas pindai QR

Owner menolak gate waktu 24 jam ("lama banget") dan menggantinya dengan **gate bukti**: buktikan jalur mundurnya nyata, lalu jalan. Hasil pembuktian dan kejadian sesudahnya mengubah dua hal penting di §9.

### 17.1 Jalur mundur terbukti nyata, untuk sesi yang mau

Nomor `luar-2` dibawa bolak-balik: `wa` ke `jalurpesan` lalu kembali ke `wa`. Tiap arah tersambung kembali dalam 3 detik **tanpa pindai QR**, dan pada tiap mesin dibuktikan dua arah: keluar `terkirim`/`dibaca` dan masuk `diterima`. Jadi perpindahan per nomor memang reversibel.

**Koreksi prosedur §9.1.** Salinan auth di mesin asal menjadi **basi** begitu nomor jalan di mesin tujuan: sesinya maju di sana. Mundur bukan sekadar menyalakan lagi yang lama. State yang **sekarang** harus disalin balik lebih dulu, lalu mesin lama di-un-park dan di-restart. Tanpa itu, yang dinyalakan adalah sesi basi.

### 17.2 Tapi `hcis` justru di-logout WhatsApp

Prosedur yang sama persis dijalankan pada `hcis` (diparkir, JalurPesan di-restart, 13.229 berkas auth disalin, manifest sha256 cocok). Begitu mesin baru menyambung, WhatsApp menjawab **`logged_out` (401)**. Cadangan dikembalikan ke JalurPesan dan diverifikasi utuh terhadap manifestnya, dan WhatsApp **menolaknya juga** (401 lagi di JalurPesan). Pencabutan terjadi di sisi WhatsApp, bukan di berkas.

**Karena itu §9 diubah:**

- Menyalin auth state **berpeluang** menghemat pindai QR, **tidak menjaminnya**. Berhasil pada `luar-2` (dua kali), gagal pada `hcis`.
- **Cadangan tetap diambil**, tetapi ia melindungi dari kehilangan berkas, **bukan** dari pencabutan oleh WhatsApp. Tidak ada cadangan yang bisa menghidupkan tautan perangkat yang sudah dicabut.
- **Jadwalkan cutover saat ada yang bisa memindai QR.** Untuk nomor yang memikul banyak kartu seperti `hcis` (HCIS, Karir, Keluarga, SPMB), itu syarat, bukan kehati-hatian berlebih.
- Pesan tidak hilang saat nomor menunggu pindai: pengirim Kirim menuntut status `tersambung`, jadi antrean menahan, tidak menggagalkan.

### 17.3 Dua jebakan operasional

- **Jangan memakai pesan uji ke nomor itu sendiri lewat Kirim.** Chat ke diri sendiri tidak pernah mendapat tanda terima, sehingga baris outbox-nya menggantung di `diserahkan` dan **menahan penjaga ganti mesin** (`handover_pending`) sampai 24 jam. Kirim pesan uji antar dua nomor yayasan.
- **Satu operator pada satu waktu.** Saat cutover `hcis` berjalan, pemegang `kirim_admin` menekan "Sambungkan ulang" di layar Kirim. Itu membuat tenant baru (`hcis-2`, `luar-2-2`) di samping tenant yang sedang dipindah agent. Hasil akhirnya justru menolong, karena nomor dipasangkan ulang dan hidup kembali di mesin baru, tetapi bentuknya persis bentuk duplikat yang dulu membuat kotak masuk SPMB tuli. Sepakati dulu siapa yang memegang layar selama cutover.

### 17.4 Keadaan akhir 2026-11-17 15:15 WIB

| Nomor | Mesin | Tenant | Status |
| --- | --- | --- | --- |
| `hcis` | `wa` | `hcis-2` | tersambung (dipasangkan ulang lewat QR) |
| `luar-2` | `wa` | `luar-2-2` | tersambung |
| `spmb` | `wa` | `spmb` | terputus, menunggu pindai QR |
| `luar` | — | — | nonaktif (slot kosong, kunci sudah dicabut) |

JalurPesan **tidak lagi memegang sesi WhatsApp apa pun**, tetapi tetap dibiarkan hidup sebagai jalur mundur sampai owner memutuskan mematikannya.

| kB | Awal hari | Sekarang |
| --- | --- | --- |
| MemAvailable | 961.580 | 1.004.028 |
| JalurPesan API | 169.520 | 121.516 |
| JalurPesan web | 53.276 | 58.068 |
| `kirim-wa` | 89.944 (0 sesi) | 155.548 (2 sesi) |

Kotak masuk `hcis` dibuktikan **menerima** di mesin baru (`masuk|wa|diterima`), bukan hanya mengirim. Itu pelajaran `spmb-2`.

## 18. Pertanyaan terbuka

Tidak ada yang memblokir. Keputusan bisnis yang belum tertulis diambil sebagai `DRAFT` dan dicatat di §2, §4.3, §7, §11.

---

## 19. Sambungan yang gigih (2026-12-02)

**Keadaan yang diperbaiki.** Sejak mesin ini hidup, nomor yang terputus sering tidak kembali sendiri. Pada 2026-12-02 ketiga nomor Kirim berstatus **Terputus** sekaligus: `spmb` sejak 17 November (15 hari, nol pesan), Samijaya sejak 1 Desember, HCIS sejak hari itu. Semua dengan `loggedOut: false` dan `requiresReset: false` — WhatsApp tidak pernah mencabut sesinya, dan perangkat tertaut masih terdaftar di HP masing-masing.

Tiga sebab, semuanya di mesin ini:

1. **Gelung sambung ulang menyerah setelah 14 detik.** `MAX_AUTO_RECONNECT_ATTEMPTS = 3` dengan jeda 1/3/10 detik, lalu status `disconnected` dan **tidak ada** yang mencoba lagi — tidak di mesin, tidak di Hub. Hanya tombol manual atau restart mesin yang membangunkan. Mi8 adalah HP: kehilangan sinyal 15 detik sudah cukup mematikan nomor berhari-hari.
2. **Kode penutup 405 dianggap gangguan jaringan biasa.** 405 tidak ada di `DisconnectReason` Baileys, jadi jatuh ke cabang `default` dan dicatat sebagai `connection_lost`. 405 pada handshake berarti WhatsApp **menolak** sambungan, lazimnya karena terlalu sering menyambung; mencoba 3× dalam 14 detik justru memperpanjang penolakan itu.
3. **Tidak ada jejak.** Tidak satu pun peristiwa putus masuk `kirim-wa.log`; yang tercatat hanya kegagalan media dan kirim.

### 19.1 Tangga sambung ulang

`AUTO_RECONNECT_DELAYS_MS = [2 dtk, 5 dtk, 15 dtk, 1 mnt, 5 mnt, 15 mnt]`, lalu **30 menit berulang selamanya**. Tidak ada batas percobaan. Yang menghentikannya hanya: `stop`, `park`, `logout`, `reset`, atau sesi yang WhatsApp minta dipasang ulang (`requiresReset`) — semuanya menaikkan `autoReconnectEpoch`, yang dibaca gelung sebelum dan sesudah tiap jeda.

Penutupan dengan **405** diberi nama sendiri (`connection_throttled`) dan tidak pernah dicoba lagi lebih cepat dari **60 detik**, di tangga mana pun.

Status yang dilihat Kirim SQ tetap jujur: setelah tiga percobaan pertama (`AUTO_RECONNECT_VISIBLE_ATTEMPTS`) nomor dilaporkan `disconnected`, bukan `connecting`, walaupun mesin masih terus bekerja di belakang. Halaman Nomor tidak boleh menampilkan harapan selama setengah jam ketika HP-nya mati.

### 19.2 Penyapu

Tiap **2 menit** mesin menyapu seluruh nomor (`reviveDisconnectedDevices`). Nomor yang punya `creds.json`, tidak `parked`, tidak `loggedOut`, tidak menunggu QR, tidak punya soket, dan **tidak sedang ditangani tangga** disambungkan lagi. Ini jaring di bawah §19.1, untuk nomor yang tidak punya gelung sama sekali: boot yang dilewati karena kapasitas, `connect()` yang gagal sebelum ada soket, atau peristiwa `close` yang tidak pernah Baileys kirim.

### 19.3 Catatan log

Tiap putus dan tiap percobaan dicatat sekali sebagai `kirim_wa.disconnected` dengan `device`, `reason`, `code`, `attempt`, `status`, `requiresReset`, `loggedOut`; penyapu mencatat `kirim_wa.revived`. Tidak ada isi pesan dan tidak ada nomor telepon di dalamnya (§12).

### 19.4 Versi WhatsApp Web (2026-12-02)

Baileys mematok satu versi klien WhatsApp Web per rilis; mesin mengirimkannya pada tiap jabat tangan. Ketika WhatsApp memensiunkan versi itu, jabat tangan ditolak dengan **405** — kode yang sama persis dengan penolakan karena terlalu sering menyambung (§19.1). Dua sebab, satu kode.

Yang terjadi 1 Desember 2026: `@whiskeysockets/baileys@7.0.0-rc14` (terbit 29 Juli 2026) membawa versi `2.3000.1043857760`. Nomor HCIS dan Samijaya mulai ditolak 405 pada hari yang sama Baileys merilis `7.0.0` dengan versi `2.3000.1056491763`. Menunggu tidak menolong; tangga §19.1 akan mencoba selamanya tanpa pernah berhasil.

Karena itu:

- Versi Baileys **dipatok tepat** di `apps/kirim-wa/package.json` (bukan `^`), supaya versi WhatsApp Web yang dipakai hanya berubah lewat perubahan yang terlihat di diff.
- Tiap kali mesin start, versi efektifnya dicatat di `kirim_wa.listening` sebagai `waWebVersion`. Tanpa itu, sesudah kejadian tidak ada cara membedakan 405 "versi usang" dari 405 "terlalu sering".

**Cara membedakan keduanya saat kejadian:** kalau *semua* nomor ditolak 405 serentak dan tidak satu pun pernah berhasil sesudah jeda 30 menit, itu versi usang — naikkan Baileys. Kalau sebagian nomor masih hidup, atau ada yang berhasil setelah jeda panjang, itu memang throttle — biarkan tangga bekerja.

### 19.5 Sesi yang "ditolak" (500) — 2026-12-03

Baileys menamai penutupan **500** `badSession`, dan anjuran umumnya adalah hapus kunci lalu pindai QR lagi. Anjuran itu terlalu percaya diri. Yang terjadi 2 Desember 2026: nomor HCIS menyambung baik sesudah rilis `7.0.0`, lalu lima puluh menit kemudian ditutup 500 satu kali. Mesin menandai `requiresReset`, dan sejak itu **tiap jalan untuk mencoba lagi tertutup**: `connect()` melempar, tangga §19.1 berhenti, penyapu §19.2 melewatinya. Nomor itu mati lima belas jam. Ketika akhirnya dicoba lagi dengan kunci yang sama persis — tanpa pindai apa pun — ia tersambung dalam dua detik. Jadi sesinya tidak pernah rusak; hanya satu jabat tangan yang gagal.

Karena itu 500 tidak lagi dipercaya sekali jalan:

- Penutupan `badSession` baru dianggap benar setelah **`BAD_SESSION_CLOSES_BEFORE_RESET` = 4 kali berturut-turut**. Sebelum itu ia diperlakukan seperti putus biasa: tangga §19.1 jalan terus. Sambungan yang berhasil membuat hitungannya kembali nol, begitu juga `stop` (parkir, sambung ulang manual).
- Jeda antar percobaan sesudah 500 minimal **30 detik** (`AUTO_RECONNECT_BAD_SESSION_MIN_DELAY_MS`), supaya empat percobaan itu merentang beberapa menit, bukan dua puluh detik.
- Nomor yang akhirnya benar-benar bertanda `requiresReset` **tetap dicoba satu kali tiap jam** oleh penyapu (`RESET_RETRY_INTERVAL_MS`). Ini persis yang dilakukan operator dengan tangan lewat park/unpark: tidak ada kunci yang dihapus, tidak ada QR yang diminta; `stop` hanya membersihkan tanda, dan sesi yang memang sudah mati gagal lagi lalu menandai dirinya kembali.
- Yang dicoba ulang **hanya** nomor yang terakhir ditutup `bad_session`. Nomor yang di-logout WhatsApp (401), dilarang (403), atau ditolak karena perangkatnya tidak cocok (411) tidak pernah ikut: kunci yang sama tidak akan pernah memperbaikinya, dan itu memang perlu orang. Statusnya dibaca dari baris registry, bukan dari soket, supaya mesin yang baru start tidak lupa.
- Kalau percobaan itu **tidak pernah sampai ke soket** — kapasitas penuh, folder auth tidak bisa dibuka — tanda `requiresReset` dikembalikan. Kalau dibiarkan bersih, nomor itu jatuh dari jaga-jaga satu jam ini ke penyapu dua menit.
- Jamnya dihitung dari percobaan terakhir, dan **dilupakan begitu nomor tersambung**. Jadi nomor yang sempat pulih lalu ditolak lagi dua puluh menit kemudian dicoba saat itu juga, bukan menunggu sisa jamnya.
- `connect()` yang diminta dari luar — operator, penyapu, boot — mengembalikan hitungan 500 ke nol, supaya ia mendapat jatah empat penuh dan bukan sisa gelung yang sedang berjalan.

Prinsipnya: nomor tidak boleh mati permanen tanpa ada yang pernah mencoba lagi. Paling buruk, satu jam pesan hilang; bukan sampai ada yang sadar.

### 19.6 Berkas masuk yang gagal disalin (2026-12-03)

Antara 19 dan 30 November 2026 ada **14 berkas masuk yang hilang**: pesannya tetap sampai, lampirannya tidak. Tiga belas di antaranya `TypeError`, satu `MediaTooLargeError` (penolakan yang benar). Dua belas terjadi di `hcis-2`, yaitu nomor HCIS yang sedang aktif waktu itu — jadi ini soal volume, bukan soal nomornya.

Sebabnya **tidak bisa ditentukan**, dan itu sendiri masalahnya: `failed()` hanya mencatat `errorType`. `"TypeError"` tanpa kalimatnya tidak memberi tahu siapa pun apa yang rusak.

Karena itu:

- `kirim_wa.*.failed` sekarang membawa `reason` — kalimat error itu sendiri, setelah dibersihkan menurut §12. Urutannya penting: dipotong 400 karakter dulu (supaya pesan raksasa tidak disisir seluruhnya), lalu URL jadi `<url>`, lalu deret karakter id dua puluh empat atau lebih jadi `<token>`, **baru** sesuatu yang berbentuk nomor telepon jadi `<digits>`. Kalau `<digits>` jalan duluan, sebuah hash terpotong jadi serpihan yang terlalu pendek untuk aturan `<token>` dan sebagian besar isinya tetap tercatat. Bentuk nomor mencakup spasi, titik, tanda hubung dan kurung, karena nama WhatsApp seseorang sering kali nomornya sendiri. Angka pendek (panjang, indeks, status) dibiarkan karena justru itu isinya.
- `reason` adalah pembersihan dengan daftar larangan, jadi teks bebas lolos apa adanya. Itu diterima karena pesan error library tidak memuat badan percakapan; yang terdekat dengan kebocoran — URL host media WhatsApp yang membawa parameter otorisasi — ditangani aturan `<url>`. Kalau suatu saat ada error yang menyalin isi pesan ke kalimatnya, aturan itu harus ditambah.
- Kalau errornya Boom, `status` ikut dicatat. Itu yang memisahkan "host media menolak" dari "kode kita yang rusak".
- Khusus media, `mediaType`, `attempt`, dan `retrying` ikut dicatat.
- Satu berkas kini diambil **dua kali** (`MEDIA_DOWNLOAD_ATTEMPTS`), berjarak satu detik. Unduhan media lewat jalur ponsel bisa pulang pendek dan gagal di pipa dekripsi, bukan sebagai error HTTP, jadi percobaan kedua masuk akal. Jedanya sengaja pendek: penyalinan ditunggu sebelum pesannya masuk log peristiwa, jadi tiap milidetik di sini membuat pesan itu tertinggal di belakang pesan yang datang sesudahnya.
- Yang **tidak** diulang: penolakan worker sendiri (terlalu besar, jenis yang tidak disimpan), kegagalan menyimpan (`MediaNotStoredError`), dan 4xx dari host media WhatsApp. Ketiganya menjawab sama pada percobaan kedua — lampiran lama yang sudah dihapus WhatsApp tidak akan muncul lagi hanya karena diminta dua kali.
- **Berkas dan barisnya ditulis bersama atau tidak sama sekali** (`MediaStore.store`). Sebelumnya berkas ditulis lebih dulu, lalu barisnya di-INSERT; kalau INSERT gagal, berkasnya tertinggal selamanya, karena `expire` hanya menghapus berkas dari baris yang baru saja ia tandai. Sekarang kegagalan menghapus berkasnya dan melempar `MediaNotStoredError`.

Yang tidak berubah: pesannya tetap tersimpan dengan `messageType` aslinya (`image`, `document`, …) dan `media: null`, jadi Kirim SQ tahu ada lampiran yang tidak tersalin.

Sejak Baileys naik ke `7.0.0` (§19.4) belum ada kejadian lagi, tapi lalu lintasnya masih sedikit — itu belum bukti. Kejadian berikutnya akan menyebut sebabnya sendiri.

### 19.7 Kenapa 500 tidak pernah menjelaskan dirinya (2026-12-03)

Sesudah §19.5 nomor HCIS tidak mati lagi, tapi lognya menunjukkan hal lain: `hcis-3` ditutup `bad_session` (500) **berulang dan teratur**, 3 Desember pukul 02:42, 03:33 dan 04:23 UTC, berjarak 3031,0 dan 3031,6 detik.

Mesin lalu di-restart pukul 04:50 (untuk keperluan lain), dan penutupan berikutnya **ikut bergeser**: tersambung 04:50:49,302 → ditutup 05:40:48,612. Itu **2999,31 detik — meleset 0,7 detik dari 3000 persis**. Jadi:

- jamnya dihitung **sejak nomor tersambung**, bukan jam dinding: restart mengulang hitungannya;
- umur sesinya **tepat 50 menit**, dan 3031 detik tadi adalah 3000 + jeda sambung ulang 30 detik (§19.5);
- toleransi satu detik selama lima puluh menit berarti **pewaktu di sisi server**, bukan gangguan jaringan.

`luar-2-3` tidak pernah sekali pun kena.

Kenapa sebabnya tidak bisa dinamai? Karena 500 di Baileys bukan diagnosis. `getErrorCodeFromStreamError` menyusunnya begini:

```js
const statusCode = +(node.attrs.code || CODE_MAP[reason] || DisconnectReason.badSession);
```

`CODE_MAP` berisi **satu** entri (`conflict`). Jadi 500 adalah nilai jatuhan untuk setiap `<stream:error>` yang tag-nya tidak punya nomor padanan — artinya "tidak terpetakan" setidaknya sesering "sesi ini memang habis". Dua jalur berbeda sampai ke angka yang sama:

| Jalur | Asal | Kalimat Boom | `data` |
|---|---|---|---|
| `CB:stream:error` | WhatsApp menutup aliran | `Stream Errored (<tag>)` | node-nya |
| `CB:failure` | WhatsApp menolak sesi | `Connection Failure` | `node.attrs` (ada `reason`) |

Kalimat itulah satu-satunya yang memisahkan keduanya — dan sampai 3 Desember 2026 mesin menyimpan angkanya lalu membuang kalimatnya. Logger yang diberikan ke Baileys juga `silentLogger`, jadi kalimatnya tidak tersimpan di mana pun. Hasilnya: sebuah nomor bisa putus-nyambung tiap jam tanpa satu baris pun yang bisa menyebut penyebabnya.

Karena itu:

- `DeviceState.lastDisconnectDetail` membawa kalimat penutupan dari Boom, dan `kirim_wa.disconnected` mencatatnya sebagai `detail`. Isinya kalimat error ditambah `reason`/`tag` dari `data` bila ada dan belum tersebut di kalimatnya.
- Hanya dua skalar itu yang diambil dari `data`, **tidak pernah node-nya**: `content` sebuah binary node bisa memuat isi pesan. Semuanya lewat pembersihan §12 yang sama dengan §19.6 (`safeReason`/`safeText`, kini di `src/safe-reason.ts` karena dua tempat memakainya), sebab atribut stream error bisa membawa JID.
- Ada event baru `kirim_wa.connected`, satu baris tiap sambungan, berkunci pada `connectedAt` sambungan itu — bukan tiap perubahan state, karena nomor yang sedang tersambung terus menghasilkan perubahan. Tanpa ini lama sebuah nomor bertahan hanya bisa **ditebak dari jarak antar-kegagalan**, dan itulah sebabnya pola 50 menit ini lama tidak terlihat.

Perilaku sambung ulangnya tidak diubah di sini — §19.5 sudah menahannya, dan nomornya tetap tersambung. Jawaban atas "apa yang ditutup WhatsApp tiap ±50 menit" datang pada penutupan berikutnya, di §19.8.

### 19.8 Pulih cepat dari 500 yang cuma tebakan Baileys (2026-12-04)

Penutupan pertama sesudah §19.7 dirilis menyebut dirinya sendiri, 3 Desember pukul 06:37:58,189 UTC:

```json
{"event":"kirim_wa.disconnected","device":"hcis-3","reason":"bad_session","code":500,
 "detail":"Stream Errored (ack)","attempt":0,"status":"connecting","requiresReset":false}
```

Tersambung 05:47:59,332 → ditutup 06:37:58,189 = **2998,857 detik**, lagi-lagi di bawah 1,2 detik dari 3000 persis.

Jadi jalurnya `CB:stream:error` dengan tag `ack`, **bukan** `CB:failure`. Artinya: **WhatsApp tidak pernah mengatakan sesinya rusak.** Baileys menamainya 500/`badSession` semata-mata karena `CODE_MAP` tidak punya entri untuk `ack`. Sesinya selalu baik — kunci yang sama tersambung kembali tiap kali, tanpa pindai QR.

Biayanya diukur dari log, bukan diperkirakan. Delapan belas penutupan `ack` antara 06:37 dan 22:11 UTC pada 3 Desember, semuanya pada `hcis-3` (`luar-2-3` tidak pernah sekali pun kena), masing-masing dipasangkan dengan `kirim_wa.connected` sesudahnya:

| | detik |
|---|---|
| rata-rata | 33,2 |
| terkecil | 31,9 |
| terbesar | 37,3 |

Semuanya duduk di atas lantai `AUTO_RECONNECT_BAD_SESSION_MIN_DELAY_MS` (30 detik, §19.5) yang dipasang untuk melindungi sesi yang benar-benar ditolak. Pada jarak 50,5 menit itu 28,5 kejadian sehari — **15,8 menit sehari** nomor HCIS tidak tersambung. Tidak ada pesan yang hilang (pesan keluar mengantre, pesan masuk diambil saat tersambung lagi), tapi tertunda.

Pembandingnya ada di log yang sama: penutupan 428 (`Connection Terminated`), yang sering terjadi pada kedua nomor dan tidak kena lantai itu, pulih dalam **±4 detik**.

Aturannya sekarang dipisahkan menurut **siapa yang mengatakan 500**, bukan menurut angkanya:

| Penutupan | Yang mengatakannya | Lantai 30 detik | Dihitung ke `BAD_SESSION_CLOSES_BEFORE_RESET` |
|---|---|---|---|
| `Connection Failure (<n>)` / `Connection Failure` | WhatsApp (`CB:failure`) | ya | ya |
| `Stream Errored (<tag>)` dengan code 500 | Baileys (nilai jatuhan) | **tidak** | **tidak** |

`isUnmappedStreamError()` yang memutuskannya: statusnya 500 **dan** kalimat Boom-nya diawali `Stream Errored (`. Kalimat itu dipatok ke Baileys 7.0.0; kalau versi berikutnya mengubah kata-katanya, pencocokannya berhenti cocok dan semua 500 kembali diperlakukan seperti sesi yang ditolak — lebih lambat dari perlunya, **tidak pernah kurang hati-hati**. Arah kerapuhannya memang dipilih begitu.

Dua akibatnya:

- **Jeda sambung ulang.** Penutupan tebakan memakai tangga biasa (`AUTO_RECONNECT_DELAYS_MS`), jadi rung pertamanya 2 detik, bukan 30. Tangganya sendiri yang jadi pengaman kalau penutupannya ternyata beruntun: 2 → 5 → 15 → 60 → 300 → 900 → 1800 detik, dan `reconnectAttempts` baru nol lagi setelah sebuah sambungan terbuka. Risiko 405 (§19.4, kejadian 1 Des) karena itu tidak bertambah: satu sambungan tiap 50 menit jauh di bawah ambang penolakan.
- **Hitungan menuju reset.** Penutupan tebakan **tidak dihitung dan tidak menghapus hitungan** — ia bukan bukti apa-apa soal sesi. Jadi satu `ack` yang jatuh di tengah rentetan penolakan sungguhan tidak menunda vonisnya, dan rentetan `ack` tidak akan pernah mempensiunkan nomor yang sehat.

Kalau sebuah penutupan tebakan ternyata memang fatal, akibatnya nomor itu mencoba terus di tangga (maksimum 30 menit sekali) dan tidak pernah ditandai `requiresReset`. Itu kegagalan yang **lebih aman** daripada sebaliknya: pelajaran §19.5 adalah `requiresReset` yang salah menurunkan nomor dari udara sampai ada orang yang menolong, sedangkan mencoba terus tidak.

Kode `reason` dan `code` yang dilaporkan tidak dilunakkan: log tetap menyebut `bad_session` dan 500 apa adanya, karena itu memang yang dikatakan soketnya. Yang berubah hanya lama menunggunya — perkiraan biaya sesudahnya **±2 menit sehari**, dari 15,8, sepadan dengan penutupan 428 tadi.
