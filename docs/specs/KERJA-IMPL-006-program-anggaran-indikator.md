# KERJA-IMPL-006 — Program, anggaran rencana, versi anggaran, dan indikator

**Status:** ACCEPTED (agent, atas instruksi tetap owner 2026-10-26/27 dan benchmark Dynamics 365 10 Desember 2026). Isi yang belum diputuskan owner ditandai `DRAFT`.
**Aplikasi:** Kerja SQ (folder kode `kerja`), berjalan di proses Hub menurut ADR-0014 D6
**Tanggal:** 2026-12-10
**Depends on:**
- [ADR-0017](../architecture/adr/0017-shared-dimension-vocabulary.md) dan [DIM-001](../domain/dimensi-bersama.md) — dimensi Unit, Sumber Dana, Program, Pos
- [KERJA-001](../product/kerja-sq-module-design.md) §14 nomor 14 — program kerja tahunan per unit (R3)
- [KERJA-IMPL-001](KERJA-IMPL-001-r1-papan-kerja.md) §7.3 — peran ruang dan aturan 404/403/409
- ADR-0007 dan HUB-IMPL-018 — Organization Directory (unit dan rantai induk)

Dibangun dalam tiga tahap, masing-masing satu PR yang di-merge sebelum tahap berikutnya dibuka:

| Tahap | Isi | Migration |
| --- | --- | --- |
| **A** | Program → kegiatan → baris anggaran rencana; kartu ditautkan ke kegiatan; tempat realisasi | `0038_kerja_program.sql` |
| **B** | Versi anggaran: diajukan → disetujui / ditolak / ditarik; versi tidak bisa diubah | `0039_kerja_anggaran_versi.sql` |
| **C** | Indikator program: baseline, target, aktual bertanggal; ringkasan per program | `0040_kerja_indikator.sql` |

## 1. Tujuan

Unit sudah punya papan untuk pekerjaan harian, tetapi belum punya tempat untuk **rencana tahunannya**: program kerja apa, kegiatan apa saja, berapa biayanya, dan apa ukuran keberhasilannya. Hari ini semuanya hidup di dokumen RKA yang tidak tersambung ke kartu yang mengerjakannya.

KERJA-IMPL-006 menambah tiga hal, mengikuti pola yang dibenchmark (Business Central Projects, Project Operations budget versions, Outcome Management):

1. **Program → kegiatan → baris anggaran rencana.** Rencana dipisah dari realisasi; realisasi kelak diimpor dari Keuangan dengan dimensi yang sama (§3.6).
2. **Versi anggaran yang disetujui** dan tidak bisa diubah. Revisi selalu menjadi versi baru (§4).
3. **Indikator** dengan baseline, target, dan aktual per periode (§5).

### 1.1 Beda dengan rancangan yang ada

Spesifikasi diikuti; bedanya dicatat di sini dan di KERJA-001 §14 nomor 14.

| Rancangan | Bentuk di sini | Alasan |
| --- | --- | --- |
| KERJA-001 §14 nomor 14: "sasaran/objektif **lintas ruang**" yang mengikat kartu dengan rollup kemajuan | Program milik **satu ruang tetap**; hanya kartu di ruang yang sama yang bisa ditautkan ke kegiatannya. Rollup kemajuan dari kartu tetap ada | KERJA-001 §7.3 nomor 2 menjadikan ruang batas kerahasiaan. Menautkan kartu lintas ruang membuka judul kartu ke orang di luar ruangnya; ditunda sampai ada aturan yang jelas (`DRAFT`, §8) |
| KERJA-001 §14 nomor 14 menempatkan objektif di R3 | Dibangun sekarang, mendahului sisa R3 (check-in, tautan Rapat SQ/Aset SQ, usulan ruang) | Keputusan owner atas benchmark 10 Desember 2026: kosakata dimensi dan anggaran program harus ada sebelum Keuangan dibangun |
| KERJA-001 §14 nomor 14 tidak menyebut uang atau ukuran | Ditambah anggaran rencana, versi, dan indikator | Benchmark 10 Desember 2026, rekomendasi untuk Kerja SQ |
| KERJA-001 §3: hierarki tugas berhenti di kartu dan butir ceklis | Tetap. Program dan kegiatan **bukan lapis tugas**: kegiatan mengelompokkan kartu dan baris anggaran; tugasnya tetap kartu | Tidak ada sub-sub-tugas baru |

## 2. Pengguna, layar, dan rute

| Rute | Layar | Pengguna | Aksi utama |
| --- | --- | --- | --- |
| `/ruang/:id/program` | Daftar program ruang, per tahun | anggota ruang tetap | Buat program (pj) |
| `/program/:id` | Program: kegiatan, baris anggaran (lembar kerja), kemajuan kartu, realisasi | anggota ruang | Tambah kegiatan / baris anggaran |
| `/program/:id` bagian Versi (B) | Riwayat versi; ajukan versi | anggota ruang | Ajukan versi |
| `/persetujuan` (B) | Versi yang menunggu keputusan saya | calon penyetuju | Setujui / tolak |
| `/anggaran-versi/:id` (B) | Satu versi beku beserta barisnya | anggota ruang, calon penyetuju | Setujui / tolak / tarik |
| `/program/:id` bagian Indikator (C) | Indikator dengan baseline, target, aktual | anggota ruang | Catat nilai |

Pintu masuk: tombol **Program** di kepala papan, hanya di ruang tetap. Ruang panitia tidak punya program (ADR-0017 A-05).

Pola yang dipakai: `PageHeader` + `Panel` dan baris tabel seperti halaman Berkas dan Cetakan; dialog untuk formulir pendek. Di HP, tabel baris anggaran menjadi daftar kartu bertumpuk.

## 3. Tahap A — program, kegiatan, baris anggaran

### 3.1 Bentuk data (`0038_kerja_program.sql`)

| Tabel | Isi |
| --- | --- |
| `kerja_sumber_dana` | Salinan baca-saja DIM-001 §3: `kode` (PK), `nama`, `pembatasan` (`tanpa`/`dengan`), `aktif` |
| `kerja_pos` | Salinan baca-saja DIM-001 §4: `kode` (PK), `nama`, `jenis` (`pendapatan`/`belanja`), `akun_eksternal` (boleh kosong), `aktif` |
| `kerja_program_nomor` | Penghitung kode per tahun: `tahun` (PK), `terakhir` |
| `kerja_program` | `ruang_id`, `unit_id` (disalin dari ruang saat dibuat), `kode` (`PRG-<tahun>-<nnn>`, unik, tetap), `tahun`, `nama`, `uraian`, `mulai`, `selesai`, `status` (`aktif`/`selesai`/`batal`), dibuat dan diperbarui oleh/pada |
| `kerja_kegiatan` | `program_id`, `nama`, `uraian`, `mulai`, `selesai`, `urutan` |
| `kerja_anggaran_baris` | Lembar kerja (draf) anggaran: `program_id`, `program_kode`, `unit_id`, `kegiatan_id`, `uraian`, `pos`, `sumber_dana`, `volume`, `satuan`, `harga_satuan`, `jumlah` (dihitung), `bulan` (boleh kosong), `urutan` |
| `kerja_anggaran_realisasi` | Tempat realisasi dari Keuangan (§3.6). Belum ada penulisnya |
| `kerja_program_riwayat` | Satu baris per perubahan program, kegiatan, dan baris anggaran: aksi, aktor, pada, nilai lama dan baru |
| `kerja_kartu.kegiatan_id` | Kolom baru, boleh kosong |

Aturan dimensi ADR-0017 D4 ditegakkan **database**, bukan hanya kode:

- `program_kode` dan `unit_id` pada baris anggaran memakai foreign key gabungan ke `kerja_program (id, kode, unit_id)`: aturan `tetap`.
- `pos` dan `sumber_dana` wajib dan ber-foreign key ke salinan katalog: kode yang tidak dikenal ditolak. Kode **nonaktif** ditolak kode pada baris baru atau saat diubah, tetapi tetap sah pada baris lama (ADR-0017 D3).
- Uang dalam bilangan bulat rupiah. `jumlah = round(volume × harga_satuan)`, kolom terhitung; `volume` > 0 dengan dua desimal, `harga_satuan` ≥ 0.
- `bulan`, bila diisi, adalah tanggal 1 sebuah bulan di dalam tahun program.

### 3.2 Kode program

`PRG-<tahun>-<nnn>` (ADR-0017 A-03). Nomor diambil dari `kerja_program_nomor` dengan kunci baris di dalam transaksi pembuatan, jadi dua program yang dibuat bersamaan tidak pernah mendapat kode yang sama. Nomor tidak dipakai ulang; program yang batal tetap memegang kodenya. Lebih dari 999 program setahun ditolak (`409`).

### 3.3 Izin

| Tindakan | pj | anggota | peninjau | bukan anggota |
| --- | --- | --- | --- | --- |
| Melihat program, kegiatan, anggaran, kemajuan, realisasi | ya | ya | ya | 404 |
| Membuat program, mengubahnya, menandainya selesai/batal/aktif kembali | ya | 403 | 403 | 404 |
| Menambah, mengubah, menghapus kegiatan dan baris anggaran | ya | ya | 403 | 404 |
| Menautkan dan melepas kartu dari kegiatan | ya | ya | 403 | 404 |

- Ruang panitia: membuat program `409 program_hanya_ruang_tetap`.
- Ruang arsip: semua tulisan `409 ruang_diarsipkan` (sama dengan KERJA-IMPL-001).
- Program `selesai` atau `batal`: kegiatan dan baris anggarannya hanya bisa dibaca (`409 program_tidak_aktif`) sampai pj mengaktifkannya kembali.
- Kegiatan yang masih punya baris anggaran tidak bisa dihapus (`409 kegiatan_punya_anggaran`). Kartu yang tertaut dilepas saat kegiatannya dihapus.

### 3.4 Kartu dan kegiatan

`PUT /kartu/:id/kegiatan` dengan `{ kegiatan_id }` atau `{ kegiatan_id: null }`. Kegiatan harus milik program **aktif** di **ruang yang sama** dengan kartu; selain itu `400 kegiatan_tidak_tersedia`. Perubahan dicatat di riwayat kartu (`ubah_kegiatan`). Kartu yang diarsipkan tidak bisa diubah (`409`, sama dengan KERJA-IMPL-001).

Kemajuan kegiatan = jumlah kartu tertaut yang tidak diarsipkan, dipilah `terbuka` / `tuntas` / `batal` / `ditunda` menurut `selesai_jenis`. Program menjumlahkan kegiatannya.

### 3.5 API

| Metode dan jalur | Isi |
| --- | --- |
| `GET /dimensi` | Salinan katalog Sumber Dana dan Pos (termasuk yang nonaktif, ditandai) |
| `GET /ruang/:id/program?tahun=` | Program ruang beserta total lembar kerja dan kemajuan |
| `POST /ruang/:id/program` | Buat program (pj) |
| `GET /program/:id` | Program, kegiatan, baris anggaran, kemajuan, total per Pos dan Sumber Dana, realisasi |
| `PATCH /program/:id` | Ubah nama, uraian, tanggal, status (pj) |
| `POST /program/:id/kegiatan` · `PATCH /kegiatan/:id` · `DELETE /kegiatan/:id` | Kegiatan |
| `POST /kegiatan/:id/anggaran` · `PATCH /anggaran/:id` · `DELETE /anggaran/:id` | Baris anggaran |
| `GET /ruang/:id/kegiatan` | Kegiatan program aktif di ruang ini, untuk pemilih di panel kartu |
| `PUT /kartu/:id/kegiatan` | Tautkan atau lepas |
| `GET /program/:id/ekspor.csv` | Lembar kerja dengan empat kolom dimensi (ADR-0017 D6) |

Penolakan isian (semua `400` kecuali disebut lain):

- Pos atau Sumber Dana yang tidak ada di katalog: `kode_tidak_dikenal`. Kode yang sudah nonaktif pada baris baru atau saat kode baris diganti: `kode_nonaktif`; baris lama yang memakainya tetap sah dan tetap bisa diubah volume atau harganya (ADR-0017 D3).
- `bulan` di luar tahun program: `bulan_di_luar_tahun`. Tanggal selesai sebelum tanggal mulai: `tanggal_terbalik`.
- Volume 0,01 sampai 100.000, dua desimal; harga satuan rupiah bulat 0 sampai 10.000.000.000. Batas ini menjaga jumlah satu baris tetap bilangan bulat yang tepat di JavaScript; total program hanya tepat di bawah 2^53 rupiah, jauh di atas skala anggaran yayasan.
- Nomor program tahun itu sudah 999: `409 nomor_program_habis`.
- Menautkan ulang kartu ke kegiatan yang sudah tertaut adalah no-op walau programnya sudah tidak aktif; melepas tautan selalu boleh. `DELETE /kegiatan/:id` menjawab `{ ok, kartuDilepas }`, dan tiap kartu yang dilepas mendapat baris riwayat `ubah_kegiatan`.

### 3.6 Tempat realisasi

`kerja_anggaran_realisasi` menyimpan baris yang kelak diimpor dari Keuangan: empat dimensi, tanggal, jumlah (boleh negatif untuk pembalikan), keterangan, dan `rujukan_keuangan` yang unik supaya impor ulang tidak menggandakan. Tidak ada layar, API tulis, atau proses impor di spesifikasi ini: bentuk contract-nya ditetapkan saat Keuangan dibangun (ADR-0017 D7). Layar program menampilkan "Realisasi belum tersambung ke Keuangan" selama tabelnya kosong, dan menjumlahkan per Pos bila sudah berisi.

### 3.7 Ekspor

CSV berpemisah titik koma, UTF-8 dengan BOM, satu baris per baris anggaran: `program`, `unit`, `kegiatan`, `uraian`, `pos`, `akunEksternal`, `sumberDana`, `volume`, `satuan`, `hargaSatuan`, `jumlah`, `bulan`. Kepala berkas memuat versi katalog (`DIM-001 r0`). Isi sel yang diawali `=`, `+`, `-`, atau `@` diberi petik tunggal di depan supaya tidak dijalankan sebagai rumus.

## 4. Tahap B — versi anggaran

### 4.1 Bentuk

Lembar kerja tahap A **adalah** drafnya. **Ajukan** membekukan isi lembar kerja saat itu menjadi versi bernomor (`1`, `2`, …) berstatus `diajukan`. Penyetuju memutuskan persis isi yang ia lihat; lembar kerja tetap bisa disunting sesudahnya tanpa mengubah versi.

```text
lembar kerja (draf) ──ajukan──► versi n: diajukan ──setujui──► disetujui  (berlaku, beku selamanya)
                                         ├──tolak (alasan wajib)──► ditolak
                                         └──tarik (pengaju / pj)──► ditarik
```

| Tabel (`0039_kerja_anggaran_versi.sql`) | Isi |
| --- | --- |
| `kerja_anggaran_versi` | `program_id`, `nomor`, `status`, `total`, pengaju dan waktunya, catatan, **calon penyetuju** beserta versi Directory saat diajukan, pemutus, waktu, dan alasan |
| `kerja_anggaran_versi_baris` | Salinan baris saat diajukan, termasuk nama kegiatan dan keempat dimensi |

- Satu program paling banyak punya satu versi `diajukan` (indeks unik parsial). Mengajukan lagi saat masih ada yang menunggu: `409`.
- Isi versi dan barisnya **tidak bisa diubah atau dihapus**; trigger database menolak `UPDATE` dan `DELETE` pada baris versi, dan pada versi hanya mengizinkan perpindahan status dari `diajukan`.
- Versi yang **berlaku** adalah versi `disetujui` bernomor terbesar. Revisi = mengajukan lagi, menghasilkan versi baru.
- Lembar kerja kosong tidak bisa diajukan.

### 4.2 Siapa menyetujui (`DRAFT`)

Mengikuti AGENTS.md §6, Kerja SQ menyimpan **snapshot calon penyetuju** saat versi diajukan, dan keputusan diperiksa terhadap snapshot itu; perubahan struktur sesudahnya tidak menulis ulang persetujuan yang berjalan. Aturan bawaan (KERJA-IMPL-006 A-01):

1. Telusuri unit induk program di Organization Directory, mulai dari induk langsung, naik terus.
2. Pada unit induk pertama yang punya ruang tetap aktif dengan **pj** selain pengaju, calon penyetuju adalah pj ruang itu.
3. Bila tidak ada unit induk yang memenuhi, calon penyetuju adalah pj ruang program itu sendiri, selain pengaju.
4. Bila tetap kosong, pengajuan ditolak `409 penyetuju_tidak_ada` dengan penjelasan.

Penyetuju harus orang yang berbeda dari pengaju (dibandingkan per orang). Ia boleh bukan anggota ruang program: hak bacanya terbatas pada program dan versi yang menunggu keputusannya, dan pada versi yang pernah ia putuskan.

### 4.3 Izin

| Tindakan | Siapa |
| --- | --- |
| Mengajukan versi | pj atau anggota ruang program; program aktif |
| Menyetujui / menolak | Calon penyetuju dalam snapshot, masih pegawai aktif dan masih punya akses Kerja, bukan pengaju |
| Menarik | Pengaju atau pj ruang program |
| Melihat versi | Anggota ruang program; calon penyetuju versi itu selama menunggu; orang yang menyetujui atau menolaknya |

Orang lain mendapat 404. Anggota ruang yang bukan calon penyetuju mendapat `403` saat mencoba memutus; orang yang struktur barunya menjadikan dia pj unit induk sesudah versi diajukan tetap orang luar untuk versi itu (404).

### 4.4 API dan layar (dibangun 2026-12-11)

| Metode dan rute | Isi |
| --- | --- |
| `GET /program/:id/versi` | Versi program, terbaru dulu; `berlaku` (versi disetujui bernomor terbesar); `dapatMengajukan` |
| `POST /program/:id/versi` | Ajukan `{ catatan? }` → `{ id, nomor, penyetuju }` |
| `GET /anggaran-versi/:id` | Satu versi beku: baris per kegiatan, ringkasan per Pos dan Sumber Dana, penyetuju dan dasarnya, `dapatMemutus`, `dapatMenarik` |
| `POST /anggaran-versi/:id/setujui` · `/tolak { alasan }` · `/tarik` | Keputusan dan penarikan |
| `GET /anggaran-versi/:id/ekspor.csv` | Kolom sama dengan §3.7, kepala berkas memuat nomor dan status versi |
| `GET /persetujuan` | Versi yang menunggu keputusan saya, dan 20 yang terakhir saya putuskan |

`/context` membawa `persetujuanMenunggu`; tab **Persetujuan** muncul di navigasi Kerja hanya bila angkanya lebih dari nol (atau saat halamannya dibuka). Bagian Versi berada di bawah ringkasan pada halaman program.

Penolakan: unit program tidak dikenal Organization Directory `409 unit_tidak_dikenal` (gagal tertutup, bukan diam-diam jatuh ke pj ruang sendiri); lembar kerja kosong `409 anggaran_kosong`; masih ada versi menunggu `409 versi_masih_diajukan`; tidak ada penyetuju `409 penyetuju_tidak_ada`; versi sudah diputus atau ditarik `409 versi_sudah_diputus`; menyetujui versi dari program yang tidak aktif `409 program_tidak_aktif` atau ruang yang diarsipkan `409 ruang_diarsipkan` (menolak tetap boleh, supaya versi tidak menggantung); alasan penolakan kosong `400`.

Database juga menegakkan: versi hanya dibuat berstatus `diajukan`; perubahan apa pun harus memindahkan status dari `diajukan`; hanya orang dalam `penyetuju` (dan bukan pengaju) yang bisa tercatat sebagai pemutus; `alasan` hanya ada pada versi `ditolak`. Revisi katalog (`katalog`) dan kode akun eksternal tiap baris dibekukan bersama versi, sehingga ekspor versi yang disetujui tidak berubah bila DIM-001 direvisi.

Perbedaan dari bentuk §4.1 yang dicatat: versi juga menyimpan `program_kode`, `unit_id`, `penyetuju_dasar`, dan `katalog` (aturan A-01 yang menghasilkan calon, unit, dan ruangnya), supaya baris versi membawa keempat dimensi lewat foreign key komposit seperti baris lembar kerja. Ekspor CSV per versi adalah tambahan kecil di luar §4.1: bentuknya sama dengan §3.7 dan memberi Keuangan anggaran yang disetujui tanpa membaca lembar kerja yang masih berubah.

## 5. Tahap C — indikator

### 5.1 Bentuk (`0040_kerja_indikator.sql`)

| Tabel | Isi |
| --- | --- |
| `kerja_indikator` | `program_id`, `nama`, `satuan`, `periode_jenis` (`bulan`/`triwulan`/`semester`/`tahun`), `arah` (`naik`/`turun`), `urutan`, `aktif` |
| `kerja_indikator_nilai` | `indikator_id`, `jenis` (`baseline`/`target`/`aktual`), `periode` (tanggal awal periode), `nilai`, `catatan`, dicatat oleh/pada |

- Nilai **hanya ditambah**: koreksi adalah baris baru untuk jenis dan periode yang sama, dan yang berlaku adalah yang terakhir dicatat. Trigger menolak `UPDATE` dan `DELETE`. Riwayatnya terbaca.
- `periode` harus awal periode menurut `periode_jenis` (1 Januari/April/Juli/Oktober untuk triwulan, 1 Januari/Juli untuk semester, 1 Januari untuk tahun).
- Baseline berlaku satu per indikator: baseline terakhir yang dicatat.

### 5.2 Ringkasan per program

Untuk tiap indikator aktif: baseline, target dan aktual periode terakhir yang punya aktual (atau target terdekat bila belum ada aktual), dan **capaian** = (aktual − baseline) ÷ (target − baseline), dibatasi 0–999%, kosong bila target sama dengan baseline atau salah satunya belum ada. Rumus yang sama berlaku untuk arah `turun`, karena tanda pembilang dan penyebutnya ikut berbalik. Daftar program di ruang menampilkan jumlah indikator yang sudah mencapai target.

### 5.3 Izin

Membuat dan mengubah indikator serta mencatat nilai: pj dan anggota ruang program, program aktif. Peninjau membaca. Bukan anggota 404.

### 5.4 API dan layar (dibangun 2026-12-11)

| Metode dan rute | Isi |
| --- | --- |
| `GET /program/:id/indikator` | Ringkasan §5.2 per indikator (aktif dulu): baseline, target, aktual (masing-masing `{ periode, nilai }` atau kosong), `capaian`, `tercapai`; `dapatKerja` |
| `POST /program/:id/indikator` | `{ nama, satuan, periode_jenis, arah }` |
| `PATCH /indikator/:id` | Sebagian dari `{ nama, satuan, periode_jenis, arah, aktif }` |
| `POST /indikator/:id/nilai` | `{ jenis, periode: "YYYY-MM-01" (tahun 2000–2100), nilai (|nilai| ≤ 10^11, ≤ 4 desimal), catatan? }` |
| `GET /indikator/:id/nilai` | Nilai yang pernah dicatat, terbaru dulu (urutan pencatatan), dengan pencatat dan waktunya; 500 terbaru, `terpotong` bila lebih |

`GET /ruang/:id/program` membawa `indikator: { total, tercapai }` per program (indikator aktif saja). Layar: tabel ringkas di kolom utama halaman program, di atas kegiatan, dengan "Catat nilai", "Riwayat", dan "Nonaktifkan" per baris; daftar program menulis "x/y indikator mencapai target".

Penolakan: periode bukan awal periode jenisnya, atau nilai **aktual** untuk periode yang belum berjalan, `400 periode_tidak_sah` (yang pertama juga ditolak trigger); program selesai/batal `409 program_tidak_aktif`; ruang arsip `409 ruang_diarsipkan`; indikator nonaktif `409 indikator_nonaktif`; mengganti `periode_jenis` indikator yang sudah punya nilai `409 periode_tetap` (juga ditolak trigger, agar nilai lama tetap selaras). Riwayat program: `indikator_dibuat`, `indikator_diubah` (hanya kolom yang berubah), `nilai_dicatat`.

Tafsiran yang dicatat (`DRAFT`, bisa diubah tanpa migration):
- "Target terdekat" bila belum ada aktual = target periode berjalan atau sesudahnya yang paling awal; bila tidak ada, target terakhir. Periode berjalan dihitung menurut tanggal WIB.
- Aktual yang periodenya tidak punya target: target dan capaian kosong, belum dianggap tercapai.
- Bila target sama dengan baseline, atau target berada di sisi yang salah dari baseline untuk arahnya (naik dengan target di bawah baseline, turun dengan target di atasnya), capaian kosong tetapi `tercapai` tetap dinilai menurut arah. Capaian dibulatkan ke bawah satu desimal, sehingga tidak pernah tampil 100% sebelum target tercapai.
- Nilai aktual tidak bisa dicatat untuk periode yang belum berjalan (WIB). Nilai tidak bisa dihapus, jadi salah ketik tahun ke depan akan menguasai ringkasan selamanya; target boleh untuk periode mana pun.
- Mengganti `arah` setelah ada nilai dibolehkan; `tercapai` untuk nilai lama ikut dinilai ulang. Jenis periode tidak bisa diganti (lihat penolakan).
- Layar membaca angka cara Indonesia: titik untuk ribuan, koma untuk desimal ("1.250,5"); satu titik dengan selain tiga angka di belakangnya ("7.5") dibaca desimal; selain itu ditolak, dan nilai yang akan dicatat ditampilkan sebelum disimpan.
- Indikator nonaktif tidak dihitung di daftar program dan tidak menerima nilai baru; riwayatnya tetap terbaca. Indikator tidak dihapus.

## 6. Riwayat dan audit

Setiap perubahan program, kegiatan, baris anggaran, pengajuan, keputusan versi, dan pencatatan indikator menulis `kerja_program_riwayat` dengan aktor dan waktu. Riwayat disimpan selamanya, seperti riwayat kartu (KERJA-IMPL-001 D-5). Isi uraian panjang tidak disalin ke riwayat, hanya tanda bahwa ia berubah.

## 7. Uji

Integrasi API di `kerja.integration.test.ts`, untuk tiap tahap:

- izin per peran (pj, anggota, peninjau, bukan anggota) dan per keadaan (ruang panitia, ruang arsip, program tidak aktif);
- kode program berurutan per tahun dan tidak ganda;
- baris anggaran dengan Pos atau Sumber Dana tidak dikenal, nonaktif, atau dimensi yang tidak sama dengan programnya ditolak, termasuk lewat SQL langsung untuk aturan yang ditegakkan database;
- jumlah dihitung database; ekspor CSV membawa empat dimensi dan menetralkan rumus;
- kartu hanya tertaut ke kegiatan di ruang yang sama;
- (B) versi beku: `UPDATE`/`DELETE` lewat SQL ditolak; pengaju tidak bisa menyetujui; snapshot penyetuju dipakai walau struktur berubah; satu versi menunggu per program;
- (C) nilai hanya ditambah; periode harus awal periode; capaian dihitung benar untuk arah naik dan turun.

Uji web menutup daftar program, halaman program, dan (B, C) bagian versi dan indikator, termasuk keadaan kosong, memuat, dan galat.

## 8. Asumsi (`DRAFT`)

| ID | Bawaan | Alasan |
| --- | --- | --- |
| A-01 | Penyetuju versi = pj ruang tetap unit induk terdekat; jatuh ke pj ruang program sendiri | Memakai peran yang sudah ada (pj) dan rantai unit dari Directory; atasan menyetujui rencana bawahan |
| A-02 | Hanya pj yang membuat program dan mengubah statusnya; anggota menyusun kegiatan dan baris anggaran | Program adalah komitmen unit; penyusunan rincian biasanya dikerjakan TU dan wakil |
| A-03 | Kartu hanya bisa ditautkan ke kegiatan di ruang yang sama | §1.1; ruang adalah batas kerahasiaan |
| A-04 | Setiap baris anggaran berada di bawah satu kegiatan | Pola Program → tugas → baris; biaya umum program diletakkan di kegiatan "Umum" |
| A-05 | Satuan volume bebas (orang, kali, paket); dua desimal | RKA yayasan memakai satuan campuran |
| A-06 | Indikator dan nilainya tidak ikut versi anggaran | Target bisa direvisi tanpa mengajukan ulang anggaran |
| A-07 | Tidak ada flag rilis tersendiri; fitur ikut `KERJA_ENABLED` | Sama dengan butir R2 lain; tanpa data, layar hanya menampilkan keadaan kosong |

## 9. Yang sengaja tidak dikerjakan

Impor realisasi dan contract dengan Keuangan; komitmen anggaran; program lintas ruang dan kartu lintas ruang; penerima manfaat sebagai tabel; persetujuan bertingkat; laporan ke Portal Organ (menyusul lewat wajah Laporan Kerja SQ di R3); impor RKA dari spreadsheet.

## 10. Rilis dan pemulihan

Tiap migration hanya menambah tabel dan kolom yang boleh kosong; tidak ada data lama yang dibaca, dipindah, atau dihapus, kecuali `0038` yang mengganti CHECK aksi `kerja_riwayat` dengan daftar yang lebih panjang. Rilis lama SQ Hub tidak membaca tabel baru, jadi rollback aplikasi tidak butuh perubahan data. Rollback skema tertulis di kepala tiap migration. Rilis ke production diatur sesi rilis, bukan spesifikasi ini.

## Riwayat

| Tanggal | Perubahan |
| --- | --- |
| 2026-12-10 | Ditulis bersama tahap A |
| 2026-12-11 | Tahap B dibangun (§4.4); perbaikan review independen #285: pemutus dibatasi snapshot di database, katalog dan akun eksternal dibekukan per versi, unit tak dikenal gagal tertutup |
| 2026-12-11 | Tahap C dibangun (§5.4); perbaikan review independen #288: aktual periode mendatang ditolak, capaian kosong bila target berlawanan arah, angka dibaca cara Indonesia |
