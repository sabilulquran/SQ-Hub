# Learning & Development pegawai SQ Suite (LND-001)

**Status:** DRAFT / DISCOVERY. Dokumen ini tidak mengizinkan implementasi, perubahan production, pembuatan repo, atau migrasi database. Butir bertanda `DRAFT` di §13 adalah default yang diambil agen dan belum dikonfirmasi owner; tiga pertanyaan yang hanya owner dapat jawab ada di §14.
**Spesifikasi:** LND-001. Belum ada spesifikasi implementasi; yang berikutnya ditulis di repo `hcisysq`, bukan di sini (§16).
**Tanggal:** 2026-12-15 (revisi 1 — owner memilih aplikasi sendiri; §3, §8, §12, §13, §16 ditulis ulang. Revisi 0 pada tanggal yang sama menyimpulkan tetap modul HCIS)
**Cakupan:** pelatihan dan pengembangan **guru dan pegawai yayasan**. Pembelajaran murid tidak termasuk (§3.4, §11).
**Terkait:**
- **[ADR-0018](../architecture/adr/0018-training-moves-from-hcis-to-its-own-application.md)** — penempatan, nama, kontrak, dan rencana ekstraksi (ACCEPTED owner 2026-12-15)
- STRUKTUR-001 §4, §5.2, §5.3, §9 · ADR-0014 D4, D6, D9 · ADR-0001 (batas platform) · **ADR-0015** (preseden: Kalender keluar dari HCIS) · ADR-0007 (Organization Directory) · ADR-0016 (checklist bertemplat) · ADR-0009 (Ringkasan Yayasan)
- HCIS: `hcisysq/docs/domain/training-lms-discovery.md` (TRAIN-001, discovery, keputusan owner 2026-10-20), `training.md` (Paket 1), `training-evaluation.md` (R3), `training-online-modules.md` (R4), `employment-administration-package2.md` (EMP-007/EMP-008), `performance-review.md` (PERF-001), `onboarding-exit-checklist.md` (EMP-014), `docs/product/mobile-app-design.md` (MOBILE-001 §1)
- [`benchmark-microsoft-2026-12.md`](benchmark-microsoft-2026-12.md) baris "Dynamics 365 Human Resources: pelatihan"
- [`kesiswaan-sq-module-design.md`](kesiswaan-sq-module-design.md) §2 (batas tanggung jawab murid)
- [`struktur-sq-suite.md`](struktur-sq-suite.md) §5.3 (modul di dalam HCIS)

---

## 1. Dasar

### 1.1 Pertanyaan yang dibawa ke sesi ini

"Susun spesifikasi aplikasi **Learning Management System** untuk SQ Suite, untuk Learning & Development guru dan pegawai yayasan."

### 1.2 Temuan yang mengubah pertanyaannya

**LMS pegawai itu sudah ada, sudah dirancang sampai dalam, dan sebagian besar sudah dibangun.** Ia bukan aplikasi; ia modul `training` di dalam HCIS, dengan spesifikasi TRAIN-001.

| Yang ada | Keadaan | Bukti |
| --- | --- | --- |
| **Arah dan keputusan owner** | Discovery lengkap 2026-10-20, 16 keputusan Product Owner, termasuk analisis "fitur HCIS atau aplikasi terpisah" | `training-lms-discovery.md` §3, §4 |
| **Paket 1 (R1 + inti R2)** — program, sesi terjadwal, peserta, kehadiran per sesi, blokir bentrok jadwal, catatan pelatihan internal dan eksternal, unggah sertifikat, jam pelatihan, rekap jam per tahun | Dibangun 2026-11-02 | `training.md`; migrasi `0118_training_records.sql`, `0119_training_permissions.sql` |
| **R3 — evaluasi** empat tingkat Kirkpatrick: instrumen, rencana evaluasi per program, kuesioner reaksi standar anonim, pre/post test dinilai di server, rubrik 1–4, penilaian atasan, rekap per program dan per pegawai | Dibangun 2026-11-17 | `training-evaluation.md`; migrasi `0155_training_evaluation.sql` |
| **R4 — modul daring** video yang tidak bisa dilewati dan tidak bisa dipercepat dengan kredit dihitung server, bacaan, kuis per modul, penyelesaian masuk catatan pelatihan | Dibangun 2026-11-17, **di balik sakelar `TRAINING_ONLINE_ENABLED` yang mati** sampai kapasitas penyimpanan disediakan | `training-online-modules.md`; migrasi `0158_training_online_modules.sql` |
| **Penilaian independen dari luar** | Benchmark Microsoft Dynamics 365 Human Resources, baris "pelatihan": *"Ada (dibangun, belum dipakai): HCIS (pelatihan TRAIN-001, keahlian/sertifikat, penilaian kinerja PERF-001)"*, prioritas **Rendah: sudah dibangun** | `benchmark-microsoft-2026-12.md` |

Membangun "aplikasi LMS" sekarang berarti membuang empat migrasi, satu modul API, dua halaman web, dan enam berkas tes yang sudah ada di production — untuk mendapatkan hal yang sama. Itu bukan pekerjaan yang pantas dikerjakan.

### 1.3 Jadi pertanyaan yang sebenarnya

Bukan **"di mana membangun LMS"**, melainkan **"apa yang masih kurang supaya pekerjaan L&D yayasan benar-benar jalan"** — dan dalam urutan apa. Itu isi dokumen ini.

Pertanyaan penempatannya tetap diajukan ulang dan dijawab owner pada hari yang sama: **domain ini keluar dari HCIS menjadi aplikasi sendiri** (§3, ADR-0018). Yang dibangun tetap jurang §6; yang berubah adalah di mana ia dibangun, dan satu tahap ekstraksi yang mendahului semuanya.

### 1.4 Satu angka yang membentuk seluruh urutan

| | |
| --- | --- |
| Pegawai aktif | 97 |
| Akun dibuatkan | 81 |
| Akun yang **pernah dipakai masuk** | **5** |

(MOBILE-001 §1, data HCIS.) HCIS sudah punya lebih dari tiga puluh layar pegawai, pelatihan termasuk, dan 74 orang tidak pernah membuka satu pun.

**Konsekuensi yang mengikat §8:** tahap pertama L&D tidak boleh menuntut seorang pun pegawai masuk aplikasi. Ia harus berguna bagi Human Capital sendiri bahkan bila angka "pernah masuk" tetap 5. Fitur yang baru berguna setelah pegawai masuk ditaruh di tahap sesudahnya — bukan karena tidak penting, tetapi karena nilainya nol sampai pintu masuknya terbuka.

---

## 2. Batas tanggung jawab

| Bidang | Pemilik | Catatan |
| --- | --- | --- |
| **Program pelatihan, sesi, peserta, kehadiran, evaluasi, catatan dan jam pelatihan, materi daring, matriks kompetensi jabatan** | **SQ Learning Center** (aplikasi sendiri, ADR-0018) | Pemilik. Keluar dari HCIS; tidak ada pemilik kedua di SQ Suite |
| Kompetensi dan sertifikat yang **dimiliki** pegawai, beserta masa berlakunya | **HCIS — EMP-008** | TRAIN mengusulkan, tidak pernah menulis langsung (§12 LND-D-06) |
| Kompetensi yang **dituntut jabatan** (matriks kompetensi jabatan) | **SQ Learning Center** | EMP-008 §2 melemparkannya ke "PERF-001 dan TRAIN-001"; keduanya tidak mengambilnya. LND-D-05 menutup celah ini, dan pemiliknya ikut keluar bersama domainnya |
| Pendidikan formal dan gelar | **HCIS — EMP-007** | Bukan pelatihan |
| Penilaian kinerja, siklus, predikat | **HCIS — PERF-001** | Hasil pelatihan **bukan** komponen nilainya (LND-D-07) |
| Checklist onboarding dan pegawai keluar | **HCIS — EMP-014** (ADR-0016) | Dipakai ulang, tidak digandakan (LND-D-08) |
| Unit, jabatan, atasan langsung | **HCIS — ORG-004**, diterbitkan lewat Organization Directory | Sasaran penugasan dan pengisi evaluasi penerapan |
| Tes dan asesmen **pelamar kerja** | **Karir SQ** | Realm eksternal; mesin tes tidak dipakai bersama (LND-A-10) |
| Hasil belajar, rapor, kehadiran **murid** | **Kesiswaan SQ** (KSW-001 §2) | Bukan pelatihan pegawai |
| Halaqah, setoran, ujian tahfizh | **Aplikasi vendor di luar SQ Suite** (KSW-D-04) | — |
| **Pembelajaran daring untuk murid atau wali** | **tidak ada, dan tidak diklaim siapa pun** | Bila kebutuhannya muncul, ia diputuskan tersendiri (§3.4) |
| Pengingat WhatsApp | **Kirim SQ** lewat port `WhatsAppSender` | Tidak pernah langsung ke gateway |
| Penjadwalan dan kalender | **HCIS CAL-001**, dijadwalkan pindah ke **Kerja SQ** (ADR-0015) | Pelatihan tetap di HCIS; Kerja SQ membacanya lewat kontrak |

---

## 3. Letak — keputusan arsitektur

### 3.1 Keputusan

**Domain ini keluar dari HCIS menjadi aplikasi sendiri: SQ Learning Center, dengan program, database, repo, dan alamat sendiri.** Diputuskan owner 2026-12-15 dan dicatat di **[ADR-0018](../architecture/adr/0018-training-moves-from-hcis-to-its-own-application.md)**, yang memuat penempatan, nama, keenam kontrak, dan rencana ekstraksinya.

Keputusan ini **menggantikan** keputusan Product Owner 2026-10-20 nomor 1 dan LND-D-01 sebagaimana terbit pada revisi 0 dokumen ini, yang menguji ulang keputusan itu dan mempertahankannya. Owner melihat seluruh penimbangannya — tiga pilihan beserta ongkos terukurnya — lalu memilih ekstraksi.

| Hal | Usulan | Status |
| --- | --- | --- |
| Nama | **SQ Learning Center** | `DRAFT` LND-A-13 (ADR-0014 D9 menyerahkan nama kepada owner) |
| Alamat | `learn.sabilulquran.or.id` | `DRAFT` LND-A-14; DNS belum ada |
| Repo | `sabilulquran/sq-learning-center` | `DRAFT` LND-A-14 |
| Database | `sqcore_learning` | `DRAFT` LND-A-14 |
| Penempatan | Program dan database sendiri — bawaan ADR-0014 D6 | ADR-0018 D3 |

### 3.2 Tiga angka yang diukur sebelum memutuskan

Ketiganya diukur 15 Desember 2026, bukan diperkirakan.

| Yang diukur | Hasil | Artinya |
| --- | --- | --- |
| **Isi tabel di production** | 18 tabel `training_*`, **seluruhnya 0 baris**, kecuali `training_instruments` 1 baris | **Tidak ada data yang perlu dimigrasikan.** Skema ditulis ulang di database baru; tidak ada cutover, rekonsiliasi, atau masa tunggu |
| **Luas keterkaitan** | Hanya `app.ts` yang mengimpor modulnya. Tiga berkas membaca tabelnya: dua di `modules/meetings/` (yang memang sudah akan keluar dari HCIS menurut ADR-0015) dan satu laporan di `modules/reports/` | Yang benar-benar tersisa sebagai pekerjaan pembersihan adalah **satu laporan**, ditambah layar web |
| **Kapasitas Mi8** | MemAvailable ±1,37 GB, disk sisa 14 GB, **swap 1,96 dari 2,3 GB terpakai**; RSS proses Node yang berjalan 26–85 MB, bukan 200–350 MB seperti perkiraan di capacity plan | Sepasang proses baru **muat**. Ongkosnya latensi pada host yang sudah menukar ±2 GB ke flash, bukan gagal start |

Angka pertama juga menentukan **waktunya**: tahap L1-lah yang akan mengisi ke-18 tabel itu. Ekstraksi hari ini adalah penulisan skema; ekstraksi sesudah L1 adalah migrasi data pegawai dengan cutover. Karena itu ekstraksi menjadi tahap **E** dan mendahului L1 (§8).

### 3.3 Ongkos yang diterima, dinyatakan terus terang

Dokumen ini tidak berpura-pura pemisahan itu gratis.

1. **Blokir bentrok jadwal turun kelas.** Hari ini sesi pelatihan dan rapat mengunci baris `employees` yang sama `FOR UPDATE` dalam satu transaksi di satu database. Lintas database, mekanisme itu tidak ada. Jaminan yang ditegakkan constraint database menjadi jaminan yang ditegakkan kontrak jaringan — ongkos yang sama persis dicatat ADR-0015 saat Kalender keluar, dan diterima owner di sana secara sadar.
2. **Fakta kesibukan tersebar di tiga aplikasi.** Setelah ADR-0015 dan ADR-0018: HCIS (cuti, dinas, penugasan lapangan, kalender kerja), Kerja SQ (agenda), SQ Learning Center (sesi pelatihan). ADR-0018 D5 menolak enam endpoint bikinan sendiri dan menetapkan **satu bentuk kontrak kesibukan** yang diterapkan ketiganya, gagal-tertutup bila sumbernya tak terjangkau.
3. **Enam kontrak ada di tempat yang dulu tidak ada satu pun**, dan dua di antaranya pekerjaan sungguhan: **K2 atasan langsung** (Direktori Organisasi belum menerbitkannya utuh — sudah ditandai sebagai tindak lanjut sejak EMP-014) dan **K3 kesibukan**.
4. **L1 tertunda selama tahap E.** Tahap E tidak menghasilkan satu pun layar baru bagi pengguna. Itu memang maksudnya: dibayar sekali, selagi harganya nol baris.
5. **Satu proses lagi di host yang sudah swap.** Muat, tetapi menambah tekanan. Pindah server tetap jawaban sebenarnya.

### 3.4 Yang justru membaik

- **Beban video keluar dari aplikasi yang juga memegang payroll.** Pertumbuhan disk, kebijakan backup berkas besar, dan proses penyaji menjadi urusan aplikasinya sendiri dan bisa diukur untuknya — persis hal yang membuat R4 canggung di dalam HCIS.
- **HCIS berkurang 18 tabel dan ±4.675 baris.**
- **Rilis sendiri.** Pelatihan tidak lagi ikut antre di balik rilis kepegawaian, dan sebaliknya.
- **Pintu sendiri yang bisa dilebarkan nanti** tanpa menyentuh HCIS.

### 3.5 Skenario "suatu saat untuk murid atau wali"

Keputusan hari ini **tidak** menjadikan SQ Learning Center aplikasi pembelajaran untuk murid. Ia memberi domain pegawai aplikasinya sendiri; ia tidak memberi aplikasi itu audiens kedua.

Alasannya tidak berubah dari revisi 0: pembelajaran murid berbeda realm (`sq-keluarga` atau akun murid, bukan `sq-staff`), berbeda pemilik data (Kesiswaan SQ dan Keluarga SQ), berlipat jumlah barisnya, dan tunduk pada aturan privasi data anak. Dan tidak ada satu pun aplikasi SQ Suite yang mengklaimnya hari ini: KSW-001 §2 menempatkan hasil belajar, kehadiran, dan rapor di Kesiswaan SQ, bukan materi, tugas, atau kelas daring; tahfizh ada di vendor; Al-Qur'an sudah menyingkir dari halaqah dan rapor.

Bila kebutuhan itu muncul, ia diputuskan tersendiri menurut STRUKTUR-001 §9, di realm yang memiliki orang-orangnya, dan **memakai ulang polanya — mesin instrumen, kontrol tonton, kredit server — bukan tabelnya** (LND-D-04, ADR-0018 D10).

Satu akibat praktis dari itu ada pada nama: **"Belajar SQ" sengaja tidak dipakai** di sini dan disisakan untuk aplikasi pembelajaran murid bila kelak ada (ADR-0018 D2).

### 3.6 Nama

**SQ Learning Center**, diputuskan owner 2026-12-17, dengan anak judul *Sabilul Qur'an Learning & Development Center*. Alamat `learn.sabilulquran.or.id`, repo `sq-learning-center`, database `sqcore_learning`. Alasan owner: lugas, profesional, mudah dikenali, dan fleksibel untuk menampung berbagai program pembelajaran dan pengembangan SDM.

ADR-0014 D9 menyerahkan nama kepada owner, jadi keputusan ini berlaku. Ia menyimpang dari pola rumah dalam dua hal, dan keduanya dicatat di ADR-0018 D2 sebagai akibat yang diterima — bukan dibiarkan untuk "diperbaiki" sesi lain di kemudian hari:

1. **Aplikasi pertama yang bernama `SQ <X>`, bukan `<Nama> SQ`.** Hari ini awalan itu hanya milik hal tingkat ekosistem dan platform — SQ Suite, SQ Hub, dan SQ Core yang sudah pensiun — sementara setiap aplikasi memakai akhiran: Aset SQ, Kirim SQ, Kerja SQ, Kesiswaan SQ. D9 perlu ditambah agar polanya tidak terbaca rusak tanpa sengaja.
2. **Aplikasi pertama yang bernama Inggris.** Ini tidak mengubah apa yang dilihat pegawai di dalamnya.

**Satu batas yang perlu dijaga.** "Learning" adalah kata umum, sementara aplikasi ini khusus pegawai. Penyisihan nama pada LND-D-13 tetap berlaku: LMS murid atau wali adalah aplikasi tersendiri menurut STRUKTUR-001 §9 dan memakai namanya sendiri. §3.5 dan STRUKTUR-001 §5.3 menyatakan batas itu dalam teks; dengan nama yang umum, teks itulah satu-satunya yang menahannya.

Tiga usulan dokumen ini yang ditolak owner, disimpan sebagai catatan: **Diklat SQ** (jadul, dan menamai acaranya), **Tumbuh SQ** (lemah), **Itqan SQ** (beserta sebelas kandidat Arab lain; runner-up **Tarbiyah SQ**).

Nama yang dilihat pegawai di dalam aplikasinya tetap **"Pelatihan"** untuk menu dan layar, bukan "LMS" dan bukan "Learning" (LND-A-04).

## 4. Aktor

| Aktor | Melakukan | Tidak bisa |
| --- | --- | --- |
| **Pegawai** | Melihat penugasan, riwayat, dan jam pelatihannya; mengikuti modul; mengisi instrumen evaluasi; mengajukan catatan pelatihan eksternal beserta sertifikat; mengunduh rekap dan sertifikatnya | Melihat pelatihan atau nilai pegawai lain |
| **Admin HC (pengelola pelatihan)** | Seluruh pengelolaan program, sesi, peserta, kehadiran, instrumen, rencana evaluasi, katalog kewajiban; memverifikasi catatan eksternal; melihat seluruh peserta | — |
| **Kepala unit / atasan langsung** | **(L2)** Melihat status pelatihan anggota unitnya; menugaskan dalam batas katalog; **(L3)** mengonfirmasi dan menilai RTL anggotanya | Melihat jawaban, isi respons anonim, atau pegawai di luar unitnya |
| **Penilai yang ditugaskan** | Menilai komponen yang ditugaskan kepadanya | Melihat seluruh nilai |
| **Narasumber internal** | Pegawai biasa; waktunya ikut diblokir, ia mendapat catatan peran Narasumber, dan melihat agregat evaluasi atas dirinya sendiri | Melihat siapa menilai apa |
| **Organ yayasan** | Wajah Laporan: angka agregat saja, misalnya persentase penyelesaian pelatihan wajib | Nilai perorangan |

Pengelola harian hari ini **satu orang, yaitu Product Owner sendiri** (discovery §3 keputusan 16). Itu batas nyata: apa pun yang menuntut pemisahan tugas antar-admin tidak masuk L1–L3 (§15).

---

## 5. Bedah kebutuhan L&D yayasan

Ditelusuri dari pekerjaan nyata sebuah yayasan pendidikan, bukan dari daftar fitur LMS komersial. Kolom terakhir adalah jawaban jujur atas keadaan hari ini.

| # | Kebutuhan nyata | Sudah terjawab? |
| --- | --- | --- |
| 1 | **Pelatihan wajib yang harus diikuti semua guru** | **Sebagian.** Program, sesi, dan peserta ada, tetapi peserta ditambahkan HC **per pegawai lewat pencarian**, maksimal 100 per permintaan (`training.md` D-03). Tidak ada konsep "ini wajib", tidak ada penugasan massal dari aturan, dan tidak ada papan yang menjawab "siapa belum". Discovery menaruhnya di tahap "Lanjutan" |
| 2 | **Pelatihan yang terikat jabatan atau unit tertentu** | **Belum** — dan akarnya lebih dalam dari penugasan. Tidak ada satu pun tempat di HCIS yang menyimpan **kompetensi yang dituntut sebuah jabatan**. EMP-008 §2 menyatakan matriks kompetensi jabatan "milik PERF-001 dan TRAIN-001"; PERF-001 tidak mengambilnya dan TRAIN-001 tidak mengambilnya. Tanpa itu, "wajib untuk Guru SDIT" hanya bisa ditulis sebagai daftar nama |
| 3 | **Pelatihan dari luar yang diikuti pegawai, beserta sertifikatnya** | **Sudah, dan lengkap.** Pegawai mengajukan, mengunggah sertifikat terenkripsi, HC memverifikasi atau menolak dengan alasan, pengajuan dapat ditarik, jam eksternal diisi pegawai 0,5–200 jam per catatan (`training.md` D-09, D-10). Tidak ada pekerjaan di sini |
| 4 | **Melaporkan jam pelatihan guru ke pihak luar** | **Tidak terbukti ada kewajibannya.** Penelusuran 15 Desember 2026 tidak menemukan sumber resmi yang mewajibkan **sekolah atau yayasan swasta** melaporkan jam pelatihan gurunya ke sistem pemerintah; yang ditemukan hanya tulisan non-resmi tentang beban kerja guru dan koordinator PKB. Yang jelas dari sumber publik adalah jalur **perorangan**: guru melaporkan dan mengunduh sertifikat pelatihannya sendiri lewat akunnya di Ruang GTK/PMM, bukan lewat sistem yayasan. **Pertanyaan owner Q2 (§14);** sampai dijawab, yang dibangun adalah cetak rekap dan unduh sertifikat per pegawai, bukan ekspor ke sistem luar |
| 5 | **Pengembangan berbasis kompetensi yang nyambung ke penilaian kinerja** | **Belum**, dan arah sambungannya sudah ditetapkan owner: hasil pelatihan **bukan** komponen nilai PERF-001, hanya keterangan (discovery keputusan 12). Jadi yang dibangun adalah arah sebaliknya — hasil kinerja menjadi masukan kebutuhan pelatihan — bukan pelatihan menaikkan nilai |
| 6 | **Onboarding pegawai baru** | **Mesinnya sudah ada dan sudah terpasang.** EMP-014 (ADR-0016) membuat checklist otomatis dari tindakan EMP-005 `HIRE`, dengan penugasan ke subjek, atasan, dan pencatat HC, plus pengingat in-app dan WhatsApp. Yang kurang satu hal kecil: **jenis tugas checklist "ikuti program pelatihan X" yang selesai sendiri begitu catatan pelatihannya terbit** — pola yang sudah dipakai untuk tugas "Kembalikan aset" yang selesai sendiri dari Aset SQ |
| 7 | **Tindak lanjut sesudah pelatihan** (apakah yang dipelajari dipakai) | **Diputuskan owner tapi belum dibangun.** Keputusan 10 menetapkan RTL: peserta menulis 1–3 komitmen, melaporkan pada hari ke-30/45/60, atasan mengonfirmasi dan menilai, ada pengingat dan daftar tunggakan untuk HC. R3 yang dibangun menggantinya sementara dengan formulir atasan berjendela waktu. Ini satu-satunya cara tahu pelatihan terpakai |
| 8 | **Atasan melihat pelatihan anggota unitnya** | **Belum** (`training.md` D-11: "Atasan belum melihat pelatihan bawahan di Paket 1"). Selama belum ada, L&D hanya ada di meja HC dan tidak ada di unit |
| 9 | **Masa berlaku sertifikat dan resertifikasi** | **Sebagian.** EMP-008 sudah menyimpan masa berlaku sertifikat yang diunggah, menandai yang kedaluwarsa tanpa mengubahnya, dan punya daftar kerja "Sertifikat Akan Berakhir" plus pengingat NOTIF-003. Yang belum ada: sertifikat yang **diterbitkan sistem** dan jendela resertifikasi |
| 10 | **Target jam pelatihan per pegawai per tahun** | **Sengaja tidak ada** (`training.md` D-16: rekap jam tampil tanpa target). Apakah target itu memang ada sebagai kebijakan yayasan adalah **pertanyaan owner Q3 (§14)** |

### 5.1 Yang sengaja tidak dikejar

Dicatat supaya tidak muncul lagi sebagai "fitur LMS yang kurang": perhitungan ROI (Phillips tingkat 5), analisis kebutuhan pelatihan (TNA) formal, penilaian sejawat, analisis butir soal, pengawasan kamera saat tes, impor bank soal format Moodle/QTI, dan dukungan SCORM/xAPI/cmi5. Semuanya sudah dinyatakan di luar ruang lingkup di discovery §7.1, §7.6, §12 nomor 16–17, dan tidak ada satu pun yang mengubah apakah seorang guru YSQ mengikuti pelatihan wajibnya.

---

## 6. Jurang

Ringkasan §5 menjadi pekerjaan, dengan tahapnya di §8.

| Jurang | Besarnya | Tahap |
| --- | --- | --- |
| Tidak ada konsep "pelatihan wajib" dan tidak ada papan kepatuhan | Besar — ini inti L&D yayasan | **L1** |
| Penugasan hanya per pegawai, tidak per unit/jabatan | Sedang | **L1** |
| Rekap jam tidak bisa dicetak per pegawai | Kecil, tapi dipakai setiap kali guru butuh bukti | **L1** |
| Atasan tidak melihat pelatihan anggota unitnya | Besar — tanpa ini L&D tidak sampai ke unit | **L2** |
| Pegawai tidak bisa mendaftar sendiri ke program terbuka | Kecil (dan nilainya nol sampai pegawai masuk aplikasi) | **L2** |
| Pengingat hanya in-app, belum WhatsApp | Sedang, mengingat angka §1.4 | **L2** |
| Tidak ada pemilik "kompetensi yang dituntut jabatan" | Besar — menghalangi aturan wajib berbasis kompetensi dan rencana pengembangan | **L3** |
| Hasil pelatihan tidak mengusulkan kompetensi ke EMP-008 | Sedang | **L3** |
| RTL dan daftar tunggakan belum ada | Sedang | **L3** |
| Tugas checklist onboarding tidak tersambung ke catatan pelatihan | Kecil, murah, menghapus pekerjaan ganda | **L3** |
| Sertifikat terbitan sistem dan resertifikasi | Sedang | **L4** |
| Materi daring mati karena kapasitas | Besar, tapi tidak bisa dibeli dengan kode | **L4**, §9 |

---

## 7. Pola yang dipakai ulang, bukan dibuat baru

Sesudah ADR-0018, sebagian yang dulu "dipakai ulang begitu saja" menjadi **kontrak**. Kolom ketiga menyatakan yang mana.

| Kebutuhan | Yang dipakai | Bentuknya sesudah pemisahan |
| --- | --- | --- |
| Formulir, tes, rubrik | Mesin instrumen R3 yang sudah ada | **Ikut pindah.** Jangan membuat pembuat formulir kedua, dan jangan meninggalkan satu pun di HCIS |
| Sasaran per unit/jabatan | Organization Directory (ADR-0007) | **Kontrak K1.** Tidak pernah tabel orang kedua di SQ Learning Center |
| Atasan langsung | Organization Directory | **Kontrak K2**, dan belum diterbitkan utuh — pekerjaan sungguhan sebelum L2 (§15) |
| Blokir bentrok jadwal | Fakta kesibukan milik HCIS dan Kerja SQ | **Kontrak K3**, satu bentuk untuk ketiga aplikasi, gagal-tertutup (LND-D-12) |
| Kompetensi pegawai | Catatan EMP-008 di HCIS | **Kontrak K4**, usulan saja; HC mengonfirmasi di HCIS. Tidak pernah tulis langsung (LND-D-06) |
| Tugas onboarding | Mesin checklist EMP-014 / ADR-0016 di HCIS | **Kontrak K5**, sebentuk dengan sinyal clearance Aset SQ yang menutup tugas "Kembalikan aset" |
| Riwayat pelatihan di profil pegawai HCIS | — | **Kontrak K6**, ringkasan baca saja. Catatannya sendiri tidak pernah kembali ke HCIS |
| Pengingat | NOTIF-003/004 adalah mesin **HCIS** | **Tidak bisa dipakai ulang lintas aplikasi.** SQ Learning Center memakai polanya, bukan kodenya — seperti setiap aplikasi SQ Suite lain. WhatsApp tetap lewat port `WhatsAppSender` → Kirim SQ, yang memang kontrak lintas aplikasi (ADR-0011) |
| Sertifikat unggahan | Dokumen terenkripsi AES-GCM adalah pola **HCIS** (`training.md` D-10) | **Polanya ditiru di database sendiri**, bukan dipanggil lintas aplikasi. Kuncinya milik aplikasi baru |
| Video | Port `ObjectStorage` ADR-0002 dengan adaptor sistem berkas lokal | Ikut pindah. Kode domain tetap tidak mengenal path host, Mi8, atau vendor |
| Kelulusan, skala, audit | Aturan 0–100, rubrik 1–4, *snapshot-on-submit*, daftar peristiwa audit discovery §7.3 dan §11 | Ikut pindah apa adanya. Jangan skala kedua |
| Tampilan | Desain C dan cek antarmuka, wajib untuk aplikasi baru (STRUKTUR-001 §9 nomor 6) | Pekerjaan baru yang tidak ada bila ia tetap modul |

## 8. Tahapan

Disusun dari yang paling kecil yang sudah berguna. Dua aturan membentuknya: **L1 harus berguna meski tidak satu pun pegawai masuk aplikasi** (§1.4), dan **E mendahului L1 karena L1-lah yang mengisi tabel yang hari ini kosong** (§3.2).

| Tahap | Isi | Mengapa urutannya begitu |
| --- | --- | --- |
| **E — Ekstraksi** | Repo, database, alamat, client Keycloak, entri Application Access, skrip rilis, entri backup; skema ditulis baru dengan rujukan `hcis:employee:<uuid>` (ADR-0018 D4); perilaku modul dipindah apa adanya **tanpa fitur baru**; kontrak K1 pegawai/jabatan/unit, K3 kesibukan, K6 riwayat untuk profil HCIS; pembersihan di HCIS menurut ADR-0018 D9 | Satu-satunya tahap yang **harganya naik bila ditunda**. Hari ini 18 tabel kosong dan ekstraksi adalah penulisan skema; sesudah L1 ia menjadi migrasi data pegawai dengan cutover. Tidak menghasilkan layar baru, dan itu memang maksudnya |
| **L1 — Kewajiban dan kepatuhan** | Katalog **kewajiban pelatihan**: aturan "siapa wajib ikut apa" bersasaran semua pegawai / unit / jabatan, dengan tenggat; penugasan massal dari aturan itu; **papan kepatuhan HC** per unit, per jabatan, dan per pegawai — siapa sudah, siapa belum, berapa lama tertunggak; kolom target jam pelatihan tahunan yang diisi HC; cetak **rekap jam dan riwayat per pegawai** serta unduh sertifikatnya | Seluruhnya dikerjakan HC di layar HC. Nilainya tidak bergantung pada seorang pegawai pun membuka aplikasi — ia langsung menggantikan spreadsheet "siapa belum ikut" yang dipakai hari ini |
| **L2 — Unit dan atasan** | Scope `U`: atasan dan kepala unit melihat status pelatihan anggotanya; kepala unit menugaskan dalam batas katalog L1; pengingat WhatsApp lewat Kirim SQ; pegawai mendaftar sendiri ke program terbuka | L&D turun dari meja HC ke unit. Pengingat WhatsApp ditaruh di sini karena itulah saluran yang benar-benar sampai ke 74 orang yang belum pernah masuk |
| **L3 — Kompetensi dan tindak lanjut** | **Matriks kompetensi jabatan** (LND-D-05), terbatas pada kompetensi yang benar-benar dipakai aturan kewajiban; usulan kompetensi dari hasil pelatihan ke EMP-008 untuk dikonfirmasi HC; **RTL** hari ke-30/45/60 dengan pengingat dan daftar tunggakan; tugas checklist onboarding yang selesai sendiri dari catatan pelatihan; rencana pengembangan per pegawai yang membaca hasil PERF-001 sebagai masukan | Butuh L2 lebih dulu: RTL dinilai atasan, dan atasan belum melihat apa pun sebelum L2. Matriks kompetensi ditaruh di sini, bukan di L1, supaya aturan kewajiban terbukti dipakai dulu dengan sasaran sederhana sebelum dibuat lebih pintar |
| **L4 — Materi daring** | Menyalakan `TRAINING_ONLINE_ENABLED`; penyaji video sebagai proses tersendiri dengan URL berumur pendek; sertifikat yang diterbitkan sistem; masa berlaku sertifikat internal dan resertifikasi | Satu-satunya tahap yang terhalang hal di luar kode: kapasitas disk, kebijakan backup video, dan ketentuan Cloudflare (§9). Ditaruh terakhir karena L1–L3 adalah seluruh nilai L&D-nya, dan L4 adalah cara penyampaian |

**L1 dirilis sendirian.** Bila L2–L4 tidak pernah datang, yayasan tetap punya jawaban tertulis dan terbukti atas "siapa sudah ikut pelatihan wajibnya" — pertanyaan yang hari ini dijawab dengan membuka spreadsheet.

**Tahap E tidak dirilis sendirian ke pegawai.** Ia selesai saat aplikasi baru melayani persis apa yang HCIS layani hari ini dan HCIS sudah bersih — bukan saat ada yang baru untuk dilihat. Ukuran selesainya ada di ADR-0018 D9: tidak ada berkas HCIS yang mengimpor `modules/training/`, dan tidak ada query HCIS yang menyebut tabel atau view `training_*`.

---

## 9. Video dan kapasitas Mi8 — terus terang

R4 sudah dibangun dan sengaja dimatikan. Alasannya bukan kode.

| Angka | Nilai | Sumber |
| --- | --- | --- |
| Batas ukuran per berkas video | 300 MB (bawaan) | `training-online-modules.md` M-04 |
| Kuota total media pelatihan | 5 GB (bawaan) | M-04 |
| Satu jam materi 720p | ±650 MB penyimpanan | discovery §8.2 |
| Satu jam materi 720p ditonton 100 peserta | ±65 GB lalu lintas keluar | discovery §8.2 |
| 100 orang menonton bersamaan | ±150 Mbps — **tidak realistis untuk Mi8** | discovery §8.2 |
| 10 orang menonton bersamaan | ±15 Mbps — masuk akal | discovery §8.2 |
| **Disk `/data` Mi8** | 49 G, terpakai 35 G, **sisa 14 G (72%)** | **diukur 2026-12-15**; capacity plan §2.3 menyatakan angka ini belum tercatat di repositori mana pun |

Sisa 14 G berarti kuota bawaan 5 GB **muat**, tetapi memakan lebih dari sepertiga sisa disk host, berbagi dengan backup dan sepuluh layanan lain. Peringatan disk 10 GiB yang dipakai Kerja SQ tetap menjadi backstop.

Satu hal yang membaik setelah ADR-0018: beban ini menjadi urusan aplikasinya sendiri, dengan kebijakan backup dan proses penyaji yang bisa diukur untuknya — bukan menumpang pada kebijakan backup aplikasi yang juga memegang payroll.

Dua konsekuensi yang tidak boleh disembunyikan:

1. **Backup.** Memasukkan video ke backup harian off-host akan membengkakkan ukuran backup setiap hari untuk berkas yang tidak berubah. Video butuh kebijakan backup sendiri, terpisah dari backup database.
2. **Cloudflare.** Server berada di belakang Cloudflare Tunnel, dan ketentuan layanan Cloudflare untuk lalu lintas video perlu diperiksa sebelum dinyalakan. Ini **TBD** sejak discovery §8.3 dan belum dijawab.

**Alternatifnya, apa adanya:**

| Pilihan | Konsekuensi |
| --- | --- |
| **(a) Biarkan mati; pelatihan tetap luring plus bacaan** | Nol biaya, nol risiko. Materi `TEXT` ≤ 20.000 huruf sudah didukung R4 dan tidak butuh penyimpanan berkas. Kehilangannya: tidak ada materi yang bisa diikuti kapan saja |
| **(b) Nyalakan dengan kuota kecil dan jendela pengerjaan beberapa hari** | Yang dirancang discovery: bukan jadwal tonton serentak, kualitas 480p tersedia, kuota 5 GB ≈ 7–8 jam materi 720p. Butuh kebijakan backup lebih dulu |
| **(c) Hosting video pihak ketiga (YouTube, Drive)** | **Ditolak owner 2026-10-20 keputusan 3.** Tidak diusulkan ulang |

**Rekomendasi:** (a) selama masih di Mi8, (b) setelah pindah server. Yang dikerjakan sekarang hanyalah menjaga sakelarnya tetap mati dan tidak membangun apa pun di atasnya.

---

## 10. Privasi dan audit

Berlaku penuh dari discovery §11; yang ditambahkan L1–L3:

- **Papan kepatuhan menampilkan status, bukan isi.** Kepala unit melihat "sudah / belum / tertunggak N hari" untuk anggotanya, tidak pernah nilai, jawaban, atau komentar evaluasi.
- Respons anonim tetap tidak dapat ditautkan ke pengisinya, juga oleh HC. Catatan "siapa sudah mengisi" disimpan terpisah dari isinya.
- Matriks kompetensi jabatan adalah fakta tentang **jabatan**, bukan tentang orang, dan tidak pernah menghasilkan role, izin, atau kewenangan approval (EMP-008 prinsip 5).
- Usulan kompetensi dari hasil pelatihan tercatat sebagai usulan beserta buktinya; penerimaan atau penolakan HC diaudit.
- Wajah Laporan untuk Portal Organ hanya agregat, misalnya persentase penyelesaian pelatihan wajib per unit.

---

## 11. Yang tidak termasuk

Sengaja, dengan alasannya:

| Di luar lingkup | Alasan |
| --- | --- |
| **Pembelajaran daring untuk murid atau wali** | §3.5. Bila kebutuhannya muncul, diputuskan tersendiri menurut STRUKTUR-001 §9, dan nama "Belajar SQ" sengaja disisakan untuknya |
| **Fitur baru di tahap E** | E memindahkan perilaku apa adanya. Fitur pertama yang baru ada di L1 |
| **Memindahkan EMP-007, EMP-008, PERF-001, atau EMP-014 keluar dari HCIS** | Yang keluar hanya domain pelatihan dan pengembangan. Kompetensi yang **dimiliki** pegawai tetap milik EMP-008 (ADR-0018 D1) |
| Tes dan asesmen pelamar kerja | Milik Karir SQ; mesin tes tidak dipakai bersama (LND-A-10) |
| Hasil pelatihan sebagai komponen nilai kinerja | Keputusan owner 2026-10-20 nomor 12 |
| Ekspor ke Dapodik, Ruang GTK, atau sistem luar lain | Kewajibannya tidak terbukti (§5 nomor 4); pertanyaan owner Q2 |
| ROI, TNA formal, penilaian sejawat, analisis butir soal, proctoring, SCORM/xAPI/cmi5, impor bank soal | §5.1 |
| Dua penilai, penilai akhir, bank soal dengan pengacakan, esai dinilai manual | Tetap discovery R3 lanjutan; menuntut pemisahan tugas yang tidak ada selama pengelola satu orang (§4) |
| Spesifikasi implementasi | Ditulis di repo `hcisysq`, bukan di sini (§16) |

---

## 12. Keputusan

| No | Keputusan | Sumber |
| --- | --- | --- |
| **LND-D-01** | **L&D pegawai keluar dari HCIS menjadi aplikasi sendiri: SQ Learning Center**, dengan program, database, repo, dan alamat sendiri. Menggantikan keputusan Product Owner 2026-10-20 nomor 1 dan revisi 0 dokumen ini, yang menguji ulang keputusan itu dan mempertahankannya | Owner 2026-12-15, sesudah penimbangan tiga pilihan beserta ongkos terukurnya; [ADR-0018](../architecture/adr/0018-training-moves-from-hcis-to-its-own-application.md) |
| **LND-D-01b** | **Ekstraksi mendahului L1** sebagai tahap E, karena 18 tabel `training_*` di production masih kosong dan L1-lah yang akan mengisinya. Menunda ekstraksi mengubahnya dari penulisan skema menjadi migrasi data pegawai | Pengukuran production 2026-12-15; ADR-0018 D8 |
| **LND-D-02** | **Tidak ada pekerjaan "membangun LMS".** Yang dibangun adalah jurang §6, dengan urutan §8. Perilaku Paket 1, R3, dan R4 dipindahkan apa adanya pada tahap E, bukan dirancang ulang; yang berubah bentuk hanya rujukan identitas (ADR-0018 D4) | §1.2, ADR-0018 D8 |
| **LND-D-03** | **Urutan tahap ditentukan angka adopsi, bukan kelengkapan fitur.** L1 harus berguna meski tidak satu pun pegawai masuk aplikasi | MOBILE-001 §1, §1.4 |
| **LND-D-04** | **Pembelajaran murid atau wali bukan perluasan TRAIN-001.** Bila kebutuhannya muncul, ia aplikasi atau modul tersendiri di realm yang sesuai, memakai ulang **polanya, bukan tabelnya**. Tiga pemicu peninjauan discovery §4 tetap berlaku dan diuji ulang di §3.4 | §3.4, KSW-001 §2, STRUKTUR-001 §9 |
| **LND-D-05** | **Matriks kompetensi jabatan menjadi milik TRAIN-001**, menutup celah EMP-008 §2 yang melemparkannya ke "PERF-001 dan TRAIN-001" tanpa ada yang mengambil. Alasannya: yang memakai matriks itu adalah aturan kewajiban pelatihan, bukan siklus penilaian. Lingkupnya dibatasi kompetensi yang benar-benar dipakai aturan kewajiban | §5 nomor 2, L3 |
| **LND-D-06** | **Hasil pelatihan tidak pernah menulis kompetensi EMP-008 secara otomatis**; ia hanya mengusulkan, dan HC mengonfirmasi secara eksplisit | EMP-008, discovery §10 |
| **LND-D-07** | **Hasil pelatihan bukan komponen nilai PERF-001**, hanya keterangan. Sambungannya satu arah: hasil kinerja menjadi masukan kebutuhan pelatihan | Owner 2026-10-20 nomor 12 |
| **LND-D-08** | **Onboarding memakai mesin checklist EMP-014 yang sudah ada**, bukan alur baru. Yang ditambahkan hanya jenis tugas "ikuti program pelatihan X" yang selesai sendiri dari catatan pelatihan, pada pola tugas "Kembalikan aset" | ADR-0016, EMP-014 |
| **LND-D-09** | **R4 tetap mati** sampai kapasitas disk, kebijakan backup video, dan ketentuan Cloudflare dijawab. Hosting video pihak ketiga tidak diusulkan ulang | Owner 2026-10-20 nomor 3; §9 |
| **LND-D-10** | **Tidak ada ekspor ke sistem luar.** Yang dibangun adalah cetak rekap jam dan unduh sertifikat per pegawai, sehingga guru melaporkan sendiri lewat akunnya di jalur yang berlaku baginya. `DRAFT` sampai Q2 dijawab | §5 nomor 4, §14 |
| **LND-D-11** | **ADR-0018 adalah ADR-nya.** Pemindahan domain keluar dari sebuah aplikasi mengubah kepemilikan dan menurunkan satu jaminan transaksi menjadi jaminan jaringan, jadi ia tidak cukup dicatat di dokumen produk. Mengikuti preseden ADR-0015 | ADR-0014 D6, ADR-0015 |
| **LND-D-12** | **Satu bentuk kontrak kesibukan**, diterapkan HCIS, Kerja SQ, dan SQ Learning Center — bukan enam endpoint bikinan sendiri. Gagal-tertutup bila sumbernya tak terjangkau | ADR-0018 D5 |
| **LND-D-13** | **Nama "Belajar SQ" sengaja tidak dipakai** dan disisakan untuk aplikasi pembelajaran murid bila kelak ada | ADR-0018 D2, §3.5 |

---

## 13. Asumsi `DRAFT`

Diambil agen di bawah instruksi berdiri owner 26–27 Oktober 2026 (ambil default paling masuk akal, catat, jalan terus). Semuanya menunggu tinjauan owner dan boleh diubah tanpa membongkar rancangan.

| No | Asumsi |
| --- | --- |
| **LND-A-01** | **Kewajiban pelatihan ditetapkan Kepala HCM** atas usul kepala unit; kepala unit menugaskan dalam batas katalog tetapi tidak membuat kewajiban baru. Menunggu Q1 |
| **LND-A-02** | **Tidak ada kewajiban melaporkan jam pelatihan guru YSQ ke sistem pemerintah**; pelaporan perorangan guru lewat akunnya sendiri berada di luar SQ Suite. Menunggu Q2 |
| **LND-A-03** | **Target jam pelatihan ada sebagai angka yang diisi HC per tahun, bawaannya kosong** (tidak ada target), sehingga `training.md` D-16 tidak dilanggar dan papan kepatuhan tetap bekerja tanpa target. Menunggu Q3 |
| **LND-A-04** | Nama antarmuka tetap **"Pelatihan"**, di dalam kelompok "Kinerja & Pengembangan"; "LMS" dan "Learning" tidak dipakai di teks yang dilihat pegawai |
| **LND-A-05** | Papan kepatuhan dan target jam dihitung per **tahun takwim** (1 Januari–31 Desember, WIB), sama dengan rekap jam `training.md` D-07, bukan per tahun ajaran |
| **LND-A-06** | Sasaran aturan kewajiban di L1 terbatas pada **semua pegawai / unit / jabatan**; sasaran berbasis kompetensi menunggu L3 |
| **LND-A-07** | Sebuah kewajiban punya **tenggat relatif** (N hari sejak pegawai masuk, atau tanggal tetap per tahun), mengikuti pola tenggat relatif EMP-014 |
| **LND-A-08** | Pegawai yang ditandai **di luar pengelolaan HCIS** (staf BUMY, Pengurus Yayasan) tidak dihitung dalam papan kepatuhan dan tidak menerima kewajiban, konsisten dengan `training.md` §5 dan EMP-005 D-20 |
| **LND-A-09** | Sertifikat terbitan sistem dan resertifikasi baru ada di **L4**; sampai itu masa berlaku hanya untuk sertifikat yang diunggah, lewat EMP-008 yang sudah ada |
| **LND-A-10** | Mesin instrumen dan tes **tidak dipakai bersama Karir SQ**; discovery §12 nomor 7 tetap berlaku dan ditinjau hanya bila Karir SQ memintanya |
| **LND-A-11** | Mesin instrumen dan mesin tonton **tidak bergantung pada tabel pegawai di luar lapisan penugasan**, sehingga polanya dapat dipakai ulang aplikasi lain tanpa memindahkan satu baris pun data pegawai |
| **LND-A-12** | Tidak ada migrasi data dari LMS Laravel lama; keputusan owner 2026-10-20 nomor 6 (dibangun baru, legacy tidak dijadikan acuan) tetap berlaku untuk seluruh E dan L1–L4 |
| **LND-A-13** | Nama aplikasi **SQ Learning Center**. Alternatif dan keberatannya di ADR-0018 D2; ADR-0014 D9 menyerahkan nama kepada owner |
| **LND-A-14** | Alamat `learn.sabilulquran.or.id`, repo `sabilulquran/sq-learning-center`, database `sqcore_learning` |
| **LND-A-15** | Tahap E **tidak memindahkan satu baris data pun**: skema ditulis baru dan tabel HCIS dijatuhkan setelah backup. Berlaku selama pengukuran "18 tabel kosong" masih benar; bila L1 terlanjur jalan lebih dulu, asumsi ini gugur dan E berubah menjadi migrasi bercutover |
| **LND-A-16** | Satu instrumen bawaan yang ada di `training_instruments` **disemai ulang**, tidak dipindahkan |

---

## 14. Pertanyaan yang hanya owner dapat jawab

Ketiganya aturan bisnis yang belum ada di dokumen mana pun. Ketiganya sudah punya default `DRAFT` di §13, jadi **tidak satu pun memblokir L1** — jawabannya hanya mengubah isi katalog dan satu kolom.

| # | Pertanyaan | Pilihan | Rekomendasi |
| --- | --- | --- | --- |
| **Q1** | Siapa yang berwenang menetapkan sebuah pelatihan **wajib** bagi sekelompok pegawai? | (a) Kepala HCM, atas usul kepala unit · (b) Kepala unit, untuk unitnya sendiri · (c) Direktur atau owner, untuk kewajiban lintas unit | **(a).** Kewajiban lintas unit butuh satu daftar, dan pengelola pelatihan hari ini memang satu orang. Kepala unit tetap bisa menugaskan dalam batas katalog (L2) |
| **Q2** | Apakah YSQ punya kewajiban melaporkan jam atau sertifikat pelatihan guru **ke pihak luar** (dinas, yayasan induk, akreditasi, Dapodik/Ruang GTK)? | (a) Tidak ada; guru melapor sendiri lewat akunnya · (b) Ada, dan unit yang mengerjakannya manual hari ini · (c) Ada, dan ingin otomatis dari HCIS | **(a).** Penelusuran tidak menemukan sumber resmi yang mewajibkannya untuk sekolah swasta, dan jalur yang jelas adalah perorangan. Bila jawabannya (b), cukup cetak rekap per pegawai di L1; (c) baru membuka pekerjaan ekspor dan perlu tahu format tujuannya |
| **Q3** | Apakah ada **target jam pelatihan** per pegawai per tahun? | (a) Tidak ada target angka; papan kepatuhan hanya mengukur kewajiban yang ditetapkan · (b) Ada, satu angka untuk semua pegawai · (c) Ada, berbeda per jabatan atau unit | **(a) untuk L1.** Target angka tanpa program yang cukup hanya menghasilkan papan merah. Bila owner ingin (b), kolomnya sudah disediakan LND-A-03 dan tinggal diisi — rentang yang lazim untuk guru adalah 20–40 jam setahun, tetapi angka itu keputusan owner, bukan agen |

---

## 15. Risiko

| Risiko | Besarnya | Penanganan |
| --- | --- | --- |
| **Fitur bertambah, pemakai tidak** — 5 dari 81 akun pernah masuk, dan menambah layar tidak mengubahnya | Tertinggi | LND-D-03: L1 seluruhnya di layar HC. Pengingat WhatsApp (L2) adalah saluran yang benar-benar sampai, bukan layar baru |
| **Kapasitas Mi8** untuk video | Tinggi, tapi terkurung | §9; sakelar tetap mati, tidak ada yang dibangun di atasnya |
| **Matriks kompetensi jabatan menjadi proyek besar yang tidak terpakai** — ini jebakan klasik LMS | Sedang | LND-D-05 membatasinya pada kompetensi yang benar-benar dipakai aturan kewajiban, dan menaruhnya di L3 setelah aturan sederhana terbukti dipakai |
| **Satu pengelola** (Product Owner sendiri) menjadi penyumbat, dan tidak ada pemisahan tugas | Sedang | Semua yang menuntut dua penilai atau penilai akhir ditahan di luar L1–L3 (§11) |
| **Spec drift**: TRAIN-001 sudah dibangun tetapi belum ada satu pun program nyata di production, sehingga asumsi `DRAFT`-nya belum teruji pemakaian | Sedang | L1 memaksa program nyata pertama dibuat sebelum L2 dimulai; asumsi yang meleset dikoreksi di spesifikasi L2 |
| Pelatihan yang hanya dicatat, tidak pernah ditindaklanjuti | Sedang | RTL di L3; sampai itu formulir atasan berjendela waktu dari R3 yang sudah ada |
| **Jendela ekstraksi tertutup** — bila L1 jalan lebih dulu, E berubah dari penulisan skema menjadi migrasi data pegawai bercutover | **Tinggi, dan bergantung waktu** | LND-D-01b menjadikan E mendahului L1. Pengukuran "18 tabel kosong" diulang tepat sebelum E dimulai (§16) |
| **Blokir bentrok jadwal melemah** dari constraint database menjadi kontrak jaringan | Tinggi | ADR-0018 D5: satu bentuk kontrak, gagal-tertutup; jaminannya harus dibuktikan ulang lintas layanan seperti CAL-001-F dulu dibuktikan |
| **K2 atasan langsung belum diterbitkan Direktori Organisasi** secara utuh | Sedang, dan menghalangi L2–L3 | Sudah ditandai sebagai tindak lanjut sejak EMP-014; dikerjakan sebagai pekerjaan Direktori, bukan ditambal dengan tabel orang kedua di SQ Learning Center |
| **Tahap E tidak menghasilkan apa pun yang terlihat**, sehingga mudah ditinggalkan separuh jalan | Sedang | Ukuran selesai yang tegas di ADR-0018 D9, dan pembersihan HCIS adalah bagian pekerjaan, bukan rapi-rapi sesudahnya |

---

## 16. Langkah berikutnya

1. **Owner mengonfirmasi nama, alamat, repo, dan database** (LND-A-13, LND-A-14). ADR-0014 D9 menyerahkan nama kepada owner; sisanya mengikuti nama.
2. **Owner menjawab Q1–Q3 (§14).** Tidak memblokir apa pun; mengubah isi katalog dan satu kolom.
3. **Repo `sq-learning-center` dibuat, lalu spesifikasi implementasi tahap E ditulis di sana** — lengkap dengan aktor, state, transisi, permission, audit event, dan failure behavior. Tidak ada kode sebelum spesifikasi itu diterima. Spesifikasi E mencakup pembersihan HCIS menurut ADR-0018 D9, karena pembersihan adalah bagian pekerjaannya.
4. **Ulangi pengukuran "18 tabel kosong" tepat sebelum E dimulai.** Bila sudah ada data, LND-A-15 gugur dan rencananya berubah menjadi migrasi bercutover dengan aturan rilis owner.
5. **Kontrak K2 atasan langsung** dikerjakan sebagai pekerjaan Direktori Organisasi di repo `SQ-Hub`, terpisah dari E, sebelum L2.
6. **Didata sebelum L4:** berapa program pelatihan YSQ dalam setahun dan berapa jam materi daring yang masuk akal (discovery §12 nomor 1 masih terbuka), lalu kebijakan backup video dan ketentuan Cloudflare.
7. **Masukkan pengukuran kapasitas Mi8 15 Desember 2026** (MemAvailable, swap, disk, RSS per proses) ke `docs/operations/sq-core-capacity-and-migration-plan.md`, yang §2.3-nya menyatakan ketiganya belum tercatat. PR tersendiri.
