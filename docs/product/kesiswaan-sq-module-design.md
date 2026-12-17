# Kesiswaan SQ — Rancangan aplikasi (KSW-001)

**Status:** DRAFT / DISCOVERY. Dokumen ini tidak mengizinkan implementasi, perubahan production, atau pembuatan repo. Keputusan owner 14–17 Desember 2026 ada di §12; butir bertanda `DRAFT` di §13 adalah default yang diambil agen dan belum dikonfirmasi owner.
**Spesifikasi:** KSW-001. Spesifikasi implementasi yang ada baru halaman depan, [KSW-IMPL-001](../specs/KSW-IMPL-001-r0-halaman-depan.md); M1 belum punya.
**Tanggal:** 2026-12-15 (revisi 0) · 2026-12-15 (revisi 1: nama aplikasi menjadi Kesiswaan SQ, §12 KSW-D-03) · 2026-12-17 (revisi 2: pola mondok/full day per anak, penetapan pembina §5.8, pencatatan pembinaan §5.9)
**Menggantikan:** baris **"Sekolah"** di [STRUKTUR-001](struktur-sq-suite.md) §4 dan §5.2 — nama kerja yang menurut ADR-0014 D9 ditetapkan saat rancangannya diterima. Dua nama yang sempat dipakai selama pembahasan 14–15 Desember juga ditarik: "Kesantrian" dan "Murid SQ" (§12 KSW-D-03).
**Terkait:**
- STRUKTUR-001 §4, §5.2, §9 (aturan menambah aplikasi) · ADR-0014 D4, D6, D9 · ADR-0007 (Organization Directory) · ADR-0009 (Ringkasan Yayasan) · ADR-0010 (realm keluarga) · ADR-0016 (checklist bertemplat) · ADR-0017 + DIM-001 (dimensi bersama)
- Keluarga SQ: `keluarga-sq/docs/product/module-design.md` (KEL-001 §3, §6, §7 fase K2–K4), `KEL-IMPL-001` §6.2 (`POST /internal/events`), `KEL-IMPL-005` (Kartu Siswa — daftar siswa sementara yang digantikan aplikasi ini)
- SPMB SQ: `spmb-sq/docs/product/module-design.md` (SPMB-001 §5, §6.4, §7, R4 serah terima)
- Keuangan: [`keuangan-module-design.md`](keuangan-module-design.md) §6.8 dan R5 (SPP butuh daftar murid aktif)
- Sosial & Dakwah: [`sosial-dakwah-module-design.md`](sosial-dakwah-module-design.md) §6 nomor 6 (laporan donatur asuh)
- Al-Qur'an: [`quran-module-design.md`](quran-module-design.md) §1.2 (halaqah, setoran, ujian tahfizh, dan rapor dinyatakan di luar aplikasi itu)
- HCIS: `hcisysq/docs/domain/attendance-foundation.md` (ATT-001), `attendance-work-blocks.md` (ATT-013), `onboarding-exit-checklist.md` (EMP-014)

---

## 1. Dasar

### 1.1 Masalah

**Tidak ada satu pun aplikasi di SQ Suite yang tahu siapa murid aktif yayasan hari ini, di unit dan kelas mana.** Akibatnya tiga aplikasi sudah menambalnya sendiri-sendiri:

| Siapa | Tambalan hari ini | Sumbernya |
| --- | --- | --- |
| **Keluarga SQ** — Kartu Siswa | Tabel `students` diisi Tata Usaha lewat **unggah CSV per unit per tahun ajaran**. Spesifikasinya sendiri menyatakan daftar itu "bersifat sementara: begitu modul Sekolah punya API murid, daftar ini membaca dari sana dan impor CSV dimatikan" | KEL-IMPL-005 §1, §2 |
| **Keluarga SQ** — Informasi | Sasaran `unit:<u>` dihitung dari baris `students` hasil impor CSV itu | KEL-IMPL-001 asumsi K0-I1 nomor 2 |
| **Keuangan** — SPP (R5) | "Sekolah belum ada, jadi sumber sementaranya adalah pendaftar Terdaftar dari SPMB ditambah impor murid lama" | KEU-001 §6.8, §11 |
| **Sosial & Dakwah** — laporan donatur asuh | Butuh "kehadiran dan capaian hafalan secara ringkas" per anak asuh; belum ada sumbernya | SOS-001 §6 nomor 6 |

Selain itu, dari sudut keluarga: Keluarga SQ sudah merancang kartu anak yang berubah sesuai perannya — "murid: absensi minggu ini, hafalan terakhir, rapor" — dan fase K2, K3, K4 seluruhnya menunggu aplikasi ini (KEL-001 §6, §7). Selama belum ada, portal orang tua separuh kosong untuk anak yang sudah bersekolah.

Dari sudut unit: kehadiran harian dicatat di buku dan grup WhatsApp, izin pulang santri diurus lewat chat, dan tidak ada riwayat yang bisa ditelusuri saat orang tua bertanya.

### 1.2 Yang diputuskan owner

Pembahasan 14–15 Desember 2026 menutup tiga hal yang menentukan bentuk aplikasi ini: laporan ke orang tua wajib, cakupannya empat unit dengan modul asrama hanya untuk yang berasrama, dan tahfizh **tidak** termasuk. Pembahasan 17 Desember menambah tiga hal: mondok atau full day dipilih per anak, penetapan santri ke guru menjadi bagian sistem, dan jenis catatan pembinaan yang diambil dari buku kerja musyrif. Rinciannya di §12.

---

## 2. Batas tanggung jawab

| Bidang | Pemilik | Kesiswaan SQ |
| --- | --- | --- |
| Identitas anak: nama, NIK, NISN, tanggal lahir, jenis kelamin, akta, pas foto | **Keluarga SQ** | Merujuk; tidak menyalin (kecuali §5.1 untuk murid yang belum tertaut) |
| Akun keluarga, persetujuan orang tua, dokumen keluarga | **Keluarga SQ** | Membaca status persetujuan; tidak pernah membuat akun keluarga |
| Kartu Siswa: terbit, cetak, QR, halaman cek publik | **Keluarga SQ** (KEL-IMPL-005) | Menjadi **sumber daftar murid aktif**-nya; kartunya sendiri tidak pindah (KSW-D-10) |
| Pendaftaran, seleksi, keputusan penerimaan, daftar ulang, beasiswa | **SPMB SQ** | Menerima serah terima saat "Konfirmasi terdaftar" (§6.1) |
| **Murid aktif, NIS, kelas/rombel, mutasi, kehadiran, perizinan, asrama, pelanggaran, rapor terbit** | **Kesiswaan SQ** | Pemilik |
| Tagihan, SPP, cicilan, uang saku dan tabungan santri | **Keuangan** | Menyediakan daftar murid aktif dan status keluar/pindah; tidak menghitung uang apa pun |
| Beasiswa OTA, donatur asuh | **Sosial & Dakwah** | Menyediakan ringkasan kehadiran per anak asuh (§6.4) |
| **Tahfizh: halaqah, setoran hafalan, ujian tahfizh, rapor hafalan** | **Aplikasi vendor di luar SQ Suite** | Di luar cakupan (KSW-D-04). Tempatnya disediakan di kontrak, belum dipakai (§6.6) |
| Mushaf, tilawah, papan skor pegawai | **Al-Qur'an** | Tidak bersinggungan; QURAN-001 §1.2 memang menyingkir dari halaqah dan rapor |
| Unit organisasi, pegawai, jabatan | **HCIS** lewat Organization Directory | Merujuk `hcis:org-node:<uuid>` dan `hcis:employee:<uuid>`; tidak pernah membuat master kedua |
| Nilai dan rapor akademik formal | **Sistem resmi unit** (Dapodik/e-Rapor), asumsi KSW-A-05 | Menyimpan berkas rapor terbit dan ringkasannya untuk ditampilkan ke keluarga |

Aturan SQ Suite tetap berlaku: tidak ada akses langsung ke database aplikasi lain, tidak ada data ganda, dan setiap aplikasi tetap punya ruang stafnya sendiri.

---

## 3. Letak

Mengikuti bawaan ADR-0014 D6: **program sendiri dan database sendiri**, karena aplikasi ini memegang data anak di bawah umur dan barisnya bertambah setiap hari sekolah (kehadiran per murid per sesi). Tidak ada satu pun dari tiga alasan D6 yang membenarkan menitipkannya di proses Hub.

| Hal | Usulan | Status |
| --- | --- | --- |
| Alamat | `kesiswaan.sabilulquran.or.id` | Hidup sejak 2026-12-15, baru halaman depan (KSW-IMPL-001) |
| Repo | `sabilulquran/kesiswaan-sq` | `DRAFT` KSW-A-09 |
| Database | `sqcore_kesiswaan` (PostgreSQL, pola nama lama ADR-0014 D7) | `DRAFT` KSW-A-09 |
| Stack | ADR-0006: Fastify, React/Vite/Tailwind, PostgreSQL, migrasi SQL | Sama dengan aplikasi lain |
| Login staf | Client di realm `sq-staff` lewat Application Access Admin SQ | Pola aplikasi lain |
| Keluarga | Tidak masuk ke `kesiswaan.` sama sekali; keluarga melihat semuanya di Keluarga SQ (§6.2) | KSW-D-01 |

**Kapasitas Mi8** adalah risiko nyata (§14): ini akan menjadi proses ke sekian di satu ponsel Android. Pengukuran memori masuk prasyarat M1.

---

## 4. Aktor

| Aktor | Realm | Melakukan | Tidak bisa |
| --- | --- | --- | --- |
| **Tata Usaha unit** | `sq-staff` | Induk murid, mutasi, impor murid lama, rombel, penetapan pembina dan kamar, terbit rapor — hanya unitnya | Melihat unit lain |
| **Wali kelas** | `sq-staff` | **Urusan sekolah** semua murid di kelasnya, mondok maupun tidak (§5.8): kehadiran, mutaba'ah di sekolah, catatan; mengusulkan izin | Mengubah induk atau mutasi |
| **Musyrif / pembina asrama** | `sq-staff` | **Urusan asrama** santri mondok di kamar asuhannya saja (§5.8): kehadiran asrama, mutaba'ah di asrama, kemandirian, perizinan, pelanggaran | Nilai dan rapor |
| **Kepala unit** | `sq-staff` | Melihat semua di unitnya; menetapkan wali kelas, musyrif, dan kamar; menyetujui mutasi keluar dan pelanggaran berat | Unit lain |
| **Admin Kesiswaan SQ** | `sq-staff` | Semua unit; katalog pelanggaran, tahun ajaran, peran | — |
| **Keluarga** | `sq-keluarga` | Melihat kehadiran, perizinan, poin, dan rapor **anaknya sendiri** di Keluarga SQ; mengajukan izin pulang | Membuka `kesiswaan.`; melihat anak lain |
| **Organ yayasan** | `sq-staff` (keanggotaan organ) | Wajah Laporan: angka agregat per unit (§6.5) | Data per anak |

---

## 5. Konsep dan entitas

### 5.1 Murid

Satu baris per anak per unit per jenjang. Pindah jenjang (SDIT → SMPIT) berarti NIS baru dan baris baru, mengikuti aturan yang sudah dipakai Kartu Siswa.

| Isi | Catatan |
| --- | --- |
| `child_ref` | Rujukan anak di Keluarga SQ. **Boleh kosong** untuk murid lama yang keluarganya belum ada di Keluarga SQ |
| `nis` | Unik per unit. **Diberikan Kesiswaan SQ**, bukan SPMB (KSW-D-07) |
| `unit_ref` | `hcis:org-node:<uuid>` dari Organization Directory |
| `pola` | `fullday` / `boarding` / `reguler`, nilai yang sama dengan program SPMB. SMPIT dan PKBM: **dipilih per anak**, `boarding` atau `fullday`. SDIT selalu `fullday`, TTSQ selalu `reguler`. Berlaku per tanggal: pola yang sekarang dibaca dari mutasi terakhir (KSW-D-14) |
| Profil | Asal, jumlah saudara, pekerjaan orang tua, potensi dan bakat, kelebihan, cita-cita. Yang sudah ada di Keluarga SQ atau SPMB dirujuk, tidak diketik ulang; potensi dan cita-cita ditinjau tiap semester |
| `status` | `calon`, `aktif`, `cuti`, `lulus`, `pindah`, `keluar` — **turunan dari mutasi terakhir**, bukan kolom yang disunting (KSW-D-08) |
| `tahun_masuk`, `tanggal_masuk`, `tanggal_keluar` | — |
| Identitas cadangan: `nama`, `nik_hmac`, `jenis_kelamin` | **Hanya dipakai selama `child_ref` kosong**, ditandai `identitas_sementara`. Begitu tertaut, Kesiswaan SQ berhenti memakainya dan membaca dari Keluarga SQ (KSW-D-05) |

NIK tidak pernah disimpan utuh; hanya HMAC-nya, dengan pepper yang sama dengan `children.nik_hmac` Keluarga SQ, untuk mencocokkan murid dengan anak.

### 5.2 Tahun ajaran, rombel, penempatan

| Entitas | Isi | Catatan |
| --- | --- | --- |
| **Tahun ajaran** | Kode 4 digit (`2728`), tanggal mulai dan selesai, status (`rencana` / `berjalan` / `tutup`) | Berganti 1 Juli, mengikuti KEL-IMPL-005 §3.1 (`DRAFT` KSW-A-07) |
| **Rombel** | Unit, tahun ajaran, tingkat, nama (`4B`), wali kelas (`hcis:employee:<uuid>`), kapasitas | "Kelas" di sini **bukan** dimensi Program ADR-0017 |
| **Keanggotaan rombel** | Murid × rombel × periode | Satu murid satu rombel aktif per tahun ajaran |
| **Kamar** | Gedung, nama, kapasitas, putra/putri, musyrif penanggung jawab (`hcis:employee:<uuid>`) | Hanya di unit berasrama |
| **Penempatan kamar** | Murid × kamar × periode | Hanya murid berpola `boarding`; satu murid satu kamar aktif |

### 5.3 Mutasi

Riwayat yang menjadi sumber kebenaran status murid. Polanya meniru *employment action* HCIS: satu kejadian dicatat dalam satu transaksi, status adalah hasil pembacaan riwayat.

Jenisnya: `masuk_baru` (dari SPMB), `masuk_pindahan`, `naik_kelas`, `tinggal_kelas`, `ganti_pola` (mondok ↔ full day), `cuti`, `kembali`, `pindah_keluar`, `lulus`, `keluar`. Tiap mutasi memuat tanggal berlaku, alasan, dokumen pendukung bila ada, pengaju, dan penyetuju. `DRAFT` KSW-A-08.

**Ganti pola** tidak membuat NIS atau baris murid baru. Mondok → full day mengosongkan tempat tidurnya dan mengakhiri pegangan musyrif; wali kelasnya tidak berubah; full day → mondok menaruhnya di daftar "Belum dapat kamar". Keduanya berlaku pada tanggal yang dipilih, dan catatan sebelum tanggal itu tetap milik pola lama. Perubahannya dikirim ke Keuangan lewat §6.3, karena biayanya bisa berbeda; besarannya urusan Keuangan.

**Kenaikan kelas massal** dijalankan per unit per tahun ajaran sebagai satu proses yang **dicoba dulu** lalu diterapkan dalam satu transaksi — pola `dryRun` → **Terapkan** yang sudah terbukti pada impor Kartu Siswa.

### 5.4 Kehadiran (M2)

Mengikuti prinsip ATT-001 HCIS tanpa menambah pola baru:

1. **Rekaman kehadiran adalah fakta, bukan keputusan disiplin.** Poin pelanggaran dan tindak lanjut adalah alur lain.
2. Satu rekaman kanonik per **murid × tanggal × sesi**.
3. `source` wajib eksplisit: `manual` (diisi wali kelas atau musyrif) atau `integration` (disediakan untuk masa depan; belum ada pengisinya — tidak ada mesin sidik jari untuk murid, `DRAFT` KSW-A-01).
4. Koreksi manual selalu diaudit dengan snapshot sebelum/sesudah.
5. Tidak adanya rekaman **tidak** otomatis berarti murid tidak hadir.

**Sesi** meniru Blok Kerja ATT-013: satu hari bisa punya beberapa sesi (mis. subuh, KBM pagi, sore) dengan daftar hadir sendiri-sendiri, dan hari tanpa seluruh sesi terisi dinyatakan "belum lengkap", bukan alpa. Keadaan per murid per sesi: `hadir`, `terlambat`, `izin`, `sakit`, `alpa`, dan `izin_pulang` yang datang dari perizinan.

### 5.5 Perizinan (M2)

Izin pulang, izin keluar, kunjungan wali, dan sakit. Satu alur: diajukan (oleh keluarga lewat Keluarga SQ, atau oleh unit), disetujui pembina/kepala unit, berlaku pada rentang tanggal, lalu dicatat kembalinya.

**Perizinan dan kehadiran adalah satu hal, bukan dua.** Izin yang disetujui langsung mengisi alasan ketidakhadiran pada sesi yang tercakup, sehingga santri yang izin pulang tidak pernah terbaca alpa.

### 5.6 Pelanggaran (M3)

Kamar dan penempatannya ada di §5.2, karena sudah dibutuhkan sejak M1.

| Entitas | Isi |
| --- | --- |
| **Katalog pelanggaran** | Jenis, kategori (`ringan` / `sedang` / `berat`), **bobot poin**, tindakan baku |
| **Kejadian pelanggaran** | Murid, jenis, tanggal, pelapor, tindakan yang diambil, catatan pembina |

Pelanggaran dicatat **per kejadian**; poin adalah agregat turunan, bukan entri tersendiri (`DRAFT` KSW-A-04). Katalog dan bobotnya milik Admin Kesiswaan SQ, bisa berubah tanpa mengubah kejadian yang sudah tercatat.

### 5.7 Hasil belajar (M4)

| Entitas | Isi |
| --- | --- |
| **Periode penilaian** | Tahun ajaran, semester, tanggal terbit |
| **Rapor** | Murid, periode, jenis (`akademik` / `perkembangan`), berkas PDF, ringkasan nilai opsional, status (`draf` / `terbit` / `ditarik`), penerbit |

Jenis `tahfizh` sengaja tidak ada: itu milik aplikasi vendor (KSW-D-04).

### 5.8 Penetapan pembina (M1)

Menjawab satu pertanyaan: **anak ini dipegang siapa hari ini?**

#### Aturan

1. **Guru memegang kelompok, bukan anak satu per satu.** Kelompoknya hanya dua: **kamar** dan **kelas**. Menetapkan satu musyrif untuk satu kamar sudah menetapkan seluruh santri di dalamnya.
2. **Dibagi menurut urusannya, bukan menurut anaknya** (KSW-D-19):

   | Urusan | Pemegang | Untuk siapa |
   | --- | --- | --- |
   | **Sekolah** | Wali kelas | Semua murid, mondok maupun tidak |
   | **Asrama** | Musyrif kamar | Hanya yang mondok |

   Santri mondok jadi punya dua pembina dengan bagian yang tidak bertumpuk; murid lain cukup wali kelasnya. Keduanya bisa **membaca** catatan satu sama lain tentang anak itu, tetapi hanya mengisi bagiannya sendiri.
3. **Anak pindah kelas atau kamar, pembinanya ikut berganti.** Tidak ada langkah kedua.
4. **Semua berlaku per tanggal.** Riwayat pembina tersimpan, dan catatan lama tetap atas nama pengisinya.
5. **Hak lihat mengikuti penetapan.** Begitu ditetapkan, guru melihat kelompoknya; begitu diganti, aksesnya berakhir. Tidak ada pengaturan peran terpisah per guru.
6. **Pengganti sementara** memakai tanggal mulai dan selesai, lalu kembali sendiri ke pembina tetap.
7. **Yang kosong harus terlihat.** Murid tanpa kamar, kamar tanpa musyrif, kelas tanpa wali, dan kelompok yang pembinanya sudah tidak aktif di HCIS muncul paling atas, tidak pernah diam-diam hilang.

Satu kelompok punya satu pembina utama dan boleh punya pendamping dengan hak isi yang sama (`DRAFT` KSW-A-12). Kapasitas kamar menahan penempatan berlebih; kamar putra dan putri tidak bisa tertukar (`DRAFT` KSW-A-13). Penetapan ini milik Kesiswaan SQ; HCIS tetap pemilik data pegawai dan jabatannya.

#### Layar

| Pengguna | Tugas utama | Layar |
| --- | --- | --- |
| Kepala unit, Tata Usaha | Menempatkan santri dan menetapkan pembina | **Penetapan** |
| Musyrif, wali kelas | Melihat dan mengisi anak asuhnya | **Santri saya** / **Murid saya**, layar pertama setelah masuk; tidak perlu memilih kelas atau kamar dulu |

**Penetapan** punya dua bagian, **Mondok** dan **Full day**, masing-masing dengan jumlah anaknya. Wali kelas ditetapkan pada kelasnya dan berlaku untuk kedua bagian. Unit yang hanya punya satu pola tidak menampilkan pilihan itu.

| Langkah | Yang terjadi |
| --- | --- |
| 1. Buka | Yang belum ditempatkan ada paling atas dengan jumlahnya; di bawahnya kartu tiap kamar: nama, musyrif, terisi/kapasitas |
| 2. Pilih | Centang satu, beberapa, atau **Pilih semua**; bisa disaring per kelas dan nama |
| 3. Tujuan | **Pilih kamar** menampilkan kamar beserta sisa tempatnya; yang tidak cukup tidak bisa dipilih |
| 4. Selesai | Langsung tersimpan dengan pesan hasil dan **Urungkan**. Tanggal berlaku bawaannya hari ini dan bisa diubah |

- Mengganti musyrif: buka kartu kamar, pilih nama dari daftar pegawai HCIS.
- **Jadikan full day** dan **Jadikan mondok** ada di tempat yang sama, untuk satu atau banyak anak.
- Awal tahun ajaran: kelas mengikuti proses kenaikan kelas (§5.3). Kamar dan musyrif dapat disalin dari tahun lalu, dicoba dulu lalu diterapkan.
- Tidak ada seret-dan-lepas: cara itu sulit di ponsel dan tidak bisa dipakai lewat papan ketik. Semua aksi lewat centang dan tombol, setinggi 44–48 px.

### 5.9 Pembinaan (M3)

Diambil dari buku kerja musyrif yang ditunjukkan owner pada 2026-12-17. Yang diambil adalah **jenis catatannya**; daftar dan kalimatnya disusun sendiri oleh yayasan.

| Catatan | Untuk siapa | Cara isi | Orang tua melihat |
| --- | --- | --- | --- |
| **Mutaba'ah di sekolah** (daftar pendek: amalan yang terlihat guru, misalnya dhuha) | Semua murid | Per anak per hari, oleh **wali kelas** | Rekap pekanan |
| **Mutaba'ah di asrama** (misalnya qiyamullail, zikir petang) | Mondok | Per anak per hari, oleh **musyrif** | Rekap pekanan, digabung dengan yang di sekolah |
| **Kemandirian 40 hari** | Santri mondok yang baru masuk atau baru berpindah dari full day | Per anak, pada hari ke-3, 10, 20, 30, 40, oleh musyrif | Ya, kecuali poin bertanda sensitif |
| **Berat dan tinggi badan** | Semua | Mondok tiap bulan oleh musyrif, lainnya tiap semester oleh wali kelas; naik/turun dihitung sistem | Ya |
| **Kejadian harian** (sakit, paket, kejadian luar biasa) | Semua; paket hanya mondok | Per kejadian, oleh yang menangani: wali kelas di sekolah, musyrif di asrama | Sakit dan kejadian penting |
| **Catatan pengamatan** | Semua | Teks bertanggal oleh wali kelas atau musyrif | **Tidak** |

Aturannya:

1. **Dicatat per anak, bukan jumlah per kamar.** Buku kertas hanya menulis jumlah santri, yang tidak bisa menjadi laporan ke orang tua. Jumlah per kamar dihitung dari catatan per anak.
2. **Isi cepat:** tandai semua melaksanakan, lalu ubah yang tidak. Hari yang belum disimpan dibaca **"belum diisi"**, tidak pernah dianggap semua melaksanakan.
3. **Tidak diisi dua kali.** Setiap amalan ditandai **sekolah** atau **asrama**, jadi hanya satu orang yang mengisinya. Shalat berjamaah, kegiatan pagi, dan majelis ilmu dibaca dari daftar hadir (§5.4) bila sesinya ada.
4. Daftar amalan dan poin kemandirian adalah katalog per unit yang bisa diubah kepala unit; perubahan tidak menulis ulang catatan lama.
5. Infak dan menabung hanya ya/tidak, tanpa nominal. Tilawah harian hanya ya/tidak; jumlah hafalan tetap di vendor (KSW-D-04).
6. **Tidak ada cap karakter** seperti "pemarah" atau "pendiam". Kebutuhan khusus dicatat terpisah dengan akses terbatas (§10).

**Tidak diambil dari buku itu:** catatan diri musyrif (laporan per setengah jam, rencana pekanan, target pribadi, target baca, jadwal mengajar, biodata, kontrol keaktifan), karena itu urusan pegawai; dan latihan mengenal ciri fisik santri, karena bukan data yang perlu disimpan.

---

## 6. Kontrak data

### 6.1 SPMB SQ → Kesiswaan SQ (serah terima)

**Titiknya: "Konfirmasi terdaftar"** — saat panitia menutup daftar ulang, pendaftaran menjadi `Terdaftar` dan kursi menjadi `Pasti` (SPMB-001 §5, §6.4). Ini sudah direncanakan SPMB sebagai R4.

| Diserahkan | Tidak diserahkan |
| --- | --- |
| Rujukan anak di Keluarga SQ, rujukan keluarga, program (unit + kelas tujuan + pola fullday/boarding), tahun penerimaan, gelombang, tanggal konfirmasi | NIS (lahir di Kesiswaan SQ), identitas anak (milik Keluarga SQ), nilai seleksi, catatan panitia, data ekonomi, keputusan beasiswa (milik SPMB dan Keuangan) |

Kesiswaan SQ membuat satu Murid berstatus `calon` dengan mutasi `masuk_baru`, yang menjadi `aktif` pada hari pertama tahun ajaran. Idempoten per rujukan pendaftaran: serah terima yang diulang tidak membuat murid kedua. Pindah program setelah serah terima dikirim SPMB sebagai versi baru, seperti polanya ke Keuangan.

### 6.2 Kesiswaan SQ → Keluarga SQ — **kontrak terpenting**

Keputusan owner 14 Desember: **apa pun yang terbit di Kesiswaan SQ harus bisa dibaca orang tua** (KSW-D-01). Kontraknya sudah ada dan tidak dirancang ulang — `POST /internal/events` milik Keluarga SQ (KEL-IMPL-001 §6.2), idempoten per sumber + `ref` + `version`.

| `type` | Dipakai Kesiswaan SQ untuk | Tahap |
| --- | --- | --- |
| `child_status` | Status murid di kartu anak: "Kelas 4B · SDIT Tahfizh" (`info`); "Izin pulang s.d. 20 Des" (`warning`); "Lulus" (`success`) | M1 |
| `activity` | Izin disetujui, rapor terbit, pelanggaran dicatat, mutasi berlaku | M2–M4 |
| `action_item` | "Konfirmasi penjemputan", "Rapor siap diambil", "Lengkapi surat izin" | M2 |
| `bill` | **Tidak dipakai.** Semua tagihan milik Keuangan | — |

Ditambah **API keluarga per domain** sesuai pola KEL-001 §8 (satu UI portal + BFF): Keluarga SQ memanggil Kesiswaan SQ dengan akun layanan dan konteks keluarga yang ditandatangani, lalu Kesiswaan SQ memeriksa sendiri bahwa anak itu memang milik keluarga tersebut.

| Rute | Isi |
| --- | --- |
| Ringkasan per anak | Unit, rombel, status, rekap kehadiran periode berjalan, izin yang sedang berlaku, rapor terakhir |
| Kehadiran | Rekap bulan berjalan dan riwayat; per sesi bila orang tua membukanya |
| Perizinan | Riwayat, dan **aksi keluarga**: mengajukan izin pulang |
| Rapor | Daftar rapor terbit dan berkasnya |
| Pelanggaran | **Total poin dan kejadian terakhir saja**, tanpa catatan naratif pembina (`DRAFT` KSW-A-04) |
| Pembinaan | Rekap mutaba'ah pekanan, kemandirian 40 hari tanpa poin sensitif, berat dan tinggi badan, kejadian sakit dan penting (§5.9) |
| Pembina | Nama wali kelas, dan musyrif bila mondok, dari §5.8 |

**Dua hal kecil di Keluarga SQ yang harus ikut berubah** sebelum kontrak ini jalan, dan keduanya sudah tertulis sebagai batasan di sana:

1. `POST /internal/events` menolak tautan yang bukan ke origin pengirim (`LINK_NOT_ALLOWED`), dan pemetaan client → sumber baru mengenal `spmb-api` → `spmb`. Perlu ditambah `kesiswaan-api` → `kesiswaan` dengan origin `kesiswaan.sabilulquran.or.id`.
2. Sasaran Informasi `unit:<u>` saat ini dihitung dari baris `students` hasil impor CSV (asumsi K0-I1 nomor 2). Sumbernya berpindah ke §6.6 API murid aktif.

### 6.3 Kesiswaan SQ → Keuangan

KEU-001 §6.8 menyebutnya tanpa ragu: "Sekolah akan menjadi sumber **murid aktif, kelas, dan status keluar/pindah** untuk SPP rutin (R5)." Kesiswaan SQ menyediakan daftar murid aktif per unit per tahun ajaran beserta **polanya (mondok/full day)**, beserta peristiwa perubahan status, sehingga Keuangan bisa menutup Akun Tagihan murid yang keluar tanpa entri manual. Kesiswaan SQ tidak pernah menyentuh nominal.

### 6.4 Kesiswaan SQ → Sosial & Dakwah (OTA)

SOS-001 §6 nomor 6: donatur asuh menerima laporan berkala "kehadiran dan capaian hafalan secara ringkas, **tanpa** dokumen ekonomi, alamat, atau rapor mentah". Kesiswaan SQ menyediakan **agregat kehadiran per anak asuh per periode** saja. Capaian hafalan tidak tersedia selama tahfizh ada di vendor (§6.6). Nama anak hanya ditampilkan bila orang tua mengizinkan; persetujuan itu dicatat dan dibaca di Keluarga SQ, bukan di sini.

### 6.5 Wajah Laporan untuk Portal Organ

Wajib menurut ADR-0014 D4 karena aplikasi ini memegang data yayasan. Isinya **hanya angka agregat**: jumlah murid aktif per unit dan jenis kelamin, mutasi masuk dan keluar per periode, rata-rata kehadiran per unit, jumlah santri mondok dan full day. Tidak ada data per anak, sesuai ADR-0009.

### 6.6 Tahfizh (vendor) — tempat yang disediakan, belum dipakai

Owner menyatakan tahfizh sudah ditangani aplikasi vendor "untuk sekarang". Karena itu:

- Kesiswaan SQ **tidak** membangun halaqah, setoran, ujian, atau rapor hafalan.
- Kartu anak di Keluarga SQ **tidak menjanjikan hafalan**. Kalimat "hafalan terakhir" di KEL-001 §6 dikoreksi oleh dokumen ini.
- Model data menyediakan tempatnya: rapor berjenis dan kontrak ringkasan per anak bisa menerima sumber tambahan tanpa mengubah bentuk data. Bila vendornya kelak punya API atau diganti, yang ditambah hanya pengisinya.

### 6.7 Pengambilalihan daftar siswa dari Keluarga SQ

KEL-IMPL-005 sudah menuliskan jalan keluarnya sendiri. Urutannya:

| Langkah | Isi |
| --- | --- |
| 1 | Kesiswaan SQ M1 jalan dan berisi murid semua unit, hasil impor yang **memakai ulang aturan importer KEL-IMPL-005 §4** (baca kolom dari judul, `dryRun` → Terapkan, tautkan ke anak hanya bila NIK **dan** nama cocok, murid yang hilang dari daftar ditandai keluar) |
| 2 | Kartu Siswa membaca murid aktif dari Kesiswaan SQ, bukan dari tabel lokalnya |
| 3 | Impor CSV di Keluarga SQ **dimatikan**; peran `tata_usaha` di sana menyempit menjadi urusan kartu saja (foto, terbit, cetak, cek) |
| 4 | Sasaran Informasi `unit:<u>` ikut pindah sumbernya |

**Kartu Siswa sendiri tetap di Keluarga SQ** (KSW-D-10). Alasannya praktis: QR pada kartu yang sudah tercetak menunjuk ke `keluarga.sabilulquran.or.id/cek/<kode>`, dan memindahkan halaman itu berarti mematikan kartu yang sudah ada di tangan murid.

---

## 7. Pola yang dipakai ulang, bukan dibuat baru

| Kebutuhan | Pola yang sudah terbukti | Dari |
| --- | --- | --- |
| Kehadiran harian | Fakta ≠ keputusan; satu rekaman kanonik per subjek per tanggal; `source` eksplisit; audit sebelum/sesudah; absennya rekaman bukan berarti alpa | HCIS ATT-001 |
| Banyak sesi dalam satu hari | Blok Kerja: tiap blok punya penilaian sendiri, hari dengan blok kosong = "tidak lengkap" | HCIS ATT-013 |
| Penerimaan murid baru dan kenaikan kelas | Checklist bertemplat: pustaka tugas → templat per situasi → *run* saat kejadian, tenggat relatif terhadap tanggal acuan | ADR-0016 |
| Impor daftar murid | `dryRun` wajib, terapkan dalam satu transaksi, baris ditolak beserta alasan, penautan hanya bila NIK dan nama cocok | KEL-IMPL-005 §4 |
| Rujukan unit dan pegawai | `hcis:org-node:<uuid>`, `hcis:employee:<uuid>`, *last-known-good projection* | ADR-0007 |
| Peristiwa ke portal keluarga | `POST /internal/events` idempoten per sumber + `ref` + `version` | KEL-IMPL-001 §6.2 |

Tidak ada mesin presensi baru, tidak ada mesin checklist baru, dan tidak ada master unit atau master anak kedua.

---

## 8. Tahapan

| Tahap | Isi | Mengapa urutannya begitu |
| --- | --- | --- |
| **M1 — Induk murid** | Murid dan polanya, tahun ajaran, rombel, kamar, **penetapan pembina** (§5.8), mutasi, kenaikan kelas massal, impor murid lama, serah terima dari SPMB, API murid aktif, `child_status` ke Keluarga SQ, wajah Laporan dasar | Satu-satunya tahap yang menghapus utang di tiga aplikasi lain: impor CSV Kartu Siswa mati, Keuangan R5 terbuka, Sosial punya sumber |
| **M2 — Kehadiran & perizinan** | Sesi dan daftar hadir, izin pulang/keluar/kunjungan/sakit termasuk pengajuan dari keluarga, rekap ke Keluarga SQ | Dua hal yang ditanya orang tua tiap hari, dan satu alur karena izin adalah alasan ketidakhadiran |
| **M3 — Pembinaan** | Mutaba'ah, kemandirian 40 hari, berat dan tinggi badan, kejadian harian, catatan pengamatan (§5.9), katalog dan kejadian pelanggaran, poin | Membaca daftar hadir M2 supaya tidak diisi dua kali; bagian asramanya hanya untuk santri mondok |
| **M4 — Rapor & kalender** | Periode penilaian, rapor terbit dan berkasnya, kalender unit, tampil di Keluarga SQ | Musiman; bentuknya bergantung jawaban Dapodik vs Excel (KSW-A-05) |

**M1 dirilis sendirian dan sederhana.** Dengan tahfizh di luar cakupan, aplikasi ini memang ramping, dan itu disengaja: intinya "siapa murid aktif, hadir atau tidak, dan di mana dia malam ini".

Kamar masuk M1, bukan M3: di M2 musyrif sudah mengisi kehadiran kamar asuhannya, sehingga kamar dan pemegangnya harus ada lebih dulu.

Fase Keluarga SQ yang terbuka karenanya: **K2** (absensi, kalender, rapor) oleh M2 dan M4; **K3** (izin pulang, poin disiplin) oleh M2 dan M3 — uang saku tetap menunggu Keuangan. **K4** (pesan dua arah dengan wali kelas) tetap di luar cakupan dokumen ini.

---

## 9. Peran dan hak akses

| Peran | Jangkauan | Izin |
| --- | --- | --- |
| `murid_admin` | Semua unit | Semua, termasuk katalog, tahun ajaran, dan peran |
| `tu_unit` | Satu unit | Induk, mutasi, impor, rombel, kamar, penetapan pembina, terbit rapor |
| `wali_kelas` | Rombelnya, **dari penetapan §5.8** | Urusan sekolah: kehadiran, mutaba'ah sekolah, kejadian, catatan, usul izin. Catatan asrama santrinya: baca saja |
| `musyrif` | Kamar asuhannya, **dari penetapan §5.8** | Urusan asrama: kehadiran asrama, mutaba'ah asrama, kemandirian, perizinan, pelanggaran, kejadian, catatan. Catatan sekolah santrinya: baca saja |
| `kepala_unit` | Satu unit | Baca semua; penetapan pembina; katalog pembinaan; menyetujui mutasi keluar dan pelanggaran berat |
| `peninjau` | Sesuai pemberian | Baca saja |

Nilai dan catatan per anak tidak pernah terlihat lintas unit. Organ hanya mendapat agregat. Pemberian peran per unit mengikuti pola `tata_usaha` Kartu Siswa yang sudah berjalan. `DRAFT` KSW-A-03.

---

## 10. Privasi, keamanan, audit

- Data murid adalah **data anak**: UU PDP 27/2022 dan arah PP 33/2026 meminta persetujuan orang tua yang terverifikasi. Jalur persetujuan itu milik Keluarga SQ (KEL-001 §10); Kesiswaan SQ membacanya dan tidak membuat jalur sendiri.
- NIK tidak pernah disimpan utuh, tidak pernah masuk URL, log, token, atau audit. Hanya HMAC.
- Audit mencatat: impor diterapkan, mutasi termasuk ganti pola, penetapan dan penggantian pembina, penempatan kamar, koreksi kehadiran (dengan snapshot sebelum/sesudah), keputusan izin, pencatatan dan penghapusan pelanggaran, rapor terbit dan ditarik, serta pembukaan data murid oleh staf. Metadata audit tidak memuat nama, NIK, nomor HP, atau isi nilai.
- Pelanggaran dan catatan pembina adalah catatan internal. Orang tua melihat total poin dan kejadian terakhir; narasinya tidak dikirim (`DRAFT` KSW-A-04).
- **Catatan pengamatan** hanya dibaca wali kelas anak itu, musyrifnya bila mondok, dan kepala unit. Poin kemandirian bertanda sensitif (misalnya mengompol) tidak tampil di Keluarga SQ; pembina menyampaikannya langsung.
- **Kebutuhan khusus dan kondisi kesehatan** disimpan terpisah dari profil, hanya dibuka oleh kepala unit, wali kelas, dan musyrif anak itu, dan setiap pembukaannya diaudit (`DRAFT` KSW-A-14).
- WhatsApp tetap hanya memberi tahu; catatan resmi ada di portal. Nilai, poin, dan alasan izin tidak pernah dikirim utuh lewat WA. Pengiriman lewat Kirim SQ, tidak pernah memanggil JalurPesan langsung.
- Retensi mengikuti keputusan Keluarga SQ: data disimpan selamanya dan terikat ke akun keluarga.

---

## 11. Yang tidak termasuk

| Di luar cakupan | Pemiliknya |
| --- | --- |
| Tahfizh: halaqah, setoran, ujian, rapor hafalan | Aplikasi vendor (KSW-D-04) |
| Catatan kerja musyrif dan guru tentang dirinya sendiri | Urusan pegawai (§5.9) |
| SPP, uang masuk, cicilan, uang saku dan tabungan santri | Keuangan |
| Mushaf, papan tilawah | Al-Qur'an |
| Pendaftaran, seleksi, beasiswa | SPMB SQ |
| Identitas anak, akun keluarga, Kartu Siswa, persetujuan | Keluarga SQ |
| Pesan dua arah wali kelas ↔ orang tua | Keluarga SQ K4, setelah M4 |
| Penilaian dan rapor akademik formal | Sistem resmi unit (`DRAFT` KSW-A-05) |
| Jadwal pelajaran dan administrasi KBM, e-learning, perpustakaan, poliklinik, ujian daring | Belum ada yang meminta |
| Sinkron otomatis ke Dapodik/EMIS | Tidak dirancang; impor CSV satu arah sudah cukup |

---

## 12. Keputusan

| No | Keputusan | Sumber |
| --- | --- | --- |
| **KSW-D-01** | **Laporan ke orang tua wajib.** Apa pun yang terbit di Kesiswaan SQ — rapor, rekap kehadiran, izin, poin — harus sampai ke kartu anak di Keluarga SQ lewat kontrak yang sudah ada, bukan lewat kontrak baru | Owner, 2026-12-14 |
| **KSW-D-02** | **Satu aplikasi untuk empat unit** (TTSQ, SDIT, SMPIT, PKBM) dengan **satu induk murid**; modul asrama hanya menyala untuk unit berasrama, sehingga wajahnya tipis di TTSQ dan SDIT serta tebal di pesantren. Bukan dua aplikasi | Owner, 2026-12-15 |
| **KSW-D-03** | **Nama aplikasi: Kesiswaan SQ**, di `kesiswaan.sabilulquran.or.id`. Menggantikan nama kerja "Sekolah" (ADR-0014 D9 menyerahkan nama final ke saat rancangan diterima). Dua nama sempat dipakai lalu ditarik: **"Kesantrian"** karena terkesan hanya pesantren padahal cakupannya empat unit, dan **"Murid SQ"** karena **subdomain adalah pintu masuk staf** — guru dan pengasuh yang membukanya untuk mengisi data, sehingga `murid.` salah terbaca sebagai aplikasi milik murid, sejajar dengan `keluarga.` yang memang milik keluarga. "Kesiswaan" sekaligus lebih tepat: dalam administrasi sekolah ia berarti urusan siswa **di luar kurikulum**, persis cakupan aplikasi ini. Di unit pesantren, layarnya menulis "santri" mengikuti pola payung Kartu Siswa (keputusan owner 2026-11-03) | Owner, 2026-12-15 |
| **KSW-D-04** | **Tahfizh di luar cakupan** karena sudah ditangani aplikasi vendor. Tidak ada halaqah, setoran, ujian, atau rapor hafalan di sini, dan kartu anak di Keluarga SQ tidak menjanjikan hafalan | Owner, 2026-12-15 |
| **KSW-D-05** | **Identitas anak tetap milik Keluarga SQ.** Kesiswaan SQ menyimpan identitas cadangan hanya selama murid belum tertaut ke anak, dan berhenti memakainya begitu tertaut | KEL-001 §3, STRUKTUR-001 §9 nomor 1 |
| **KSW-D-06** | **Serah terima dari SPMB pada "Konfirmasi terdaftar"**, bukan pada pengumuman diterima | SPMB-001 §5, §6.4 |
| **KSW-D-07** | **NIS diberikan Kesiswaan SQ**, tidak dibawa dari SPMB | Konsekuensi KSW-D-06 |
| **KSW-D-08** | **Status murid adalah turunan riwayat mutasi**, bukan kolom yang disunting langsung | Pola employment action HCIS |
| **KSW-D-09** | **Kehadiran adalah fakta, bukan keputusan disiplin**; keduanya alur terpisah | HCIS ATT-001 prinsip 1 |
| **KSW-D-10** | **Kartu Siswa tetap di Keluarga SQ**; hanya sumber daftar murid aktifnya yang pindah ke Kesiswaan SQ dan impor CSV-nya dimatikan. Memindahkan halaman cek akan mematikan QR pada kartu yang sudah tercetak | KEL-IMPL-005 §1, §6 |
| **KSW-D-11** | **Program dan database sendiri** (bawaan ADR-0014 D6): datanya data anak dan tumbuh setiap hari sekolah; tidak ada alasan D6 untuk menitipkannya di proses Hub | ADR-0014 D6 |
| **KSW-D-12** | **Wajah Laporan wajib ada** untuk Portal Organ, berisi agregat saja | ADR-0014 D4, ADR-0009 |
| **KSW-D-14** | **Mondok atau full day dipilih per anak** di SMPIT dan PKBM, karena keduanya juga punya program full day. Menu dan catatan asrama menyala menurut **pola anak**, bukan menurut unit; ini mempertegas KSW-D-02 | Owner, 2026-12-17 |
| **KSW-D-15** | **Penetapan santri ke guru adalah bagian sistem dan harus mudah dipakai.** Rancangannya §5.8 | Owner, 2026-12-17 |
| **KSW-D-16** | **Mutaba'ah dicatat per anak.** Daftar pendek di sekolah untuk semua murid, ditambah daftar asrama untuk yang mondok. Amalan di rumah yang diisi orang tua menyusul, belum dirancang | Owner, 2026-12-17 |
| **KSW-D-17** | **Tidak ada cap karakter pada anak.** Diganti catatan pengamatan bertanggal yang hanya dibaca pembina; kebutuhan khusus dicatat terpisah dengan akses terbatas | Owner, 2026-12-17 |
| **KSW-D-18** | **Dari buku kerja musyrif hanya catatan tentang santri yang diambil**, dengan pembagian §5.9. Catatan diri musyrif, ciri fisik, dan jumlah hafalan tidak masuk | Owner, 2026-12-17 |
| **KSW-D-19** | **Urusan sekolah semua murid dipegang wali kelas; urusan asrama santri mondok dipegang musyrif.** Dibagi menurut urusannya, bukan menurut anaknya | Owner, 2026-12-17 |

KSW-D-13 (halaman depan sementara di proses Hub) ada di [KSW-IMPL-001](../specs/KSW-IMPL-001-r0-halaman-depan.md) §3.

---

## 13. Asumsi `DRAFT`

Diambil agen di bawah instruksi berdiri owner 26–27 Oktober 2026 (ambil default paling masuk akal, catat, jalan terus). Semuanya menunggu tinjauan owner dan boleh diubah tanpa membongkar rancangan.

| No | Asumsi |
| --- | --- |
| **KSW-A-01** | Wali kelas dan musyrif mengisi kehadiran **dari ponsel** (PWA), Tata Usaha mengisi induk dan rapor dari komputer. **Tidak ada mesin sidik jari atau kartu untuk murid** di tahap mana pun; `source: integration` disediakan di model data tetapi tidak ada pengisinya |
| **KSW-A-02** | Mondok adalah **atribut murid** (`pola: boarding` + kamar), bukan induk murid terpisah. Bagian "menu asrama menurut unit" sudah digantikan KSW-D-14 |
| **KSW-A-03** | Peran dan jangkauan seperti §9, diberikan per unit mengikuti pola `tata_usaha` Kartu Siswa |
| **KSW-A-04** | Pelanggaran dicatat **per kejadian** dengan bobot poin dari katalog; total poin adalah agregat turunan. Orang tua melihat total poin dan kejadian terakhir, **tanpa** catatan naratif pembina |
| **KSW-A-05** | **Rapor akademik formal tetap dibuat di sistem resmi unit** (Dapodik/e-Rapor); Kesiswaan SQ menyimpan berkas terbit dan ringkasan nilainya untuk ditampilkan ke keluarga. Bila ternyata unit masih memakai Excel, M4 berubah menjadi penilaian penuh dan asumsi ini gugur (§15 nomor 1) |
| **KSW-A-06** | Aplikasi tahfizh vendor **tidak mengirim apa pun** ke SQ Suite. Tempatnya disediakan di model data, tetapi tidak ada integrasi yang dirancang sebelum vendornya diketahui (§15 nomor 2) |
| **KSW-A-07** | Tahun ajaran berganti **1 Juli**, dengan tenggang daftar tahun lalu sampai 31 Agustus — sama persis dengan Kartu Siswa, supaya dua aplikasi tidak berbeda tanggal |
| **KSW-A-08** | Daftar jenis mutasi dan status murid seperti §5.1 dan §5.3 |
| **KSW-A-09** | Alamat `kesiswaan.sabilulquran.or.id`, repo `sabilulquran/kesiswaan-sq`, database `sqcore_kesiswaan` |
| **KSW-A-10** | Periode penilaian dua kali setahun (per semester) |
| **KSW-A-11** | Keluarga tidak pernah masuk ke `kesiswaan.`; seluruh wajah keluarga ada di Keluarga SQ |
| **KSW-A-12** | Wali kelas dan musyrif bisa membaca catatan satu sama lain tentang anak yang sama, tetapi hanya mengisi bagiannya. Satu pemegang utama per kelas atau kamar, boleh ada pendamping |
| **KSW-A-13** | Penetapan dilakukan kepala unit atau Tata Usaha unit itu, tanpa persetujuan bertingkat. Kamar dipisah putra/putri dan tidak boleh melebihi kapasitas |
| **KSW-A-14** | Amalan mana yang termasuk sekolah dan mana yang asrama ditetapkan kepala unit di katalog. Kebutuhan khusus dan catatan pengamatan hanya dibaca wali kelas, musyrif bila mondok, dan kepala unit |

---

## 14. Risiko

| Risiko | Penanganan |
| --- | --- |
| **Kapasitas Mi8.** Satu proses dan satu database lagi di ponsel yang sudah menjalankan belasan layanan | Ukur memori sebelum M1 ditulis spesifikasinya, seperti yang diminta untuk Kerja SQ dan Sosial. Bila tidak muat, M1 ditahan sampai pindah server — bukan dikompromikan menjadi titipan di proses Hub, karena datanya data anak |
| **Barisnya tumbuh terus.** Kehadiran per murid per sesi per hari adalah tabel yang paling cepat besar di seluruh SQ Suite | Ringkasan periodik disimpan terpisah dari rekaman mentah; retensi rekaman mentah ditinjau saat M2 ditulis |
| **Murid lama tanpa keluarga di Keluarga SQ.** Sebagian besar murid yang sudah bersekolah sebelum SPMB belum punya data keluarga | `child_ref` boleh kosong dengan identitas cadangan (§5.1); penautan menyusul lewat NIK + nama, memakai aturan yang sudah terbukti di Kartu Siswa |
| **Dua sumber kebenaran selama peralihan.** Antara M1 jalan dan impor CSV dimatikan, daftar murid ada di dua tempat | Urutan §6.7 dijalankan sebagai satu peralihan berarah, bukan dua sistem paralel; impor CSV dimatikan di langkah yang sama ketika Kartu Siswa mulai membaca dari Kesiswaan SQ |
| **Vendor tahfizh berubah atau berhenti.** "Untuk sekarang" bisa berubah | Model data tidak mengandaikan vendornya ada; bila kelak masuk, yang ditambah hanya pengisi dan satu jenis rapor |
| **Mutaba'ah diisi asal centang** karena "tandai semua" terlalu mudah | Hari yang belum disimpan dibaca "belum diisi"; kepala unit melihat kelengkapan isian per pembina; daftar amalan dibuat pendek |
| **Pola dari SPMB salah.** Data pendaftar 2026/2027 ke atas masuk sebagai boarding lebih dulu dan yang full day dipindahkan panitia satu per satu | Impor M1 menampilkan jumlah mondok dan full day per kelas untuk dicek Tata Usaha sebelum **Terapkan**; salah pola dibetulkan massal di layar Penetapan |

---

## 15. Langkah berikutnya

Tidak ada yang menahan penulisan spesifikasi M1 selain dua pertanyaan di bawah, dan keduanya hanya mengubah M4 dan §6.6 — bukan M1.

1. **Rapor akademik SDIT, SMPIT, dan PKBM sekarang dibuat di e-Rapor Dapodik atau masih Excel?** Default KSW-A-05 mengandaikan sistem resmi. Bila Excel, M4 menjadi penilaian penuh.
2. **Aplikasi tahfizh vendor itu apa, dan apakah ia bisa mengirim ringkasan hafalan?** Default KSW-A-06 mengandaikan tidak.
3. Kapasitas Mi8 diukur 2026-12-15: MemAvailable ±1,37 GB, tetapi swap terpakai ±1,96 dari 2,3 GB; satu proses Node ±70–90 MB. Ukur ulang tepat sebelum spesifikasi M1 ditulis.
4. Hostname `kesiswaan.sabilulquran.or.id` sudah hidup (KSW-IMPL-001).
5. Setelah M1 diterima, Keluarga SQ menulis perubahan kecilnya sendiri (§6.2 nomor 1 dan 2, §6.7) sebagai spesifikasi di repo `keluarga-sq`.

**Tidak ada kode M1 sebelum spesifikasi implementasinya (`KSW-IMPL-002`) diterima.**
