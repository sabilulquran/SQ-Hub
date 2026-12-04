# Runbook: mesin WhatsApp Kirim

**Untuk siapa:** pemegang `kirim_admin` (Kepala HCM) dan siapa pun yang menjaga Mi8. Tidak perlu bisa memprogram.
**Berlaku sejak:** 2026-11-17 (KIRIM-IMPL-005, amandemen ADR-0011).

---

## 1. Apa yang berjalan

| Nama | Apa itu | Di mana |
| --- | --- | --- |
| **Kirim** | Halaman admin dan API: kartu, nomor, antrean, jam kirim, daftar jangan hubungi, kunci API. | Bagian dari SQ Hub, `kirim.sabilulquran.or.id` |
| **Mesin Sabilul Qur'an** (`kirim-wa`) | Program yang benar-benar memegang sesi WhatsApp tiap nomor. Satu program untuk semua nomor. | Proses sendiri di Mi8, hanya bisa dihubungi dari dalam Mi8 |
| **JalurPesan** | Mesin lama. Dipertahankan mati sebagai jalur mundur. | `/srv/jalurpesan` di Mi8 |

Setiap nomor di Kirim memakai **satu** mesin, dan itu bisa berbeda antar nomor. Di halaman **Nomor**, buka sebuah nomor → **Ubah** → bagian "Ganti mesin WhatsApp".

Yang penting dipahami: **satu sesi WhatsApp hanya boleh hidup di satu mesin.** Kalau dua mesin memegang sesi yang sama, WhatsApp akan memutus salah satunya dan sesi bisa rusak.

---

## 2. Membaca status sebuah nomor

Halaman **Nomor** di Kirim menampilkan status tiap nomor:

| Status | Artinya | Yang perlu dilakukan |
| --- | --- | --- |
| **Tersambung** | Nomor hidup dan bisa kirim/terima. | Tidak ada. |
| **Terputus** | Mesin kehilangan sambungan. Mesin mencoba menyambung lagi sendiri — makin lama makin jarang, sampai tiap setengah jam — selama sesi WhatsApp-nya masih ada. | Tunggu 15 menit. Kalau masih terputus, lihat §4. |
| **Menunggu pairing** | Sedang menampilkan kode QR atau kode pairing, menunggu dipindai. | Pindai dari WhatsApp di HP nomor itu. |
| **Belum dipasang** | Nomor ada di Kirim, tapi belum pernah disambungkan ke WhatsApp. | Tekan **Pasang** lalu pindai QR. |
| **Nonaktif** | Nomor sengaja dimatikan. | Tidak ada. |

Status disegarkan sendiri paling lambat satu menit sekali. Setelah menekan tombol, tunggu sebentar lalu muat ulang halaman.

---

## 3. Setelah Mi8 mati atau di-restart

Tidak ada yang perlu dilakukan. Mesin menyimpan kunci sesi tiap nomor di berkas, dan menyambungkan semua nomor sendiri saat nyala kembali — satu per satu, dengan jeda, supaya HP tidak kewalahan. Biasanya semua nomor kembali **Tersambung** dalam 1–2 menit.

Kalau setelah 15 menit ada nomor yang masih **Terputus**, lanjut ke §4.

---

## 4. Menyambungkan ulang sebuah nomor

Urut dari yang paling ringan. Berhenti begitu nomor kembali **Tersambung**.

1. **Tunggu 15 menit.** Mesin mencoba sendiri, berulang kali, selamanya: 2 detik, 5 detik, 15 detik, 1 menit, 5 menit, 15 menit, lalu tiap setengah jam. Kalau WhatsApp sedang menolak sambungan, jeda minimalnya satu menit. Sebagian besar putus pulih tanpa siapa pun menyentuh apa pun.
2. **Periksa HP nomor itu.** WhatsApp di HP harus online, dan di **Perangkat tertaut** harus masih ada perangkat Sabilul Qur'an. Kalau perangkat itu hilang dari daftar, sesi sudah dicabut dari HP: langsung ke langkah 4.
3. **Sambungkan ulang.** Nomor → **Sambungkan ulang**. Ini memakai kunci sesi yang sudah ada; tidak ada kode QR dan perangkat tertaut di HP tidak berubah. Kalau mesin menjawab bahwa sesinya sudah tidak ada, layar menawarkan **Pasang ulang**.
4. **Pasang ulang (pindai QR).** Nomor → **Pasang ulang** → pindai kode QR dari WhatsApp di HP nomor itu (Setelan → Perangkat tertaut → Tautkan perangkat).
   **Riwayat percakapan tidak hilang.** Riwayat ada di basis data Kirim, bukan di sesi WhatsApp. Yang baru hanya sesinya.

> **Sampai 2026-12-02, tombol "Sambungkan ulang" sebenarnya membuang sesi** dan meminta QR — runbook ini pun menjanjikan hal yang salah. Sejak 2026-12-02 ada dua tombol dan namanya jujur: **Sambungkan ulang** memakai sesi yang ada, **Pasang ulang** membuangnya dan minta pindai.

> **Jangan menekan Pasang ulang lebih dulu.** Tiap kali sesi dibuang, satu perangkat tertaut yatim tertinggal di HP, dan WhatsApp hanya mengizinkan **empat**. Kalau daftar Perangkat tertaut di HP sudah penuh perangkat Sabilul Qur'an yang tidak dipakai, cabut yang lama dari HP.

> **Jangan** menekan **Putuskan** untuk memperbaiki nomor yang terputus. Putuskan berarti keluar dari WhatsApp, dan setelah itu wajib pindai QR lagi.

---

## 4a. Kalau SEMUA nomor ditolak 405

Kalau tiap nomor gagal dengan `"code":405` di `kirim_wa.disconnected` dan tidak satu pun pernah berhasil walau sudah lewat jeda setengah jam, itu bukan throttle. Versi WhatsApp Web yang dipakai mesin sudah dipensiunkan WhatsApp.

Lihat versi yang sedang dipakai:

```
grep kirim_wa.listening /srv/sq-hub/logs/kirim-wa.log | tail -1
```

Bandingkan `waWebVersion` di situ dengan versi yang dibawa rilis Baileys terbaru. Kalau tertinggal, perbaikannya menaikkan `@whiskeysockets/baileys` di `apps/kirim-wa/package.json` lalu merilis ulang — menunggu tidak akan menolong. Lihat KIRIM-IMPL-005 §19.4.

Kalau hanya sebagian nomor yang 405 sementara yang lain tetap hidup, itu memang throttle: biarkan, mesin akan berhasil sendiri.

---

## 4b. Kalau satu nomor bilang "perlu pindai ulang" (500 / bad_session)

Sejak 2026-12-03 mesin mencoba sendiri: 500 baru dipercaya setelah empat kali berturut-turut, dan nomor yang sudah bertanda tetap dicoba lagi **satu kali tiap jam** tanpa menghapus kunci apa pun. Jadi tunggu dulu satu jam sebelum memutuskan nomor itu benar-benar perlu QR.

Kalau tidak mau menunggu, dorong satu percobaan sekarang — parkir, lepas parkir, sambung. Tidak ada kunci yang dihapus:

```
cd /srv/sq-hub/shared && set -a && . final.env && set +a
U=http://127.0.0.1:3310/api/v1/platform/tenants/<kode>/device
curl -s -X POST -H "Authorization: Bearer $KIRIM_WA_PLATFORM_KEY" $U/park
curl -s -X POST -H "Authorization: Bearer $KIRIM_WA_PLATFORM_KEY" $U/unpark
curl -s -X POST -H "Authorization: Bearer $KIRIM_WA_PLATFORM_KEY" $U/connect
```

Kalau sesudah itu `reason` tetap `bad_session`, barulah sesinya memang hilang dan nomor itu perlu pindai QR. **Jangan** memakai `/device/reset` sebelum langkah ini dicoba: reset menghapus kunci dan membuat QR jadi satu-satunya jalan. Lihat KIRIM-IMPL-005 §19.5.

Nomor yang dijawab **401** (`logged_out`) lain soal: WhatsApp benar-benar memutus tautannya, tidak ada yang bisa dicoba, dan nomor itu memang harus dipindai ulang.

---

## 4c. Kalau ada lampiran masuk yang tidak muncul

Pesannya sampai tapi fotonya tidak ada. Lihat sebabnya:

```
grep media_download.failed /srv/sq-hub/logs/kirim-wa.log | tail -5
```

Sejak 2026-12-03 barisnya memuat `reason` (kalimat errornya), `status` (kalau host media yang menolak), `mediaType`, `attempt`, dan `retrying`. Berkas diambil dua kali sebelum menyerah.

- `errorType: MediaTooLargeError` — berkasnya memang di atas batas. Bukan kerusakan; minta pengirim mengecilkan.
- Ada `status` 4xx — host media WhatsApp yang menolak, biasanya berkas lama yang sudah dihapus dari server mereka.
- `errorType: TypeError` dengan `reason` — ini kerusakan kode. Bawa kalimat `reason`-nya ke KIRIM-IMPL-005 §19.6.

Lampiran yang gagal tidak bisa diambil ulang belakangan; pesannya tetap ada dengan jenisnya, hanya berkasnya kosong.

---

## 4d. Kalau sebuah nomor putus-nyambung sendiri

Gejalanya: di GUI nomornya **Tersambung**, tapi sesekali pesan tertunda sebentar. Lihat seberapa lama ia bertahan tiap kali:

```
grep -E 'kirim_wa.(connected|disconnected)' /srv/sq-hub/logs/kirim-wa.log | tail -20
```

Sejak 2026-12-03 ada baris `kirim_wa.connected` tiap kali sebuah nomor tersambung. Jarak antara `connected` dan `disconnected` berikutnya adalah lama nomor itu bertahan. **Selang yang sangat teratur** (beda antar-selang di bawah beberapa detik) berarti ada yang berjadwal, bukan jaringan yang labil — contohnya `hcis-3` yang ditutup tepat 2999,3 detik sesudah tersambung, berulang kali, dan hitungannya mulai lagi dari nol setiap mesin di-restart.

Pada baris `disconnected`, yang menjawab "kenapa" adalah `detail`, bukan `code`:

- `detail: "Stream Errored (<tag>)"` — WhatsApp menutup aliran dengan alasan yang tidak dikenali Baileys. `code: 500` di sini **tidak** berarti sesinya rusak; 500 cuma nilai jatuhan. Sejak 2026-12-04 penutupan seperti ini disambung ulang lewat tangga biasa (2 detik, bukan 30) dan tidak dihitung menuju reset — KIRIM-IMPL-005 §19.8. Bawa `<tag>`-nya ke §19.7 kalau tag-nya baru.
- `detail: "Connection Failure (<n>)"` — WhatsApp menolak sesinya dan menyebut alasannya sendiri. Ini yang benar-benar soal sesi.
- `detail: "Connection Failure"` tanpa angka — ditolak tanpa alasan yang disebutkan.
- Tidak ada `detail` sama sekali — soketnya putus tanpa pesan dari WhatsApp (jaringan, ponsel tidur).

Selama `requiresReset` tetap `false` dan nomornya kembali tersambung sendiri, **tidak perlu tindakan apa pun**: §19.5 sudah menahannya. Jangan pernah `/device/reset` karena ini — itu menghapus kunci dan membuat pindai QR jadi satu-satunya jalan kembali.

Berapa lama pulihnya? Bandingkan jam `disconnected` dengan `connected` sesudahnya. Untuk `Stream Errored (...)` dan 428 wajarnya **±4 detik**; kalau sebuah `Stream Errored` sampai ±32 detik, mesinnya masih versi sebelum 2026-12-04 (rilis `hub-1a00a267-20261203` atau lebih lama). Untuk `Connection Failure` 500, ±32 detik memang disengaja.

---

## 5. Memindahkan sebuah nomor antar mesin

Dilakukan satu nomor per langkah, tidak pernah dua sekaligus. Yang bisa dikerjakan dari halaman Kirim:

1. Nomor → **Jeda antrean**. (Tanpa ini, perpindahan ditolak.)
2. Tunggu sampai tidak ada pesan berstatus "diserahkan" di halaman **Antrean** untuk nomor itu.
3. Nomor → **Ubah** → "Ganti mesin WhatsApp" → pilih mesinnya → isi **Alasan** → **Simpan**.
4. Nomor → **Lanjutkan antrean**.
5. Tunggu sampai status kembali **Tersambung** (paling lama satu menit), lalu kirim satu pesan uji.

Kalau nomor tidak mau tersambung di mesin baru, ikuti §4 langkah 4 (Pasang ulang, pindai QR).

**Yang ditolak Kirim, dan mengapa:**

| Pesan | Artinya |
| --- | --- |
| "Jeda antrean nomor ini dulu." | Langkah 1 belum dilakukan. |
| "Masih ada pesan diserahkan yang menunggu status." | Ada pesan yang sudah diberikan ke mesin lama tapi belum jelas terkirim atau belum. Tunggu sampai habis. |
| "Nomor WhatsApp yang sama juga ada di …" | Ada dua nomor Kirim untuk satu akun WhatsApp. Gabungkan dulu ("Pakai nomor yang sudah aktif"), baru pindahkan. Ini penjaga atas kejadian `spmb-2`, waktu kotak masuk SPMB berhenti menerima karena ada dua nomor untuk satu akun. |

**Pemindahan yang menyalin kunci sesi** (supaya tidak perlu pindai QR) melibatkan berkas di Mi8 dan dikerjakan oleh yang memegang akses Mi8; langkahnya ada di KIRIM-IMPL-005 §9.1.

---

## 5a. Kalau sebuah nomor minta dipindai QR setelah pindah mesin

Ini **bisa terjadi** dan bukan tanda ada yang rusak. Memindahkan nomor berusaha membawa sesi WhatsApp-nya ikut pindah, tetapi WhatsApp kadang mencabut tautan perangkatnya saat sambungan berpindah. Terjadi pada nomor HCIS 2026-11-17.

Yang perlu diketahui:

- **Tidak ada cadangan yang bisa menolong.** Cadangan melindungi dari berkas yang hilang, bukan dari tautan yang dicabut WhatsApp. Kalau WhatsApp bilang perangkatnya sudah keluar, satu-satunya jalan adalah memindai QR lagi.
- **Tidak ada pesan yang hilang.** Pesan keluar menunggu di antrean sampai nomor tersambung lagi, lalu dikirim. Pesan masuk tetap di WhatsApp dan diambil saat sesi hidup.
- **Riwayat percakapan tidak hilang.** Riwayat ada di basis data Kirim, bukan di sesi WhatsApp.
- Karena itu: **pindahkan nomor hanya ketika ada yang siap memindai QR**, terutama nomor HCIS yang dipakai HCIS, Karir, Keluarga, dan SPMB sekaligus.

Caranya: kartu nomor itu, lalu **Pasang ulang**, lalu pindai kode QR dari WhatsApp di HP nomor tersebut (Setelan, Perangkat tertaut, Tautkan perangkat).

## 6. Yang tidak boleh dilakukan

- **Jangan menghapus folder `/srv/sq-hub/shared/kirim-wa/auth/`** atau isinya. Di situlah kunci sesi tiap nomor. Menghapusnya berarti setiap nomor harus dipindai QR ulang.
- **Jangan menyalakan JalurPesan kembali untuk nomor yang sudah pindah.** Dua mesin memegang satu sesi akan memutus dan bisa merusak sesinya.
- **Jangan menekan Putuskan atau Pasang ulang** hanya untuk "menyegarkan" sebuah nomor; keduanya membuang sesi. **Sambungkan ulang** aman.
- **Jangan merilis pada jam 19 UTC** (jam 02.00 WIB): itu jam backup.
- **Jangan mengirim pesan uji ke nomor itu sendiri lewat Kirim.** Chat ke diri sendiri tidak pernah mendapat tanda terima, jadi pesannya menggantung di antrean dan menahan penggantian mesin. Kirim pesan uji ke nomor yayasan yang lain.
- **Jangan dua orang menyentuh layar Nomor bersamaan**, dan jangan menekan "Sambungkan ulang" ketika ada yang sedang memindahkan nomor. Dua jalur yang berjalan bersamaan membuat nomor ganda, dan itu yang dulu membuat kotak masuk SPMB tuli.

---

## 7. Kalau mesin mati sama sekali

Gejalanya: semua nomor jadi **Terputus** bersamaan, dan pesan menumpuk di halaman **Antrean** tanpa ada yang gagal.

Tidak ada pesan yang hilang. Pesan keluar menunggu di antrean dan dikirim setelah mesin hidup; pesan masuk tetap di WhatsApp dan diambil saat sesi tersambung kembali.

Pengawas Mi8 menyalakan ulang mesin yang mati dalam waktu sekitar dua menit, sendiri. Kalau setelah 10 menit semua nomor masih terputus, itu untuk yang memegang akses Mi8:

```bash
ssh mi8vps-root "chroot /data/local/ubuntu26 /usr/bin/env PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3310/health"
```

`200` berarti mesin hidup dan masalahnya bukan di situ. Apa pun selain `200` berarti mesin mati; pengawas akan menyalakannya, dan kalau tidak, jalankan `/data/local/mi8vps/sq-core-launch.sh kirim-wa`.

---

## 8. Bagi pemanggil API dari luar

Tidak ada yang berubah. Alamat, kunci `krm_…`, bentuk permintaan dan jawaban, serta webhook tetap sama pada kedua mesin. Dokumentasinya tetap [`panduan-api-gateway-aplikasi-luar.md`](panduan-api-gateway-aplikasi-luar.md) dan halaman publik `kirim.sabilulquran.or.id/dokumentasi-api`.
