# KERJA-IMPL-002 — Kerja SQ R2: papan yang dipakai tiap hari

**Status:** ACCEPTED (Product Owner, 2026-12-03). Keputusan §16 dikunci; implementasi di repository diizinkan. Langkah production §15 mengikuti aturan rilis owner 2026-10-27.
**Produk:** SQ Hub — aplikasi Kerja SQ (folder kode `kerja`)
**Owner produk:** Kepala HCM (`kerja_admin`, KERJA-001 §2 nomor 8)
**Tanggal:** 2026-12-03 (DRAFT) · 2026-12-03 (ACCEPTED)
**Depends on:**
- [KERJA-001](../product/kerja-sq-module-design.md) revisi 7, terutama §6.5–§6.9, §6.11, §7.2, §9, §10.1, §12.1
- [KERJA-IMPL-001](KERJA-IMPL-001-r1-papan-kerja.md) — seluruh bentuk modul, izin ruang, dan catatan implementasi §18
- [KIRIM-IMPL-003](KIRIM-IMPL-003-kartu-modul.md) — kartu WhatsApp per aplikasi, jalur yang dipakai pengingat R2
- [ADR-0011](../architecture/adr/0011-kirim-sq-shared-whatsapp-capability.md), ADR-0006 (stack), ADR-0007 (Organization Directory), ADR-0014 D6

**Pemakai:** 26 orang yang sama dengan R1 (KERJA-001 §1.3). Masih tidak ada aplikasi lain yang memanggil Kerja SQ.

## 1. Tujuan dan batas rilis

R1 membuat papan yang **bisa** dipakai. R2 membuat papan yang **tahan dipakai tiap hari**: kartu yang lahir sendiri sesuai jadwal, tagihan yang sampai ke WhatsApp, penyaring yang tidak perlu disusun ulang tiap pagi, dan kolom yang punya arti bagi mesin — bukan hanya bagi manusia yang membacanya.

R2 berisi:

1. **Kategori kolom** — tiap kolom papan punya kategori `akan`, `dikerjakan`, `selesai`, atau `batal`, menggantikan boolean `menandai_selesai`.
2. **Aksi massal** — pilih beberapa kartu, lalu tugaskan, pindahkan, beri label, tutup, arsipkan, atau jadikan cetakan sekaligus.
3. **Tampilan tersimpan** — penyaring di Tugas Saya dan di ruang disimpan dengan nama, bisa diurutkan.
4. **Tampilan kalender** — papan yang sama dilihat menurut tenggat (KERJA-001 §6.11).
5. **Cetakan** — satu entitas untuk kartu berulang (berjadwal) *dan* paket tugas siap pakai (tanpa jadwal, dijalankan manual).
6. **Pengingat dan penugasan lewat Kirim SQ** — WhatsApp sebagai jalur kedua di samping in-app.
7. **Penanda terbaca** — siapa sudah membuka kartu dan pengumuman.
8. **Pengumuman per ruang** — siaran ke anggota ruang.
9. **Apresiasi** — pengakuan antar orang pada kartu, komentar, lampiran, dan pengumuman (KERJA-001 §12.1).
10. **Pencarian lintas ruang** — terbatas pada ruang yang diikuti.

Di luar R2:

- **Permintaan ke ruang lain** (KERJA-001 §6.10) dan **isian khusus bertipe** — dipindah ke **KERJA-IMPL-003 (R2.1)**, alasannya di §2 D-21;
- check-in harian, tautan ke Rapat SQ dan Aset SQ, kartu Ringkasan Yayasan — **R3**;
- **sasaran/objektif lintas ruang** — R3, diputuskan §16 nomor 2, alasannya di §2 D-22;
- chat, penyuntingan dokumen bersama, absensi, master unit organisasi, hierarki tugas lebih dari dua lapis — **tidak dibangun** (KERJA-001 §3).

### 1.1 Dari mana bahan R2 ini datang

Daftar di atas bukan hasil menebak apa yang kurang. Delapan butirnya sudah tertulis sebagai R2 di KERJA-001 §9 sejak revisi 1. Tiga butir yang baru — kategori kolom, aksi massal, tampilan tersimpan — datang dari **bedah aplikasi Timwok 1.0.0** pada 2026-12-03, pembanding kedua setelah Cicle (KERJA-001 Lampiran A).

Timwok relevan karena sasarannya sama persis: "manajemen tim untuk yayasan pendidikan", dibangun oleh pengembang aplikasi Hafalanku, dijual Rp50–90 ribu per orang per bulan. Ia sudah menjalani apa yang baru akan kita jalani. Yang diambil hanya tiga hal yang **murah dan menopang butir R2 lain**; yang ditolak dan alasannya ada di §17.

Bahan bedahnya disimpan di luar repository ini (`non-sq/timwok-artefak/`) dan **tidak** menjadi sumber kebenaran. Yang mengikat tetap KERJA-001.

## 2. Keputusan

Nomor melanjutkan KERJA-IMPL-001 §16 (D-1…D-10 terpakai di R1), jadi R2 mulai dari D-11. Seluruhnya **dikunci Product Owner 2026-12-03** lewat §16, kecuali yang berlabel `DRAFT`: itu boleh berubah tanpa mengubah skema dan tanpa keputusan baru.

| # | Keputusan | Alasan |
| --- | --- | --- |
| **D-11** | **Kolom papan memakai `kategori`** (`akan`/`dikerjakan`/`selesai`/`batal`), menggantikan `menandai_selesai` | Empat butir R2 memerlukan arti kolom yang terbaca mesin, bukan hanya nama bebas: aksi massal "pindahkan ke status", kalender yang menyembunyikan kartu selesai, papan yang melaporkan "berapa sedang dikerjakan", dan status untuk pengaju di R2.1. Menambah satu enum sekali lebih murah daripada empat tambalan |
| **D-12** | **`kerja_kolom.status_pengaju` yang direncanakan KERJA-001 §7.2 dibatalkan.** Status untuk pengaju diturunkan dari `kategori` ditambah penanda kolom masuk pintu | Dua kolom yang menjelaskan hal yang sama akan berselisih. `diajukan` = kartu masih di kolom masuk pintu; selebihnya petanya `akan`→*diterima*, `dikerjakan`→*dikerjakan*, `selesai`/`batal`→*selesai*. Satu kolom lebih sedikit untuk dijaga |
| **D-13** | **Satu entitas `kerja_cetakan` dengan `jadwal` opsional.** `jadwal` terisi → kartu berulang (KERJA-001 §6.8); `jadwal` kosong → paket tugas siap pakai yang dijalankan dengan tombol | Keduanya adalah "kartu baku yang dilahirkan". Memisahkannya menjadi dua tabel, dua layar, dan dua jalur uji — seperti yang dilakukan Timwok — tidak membeli apa pun |
| **D-14** | **Satu cetakan boleh berisi banyak kartu**, masing-masing dengan ceklis, label, penanggung jawab baku, dan tenggat relatif (offset hari dari tanggal jalan). Batas: **20 kartu per cetakan, 20 butir ceklis per kartu** (dikunci §16 nomor 3) | Inilah yang membedakan cetakan dari "salin kartu" (KERJA-001 §6.1). Panitia SPMB butuh lima belas kartu sekaligus, bukan satu |
| **D-15** | **Aksi massal dibatasi 100 kartu per permintaan** `DRAFT`, dijalankan dalam satu transaksi, dan tetap menulis riwayat per kartu | Batas melindungi Mi8 dari satu permintaan yang mengunci tabel. Riwayat per kartu tidak boleh dilewati: §6.9 adalah alasan modul ini bisa dipertanggungjawabkan |
| **D-16** | **Tampilan tersimpan milik orang, bukan ruang**, dan menyimpan **penyaring, bukan hasil**. Tidak bisa dibagikan di R2 `DRAFT` | Penyaring yang dibagikan menimbulkan pertanyaan izin (apa yang dilihat penerima bila ia tidak ikut salah satu ruang). Tunda sampai ada yang memintanya |
| **D-17** | **Pencarian lintas ruang dibuka**, dibatasi ruang yang diikuti, dengan paginasi dan batas hasil. Biaya indeksnya diukur sebelum dan sesudah (§13) | KERJA-001 §6.6 menahannya sampai biaya terukur. R1 sudah berjalan sebulan; sekarang bisa diukur |
| **D-18** | **Pengingat WhatsApp mengirim judul kartu, tenggat, dan tautan — tidak pernah uraian, komentar, atau lampiran.** Opt-out per orang di Pengaturan | WhatsApp bukan kanal yang kita kendalikan. Judul sudah cukup untuk menagih; isinya tetap di balik login |
| **D-19** | **Pengumuman memakai komposer yang sama dengan kartu dan komentar** (KERJA-001 §6.4), dan tunduk pada pembersih HTML yang sama | Satu komposer, satu pembersih, satu berkas uji. Tiga permukaan XSS menjadi satu |
| **D-20** | **Apresiasi satu tabel polimorfik** `{jenis_objek, objek_id}` dengan **penerima eksplisit**, dipasang sekaligus untuk kartu, komentar, lampiran, dan pengumuman | KERJA-001 §12.1. Menambahkannya belakangan ke empat jenis objek berarti empat kali kerja |
| **D-21** | **Permintaan ke ruang lain (§6.10) dan isian khusus bertipe dipindah ke KERJA-IMPL-003 (R2.1)** | Dua alasan. Pertama, KERJA-001 §11 nomor 4 mewajibkan spesifikasi yang menurunkan hak pengaju melewati satu putaran review keamanan independen — itu gerbang tersendiri dan tidak boleh menahan sembilan butir lain. Kedua, isian khusus bertipe adalah fondasi yang benar untuk "uraian baku" pintu (§6.10 nomor 1), jadi keduanya satu paket |
| **D-22** | **Sasaran/objektif lintas ruang masuk R3, bukan R2** (dikunci §16 nomor 2) | Timwok memakainya untuk mengikat tugas lintas grup jadi satu objektif; padanannya di sini adalah program kerja tahunan per unit. Nilainya baru terasa setelah papan terisi setahun, dan R2 sudah penuh |

## 3. Arsitektur

Tidak ada perubahan bentuk dari R1: aplikasi `kerja` di dalam proses SQ Hub API, tabel berawalan `kerja_`, rute `/api/kerja/*` dan `/api/admin/kerja/*`, tanpa proses baru di Mi8 (ADR-0011, ADR-0014 D6).

Dua penambahan pada proses yang sudah ada:

| Bagian | Perubahan |
| --- | --- |
| Pekerjaan harian (`KERJA_DIRECTORY_SYNC_HOUR`, R1 §18) | Ditambah satu langkah: **menjalankan cetakan berjadwal yang jatuh tempo** (§6.3). Tidak ada timer kedua |
| Worker pengingat (R1 §18) | Ditambah jalur keluar kedua lewat port `WhatsAppSender` (§7). Penanda anti-kirim-ulang tetap satu set per kartu; jalur WA tidak menambah penanda |

### 3.1 Struktur kode

Menambah pada `apps/api/src/modules/kerja/`:

```text
cetakan.ts      cetakan, item kartu, penjadwalan, jalankan manual
massal.ts       aksi massal pada kumpulan kartu
tampilan.ts     tampilan tersimpan
pengumuman.ts   pengumuman ruang + penanda terbaca
apresiasi.ts    apresiasi polimorfik
wa.ts           port WhatsAppSender + adapter log/kirim
```

`cari.ts` diperluas untuk lintas ruang. `papan.ts` menerima `kategori`. Tidak ada berkas baru di `apps/web/src/kerja/` selain layar; shell dan router tetap.

## 4. Data

Skema R2 dikirim **per fitur, satu migration per berkas**, bukan satu `0030` raksasa: runner (`migrate.ts`) mengunci berkas yang sudah jalan lewat checksum, jadi satu berkas per fitur mencegah tabrakan antar pekerjaan R2 yang berjalan paralel. Butir "kategori kolom" memakai **`0030_kerja_kolom_kategori.sql`** (nomor berikutnya setelah `0029_oidc_transaction_step_up.sql`); tabel baru §4.2 dan `kerja_kartu.diperbarui_oleh` menyusul di migration masing-masing bersama kodenya (`0031_kerja_kartu_diperbarui_oleh.sql`, `0032_kerja_cetakan.sql`, `0033_kerja_pengumuman.sql`, `0034_kerja_apresiasi.sql`, `0035_kerja_tampilan.sql`). Daftar di bawah tetap acuan skema R2 utuh.

### 4.1 Perubahan tabel yang sudah ada

| Tabel | Perubahan |
| --- | --- |
| `kerja_kolom` | `+ kategori text NOT NULL DEFAULT 'akan' CHECK (kategori IN ('akan','dikerjakan','selesai','batal'))` dan `+ kategori_ditinjau boolean NOT NULL DEFAULT false` — menandai kolom yang sudah ditinjau PJ, penggerak bilah §4.3. Kolom `menandai_selesai` **dipertahankan sampai cutover selesai**, lalu dibuang di migration berikutnya (§4.4) |
| `kerja_kartu` | `+ diperbarui_oleh text NULL` — aksi massal perlu tahu aktor terakhir tanpa membaca riwayat |
| `kerja_pengingat` | `+ wa_opt_out` tidak ditambahkan di sini; opt-out ada pada orang, bukan kartu (§4.2 `kerja_preferensi`) |

### 4.2 Tabel baru

| Tabel | Isi |
| --- | --- |
| `kerja_cetakan` | `ruang_id`, `nama`, `jadwal` (jsonb, nullable — `{jenis: harian/mingguan/bulanan/tahunan, hari?, tanggal?, bulan?, sejak}`; `sejak` diisi server, lihat §6.3), `lahir_h_minus` (integer, default 0), `aktif`, `terakhir_jalan_pada`, `dibuat_oleh`, `dibuat_pada`, `diperbarui_pada` |
| `kerja_cetakan_kartu` | `cetakan_id`, `urutan`, `papan_id`, `kolom_id`, `judul`, `uraian`, `uraian_teks`, `tenggat_offset_hari` (nullable), `mulai_offset_hari` (nullable) |
| `kerja_cetakan_kartu_orang` | `cetakan_kartu_id`, `person_id` |
| `kerja_cetakan_kartu_label` | `cetakan_kartu_id`, `label_id` |
| `kerja_cetakan_ceklis` | `cetakan_kartu_id`, `urutan`, `nama`, `butir` (jsonb: daftar `{nama, offset_hari}`) |
| `kerja_cetakan_jalan` | `cetakan_id`, `dijalankan_pada`, `oleh`, `periode` (text, kunci idempotensi: tanggal periode `YYYY-MM-DD` untuk tugas berulang, `manual:<uuid>` untuk paket tugas), `kartu_dibuat` (integer) |
| `kerja_tampilan` | `person_id`, `lingkup` (`tugas-saya`/`ruang`), `ruang_id` (nullable), `nama`, `penyaring` (jsonb), `urutan`. Rinciannya di §21 |
| `kerja_pengumuman` | `ruang_id`, `penulis`, `isi`, `isi_teks`, `kirim_wa` (boolean, diisi penulis sejak §7 dikerjakan), `dibuat_pada`. Rincian di §19.1 |
| `kerja_terbaca` | `jenis_objek` (`kartu`/`pengumuman`), `objek_id`, `person_id`, `pada` — **belum ada di `0019`** meski tercatat di KERJA-001 §7.1. Satu baris per pembaca dan objek (kunci utama ketiganya); rincian di §19.2 |
| `kerja_apresiasi` | `jenis_objek` (`kartu`/`komentar`/`lampiran`/`pengumuman`), `objek_id`, `pemberi`, `penerima`, `jenis_fitur` (`papan`/`berkas`/`pengumuman`), `pada`. Satu baris per pemberi, objek, dan penerima; rincian di §20 |
| `kerja_preferensi` | `person_id`, `wa_pengingat` (boolean, default true), `wa_penugasan` (boolean, default true), `diperbarui_pada` |

Aturan lintas tabel KERJA-001 §7.3 tetap berlaku seluruhnya: tidak ada tabel pengguna, setiap tabel membawa rujukan ruang langsung atau lewat induknya, tidak ada hapus keras untuk kartu dan komentar.

Dua tabel yang **tidak** membawa rujukan ruang dan karena itu perlu disebut eksplisit: `kerja_tampilan` dan `kerja_preferensi` menyaring dengan `person_id = subjek`. Keduanya tidak memuat isi kartu, hanya penyaring dan sakelar, jadi tidak membuka jalan baca lintas ruang.

### 4.3 Pemindahan `menandai_selesai` → `kategori`

Menebak arti kolom dari namanya akan salah diam-diam, dan kolom yang salah kategori membuat kartu tertutup sendiri saat digeser. Jadi pemetaannya sempit dan sisanya konservatif:

| Keadaan di `0019` | `kategori` setelah migration |
| --- | --- |
| `menandai_selesai = true` | `selesai` |
| `nama = 'Sedang dikerjakan'` (kolom bawaan yang dibuat sistem, R1 §18) | `dikerjakan` |
| selebihnya | `akan` |

Penanggung jawab ruang membetulkan sisanya di **Pengaturan ruang → Kolom**, dan layar itu menampilkan satu bilah pemberitahuan sampai semua kolom ruangnya pernah ditinjau sekali. Pada 13 ruang dengan tiga sampai lima kolom, ini pekerjaan satu sore, dan hasilnya benar.

### 4.4 Kapan `menandai_selesai` dibuang

Tidak di migration ini. `0030` menambah `kategori` dan mengisinya; kode membaca `kategori` dan **menulis keduanya** selama satu rilis, supaya rollback ke build sebelumnya tidak membuat kolom "Selesai" berhenti menutup kartu. Migration berikutnya membuang kolom lama setelah build R2 berjalan stabil seminggu. Ini mengikuti aturan recovery plan di AGENTS.md §11.

## 5. Kategori kolom

### 5.1 Arti dan akibat

| Kategori | Arti | Akibat saat kartu masuk |
| --- | --- | --- |
| `akan` | belum dikerjakan | kartu yang sebelumnya tertutup **dibuka kembali** |
| `dikerjakan` | sedang berjalan | kartu yang sebelumnya tertutup **dibuka kembali** |
| `selesai` | selesai | kartu ditutup dengan `selesai_jenis = 'tuntas'` bila belum tertutup |
| `batal` | dihentikan | kartu ditutup dengan `selesai_jenis = 'batal'` bila belum tertutup |

Kartu yang sudah ditutup dengan `ditunda` lewat panel kartu **tidak** diubah jenisnya oleh pemindahan ke kolom `selesai`; jenis yang dipilih manusia menang atas jenis yang disimpulkan kolom. Setiap perubahan tetap masuk `kerja_riwayat` dengan aktor dan waktu.

### 5.2 Batas

- Satu papan boleh punya beberapa kolom berkategori sama. Kategori adalah arti, bukan identitas.
- Papan tanpa kolom berkategori `selesai` ditolak saat kolom terakhir berkategori `selesai` diubah atau diarsipkan: tanpa itu kartu tidak punya tempat berakhir.
- Kategori tidak membatasi geser: kartu boleh pindah dari `selesai` kembali ke `akan`, dan itulah yang membuka kembali kartu.
- **Tidak ada batas WIP di R2** (dikunci §16 nomor 5). Timwok punya, dan itu menarik, tetapi batas WIP berguna pada tim yang papannya sudah penuh. Papan kita baru sebulan. Tinjau ulang setelah R2 dipakai.

## 6. Cetakan

### 6.1 Dua wajah, satu entitas

| | `jadwal` terisi | `jadwal` kosong |
| --- | --- | --- |
| Nama di layar | **Tugas berulang** | **Paket tugas** |
| Dijalankan oleh | pekerjaan harian | tombol *Jalankan sekarang* |
| Contoh | laporan bulanan unit, penutupan kas, pelaporan ke dinas | persiapan gelombang SPMB, berkas akreditasi, serah terima jabatan |

Keduanya memakai layar, tabel, dan jalur pembuatan kartu yang sama. Yang berbeda hanya pemicunya.

### 6.2 Isi cetakan

Satu cetakan membawa satu sampai dua puluh kartu (D-14). Tiap kartu membawa papan dan kolom tujuan, judul, uraian, label, penanggung jawab baku, dan **offset hari** untuk mulai dan tenggat.

Offset dihitung dari **tanggal jalan**, bukan dari tanggal cetakan dibuat. Untuk tugas berulang, tanggal jalan adalah tanggal periode; untuk paket tugas, tanggal jalan adalah hari tombol ditekan. Offset negatif diizinkan supaya kartu persiapan bisa jatuh tempo sebelum kartu utamanya.

Penanggung jawab baku yang sudah tidak menjadi anggota ruang pada saat cetakan berjalan **dilewati, bukan menggagalkan pembuatan kartu**, dan kartunya lahir tanpa penanggung jawab sehingga muncul di layar "yatim" penanggung jawab ruang — jalur yang sudah ada sejak R1.

> **Sejak [KERJA-IMPL-005](KERJA-IMPL-005-paket-tugas-berperan.md) §5:** pada paket tugas yang dijalankan dengan tombol, kartu itu jatuh ke orang yang menjalankannya dengan alasan tercatat. Tugas berulang tetap melahirkan kartu tanpa penanggung jawab. Kartu baku juga bisa menunjuk peran (jabatan, pimpinan unit, atasan, orang yang bersangkutan), dan offset paket tugas bisa dihitung dari tanggal acuan yang dipilih.

Tiga catatan implementasi:

- **Jam bawaan** `DRAFT`: offset hanya menyimpan hari, jadi tenggat kartu dan butir ceklis yang lahir jatuh pada **16.00 WIB** dan mulai pada **08.00 WIB** hari itu. Jamnya bisa diubah di kartu setelah lahir.
- **Kolom tujuan yang sudah dihapus atau kini berkategori `selesai`/`batal`** diganti kolom terbuka pertama papan itu, supaya kartu tetap lahir. Penyunting cetakan menandai kartu yang kolomnya berubah. Bila papan itu sama sekali tidak punya kolom terbuka, jalan itu gagal seluruhnya (`kolom_selesai`) dan tidak ada kartu yang lahir setengah-setengah.
- **Tidak ada hapus cetakan.** Cetakan yang tidak dipakai lagi dinonaktifkan (`aktif = false`): tugas berulang berhenti lahir, paket tugas tidak bisa dijalankan, dan riwayat jalannya tetap ada.

### 6.3 Penjadwalan

- Jadwal: harian, mingguan (pilih hari), bulanan (pilih tanggal), atau tahunan (pilih tanggal dan bulan).
- Kartu lahir **H−n sebelum tenggat**, `n` diatur per cetakan (`lahir_h_minus`), sesuai KERJA-001 §6.8. `n` dibatasi di bawah jarak antarperiode jadwalnya — harian 0, mingguan paling banyak 6, bulanan 27, tahunan 60 — supaya tidak pernah ada dua periode satu cetakan yang sama-sama menunggu lahir. Di luar batas itu simpan ditolak (`lahir_terlalu_awal`).
- Bila kartu periode sebelumnya belum selesai, kartu baru **tetap lahir**. Periode lama tetap terbuka sebagai terlambat.
- **Idempotensi:** `kerja_cetakan_jalan.periode` unik per cetakan. Pekerjaan harian yang berjalan dua kali pada tanggal yang sama tidak melahirkan kartu dua kali — pola yang sama dengan penanda pengingat di R1.
- Tanggal 29–31 pada bulan yang lebih pendek jatuh pada **hari terakhir bulan itu**, tidak melompat ke bulan berikutnya.
- Cetakan di ruang yang diarsipkan atau ruang panitia yang sudah berakhir **tidak** berjalan.
- **Tugas berulang tidak dijalankan dengan tombol.** Tombol *Jalankan sekarang* hanya untuk paket tugas (§6.1).
- **`sejak`**: server mencatat tanggal jadwal mulai berlaku — saat cetakan dibuat, saat jadwalnya diubah, saat diaktifkan kembali, dan saat ruangnya dibuka kembali dari arsip. Periode yang bertanggal sebelum `sejak` tidak pernah lahir, supaya cetakan baru tidak langsung melahirkan kartu yang sudah terlambat.
- **Jatuh tempo saat disimpan**: tugas berulang yang periodenya sudah masuk H−n pada saat disimpan atau diaktifkan langsung melahirkan kartunya, tidak menunggu pekerjaan harian besok.
- **Jalan yang gagal dicoba lagi**: bila satu cetakan gagal lahir (transaksi gagal, atau papan tujuannya tidak punya kolom terbuka), tidak ada kartu yang lahir dan periodenya **tidak** dianggap sudah jalan. Setelah pekerjaan harian, server memeriksa ulang tiap sepuluh menit dan melahirkannya begitu penyebabnya hilang. Log hanya memuat id cetakan dan kode galat.
- **Periode terlewat** `DRAFT`: tiap jalan hanya melahirkan **periode terbaru** yang sudah jatuh tempo. Bila server mati lebih lama dari satu periode (misalnya tugas harian saat server mati tiga hari), periode di antaranya tidak dilahirkan belakangan; yang lahir hanya periode terakhir.

### 6.4 Membuat cetakan dari kartu yang sudah ada

Dari aksi massal: pilih beberapa kartu, lalu *Jadikan paket tugas*. Judul, uraian, label, penanggung jawab, dan ceklis ikut; tenggat diubah menjadi offset relatif terhadap kartu yang tenggatnya paling awal. Lampiran **tidak** ikut.

Rinciannya:

- Karena ini membuat cetakan, tombolnya hanya untuk **penanggung jawab ruang** (§9), dan paketnya milik ruang kartu-kartu itu. Kartu terpilih dari ruang lain dilewati dan dilaporkan jumlahnya (§10 nomor 2).
- Tanggal mulai kartu dan tenggat butir ceklis ikut menjadi offset terhadap tanggal dasar yang sama. Kartu tanpa tenggat lahir tanpa tenggat dan tanpa tanggal mulai.
- Kartu yang sudah selesai berada di kolom berkategori `selesai`/`batal`; salinannya di paket ditujukan ke kolom terbuka pertama papan itu.
- Komentar, riwayat, status selesai kartu, dan centang butir ceklis tidak ikut. Penanggung jawab yang sudah bukan anggota ruang tidak ikut.

Ini jalan masuk termurah ke fitur cetakan: orang tidak perlu menyusun paket dari nol, cukup menandai pekerjaan yang baru saja selesai.

## 7. Pengingat dan pemberitahuan lewat Kirim SQ

### 7.1 Port dan adapter

Mengikuti bentuk yang sudah dipakai aplikasi lain: port `WhatsAppSender` dengan dua adapter.

| Adapter | Kapan |
| --- | --- |
| `log` | bawaan, development, dan saat `KERJA_WA_ENABLED=false` |
| `kirim` | memanggil Kirim SQ sebagai consumer `kerja` lewat kartu aplikasi (KIRIM-IMPL-003) |

**Nomor pengirimnya Nomor HCIS.** Keputusan owner 11 Desember 2026: kartu Kerja SQ memakai **Nomor HCIS** yang sudah aktif, sama seperti Karir SQ, Keluarga SQ, dan SPMB SQ — bukan nomor sendiri. Owner sempat meminta kartu baru pagi itu, lalu memilih nomor yang ada saat kartunya muncul, dan menegaskan pilihan itu.

Dua akibat yang perlu diketahui, bukan penolakan terhadap keputusannya:

- Pengingat tugas sampai kepada pegawai dari nomor yang sama dengan pesan kepegawaian. Bagi penerima keduanya satu suara.
- Kerja SQ **pemakai**, bukan pemilik nomor itu. Balasan pegawai masuk ke kotak **HCIS**, bukan ke Kerja SQ. Kerja SQ memang tidak membaca balasan (lihat paragraf berikutnya), jadi ini bukan fungsi yang hilang; yang bertambah adalah beban kotak masuk HCIS bila pegawai membalas pengingat.

Pindah ke nomor sendiri tetap terbuka kapan saja: lepas kartunya lebih dulu, lalu **Sambungkan nomor baru** — selama masih tertaut, tombol itu ditolak `kartu_sudah_tersambung`. Tidak ada data yang perlu dipindahkan selama `KERJA_WA_ENABLED` belum pernah hidup.

Di registry: `kerja-sq` dengan `whatsapp_capable=true` dan `machine_client_id` **`kerja`** — bukan pola `<app>-api` yang dipakai aplikasi lain, karena Kerja SQ berjalan di dalam proses Hub dan tidak punya klien mesin Keycloak; nilainya harus sama dengan `KERJA_WA_CONSUMER`, yang bawaannya `kerja`.

Kerja SQ **tidak** menyimpan kredensial WhatsApp, tidak memilih nomor pengirim, dan tidak membaca balasan. Nomor penerima diambil dari Organization Directory saat kirim dan tidak pernah disimpan di tabel `kerja_`.

**Nomornya datang dari Organization Directory.** Keputusan owner 10 Desember 2026: HCIS tetap pemilik nomor dan menerbitkannya lewat kontrak Directory, bukan tiap orang mengisi nomornya sendiri di Kerja SQ. Alasan yang dipilih owner: satu sumber, dan orang yang ganti nomor cukup mengubahnya sekali. Larangan §10 nomor 4 (nomor tidak disimpan di tabel `kerja_`) **tetap berlaku**.

Bentuknya di kontrak: `organizationDirectoryPersonSchema` memperoleh satu medan tambahan.

| | |
| --- | --- |
| Medan | `whatsappNumber` |
| Bentuk di kontrak | **tidak dikunci.** Sekadar teks, maksimal 40 karakter |
| Bentuk yang dipakai | E.164 Indonesia, `^\+62\d{9,12}$`, diperiksa di `nomorDariDirectory`, bukan di kontrak |
| Boleh kosong | ya — `null` dan tidak ada sama sekali berarti sama: tidak ada nomor, tidak ada pesan |
| Wajib ada? | **tidak.** Skema itu `strict`; medan wajib akan menolak setiap snapshot HCIS yang belum memuatnya dan menghentikan seluruh sinkronisasi Direktori, bukan hanya nomornya |
| Versi skema | tetap `hcis-organization-directory.v1`: tambahan opsional, pembaca lama tidak melihat perubahan |

**Kenapa bentuknya tidak dikunci di kontrak.** Medan yang gagal di skema itu menolak **seluruh** snapshot, bukan satu orang. Satu pegawai bernomor luar negeri, atau HCIS memancarkan `08…` sekali saja, akan menghentikan Direktori untuk setiap aplikasi — fakta organisasi ikut berhenti segar. Pemeriksaan bentuknya karena itu ada di pemakai: nomor yang tidak terbaca membuat satu orang kehilangan satu pesan, ukuran kegagalan yang benar.

Urutan rilisnya: **Hub menerima medannya lebih dulu**, HCIS memancarkannya kemudian, di belakang sakelar `HCIS_DIRECTORY_PUBLISH_WHATSAPP` yang bawaannya mati. Terbalik urutannya, production kehilangan sinkronisasi Direktori sepenuhnya.

`nomorDariDirectory` membangun buku alamat dari proyeksi Directory saat kirim, bukan sekali saat start, sehingga nomor yang diterbitkan HCIS hari ini dipakai hari ini. **Hanya orang yang `aktif` punya alamat.** Itu kunci kedua untuk satu keadaan saja: snapshot yang sudah menandai orangnya non-aktif tapi masih membawa nomornya. Ia **tidak** melindungi dari proyeksi yang basi — `aktif` dan nomor datang dari snapshot yang sama, jadi sinkronisasi HCIS→Hub yang mati membuat Kerja SQ terus memakai keduanya seperti terakhir diketahui. Yang menjaga keadaan itu adalah pemantauan kesegaran Directory (HUB-IMPL-018 §11), bukan medan ini. `DRAFT`

Directory yang tidak terbaca sama sekali saat kirim dicatat sebagai `kerja.wa.directory_mati`, supaya WhatsApp yang diam tidak terbaca operator sebagai WhatsApp yang bekerja (AGENTS.md §11).

Nomor itu data pribadi. Ia dibaca saat kirim dan **tidak pernah masuk ke jawaban API mana pun**, termasuk API baca mesin Organization Directory sendiri: `/people`, `/people/:id`, dan `/people/by-identity` membuangnya sebelum menjawab (HUB-IMPL-018, pengecualian `whatsappNumber`), dan ada uji yang gagal bila penyaring itu dilepas. Rute Kerja SQ menyusun literalnya sendiri (`{id, nama, unit}`), jadi tidak satu pun membawa medan ini. Di log ia tidak pernah muncul — adapter `log` hanya menulis `{ref, panjang}`.

`GET /context` menerbitkan `waTersedia`: benar hanya bila `KERJA_WA_ENABLED` hidup **dan** ada sedikitnya satu nomor terpakai di Directory. Medan itu sengaja menjawab untuk seluruh yayasan, bukan per ruang: artinya "pengirimannya hidup", bukan "semua orang di ruang ini punya nomor". Akibatnya pj sebuah ruang yang seluruh anggotanya tanpa nomor tetap melihat sakelar `kirim_wa`, dan pengumumannya tercatat terkirim walau tidak ada yang keluar. Dibiarkan begitu di R2; kalau nanti mengganggu, jawabannya per ruang. `DRAFT`

Satu hal yang perlu diputuskan saat cutover, bukan sekarang: `PREFERENSI_BAKU` menyalakan kedua sakelar. Karena `waTersedia` selama ini selalu `false`, belum ada seorang pun yang pernah bisa mengatur preferensinya, jadi pada hari `KERJA_WA_ENABLED` dinyalakan seluruh pegawai langsung menerima pesan kerja di nomor pribadinya. Itu keputusan §4.2 yang baru terasa nyata sekarang dan layak dikonfirmasi owner sebelum sakelarnya hidup. `DRAFT`

Yang sudah berjalan: sakelar per pengumuman, Preferensi saya, pemilihan adapter, penyusunan pesan, aturan kegagalan, dan ketiga templat §7.2 — semuanya diuji.

### 7.2 Apa yang dikirim

| Kejadian | Isi pesan | Sakelar §4.2 |
| --- | --- | --- |
| Pengingat tenggat H−1 hari dan H−1 jam | judul kartu, tenggat dalam WIB, tautan ke kartu | `wa_pengingat` |
| Kartu ditugaskan ke seseorang di pop-up kartu | judul kartu, nama ruang, siapa yang menugaskan, tautan | `wa_penugasan` |
| Pengumuman ruang dengan `kirim_wa` | judul ruang, baris pertama pengumuman (maks 200 karakter), tautan | `wa_pengingat` |

Pengingat **mulai** (H−1 hari dan H−1 jam) tidak dikirim ke WhatsApp: waktu mulai adalah rencana, bukan tagihan. Sebutan (`@`) juga tidak — hanya penugasan. `DRAFT`

Tiga jalur penugasan lain tetap **hanya di dalam aplikasi**, dan ini disengaja: **Tugaskan massal** (§11) dan **paket tugas / tugas berulang** (KERJA-IMPL-005) menugaskan banyak kartu sekaligus, jadi satu WhatsApp per kartu akan membanjiri orangnya alih-alih memberi tahu; **butir ceklis** bukan kartu, dan §7.2 menyebut kartu. Ketiganya tetap memunculkan pemberitahuan di Kerja SQ seperti biasa. `DRAFT`

Sakelar pengumuman ikut `wa_pengingat` karena ia ruang yang memberi tahu, bukan tugas yang ditagihkan. `DRAFT`

Tidak pernah: uraian kartu, isi komentar, nama lampiran, atau isi kartu lain. D-18.

### 7.3 Kegagalan

Kegagalan kirim WA **tidak** menggagalkan pengingat in-app dan tidak menutup penanda anti-kirim-ulang kartu. Karena itu WhatsApp dikirim **sesudah transaksi commit**, bukan di dalamnya: pengingat yang sudah tertulis tetap tertulis, penugasan yang sudah tercatat tetap tercatat, dan penyusun pesan menelan galatnya sendiri sehingga tidak ada jalan bagi WhatsApp untuk membatalkan apa pun.

Setiap pesan membawa kunci idempoten yang menamai **satu kejadian untuk satu orang**, karena Kirim SQ menolak kunci yang sama dipakai dua kali:

| Kejadian | Kunci |
| --- | --- |
| Pengingat tenggat | `<penanda>:<kartu>:<orang>:<tenggat>` |
| Penugasan | `notifikasi:<id notifikasi>` |
| Pengumuman | `pengumuman:<pengumuman>:<orang>` |

Kunci yang hanya menamai kartu akan membuat orang kedua pada kartu yang sama ditolak sebagai kiriman ulang. Tenggat ikut masuk kunci pengingat karena memindahkan tenggat membuka kembali penanda kartu, dan pengingat berikutnya adalah pesan baru, bukan ulangan. Penugasan memakai id notifikasinya sendiri — yang memang dibuat baru setiap kali — supaya menugaskan orang yang sama untuk kedua kalinya tetap satu pesan baru. Dengan itu, worker yang berjalan dua kali tidak mengirim dua kali, dan dua pengumuman di satu ruang tetap dua pesan.

Satu kali kirim dibatasi `PER_KIRIM` (500) pesan dan dicatat bila terlampaui; R2 tidak punya antrean, jadi batas ini menjaga satu permintaan tidak menahan ratusan panggilan. Kirim SQ yang sedang tidak tersedia dicatat sekali per jalan worker, bukan sekali per kartu, supaya log tidak banjir. Tidak ada antrean coba-ulang di R2: pengingat yang terlewat adalah kehilangan satu pesan, bukan kehilangan data, dan antrean adalah proses baru yang ADR-0011 larang.

## 8. Layar

| Layar | Perubahan R2 |
| --- | --- |
| **Tugas Saya** | Bilah tampilan tersimpan di atas daftar (§21): satu ubin per tampilan dalam urutan pemiliknya, ubin yang penyaringnya sedang dipakai ditandai `aria-pressed`, ditambah **Simpan tampilan** dan **Atur**; pilih-banyak dengan bilah aksi massal; penyaring status memakai kategori kolom |
| **Papan** | Bilah tampilan tersimpan ruang di atas penyaring papan (§21); tombol pindah tampilan **Papan / Kalender**; pilih-banyak; kolom menampilkan penanda kategori: titik berwarna pada setiap kolom, ditambah lencana teks hanya bila nama kolom belum menyebut kategorinya (kolom "Selesai" tidak diberi lencana "Selesai"); judul kartu yang tuntas atau batal dicoret |
| **Kalender** (`/papan/:id/kalender`) | Baru. Tampilan kedua dari papan yang sama: bulan dan minggu di layar lebar, agenda per hari di ponsel; daftar samping "Belum bertanggal"; sakelar "Tampilkan yang selesai"; penyaring label dan penanggung jawab yang sama dengan papan; geser kartu ke tanggal lain mengubah tenggat (KERJA-001 §6.11). Aturannya di §22 |
| **Kartu** | Baris "Dibaca oleh" (avatar pembaca; nama dan waktu dibuka dengan satu tombol) dan tombol apresiasi: di bagian "Apresiasi" untuk kartunya (dengan nama penerimanya), di bawah tiap komentar, dan sebagai ikon dengan jumlah di baris tiap lampiran. Tombol yang sama tampil di tiap pengumuman dan di daftar Berkas ruang. Tombol tidak digambar bila tidak ada yang bisa dilakukan dan tidak ada yang bisa ditunjukkan (§20.2); orang yang tidak boleh memberi melihat jumlah dan nama pemberinya saja. Tetap pop-up, tidak menggeser halaman di belakangnya |
| **Pengumuman ruang** (`/ruang/:id/pengumuman`) | Baru. Daftar pengumuman dengan tanda "Baru" dan "Dibaca n dari m"; komposer untuk penanggung jawab ruang dan daftar pembaca dibuka sebagai pop-up (`?tulis=1`, `?dibaca=<id>`). Kepala papan menautkan ke sini dengan jumlah yang belum dibaca, dan kartu ruang di daftar Ruang menyebut "n pengumuman baru". Aturannya di §19 |
| **Pengaturan ruang → Kolom** | Baru. Nama, warna, urutan, dan **kategori** tiap kolom; bilah pemberitahuan §4.3 sampai ditinjau sekali |
| **Cetakan** (`/ruang/:id/cetakan`) | Baru. Halaman ruang, bukan bagian Pengaturan, karena anggota menjalankan paket tugas sedangkan Pengaturan hanya untuk penanggung jawab; dibuka dari kepala Papan (semua peran) dan dari Pengaturan ruang. Daftar paket tugas dan tugas berulang, tombol *Jalankan sekarang*. Satu cetakan terbuka sebagai pop-up (`?cetakan=<id>` atau `baru`): rincian, riwayat jalan, dan penyunting isi. Penyunting mengikuti UX-FLOW-001: daftar kartu baku dan formulir satu kartu tidak pernah tampil bersamaan, dan tidak ada yang tersimpan sebelum *Simpan cetakan* |
| **Pencarian** (`/ruang/:id/cari`) | Pilihan lingkup **Ruang ini / Semua ruang saya**, muncul hanya ketika sakelar §11 menyala; hasil bertambah dengan **Muat lagi**, bukan nomor halaman. Aturannya di §23 |
| **Preferensi saya** (`/preferensi`) | Baru, di navigasi utama. Dua sakelar: pengingat (termasuk pengumuman) dan penugasan lewat WhatsApp. Halaman menyebut dengan jelas bahwa pemberitahuan di dalam aplikasi tetap datang, dan tidak pernah menampilkan nomor siapa pun |

Dua aturan R1 tetap mengikat: setiap layar utama punya keadaan kosong yang menjelaskan langkah pertama, dan semuanya harus terpakai pada lebar ponsel.

## 9. Izin

Tidak ada peran baru. Pemetaan tindakan R2 ke peran ruang yang sudah ada:

| Tindakan | PJ ruang | Anggota | Peninjau |
| --- | --- | --- | --- |
| Mengubah kategori kolom | ✅ | ❌ | ❌ |
| Aksi massal pada kartu yang boleh ia ubah | ✅ | ✅ | ❌ |
| Membuat/menyunting cetakan | ✅ | ❌ | ❌ |
| Menjalankan paket tugas | ✅ | ✅ | ❌ |
| Menulis pengumuman | ✅ | ❌ | ❌ |
| Membaca pengumuman | ✅ | ✅ | ✅ |
| Memberi apresiasi | ✅ | ✅ | ❌ |
| Menggeser kartu di kalender | ✅ | ✅ | ❌ |
| Tampilan tersimpan miliknya sendiri | ✅ | ✅ | ✅ |

Aksi massal **tidak** memperluas kewenangan: tiap kartu diperiksa satu per satu dengan aturan yang sama seperti bila diubah sendiri-sendiri, dan kartu yang ditolak dilewati serta dilaporkan jumlahnya. Bukan anggota ruang tetap menerima 404, bukan 403.

## 10. Keamanan dan privasi

1. **Pencarian lintas ruang tidak boleh membocorkan keberadaan kartu.** Penyaring ruang dipasang di query, bukan disaring setelahnya, dan diuji dengan akun yang bukan anggota.
2. **Aksi massal tidak boleh menjadi jalan pintas izin.** Diuji dengan daftar id yang separuhnya milik ruang lain: yang bukan haknya dilewati diam-diam, jumlahnya dilaporkan, dan tidak satu pun berubah.
3. **Pengumuman tunduk pada pembersih HTML yang sama** dengan uraian dan komentar, dengan berkas uji sendiri (KERJA-001 §6.4).
4. **Nomor WhatsApp tidak pernah disimpan** di tabel `kerja_`; diambil dari Directory saat kirim.
5. **Isi pesan WA dibatasi daftar izin**, bukan daftar larangan (§7.2).
6. **Apresiasi tidak membuka objek.** Tombolnya hanya muncul pada objek yang sudah boleh dibaca; memberi apresiasi pada id di ruang lain menjawab 404.
7. **Pesan galat tidak pernah memuat isi kartu atau SQL**, sama seperti R1.

## 11. Konfigurasi (env SQ Hub API)

| Env | Bawaan | Arti |
| --- | --- | --- |
| `KERJA_WA_ENABLED` | `false` | Menyalakan adapter `kirim`; `false` memakai adapter `log`. Tidak ada gunanya dinyalakan sampai ada sumber nomor (§7.1) |
| `KERJA_WA_CONSUMER` | `kerja` | Nama consumer di Kirim SQ |
| `KERJA_CETAKAN_MAX_KARTU` | `20` | Batas kartu per cetakan (D-14) |
| `KERJA_MASSAL_MAX_KARTU` | `100` | Batas kartu per aksi massal (D-15) |
| `KERJA_CARI_LINTAS_ENABLED` | `false` | Sakelar pencarian lintas ruang, dinyalakan setelah gate §13 lulus |

Semua sakelar baru **bawaannya mati**, sama seperti `KERJA_ENABLED` di R1.

## 12. Uji

| Bidang | Yang diuji |
| --- | --- |
| Migration | `0030` jalan dua kali tanpa galat; pemetaan §4.3 benar untuk tiga keadaan; kolom lama masih ditulis (§4.4) |
| Kategori kolom | Geser ke `selesai` menutup `tuntas`; ke `batal` menutup `batal`; ke `akan`/`dikerjakan` membuka; `ditunda` tidak ditimpa; papan tanpa kolom `selesai` ditolak |
| Cetakan berjadwal | Lahir H−n; periode pendek (29–31 Feb) jatuh di hari terakhir; jalan dua kali pada tanggal sama tidak menggandakan; ruang terarsip dilewati; PJ baku yang bukan anggota lagi dilewati tanpa menggagalkan |
| Paket tugas | *Jalankan sekarang* membuat semua kartu dengan offset yang benar; *Jadikan paket tugas* dari kartu terpilih menurunkan offset relatif dengan benar |
| Aksi massal | Batas 100 ditegakkan; kartu di luar hak dilewati dan dilaporkan; riwayat tertulis per kartu; satu transaksi |
| Kalender | Kartu tenggat 23.30 WIB tampil pada tanggal WIB yang sama di kalender dan agenda ponsel; geser mengubah tenggat dan menulis riwayat; jam tenggat tidak ikut berubah; batang mulai–tenggat bergeser utuh; kartu tertutup tersembunyi sampai sakelarnya dinyalakan; peninjau tidak bisa menggeser |
| Pencarian lintas ruang | Tidak pernah menampilkan kartu dari ruang yang tidak diikuti; paginasi stabil |
| WhatsApp | Adapter `log` dipakai saat mati; kegagalan Kirim SQ tidak menggagalkan in-app dan tidak menutup penanda; opt-out dihormati; isi pesan hanya yang di §7.2 |
| Pengumuman | Pembersih HTML; penanda terbaca; peninjau bisa membaca, tidak bisa menulis |
| Apresiasi | Empat jenis objek; objek di ruang lain 404; penerima tercatat |
| Tampilan tersimpan | Hanya milik sendiri; penyaring tersimpan, bukan hasil; batas nama (`tampilan_nama_dipakai`), batas jumlah (`tampilan_penuh`), dan urutan seluruh daftar (`tampilan_berubah`) |

## 13. Gate Mi8

Sama bentuknya dengan gate R1 dan Kirim SQ, dua pengukuran, keduanya **sebelum** sakelar dinyalakan di production:

1. **RSS SQ Hub API sebelum dan sesudah R2 jalan sehari.** Angka pembanding: mengaktifkan Kirim SQ menaikkan RSS dari 93 ke 122 MiB. Ambang berhenti: kenaikan di atas **25 MiB** dari garis dasar R1 menahan `KERJA_CARI_LINTAS_ENABLED` tetap mati sampai sebabnya diketahui.
2. **Biaya pencarian lintas ruang.** `EXPLAIN ANALYZE` pada kueri lintas ruang dengan data production, dibandingkan dengan kueri dalam-satu-ruang. Ambang: p95 di bawah **400 ms** pada Mi8. Ini gerbang D-17 yang KERJA-001 §6.6 minta.

Disk tidak menjadi gate baru: R2 tidak menambah jalur lampiran.

## 14. Kriteria penerimaan R2

1. Tiap kolom papan punya kategori, dan memindahkan kartu ke kolom `selesai` menutupnya dengan jenis `tuntas` tanpa membuka panel kartu.
2. Penanggung jawab ruang bisa membetulkan kategori kolom, dan bilah pemberitahuan hilang setelah kolom ruangnya ditinjau sekali.
3. Memilih beberapa kartu lalu menugaskan, memindahkan, memberi label, menutup, atau mengarsipkan berhasil dalam satu langkah, dan riwayat tiap kartu mencatatnya.
4. Kartu yang bukan hak pemilih dilewati pada aksi massal, jumlahnya dilaporkan, dan tidak satu pun berubah.
5. Tugas berulang bulanan melahirkan kartu pada H−n yang diatur, tepat satu kali per periode, dibuktikan dengan pekerjaan harian yang dijalankan ulang.
6. Paket tugas yang dijalankan manual membuat seluruh kartunya dengan tenggat relatif yang benar.
7. Paket tugas bisa dibuat dari kartu yang sudah ada lewat aksi massal.
8. Papan bisa dilihat sebagai kalender; menggeser kartu mengubah tenggatnya dan tercatat di riwayat; peninjau tidak bisa menggeser.
9. Kartu yang tenggatnya dekat tengah malam WIB tampil pada tanggal yang sama di kalender layar lebar dan agenda ponsel.
10. Pengingat tenggat dan pemberitahuan penugasan sampai ke WhatsApp lewat Kirim SQ, berisi hanya judul, tenggat, dan tautan. Sisi Hub lengkap: kontrak Directory menerima `whatsappNumber`, dan uji integrasi menjalankan jalur sebenarnya dari proyeksi Directory sampai Kirim SQ. **Terbuka sampai HCIS memancarkan nomornya** dan sakelarnya dinyalakan (§7.1).
11. Orang yang mematikan WhatsApp di Preferensi berhenti menerimanya, dan tetap menerima pengingat in-app. **Terbuka bersama nomor 10**; penyaringannya sendiri sudah diuji.
12. Kirim SQ yang mati tidak menggagalkan pengingat in-app dan tidak membuat pengingat terkirim dua kali setelah pulih. **Terbuka bersama nomor 10**; perilaku gagal-diam dan kunci idempotennya sudah diuji.
13. Pengumuman ruang terbaca oleh anggota dan peninjau, hanya bisa ditulis penanggung jawab, dan HTML tempelan dibersihkan.
14. Penanda terbaca menunjukkan siapa sudah membuka kartu dan pengumuman.
15. Apresiasi bisa diberikan pada kartu, komentar, lampiran, dan pengumuman, dengan penerima tercatat.
16. Pencarian lintas ruang menemukan kartu dari seluruh ruang yang diikuti dan tidak pernah dari ruang lain, dengan p95 di bawah ambang §13.
17. Tampilan tersimpan mengembalikan penyaring yang sama setelah masuk dari perangkat lain.
18. Gate §13 lulus, dan `KERJA_CARI_LINTAS_ENABLED` baru dinyalakan setelahnya.

## 15. Langkah production

Mengikuti aturan rilis owner 2026-10-27 — rilis berjalan tanpa persetujuan terpisah, dengan syarat teknis yang tetap dijalankan:

1. Dry-run migration `0030` pada salinan basis data, periksa hasil pemetaan §4.3 untuk 13 ruang.
2. Backup `sq_hub_production` sebelum migration.
3. Rilis dengan seluruh sakelar baru **mati**. Verifikasi R1 tidak berubah perilakunya.
4. Nyalakan kategori kolom (tidak bersakelar — aktif begitu migration jalan), lalu minta penanggung jawab ruang meninjau kolomnya.
5. Ukur gate §13 setelah sehari.
6. Nyalakan `KERJA_CARI_LINTAS_ENABLED` setelah gate §13 lulus. `KERJA_WA_ENABLED` dilewati sampai HCIS memancarkan nomor lewat kontrak Directory (§7.1); sebelum itu ia tidak mengubah apa pun. Urutan rilisnya: Hub yang menerima `whatsappNumber` lebih dulu, baru HCIS menyalakan `HCIS_DIRECTORY_PUBLISH_WHATSAPP`.
7. Buang `menandai_selesai` di migration berikutnya setelah seminggu stabil (§4.4).

Jangan merilis pada jam 19 UTC (jam backup). Rollback: build sebelumnya tetap berjalan karena kode R2 menulis kedua kolom (§4.4); bila migration gagal, pulihkan dari backup langkah 2.

## 16. Keputusan Product Owner (2026-12-03)

Kelima pertanyaan diajukan beserta sarannya dan **seluruh saran diterima**. Keputusan di bawah mengikat; mengubahnya memerlukan keputusan baru, bukan penafsiran ulang dokumen ini.

| # | Keputusan | Akibatnya di dokumen ini |
| --- | --- | --- |
| 1 | **R2 dipecah**: sepuluh butir di sini, permintaan ke ruang lain + isian khusus bertipe ke KERJA-IMPL-003. §6.10 butuh review keamanan independen dan tidak boleh menahan butir lain | D-21, §1 |
| 2 | **Sasaran/objektif lintas ruang masuk R3**, bukan R2. Nilainya baru terasa setelah papan terisi setahun | D-22, KERJA-001 §14 nomor 14 |
| 3 | **Batas 20 kartu per cetakan** dan 20 butir ceklis per kartu. Bisa dinaikkan tanpa ubah skema bila terbukti kurang | D-14, `KERJA_CETAKAN_MAX_KARTU` |
| 4 | **Pengumuman ruang boleh dikirim ke WhatsApp**, dengan sakelar per pengumuman. Inilah alasan §12.2 menolak chat: orang tetap diberi tahu di tempat yang sudah mereka buka | §7.2, `kerja_pengumuman.kirim_wa` |
| 5 | **Tidak ada batas WIP per kolom di R2.** Tinjau ulang setelah R2 dipakai | §5.2 |

Yang **tetap** `DRAFT` dan boleh diubah tanpa keputusan baru, karena tidak menyentuh skema: D-15 (batas 100 kartu per aksi massal), D-16 (tampilan tersimpan tidak bisa dibagikan).

## 17. Yang ditolak dari Timwok, dan kenapa

| Fitur Timwok | Putusan | Alasan |
| --- | --- | --- |
| Chat tim (DM, grup, pesan suara, pin, presence) | **Ditolak** | KERJA-001 §12.2 sudah menjawabnya, dan Timwok justru memperkuat alasannya: ia memakai satu WebSocket hidup per pengguna untuk seluruh aplikasi. Di Mi8 itu persis beban memori yang ADR-0011 jaga |
| Pelanggaran bertingkat dengan nominal potongan | **Ditolak di Kerja SQ** | Timwok mencatat pelanggaran `ringan`…`fatal` dengan rupiah dan cron harian dari kartu lewat tenggat. Menarik, tetapi itu kebijakan HCM, bukan papan kerja. Tempatnya HCIS. Kerja SQ memasok faktanya (kartu lewat tenggat), bukan sanksinya |
| Kinerja anggota + leaderboard | **Ditolak di R2** | Angka kinerja dari papan yang baru sebulan akan salah dibaca sebagai penilaian. Ringkasan Yayasan di R3 sudah menyediakan angka pada tingkat unit, bukan orang |
| Asisten AI (chat, urai notulen jadi kartu, insight harian) | **Ditunda, bukan ditolak** | Mengurai notulen panjang menjadi beberapa kartu adalah kebutuhan nyata di sini dan bertetangga dengan Rapat SQ. Tetapi biayanya per pesan dan permukaan privasinya lebar. Keputusan tersendiri setelah R3, bukan sisipan R2 |
| Langganan, seat, kredit AI | **Tidak relevan** | Kerja SQ tidak dijual |
| Aplikasi ponsel | **Tidak di R2** | KERJA-001 §14 nomor 7 sudah menjawab: web responsif dulu |
| Batas WIP per kolom | **Ditunda** | §5.2 |
| Istilah entitas yang bisa diganti (`Yayasan`/`Perusahaan`/`Sekolah`) | **Tidak relevan** | Timwok menjual ke banyak organisasi. Kita punya satu |

Tabel ini menolak **fitur**. Rupa layar diatur tersendiri di [KERJA-DESIGN-001](../design/kerja-sq-wajah-sendiri.md), yang mencatat di mana tampilan Kerja SQ masih bertemu dengan Timwok dan langkah menjauhinya.

## 18. Dampak pada dokumen lain

- **KERJA-001:** revisi 7 — §6.7 (kategori kolom dan catatan "tidak ada field prioritas" tetap berlaku), §6.8 (cetakan berjadwal dan tanpa jadwal), §7.2 (tabel tahap berikutnya disesuaikan: `status_pengaju` dibatalkan, tabel R2 baru ditambahkan), §9 (tahapan R2 dipecah, R2.1 muncul), §14 (keputusan terbuka baru nomor 13–15).
- **`docs/specs/README.md`:** KERJA-IMPL-002 ditambahkan berstatus ACCEPTED.
- **KERJA-IMPL-003:** belum ditulis; berisi permintaan ke ruang lain (§6.10) dan isian khusus bertipe, wajib melewati review keamanan independen (KERJA-001 §11 nomor 4).
- **`docs/product/struktur-sq-suite.md`:** baris Kerja SQ diperbarui saat R2 benar-benar dirilis, bukan saat spesifikasi ini diterima.

## 19. Pengumuman dan penanda terbaca

Bagian ini merinci butir 7 dan 8 dari §1. Yang bertanda `DRAFT` adalah bawaan yang diambil saat implementasi dan belum diputuskan Product Owner.

### 19.1 Pengumuman ruang

- **Siapa:** hanya penanggung jawab ruang yang menulis, dan hanya di ruang yang tidak diarsipkan; semua peran ruang membaca (§9). Bukan anggota menerima 404.
- **Isi:** lewat komposer dan pembersih HTML yang sama dengan uraian kartu dan komentar (D-19), paling banyak 20.000 karakter. Pengumuman yang setelah dibersihkan tidak menyisakan teks yang terlihat ditolak (`pengumuman_kosong`); karakter tak terlihat tidak dihitung sebagai teks. Pembersihan bisa memanjangkan HTML (escape, atribut tautan); bila hasilnya melebihi 20.000 karakter, pengumuman ditolak (`pengumuman_terlalu_panjang`).
- **`@sebut`** ditampilkan untuk anggota ruang, tetapi tidak membuat pemberitahuan tersendiri: pengumuman memang untuk seluruh anggota. `DRAFT`
- **Tidak ada sunting dan tidak ada hapus** di R2. Koreksi ditulis sebagai pengumuman baru. Pengumuman adalah siaran yang sudah dibaca orang dan, nanti, sudah terkirim ke WhatsApp; mengubahnya diam-diam membuat penanda terbaca tidak lagi berarti. `DRAFT`
- **`kirim_wa`** diisi penulisnya, bawaannya `false`. Sakelarnya ada di pop-up tulis sejak §7 dikerjakan; apa yang terkirim dan siapa yang menerimanya diatur §7.2, bukan di sini.
- **Daftar** terbaru di atas, dua puluh per halaman, halaman berikutnya memakai id pengumuman terakhir sebagai kursor.
- **Tahu ada yang baru:** pengumuman tidak membuat baris `kerja_notifikasi` (tabel itu terikat pada kartu). Daftar ruang, rincian ruang, dan kepala papan membawa `pengumumanBaru`: berapa dari dua puluh pengumuman terbaru ruang itu yang belum dibaca orang tersebut. Hanya halaman pertama yang dihitung, supaya membuka layar Pengumuman selalu mengosongkan angkanya.

### 19.2 Penanda terbaca

- **Satu baris per pembaca dan objek.** `pada` adalah saat pertama kali dibuka dan tidak pernah diperbarui.
- **Dicatat lewat permintaan tulis yang eksplisit, bukan saat membaca.** `GET` daftar pengumuman dan `GET` rincian kartu tidak mengubah apa pun.
  - **Kartu:** panel kartu memanggil `POST /kartu/:id/terbaca` saat dibuka. Jawabannya adalah daftar pembaca, yang ditampilkan sebagai baris "Dibaca oleh".
  - **Pengumuman:** layar Pengumuman mengirim id pengumuman yang sedang ditampilkannya (`POST /pengumuman/terbaca`, paling banyak 50 id). Id di ruang yang bukan haknya, di ruang terarsip, atau yang tidak ada dilewati tanpa pesan (§10).
- **Penulis pengumuman** langsung tercatat sudah membaca.
- **Semua peran dicatat dan semua peran ruang melihat daftar pembaca**, termasuk peninjau. Pengaju di R2.1 tidak menerimanya (KERJA-001 §6.10).
- **Hanya anggota ruang saat ini yang ditampilkan dan dihitung.** Pembaca yang sudah keluar dari ruang tidak muncul; barisnya tetap ada dan muncul lagi bila ia kembali menjadi anggota. `DRAFT`
- **Pengumuman** menampilkan "Dibaca n dari m" (m = seluruh anggota ruang saat ini, semua peran) dan daftar *Sudah membaca* (dengan waktunya) serta *Belum membaca*.
- **Ruang terarsip beku:** penanda yang ada tetap tampil, tidak ada yang ditambahkan, dan `pengumumanBaru` bernilai nol. Kartu yang diarsipkan di ruang yang masih aktif tetap dicatat pembacanya.

## 20. Apresiasi

Bagian ini merinci butir 9 dari §1 (D-20, KERJA-001 §12.1). Yang bertanda `DRAFT` adalah bawaan yang diambil saat implementasi dan belum diputuskan Product Owner.

### 20.1 Memberi dan menarik

- **Empat jenis objek:** kartu, komentar (termasuk balasan), lampiran, dan pengumuman.
- **Siapa:** penanggung jawab ruang dan anggota memberi; peninjau hanya melihat (§9). Semua peran ruang melihat siapa yang memberi.
- **Satu orang memberi satu kali per objek.** Memberi lagi tidak mengubah apa pun. Pemberi boleh menariknya kembali, supaya salah tekan bisa dibatalkan. Menarik membutuhkan peran yang sama dengan memberi: pemberi yang kemudian menjadi peninjau atau keluar dari ruang tidak bisa menariknya. `DRAFT`
- **Klien hanya menyebut objeknya** (`PUT` dan `DELETE /apresiasi/:jenis/:id`); penerima ditentukan server (§20.2). Jawabannya adalah keadaan apresiasi objek itu: `jumlah` pemberi, `olehSaya`, `bisaSaya`, dan daftar `pemberi`.
- **Tampil di mana:** rincian kartu membawa `apresiasi` untuk kartu, tiap komentar dan balasan, dan tiap lampiran (kartu maupun butir ceklis); daftar pengumuman membawanya per pengumuman; daftar Berkas ruang per berkas.
- **Tidak ada pemberitahuan** untuk penerima di R2: `kerja_notifikasi` terikat pada kartu dan belum punya jenis ini. Penerima melihatnya saat membuka objeknya. `DRAFT`

### 20.2 Penerima

Apresiasi adalah pengakuan antar orang, jadi setiap baris menyebut penerimanya.

| Objek | Penerima |
| --- | --- |
| Kartu | Penanggung jawab kartu saat apresiasi diberikan. Kartu tanpa penanggung jawab: pembuat kartu |
| Komentar | Penulis komentar |
| Lampiran | Pengunggah |
| Pengumuman | Penulis |

- **Pemberi tidak pernah menjadi penerima.** Kartu dengan dua penanggung jawab menghasilkan dua baris bila diberi orang ketiga, dan satu baris bila diberi salah satu dari keduanya.
- **Pekerjaan sendiri** ditolak (`apresiasi_diri_sendiri`). Objek yang dibuat bukan oleh orang, misalnya oleh sistem, ditolak (`apresiasi_tanpa_penerima`). Dalam kedua keadaan itu `bisaSaya` bernilai `false`, sehingga layar tidak menawarkan tombolnya.
- **Penerima tidak ditulis ulang.** Bila kartu berpindah tangan sesudahnya, apresiasi yang sudah diberikan tetap milik penerima semula. `DRAFT`
- **`jenis_fitur`** mencatat fitur tempat objek itu berada: `papan` (kartu, komentar, lampiran kartu dan butir ceklis), `berkas` (lampiran ruang), `pengumuman`. Fitur berikutnya menambah nilai, bukan tabel. `DRAFT`

### 20.3 Batas

- **Tidak membuka objek** (§10 nomor 6): objek diselesaikan ke ruangnya lebih dulu. Bukan anggota ruang, id yang tidak ada, dan jenis yang tidak dikenal sama-sama menjawab 404. Komentar dan lampiran yang sudah dihapus juga 404; apresiasi yang sudah diberikan padanya tetap tersimpan tetapi tidak tampil lagi. `DRAFT`
- **Tulis yang tidak mengubah apa pun tidak menjawab seolah berhasil.** Bila ruang diarsipkan, peran pemberi turun, atau objeknya dihapus tepat sebelum penulisan, jawabannya adalah galat yang sebenarnya (409, 403, atau 404).
- **Ruang terarsip beku:** apresiasi yang ada tetap tampil, tidak ada yang ditambah atau ditarik (`ruang_diarsipkan`).
- **Kartu yang diarsipkan** di ruang aktif tetap bisa diberi apresiasi, sama seperti penanda terbacanya.
- **Pemberi yang sudah keluar dari ruang** tetap tampil sebagai pemberi, seperti namanya tetap tampil pada komentar yang ia tulis. `DRAFT`

## 21. Tampilan tersimpan

Bagian ini merinci butir 3 dari §1 (D-16). Yang bertanda `DRAFT` adalah bawaan yang diambil saat implementasi dan belum diputuskan Product Owner.

### 21.1 Menyimpan dan memakai

- **Milik orang, bukan ruang.** Setiap baca dan tulis menyaring dengan `person_id` pemanggil. Tampilan orang lain menjawab 404 yang sama dengan id yang tidak ada, juga bagi rekan seruang.
- **Dua tempat:** Tugas Saya (`GET` dan `POST /tampilan`) dan satu ruang (`GET` dan `POST /ruang/:id/tampilan`). Tampilan ruang berlaku untuk semua papan di ruang itu dan menyebut papan yang disaringnya.
- **Siapa:** semua peran ruang, termasuk peninjau (§9). Bukan anggota ruang mendapat 404, sama dengan ruang yang tidak ada.
- **Ruang terarsip tetap menerima** tampilan anggotanya: tampilan adalah milik orangnya dan tidak mengubah isi ruang. `DRAFT`
- **Mengubah:** `PATCH /tampilan/:id` mengganti nama, mengganti penyaring, atau keduanya. `DELETE /tampilan/:id` menghapus.
- **Yang disimpan adalah penyaring, bukan hasil.** Tidak ada id kartu dan tidak ada isi kartu di tabel ini. Layar membaca penyaringnya lalu meminta daftar seperti biasa, sehingga kartu yang muncul selalu kartu hari ini dan izinnya diperiksa saat itu (§14 nomor 17).

### 21.2 Isi penyaring

Penyaring hanya memuat apa yang ditawarkan layarnya. Kunci lain ditolak (`tidak_sah`).

| Tempat | Isi `penyaring` |
| --- | --- |
| Tugas Saya | `ruang` (opsional), `status` (`terbuka`, `selesai`, `semua`; bawaan `terbuka`) |
| Ruang | `papan` (wajib), `label` (opsional, label milik papan itu), `orang` (opsional, anggota ruang) |

- **Diperiksa saat disimpan:** ruang harus ruang yang diikuti penyimpan; papan harus papan ruang itu; label harus label papan itu; orang harus anggota ruang itu. Yang tidak memenuhi ditolak dengan `penyaring_tidak_tersedia`, dengan jawaban yang sama untuk id yang tidak ada dan id milik ruang lain, sehingga menyimpan tampilan tidak memberi tahu apa yang ada di tempat lain.
- **Penyaring yang kemudian usang** tidak dihapus dan tidak ditulis ulang. Bila ruangnya ditinggalkan, label dihapus, atau orangnya keluar dari ruang, daftar menandai tampilan itu `tersedia: false`. Pemiliknya menyimpannya ulang atau menghapusnya. `DRAFT`
- **Keluar dari ruang:** tampilan ruang itu tidak terjangkau lagi (404, seperti ruangnya) tetapi tetap tersimpan dan kembali bila orangnya masuk lagi. Pemiliknya tetap bisa menghapusnya lewat id. `DRAFT`

### 21.3 Batas

- **Nama** 1 sampai 60 huruf, dipakai satu kali per orang dan tempat tanpa membedakan huruf besar dan kecil (`tampilan_nama_dipakai`). Nama yang sama boleh dipakai di tempat lain. `DRAFT`
- **Paling banyak 20 tampilan** per orang dan tempat (`tampilan_penuh`); daftar membawa angkanya sebagai `batas`. `DRAFT`
- **Urutan** milik orangnya. Tampilan baru masuk paling akhir. `PUT /tampilan/urutan` dan `PUT /ruang/:id/tampilan/urutan` menerima seluruh daftar tempat itu dalam urutan barunya; daftar yang tidak lengkap, berlebih, atau memuat tampilan tempat lain ditolak dengan `tampilan_berubah`, supaya dua perangkat tidak saling menimpa diam-diam. Id milik orang lain juga `tampilan_berubah`, jawaban yang sama persis dengan id yang tidak ada, jadi urutan tidak menjadi cara menebak id. Daftar yang memuat id yang sama dua kali ditolak `tidak_sah`.
- **Tidak bisa dibagikan** di R2 (D-16).
- **Layar:** menyimpan dan mengatur dibuka sebagai pop-up (`?simpan-tampilan=1`, `?kelola-tampilan=1`), sehingga daftar di bawahnya tidak bergeser. Menyimpan boleh memakai nama baru atau menimpa penyaring tampilan yang sudah ada. Mengatur memuat ganti nama, naik-turun urutan, dan hapus, semuanya dengan tombol sehingga papan ketik menjangkau semuanya.

## 22. Tampilan kalender

Bagian ini merinci butir 4 dari §1 (KERJA-001 §6.11). Yang bertanda `DRAFT` adalah bawaan yang diambil saat implementasi dan belum diputuskan Product Owner.

### 22.1 Tampilan, bukan entitas

Kalender **tidak menambah tabel, rute API, atau migration**. Ia membaca `GET /papan/:id` yang sama dengan papan — kartu, kolom, label, anggota, peran — lalu menata kartunya menurut tenggat, dan menggesernya dengan `PATCH /kartu/:id` yang sudah ada.

Akibatnya izin kalender adalah izin papan, tanpa jalan baca baru yang perlu diuji ulang: bukan anggota ruang tetap 404, peninjau membaca tetapi tidak bisa menggeser (`PATCH` menuntut peran `kerja`, §9), dan ruang terarsip menolak tulis dengan `ruang_diarsipkan`.

Alamatnya `/papan/:id/kalender`, sebuah halaman, bukan parameter query, supaya tautan ke kalender bisa dibagikan dan tombol Back mengembalikan ke papan.

### 22.2 Penempatan kartu

| Kartu | Tempatnya |
| --- | --- |
| tenggat saja | pada tanggal WIB tenggatnya |
| mulai dan tenggat | batang yang membentang dari tanggal mulai sampai tanggal tenggat |
| mulai saja, atau tidak keduanya | daftar **Belum bertanggal** |

- **Tanggal yang dipakai adalah tanggal WIB**, bukan tanggal UTC. Kartu bertenggat 31 Desember 23.30 WIB tampil pada 31 Desember, bukan 1 Januari, baik di kisi maupun di agenda ponsel (KERJA-001 §13; §14 nomor 9).
- **Kartu yang sudah tertutup disembunyikan** (D-11), dengan sakelar *Tampilkan yang selesai* untuk memunculkannya. Yang dibaca adalah `selesaiJenis` kartu, bukan kategori kolomnya, sehingga kartu yang ditutup `ditunda` lewat panel kartu ikut tersembunyi. `DRAFT`
- **Penyaring label dan penanggung jawab sama dengan papan** (§6.11), dengan pilihan yang sama. Penyaring kalender tidak disimpan sebagai tampilan tersimpan di R2: §21.2 hanya mengenal penyaring papan. `DRAFT`
- Kartu terarsip tidak tampil, sama seperti di papan.

### 22.3 Menggeser

- Menggeser kartu ke tanggal lain **mengubah tenggatnya** lewat `PATCH /kartu/:id`. Riwayat kartu mencatatnya sebagai `ubah_tenggat` dengan aktor dan waktu (§6.9) — jalur yang sama persis dengan mengubah tenggat dari panel kartu, jadi tidak ada aksi riwayat baru.
- **Jam tenggat tidak berubah**, hanya tanggalnya: kartu bertenggat 23.30 yang digeser dua hari tetap bertenggat 23.30.
- **Kartu dari Belum bertanggal** yang digeser ke sebuah tanggal mendapat tenggat pukul **17.00 WIB**, jam yang sama dengan akhir hari kerja. `DRAFT`
- **Kartu yang punya mulai tetapi belum punya tenggat** juga berada di Belum bertanggal. Menggesernya menaruh **seluruh kartu** pada hari itu: mulai pindah ke hari itu pada jamnya sendiri, tenggat pukul 17.00 — atau pada jam mulai bila mulai lewat dari 17.00, agar tenggat tidak pernah mendahului mulai. `DRAFT`
- **Batang mulai–tenggat digeser utuh**: mulai ikut bergerak selisih hari yang sama sehingga rentangnya tetap. Ini berlaku juga ketika mulai dan tenggat jatuh pada hari yang sama; memindahkan tenggat saja akan memanjangkan kartu sehari itu atau mendorong mulai melewati tenggat, dan server menolaknya. Riwayat mencatat dua baris, `ubah_mulai` dan `ubah_tenggat`. `DRAFT`
- **Peninjau dan ruang terarsip tidak menggeser**: kartunya tidak bisa diangkat dan hari tidak menjadi sasaran jatuh.
- **Gagal menggeser mengembalikan kartu ke tanggal semula** dan menampilkan pesannya. Kalender memperlihatkan hasilnya lebih dulu lalu memuat ulang bila server menolak, cara yang sama dengan geser di papan.

### 22.4 Bentuk layar

- **Layar lebar:** kisi **Bulan** (pekan sebagai baris, Senin sampai Minggu) atau **Minggu** (tujuh kolom tinggi), dipilih dengan satu tombol segmen.
- **Ponsel:** **agenda per hari** — hanya hari yang berisi kartu, berurutan — karena kisi bulan tidak terbaca pada lebar ponsel (§6.11). Agenda memakai periode yang sama dengan kisi, jadi berpindah bulan berpindah di kedua bentuk.
- **Belum bertanggal** adalah daftar samping mulai 1024 px, dan bagian di bawah kisi atau agenda di bawah lebar itu.
- **Sel hari memakai nada abu wadah, kartu memakai permukaan terangkat**, supaya kartu tidak terbaca sebagai bagian dari selnya. Hari di luar periode lebih pudar.
- Hari ini ditandai, dan tombol **Hari ini** mengembalikan ke bulan berjalan.
- **Papan ketik menjangkau semuanya tanpa menggeser**: tiap kartu di kalender adalah tombol yang membuka pop-up kartu, dan tenggat diubah di sana dengan isian tanggal yang sudah ada. Kartu terbuka dengan klik, ketuk, Enter, atau Spasi, **juga bagi peninjau dan di ruang terarsip** — yang dibatasi peran hanyalah menggeser.
- Tombol pindah tampilan **Papan / Kalender** ada di kepala papan, pada kedua layar.


## 23. Pencarian lintas ruang

Bagian ini merinci butir 10 dari §1 (KERJA-001 §6.6, D-17). Yang bertanda `DRAFT` adalah bawaan yang diambil saat implementasi dan belum diputuskan Product Owner.

### 23.1 Lingkup

- **Dua lingkup, satu pencarian.** `GET /ruang/:id/cari` mencari di satu ruang seperti di R1; `GET /cari` mencari di **seluruh ruang yang pencarinya ikuti**. Penyaring, kata kunci, dan bentuk jawabannya sama.
- **Penyaring ruang dipasang di kueri, bukan sesudahnya** (§10 nomor 1): lingkup "semua" memakai `k.ruang_id IN (SELECT ruang_id FROM kerja_ruang_anggota WHERE person_id = …)` sebagai syarat pertama, dan subkueri yang sama membatasi pencarian isi komentar. Kartu di ruang yang tidak diikuti tidak pernah masuk ke rencana kueri, apalagi ke jawaban.
- **Tidak ada peran baru.** Semua peran ruang — termasuk peninjau — mencari di ruang yang mereka ikuti. Mencari tidak membuka apa pun yang tidak boleh dibaca.
- **Ruang terarsip ikut tercari**, karena isinya tetap boleh dibaca. Kartu yang diarsipkan tetap butuh `arsip=true` seperti di R1.

### 23.2 Halaman

- **Tiga puluh kartu per halaman** di kedua lingkup. `DRAFT`
- **Urutan**: `diperbarui_pada` menurun, dengan id sebagai pemutus seri, supaya dua kartu yang diperbarui pada saat yang sama tidak pernah bertukar tempat antar halaman.
- **Kursor, bukan nomor halaman.** Jawaban membawa `berikutnya`; halaman berikutnya meminta `kursor=<berikutnya>`. Kartu yang disunting orang lain di tengah penelusuran tidak menggeser baris di halaman berikutnya, dan tidak ada kartu yang muncul dua kali. Setiap kartu yang tidak disentuh siapa pun selama penelusuran pasti terlihat tepat sekali.
- **Kartu yang disunting di tengah penelusuran naik ke atas**, karena urutannya "terakhir diperbarui". Kalau ia sudah lewat dari halaman yang sedang dibaca, ia tidak muncul lagi di halaman berikutnya — ia ada di baris pertama pencarian yang baru, tempat pembaca memang mencarinya. Urutan yang beku di tengah penelusuran butuh potret hasil, dan itu tidak diminta §23. `DRAFT`
- **Kursor yang tidak kami terbitkan diperlakukan seperti tanpa kursor**: penelusuran mulai dari awal. Tidak ada galat, dan tidak ada yang bocor, karena kursor hanya memuat waktu dan id kartu yang sudah boleh dibaca pencarinya.

### 23.3 Layar

- **Tombol lingkup** *Ruang ini / Semua ruang saya* muncul hanya bila `GET /cari/lingkup` menjawab `{"lintas": true}` — layar tidak pernah menawarkan pencarian yang akan ditolak server.
- **Baris hasil menyebut nama ruang** hanya pada lingkup "semua"; pada satu ruang namanya sudah ada di kepala layar.
- **Penyaring penanggung jawab tidak ikut ke lingkup "semua"**, karena daftarnya adalah anggota satu ruang. `DRAFT`
- **Muat lagi** menambah hasil di bawah yang sudah tampil, bukan mengganti halaman. Ia meneruskan pencarian yang sedang tampil — lingkup dan penyaring yang dipakai saat Cari ditekan — bukan isi borang saat itu, yang bisa saja sudah diubah tanpa menekan Cari.

### 23.4 Sakelar

`KERJA_CARI_LINTAS_ENABLED` (§11) bawaannya mati dan baru dinyalakan setelah gate §13 lulus. Saat mati: `GET /cari` menjawab **409 `cari_lintas_mati`**, `GET /cari/lingkup` menjawab `{"lintas": false}`, dan pencarian satu ruang tetap berjalan seperti biasa.

Jawaban pencarian hanya memuat `items` dan `berikutnya`. Yang memberi tahu layar soal lingkup adalah `GET /cari/lingkup`, satu-satunya tempatnya, supaya tidak ada dua sumber yang bisa berselisih.

### 23.5 Catatan untuk gate §13

Indeks `kerja_kartu` yang ada tidak punya jalan terurut untuk `ORDER BY diperbarui_pada DESC, id DESC` di atas sekumpulan ruang, jadi kueri lintas ruang mengurutkan seluruh himpunan yang cocok. Ukur dulu dengan `EXPLAIN ANALYZE` pada data production saat gate dijalankan; bila p95 melewati 400 ms, tambahkan `kerja_kartu (ruang_id, diperbarui_pada DESC, id DESC)` lewat migration baru sebelum sakelarnya dinyalakan. Jangan menambahkan indeks itu lebih dulu tanpa angka. `DRAFT`

### 23.6 Pembacaan gate §13 di production

| Tanggal | Nomor 1 (RSS Hub API) | Nomor 2 (p95 lintas ruang) |
| --- | --- | --- |
| 2026-12-10 | 2 menit sesudah start: +8,5 MiB. **Tidak sah** — terlalu dini | belum diukur |
| 2026-12-11 | Sesudah R2 berjalan 12,1 jam: **86,9 MiB**, di bawah setiap angka R1 yang tercatat (96,5 MiB sebelum start, 125,3 MiB 20 detik sesudah start). Tidak ada garis dasar masuk akal yang membuat kenaikannya melewati +25 MiB. Pengukuran ulang R1 setelah sehari tidak pernah diambil, jadi bandingannya tetap kasar | belum bisa diukur: production baru punya 1 ruang, 1 kartu, 3 komentar |

Rilis `hub-47dd99cf-20261211` memulai ulang hitungan 24 jam; pembacaan penuh berikutnya 2026-12-12. `KERJA_CARI_LINTAS_ENABLED` tetap mati sampai itu.

## Riwayat

| Tanggal | Perubahan |
| --- | --- |
| 2026-12-03 | DRAFT pertama. Delapan butir R2 dari KERJA-001 §9 ditambah tiga butir dari bedah Timwok 1.0.0; permintaan ke ruang lain dan isian khusus dipindah ke KERJA-IMPL-003 |
| 2026-12-03 | ACCEPTED. Kelima pertanyaan §16 dijawab Product Owner, seluruh saran diterima; D-14 dan D-22 dikunci, §5.2 dikunci. Implementasi R2 di repository diizinkan |
| 2026-12-04 | Cetakan (API): §4.2 mencatat `sejak` dan bentuk `periode`; §6.2 jam bawaan `DRAFT`, kolom tujuan pengganti, nonaktif tanpa hapus; §6.3 `sejak`, lahir saat disimpan, periode terlewat `DRAFT`; §6.4 rincian *Jadikan paket tugas* |
| 2026-12-04 | Cetakan, hasil review independen: §6.2 papan tanpa kolom terbuka menggagalkan seluruh jalan; §6.3 batas `n` per jenis jadwal, `sejak` diatur ulang saat ruang dibuka kembali, jalan yang gagal dicoba lagi tiap sepuluh menit |
| 2026-12-04 | Cetakan (web): §8 layar Cetakan menjadi halaman ruang `/ruang/:id/cetakan` dengan pop-up per cetakan, bukan bagian Pengaturan ruang, supaya anggota bisa menjalankan paket tugas |
| 2026-12-04 | Pengumuman dan penanda terbaca (API): §19 baru (siapa menulis, tanpa sunting/hapus `DRAFT`, `kirim_wa` ditunda ke §7, `pengumumanBaru`, penanda dicatat lewat `POST` dan beku di ruang terarsip); §4.2 dan §8 merujuk ke sana |
| 2026-12-04 | Pengumuman, hasil review independen: §19.1 menyebut `pengumuman_terlalu_panjang` dan karakter tak terlihat; §19.2 kartu terarsip di ruang aktif tetap dicatat. Pembersih HTML membuang karakter NUL |
| 2026-12-04 | Pengumuman dan penanda terbaca (web): §8 menyebut alamat layar Pengumuman, pop-up tulis dan pembaca, tempat jumlah belum dibaca tampil, dan bentuk baris "Dibaca oleh" di kartu |
| 2026-12-04 | Apresiasi (API): §20 baru (satu kali per pemberi dan objek, boleh ditarik `DRAFT`; penerima ditentukan server dan tidak ditulis ulang; tanpa pemberitahuan `DRAFT`; ruang terarsip beku); §4.2 merujuk ke sana |
| 2026-12-04 | Apresiasi, hasil review independen: §20.1 menarik butuh peran yang sama dengan memberi, apresiasi juga tampil di Berkas ruang; §20.3 objek yang dihapus dan tulis yang tidak mengubah apa pun. Indeks per penerima ditunda sampai ada layar yang membacanya |
| 2026-12-04 | Apresiasi (web): §8 menyebut tempat tombol apresiasi tampil dan kapan ia tidak digambar |
| 2026-12-04 | Tampilan tersimpan (API): §21 baru (milik orang, dua tempat, isi penyaring per tempat dan pemeriksaannya saat disimpan, `tersedia`, batas nama dan 20 per tempat `DRAFT`, urutan seluruh daftar); §4.2 merujuk ke sana |
| 2026-12-04 | Tampilan tersimpan (web): §8 menyebut bentuk bilah di Tugas Saya dan papan; §21.3 menyebut pop-up simpan dan atur |
| 2026-12-04 | Tampilan kalender (web): §22 baru — kalender adalah tampilan kedua papan tanpa tabel, rute, atau migration baru; penempatan menurut tanggal WIB; jam tenggat tetap saat digeser; batang mulai–tenggat bergeser utuh; kartu tertutup tersembunyi. §8 dan §12 merujuk ke sana |
| 2026-12-04 | Tampilan kalender, hasil review independen: §22.3 kartu yang mulai dan tenggatnya satu hari tetap digeser utuh, dan kartu bermulai tanpa tenggat mendarat utuh pada hari yang dijatuhi; §22.4 Belum bertanggal menjadi daftar samping mulai 1024 px, kartu terbuka juga bagi peninjau, dan sel hari memakai nada abu wadah |
| 2026-12-10 | §6.2 diberi catatan ke KERJA-IMPL-005: penugasan menurut peran, tanggal acuan, dan kartu paket tugas yang tidak menemukan orang jatuh ke orang yang menjalankannya |
| 2026-12-10 | Pencarian lintas ruang: §23 baru (dua lingkup dengan penyaring ruang di dalam kueri, halaman 30 kartu berkursor `DRAFT`, tombol lingkup muncul hanya bila sakelar menyala, `cari_lintas_mati` saat mati); §8 merujuk ke sana |
| 2026-12-10 | Pencarian lintas ruang, hasil review independen: §23.2 kartu yang disunting di tengah penelusuran naik ke atas dan boleh tidak muncul lagi (jaminannya: tidak ganda, dan kartu yang tak disentuh pasti terlihat); §23.3 Muat lagi memakai penyaring saat Cari ditekan; §23.4 jawaban hanya `items` dan `berikutnya`; §23.5 catatan indeks untuk gate |
| 2026-12-10 | WhatsApp lewat Kirim SQ: §7.1 mencatat bahwa kontrak Directory belum memuat nomor telepon, jadi jalurnya terpasang dan diam sampai HCIS menerbitkannya (`DRAFT`); §7.2 menambah kolom sakelar dan menyatakan pengingat mulai serta sebutan tidak dikirim; §7.3 kirim sesudah commit dan kunci idempoten per kejadian; §8 Preferensi saya |
| 2026-12-10 | WhatsApp, hasil review independen: §7.1 `waTersedia` di `/context` menutup layar yang menawarkan kiriman mustahil; §7.2 pengumuman mengirim baris pertama saja (sebelumnya 200 karakter dari seluruh isi) dan tiga jalur penugasan lain dinyatakan hanya in-app; §7.3 tabel kunci idempoten per orang dan batas `PER_KIRIM`; §11 dan §15 langkah 6 menyesuaikan sakelar; §14 nomor 10–12 ditandai terbuka; §19.1 `kirim_wa` kini diterima |
| 2026-12-10 | Keputusan owner: nomor WhatsApp datang dari HCIS lewat kontrak Directory, bukan diisi sendiri di Kerja SQ. §7.1 ditulis ulang (`whatsappNumber` opsional, hanya orang aktif, tidak pernah masuk jawaban API); §14 nomor 10–12 dan §15 langkah 6 menyebut pemblokirnya yang baru: HCIS memancarkan nomornya |
| 2026-12-10 | Hasil review independen atas §7.1: API baca mesin Directory ternyata mengembalikan orang apa adanya, jadi nomor akan sampai ke setiap consumer — ketiga rutenya kini membuangnya, dengan uji yang gagal bila penyaringnya dilepas. Bentuk nomor dipindah dari kontrak bersama ke pemakai (medan gagal menolak seluruh snapshot). Klaim "melindungi dari proyeksi basi" dicabut karena keliru; Directory mati saat kirim kini dicatat; HUB-IMPL-018 ikut diperbarui sebagai pemilik kontraknya |
| 2026-12-11 | Keputusan owner: kartu Kerja SQ memakai **Nomor HCIS** yang sudah aktif, sama seperti Karir, Keluarga, dan SPMB. §7.1 mencatat pemakainya `kerja`, alasan namanya menyimpang dari pola `<app>-api`, dua akibatnya (satu suara dengan pesan kepegawaian; balasan masuk ke kotak HCIS), dan jalan pindah ke nomor sendiri bila nanti dikehendaki |
| 2026-12-11 | Jalur nomor hidup di production: Hub `hub-47dd99cf-20261211` menerima `whatsappNumber`, lalu `HCIS_DIRECTORY_PUBLISH_WHATSAPP=1`. Sinkronisasi `APPLIED`, 92 dari 96 pegawai aktif bernomor, semuanya berbentuk E.164 Indonesia; jumlah unit/posisi/orang tidak berubah. §15 langkah 6 bagian HCIS selesai; `KERJA_WA_ENABLED` tetap mati. §23.6 baru mencatat pembacaan gate §13 |
