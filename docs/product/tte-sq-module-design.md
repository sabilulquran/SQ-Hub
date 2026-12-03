# TTE SQ — Rancangan modul tanda tangan elektronik (PRD)

**Status:** DRAFT / DISCOVERY. Dokumen ini tidak mengizinkan implementasi, pembelian, atau perubahan production.
**Spesifikasi:** TTE-001 (usulan). Spesifikasi implementasi belum ada.
**Tanggal:** 2026-10-20 (revisi 0)
**Terkait:** ADR-0001 (batas platform), ADR-0003 (Keycloak), ADR-0006 (stack), ADR-0007 (Organization Directory), ADR-0011 + `kirim-sq-module-design.md` (pola modul di SQ Hub), HUB-IMPL-012 (perangkat tepercaya TOTP), `docs/security/security-baseline.md`

## 1. Dasar

### 1.1 Masalah

Surat dan dokumen yayasan masih ditandatangani basah atau ditempel gambar tanda tangan hasil pindai. Gambar pindaian mudah disalin ke dokumen lain, dan penerima tidak punya cara memastikan dokumen itu memang dikeluarkan yayasan dan isinya belum diubah.

Tanda tangan elektronik tersertifikasi dari PSrE (Privy, VIDA, Peruri, dan lainnya) menyelesaikan masalah itu, tetapi berbayar per tanda tangan atau per langganan, dan integrasi API-nya hanya untuk klien berkontrak (§2.1). Untuk sebagian besar dokumen administratif, kekuatan hukum setingkat itu tidak diperlukan.

### 1.2 Hasil yang dituju

1. Pejabat yayasan bisa menandatangani dokumen PDF secara elektronik dari SQ Core, dengan login Akun SQ.
2. Setiap dokumen yang ditandatangani punya **QR verifikasi**. Siapa pun yang memindainya bisa melihat apakah dokumen itu sah, siapa yang menandatangani, kapan, dan apakah sudah dicabut.
3. Perubahan isi dokumen setelah ditandatangani **bisa dideteksi**.
4. Dokumen penting tetap bisa memakai TTE tersertifikasi dari PSrE secara manual, dan hasilnya tercatat di tempat yang sama.

### 1.3 Asumsi yang belum diverifikasi

> **DISCOVERY.** Belum ada pendataan jenis dan jumlah dokumen. Sebelum spesifikasi implementasi dibuat, perlu dicek ke Sekretariat dan pimpinan unit: jenis surat apa yang paling sering ditandatangani, berapa per bulan, siapa saja penanda tangannya, dan berapa yang benar-benar butuh kekuatan hukum penuh. Hitungan kapasitas di dokumen ini memakai perkiraan 300 dokumen/bulan @ 300 KB.

## 2. Keputusan Product Owner

Keputusan yang sudah diambil dalam diskusi 2026-10-20:

| # | Keputusan |
| --- | --- |
| 1 | SQ Core membangun modul TTE **internal** sendiri. Hasilnya berkategori **TTE tidak tersertifikasi**. |
| 2 | **Tidak ada integrasi API berbayar** dengan PSrE. |
| 3 | Dokumen biasa memakai TTE internal; dokumen penting boleh memakai TTE tersertifikasi dari PSrE. |
| 4 | Tahap sekarang adalah perancangan. Belum ada implementasi. |

### 2.1 Temuan yang membentuk keputusan di atas

Penelusuran 2026-10-20 (angka dari artikel ulasan, bukan daftar harga resmi; lihat Lampiran A):

| Layanan | Harga yang ditemukan | Catatan |
| --- | --- | --- |
| Privy personal | Gratis (terbatas), Rp 54.000/bulan, atau Rp 395.000/tahun | Tanda tangan tanpa batas untuk satu orang, lewat aplikasi |
| Privy enterprise | Mulai Rp 175.000/bulan; paket kuota 1.500 TTD ≈ Rp 32,3 jt | ≈ Rp 21.500 per tanda tangan |
| VIDA | Gratis 10 TTD/bulan per orang; enterprise Rp 175.000/bulan | |
| e-Meterai | ± Rp 12.000 per keping | Tambahan, hanya untuk dokumen wajib bermeterai |
| BSrE (BSSN) | Gratis | Untuk instansi pemerintah. Yayasan swasta kemungkinan tidak memenuhi syarat |

Kuota gratis dan paket personal hanya bisa dipakai **lewat aplikasi PSrE secara manual**. Akses API (contoh: Privy Digital Signature API Suite) diatur lewat perjanjian layanan merchant. Karena itu jalur tersertifikasi di modul ini dirancang **manual**: unduh, tanda tangani di aplikasi PSrE, unggah kembali (§6.5).

## 3. Dua tingkat TTE

Dasar hukum: UU ITE (UU 11/2008 sebagaimana diubah terakhir dengan UU 1/2024) Pasal 11, dan PP 71/2019 Pasal 59–60.

| | **Tidak tersertifikasi** (TTE SQ) | **Tersertifikasi** (PSrE) |
| --- | --- | --- |
| Dibuat oleh | SQ Core | Aplikasi PSrE yang terdaftar di Komdigi |
| Identitas penanda tangan dibuktikan oleh | Akun SQ (login ulang + TOTP) | e-KYC PSrE terhadap data Dukcapil |
| Bukti di dalam berkas | QR + sidik jari SHA-256 tercatat di SQ Core | Tanda tangan digital PAdES di dalam PDF, terbaca di Adobe Reader |
| Kekuatan pembuktian | Sah, tetapi harus dibuktikan bila disengketakan | Paling kuat |
| Biaya | Tidak ada biaya lisensi | Kuota gratis atau langganan per penanda tangan |
| Cocok untuk | Surat keterangan, surat tugas, bukti pendaftaran, kuitansi, sertifikat kegiatan, notula yang disahkan | Perjanjian kerja, kontrak vendor, MoU, dokumen yang mungkin dibawa ke pengadilan |

Tingkat TTE ditetapkan **per jenis dokumen** oleh `tte_admin`, bukan dipilih bebas setiap kali, supaya dokumen penting tidak lolos lewat jalur yang lebih lemah.

## 4. Batas tanggung jawab

| Urusan | **TTE SQ** | **Di luar modul** |
| --- | --- | --- |
| Isi dokumen | Menerima PDF final apa adanya | Penerbit menyusun isinya (Word, aplikasi domain, dll.) |
| Nomor surat | Mencatat nomor yang diisi penerbit | Penomoran agenda surat milik Sekretariat |
| QR dan kotak tanda tangan | Membubuhkan ke PDF | — |
| Identitas penanda tangan | Memakai Akun SQ dan Keycloak | Keycloak menjalankan login ulang dan TOTP (ADR-0003) |
| Jabatan penanda tangan | Menyimpan snapshot dari Organization Directory saat menandatangani | HCIS tetap pemilik fakta organisasi (ADR-0007) |
| Persetujuan | Mencatat siapa menyetujui sidik jari berkas yang mana, kapan | — |
| Verifikasi | Halaman publik per dokumen | — |
| Pencabutan | Status dan alasan pencabutan | Keputusan mencabut milik penerbit/pimpinan |
| TTE tersertifikasi | Menyimpan hasil unggahan dan sidik jarinya | Aplikasi PSrE yang menandatangani |
| Pemberitahuan | Menitip ke Kirim SQ (WA) dan e-mail | Kirim SQ yang mengirim |

Yang **tidak** dibangun:

- otoritas sertifikat (CA) sendiri, atau tanda tangan PAdES dengan sertifikat buatan yayasan (§11, R3);
- integrasi API PSrE berbayar (keputusan #2);
- penyunting atau templat surat;
- penomoran agenda surat dan arsip persuratan umum;
- gambar tanda tangan hasil pindai (§14 #10).

## 5. Letak

Mengikuti pola Kirim SQ (ADR-0011): **modul `tte` di SQ Hub** (API dan web), bukan aplikasi atau proses baru. Mi8 tidak punya memori lega (`sq-core-capacity-and-migration-plan.md`), dan TTE adalah kapabilitas lintas domain.

Pembenaran menurut ADR-0001 tidak bergantung pada konsumen yang belum ada: **R1 sudah dipakai langsung oleh staf** untuk mengunggah dan menandatangani surat. Konsumen API dari aplikasi lain menyusul di R2.

Konsekuensi: tabel berawalan `tte_`, rute `/api/tte/*` (staf), `/internal/tte/*` (aplikasi lain, R2), dan halaman verifikasi publik. Modul tidak mengimpor modul SQ Hub lain kecuali auth, Application Access, dan pembaca Organization Directory, supaya bisa diekstrak kelak.

## 6. Alur

### 6.1 Status dokumen

```text
draf ──ajukan──► menunggu_ttd ──semua setuju──► sah ──cabut──► dicabut
  │                   │
  └──hapus            ├──penanda tangan menolak──► ditolak
                      └──penerbit membatalkan───► dibatalkan
```

Hanya dokumen berstatus `sah` yang PDF finalnya boleh diunduh dan dibagikan.

### 6.2 Penerbitan (R1: unggah manual)

1. Penerbit mengunggah **PDF final**, memilih jenis dokumen, mengisi nomor surat dan perihal.
2. Penerbit memilih penanda tangan (dari daftar yang diizinkan `tte_admin`) dan urutannya.
3. Penerbit menempatkan kotak tanda tangan di halaman PDF dengan klik. Pratinjau dirender di peramban dengan pdf.js, jadi server tidak terbebani.
4. Saat **Ajukan**, server:
   - membuat kode dokumen acak (§9);
   - membubuhkan setiap kotak: QR, tulisan *Ditandatangani secara elektronik oleh*, nama, jabatan, dan alamat verifikasi singkat;
   - menghitung **SHA-256** dari berkas hasil bubuhan. Inilah sidik jari yang akan disetujui semua penanda tangan;
   - menyimpan berkas itu dan tidak pernah mengubahnya lagi.

Kotak tanda tangan **tidak memuat waktu tanda tangan**. Waktu baru diketahui setelah orang menyetujui, dan menambahkannya ke PDF berarti mengubah berkas dan sidik jarinya. Waktu dan status ditampilkan di halaman verifikasi. Dengan begitu satu dokumen cukup punya satu sidik jari, berapa pun jumlah penanda tangannya.

Isi kotak tersebut tidak berarti dokumen sudah sah. Karena itu berkas tidak bisa diunduh sebelum statusnya `sah`; pratinjau untuk penanda tangan diberi tanda air *DRAF — belum ditandatangani* yang dirender di peramban, bukan di berkas yang disimpan.

### 6.3 Penandatanganan

1. Penanda tangan mendapat pemberitahuan (Kirim SQ/e-mail) dan membuka daftar dokumen yang menunggunya.
2. Ia melihat dokumen persis seperti yang tersimpan, beserta potongan sidik jarinya.
3. Ia mencentang *Saya telah membaca dan menyetujui isi dokumen ini*, lalu menekan **Tanda tangani**.
4. SQ Hub meminta **login ulang di Akun SQ dengan TOTP**, walaupun sesi masih aktif dan perangkatnya sudah tepercaya (HUB-IMPL-012). Mekanismenya memakai step-up standar Keycloak (`acr_values`/Level of Authentication, `max_age=0`), bukan MFA buatan sendiri (AGENTS.md §5). **TBD:** perlu diuji bahwa alur ini memaksa TOTP di perangkat tepercaya.
5. Setelah kembali, server mencatat: `issuer + sub`, nama dan jabatan (snapshot Organization Directory beserta versinya), sidik jari berkas, waktu server, `auth_time` dan `acr` dari token, alamat IP, dan user agent.
6. Bila semua penanda tangan sudah setuju, status menjadi `sah` dan penerbit diberi tahu.

Penanda tangan juga bisa **menolak** dengan alasan. Dokumen yang ditolak tidak bisa dihidupkan lagi; perbaikan berarti dokumen baru.

### 6.4 Verifikasi

QR berisi URL pendek, misalnya `https://tte.sabilulquran.or.id/v/<kode>` (§14 #2). Halaman verifikasi bersifat publik, tanpa login, dan menampilkan:

- status besar: **SAH**, **DICABUT** (beserta tanggal dan kategori alasan), **MENUNGGU TANDA TANGAN**, atau **TIDAK DIKENAL**;
- penerbit (unit), jenis dokumen, nomor surat, perihal, tanggal terbit;
- setiap penanda tangan: nama, jabatan saat menandatangani, dan waktu;
- tingkat TTE, dengan keterangan jujur: *Tanda tangan elektronik tidak tersertifikasi yang diterbitkan Yayasan Sabilul Quran melalui SQ Core*;
- **pencocokan berkas:** pengunjung memilih berkas PDF yang ia pegang, peramban menghitung SHA-256-nya dengan WebCrypto, lalu membandingkannya dengan sidik jari tercatat. Berkas **tidak diunggah** ke server.

Pencocokan berkas menjawab kelemahan utama QR: QR bisa difotokopi dan ditempel ke dokumen palsu. Untuk dokumen cetak yang tidak punya berkas, pengunjung membandingkan nomor, perihal, dan nama yang tampil dengan kertas di tangannya.

### 6.5 Jalur tersertifikasi manual

Untuk jenis dokumen bertingkat **tersertifikasi**:

1. Langkah 1–4 §6.2 sama: QR dibubuhkan **sebelum** penandatanganan PSrE. Setelah ditandatangani PSrE, berkas tidak boleh diubah lagi.
2. Penanda tangan mengunduh berkas, menandatanganinya di aplikasi PSrE dengan akunnya sendiri (kuota gratis atau paket personal), lalu mengunggah hasilnya ke TTE SQ.
3. Server menyimpan berkas hasil PSrE dan sidik jarinya sebagai berkas resmi. Bila tanda tangan PSrE ditambahkan sebagai *incremental update*, berkas asli menjadi awalan berkas hasil, sehingga server bisa memastikan isinya tidak berubah. **TBD:** perlu dites apakah aplikasi PSrE yang dipakai menyimpan secara incremental.
4. Halaman verifikasi menampilkan *Ditandatangani secara tersertifikasi melalui PSrE <nama>* dan menyarankan pemeriksaan panel tanda tangan di Adobe Reader.

R1 tidak memeriksa keabsahan tanda tangan PAdES-nya sendiri; itu tanggung jawab PSrE dan pembaca PDF.

## 7. Kesesuaian dengan UU ITE Pasal 11 ayat (1)

| Syarat | Cara TTE SQ memenuhinya |
| --- | --- |
| a. Data pembuatan TTE terkait hanya kepada penanda tangan | Persetujuan terikat pada `issuer + sub` Akun SQ milik satu orang; akun bersama dilarang |
| b. Data pembuatan TTE saat penandatanganan hanya dalam kuasa penanda tangan | Login ulang + TOTP di perangkat penanda tangan saat itu juga (§6.3) |
| c. Perubahan TTE setelah penandatanganan dapat diketahui | Catatan persetujuan tidak bisa diubah lewat aplikasi; perubahan apa pun tercatat di audit (§9) |
| d. Perubahan informasi elektronik setelah penandatanganan dapat diketahui | Sidik jari SHA-256 dan pencocokan berkas di halaman verifikasi |
| e. Ada cara mengidentifikasi penanda tangan | Akun SQ terhubung ke data pegawai HCIS lewat Organization Directory |
| f. Ada cara menunjukkan persetujuan penanda tangan | Centang persetujuan + tombol tanda tangani + login ulang, semuanya tercatat |

> **DISCOVERY.** Pemetaan ini adalah tafsiran penyusun, bukan pendapat hukum. Layak dimintakan tinjauan singkat dari penasihat hukum yayasan sebelum R1 dipakai untuk dokumen ke pihak luar.

## 8. Data yang disimpan

Sketsa, bukan skema final:

| Entitas | Isi pokok |
| --- | --- |
| `tte_document_type` | Nama, tingkat TTE, siapa boleh menerbitkan, apakah nama subjek disamarkan di halaman publik, masa berlaku opsional |
| `tte_document` | Kode publik, jenis, nomor, perihal, unit penerbit, status, sidik jari, lokasi berkas, waktu-waktu status |
| `tte_signer_slot` | Dokumen, urutan, penanda tangan yang diminta, posisi kotak (halaman, x, y) |
| `tte_signature` | Slot, `issuer + sub`, nama dan jabatan snapshot + versi Organization Directory, sidik jari yang disetujui, waktu, `auth_time`, `acr`, IP, user agent |
| `tte_certified_upload` | Dokumen, PSrE, sidik jari berkas hasil PSrE, pengunggah, waktu |
| `tte_revocation` | Dokumen, pencabut, kategori alasan, catatan internal, waktu |
| `tte_audit` | Sesuai `security-baseline.md` §Audit |

Berkas PDF disimpan di disk, bukan di database.

## 9. Keamanan dan privasi

- **Kode dokumen:** acak minimal 128 bit (contoh: 22 karakter base62), tidak berurutan, supaya tidak bisa ditebak atau disisir. QR tetap kecil (versi 4–5, koreksi galat M) dan terbaca pada ukuran ± 2,5 cm.
- **Halaman verifikasi:** dibatasi laju per IP, `noindex`, dan tidak menampilkan isi dokumen. Pengunduhan berkas dari halaman publik mati secara bawaan (§14 #6).
- **Data pribadi subjek dokumen** (siswa, calon siswa, pegawai): nama subjek di halaman publik bisa disamarkan per jenis dokumen.
- **Akses berkas:** hanya penerbit, penanda tangan, dan `tte_admin`. Pengunduhan tercatat di audit.
- **Kriptografi:** R1 hanya memakai SHA-256 dan tidak menyimpan kunci privat apa pun. Penambahan kunci (R3) wajib melalui tinjauan tambahan (AGENTS.md §9).
- **Pemalsuan domain:** QR palsu bisa mengarah ke domain tiruan. Halaman verifikasi menampilkan domain resmi secara mencolok, dan panduan verifikasi untuk penerima menekankan pemeriksaan alamat `sabilulquran.or.id`.
- **Akun bersama dilarang** untuk penanda tangan (§7 butir a).

## 10. Peran

| Peran | Kewenangan |
| --- | --- |
| `tte_admin` | Mengatur jenis dokumen dan tingkat TTE-nya, daftar penanda tangan yang diizinkan, dan pencabutan atas permintaan pimpinan |
| Penerbit | Mengunggah dokumen, menempatkan kotak, mengajukan, membatalkan sebelum sah, mencabut dokumen terbitannya |
| Penanda tangan | Menyetujui atau menolak dokumen yang ditujukan kepadanya; mengunggah hasil PSrE untuk jalur tersertifikasi |
| Publik | Membuka halaman verifikasi dan mencocokkan berkas |

## 11. Tahapan

Disusun agar setiap tahap berguna sendiri.

### R1 — Unggah, tanda tangani, verifikasi

Semua alur §6, untuk dokumen yang diunggah staf secara manual, termasuk jalur tersertifikasi manual (§6.5).

Acceptance criteria usulan:

1. Penerbit bisa mengunggah PDF, memilih penanda tangan, menempatkan kotak, dan mengajukan.
2. Setelah diajukan, berkas tersimpan tidak berubah dan sidik jarinya tercatat.
3. Penanda tangan wajib login ulang dengan TOTP sebelum persetujuan tercatat, juga di perangkat tepercaya.
4. Berkas final hanya bisa diunduh setelah semua penanda tangan setuju.
5. Halaman verifikasi menampilkan status yang benar untuk dokumen sah, menunggu, dan dicabut, serta kode yang tidak dikenal.
6. Pencocokan berkas berjalan di peramban tanpa mengunggah berkas, dan menolak berkas yang diubah satu bait pun.
7. Jalur tersertifikasi menyimpan berkas hasil PSrE dan menampilkannya di halaman verifikasi.

### R2 — Konsumen dari aplikasi lain

Aplikasi lain mengirim PDF buatannya beserta posisi kotak dan penanda tangan lewat `/internal/tte/*` dengan identitas layanan (AGENTS.md §5), lalu mengambil berkas final setelah sah. Kandidat konsumen, **belum dikonfirmasi pemilik modulnya**: HCIS (surat keterangan kerja, surat tugas), SPMB (bukti pendaftaran, surat penerimaan), Keuangan (kuitansi resmi, ADR-0011), Rapat SQ (notula yang disahkan), Karir SQ (surat penawaran kerja, jalur tersertifikasi).

Prasyarat: minimal satu konsumen nyata dengan pemilik yang jelas. Saat ini belum ada aplikasi SQ yang membuat PDF di server, jadi cara pembuatan PDF di sisi konsumen ikut perlu diputuskan.

### R3 — Opsional, tanpa tenggat

- **Segel catatan:** server menandatangani setiap catatan persetujuan dengan kunci Ed25519 yang disimpan di luar database, supaya pengubahan langsung di database pun ketahuan.
- **Tanda tangan PAdES dengan sertifikat yayasan** dinilai **tidak layak**: Adobe Reader akan menampilkan *validity unknown* karena sertifikatnya tidak tepercaya, dan itu lebih membingungkan penerima daripada QR.
- **Integrasi API PSrE** ditinjau ulang hanya bila ada anggaran (keputusan #2).

## 12. Kapasitas

- **Memori:** pembubuhan QR memakai pustaka PDF murni JavaScript (misalnya `pdf-lib`) di proses SQ Hub API. Tidak ada Chromium atau headless browser. Tambahan memori sementara diperkirakan beberapa puluh MiB per dokumen yang sedang diproses. **ASUMSI**, perlu diukur.
- **Disk:** 300 dokumen/bulan × 300 KB ≈ 90 MB/bulan ≈ 1,1 GB/tahun. Mengikuti gerbang disk yang sama dengan Kirim SQ (`KIRIM-IMPL-001`).
- **Cadangan:** berkas sah adalah arsip resmi dan wajib masuk cadangan off-host.

## 13. Risiko

| Risiko | Penanganan |
| --- | --- |
| QR disalin ke dokumen palsu | Pencocokan berkas di halaman verifikasi; untuk cetakan, halaman menampilkan nomor, perihal, dan nama untuk dibandingkan (§6.4) |
| Penerima menganggap TTE SQ setara tersertifikasi | Halaman verifikasi menyebut tingkatnya dengan jujur (§6.4) |
| Dokumen penting ditandatangani lewat jalur lemah | Tingkat TTE ditetapkan per jenis dokumen oleh `tte_admin` (§3) |
| Akun penanda tangan dipakai orang lain | Login ulang + TOTP setiap tanda tangan; akun bersama dilarang |
| Step-up Keycloak ternyata tidak bisa memaksa TOTP di perangkat tepercaya | Uji dulu sebelum spesifikasi R1 (§6.3 TBD) |
| Domain verifikasi mati atau diambil alih | Hostname baru lewat tunnel Mi8; bila layanan dipensiunkan, DNS-nya wajib dihapus (pelajaran insiden `ppdb`) |
| Data pribadi siswa tampil di halaman publik | Penyamaran nama per jenis dokumen; tanpa unduhan publik |
| Tafsiran UU ITE keliru | Tinjauan penasihat hukum sebelum dipakai untuk dokumen ke pihak luar (§7) |

## 14. Keputusan terbuka

| # | Pertanyaan | Saran |
| --- | --- | --- |
| 1 | Nama modul | **TTE SQ**. Istilah TTE sudah dikenal staf, sejalan dengan Kirim SQ dan Rapat SQ |
| 2 | Alamat verifikasi | `tte.sabilulquran.or.id/v/<kode>`. DNS lewat tunnel Mi8, di akun Cloudflare pemilik zona |
| 3 | Siapa `tte_admin` | Sekretariat yayasan |
| 4 | Siapa boleh menjadi penanda tangan | Daftar yang diatur `tte_admin`: pengurus yayasan dan pimpinan unit, bukan semua staf |
| 5 | Wajib TOTP setiap tanda tangan | Ya, tanpa pengecualian perangkat tepercaya |
| 6 | Isi halaman verifikasi publik | Metadata saja, nama subjek disamarkan untuk dokumen tentang siswa/calon siswa, tanpa unduhan berkas |
| 7 | Retensi berkas sah | Selamanya, dengan cadangan off-host |
| 8 | Jenis dokumen pertama | Surat keterangan dan surat tugas dari Sekretariat |
| 9 | Penandatanganan atas nama (a.n./u.b.) | Tidak di R1. Ditinjau setelah R1 dipakai nyata |
| 10 | Gambar tanda tangan hasil pindai di kotak | Tidak dipakai. Mudah disalin dan memberi kesan keliru bahwa gambarnya yang membuat sah |

## 15. Langkah berikutnya

1. Product Owner memutuskan §14 #1–#5.
2. Pendataan singkat ke Sekretariat untuk mengganti asumsi §1.3 dengan angka nyata.
3. Dua tes kecil, masing-masing kurang dari setengah hari:
   - **Keycloak:** pastikan step-up bisa memaksa TOTP di perangkat tepercaya (§6.3).
   - **PSrE:** dengan akun gratis VIDA atau Privy, tanda tangani satu PDF yang sudah diberi QR, lalu periksa apakah QR tetap utuh dan apakah berkas asli menjadi awalan berkas hasil (§6.5).
4. Baru setelah itu: ADR bila diperlukan, lalu spesifikasi `HUB-IMPL-0xx` untuk R1 saja.

Sebelum langkah 1–3 selesai, tidak ada kode yang ditulis.

## Lampiran A — Sumber

- UU ITE Pasal 11; PP 71/2019 Pasal 59–60
- Harga Privy dan VIDA: Bisnis.com (2026-05-05, "Ini 5 Rekomendasi Aplikasi Tanda Tangan Elektronik untuk Bisnis"), detikInet, Pojok Papua; Bisnis.com (2024-05-06, paket berlangganan Privy)
- Privy Digital Signature API Suite: `privy.id/api-suite`; ketentuan merchant: `privy.id/doc/KETENTUAN_UMUM_PERJANJIAN_LAYANAN_PRIVY.pdf`
- BSrE: Hukumonline "Sertifikasi Elektronik oleh BSSN"; Standar Pelayanan Sertifikat Elektronik (SIPPN MenPAN)

Angka dari sumber pihak ketiga perlu diverifikasi ulang langsung ke PSrE sebelum dipakai sebagai dasar keputusan belanja.
