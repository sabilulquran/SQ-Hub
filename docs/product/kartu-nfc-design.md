# Kartu ber-NFC sebagai identitas — Rencana (KARTU-001)

**Status:** arah ACCEPTED oleh Product Owner pada 2026-12-23; semua rincian di bawah masih `DRAFT`. Dokumen ini bukan izin implementasi: tiap pemakaian butuh specification sendiri.
**Menyangkut:** Kartu Pegawai (HCIS, EMP-012) dan Kartu Siswa (Keluarga SQ, KEL-IMPL-005). Daftar aplikasi dan statusnya tetap di [STRUKTUR-001](struktur-sq-suite.md).

## 1. Yang diputuskan

Product Owner ingin kartu pegawai dan siswa kelak dapat dipakai sebagai identitas, misalnya untuk pembayaran di kantin atau absensi, dan setuju kartu ber-NFC masuk rencana. QR yang sudah ada tetap dicetak.

Keadaan per 2026-12-23: 3 kartu pegawai aktif dan belum ada kartu siswa terbit, jadi bahan kartu masih bisa dipilih tanpa menarik kartu lama.

## 2. Yang sudah ada dan yang belum

- Kedua kartu memuat QR ke `/cek/<kode>`: HCIS untuk pegawai, Keluarga SQ untuk siswa. Kodenya acak 10 karakter, unik per kartu, bukan NIP atau NIS, dan berhenti berlaku saat kartu dicabut atau diganti.
- Halaman cek hanya menjawab keaslian. EMP-012 dan KEL-IMPL-005 menyatakan presensi dan pembayaran di luar lingkup; batas itu berlaku sampai ada specification pengganti.
- Belum ada: chip, pembaca, cara aplikasi lain mengenali kartu, saldo, dan aplikasi kantin.

## 3. Prinsip

1. **Kartu hanya menjawab "siapa".** Saldo, kehadiran, dan data pribadi tidak pernah ditulis di chip atau QR.
2. **Penerbit tetap satu.** HCIS menerbitkan kartu pegawai dan Keluarga SQ menerbitkan kartu siswa. Aplikasi lain bertanya kepada penerbit dan tidak menyimpan daftar kartu sendiri.
3. **Berlaku atau tidaknya diputuskan server** pada saat kartu dipakai, sehingga kartu hilang mati begitu dicabut.
4. **QR dan nomor seri chip (UID) bukan bukti kepemilikan.** Keduanya dapat disalin. Pemakaian yang menyangkut uang wajib memeriksa jawaban kriptografis chip atau faktor kedua.
5. **Setiap pemakaian punya jalan cadangan** bila chip rusak atau HP petugas tidak punya NFC: QR, lalu pencarian nama oleh petugas.

## 4. Pemakaian

| Pemakaian | Pemilik data | Pengaman minimum |
| --- | --- | --- |
| Kehadiran siswa dan acara | Kesiswaan SQ (M2) untuk siswa; acara `TBD` | Dipindai petugas yang sudah masuk; foto pemilik tampil |
| Presensi harian pegawai | HCIS (ATT) | Mesin presensi tetap yang utama; kartu hanya cadangan karena dapat dititipkan |
| Pembayaran kantin | Saldo dan transaksi: Keuangan (KEU-001) | Chip yang terverifikasi, foto di layar kasir, batas belanja harian, PIN di atas nominal tertentu |

Letak kantin (modul Keuangan atau aplikasi sendiri) `TBD` menurut STRUKTUR-001 §9. Untuk siswa, foto dan data hanya tampil kepada petugas berwenang.

## 5. Pilihan chip

| Chip | Penilaian |
| --- | --- |
| **NTAG 424 DNA** | **Usulan (`DRAFT`).** Setiap ditempel, chip menghasilkan alamat dengan kode AES yang berubah, dan server memeriksa kode serta penghitungnya. Terbaca HP tanpa aplikasi khusus, jadi cocok dengan pola `/cek/<kode>` |
| MIFARE DESFire EV2/EV3 | Pilihan bila kelak dipakai juga untuk pintu atau mesin kasir khusus. Butuh pembaca dan integrasi tersendiri |
| MIFARE Classic, atau kartu apa pun yang hanya dibaca UID-nya | **Ditolak** untuk identitas: kuncinya dapat dibongkar atau UID-nya ditiru |

Akibat pada alat:

- Pembacaan NFC dari dalam halaman web (Web NFC) praktis hanya ada di Chrome Android. Petugas perlu HP Android ber-NFC; perangkat lain memakai QR.
- Pembaca USB murah umumnya hanya mengirim UID, sehingga tidak memenuhi §3 butir 4. Pembaca kasir harus dapat membaca isi NDEF.
- Chip perlu ditulisi kunci sebelum dibagikan. Kunci dibedakan per kartu, dan penyimpanannya dirancang di specification; kunci tidak pernah masuk repository.

Sumber: [NXP NTAG 424 DNA](https://www.nxp.com/products/NTAG424DNA), [NXP AN12196](https://www.nxp.jp/docs/en/application-note/AN12196.pdf), [Chrome: Web NFC](https://developer.chrome.com/docs/capabilities/nfc), [caniuse: Web NFC](https://caniuse.com/webnfc), [kelemahan MIFARE Classic (ePrint 2009/137)](https://eprint.iacr.org/2009/137). Rincian format chip diperiksa ulang pada datasheet saat menulis specification.

## 6. Urutan

1. **Sebelum cetak massal:** beli contoh sekitar 10 kartu kosong CR80 ber-NTAG 424 DNA. Uji hasil cetak pada printer yang dipakai, pembacaan di beberapa HP, dan daya tahan. Harga ada di §6.1.
2. **Pengenal kartu:** specification di HCIS dan Keluarga SQ untuk mencatat chip pada kartu, dan satu jawaban internal "kartu ini milik siapa dan masih berlaku" bagi aplikasi yang diberi izin.
3. **Pemakaian pertama: kehadiran siswa atau acara**, karena risikonya paling kecil. Menunggu Kesiswaan SQ M2.
4. **Kantin**, setelah Keuangan memiliki saldo dan aturan uang saku.

Kartu yang terbit sebelum langkah 1 selesai tetap sah. Kartu itu diganti lewat terbit ulang biasa hanya bila pemiliknya memerlukan NFC.

### 6.1 Harga dan cara cetak (diperiksa 2026-12-23)

Spesifikasi contoh: PVC putih CR80 (85,5 × 54 mm, tebal sampai 0,9 mm), chip NXP NTAG 424 DNA asli, belum dikunci, dapat dicetak printer kartu *direct-to-card*.

| Sumber | Harga per kartu, belum termasuk pajak dan ongkir | Catatan |
| --- | --- | --- |
| [NFC.CARDS](https://nfc.cards/en/white-cards/46-nfc-card-ntag424-dna.html) (Prancis) | €1,59 (10), €1,45 (20), €1,35 (100) | Minimum 10; mengirim ke seluruh dunia; ongkir ke Indonesia tidak tertulis |
| [GoToTags](https://store.gototags.com/nfc-pvc-card-ntag-424-dna/) (AS/Kanada) | $0,80 (10), $0,77 (100) | Minimum 10; pengiriman ke Indonesia tidak tertulis; mendukung *direct-to-card*, *retransfer*, dan UV |
| [Shop NFC](https://shopnfc.com/en/nfc-cards/596-nfc-cards-in-pvc-ntag424-dna.html) (Italia) | €1,59 (10), €0,95 (200) | Stok kosong saat diperiksa |

Penjual di Indonesia untuk chip ini belum ditemukan. Kartu RFID yang ditawarkan percetakan lokal umumnya MIFARE Classic atau EM4100, yang ditolak pada §5.

Kartu ber-chip dapat dicetak sendiri dengan printer kartu. Printer inkjet membutuhkan kartu berlapis khusus inkjet, dan versi NTAG 424 DNA-nya belum ditemukan. Pembelian printer menunggu hasil uji contoh dan jumlah kartu per tahun.

## 7. Belum diputuskan

| Nomor | Pertanyaan | Kapan |
| --- | --- | --- |
| 1 | Kartu ber-chip untuk semua orang, atau siswa dulu | Setelah harga contoh ada |
| 2 | Siapa menanggung biaya kartu dan penggantian kartu hilang | Sebelum cetak massal |
| 3 | Batas belanja harian dan nominal wajib PIN | Specification kantin |
| 4 | Kantin sebagai modul Keuangan atau aplikasi sendiri | Specification kantin |
