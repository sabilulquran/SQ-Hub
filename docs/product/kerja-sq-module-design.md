# Kerja SQ — Desain aplikasi (PRD)

> **Istilah (ADR-0014, 2026-11-16).** Kerja SQ adalah **aplikasi** di SQ Suite, bukan "modul"; modul adalah bagian di dalam satu aplikasi. Ia berjalan di dalam proses Hub (ADR-0014 D6, alasan 3, kompromi) dan tetap memiliki tabel, aturan, dan flag rilisnya sendiri. Isi dokumen di bawah ditulis sebelum keputusan itu dan tidak ditulis ulang: baca "modul" untuk Kerja SQ sebagai "aplikasi", "modul SQ Hub"/"modul bersama" sebagai "aplikasi yang berjalan di proses Hub", dan "SQ Core" sebagai "SQ Suite". Nama berkas ini tetap. Status terkini ada di [`struktur-sq-suite.md`](struktur-sq-suite.md) §5.

**Status:** R1 ACCEPTED lewat [KERJA-IMPL-001](../specs/KERJA-IMPL-001-r1-papan-kerja.md) (2026-11-10). R2 ACCEPTED lewat [KERJA-IMPL-002](../specs/KERJA-IMPL-002-r2-papan-harian.md) (2026-12-03). R2.1 ACCEPTED lewat [KERJA-IMPL-003](../specs/KERJA-IMPL-003-r21-permintaan-ruang-lain.md) (2026-12-14); implementasinya belum mulai. R3 dan R4 tetap DRAFT / DISCOVERY sampai spesifikasinya sendiri diterima. Kepemilikan kalender diputuskan di [ADR-0015](../architecture/adr/0015-calendar-moves-from-hcis-to-kerja-sq.md) (2026-12-04); implementasinya menunggu KERJA-IMPL-004.
**Spesifikasi:** KERJA-001. Implementasi R1: KERJA-IMPL-001. Implementasi R2: KERJA-IMPL-002. Program, anggaran, dan indikator: KERJA-IMPL-006.
**Tanggal:** 2026-12-04 (revisi 9 — kalender dan pengagendaan kegiatan pindah dari HCIS ke Kerja SQ sebagai R4)

**Riwayat revisi:** r0 rancangan awal · r1 menambah §4.4 bangun-atau-adopsi, §6.6–6.9, §7, §8, Lampiran B · r2 keputusan peluncuran dan `kerja_admin` · r3 struktur nyata dan penyimpanan lampiran pindah ke pola Karir SQ, mengoreksi r2 yang menolaknya atas dasar skala yang keliru · r4 angka akhir · r5 permintaan ke ruang lain dan tampilan kalender (R2), dari kebutuhan ruang Marketing, Komunikasi & Media · r6 keputusan R1 dikunci (§2 nomor 14–16, §14), kuota ruang 1 GB, nama tampilan "Kerja", koreksi baris risiko lampiran di §13 · r7 bedah Timwok 1.0.0 (Lampiran C): kategori kolom menggantikan penanda selesai (§6.7), cetakan menyatukan kartu berulang dan paket tugas (§6.8), R2 dipecah menjadi R2 dan R2.1 (§9), `status_pengaju` dibatalkan (§7.2), §14 nomor 13–15 · r8 ruang tetap diusulkan dari struktur organisasi, bukan dibuat sendiri (§5.1, §9 R3, §14 nomor 16) · r9 kalender dan pengagendaan kegiatan pindah penuh dari HCIS ke Kerja SQ, tahap R4 (ADR-0015, §9, §10.1, §10.3, §14 nomor 17), termasuk bersih-bersih sisa di HCIS sesudah audit konektor (ADR-0015 D9)
**Terkait:** ADR-0001 (batas platform), ADR-0006 (stack), ADR-0007 (Organization Directory), ADR-0015 (kalender pindah dari HCIS), ADR-0011 + `kirim-sq-module-design.md` (pola modul di dalam Hub), `rapat-sq-module-design.md` (batas dengan register keputusan)
**Referensi luar:** bedah aplikasi Cicle 3.22.5 (Lampiran A); penelusuran enam alat kanban sumber terbuka (Lampiran B); bedah aplikasi Timwok 1.0.0 (Lampiran C)

## 1. Dasar

### 1.1 Masalah

Yayasan sudah punya tempat untuk **fakta**: HCIS memegang kepegawaian, SQ Hub memegang organ dan direktori, Aset SQ memegang barang, Karir SQ memegang pelamar, SPMB memegang pendaftar.

Yang belum punya tempat adalah **pekerjaannya**. Siapa mengerjakan apa, sampai kapan, sudah sampai mana. Sekarang itu hidup di grup WhatsApp, di kepala kepala unit, dan di rapat yang hasilnya tidak ditagih.

Tiga gejala yang sudah terlihat di repo ini sendiri:

1. **Rapat SQ sengaja tidak membangunnya.** `rapat-sq-module-design.md` §3 menyatakan modul itu "menagih keputusan rapat, bukan menjadi task manager yayasan". Register keputusannya punya penanggung jawab, tenggat, dan status — tetapi tidak punya tempat untuk dikerjakan.
2. **Setiap modul domain melahirkan pekerjaan yang keluar dari modulnya.** Gelombang SPMB melahirkan tugas panitia. Aset yang rusak melahirkan perbaikan. Pelamar yang lolos melahirkan jadwal wawancara. Semuanya berakhir di WhatsApp.
3. **Kepanitiaan lintas unit tidak punya rumah.** Tidak ada unit HCIS bernama "Panitia SPMB 2027", padahal orangnya nyata dan pekerjaannya nyata.

### 1.2 Hasil yang dituju

1. Setiap unit dan setiap kepanitiaan punya satu papan tempat pekerjaannya terlihat.
2. Setiap orang bisa melihat satu daftar: apa saja yang menjadi tanggung jawab saya, dari seluruh ruang.
3. Penugasan punya tenggat dan pengingat, sehingga menagih tidak perlu dilakukan manusia.
4. Keputusan rapat tidak berhenti sebagai catatan — ia menjadi kartu yang bisa ditutup.
5. Pekerjaan yang lahir dari modul domain lain bisa ditarik ke papan tanpa mengetik ulang.

### 1.3 Asumsi yang belum diverifikasi

Struktur dan jangkauan peluncuran diberikan Product Owner 2026-10-20. Ini bukan lagi perkiraan.

**Struktur yang masuk tahap pertama**, dari direktur sampai setara wakil kepala sekolah:

```text
Direktur
├── Kepala Bidang Pendidikan
│     ├── Taman Tahfizh Sabilul Qur'an (TTSQ)
│     ├── SDIT Tahfizh Sabilul Qur'an (SDITTSQ)
│     └── Mudir Pesantren                 ← lapisan tambahan, hanya untuk dua unit di bawahnya
│           ├── SMPIT Tahfizh Sabilul Qur'an
│           └── PKBM Sabilul Qur'an (setingkat SMA)
├── Biro Qur'an                            ← unit pelatih Qur'an
└── Unit operasional
      ├── Human Capital Management
      ├── General Affair
      ├── Keuangan
      ├── Marketing, Komunikasi & Media
      └── Sosial dan Dakwah
```

| Lapis | Orang |
| --- | --- |
| Direktur | 1 |
| Kepala Bidang Pendidikan | 1 |
| Mudir Pesantren | 1 |
| Kepala Biro Qur'an | 1 |
| Kepala unit operasional (5 unit) | 5 |
| Kepala unit sekolah (4 unit) | 4 |
| **Subtotal pimpinan** | **13** |
| Setara wakasek langsung di bawah Mudir | 2 |
| Wakasek SDIT | 4 |
| Wakasek SMPIT + PKBM (dipakai bersama) | 3 |
| TU/operator SDIT | 1 |
| TU/operator SMPIT | 1 |
| TU/operator PKBM | 1 |
| Admin Taman Tahfizh (tidak ada wakasek) | 1 |
| **Subtotal pelaksana** | **13** |
| **Total pengguna tahap pertama** | **26 orang** |

**Ruang kerja tetap: 13** — Direksi, Bidang Pendidikan, Pesantren, Biro Qur'an, lima unit operasional, empat unit sekolah. Ruang kepanitiaan di luar angka ini.

Catatan yang berpengaruh pada rancangan:

1. **Rantai atasan tidak seragam.** TTSQ dan SDITTSQ berada langsung di bawah Kepala Bidang Pendidikan, sedangkan SMPIT dan PKBM lewat Mudir Pesantren lebih dulu. Model ruang menangani ini tanpa perubahan — ruang mengikuti unit dan keanggotaan dicatat eksplisit (§5.3) — tetapi usulan peninjau harus mengikuti rantai yang benar per unit, bukan satu pola untuk semua.
2. **Unit operasional punya jabatan setara wakil kepala, tetapi tahap pertama hanya kepala unit.** Jadi lima orang, bukan lebih.
3. **Skalanya kecil.** 26 orang, bukan ratusan. Ini mengubah dua keputusan di dokumen ini: pengaman peluncuran serentak (§13.1) dan penyimpanan lampiran (§7.4).
4. **Ada orang yang mengisi dua ruang sekaligus.** Tiga wakasek melayani SMPIT dan PKBM bersama-sama. Model keanggotaan sudah menanganinya tanpa perubahan — keanggotaan dicatat per ruang dan satu orang boleh berada di banyak ruang (§5.3) — tetapi layar **Tugas Saya** (§8) menjadi lebih penting bagi mereka daripada papan mana pun, karena pekerjaannya datang dari dua tempat.
5. **TU/operator sekolah ikut sejak tahap pertama.** Mereka bukan pimpinan, tetapi merekalah yang paling sering benar-benar mengerjakan dan melampirkan berkas. Mengeluarkan mereka akan membuat papan berisi penugasan yang tidak pernah ditutup oleh pelakunya.

Taman Tahfizh tidak punya wakasek; yang ikut adalah satu admin. Jadi ruangnya tetap ada, isinya kepala unit dan admin.

## 2. Keputusan Product Owner

Keputusan yang sudah diambil dalam diskusi 2026-10-19:

| # | Keputusan |
| --- | --- |
| 1 | SQ Core punya modul kerja/koordinasi. Nama **Kerja SQ**, sejalan dengan Akun SQ, Aset SQ, Karir SQ, Kirim SQ. |
| 2 | Modul ini harus terintegrasi dengan modul SQ Core yang sudah ada, bukan berdiri sendiri. |
| 3 | Ruang kerja ada **dua jenis**: ruang tetap yang mengikuti organ/unit di SQ Hub, dan ruang ad-hoc untuk kepanitiaan. |
| 4 | Aplikasi Cicle dipakai sebagai bahan banding rancangan, bukan untuk ditiru utuh. |
| 5 | Alternatif sumber terbuka ditelusuri lebih dulu sebelum memutuskan membangun sendiri (§4.4). |
| 6 | Tahap sekarang adalah perancangan. Belum ada implementasi. |

Keputusan tambahan 2026-10-20:

| # | Keputusan |
| --- | --- |
| 7 | **Peluncuran langsung ke seluruh unit**, bukan bertahap dari satu panitia. Konsekuensinya ditangani di §13. |
| 8 | **`kerja_admin` dipegang Kepala HCM**, sama dengan `kirim_admin`. |
| 9 | **Lampiran memakai pola Karir SQ**: berkas di disk Mi8, salinan terenkripsi ke Drive sebagai cadangan. Tidak menambah penyimpanan pihak ketiga. Drive tetap tidak melayani berkas langsung ke pengguna — alasannya di §7.4. |
| 10 | **Struktur dan jangkauan peluncuran** diberikan dan dicatat di §1.3: direktur sampai setara wakil kepala sekolah, empat unit sekolah, lima unit operasional, Biro Qur'an, dengan Mudir Pesantren sebagai lapisan tambahan untuk SMPIT dan PKBM. |
| 11 | **Unit operasional tahap pertama hanya kepala unit**, meski jabatan setara wakil kepala ada. |

Keputusan tambahan 2026-11-03:

| # | Keputusan |
| --- | --- |
| 12 | **Permintaan konten, kalender konten, dan persetujuan tayang divisi Marketing, Komunikasi & Media dikerjakan di Kerja SQ**, bukan di modul sendiri. Modul media yang menyusul hanya memegang bank media, tautan kampanye, dan siaran. |
| 13 | Kerja SQ R2 menambah **permintaan ke ruang lain** (§6.10) dan **tampilan kalender** (§6.11). |

Keputusan tambahan 2026-11-10:

| # | Keputusan |
| --- | --- |
| 14 | **KERJA-IMPL-001 diterima** dengan seluruh keputusan §16-nya: lampiran tidak dienkripsi di disk, hanya `kerja_admin` yang membuat ruang di R1, organ tidak ikut sebagai peninjau di R1, SMPIT dan PKBM dua ruang, riwayat dan audit disimpan selamanya di R1, peran `peninjau` ada sejak R1. |
| 15 | **Kuota lampiran bawaan 1 GB per ruang**, bukan 2 GB, supaya jumlah kuota 13 ruang tetap jauh di bawah disk bebas Mi8 (§7.4). |
| 16 | **Nama di tampilan "Kerja"**, tanpa singkatan "SQ". "Kerja SQ" tetap nama dokumen dan kunci teknis (`kerja-sq`). Pengingat WhatsApp tetap R2, sebagai pekerjaan pertamanya. |
| 17 | **KERJA-IMPL-003 diterima** (14 Desember 2026) dengan enam keputusan §16-nya: batas 5 pengajuan per pengaju per pintu per hari (10 lampiran, 50 MB per kartu, 20 isian per pintu), kartu `ditunda` menjadi keadaan tersendiri bagi pengaju, **pintu pertama dibuka Marketing, Komunikasi & Media** dan dicoba sepekan sebelum ditawarkan ke ruang lain, `uang` disimpan tanpa penanda mata uang, notifikasi pengaju tiga jenis lewat rutenya sendiri, dan `KERJA_PINTU_ENABLED` diperlakukan sebagai sakelar rilis satu arah. |

## 3. Batas tanggung jawab

| Urusan | **Kerja SQ** | **Di luar modul** |
| --- | --- | --- |
| Papan dan kartu kerja | Membuat, menugaskan, menagih, menutup | — |
| Orang, unit, jabatan | Membaca dari Organization Directory | HCIS tetap pemilik fakta organisasi (ADR-0007) |
| Hak masuk aplikasi | Memeriksa ke Application Access | SQ Hub yang memberi dan mencabut |
| Keanggotaan ruang | Mencatat secara eksplisit di modul ini | Directory hanya memasok calon dan hierarki (§5.3) |
| Pengingat dan penugasan via WA | Menitip ke Kirim SQ | Kirim SQ yang mengirim |
| Notula dan pengesahannya | — | Rapat SQ |
| Keputusan rapat | Menerima sebagai kartu, melaporkan statusnya kembali | Rapat SQ tetap pemilik keputusannya |
| Data barang | Menautkan nomor aset pada kartu | Aset SQ tetap pemilik fakta aset |
| Presensi | — | HCIS dan ADMS |

Yang **tidak** dibangun:

- **Chat.** Lihat §12.2 — ini keputusan sadar, bukan kelalaian.
- **Penyuntingan dokumen bersama.** Lampiran disimpan dan diunduh, tidak disunting di tempat.
- **Absensi.** Check-in harian (§9 R3) adalah laporan kerja, bukan bukti kehadiran. Kehadiran tetap milik ADMS dan HCIS.
- **Master unit organisasi.** Kerja SQ tidak boleh menjadi tempat kedua mendefinisikan struktur yayasan.
- **Notula rapat.** Milik Rapat SQ.
- **Hierarki tugas lebih dari dua lapis.** Kartu dan butir ceklis. Tidak ada sub-sub-tugas.
- **Penyimpanan identitas sendiri.** Tidak ada tabel pengguna di modul ini (§7.3).

## 4. Letak

### 4.1 Modul di dalam SQ Hub

Mengikuti pola Kirim SQ (ADR-0011) dan Rapat SQ: **modul `kerja` di SQ Hub** (API dan web), bukan proses baru di Mi8.

Alasannya sama dan masih berlaku: Mi8 tidak punya memori lega, dan koordinasi kerja adalah kapabilitas lintas domain, bukan domain bisnis tersendiri.

Konsekuensi yang sama pula: tabel berawalan `kerja_`, rute `/api/kerja/*`, dan modul tidak mengimpor modul SQ Hub lain kecuali auth dan Application Access, supaya bisa diekstrak menjadi proses sendiri kelak tanpa membongkar Hub.

### 4.2 Alamat

`kerja.sabilulquran.or.id`, dengan pola edge yang sama seperti `kirim`: `/api/*` ke port API Hub dengan prefiks dicopot, sisanya ke web Hub, `/internal/*` dijawab 404 di edge.

### 4.3 Kenapa ini perlu gate sendiri

Kerja SQ berbeda dari Kirim SQ dan Rapat SQ dalam satu hal yang penting: **volumenya tumbuh terus**, dan sebagian besar pertumbuhan itu adalah lampiran.

| | Kirim SQ | Rapat SQ | **Kerja SQ** |
| --- | --- | --- | --- |
| Baris baru per hari | puluhan | ~nol | ratusan |
| Lampiran | media WA | notula | **berkas kerja harian** |
| Dibuka serentak | 1 admin | sekretariat | **seluruh staf** |

Dua konsekuensi yang harus masuk spesifikasi implementasi:

1. **Lampiran tidak boleh menumpuk tanpa batas di disk Mi8.** Dijawab di §7.4 dengan batas ukuran berkas, kuota per ruang, dan pemindahan lampiran lama ke salinan Drive. Ambang peringatan disk yang sudah berlaku (sisa bebas di bawah 10 GiB) tetap menjadi penjaga terakhir.
2. **Gate memori seperti Kirim SQ.** Ukur RSS Hub API sebelum dan sesudah, dan tetapkan ambang berhenti sebelum fitur ditambah. Angka pembanding: mengaktifkan Kirim SQ menaikkan RSS Hub API dari 93 ke 122 MiB.

Tabel di atas disusun sebelum jangkauan peluncuran diketahui. Dengan angka §1.3 — dua puluhan pengguna, bukan ratusan — kolom "Kerja SQ" turun kelas: baris baru per hari belasan sampai puluhan, bukan ratusan. Gate-nya tetap dipasang, tetapi sebagai pengukur, bukan sebagai kekhawatiran.

### 4.4 Bangun sendiri atau adopsi

Revisi 0 dokumen ini langsung mengasumsikan bangun sendiri tanpa pernah menuliskan alasannya. Itu keputusan besar yang lolos tanpa dibahas, dan di sini diperbaiki.

Enam alat kanban sumber terbuka ditelusuri pada 2026-10-19. Rinciannya di **Lampiran B**; ringkasnya:

| Alat | Nasib |
| --- | --- |
| Planka 2.x | **Gugur.** Lisensi Fair Use, bukan sumber terbuka OSI, dan SSO/OIDC dipindah ke tier berbayar |
| Focalboard | **Gugur.** Mattermost berhenti menerima PR sejak September 2023; versi mandiri beku |
| Wekan | **Gugur.** Butuh ≥1 GiB RAM untuk dirinya sendiri, saran ≥4 GiB total. Mi8 tidak sanggup |
| Taiga | **Gugur.** Multi-layanan (Django, Angular, RabbitMQ, Postgres), berorientasi scrum, ≥2 GiB |
| Kanboard | Teknis layak dan paling ringan, tapi **berstatus maintenance mode** — penulisnya tidak lagi membangun fitur baru |
| **Vikunja** | **Layak.** AGPL-3.0, satu binary Go, bisa SQLite, OIDC Keycloak terdokumentasi dan gratis |

Jadi ada satu kandidat yang benar-benar hidup. Pertanyaannya menjadi: apakah Vikunja sebagai proses terpisah lebih murah daripada modul buatan sendiri?

**Tidak**, karena enam hal berikut — dan keenamnya justru yang membuat modul ini milik SQ Core, bukan sekadar papan kanban:

| | Konsekuensi mengadopsi |
| --- | --- |
| **Proses baru di Mi8** | ADR-0011 menetapkan tidak ada proses baru. Vikunja paling ringan di antara enam, tetapi tetap satu proses dan satu basis data tambahan di host yang MemAvailable-nya sedang diawasi |
| **Penyimpanan identitas kedua** | Semua kandidat punya tabel pengguna sendiri. OIDC menautkan login, tetapi akun bayangan tetap lahir di luar Akun SQ. Offboarding jadi dua tempat, padahal register keputusan menuntut pencabutan akses yang bisa ditelusuri |
| **Application Access tidak dikenali** | Gerbang izin SQ Core tidak ada di alat mana pun. Harus ditambal di edge, dan tambalan izin di edge rapuh |
| **Organization Directory tidak terbaca** | Ruang tetap yang mengikuti organ, usulan keanggotaan, hierarki atasan–bawahan — semuanya tetap harus ditulis sebagai integrasi |
| **Tautan ke Rapat SQ dan Aset SQ** | Tidak ada alat yang punya konsep "kartu ini berasal dari keputusan rapat" atau "kartu ini menyangkut aset nomor sekian" |
| **Bahasa dan istilah** | Antarmuka Indonesia bergantung pada i18n mereka, dan istilahnya tidak akan cocok — board/list/card melawan ruang/papan/kolom/kartu |

**Putusan: bangun sendiri.**

Alasannya bukan "kanban itu mudah" — justru mekanika papannya yang paling banyak jebakan, dan keluhan nyata pengguna Cicle soal geser kartu yang lambat (§13) adalah buktinya. Alasannya adalah perbandingan apa yang dibeli melawan apa yang hilang: adopsi memberi mekanika papan, tetapi membuang seluruh permukaan integrasi — dan permukaan integrasi itulah produknya. Yang tersisa setelah integrasi ditambal bukan penghematan, melainkan dua sistem yang harus dijaga tetap sejalan.

**Kapan putusan ini ditinjau ulang.** Dua pemicu, bukan jadwal:

1. Pengukuran R1 menunjukkan modul jauh lebih berat daripada perkiraan §4.3.
2. Host pindah ke mesin yang lega, sehingga "proses baru" berhenti menjadi larangan.

Pada salah satu pemicu itu, bandingkan ulang Vikunja **sebelum** R2 ditambah, bukan sesudah.

**Yang tetap diambil dari penelusuran.** §6.6 sampai §6.9 — pencarian, urutan, kartu berulang, riwayat perubahan — ada di hampir semua alat yang ditelusuri dan tidak ada sama sekali di revisi 0 dokumen ini. Menelusuri produk yang sudah jadi tetap berguna meski tidak satu pun diadopsi.

## 5. Ruang kerja

### 5.1 Dua jenis

| | **Ruang tetap** | **Ruang panitia** |
| --- | --- | --- |
| Asal | Organ/unit yang terdaftar di SQ Hub | Dibuat manual |
| Contoh | Keuangan, Kurikulum, HCM, SD, SMP | Panitia SPMB 2027, Akreditasi, Renovasi Masjid |
| Calon anggota | Diusulkan dari Organization Directory | Dipilih manual dari Directory |
| Masa berlaku | Selama unitnya ada | **Wajib bertanggal berakhir**, bisa diperpanjang |
| Penanggung jawab | Kepala unit | Ditunjuk saat pembuatan |
| Saat berakhir | — | Otomatis menjadi arsip, isinya tetap terbaca |

Kewajiban tanggal berakhir pada ruang panitia itu disengaja. Tanpa itu, dalam dua tahun daftar ruang akan dipenuhi kepanitiaan yang sudah lama bubar — persis pola yang membuat grup WhatsApp tidak terurus.

**Ruangnya sendiri juga diusulkan, bukan dibuat sendiri** (r8, §14 nomor 16, R3). Sejak R1 ruang tetap memang sudah terikat struktur organisasi: `kerja_ruang.unit_id` menyimpan `hcis:org-node:…` dari Organization Directory dan bukan salinan nama, satu unit aktif paling banyak punya satu ruang tetap, nama ruang bakunya mengikuti nama unit, dan calon anggotanya datang dari unit itu beserta rantai atasannya. Yang belum otomatis hanya **pembuatan ruang dan penunjukan penanggung jawabnya**.

Mulai R3, unit aktif yang belum punya ruang muncul sebagai **usulan** pada pekerjaan harian yang sudah membandingkan keanggotaan (§5.3), dengan calon penanggung jawab diturunkan dari jabatan di Organization Directory; `kerja_admin` menyetujui, lalu ruang berdiri lengkap dengan calon anggotanya. Prinsipnya sama dengan §5.3: Directory mengusulkan, manusia memutuskan. Satu prasyarat teknis: pembaca Directory di Kerja SQ (`directory.ts`) hari ini hanya memetakan unit dan orang, dan membuang bagian `positions` yang dibawa snapshot — memetakannya adalah bagian dari butir ini.

Pembuatan penuh otomatis — tiap unit dapat ruang tanpa persetujuan — **ditolak**, dengan alasan di §14 nomor 16.

### 5.2 Isi ruang

Setiap ruang membawa:

- **Papan** — satu atau lebih, berisi kolom dan kartu (§6)
- **Berkas ruang** — lampiran yang tidak menempel pada kartu tertentu
- **Pengumuman** — siaran ke anggota ruang (R2)
- **Check-in** — laporan kerja harian (R3)

Tidak ada chat di dalam ruang. Diskusi menempel pada kartu, tempatnya ada konteks.

### 5.3 Keanggotaan: diusulkan, bukan diwariskan

Ini titik yang paling mudah salah, dan sudah ada keputusan platform yang mengaturnya.

Register keputusan SQ Hub menyatakan: *perubahan unit/jabatan/status tidak boleh diam-diam memberi atau mencabut Application Access maupun mengubah peran domain; perubahan akses tetap eksplisit.*

Maka Kerja SQ **tidak** menyalin keanggotaan unit menjadi keanggotaan ruang secara otomatis. Yang terjadi:

1. Directory memasok **daftar calon** beserta hierarki atasan–bawahan.
2. Penanggung jawab ruang menerima **usulan perubahan** ketika Directory berubah: "Fulan pindah ke unit ini — tambahkan ke ruang?" dan "Fulanah sudah tidak di unit ini — keluarkan?"
3. Keanggotaan ruang yang berlaku adalah yang tercatat di `kerja_ruang_anggota`, dengan aktor dan waktunya.

Pengecualian yang harus eksplisit: **offboarding**. Ketika Akun SQ dinonaktifkan, akses ke seluruh ruang ikut hilang — ini sudah ditangani di lapisan Application Access dan tidak perlu logika sendiri di modul ini. Yang perlu ditangani modul ini: kartu yang masih ditugaskan ke orang tersebut harus muncul sebagai **yatim** di layar penanggung jawab ruang, bukan menghilang diam-diam.

## 6. Papan dan kartu

Struktur: **Ruang → Papan → Kolom → Kartu → Butir ceklis.** Empat lapis, berhenti di situ.

**Kolom punya kategori, bukan hanya nama** (r7, KERJA-IMPL-002 D-11). Tiap kolom bernilai `akan`, `dikerjakan`, `selesai`, atau `batal`. Namanya tetap bebas — tiap unit boleh menyebutnya apa saja — tetapi artinya terbaca mesin. Memindahkan kartu ke kolom `selesai` menutupnya dengan jenis `tuntas`; ke kolom `batal` menutupnya dengan jenis `batal`; ke `akan` atau `dikerjakan` membukanya kembali. Jenis yang dipilih manusia di panel kartu (termasuk `ditunda`) menang atas jenis yang disimpulkan kolom.

Ini menggantikan penanda boolean "kolom ini berarti selesai" di R1. Alasannya bukan kerapian: empat hal di R2 memerlukannya sekaligus — aksi massal yang memindahkan kartu ke sebuah status, kalender yang menyembunyikan kartu selesai, laporan "berapa sedang dikerjakan", dan status untuk pengaju di R2.1 (§6.10 nomor 6), yang karena ini tidak lagi butuh kolom sendiri.

### 6.1 Anatomi kartu

| Bagian | Bentuk | Catatan |
| --- | --- | --- |
| Judul | wajib | satu-satunya yang wajib saat membuat |
| Uraian | teks kaya | komposer bersama (§6.4) |
| Penanggung jawab | banyak orang | dari anggota ruang |
| Label | berwarna, milik papan | taksonomi tidak dipaksa seragam antar unit |
| Mulai & tenggat | tanggal–waktu | disimpan UTC, ditampilkan 24 jam (§13) |
| Ceklis | banyak, tiap butir punya tenggat, penanggung jawab, lampiran | §6.2 |
| Komentar | dua lapis (§6.3) | |
| Lampiran | berkas | tujuan penyimpanan lihat §4.3 |
| Status selesai | `{status, jenis, pada, oleh}` | **jenis**: `tuntas`, `batal`, `ditunda` |
| Arsip | `{status}` | arsip, bukan hapus |
| Terbaca | daftar orang | siapa sudah membuka |
| Pengingat | empat penanda (§6.5) | |
| Posisi | pecahan | §6.7 |
| Tautan asal | modul + id | §10.2 |

Dua pilihan yang diambil dari Cicle dan layak dipertahankan:

**Status selesai menyimpan `jenis`, bukan sekadar benar/salah.** Tanpa ini, laporan hanya bisa menjawab "berapa yang belum". Dengan ini, laporan bisa menjawab "berapa yang dibatalkan" — dan itu pertanyaan yang jauh lebih berguna untuk pengurus.

**Salin kartu dengan pilihan rinci** — ikut label? ikut penanggung jawab? ikut ceklis? ikut lampiran? Ini membuat templat sekali pakai tanpa membangun fitur templat. Untuk pekerjaan yang benar-benar berulang, lihat §6.8.

### 6.2 Butir ceklis adalah subtugas penuh

Satu butir ceklis bisa punya tenggat, penanggung jawab, dan lampiran sendiri. Kemajuannya diagregasi ke kartu sebagai `{selesai, total}`.

Konsekuensinya: **tidak perlu entitas subtugas terpisah**, dan tidak perlu pohon tugas tanpa batas. Dua lapis cukup untuk hampir semua pekerjaan yayasan, dan pengguna tidak tersesat.

### 6.3 Komentar dua lapis, berhenti di situ

```text
Kartu
  └── Komentar            ← pesan tingkat atas
  │     ├── Balasan
  │     └── Balasan
  └── Komentar
        └── Balasan
```

Balasan tidak bisa dibalas bersarang lagi. Utas yang bisa bercabang tanpa batas selalu berantakan di layar ponsel, dan sebagian besar staf yayasan akan memakai ponsel.

### 6.4 Satu komposer untuk semua

Komposer teks kaya dengan `@sebut` dipakai sama di uraian kartu, komentar, pengumuman, dan check-in. **`@sebut` adalah fasilitas komposer, bukan fitur chat.**

Nama yang bisa disebut diambil dari anggota ruang, bukan dari seluruh yayasan — supaya tidak ada penyebutan lintas ruang yang bocor ke orang yang tidak berhak membaca kartunya.

Satu hal yang harus ikut sejak awal, bukan ditambal kemudian: **pembersihan HTML hasil tempel**, dengan berkas uji sendiri. Teks yang ditempel dari Word atau dari web adalah jalur masuk XSS yang paling sering terlewat.

### 6.5 Pengingat

Empat penanda per kartu: H−1 hari dan H−1 jam, masing-masing untuk **mulai** dan **tenggat**.

```text
pengingat: { mulai_h1hari, mulai_h1jam, tenggat_h1hari, tenggat_h1jam }
```

Tiap penanda dinyalakan setelah terkirim. Ini mencegah pengingat ganda ketika worker berjalan ulang — bagian yang paling sering salah dan paling cepat membuat orang mematikan notifikasi.

Jalur kirimnya: in-app selalu, WhatsApp lewat Kirim SQ bila diaktifkan (§10.1).

### 6.6 Pencarian

Papan yang tumbuh tanpa pencarian akan ditinggalkan dalam enam bulan. Ini bukan fitur tahap akhir.

| | |
| --- | --- |
| **Dicari** | Judul kartu, uraian, isi komentar, nama lampiran, nama butir ceklis |
| **Batas** | Hanya ruang yang diikuti pengguna. Hasil tidak boleh membocorkan keberadaan kartu di ruang yang tidak diikuti. Untuk kartu yang diajukan lewat pintu (R2), pengaju hanya mencari judul dan uraiannya sendiri (§6.10 nomor 15) |
| **Penyaring** | Ruang, papan, label, penanggung jawab, status selesai dan `jenis`-nya, rentang tenggat, termasuk arsip atau tidak |
| **Mesin** | Pencarian teks penuh PostgreSQL. **Bukan** mesin pencari terpisah — tidak ada proses baru di Mi8 (§4.1) |

R1 wajib: pencarian di dalam satu ruang, dan penyaring pada layar Tugas Saya. Pencarian lintas ruang menyusul setelah biaya indeksnya terukur.

### 6.7 Urutan dan prioritas

**Urutan kartu dalam kolom diatur manual** dengan menggeser, dan disimpan sebagai **posisi pecahan** — menyisipkan satu kartu di antara dua kartu lain hanya menulis satu baris, bukan menulis ulang seluruh kolom. Ini penting di Mi8 dan penting untuk keluhan "geser kartu lambat" di §13.

**Tidak ada field prioritas terpisah di R1.** Label sudah cukup, dan prioritas numerik punya kebiasaan buruk: dalam tiga bulan semua kartu menjadi "tinggi". Kalau nanti terbukti perlu, tambahkan setelah ada bukti pemakaian, bukan sebelumnya.

Urutan baku di layar Tugas Saya: tenggat terdekat lebih dulu, kartu tanpa tenggat di bawah, kartu lewat tenggat di paling atas dan ditandai.

### 6.8 Cetakan: kartu berulang dan paket tugas

Banyak pekerjaan yayasan berulang: laporan bulanan, penutupan kas, persiapan semester, rapat rutin, pelaporan ke dinas.

Ada dua cara, dan pilihannya berpengaruh:

| | Satu kartu yang tenggatnya maju | **Cetakan yang melahirkan kartu baru** |
| --- | --- | --- |
| Riwayat tiap periode | Hilang, tertimpa | **Terpisah dan bisa ditagih** |
| Periode lalu belum selesai | Tidak terlihat | **Terlihat sebagai kartu terlambat** |
| Komentar periode lama | Menumpuk di satu kartu | Tinggal di kartunya sendiri |

**Diambil yang kedua.** Aturannya:

- Cetakan hidup di ruang, bukan di kolom. Isinya sama dengan kartu: judul, uraian, ceklis, label, penanggung jawab baku.
- Jadwal: harian, mingguan, bulanan, atau tahunan pada tanggal tertentu.
- Kartu lahir **H−n sebelum tenggat**, bukan pada hari tenggat — supaya ada waktu mengerjakan. Nilai `n` diatur per cetakan.
- Kalau kartu periode sebelumnya belum selesai, kartu baru **tetap lahir**, dan yang lama tetap terbuka sebagai terlambat. Jangan menahan periode baru karena periode lama macet.

**Jadwalnya opsional** (r7, KERJA-IMPL-002 D-13). Cetakan tanpa jadwal adalah **paket tugas siap pakai**: tidak lahir sendiri, dijalankan dengan tombol. Pekerjaan yayasan yang berulang tetapi tidak bertanggal tetap — persiapan gelombang SPMB, berkas akreditasi, serah terima jabatan — memakai bentuk ini. Entitasnya sama, tabelnya sama, layarnya sama; yang berbeda hanya pemicunya. Memisahkannya menjadi dua fitur tidak membeli apa pun.

**Satu cetakan boleh berisi banyak kartu** (D-14), masing-masing dengan ceklis, label, penanggung jawab baku, dan tenggat relatif berupa offset hari dari tanggal jalan. Inilah yang membedakan cetakan dari "salin kartu" di §6.1: panitia butuh lima belas kartu sekaligus, bukan satu. Cetakan juga bisa dibuat **dari kartu yang sudah ada** lewat aksi massal, sehingga orang tidak perlu menyusunnya dari nol.

Tahap R2.

### 6.9 Riwayat perubahan kartu

Setiap kartu menyimpan jejak kejadiannya: dibuat, dipindah kolom, ditugaskan atau dilepas, tenggat diubah, ditutup dengan `jenis` apa, dibuka lagi, diarsipkan. Masing-masing dengan aktor dan waktunya.

Alasannya dua: akuntabilitas yayasan, dan menjawab "kenapa ini mundur" tanpa harus bertanya kepada orang.

Batasnya tiga, supaya tidak menjadi beban:

1. **Perubahan teks uraian tidak menyimpan versi.** Hanya dicatat bahwa uraian berubah, oleh siapa dan kapan. Menyimpan versi teks kaya mahal dan jarang dibaca.
2. **Riwayat tidak ikut hilang** ketika kartu diarsipkan.
3. **Ini bukan audit log platform.** Jejak akses, pemberian izin, dan tindakan admin tetap milik SQ Hub. Riwayat di sini hanya tentang isi kartu.

### 6.10 Permintaan ke ruang lain (R2)

Sebagian ruang terutama melayani unit lain: Marketing, Komunikasi & Media menerima permintaan desain, liputan, dan publikasi; General Affair menerima permintaan perbaikan; HCM menerima permintaan surat. Di R1, orang yang bukan anggota ruang tidak bisa melihat ruang itu sama sekali (404), jadi permintaan tetap lewat WhatsApp dan diketik ulang oleh anggota ruang.

R2 menambah **pintu permintaan**.

**Membuka dan mengajukan**

1. **Pintu dibuka oleh penanggung jawab ruang, bukan bawaan.** Satu pintu menunjuk satu papan dan satu kolom masuk, dengan uraian baku yang menjadi isian awal (misalnya *tujuan, kanal, tanggal tayang, bahan*). Satu ruang boleh punya beberapa pintu, misalnya "Desain" dan "Liputan". Nama ruang dan nama pintu yang terbuka memang terlihat oleh semua pemegang akses; itulah tujuannya.
2. **Pengaju adalah siapa pun yang punya Application Access `kerja-sq`.** Ia memilih pintu dari daftar "Ajukan permintaan", lalu mengisi judul, uraian, tanggal yang diminta, dan lampiran. Hasilnya kartu biasa di kolom masuk, dengan `pengaju` tercatat.
3. **Server hanya menerima empat isian itu dari pengaju.** Papan dan kolom diambil dari pintu; penanggung jawab, label, `tenggat`, dan posisi diabaikan bila dikirim. Tanggal yang diminta disimpan di `diminta_pada`, bukan di `tenggat`: tenggat, kalender, dan pengingat H−1 tetap ditentukan anggota ruang. Pintu yang nonaktif atau tidak ada menjawab 404.
4. Pengajuan dan unggahan lampiran oleh pengaju dibatasi jumlahnya per pengaju per pintu, supaya kuota ruang tujuan tidak habis oleh satu orang. Batas 25 MB per berkas tetap berlaku.

**Yang dilihat pengaju**

5. **Daftar izin, bukan daftar larangan.** Pengaju menerima satu bentuk respons khusus berisi: judul, uraian dan `diminta_pada` yang ia kirim, status untuk pengaju, penanggung jawab, tenggat yang disepakati, status selesai beserta alasannya, komentar jalur pengaju, dan lampiran yang ditandai untuknya. Selain itu tidak dikirim, termasuk ceklis dan kemajuannya, label, riwayat kartu (§6.9), penanda terbaca, apresiasi (§12.1), `asal`, dan komentar internal.
6. **Status untuk pengaju bukan nama kolom mentah.** Pengaju melihat salah satu dari *diajukan, diterima, dikerjakan, ditunda, selesai*, supaya nama kolom internal tidak bocor lewat layar atau notifikasi. Sejak r7 status itu **diturunkan dari kategori kolom** (§6), bukan dari kolom pemetaan sendiri: kartu yang masih di kolom masuk pintu berstatus *diajukan*, selebihnya `akan`→*diterima*, `dikerjakan`→*dikerjakan*, `selesai`/`batal`→*selesai*. Kartu yang ditutup manusia dengan jenis `ditunda` berstatus *ditunda* dan diperiksa lebih dulu daripada kategori kolomnya (keputusan owner 14 Desember 2026, KERJA-IMPL-003 D-13): memetakannya ke *selesai* memberi tahu pengaju permintaannya rampung padahal baru ditunda, dan ke *diterima* membuatnya menunggu kabar yang tidak akan datang. Rencana `kerja_kolom.status_pengaju` di §7.2 dibatalkan karena dua kolom yang menjelaskan hal yang sama akan berselisih (KERJA-IMPL-002 D-12).
7. **Uraian pengaju dibekukan setelah diajukan.** Catatan anggota masuk ke komentar internal, tidak menyunting uraian.
8. **Lampiran** punya tanda `untuk_pengaju`: otomatis `true` untuk unggahan pengaju, dan dipilih sadar oleh anggota ketika menyerahkan hasil kerja. Lampiran butir ceklis tidak pernah terlihat oleh pengaju. Unduh oleh pengaju diizinkan hanya untuk lampiran bertanda itu pada kartunya sendiri; selain itu 404.

**Komentar**

9. **Jalur ditentukan oleh komentar tingkat atas**: *internal ruang* (bawaan) atau *dengan pengaju*. Balasan mewarisi jalur induknya, dan jalur tidak bisa diubah setelah terkirim.
10. **Pengaju boleh berkomentar, hanya di jalur pengaju**; server memaksa `untuk_pengaju = true` untuk komentarnya. `@sebut` dari pengaju dibatasi ke penanggung jawab kartu, dan pengaju hanya bisa disebut dari komentar jalur pengaju.
11. Notifikasi untuk pengaju tidak pernah memuat isi komentar internal atau nama kolom internal.

**Penutupan dan keadaan tepi**

12. **Menolak berarti menutup dengan `jenis: batal` dan alasan wajib** yang terlihat oleh pengaju. Tidak ada `jenis` baru. Pengaju boleh membatalkan sendiri selama kartu masih di kolom masuk (§14 nomor 12).
13. **Pengaju mengikuti permintaannya dari "Tugas Saya"**, di bagian "Permintaan saya", dan diberi tahu ketika status untuk pengaju berubah, kartu ditutup, atau tenggat yang disepakati berubah.

| Keadaan | Aturan |
| --- | --- |
| Pengaju kehilangan Application Access | Ditolak di lapisan platform. Kartu tetap ada dan ditandai "pengaju tidak aktif" di layar anggota; notifikasi berhenti |
| Pintu ditutup | Kartu lama tetap terlihat oleh pengajunya; pengajuan baru 404 |
| Kartu diarsipkan atau ruang panitia berakhir | Pengaju hanya bisa membaca, dengan status "diarsipkan" |
| Kartu dipindah ke papan lain di ruang yang sama | Hak pengaju ikut kartu |
| Kartu dipindah ke ruang lain | Ditolak selama kartu punya pengaju |
| Kartu disalin (§6.1) | `pengaju` tidak pernah ikut tersalin |
| Pengaju juga anggota ruang tujuan | Haknya mengikuti keanggotaan |
| Pengaju juga peninjau ruang tujuan | Tetap hanya baca untuk isi ruang; boleh berkomentar di jalur pengaju pada kartunya sendiri |

**Pencarian dan query**

14. "Permintaan saya" adalah **satu-satunya pengecualian §7.3 nomor 2**: penyaringnya `pengaju = subjek`, bukan ruang, dan diuji tersendiri.
15. Kartu yang diajukan **tidak ikut pencarian pengaju** kecuali judul dan uraiannya sendiri, sehingga kata yang hanya ada di komentar internal tidak bisa dipakai untuk menebak isinya.

Yang sengaja tidak dibangun: formulir bebas dengan isian bertipe, SLA otomatis, dan permintaan dari luar Kerja SQ (orang tua, calon pendaftar, publik). Untuk yang terakhir sudah ada SPMB dan Kirim SQ.

Ini bukan "kartu publik untuk non-anggota" yang ditunda di Lampiran A: tidak ada kartu yang terbuka untuk semua orang. Yang terbuka hanya kartu itu, dan hanya untuk pengajunya.

### 6.11 Tampilan kalender (R2)

Papan yang sama bisa dilihat sebagai **kalender**. Ini tampilan, bukan entitas baru.

- Kartu ditempatkan menurut tenggat. Kartu yang punya mulai dan tenggat tampil sebagai rentang.
- Penyaring label dan penanggung jawab sama dengan papan. Untuk kalender konten, label menjadi kanal (Instagram, TikTok, YouTube, website) dan tenggat menjadi tanggal tayang.
- Menggeser kartu ke tanggal lain mengubah tenggatnya dan tercatat di riwayat kartu (§6.9).
- Kartu tanpa tenggat tampil di daftar samping "Belum bertanggal".
- Di layar lebar tampil bulan dan minggu. Di ponsel tampil agenda per hari, karena kisi bulan tidak terbaca pada lebar ponsel.
- Waktu mengikuti §13: disimpan UTC, ditampilkan `Asia/Jakarta`, format 24 jam.
- Tidak ada sinkronisasi ke Google Calendar, sejalan dengan Rapat SQ yang juga tidak memakai API Calendar.

## 7. Data

Tabel berawalan `kerja_`, seluruhnya di basis data SQ Hub (§4.1).

### 7.1 Entitas R1

| Tabel | Isi |
| --- | --- |
| `kerja_ruang` | jenis (`tetap`/`panitia`), nama, rujukan organ (nullable), penanggung jawab, tanggal berakhir (nullable), status |
| `kerja_ruang_anggota` | ruang, orang, peran (`pj`/`anggota`/`peninjau`), dicatat oleh, dicatat pada |
| `kerja_papan` | ruang, nama, urutan |
| `kerja_kolom` | papan, nama, urutan, penanda "kolom ini berarti selesai" |
| `kerja_kartu` | kolom, judul, uraian, mulai, tenggat, selesai `{status, jenis, pada, oleh}`, arsip, posisi, asal `{modul, jenis, id, judul_cache}`, dibuat oleh |
| `kerja_kartu_orang` | kartu, orang — penanggung jawab kartu |
| `kerja_label` | papan, nama, warna |
| `kerja_kartu_label` | kartu, label |
| `kerja_ceklis` | kartu, nama, urutan |
| `kerja_ceklis_item` | ceklis, nama, tenggat, selesai, urutan |
| `kerja_ceklis_item_orang` | butir, orang |
| `kerja_komentar` | kartu, induk (nullable — berisi id komentar bila ini balasan), penulis, isi, dibuat, disunting |
| `kerja_lampiran` | pemilik `{jenis, id}`, nama, kunci penyimpanan, mime, ukuran, diunggah oleh |
| `kerja_terbaca` | objek `{jenis, id}`, orang, pada |
| `kerja_pengingat` | kartu, empat penanda, waktu terkirim masing-masing |
| `kerja_riwayat` | kartu, aksi, aktor, pada, ringkasan nilai lama dan baru |

KERJA-IMPL-001 §4 menambah empat tabel pendukung: `kerja_ruang_usulan` (usulan keanggotaan dari Directory, §5.3), `kerja_notifikasi` (pengingat dan penugasan in-app), `kerja_admins` (pemegang `kerja_admin`), dan `kerja_audit` (tindakan admin dan perubahan keanggotaan).

### 7.2 Entitas tahap berikutnya

Rincian kolom dan migration ada di KERJA-IMPL-002 §4 (R2) dan [KERJA-IMPL-003](../specs/KERJA-IMPL-003-r21-permintaan-ruang-lain.md) §4 (R2.1).

| Tabel | Tahap | Isi |
| --- | --- | --- |
| `kerja_kolom.kategori` | R2 | kolom baru: `akan`/`dikerjakan`/`selesai`/`batal`, menggantikan `menandai_selesai` (§6) |
| `kerja_cetakan` + `kerja_cetakan_kartu` dan turunannya | R2 | ruang, nama, jadwal **opsional**, H−n, aktif; satu cetakan berisi banyak kartu baku (§6.8) |
| `kerja_cetakan_jalan` | R2 | riwayat jalan per periode, sekaligus kunci idempotensi |
| `kerja_tampilan` | R2 | tampilan tersimpan milik orang: lingkup, ruang, nama, penyaring |
| `kerja_pengumuman` | R2 | ruang, penulis, isi, kirim WA, dibuat |
| `kerja_terbaca` | R2 | objek `{jenis, id}`, orang, pada — tercatat di §7.1 sebagai R1, tetapi belum dibuat di migration `0019` |
| `kerja_apresiasi` | R2 | objek `{jenis, id}`, pemberi, penerima, jenis fitur (§12.1) |
| `kerja_preferensi` | R2 | orang, sakelar pengingat dan penugasan lewat WhatsApp |
| `kerja_pintu` | R2.1 | ruang, papan, kolom masuk, nama, uraian baku, aktif (§6.10) |
| `kerja_isian` + `kerja_kartu_isian` | R2.1 | isian khusus bertipe (teks, angka, uang, tanggal, pilihan, pilihan ganda), per ruang |
| `kerja_kartu.pengaju` | R2.1 | kolom baru, nullable: orang yang mengajukan lewat pintu |
| `kerja_kartu.diminta_pada` | R2.1 | kolom baru, nullable: tanggal yang diminta pengaju, terpisah dari `tenggat` |
| ~~`kerja_kolom.status_pengaju`~~ | **dibatalkan** | Diturunkan dari `kerja_kolom.kategori` (§6.10 nomor 6, KERJA-IMPL-002 D-12) |
| `kerja_lampiran.untuk_pengaju` | R2.1 | kolom baru, bawaan `false`: lampiran boleh diunduh pengaju |
| `kerja_komentar.untuk_pengaju` | R2.1 | kolom baru, bawaan `false`, diwarisi balasan, tidak bisa diubah: komentar jalur pengaju |
| `kerja_checkin` | R3 | ruang, orang, tanggal, isi |
| `kerja_program` + `kerja_kegiatan` + `kerja_anggaran_baris` | **dibangun 2026-12-10** | program kerja per ruang tetap, kegiatan, dan baris anggaran rencana bertanda dimensi ADR-0017; kartu ditautkan ke kegiatan lewat `kerja_kartu.kegiatan_id` (KERJA-IMPL-006 tahap A, `0038`) |
| `kerja_sumber_dana` + `kerja_pos` | **dibangun 2026-12-10** | salinan baca-saja katalog DIM-001 (ADR-0017 D8) |
| `kerja_anggaran_realisasi` | **dibangun 2026-12-10, belum diisi** | tempat realisasi dari Keuangan (KERJA-IMPL-006 §3.6) |
| `kerja_anggaran_versi` + `kerja_anggaran_versi_baris` | **dibangun 2026-12-11** | versi anggaran beku: diajukan → disetujui/ditolak/ditarik, snapshot calon penyetuju dan versi Directory, isi tidak bisa diubah atau dihapus (KERJA-IMPL-006 tahap B, `0039`) |
| `kerja_indikator` + `kerja_indikator_nilai` | **dibangun 2026-12-11** | indikator program dengan baseline, target, dan aktual per periode; nilai hanya ditambah (koreksi = baris baru), periode harus awal periode jenisnya (KERJA-IMPL-006 tahap C, `0040`) |

### 7.3 Aturan lintas tabel

1. **Tidak ada tabel pengguna.** Identitas selalu subject Akun SQ. Modul ini tidak pernah menyimpan nama, e-mail, atau jabatan sebagai sumber — hanya cache tampilan yang boleh basi dan harus ditandai sebagai cache. Ini yang membedakan modul dari alat adopsi mana pun (§4.4).
2. **Setiap tabel membawa rujukan ruang**, langsung atau lewat induknya. Query tanpa penyaring ruang tidak boleh ada, karena itulah batas kerahasiaan modul ini. Satu-satunya pengecualian adalah "Permintaan saya" di R2, yang menyaring `pengaju = subjek` (§6.10 nomor 14).
3. **Tidak ada hapus keras** untuk kartu dan komentar. Kartu diarsipkan; komentar ditandai dihapus dan isinya dikosongkan, strukturnya tetap supaya balasannya tidak yatim.
4. **Lampiran menyimpan kunci penyimpanan, bukan berkasnya.** Tujuan penyimpanannya diputuskan sebelum R1 (§4.3, §14 nomor 4).
5. **`asal` tidak pernah menyimpan isi milik modul lain**, hanya rujukan dan judul untuk ditampilkan (§10.2).

### 7.4 Di mana lampiran disimpan

Pertanyaan yang diajukan 2026-10-20: bisakah memakai Google Drive, yang sudah dipakai SQ Core?

**Bisa untuk cadangan. Tidak untuk melayani.** Dua hal itu berbeda, dan bukti pembedanya ada di runbook yang sudah berjalan.

#### Kenapa Drive gugur sebagai penyimpanan yang dilayani

| Kendala | Bukti |
| --- | --- |
| **Isinya terenkripsi dan tidak bisa dibaca peramban** | Semua salinan SQ Core di Drive memakai rclone `crypt`, termasuk nama berkas dan nama folder. Yang tersimpan adalah blob. Untuk menampilkannya, byte harus ditarik ke Mi8, didekripsi, lalu dikirim ulang — persis lalu lintas yang §4.3 ingin dihindari |
| **Otentikasinya token pengguna, bukan service account** | Yayasan belum punya Google Workspace; `rapat-sq-module-design.md` §2.1 mencatat langganannya paket konsumen tanpa Admin Console dan tanpa service account. Yang dipakai sekarang adalah OAuth client proyek "Mi8 VPS Backup" dengan token pengguna, dan **rclone menulis ulang token itu setiap kali berjalan** |
| **Aksesnya diserialkan** | Semua produser Drive di Mi8 berbagi satu kunci `offhost-state/.offhost.lock` — satu uplink. Memadai untuk cron malam, fatal untuk permintaan interaktif |
| **Scope `drive.file`** | Mi8 hanya melihat berkas yang ia buat sendiri. Cocok untuk cadangan, tidak cocok untuk ruang berkas bersama |
| **Tidak ada tautan bertanda tangan** | Drive tidak punya padanan presigned URL untuk blob terenkripsi |

Token yang ditulis ulang tiap jalan itu catatan penting: runbook `2026-10-19-sq-core-daily-offhost-humancapital.md` secara eksplisit memperingatkan bahwa menyalin balik `rclone.conf` lama akan basi "dalam hitungan jam". Jalur yang begitu tidak boleh berada di antara pengguna dan berkas yang ia klik.

#### Yang dipilih: pola Karir SQ

Karir SQ menyimpan dokumen pelamar di disk Mi8 (`/srv/karir-sq/shared/documents`) dan Drive hanya menerima **salinan terenkripsi** lewat `rclone copy --immutable`. Drive di sana adalah cadangan, bukan sumber yang dilayani. Kerja SQ memakai pola yang sama.

**Ini mengoreksi revisi 2.** Di revisi 2 pola ini ditolak dengan alasan "lampiran Kerja SQ masuk setiap hari dari seluruh staf". Alasan itu disusun ketika jangkauan peluncuran belum diketahui dan dibayangkan ratusan orang. Setelah §1.3 diisi, angkanya dua puluhan orang. Pada ukuran itu hitungannya berbeda:

| | |
| --- | --- |
| Perkiraan pertumbuhan | 20 orang × 2 berkas/minggu × 2 MB ≈ **4 GB per tahun** |
| Disk Mi8 bebas | **28 GB** (tercatat di rencana kapasitas) |
| Ambang peringatan yang sudah berlaku | sisa bebas di bawah 10 GiB |

Jadi disk Mi8 cukup untuk beberapa tahun, asalkan dibatasi. Keuntungannya besar: tidak ada vendor baru, tidak ada akun baru, dan skripnya sudah berjalan serta terbukti di Karir SQ.

Tiga pembatas wajib ikut sejak R1:

1. **Batas ukuran per berkas — usul 25 MB.** Alasannya server, bukan perangkat pengguna: Mi8 adalah satu ponsel dengan RAM ±1 GB, dan menyalurkan berkas besar lewat proses Node di sana mahal. (Sebagai pembanding, Cicle membatasi 100 MB per unggahan — mereka punya aplikasi ponsel juga, tetapi back-end-nya bukan ponsel.)
2. **Kuota per ruang**, supaya satu unit tidak menghabiskan jatah semua orang.
3. **Pemindahan lampiran lama.** Setelah setahun, berkas tinggal di salinan Drive saja dan dihapus dari disk Mi8. Masih bisa diambil bila diperlukan, hanya tidak seketika.

#### Yang tidak dipilih, dan kapan ditinjau ulang

**Object storage pihak ketiga dengan tautan bertanda tangan** (Cloudflare R2 dan sejenisnya) ditelusuri dan tidak diambil. Bentuknya lebih ringan untuk Mi8 karena byte lampiran tidak melewatinya sama sekali, dan biaya unduhnya nol. Yang membuatnya tidak dipilih sekarang: pada dua puluhan pengguna, keringanan itu belum dibutuhkan, sementara ongkosnya nyata — satu vendor baru, satu akun baru yang harus dimiliki yayasan dan bukan pribadi, dan satu lagi tempat yang harus diingat saat pindah host.

Product Owner juga menyatakan preferensinya 2026-10-20: kalau bisa di server sendiri, jangan menambah penyimpanan pihak ketiga.

**Kapan ini ditinjau ulang.** Tiga pemicu, bukan jadwal:

1. Pemakaian melebar ke seluruh guru dan staf, bukan lagi jajaran kepala.
2. Lampiran tumbuh jauh di atas perkiraan 4 GB per tahun, atau disk bebas Mi8 mendekati ambang 10 GiB.
3. Host pindah, sehingga keputusan penyimpanan memang sedang dibuka.

Rancangan menjaga agar peninjauan itu murah: modul hanya menyimpan **kunci penyimpanan**, bukan jalur berkas (§7.3 nomor 4), sehingga mengganti tempat simpan tidak menyentuh papan, kartu, maupun izin.

## 8. Layar

| Layar | Isi | Siapa |
| --- | --- | --- |
| **Tugas Saya** | Kartu dari seluruh ruang yang diikuti, diurutkan menurut §6.7. Halaman pertama setelah masuk | semua |
| **Daftar ruang** | Ruang tetap dan ruang panitia, dipisah; ruang yang akan berakhir ditandai | semua |
| **Papan** | Kanban: kolom, kartu, geser. Penyaring label dan penanggung jawab | anggota, peninjau (baca) |
| **Kartu** | Pop-up di atas halaman (dialog di tengah pada layar lebar, layar penuh di ponsel); papan di belakangnya tidak bergeser (sq-core-app-shell.md, keputusan owner 2026-11-13) | anggota, peninjau (baca) |
| **Pencarian** | §6.6, dengan penyaringnya | semua |
| **Berkas ruang** | Lampiran yang tidak menempel kartu | anggota |
| **Arsip ruang** | Kartu terarsip dan ruang panitia yang sudah berakhir | anggota |
| **Pengaturan ruang** | Anggota dan usulan dari Directory, label, papan, cetakan | penanggung jawab ruang |
| **Kalender** (R2) | Tampilan kedua dari papan (§6.11) | anggota, peninjau (baca) |
| **Ajukan permintaan** (R2) | Daftar pintu yang terbuka, lalu formulir kartu (§6.10) | semua |
| **Permintaan saya** (R2) | Bagian di Tugas Saya: kartu yang diajukan, statusnya, komentar untuk pengaju | pengaju |
| **Pengumuman** (R2) | Siaran ruang | anggota |
| **Check-in** (R3) | Laporan harian ruang | anggota |
| **Admin Kerja SQ** | Jenis ruang, label standar, retensi | `kerja_admin` |

Dua aturan yang berlaku untuk semuanya:

- **Setiap layar utama punya keadaan kosong yang menjelaskan langkah pertama**, bukan sekadar ilustrasi. "Belum ada kartu" tidak berguna; "Buat kartu pertama, atau tarik keputusan dari rapat terakhir" berguna.
- **R1 adalah web responsif, bukan aplikasi ponsel.** Papan harus bisa dipakai pada lebar ponsel sejak hari pertama, karena di situlah sebagian besar staf akan membukanya. Aplikasi ponsel adalah keputusan tersendiri (§14 nomor 7).

## 9. Tahapan

Disusun agar setiap tahap berguna sendiri dan tidak menyandera tahap berikutnya.

### R1 — Papan kerja

Ruang (dua jenis), papan, kolom, kartu, label, penugasan, ceklis, komentar, lampiran, arsip, **Tugas Saya** lintas ruang, pencarian dalam ruang, riwayat perubahan kartu, dan pengingat in-app.

Integrasi di R1: Akun SQ (masuk), Application Access (izin), Organization Directory (orang dan unit). Tidak ada yang lain.

Acceptance criteria usulan:

1. Ruang tetap bisa dibuat dari organ/unit yang ada di SQ Hub, dan calon anggotanya diusulkan dari Organization Directory.
2. Ruang panitia bisa dibuat manual dengan tanggal berakhir wajib.
3. Kartu bisa dibuat, ditugaskan, diberi tenggat, dipindah antar kolom, dan ditutup dengan `jenis` yang dipilih.
4. Butir ceklis bisa punya tenggat dan penanggung jawab sendiri.
5. "Tugas Saya" menampilkan kartu dari seluruh ruang yang diikuti, dalam satu daftar.
6. Pencarian di dalam ruang menemukan kartu menurut judul, uraian, dan komentar, dan tidak pernah menampilkan kartu dari ruang yang tidak diikuti.
7. Riwayat kartu mencatat pemindahan kolom, penugasan, perubahan tenggat, dan penutupan, dengan aktor dan waktu.
8. Pengingat terkirim tepat satu kali per penanda, dibuktikan dengan worker yang dijalankan ulang.
9. Geser kartu antar kolom tetap responsif pada perangkat kelas bawah, diuji pada perangkat nyata (§13).
10. Lampiran di atas batas ukuran ditolak saat diunggah, kuota ruang ditegakkan, dan permintaan unduh dari bukan-anggota ruang ditolak.
11. Lampiran yang diunggah muncul di salinan Drive terenkripsi pada jadwal berikutnya, dibuktikan dengan `cryptcheck` seperti jalur Karir SQ.
12. Orang yang tidak punya Application Access ke `kerja-sq` ditolak, dan penolakannya fail-closed.

### R2 — Papan yang dipakai tiap hari

**Spesifikasi: [KERJA-IMPL-002](../specs/KERJA-IMPL-002-r2-papan-harian.md) (ACCEPTED 2026-12-03).**

Kategori kolom (§6); aksi massal pada kartu terpilih; tampilan tersimpan; **tampilan kalender** (§6.11); **cetakan** berjadwal dan tanpa jadwal (§6.8); pengingat dan penugasan lewat Kirim SQ; penanda terbaca; pengumuman per ruang; apresiasi (§12.1); pencarian lintas ruang.

Tiga butir pertama tidak ada di revisi 1–6 dokumen ini. Ketiganya datang dari bedah Timwok 1.0.0 (Lampiran C) dan diambil karena murah serta menopang butir R2 lain — bukan karena daftar fiturnya panjang.

Acceptance criteria ada di KERJA-IMPL-002 §14. Dua yang berasal dari r5 tetap berlaku di sini:

1. Menggeser kartu di kalender mengubah tenggat dan tercatat di riwayat. Peninjau tidak bisa menggeser.
2. Kalender dan agenda ponsel menampilkan tanggal yang sama untuk kartu yang tenggatnya dekat tengah malam WIB.

Prasyarat: Kirim SQ sudah lewat masa trial dan gate memorinya aman.

### R2.1 — Permintaan ke ruang lain

**Spesifikasi: [KERJA-IMPL-003](../specs/KERJA-IMPL-003-r21-permintaan-ruang-lain.md)** — ACCEPTED 14 Desember 2026. Review keamanan independen §11 nomor 4 dijalankan 11 Desember, atas spesifikasinya dan sebelum ada kode.

**Permintaan ke ruang lain** (§6.10) dan **isian khusus bertipe** yang menjadi fondasi "uraian baku" pintu.

Dipisah dari R2 pada r7 karena dua hal. Pertama, §11 nomor 4 mewajibkan spesifikasi yang menurunkan hak pengaju melewati satu putaran review keamanan independen; itu gerbang tersendiri dan tidak boleh menahan sepuluh butir R2 di belakangnya. Kedua, isian bertipe dan pintu adalah satu paket rancangan — memisahkannya berarti membangun "uraian baku" dua kali.

Acceptance criteria usulan, semuanya dibuktikan dengan uji akses di API, bukan hanya dengan tampilan:

1. Pengaju melihat kartunya sendiri dan tidak bisa membuka kartu lain, ceklis, label, riwayat, atau berkas ruang tujuan; semuanya 404.
2. Respons untuk pengaju tidak memuat riwayat, penanda terbaca, apresiasi, `asal`, kemajuan ceklis, atau nama kolom internal.
3. Komentar internal tidak pernah tampil ke pengaju, juga tidak lewat notifikasi atau pencarian.
4. Pengaju bisa mengunduh lampiran bertanda `untuk_pengaju` pada kartunya; lampiran lain 404.
5. Isian selain judul, uraian, `diminta_pada`, isian khusus pintu, dan lampiran yang dikirim pengaju diabaikan; pintu nonaktif 404; akses yang dicabut ditolak di lapisan platform.
6. Kartu yang dipindah papan di ruang yang sama tetap terlihat oleh pengajunya; pindah ruang ditolak.
7. Penolakan permintaan tanpa alasan ditolak sistem.
8. Status untuk pengaju mengikuti kategori kolom (§6.10 nomor 6) dan tidak pernah memuat nama kolom internal.
9. Menggeser kartu berpengaju di kalender memberi tahu pengajunya.

### R3 — Check-in dan tautan antar modul

Check-in harian, serta tautan dua arah ke Rapat SQ dan Aset SQ (§10.2). Ditambah **usulan ruang dari struktur organisasi** (§5.1, §14 nomor 16): unit aktif yang belum punya ruang muncul sebagai usulan harian dengan calon penanggung jawab dari jabatan Organization Directory.

Prasyarat: Rapat SQ R1 sudah ada; pemilik untuk tiap tautan sudah ditunjuk.

> Register keputusan SQ Hub menetapkan: *scope one real consumer at a time; do not build generic integrations without an identified application and owner.* Karena itu tautan di R3 dibangun satu per satu, bukan sebagai kerangka integrasi umum.

### R4 — Kalender dan pengagendaan kegiatan

**Keputusan: [ADR-0015](../architecture/adr/0015-calendar-moves-from-hcis-to-kerja-sq.md) (ACCEPTED 2026-12-04). Spesifikasi: KERJA-IMPL-004 (belum ditulis).**

Kalender dan pengagendaan kegiatan pindah **penuh** dari HCIS ke Kerja SQ: undangan rapat dan kegiatan, peserta, konfirmasi hadir, pengingat, dan kalender bulanan. Yang sekarang berjalan di HCIS sebagai CAL-001 (terpasang 2026-11-02) menjadi milik Kerja SQ.

Yang **tidak** ikut pindah: cuti, perjalanan dinas, tugas luar, pelatihan, kalender kerja, dan kepanitiaan (ORG-012). Semuanya tetap milik HCIS, dan Kerja SQ tidak pernah menulis ke sana.

Pekerjaan terberatnya bukan memindahkan tabel. CAL-001 menolak undangan yang bentrok dengan komitmen peserta, dan hari ini jaminan itu ditegakkan di dalam satu database: baris `employees` dikunci, lalu sebuah exclusion constraint PostgreSQL menolak pemesanan kedua. Lintas aplikasi, keduanya tidak berlaku. ADR-0015 D3 menggantinya dengan contract pemesanan ber-identitas layanan: HCIS mengunci, memeriksa, dan menahan selama dua menit; Kerja SQ mengukuhkan atau melepas.

Sesudah agenda berjalan di Kerja SQ, **sisanya di HCIS dibersihkan** — bukan ditinggalkan mati (ADR-0015 D9). Urutannya dimulai dari audit seluruh konektor, karena audit 2026-12-04 menemukan modul meetings HCIS bukan berdiri sendiri: adapter WhatsApp HCIS tinggal di dalamnya dan dipakai **aktivasi akun** serta mesin pengingat NOTIF-003. Menghapusnya tanpa memindahkan adapter itu lebih dulu akan mematikan proses masuk, bukan kalendernya.

Prasyarat: R3 selesai; KERJA-IMPL-004 ditulis dan lulus satu putaran review independen, karena contract itu memberi satu aplikasi kunci di dalam transaksi aplikasi lain.

## 10. Integrasi dengan modul lain

### 10.1 Peta

| Modul | Arah | Isi | Tahap |
| --- | --- | --- | --- |
| **Akun SQ** | masuk | SSO realm `sq-staff`. Klien `kerja-sq` (browser, PKCE S256) dan `kerja-sq-api` (mesin), mengikuti bentuk klien `kirim-sq` | R1 |
| **SQ Hub — Application Access** | masuk | Izin masuk aplikasi, eksplisit per orang, fail-closed | R1 |
| **SQ Hub — Organization Directory** | masuk | Orang, unit, jabatan, hierarki. Hanya baca. Usulan keanggotaan (§5.3) | R1 |
| **SQ Hub — registry organ** | masuk | Daftar organ/unit sebagai asal ruang tetap | R1 |
| **HCIS** | **tidak langsung** | Semua fakta organisasi lewat Directory. Modul ini tidak boleh menyentuh tabel HCIS (ADR-0007) | R1–R3 |
| **HCIS — ketersediaan pegawai** | dua arah | Mulai R4: Kerja SQ memesan ketersediaan lewat contract HCIS (cuti, perjalanan dinas, tugas luar, pelatihan, kalender kerja); HCIS membaca kesibukan agenda dari Kerja SQ saat menjadwalkan pelatihan. Contract, bukan tabel (ADR-0015 D3) | R4 |
| **Kirim SQ** | keluar | Pengingat tenggat dan pemberitahuan penugasan via WA. Port `WhatsAppSender` dengan adapter `log` + `kirim`, consumer `kerja` | R2 |
| **Rapat SQ** | dua arah | Keputusan rapat → kartu; status kartu → terlihat di rapat berikutnya (§10.3) | R3 |
| **Aset SQ** | dua arah | Kartu menautkan nomor aset untuk perbaikan/peminjaman; Aset SQ menampilkan kartu terbuka pada asetnya | R3 |
| **Ringkasan Yayasan** | keluar | Satu kartu ringkasan per unit untuk organ: kartu terbuka, lewat tenggat, selesai bulan ini. Kerja SQ memiliki angkanya sendiri dan aturan privasinya, sesuai ADR-0009 | R3 |
| **Karir SQ** | masuk | Tahap seleksi melahirkan tugas panitia | demand-led |
| **SPMB / Keluarga SQ** | masuk | Gelombang melahirkan tugas panitia | demand-led |
| **ADMS** | **tidak ada** | Presensi mesin bukan urusan modul ini | — |

### 10.2 Tautan asal: satu mekanisme, bukan sembilan

Semua integrasi masuk memakai bentuk yang sama. Kartu menyimpan:

```text
asal: { modul, jenis, id, judul_cache }
```

Contohnya `{ modul: "rapat", jenis: "keputusan", id: "...", judul_cache: "..." }`.

Aturannya:

- Kerja SQ **tidak** menyimpan isi milik modul asal, hanya rujukan dan judul untuk ditampilkan.
- Ketika kartu ditutup, Kerja SQ memberi tahu modul asal lewat jalur internal. Rapat SQ memakai itu untuk menandai keputusannya selesai.
- Modul asal tetap pemilik faktanya. Kalau Kerja SQ dimatikan, tidak ada data modul lain yang hilang.

Dengan satu bentuk ini, menambah modul asal berikutnya adalah pekerjaan konfigurasi, bukan pekerjaan rancangan ulang. Tetapi tetap: satu pemakai nyata dulu, baru dibangun.

### 10.3 Hubungan dengan Rapat SQ

Ini pasangan yang paling erat, dan batasnya harus tegas:

| | Rapat SQ | Kerja SQ |
| --- | --- | --- |
| Memiliki keputusan rapat | **Ya** | Tidak |
| Memiliki pelaksanaannya | Tidak | **Ya** |
| Menampilkan status tindak lanjut | Ya, dibaca dari Kerja SQ | Ya, sumbernya |
| Berlaku tanpa yang lain | Ya | Ya |

Keduanya harus tetap berguna sendiri-sendiri. Rapat SQ R1 sudah dirancang tanpa Kerja SQ, dan Kerja SQ R1 dirancang tanpa Rapat SQ. Tautan baru muncul di R3.

Sejak r9 ada satu tambahan: **penjadwalannya** milik Kerja SQ, bukan Rapat SQ (ADR-0015 D6). Kalau Rapat SQ dibangun nanti, ia membaca agenda dari Kerja SQ; ia tidak mengambil kembali kepemilikannya tanpa ADR yang menggantikan.

## 11. Peran dan akses

Dua lapis, dan jangan dicampur.

**Lapis platform** — siapa boleh masuk aplikasi:

| | |
| --- | --- |
| Application Access `kerja-sq` | Diberikan eksplisit per orang di SQ Hub, audited |
| `kerja_admin` | Mengatur jenis ruang, label standar, dan retensi. Usulan pemegang: lihat §14 |

**Lapis ruang** — siapa boleh apa di dalam satu ruang:

| Peran | Kewenangan |
| --- | --- |
| Penanggung jawab ruang | Mengatur papan, anggota, cetakan, dan menutup ruang |
| Anggota | Membuat dan mengerjakan kartu, berkomentar |
| Peninjau | Hanya membaca. Untuk organ dan pengawas |

Rincian izin per tindakan untuk tiap peran ada di KERJA-IMPL-001 §7.3. Bukan anggota ruang menerima 404, bukan 403.

Empat catatan:

1. **Tidak meniru enam tingkat peran Cicle.** Yayasan sudah punya hierarki di Directory; menambah hierarki kedua di dalam modul hanya menciptakan dua sumber kebenaran yang bisa berselisih.
2. **Anggota tidak dibuat baca-saja secara bawaan.** Cicle memilih itu, dan akibatnya setiap penugasan harus lewat admin. Untuk yayasan dengan sedikit admin, itu akan macet.
3. **Peran ruang tidak diturunkan dari jabatan.** Kepala unit *diusulkan* sebagai penanggung jawab ruang tetap, tetapi pencatatannya tetap eksplisit — alasan yang sama dengan §5.3.
4. **Pengaju (R2) bukan peran ruang.** Haknya melekat pada kartu yang ia ajukan, bukan pada ruangnya, dan dibatasi daftar izin di §6.10 nomor 5. Pemeriksaan aksesnya di sisi server, per kartu. Spesifikasi R2 yang menurunkannya wajib melewati satu putaran review keamanan independen.

## 12. Dua keputusan rancangan yang perlu dijelaskan

### 12.1 Apresiasi sebagai primitif, bukan tombol suka

Apresiasi (`kerja_apresiasi`) menempel pada objek apa pun — kartu, komentar, balasan, lampiran, pengumuman, check-in — dan menyimpan `jenis_fitur` serta **penerimanya**.

Alasan merancangnya sejak awal meski baru dipakai di R2: menambahkan reaksi belakangan ke lima jenis objek berarti lima perubahan skema. Merancangnya sekali di awal berarti nol.

Alasan produknya lebih penting: dengan `penerima` yang eksplisit, ini menjadi **pengakuan antar orang**, bukan sekadar "suka". Untuk organisasi yang sebagian besar pekerjanya tidak digaji sebanding dengan bebannya, itu bukan hiasan.

### 12.2 Kenapa tidak ada chat

Cicle punya chat grup dan chat pribadi. Tetapi **halaman tutorial resmi Cicle sendiri menyarankan chat jangan dipakai untuk kerja**, dan mengarahkan pengguna ke papan, pengumuman, dan check-in. Chat ada di sana sebagai jembatan adopsi dari WhatsApp, bukan sebagai tempat kerja.

Untuk SQ Core, membangun chat berarti:

- menambah beban memori yang paling tidak terduga di Mi8 (koneksi hidup, riwayat yang tumbuh tanpa batas);
- bersaing langsung dengan WhatsApp, yang sudah menang;
- memindahkan informasi dari tempat yang punya konteks (kartu) ke tempat yang tidak punya.

Yang dibangun sebagai gantinya: **komentar pada kartu** (ada konteksnya) dan **pengumuman per ruang** (ada penerimanya). Keduanya bisa dikirim ke WhatsApp lewat Kirim SQ, sehingga orang tetap diberi tahu di tempat yang sudah mereka buka.

## 13. Risiko

| Risiko | Penanganan |
| --- | --- |
| **Modul melebar jadi "kantor virtual"** | §3 "yang tidak dibangun" bersifat mengikat. Chat, dokumen bersama, dan absensi ditolak secara eksplisit |
| **Volume dan lampiran membebani Mi8** | Gate memori dan tujuan penyimpanan lampiran ditetapkan **sebelum** R1 ditulis (§4.3) |
| **Geser kartu terasa lambat di ponsel kelas bawah** | Keluhan nyata pengguna Cicle. Posisi pecahan (§6.7) dan pengujian di perangkat kelas bawah sejak minggu pertama, bukan di akhir. Masuk acceptance criteria R1 |
| **Kesalahan zona waktu pada tenggat** | Keluhan nyata pengguna Cicle (pilihan PM kembali jadi AM). Simpan UTC, tampilkan 24 jam, jangan pernah menyimpan string jam lokal |
| **Pencarian lambat setelah data menumpuk** | Pencarian teks penuh PostgreSQL dengan indeks, dan lintas ruang baru dibuka setelah biayanya terukur (§6.6) |
| **Riwayat kartu membengkak** | Tidak menyimpan versi teks uraian (§6.9) |
| **Tumpang tindih dengan Rapat SQ** | §10.3. Keputusan milik Rapat SQ, pelaksanaan milik Kerja SQ |
| **Check-in disalahartikan sebagai absensi** | Dinamai "laporan harian", bukan "kehadiran". Tidak ada jam masuk, tidak ada lokasi, tidak ada foto |
| **Keanggotaan ruang menyimpang dari struktur** | Usulan sinkronisasi dari Directory (§5.3), bukan penyalinan otomatis |
| **Ruang panitia menumpuk** | Tanggal berakhir wajib (§5.1) |
| **Membangun ulang yang sudah ada** | Ditelusuri dan dijawab di §4.4 dan Lampiran B, dengan dua pemicu untuk meninjau ulang |
| **Peluncuran serentak gagal diam-diam** | Keputusan §2 nomor 7 membuang pengaman bertahap, jadi pengamannya dipindah ke §13.1 |
| **Beban serentak seluruh staf sejak hari pertama** | Gate memori §4.3 diukur dengan asumsi seluruh staf, bukan satu unit. Lampiran melewati Mi8 (pola Karir SQ, §7.4), jadi dijaga batas 25 MB per berkas, kuota 1 GB per ruang, dan penolakan unggah saat disk bebas di bawah 10 GiB |

### 13.1 Pengaman untuk peluncuran serentak

Peluncuran bertahap adalah cara termurah mengetahui bahwa sebuah modul tidak dipakai, dan keputusan §2 nomor 7 melepaskannya. Risikonya nyata: kalau tidak berhasil, yang gagal adalah seluruh yayasan sekaligus, dan kesan pertama yang buruk sulit diperbaiki. Keputusan ini tetap dijalankan, dengan empat pengaman pengganti:

1. **Tidak ada ruang tanpa penanggung jawab yang sudah dilatih.** Ruang dibuat setelah orangnya siap, bukan sebelum. Papan kosong tanpa pemilik adalah cara tercepat membuat modul terlihat mati.
2. **Hanya R1 selama satu bulan pertama.** Jangan menambah fitur sambil orang masih belajar. Pengumuman, apresiasi, dan kartu berulang menunggu.
3. **Satu rujukan per unit, bukan semua bertanya ke Kepala HCM.** Tanpa ini, `kerja_admin` menjadi hambatan sejak minggu pertama.
4. **Tinjau pemakaian pada minggu ketiga.** Ruang yang tidak dipakai ditutup, bukan dibiarkan. Daftar ruang yang separuhnya kosong mengajarkan kepada semua orang bahwa modul ini opsional.

**Catatan 2026-10-20: risikonya ternyata jauh lebih kecil dari yang ditulis di atas.** Dua hal mengubahnya.

Pertama, skalanya. "Semua unit sekaligus" pada lapis ini berarti dua puluhan orang dan 13 ruang (§1.3), bukan ratusan. Kegagalan pada ukuran itu bisa diperbaiki dalam hitungan hari.

Kedua, sosialisasinya ternyata tetap bertahap. Product Owner menetapkan tahap pertama hanya jajaran direktur sampai kepala unit, dengan dirinya sendiri sebagai tempat bertanya; wakil kepala menyusul. Jadi lapisan percobaan yang hilang dari keputusan §2 nomor 7 kembali lewat urutan sosialisasi — dan itu justru bentuk yang paling aman.

Keempat pengaman di atas tetap berlaku, tetapi sebagai kebiasaan kerja, bukan sebagai penahan risiko besar. Yang tersisa untuk diputuskan: kapan wakil kepala ikut — bersamaan dengan kepala unit, atau setelah kepala unitnya paham.

## 14. Keputusan terbuka

| # | Pertanyaan | Saran |
| --- | --- | --- |
| 1 | ~~Unit mana yang memakai lebih dulu~~ | **Terjawab 2026-10-20**: seluruh unit sekaligus (§2 nomor 7). Pengamannya di §13.1 |
| 2 | ~~Siapa `kerja_admin`~~ | **Terjawab 2026-10-20**: Kepala HCM (§2 nomor 8) |
| 3 | Modul di Hub atau proses sendiri | **Terjawab 2026-11-10: modul di Hub untuk R1**, dengan pengukuran RSS sebelum/sesudah. Tinjau ulang setelah R1 dipakai sebulan; §4.1 sudah menyiapkan jalan ekstraksi, dan §4.4 menyebut dua pemicu |
| 4 | ~~Di mana lampiran disimpan~~ | **Terjawab 2026-10-20**: pola Karir SQ — disk Mi8 dengan salinan terenkripsi ke Drive (§2 nomor 9, §7.4). Yang tersisa hanya angka batas ukuran berkas; usul 25 MB |
| 5 | Retensi kartu dan lampiran ruang yang sudah ditutup | **Terjawab 2026-11-10**: kartu, riwayat, dan audit selamanya di R1; lampiran berumur lebih dari setahun dipindah ke salinan Drive saja (KERJA-IMPL-001 §9, D-5) |
| 6 | Apakah peninjau organ melihat seluruh ruang | **Terjawab 2026-11-10: tidak** (KERJA-IMPL-001 D-3). Organ melihat Ringkasan Yayasan (angka), bukan isi kartu tiap unit. Beri akses isi hanya bila diminta dan dicatat |
| 7 | Apakah R1 perlu aplikasi ponsel | **Terjawab 2026-11-10: tidak.** Web responsif dulu, tetapi papan wajib bisa dipakai pada lebar ponsel sejak R1 (§8) |
| 8 | ~~Berapa wakil kepala di tiap unit sekolah~~ | **Terjawab 2026-10-20**: total 26 pengguna tahap pertama (§1.3). Tidak ada lagi yang menghalangi `KERJA-IMPL-001` |
| 9 | Kapan wakil kepala ikut memakai | **Terjawab 2026-11-10: setelah kepala unitnya paham**, bukan bersamaan. Mengikuti urutan sosialisasi yang sudah ditetapkan (§13.1) |
| 10 | Batas ukuran lampiran per berkas | **Terjawab 2026-11-10: 25 MB.** Alasannya kapasitas Mi8 sebagai server, bukan perangkat pengguna (§7.4) |
| 11 | Siapa boleh mengajukan permintaan (§6.10) | **DRAFT: semua pemegang Application Access `kerja-sq`.** Memperluas ke staf di luar 26 pengguna tahap pertama adalah keputusan peluncuran tersendiri |
| 12 | Apakah pengaju bisa membatalkan permintaannya sendiri | **DRAFT: ya, selama kartu masih di kolom masuk.** Setelah dipindah, pembatalan lewat komentar ke ruang |
| 13 | Apakah R2 dipecah menjadi R2 dan R2.1 | **Terjawab 2026-12-03: ya** (r7, §9; KERJA-IMPL-002 §16 nomor 1). Permintaan ke ruang lain butuh review keamanan independen (§11 nomor 4); menahan sepuluh butir lain di belakangnya tidak ada untungnya |
| 14 | Apakah sasaran/objektif lintas ruang masuk Kerja SQ | **Terjawab 2026-12-03: ya, tetapi R3** (KERJA-IMPL-002 §16 nomor 2). Padanannya di sini adalah program kerja tahunan per unit. Nilainya baru terasa setelah papan terisi setahun, dan R2 sudah penuh. Bentuknya mengikat kartu lintas ruang jadi satu objektif dengan rollup kemajuan (Lampiran C). **2026-12-10:** program per ruang tetap, dengan kegiatan, anggaran rencana, versi anggaran, dan indikator, dibangun lebih awal lewat [KERJA-IMPL-006](../specs/KERJA-IMPL-006-program-anggaran-indikator.md) karena menjadi fondasi anggaran SQ Suite (ADR-0017). Kartu hanya ditautkan dari ruang yang sama; objektif lintas ruang tetap R3 (KERJA-IMPL-006 §1.1) |
| 15 | Apakah asisten AI masuk Kerja SQ | **DRAFT: ditunda, bukan ditolak.** Mengurai notulen panjang menjadi beberapa kartu adalah kebutuhan nyata dan bertetangga dengan Rapat SQ, tetapi biayanya per pesan dan permukaan privasinya lebar. Keputusan tersendiri setelah R3 (Lampiran C) |
| 16 | Apakah ruang tetap dibuat otomatis dari struktur organisasi | **Terjawab 2026-12-03: diusulkan, bukan dibuat sendiri** (r8, §5.1; masuk R3). Unit aktif yang belum punya ruang muncul sebagai usulan pada pekerjaan harian yang sudah berjalan, lengkap dengan calon penanggung jawab yang diturunkan dari jabatan di Organization Directory; `kerja_admin` menyetujui dengan satu langkah. Pembuatan penuh otomatis ditolak karena dua hal yang terukur. Pertama kuota: D-6 memberi 1 GB per ruang, dan Directory memuat seluruh node organisasi — termasuk lapisan yang tidak mengerjakan tugas harian — sehingga satu ruang per node menjadi janji disk yang belum dihitung terhadap ±28 GB bebas Mi8 (§7.4). Kedua arah sebaliknya: unit yang dinonaktifkan akan mengarsipkan ruang beserta kartunya tanpa ada orang yang memutuskan. Angka yang masih perlu dilihat sebelum tinjauan berikutnya: berapa node aktif yang sebenarnya ada di Directory production |
| 17 | Siapa memiliki kalender dan pengagendaan kegiatan | **Terjawab 2026-12-04: Kerja SQ, pindah penuh dari HCIS** (ADR-0015, §9 R4). Pilihan yang lebih murah — Kerja SQ menampilkan, HCIS tetap memiliki — diajukan beserta temuannya dan tidak dipilih. Yang diterima bersamanya: membuat rapat jadi bergantung pada HCIS hidup, dan jaminan "dua undangan bersamaan, tepat satu berhasil" berpindah dari constraint database ke contract jaringan, jadi harus dibuktikan ulang lintas layanan. Keduanya tercatat di ADR-0015 Consequences |

## 15. Langkah berikutnya

1. ~~Ganti asumsi §1.3 dengan angka.~~ **Selesai 2026-10-20**: 26 pengguna, 13 ruang tetap.
2. ~~Putuskan §14 nomor 1 dan 2.~~ **Selesai 2026-10-20.**
3. ~~Tetapkan tujuan penyimpanan lampiran.~~ **Selesai 2026-10-20** (§2 nomor 9).
4. ~~Tulis `KERJA-IMPL-001` untuk R1 saja.~~ **DRAFT ditulis 2026-10-20**: [KERJA-IMPL-001](../specs/KERJA-IMPL-001-r1-papan-kerja.md). Tidak ada ADR baru yang diperlukan — modul mengikuti pola ADR-0011 yang sudah diterima.
5. ~~Putuskan butir KERJA-IMPL-001 §16, lalu terima spesifikasinya.~~ **Selesai 2026-11-10.** Implementasi R1 di repository diizinkan; langkah production mengikuti KERJA-IMPL-001 §15.
6. ~~Spesifikasi R2 ditulis setelah R1 dipakai sebulan (§13.1 nomor 2), dimulai dari pengingat WhatsApp lewat Kirim SQ.~~ **DRAFT ditulis 2026-12-03**: [KERJA-IMPL-002](../specs/KERJA-IMPL-002-r2-papan-harian.md).
7. ~~Putuskan KERJA-IMPL-002 §16 (lima pertanyaan), lalu terima spesifikasinya.~~ **Selesai 2026-12-03.** Kelima saran diterima; implementasi R2 di repository diizinkan, langkah production mengikuti KERJA-IMPL-002 §15.
8. ~~Tulis KERJA-IMPL-003 untuk R2.1 setelah R2 dirilis, dan jadwalkan review keamanan independennya sejak awal, bukan di akhir (§11 nomor 4).~~ Selesai 11 Desember 2026: spesifikasinya ditulis dan review keamanannya dijalankan atas spesifikasi, sebelum ada kode.

## Lampiran A — Apa yang diambil dari Cicle

Cicle (`app.cicle` 3.22.5, PT Bit Aplikasi Masa Depan) dibedah pada 2026-10-19 dari artefak APK dan dokumentasi API publiknya. Hierarkinya `Company → Team → {Boards, Bucket, Group Chat, Blast, Check-in, Schedule} → List → Card`.

Tidak ada yang disalin utuh. Yang diambil polanya.

| Pola Cicle | Diambil | Alasan |
| --- | --- | --- |
| Butir ceklis = subtugas penuh | **Ya** | Dua lapis cukup; menghindari entitas subtugas terpisah |
| Komentar dua lapis, berhenti | **Ya** | Utas bersarang berantakan di ponsel |
| Pengingat berjenjang dengan penanda per pengingat | **Ya** | Mencegah notifikasi ganda |
| Terbaca per objek | **Ya** | Menjawab "sudah dibaca siapa" tanpa menagih |
| Apresiasi polimorfik dengan `jenis_fitur` | **Ya** | Dirancang sekali, dipakai di semua fitur |
| `selesai.jenis` alih-alih benar/salah | **Ya** | Laporan bisa membedakan tuntas, batal, tertunda |
| Salin dengan pilihan rinci | **Ya** | Templat sekali pakai yang murah |
| Satu komposer `@sebut` untuk semua fitur | **Ya** | Perilaku konsisten, satu implementasi |
| "Tugas Saya" lintas ruang | **Ya** | Wajib bila ruang dibuat sebagai silo |
| Berbagi dari OS sebagai jalur masuk berkas | **Ditunda** | Baru relevan kalau ada aplikasi ponsel (§14 nomor 7) |
| Beban kerja dengan satuan bebas | **Ditunda** | Belum ada yang memintanya |
| Kartu publik untuk non-anggota | **Ditunda** | Tambah permukaan privasi tanpa kebutuhan nyata. Pintu permintaan R2 (§6.10) bukan ini: hanya pengaju yang melihat kartunya |
| Komentar suara | **Tidak** | Menambah beban penyimpanan dan tidak bisa dicari |
| Chat grup dan pribadi | **Tidak** | §12.2 |
| Enam tingkat peran | **Tidak** | Hierarki sudah ada di Directory |
| Anggota baca-saja secara bawaan | **Tidak** | Akan macet pada yayasan dengan sedikit admin |

Keluhan nyata pengguna Cicle yang menjadi risiko di §13: geser kartu lambat, kesalahan AM/PM pada agenda, berkas harus diunduh berulang.

Yang **tidak** ada di Cicle dan tetap kita butuhkan: pencarian yang memadai, kartu berulang, riwayat perubahan kartu, dan (sejak r5) pintu permintaan dari ruang lain. Keempatnya tidak muncul di dokumentasi API publiknya. Itu sebagian alasan mengapa penelusuran Lampiran B tetap dikerjakan.

## Lampiran B — Penelusuran alternatif sumber terbuka (2026-10-19)

Enam alat yang disebut Product Owner, ditelusuri untuk menjawab satu pertanyaan: adakah yang bisa diadopsi alih-alih dibangun? Putusannya di §4.4.

| Alat | Lisensi | Stack | SSO/OIDC | Jejak memori | Status | Nasib |
| --- | --- | --- | --- | --- | --- | --- |
| **Planka 2.x** | "Fair Use License" (fair-code) — **bukan sumber terbuka OSI** | Node + React, Docker | **Pro berbayar** | proses + DB sendiri | aktif, komersial | Gugur |
| **Focalboard** | MIT | Go + React | — | sedang | **beku**, PR tidak ditinjau sejak Sep 2023 | Gugur |
| **Wekan** | MIT | Meteor + Node 26 + MongoDB/FerretDB | SAML, LDAP, OAuth2 | **≥1 GiB untuk dirinya sendiri; saran ≥4 GiB total** | sangat aktif | Gugur |
| **Taiga** | tidak terverifikasi dalam penelusuran ini | Django + Angular + RabbitMQ + Postgres, multi-layanan | — | **≥2 GiB** menurut staf Taiga (pos lama) | aktif | Gugur |
| **Kanboard** | MIT | PHP + SQLite/MySQL/Postgres | lewat plugin | paling ringan | **maintenance mode** — penulis tidak membangun fitur baru | Tidak diambil |
| **Vikunja** | AGPL-3.0 | Go, **satu binary**, SQLite/Postgres/MySQL | **Ya**, Keycloak terdokumentasi, gratis | paling ringan di antara yang hidup | aktif | Kandidat tunggal |

Catatan per alat:

- **Planka** pindah dari MIT ke AGPL-3.0, lalu ke lisensi "Fair Use" pada lini 2.x. Tabel perbandingan di README resminya sendiri menandai "Guest roles, SSO (OIDC)" sebagai fitur Pro, bukan Community. Untuk SQ Core yang seluruh identitasnya bertumpu pada Keycloak, ini mematikan. Ada fork MIT bernama 4gaBoards dari masa sebelum perubahan lisensi; tidak ditelusuri lebih jauh karena fork lama membawa risikonya sendiri.
- **Focalboard** versi mandiri dihentikan Mattermost; fungsinya dilipat ke Mattermost Boards. Deployment lama tetap jalan tetapi tidak menerima pembaruan.
- **Wekan** dipelihara sangat aktif oleh satu orang, tetapi angka memorinya berasal dari dokumentasinya sendiri dan tidak mungkin ditampung Mi8.
- **Taiga** berorientasi scrum (sprint, backlog, story point), bukan papan kerja operasional. Bentuk produknya tidak cocok bahkan seandainya mesinnya cukup.
- **Kanboard** adalah satu-satunya yang jejak memorinya sebanding dengan modul buatan sendiri, dan lisensinya paling longgar. Yang menghentikannya adalah status maintenance mode: mengadopsi alat yang penulisnya sudah berhenti menambah fitur berarti mewarisi pekerjaannya tanpa mewarisi arahnya.
- **Vikunja** adalah pembanding yang jujur: AGPL, satu binary, SQLite, OIDC Keycloak gratis dan terdokumentasi. Ia gugur bukan karena kualitas, melainkan karena enam alasan struktural di §4.4 — dan itu alasan yang berlaku untuk alat mana pun, bukan khusus untuknya.

**Yang diambil tanpa mengadopsi:** pencarian, urutan posisi, kartu berulang, dan riwayat perubahan (§6.6–6.9). Keempatnya ada di hampir semua alat di atas dan tidak ada di revisi 0 dokumen ini.

> Angka lisensi, status pemeliharaan, dan kebutuhan memori di tabel ini berasal dari halaman proyek masing-masing dan agregator pihak ketiga pada 2026-10-19. Beberapa direktori perbandingan masih mencantumkan lisensi Planka yang lama. Verifikasi ulang sebelum dipakai sebagai dasar keputusan belanja atau adopsi.

## Lampiran C — Apa yang diambil dari Timwok (2026-12-03)

Timwok 1.0.0 (`com.hafalanku.timwok`, Expo/React Native, back-end `timwok.id`) dibedah pada 2026-12-03 dari APK dan dari source map yang disajikan terbuka oleh situsnya. Ia dipilih sebagai pembanding kedua setelah Cicle karena sasarannya sama persis — "manajemen tim untuk yayasan pendidikan" — dan karena ia sudah menjalani apa yang baru akan kita jalani: dijual Rp50–90 ribu per orang per bulan, dengan papan, chat, AI, dan pencatatan pelanggaran dalam satu aplikasi.

Bahan bedahnya ada di luar repository ini (`non-sq/timwok-artefak/`) dan bukan sumber kebenaran. Tidak ada kode yang dipakai ulang.

**Yang diambil** — tiga, semuanya murah dan menopang butir R2 yang sudah ada:

| | Diambil karena |
| --- | --- |
| **Kategori kolom** (`akan`/`dikerjakan`/`selesai`/`batal`) | Empat butir R2 memerlukan arti kolom yang terbaca mesin sekaligus. Sekalian membatalkan `kerja_kolom.status_pengaju` (§6.10 nomor 6) |
| **Aksi massal** pada kartu terpilih | Dua puluhan orang dengan kartu lintas ruang; tanpa ini "Tugas Saya" menjadi gulungan panjang. Sekaligus jalan masuk termurah ke cetakan (§6.8) |
| **Tampilan tersimpan** | Penyaring yang sama disusun ulang tiap pagi adalah alasan papan ditinggalkan, sama seperti pencarian yang tidak ada (§6.6) |

**Yang ditolak** — dan alasannya, supaya tidak dibahas ulang tiap kali seseorang melihat Timwok:

| | Kenapa tidak |
| --- | --- |
| Chat tim (DM, grup, pesan suara, pin, presence) | §12.2 sudah menjawabnya. Timwok memperkuat alasannya: ia memakai satu WebSocket hidup per pengguna untuk seluruh aplikasi — persis beban memori yang ADR-0011 jaga di Mi8 |
| Pelanggaran bertingkat dengan nominal potongan | Timwok mencatat `ringan`…`fatal` dengan rupiah dan cron harian dari kartu lewat tenggat. Itu kebijakan HCM, bukan papan kerja; tempatnya HCIS. Kerja SQ memasok faktanya, bukan sanksinya |
| Kinerja per anggota dan papan peringkat | Angka dari papan yang baru sebulan akan salah dibaca sebagai penilaian. Ringkasan Yayasan (R3) memberi angka pada tingkat unit, bukan orang |
| Langganan, seat, kredit AI | Kerja SQ tidak dijual |
| Istilah entitas yang bisa diganti | Timwok menjual ke banyak organisasi. Kita punya satu |
| Batas WIP per kolom | Ditunda, bukan ditolak. Berguna pada papan yang sudah penuh; papan kita baru sebulan |
| Asisten AI | Ditunda, bukan ditolak. §14 nomor 15 |

**Satu pelajaran yang bukan fitur.** Timwok menyajikan source map produksinya terbuka, sehingga seluruh kode klien webnya terbaca siapa saja. Build web SQ Hub harus dipastikan tidak melakukan hal yang sama.

## Lampiran D — Sumber

- Bedah artefak dan rancangan fitur Cicle: `Projects/cicle-re/` (BEDAH-CICLE-APK.md, RANCANGAN-FITUR-CICLE.md)
- Bedah artefak Timwok 1.0.0: `non-sq/timwok-artefak/` (di luar repository)
- Dokumentasi API Cicle: `api-docs.cicle.app`
- Planka lisensi dan matriks fitur Community/Pro: `github.com/plankanban/planka`, `planka.app/pricing`
- Focalboard status pemeliharaan: `hub.docker.com/r/mattermost/focalboard`, `focalboard.com/docs/personal-edition`
- Vikunja OIDC dan pemasangan: `vikunja.io/docs/openid`, `vikunja.io/docs/installing`
- Kanboard lisensi dan status: `github.com/kanboard/kanboard`
- Wekan lisensi, stack, dan kebutuhan RAM: `github.com/wekan/wekan`
- Taiga kebutuhan mesin: `community.taiga.io`
- Pola modul di dalam Hub: ADR-0011, `kirim-sq-module-design.md` §3.1
- Batas dengan register keputusan: `rapat-sq-module-design.md` §3
- Kendala memori dan penyimpanan: `docs/operations/sq-core-capacity-and-migration-plan.md`
- Keputusan akses eksplisit: `roadmap-and-decision-register.md`, bagian Identity Lifecycle
