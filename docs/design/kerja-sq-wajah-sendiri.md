# KERJA-DESIGN-001 — Kerja SQ: wajah sendiri

**Status:** `DRAFT`, kecuali D-1. Owner memutuskan pada 4 Desember 2026 bahwa **aksen kategori tugas dipakai** untuk Kerja SQ (§7 D-1). D-2 dan D-3 diambil sebagai asumsi `DRAFT` dan dilaporkan; urutan serta cakupan langkahnya baru mengikat bila owner mengubahnya.

**Diminta owner** pada 4 Desember 2026: "masukkan ke rencana redesign agar tidak mirip Timwok."

**Berlaku untuk:** seluruh layar Kerja SQ di `apps/web/src/kerja`.

**Sumber kebenaran visual:** [Desain C](sq-core-design-system-c.md) (ACCEPTED 16 Oktober 2026), [shell aplikasi](sq-core-app-shell.md), [satu langkah per layar](sq-step-flow.md). Dokumen ini tidak mengubah Desain C; ia menerapkannya pada Kerja SQ.

**Tidak mengubah perilaku.** Fitur Kerja SQ tetap seperti [KERJA-001](../product/kerja-sq-module-design.md) dan [KERJA-IMPL-002](../specs/KERJA-IMPL-002-r2-papan-harian.md). Yang diatur di sini hanya rupa.

## 1. Kenapa dokumen ini ada

Tiga butir R2 — tampilan tersimpan, aksi massal, dan tampilan kalender — lahir dari pembacaan aplikasi pesaing Timwok pada 3 Desember 2026. KERJA-IMPL-002 §17 sudah mencatat **fitur** mana yang ditolak. Yang belum dicatat adalah **rupa**: sebuah layar bisa memakai fitur yang sah tetapi tanpa sengaja memakai tata letak, susunan, dan bahasa warna yang sama, sehingga Kerja SQ terbaca sebagai tiruan. Dokumen ini menutup celah itu.

Aturan yang tetap berlaku: bahan telaah Timwok berada di luar repo ini, tidak pernah di-commit, dan tidak pernah dipakai sebagai kode. Nilainya hanya rancangan fitur dan model data (KERJA-IMPL-002 §1.1). Dokumen ini pun tidak menyalin nilai, token, atau potongan antarmuka mereka; ia hanya menyebut di mana kita kebetulan bertemu, lalu menjauh.

## 2. Yang sudah berbeda, dan dipertahankan

Empat hal ini sudah menjadi milik Kerja SQ. Jangan diseragamkan dengan kebiasaan umum aplikasi papan.

| Yang khas | Di mana | Kenapa dipertahankan |
|---|---|---|
| **Ubin tanggal** seperti sobekan agenda: bulan di kepala, tanggal besar di badan, warna hanya saat lewat atau dekat | `ui.tsx` `DateTile` | Tidak ada padanannya di aplikasi papan lain. Ini tanda tangan Kerja SQ. |
| **Label netral**: kotak bergaris tipis dengan titik warna kecil, bukan pil berwarna penuh | `ui.tsx` `LabelChip` | Warna disimpan untuk status dan aksen kategori, sesuai Desain C aturan warna kategori 2 dan 4. |
| **Bilah aksi massal di bawah layar**, dekat ibu jari | `PapanPage.tsx` | Pesaing menaruhnya di atas sebagai pita berwarna penuh; posisi bawah juga lebih benar untuk HP. |
| **Tanpa tombol apung, tanpa pita aksi berwarna penuh di atas layar** | seluruh Kerja SQ | Dua kebiasaan aplikasi papan yang tidak dipakai di sini. |

## 3. Di mana masih bertemu

Pertemuan di bawah ini nyata dan bisa ditunjuk barisnya. Tidak satu pun melanggar hak cipta — semuanya pola umum — tetapi lima-limanya sekaligus membuat satu layar terbaca seperti layar yang sama.

| # | Pertemuan | Di mana | Seberapa mirip |
|---|---|---|---|
| K1 | **Susunan isi kartu** berurut persis: judul → label → bilah kemajuan → penghitung → avatar di kanan | `PapanPage.tsx` `CardTile` | Urutannya sama. |
| K2 | **Bilah kemajuan ceklis** sebagai garis tipis penuh lebar | `PapanPage.tsx` | Konstruksinya kebetulan identik: `h-1 rounded-full` dengan isi berwarna primer. Ini pertemuan paling harfiah dari seluruh daftar. |
| K3 | **Baris keping tampilan tersimpan** di atas daftar, satu keping per tampilan | `PapanPage.tsx` | Tempat dan bentuknya sama. |
| K4 | **Kisi bulan dengan batang melintang di atas sel hari** | `KalenderPage.tsx` | Tekniknya memang satu-satunya yang masuk akal, tetapi hasil rupanya sama. |
| K5 | **Kolom papan generik**: kotak abu, judul kecil, kartu putih bertumpuk | `PapanPage.tsx` (`sm:w-72`) | Lebarnya sudah berbeda (288 px, bukan 320 px), sisanya belum. |

Yang **tidak** ada di Kerja SQ dan jangan sampai masuk: label mungil HURUF BESAR berjarak renggang, pil label sepuluh rona, titik merah "belum dibaca" di sudut kartu, pita aksi massal berwarna penuh di atas layar, spanduk masa percobaan.

## 4. Arah: tiga pegangan

Kerja SQ berbeda bukan dengan menjauhi pesaing, melainkan dengan konsisten menjadi bagian SQ Suite. Tiga pegangan, semuanya sudah ada di Desain C — tidak ada yang baru:

1. **Aksen tugas dipakai.** Diputuskan owner, 4 Desember 2026. Desain C sudah memberi kategori *tasks* warna `#C2531F` di mode terang dan `#E5763F` di mode gelap, untuk ikon, label, dan penanda saja. Sampai keputusan ini Kerja SQ tidak memakainya sama sekali: seluruh layar hanya teal dan abu. Ini langkah yang paling cepat membuat Kerja SQ terbaca sebagai Kerja SQ. Tombol aksi tetap teal (Desain C aturan 1).
2. **Waktu adalah bahasa utamanya.** Kerja SQ mengurus pekerjaan harian, jadi tanggal yang dibaca orang setiap hari — tenggat, hari ini, terlambat — berhak atas bentuk paling khas di aplikasi ini, yaitu ubin tanggal, bukan sekadar teks kecil.
3. **Ruang, bukan langganan.** Bahasa Kerja SQ adalah ruang kerja yayasan: ruang, papan, pengumuman, apresiasi. Tidak ada rel produk, tidak ada tombol apung, tidak ada ajakan berlangganan.

## 5. Langkah bertahap

Dikerjakan **setelah R2 rilis**, satu PR per langkah, masing-masing dengan [cek antarmuka](sq-core-design-system-c.md#cek-antarmuka) pada 320, sekitar 390, dan 1440 px serta mode gelap. Tidak ada langkah yang mengubah perilaku, rute, atau izin.

| Langkah | Isi | Menjawab | Cara memeriksa |
|---|---|---|---|
| L0 | **Selesai 11 Desember 2026.** Kerja SQ memakai [shell SQ Suite](sq-core-app-shell.md) seperti HCIS, SQ Hub, dan Sekretariat: menu akun menggantikan tombol Tampilan, nama, dan Keluar yang berdiri sendiri di kepala; tab mendatar menjadi rel navigasi 248 px (rel ikon 56 px pada 768–1023 px) dan bilah bawah di HP | — | Kepala berurut Pemberitahuan → Peluncur → Akun; cek antarmuka 320/390/900/1440 px dan mode gelap |
| L1 | **Selesai 11 Desember 2026.** Token aksen *tasks* sudah ada di `styles.css`; kini dipakai pada ikon kepala layar, penanda hari ini di kalender, dan titik kategori kolom `akan` | §4.1 | Kontras minimal 4.5:1 di kedua mode; tidak ada tombol yang berubah warna |
| L2 | **Selesai 11 Desember 2026.** Kartu papan dirombak: tenggat naik menjadi ubin tanggal kecil di kiri kartu, judul dan label di kanannya; jam, penghitung, dan avatar turun ke satu baris kaki yang tenang | K1, §4.2 | Judul tetap terbaca penuh di kolom 288 px dan pada layar 320 px; nama aksesibel kartu tidak berubah |
| L3 | **Selesai 11 Desember 2026.** Bilah kemajuan ceklis dihapus; penghitung `3/7` di baris kaki sudah menyampaikan hal yang sama, dan kini memikul `aria-label`-nya | K2 | Informasi yang sama tersampaikan; `aria-label` ceklis tetap ada |
| L4 | **Selesai 11 Desember 2026.** Baris tampilan tersimpan menjadi satu tombol pemilih: di kepala papan sebaris dengan sakelar Papan/Kalender, dan di kepala Tugas saya | K3 | Semua tampilan tersimpan tetap terjangkau papan ketik; HP tidak menggulir mendatar |
| L5 | **Selesai 11 Desember 2026.** Kepala kolom memakai garis pendek berwarna kategori dan jumlah kartu dalam keping; latar kolom turun dari `bg-muted/60` ke `bg-muted/25` bergaris tipis | K5 | Satu warna kategori per kartu (Desain C aturan 3) |
| L6 | **Selesai 11 Desember 2026.** Hari ini ditandai ubin tanggal kecil yang dibangun seperti `DateTile`; batang kalender memakai radius, garis, dan bayangan yang sama dengan kartu papan | K4 | Geser kartu tetap berfungsi di semua lebar; agenda HP ikut berubah |

## 6. Yang sengaja tidak dilakukan

- Tidak mengganti Tailwind, pustaka ikon, atau kerangka komponen. Pertemuan rupa tidak disebabkan olehnya, dan menggantinya mahal tanpa hasil.
- Tidak membuat komponen bersama baru sebelum ada pemakai kedua (AGENTS.md §8).
- Tidak mengubah kanban menjadi sesuatu yang bukan kanban. Kolom kiri-ke-kanan adalah pola umum yang sudah dipahami pengguna; yang dirombak isinya, bukan bentuknya.
- Tidak menyentuh fitur: tidak ada layar baru, tidak ada tombol baru, tidak ada data baru.

## 7. Keputusan terbuka untuk owner

| # | Pertanyaan | Saran |
|---|---|---|
| D-1 | Aksen *tasks* `#C2531F` dipakai untuk Kerja SQ, atau Kerja SQ tetap teal polos? | **Terjawab: dipakai** (owner, 4 Desember 2026). Diterapkan pada langkah L1. |
| D-2 | L2 menaikkan ubin tanggal ke kartu papan — perubahan rupa paling besar dalam daftar. Lanjut? | Asumsi `DRAFT`: **lanjut**, karena ia pegangan §4.2 sekaligus jawaban untuk K1. |
| D-3 | Kapan L1–L6 dikerjakan? | Asumsi `DRAFT`: **setelah R2 rilis**, sebagai rangkaian PR kecil tersendiri, bukan disisipkan ke butir R2 yang tersisa. |

D-1 sudah terjawab. D-2 dan D-3 berjalan sebagai asumsi sampai owner mengubahnya. R2 sudah rilis. **L0 sampai L6 selesai seluruhnya** pada 11 Desember 2026.

## Riwayat

| Tanggal | Perubahan |
|---|---|
| 2026-12-04 | Dokumen dibuat atas permintaan owner, setelah tampilan kalender (KERJA-IMPL-002 §22) masuk. |
| 2026-12-04 | Owner menjawab D-1: aksen kategori tugas dipakai. D-2 dan D-3 dicatat sebagai asumsi `DRAFT`. |
| 2026-12-11 | L6 dikerjakan; rangkaian L0–L6 selesai. Ubin tanggal kini muncul di ketiga tempat orang membaca waktu: pop-up kartu, kartu papan, dan hari ini di kalender. |
| 2026-12-11 | L5 dikerjakan. Titik kategori menjadi garis pendek di kepala kolom, dan kotak abu kolom dibuat jauh lebih tenang. Warna kategori tetap di kolom, tidak pernah turun ke kartu. |
| 2026-12-11 | L4 dikerjakan. Pemilih dibuat dari `<details>`/`<summary>`, bukan menu buatan tangan: daftarnya tetap ada di dokumen saat tertutup, jadi pembaca layar dan tes sama-sama melihatnya, dan Spasi/Enter jalan tanpa penangan. |
| 2026-12-11 | L3 dikerjakan. Bilah kemajuan ternyata mengulang penghitung yang sudah ada di baris kaki, jadi ia dihapus, bukan diganti. Penghitung ceklis, komentar, dan lampiran diberi nama aksesibel — selama ini angkanya telanjang. |
| 2026-12-11 | L2 dikerjakan. Ubin tanggal pindah ke kartu papan. `DueText` diganti `DueTime`: tanggalnya sudah ada di ubin, jadi baris kaki menyimpan jamnya saja — bagian yang ubin bulan-dan-tanggal tidak bisa katakan. |
| 2026-12-11 | L1 dikerjakan. Aksen dipakai pada ikon kepala layar, hari ini di kalender, dan titik kategori `akan` — satu-satunya kategori tanpa kemajuannya sendiri. Penanda hari ini duduk di `surface-raised`, bukan `cat-task-soft`: pasangan itu hanya 4,08:1 di mode terang dan tidak lolos 4,5:1. |
| 2026-12-11 | Owner menanyakan kenapa tombol kepala berbeda antar aplikasi. L0 ditambahkan dan dikerjakan: Kerja SQ mengikuti shell SQ Suite yang sudah Accepted sejak 16 Oktober 2026. Baris §2 tentang "tanpa rel kiri" dicabut — premisnya keliru, Kerja SQ berdiri di host sendiri dan tidak pernah memakai shell SQ Hub. |
