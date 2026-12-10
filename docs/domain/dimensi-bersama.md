# DIM-001 — Katalog Dimensi Bersama

**Status:** ACCEPTED 2026-12-10 sebagai katalog sementara menurut [ADR-0017](../architecture/adr/0017-shared-dimension-vocabulary.md) D8. Seluruh **nilai** di §3 dan §4 berstatus `DRAFT` (ADR-0017 A-01, A-02, A-04) sampai dipastikan Kepala Keuangan dan akuntan.
**Pemilik nilai:** Unit — HCIS; Sumber Dana dan Pos — Keuangan (sementara dijaga dokumen ini); Program — Kerja SQ.
**Revisi:** 0 (2026-12-10)

Dokumen ini hanya memuat **daftar nilai**. Arti dimensi, pemilik, aturan kode, dan aturan per jenis baris ada di ADR-0017; jangan diulang di sini.

## 1. Cara mengubah katalog

1. Ubah tabel di §3 atau §4 lewat PR. Deskripsi PR menyebut siapa yang menyetujui (sampai Keuangan berjalan: Kepala Keuangan, ADR-0017 A-08).
2. Dalam PR yang sama, tambahkan migration yang menyalin perubahan ke salinan baca-saja Kerja SQ (`kerja_sumber_dana`, `kerja_pos`).
3. Kode tidak pernah diganti atau dihapus (ADR-0017 D3). Untuk berhenti memakai sebuah nilai, ubah kolom **Aktif** menjadi `tidak`.
4. Catat perubahan di §6.

Sesudah Keuangan R2 berjalan, Keuangan menjadi penulis tunggal, dokumen ini dibekukan, dan §3–§4 diganti rujukan ke katalog Keuangan (ADR-0017 D8 nomor 3).

## 2. Unit

Nilai Unit adalah node Organization Directory (`hcis:org-node:<uuid>`), dibaca dari Directory dan **tidak didaftar di sini**. Tidak ada aplikasi yang membuat unit sendiri.

Sebagai acuan saja, unit yang sekarang punya ruang tetap di Kerja SQ adalah tiga belas unit di KERJA-001 §1.3 (Direksi, Bidang Pendidikan, Pesantren, Biro Qur'an, lima unit operasional, empat unit sekolah). Anggaran program bisa dibuat untuk unit mana pun yang punya ruang tetap.

## 3. Sumber Dana

`pembatasan` mengikuti pemisahan ISAK 335: `tanpa` (tanpa pembatasan dari pemberi sumber daya) atau `dengan` (dengan pembatasan).

| Kode | Nama | Pembatasan | Aktif | Asal / keterangan |
| --- | --- | --- | --- | --- |
| `UMUM` | Dana umum yayasan | tanpa | ya | Operasional dan sisa dana yang tidak terikat |
| `SPP` | SPP murid | tanpa | ya | KEU-001 §4 |
| `UANG-MASUK` | Uang masuk murid baru | tanpa | ya | KEU-001 §4, §6.1 |
| `BOS` | Bantuan operasional pemerintah (BOS / BOP) | dengan | ya | **Belum dipastikan** unit mana yang menerimanya |
| `OTA` | Dana orang tua asuh | dengan | ya | KEU-001 §6.5, SOS-001 §5.3 |
| `WAKAF` | Wakaf | dengan | ya | SOS-001 §5.2, akad wakaf |
| `INFAK-TERIKAT` | Infak/sedekah untuk program donasi tertentu | dengan | ya | SOS-001 §5.2. Sosial nanti memecahnya per program donasi × akad lewat Keuangan |
| `USAHA` | Hasil divisi usaha | tanpa | ya | KEU-001 §1.1 (`Keuangan Divisi Usaha.xlsx`) |

## 4. Pos

`akun_eksternal` adalah kode akun di sistem akuntansi penyusun laporan. Kosong sampai akuntan memberikan pemetaannya (ADR-0017 A-02); ekspor Keuangan baru dikunci setelah itu.

| Kode | Nama | Jenis | Akun eksternal | Aktif | Keterangan |
| --- | --- | --- | --- | --- | --- |
| `PDP-PENDIDIKAN` | Pendapatan pendidikan (SPP, uang masuk) | pendapatan | — | ya | |
| `PDP-DONASI` | Pendapatan donasi | pendapatan | — | ya | Pos tetap donasi Sosial (ADR-0017 D4) |
| `PDP-PROGRAM` | Pendapatan kegiatan (kontribusi peserta, penjualan) | pendapatan | — | ya | |
| `PDP-LAIN` | Pendapatan lain-lain | pendapatan | — | ya | |
| `GAJI` | Gaji dan tunjangan pegawai | belanja | — | ya | Pos tetap ringkasan gaji HCIS (ADR-0017 D4) |
| `HONOR` | Honor dan insentif kegiatan | belanja | — | ya | Narasumber, panitia, pelatih |
| `KONSUMSI` | Konsumsi | belanja | — | ya | |
| `ATK` | Alat tulis dan bahan habis pakai | belanja | — | ya | |
| `CETAK` | Cetak dan publikasi | belanja | — | ya | |
| `TRANSPORT` | Transportasi dan perjalanan | belanja | — | ya | |
| `SEWA` | Sewa tempat dan peralatan | belanja | — | ya | |
| `JASA` | Jasa pihak ketiga | belanja | — | ya | |
| `UTILITAS` | Listrik, air, dan internet | belanja | — | ya | |
| `PEMELIHARAAN` | Pemeliharaan dan perbaikan | belanja | — | ya | |
| `ASET` | Belanja aset tetap | belanja | — | ya | Pos tetap perolehan aset (ADR-0017 D4) |
| `BANTUAN` | Bantuan dan penyaluran ke penerima manfaat | belanja | — | ya | |
| `LAIN` | Belanja lain-lain | belanja | — | ya | |

## 5. Program

Kode Program `PRG-<tahun>-<nnn>` diberikan Kerja SQ saat program dibuat (ADR-0017 D2, A-03). Tidak ada daftar awal; daftar yang berlaku dibaca dari Kerja SQ.

## 6. Riwayat perubahan

| Tanggal | Perubahan | Disetujui |
| --- | --- | --- |
| 2026-12-10 | Revisi 0: delapan Sumber Dana, tujuh belas Pos | `DRAFT`, belum dikonfirmasi Kepala Keuangan |
