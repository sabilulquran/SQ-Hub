# ADR-0017: Kosakata Dimensi Bersama — Unit, Sumber Dana, Program, Pos

**Status:** ACCEPTED 2026-12-10. Diambil agent pelaksana di bawah instruksi berdiri owner 2026-10-26/27 untuk memutuskan arsitektur tanpa menunggu dan melapor sesudahnya. Butir bertanda `DRAFT` (§Asumsi) adalah bawaan yang belum dikonfirmasi owner.
**Tanggal:** 2026-12-10
**Katalog nilai:** [DIM-001](../../domain/dimensi-bersama.md) (`docs/domain/dimensi-bersama.md`)
**Pemakai pertama:** Kerja SQ, baris anggaran rencana program (KERJA-IMPL-006, ditulis sesudah ADR ini)
**Terkait:** ADR-0007 (Organization Directory), ADR-0009 (Ringkasan Yayasan), ADR-0014 D6 (letak aplikasi); KEU-001 `keuangan-module-design.md` §4–§5; SOS-001 `sosial-dakwah-module-design.md` §4, §6; KERJA-001 `kerja-sq-module-design.md` §14 nomor 14; Aset SQ ROADMAP M6
**Benchmark:** Business Central *Dimensions* (dimension set, default dimension dengan aturan Code Mandatory / Same Code / No Code) dan keputusan owner 10 Desember 2026 "Keuangan tanpa buku besar (opsi A)" di `reports/Benchmark Microsoft Dynamics untuk SQ Suite.md`. Yang ditiru hanya pola datanya; tidak ada produk Microsoft yang dipakai.

## Konteks

Owner memilih opsi A: Keuangan tidak membangun buku besar. Laporan ISAK 335 disusun akuntan atau sistem di luar SQ Suite; Keuangan mencatat anggaran, kas, dan pengeluaran yang **bertanda dimensi** lalu mengekspornya. Kerja SQ akan memegang anggaran program sebagai angka rencana, dan realisasinya kelak datang dari Keuangan dengan kode yang sama. Microsoft memperingatkan bahwa mengganti dimensi utama belakangan berarti menulis ulang semua entri, jadi kosakatanya dikunci **sebelum** baris anggaran pertama ditulis.

Yang sudah ada menentukan bentuknya:

| Fakta | Di mana |
| --- | --- |
| Unit sudah dirujuk dengan ID Directory `hcis:org-node:<uuid>` di tiga aplikasi | Kerja SQ `kerja_ruang.unit_id`; Aset SQ `assets.owning_unit_ref`; produser HCIS `organization-directory/producer.ts` |
| HCIS punya `organization_nodes.integration_code`, teks bebas opsional, unik per change set, **tidak** diterbitkan Directory dan dinyatakan bukan kunci identitas | HCIS migration `0019_dynamic_organization.sql`; `docs/domain/organization-directory-publishing.md` |
| Keuangan sudah menamai **Sumber Dana** ("peruntukan uang, bukan akun akuntansi") dan **Pos**; pagu per periode × unit × Sumber Dana × Pos. Masih desain, belum ada kode | KEU-001 §4, R2 dan R4 |
| Sosial & Dakwah memakai kata "program" untuk **program donasi**; tiap pasangan program × akad menjadi satu Sumber Dana di Keuangan | SOS-001 §4, §6 |
| SPMB memakai kata "program" untuk **program pendidikan** (fullday, boarding) | KEU-001 §6.1 |
| Kerja SQ menjadwalkan "program kerja tahunan per unit" pada R3 | KERJA-001 §14 nomor 14, KERJA-IMPL-002 D-22 |
| HCIS akan mengirim ringkasan gaji per unit ke Keuangan | KEU-001 §6.3 |
| Aset SQ baru menyentuh keuangan pada M6, setelah kepemilikan akuntansi jelas | Aset SQ `docs/product/ROADMAP.md` M6 |

## Keputusan

### D1 Empat dimensi, nama tetap

| Dimensi | Kunci di data | Artinya | Yang **bukan** dimensi ini |
| --- | --- | --- | --- |
| **Unit** | `unit` | Unit organisasi yang menjalankan atau menanggung | Ruang panitia Kerja SQ, lokasi fisik aset |
| **Sumber Dana** | `sumber_dana` / `sumberDana` | Asal dan peruntukan uang, dengan sifat pembatasan ISAK 335 (`tanpa` / `dengan` pembatasan) | Rekening kas/bank (itu Akun Keuangan), akun akuntansi |
| **Program** | `program` | Program kerja yang menjadi tujuan pemakaian uang; baris tanpa program adalah beban umum/pendukung | Program donasi Sosial (itu Sumber Dana), program pendidikan SPMB, kelas sekolah |
| **Pos** | `pos` | Jenis pendapatan atau belanja, dengan pemetaan ke kode akun eksternal | Akun buku besar (tidak ada buku besar, opsi A) |

Kata "program" tetap dipakai SPMB dan Sosial dalam arti masing-masing; di data yang dipertukarkan, hanya dimensi Program yang memakai kunci `program`.

### D2 Pemilik dan bentuk kode

| Dimensi | Pemilik nilai | Bentuk kode | Contoh | Nilai awal |
| --- | --- | --- | --- | --- |
| Unit | **HCIS** (ORG-004), disebarkan Organization Directory | ID unit Directory `hcis:org-node:<uuid>` — buram dan stabil (ADR-0007) | `hcis:org-node:6f1c…` | Seluruh node Directory. Tidak ada daftar di sini |
| Sumber Dana | **Keuangan** (KEU-001 R2) | `^[A-Z][A-Z0-9-]{1,19}$`, plus atribut `pembatasan` | `UMUM`, `OTA` | DIM-001 §3, `DRAFT` |
| Program | **Kerja SQ** | `PRG-<tahun>-<nnn>`, diberikan Kerja SQ saat program dibuat | `PRG-2027-004` | Program yang dibuat di Kerja SQ. Tidak ada daftar awal |
| Pos | **Keuangan** (KEU-001 R4) | `^[A-Z][A-Z0-9-]{1,19}$`, plus atribut `jenis` (`pendapatan` / `belanja`) dan `akun_eksternal` | `HONOR`, `KONSUMSI` | DIM-001 §4, `DRAFT` |

Tidak ada aplikasi yang membuat atau menyunting unit selain HCIS. Kode singkat unit yang terbaca manusia (`integration_code` HCIS) boleh tampil di layar dan berkas ekspor setelah Directory menerbitkannya, tetapi **tidak pernah menjadi kunci** yang disimpan.

### D3 Aturan kode

Berlaku untuk Sumber Dana, Program, dan Pos:

1. Kode tidak pernah diganti, tidak dipakai ulang, dan tidak berganti arti. Nama boleh diubah.
2. Nilai dinonaktifkan, tidak dihapus. Nilai nonaktif tetap sah pada baris lama, tetapi ditolak pada baris baru.
3. Pemetaan Pos ke `akun_eksternal` boleh berubah tanpa menyentuh baris yang sudah tercatat; ekspor memakai pemetaan yang berlaku saat ekspor dibuat dan mencatatnya di berkas.

Unit mengikuti aturan Directory: node yang nonaktif atau berakhir masuk tombstone dan tetap sah pada baris lama.

### D4 Aturan per jenis baris

Pola *default dimension* Business Central, empat aturan:

| Aturan | Padanan BC | Artinya |
| --- | --- | --- |
| `wajib` | Code Mandatory | Harus terisi nilai yang aktif |
| `tetap` | Same Code | Harus terisi dan sama dengan nilai pada induknya; tidak bisa diubah di baris |
| `kosong` | No Code | Harus kosong |
| `bebas` | — | Boleh kosong |

| Jenis baris | Aplikasi | Unit | Sumber Dana | Program | Pos |
| --- | --- | --- | --- | --- | --- |
| Baris anggaran rencana program | Kerja SQ | `tetap` (unit ruang program) | `wajib` | `tetap` (program) | `wajib` |
| Baris realisasi impor dari Keuangan | Kerja SQ | `tetap` | `wajib` | `tetap` | `wajib` |
| Pagu anggaran unit | Keuangan R4 | `wajib` | `wajib` | `bebas` | `wajib` |
| Penerimaan kas | Keuangan R2 | `wajib` | `wajib` | `bebas` | `wajib` |
| Pengeluaran (voucher, uang muka kegiatan) | Keuangan R3 | `wajib` | `wajib` | `bebas` | `wajib` |
| Transfer antar akun | Keuangan R2 | `bebas` | `wajib` | `kosong` | `kosong` |
| Ringkasan gaji per unit | HCIS → Keuangan | `wajib` | `kosong` (dipilih Keuangan saat membayar) | `kosong` | `tetap` `GAJI` |
| Perolehan aset | Aset SQ M6 → Keuangan | `tetap` (`owning_unit_ref`) | `wajib` | `bebas` | `tetap` `ASET` |
| Donasi dikonfirmasi | Sosial → Keuangan | `wajib` | `tetap` (dari program donasi × akad) | `bebas` | `tetap` `PDP-DONASI` |

Hanya dua baris pertama yang dibangun sekarang. Baris lain mengikat aplikasinya saat dibangun; aplikasi itu boleh mengetatkan `bebas` menjadi `wajib`, tetapi tidak melonggarkan aturan lain tanpa merevisi ADR ini.

Aplikasi yang memiliki baris menegakkan aturannya sendiri. Penerima impor menolak baris yang melanggar aturan atau memuat kode yang tidak ia kenal; baris itu tidak pernah dipetakan diam-diam ke nilai lain.

### D5 Penyimpanan: empat kolom eksplisit

Setiap baris yang bertanda dimensi menyimpan empat kolom bernama tetap (`unit`, `sumber_dana`, `program`, `pos`; boleh berawalan sesuai tabel). **Tidak** dibuat tabel *dimension set* generik: dimensinya empat dan tetap, dan tabel generik adalah abstraksi yang belum dibutuhkan (AGENTS.md §4). Keuangan boleh memakai dimension set di dalam database-nya sendiri bila kelak butuh dimensi tambahan; di luar database, kontraknya tetap empat kunci ini.

Menambah dimensi kelima memerlukan ADR baru; kolomnya bertambah dengan aturan `bebas` untuk baris lama, sehingga tidak ada entri yang ditulis ulang.

### D6 Pertukaran antar aplikasi

Setiap ekspor, impor, dan API yang membawa uang memuat empat kode itu dengan kunci `unit`, `sumberDana`, `program`, `pos`, ditambah `akunEksternal` dan versi katalog pada ekspor Keuangan. Kerja SQ mengimpor realisasi dari Keuangan dengan kunci itu ditambah tanggal dan rujukan Keuangan yang unik; Kerja SQ tidak pernah menyunting realisasi. Bentuk berkas ekspor ke penyusun laporan dikunci setelah alat di sisi akuntan diketahui (benchmark, bagian opsi A).

### D7 Siapa memakai apa

| Aplikasi | Peran terhadap dimensi |
| --- | --- |
| **HCIS** | Pemilik Unit. Ringkasan gaji ke Keuangan membawa Unit (ID Directory) dan Pos `GAJI`; tidak menyimpan Sumber Dana atau Program. Unit lama `organizational_units` dipetakan ke node lewat `legacy_unit_id` yang sudah ada |
| **Aset SQ** | `owning_unit_ref` sudah menjadi Unit; tidak ada perubahan sekarang. Pada M6, perolehan aset membawa Sumber Dana dan Pos `ASET`, Program bila dibeli untuk program |
| **Keuangan** | Pemilik Sumber Dana dan Pos, termasuk pemetaan Pos ke kode akun eksternal. Setiap baris uangnya membawa empat kolom. Menerima katalog Program dari Kerja SQ lewat contract layanan |
| **Kerja SQ** | Pemilik Program. Baris anggaran rencana memakai keempat dimensi; menyimpan salinan baca-saja Sumber Dana dan Pos (D8) |
| **Sosial & Dakwah** | Tiap program donasi × akad menjadi satu Sumber Dana di Keuangan (sudah di SOS-001). Program donasi boleh menunjuk satu Program bawaan bila dananya membiayai program kerja tertentu |
| **Portal Organ / Ringkasan Yayasan** | Menampilkan agregat per dimensi dari wajah Laporan tiap aplikasi; tidak menyimpan dimensi sendiri |

Contract layanan katalog Program (Kerja SQ → Keuangan) dan katalog Sumber Dana/Pos (Keuangan → pemakai) dibangun saat Keuangan dibangun, bukan sekarang: satu pemakai nyata dulu.

### D8 Penjaga katalog sementara

Keuangan belum punya kode. Sampai Keuangan R2 berjalan:

1. Daftar resmi Sumber Dana dan Pos adalah **DIM-001** di repo ini. Perubahan lewat PR yang menyebut persetujuan pemegang anggaran (A-08).
2. Aplikasi yang membutuhkannya (sekarang hanya Kerja SQ) menyimpan **salinan baca-saja** yang diisi migration dari DIM-001. Tidak ada layar untuk menyuntingnya.
3. Saat Keuangan dibangun, migration pertamanya memuat kode yang sama dari DIM-001, lalu Keuangan menjadi satu-satunya penulis dan menerbitkan katalognya lewat contract. Salinan di Kerja SQ disegarkan dari sana, dan DIM-001 dibekukan dengan rujukan ke Keuangan.

Karena kodenya tidak berubah saat serah terima, tidak ada baris yang ditulis ulang.

## Asumsi (DRAFT, bukan keputusan owner)

| ID | Bawaan yang diambil | Alasan |
| --- | --- | --- |
| A-01 | Daftar awal Sumber Dana di DIM-001 §3 (delapan nilai, termasuk `BOS` yang belum dipastikan penerimanya) | Tidak ada dokumen yang mendaftarnya; disusun dari KEU-001 dan SOS-001 |
| A-02 | Daftar awal Pos di DIM-001 §4, dengan `akun_eksternal` kosong | Pemetaan akun milik akuntan; kolomnya ada sejak awal supaya ekspor tidak dirombak |
| A-03 | Kode Program `PRG-<tahun>-<nnn>`, nomor urut per tahun, diberikan saat dibuat | Terbaca manusia, cukup untuk ratusan program per tahun, tahun memudahkan pemilahan |
| A-04 | Sifat pembatasan tiap Sumber Dana di DIM-001 §3 | Pemisahan "dengan / tanpa pembatasan" ISAK 335; dipastikan akuntan |
| A-05 | Program hanya ada di ruang tetap (yang punya Unit). Pekerjaan panitia ditanggung unit pemilik programnya | Ruang panitia tidak punya Unit (KERJA-001 §5.1), dan D4 mewajibkan Unit |
| A-06 | Program `bebas` pada baris Keuangan: kosong berarti beban umum/pendukung | Selaras dengan penyajian beban per fungsi (program vs. umum) |
| A-07 | Sumber Dana untuk gaji dipilih Keuangan saat membayar, bukan HCIS | HCIS tidak tahu uang mana yang dipakai |
| A-08 | Persetujuan perubahan katalog sampai Keuangan berjalan: Kepala Keuangan, dicatat di deskripsi PR | Pemegang Sumber Dana dan Pos menurut KEU-001 §7 |
| A-09 | Kode singkat unit berasal dari `integration_code` HCIS dan diterbitkan lewat revisi contract Directory (HUB-IMPL-018); `TBD` kapan | Sudah ada di HCIS; tidak menambah master unit kedua |
| A-10 | Program donasi Sosial boleh menunjuk satu Program bawaan; tidak wajib | Tidak semua donasi membiayai program kerja tertentu |

## Konsekuensi

**Lebih baik.** Satu kosakata untuk empat aplikasi sebelum ada satu baris uang pun; laporan per unit, dana, dan program bisa disusun dari aplikasi mana saja; Keuangan bisa dibangun belakangan tanpa memaksa Kerja SQ menulis ulang anggaran.

**Lebih buruk.** Selama Keuangan belum ada, katalog Sumber Dana dan Pos hidup di dokumen, dan mengubahnya berarti PR plus migration. Itu sengaja lambat. Kerja SQ menyimpan salinan, jadi ada dua tempat sampai contract Keuangan berdiri. Program dimiliki Kerja SQ, sehingga Keuangan nanti bergantung pada contract dari aplikasi yang berjalan di proses Hub.

**Tidak dikerjakan di sini.** Tabel dimension set generik, kombinasi dimensi terlarang, buku besar, contract katalog lintas aplikasi, perubahan contract Directory untuk kode singkat unit, dan pemetaan Pos ke akun.
