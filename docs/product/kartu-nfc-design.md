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
| Pembayaran kantin | Saldo dan transaksi: Keuangan (KEU-001) | Foto di layar kasir, batas belanja harian, PIN di atas nominal tertentu |

Letak kantin (modul Keuangan atau aplikasi sendiri) `TBD` menurut STRUKTUR-001 §9. Untuk siswa, foto dan data hanya tampil kepada petugas berwenang.

## 5. Pilihan chip

Keputusan Product Owner 2026-12-23: utamakan barang yang dijual di Indonesia, dan **chip statis dapat diterima**.

| Chip | Penilaian |
| --- | --- |
| **NTAG215** | **Dipilih.** Mudah didapat di Indonesia, terbaca HP, dan memorinya (504 byte) lebih dari cukup untuk alamat `/cek/<kode>` |
| NTAG213 atau NTAG216 | Pengganti yang setara; bedanya hanya ukuran memori |
| NTAG 424 DNA | Ditunda. Kodenya berubah setiap ditempel sehingga sulit disalin, tetapi di Indonesia baru ditemukan dalam paket 1.000 kartu (±Rp16.900 per kartu) |
| MIFARE Classic 1K | Tidak dipakai: tidak semua HP dapat membacanya dan kuncinya dapat dibongkar |
| Proximity 125 kHz (EM4100) | Tidak dipakai: tidak terbaca HP |

Chip berisi alamat yang sama dengan QR kartu itu, lalu dikunci supaya isinya tidak dapat ditulis ulang. Jadi chip statis **setara QR**: cepat ditempel, tetapi isinya tetap dapat disalin. Akibatnya, pembayaran wajib memakai faktor kedua menurut §3 butir 4 (foto di layar kasir, batas harian, PIN).

Pembacaan NFC dari dalam halaman web (Web NFC) praktis hanya ada di Chrome Android. Petugas perlu HP Android ber-NFC; perangkat lain memakai QR.

Sumber: [NXP NTAG213/215/216](https://www.nxp.com/products/NTAG213_215_216), [NXP NTAG 424 DNA](https://www.nxp.com/products/NTAG424DNA), [Chrome: Web NFC](https://developer.chrome.com/docs/capabilities/nfc), [caniuse: Web NFC](https://caniuse.com/webnfc), [kelemahan MIFARE Classic (ePrint 2009/137)](https://eprint.iacr.org/2009/137).

## 6. Urutan

1. **Sebelum cetak massal:** uji sekitar 10 kartu NTAG215 **dengan data contoh**: hasil cetak, pembacaan di beberapa HP Android dan iPhone, dan daya tahan.
2. **Pengenal kartu:** specification di HCIS dan Keluarga SQ untuk satu jawaban internal "kartu ini milik siapa dan masih berlaku" bagi aplikasi yang diberi izin.
3. **Pemakaian pertama: kehadiran siswa atau acara**, karena risikonya paling kecil. Menunggu Kesiswaan SQ M2.
4. **Kantin**, setelah Keuangan memiliki saldo dan aturan uang saku.

Kartu yang terbit sebelum langkah 1 selesai tetap sah dan diganti lewat terbit ulang biasa hanya bila pemiliknya memerlukan NFC.

### 6.1 Harga dan cara cetak (Tokopedia, 2026-12-23)

| Pilihan | Harga iklan | Catatan |
| --- | --- | --- |
| Kartu NTAG215 polos | Rp4.300–6.000 per kartu | Minimum 1 atau 10, tergantung toko |
| Jasa cetak kartu NFC (memori 504 byte), penuh warna | Rp20.000 per kartu | Minimum 1; pengerjaan 1–2 hari; penulisan alamat ke chip varian terpisah. Konfirmasi bahwa harga sudah termasuk kartu dan dua sisi |
| Jasa cetak MIFARE atau Proximity | mulai Rp5.500–7.500 per kartu, untuk jumlah besar | Chip tidak sesuai §5 |
| Printer kartu sendiri | sekitar Rp13,5–17 juta, belum termasuk pita | Baru sepadan pada kisaran seribu kartu atau lebih |

Yayasan belum punya printer kartu, jadi tahap awal memakai jasa cetak (`DRAFT`). Percetakan luar akan menerima nama dan foto pemilik kartu; sebelum mencetak kartu asli, terutama kartu siswa, tetapkan dulu data apa yang boleh dikirim dan kewajiban percetakan menghapusnya.

## 7. Belum diputuskan

| Nomor | Pertanyaan | Kapan |
| --- | --- | --- |
| 1 | Kartu ber-chip untuk semua orang, atau siswa dulu | Setelah uji contoh |
| 2 | Siapa menanggung biaya kartu dan penggantian kartu hilang | Sebelum cetak massal |
| 3 | Batas belanja harian dan nominal wajib PIN | Specification kantin |
| 4 | Data yang boleh dikirim ke percetakan luar, atau membeli printer sendiri | Sebelum cetak massal |
| 5 | Kantin sebagai modul Keuangan atau aplikasi sendiri | Specification kantin |
