# KERJA-IMPL-003 — Kerja SQ R2.1: permintaan ke ruang lain

**Status:** **ACCEPTED 14 Desember 2026.** Review keamanan independen yang diwajibkan KERJA-001 §11 nomor 4 dijalankan pada 11 Desember 2026, atas spesifikasi ini dan sebelum ada kode; temuannya diterapkan (ringkasan di Riwayat). Enam hal yang tersisa diputuskan owner pada 14 Desember (§16). Tidak ada lagi `DRAFT`: siap diimplementasikan.
**Aplikasi:** Kerja SQ (folder kode `kerja`), berjalan di dalam proses Hub menurut ADR-0014 D6
**Owner produk:** Kepala HCM (`kerja_admin`, KERJA-001 §2 nomor 8)
**Tanggal:** 2026-12-11
**Depends on:**
- [KERJA-001](../product/kerja-sq-module-design.md) revisi 7, terutama **§6.10**, §7.2, §7.3, §9 (R2.1), §11 nomor 4
- [KERJA-IMPL-001](KERJA-IMPL-001-r1-papan-kerja.md) — bentuk modul, izin ruang §7.3, catatan implementasi §18
- [KERJA-IMPL-002](KERJA-IMPL-002-r2-papan-harian.md) — kategori kolom §5, pengingat §7, pencarian §23, dan keputusan D-12 yang membatalkan `kerja_kolom.status_pengaju`
- ADR-0006 (stack), ADR-0007 (Organization Directory), ADR-0014 D6

**Pemakai:** orang yang sama dengan R2, ditambah **setiap pemegang Application Access `kerja-sq` yang bukan anggota ruang tujuan** — itulah yang baru.

---

## 1. Tujuan dan batas rilis

Di R1 dan R2, orang yang bukan anggota sebuah ruang tidak bisa melihat ruang itu sama sekali: 404, bukan 403. Akibatnya permintaan antarunit — desain ke Marketing, perbaikan ke General Affair, surat ke HCM — tetap lewat WhatsApp lalu diketik ulang oleh anggota ruang. R2.1 menambah satu jalan masuk yang sempit untuk itu, tanpa membuka ruangnya.

R2.1 berisi dua hal, dan keduanya satu paket rancangan (KERJA-001 §9):

1. **Pintu permintaan** (§6.10): penanggung jawab ruang membuka pintu yang menunjuk satu papan dan satu kolom masuk; pemegang Application Access mengajukan lewat pintu itu; kartu lahir di kolom masuk dengan `pengaju` tercatat.
2. **Isian khusus bertipe**: uraian baku pintu menjadi isian yang punya tipe (teks, angka, uang, tanggal, pilihan, pilihan ganda), bukan satu kotak teks bebas.

**Yang tidak masuk R2.1:** formulir bebas yang dirancang pengguna akhir, SLA otomatis, dan permintaan dari luar Kerja SQ (orang tua, calon pendaftar, publik) — untuk yang terakhir sudah ada SPMB dan Kirim SQ (KERJA-001 §6.10 penutup).

**Ini bukan "kartu publik".** Tidak ada kartu yang terbuka untuk semua orang. Yang terbuka hanya satu kartu, hanya untuk pengajunya, dan hanya sebagian isinya.

### 1.1 Kenapa spesifikasi ini butuh review keamanan sendiri

Seluruh model akses Kerja SQ sampai hari ini berdiri di atas satu kalimat: **setiap query membawa penyaring ruang** (KERJA-001 §7.3 nomor 2), dan siapa pun yang bukan anggota menerima 404. R2.1 menambah satu-satunya pengecualian: hak yang melekat pada **kartu**, bukan pada ruang, dipegang orang yang menurut model lama tidak boleh tahu ruang itu ada.

Satu medan yang lupa disaring di jalur ini bukan bug tampilan. Ia membocorkan isi ruang yang dirahasiakan — komentar internal, nama kolom, siapa mengerjakan apa — kepada orang yang sengaja tidak diberi akses. Karena itu §9 ditulis sebagai daftar izin yang diuji, bukan daftar larangan yang diingat.

## 2. Keputusan

| # | Keputusan | Alasan |
| --- | --- | --- |
| **D-1** | **Respons pengaju dibangun dari query-nya sendiri**, bukan dari respons kartu anggota yang disaring. Tidak ada satu pun fungsi serialisasi yang dipakai kedua jalur. | Menyaring berarti setiap medan baru di kartu anggota bocor sampai ada yang ingat menyaringnya. Membangun sendiri berarti medan baru **tidak ada** di jalur pengaju sampai ada yang sengaja menambahkannya. Kegagalannya tertutup, bukan terbuka. |
| **D-2** | **Rute pengaju berdiri sendiri** di `/kerja/permintaan/...` dan `/kerja/pintu/...`, ditangani berkas `pintu.ts`, dan tidak pernah memanggil `requireRoom` atau `requireVia`. | Dua jalur yang berbagi penangan akan berbagi kebocoran. Pemisahan ini juga membuat review berikutnya bisa membaca satu berkas, bukan seluruh modul. |
| **D-3** | **Status untuk pengaju diturunkan dari `kerja_kolom.kategori`**, ditambah satu keadaan *diajukan* selama kartu masih berada di kolom masuk yang tercatat saat pengajuan. | Melanjutkan KERJA-IMPL-002 D-12: dua kolom yang menjelaskan hal yang sama akan berselisih. Nama kolom internal tidak pernah ikut keluar. |
| **D-4** | **Kolom masuk disimpan sebagai snapshot pada kartu** (`masuk_kolom_id`), bukan dibaca ulang dari pintu. | Pintu boleh diubah penanggung jawab ruang. Membaca ulang akan mengubah status kartu lama secara diam-diam ketika kolom masuk pintu diganti. Pola yang sama dipakai KERJA-IMPL-006 tahap B untuk calon penyetuju. |
| **D-5** | **Isian bertipe dimiliki pintu**, bukan katalog ruang yang dipakai ulang antarpintu. | KERJA-001 §7.2 menulis "per ruang"; yang dibangun di sini tetap membawa `ruang_id` demi aturan §7.3 nomor 2, tetapi tiap isian menunjuk satu pintu. Katalog bersama dan pemakaian ulang belum punya pemakai kedua. "Prefer missing feature over invented feature" (AGENTS.md §2). |
| **D-6** | **Jalur komentar ditegakkan database**, bukan hanya kode: balasan mewarisi `untuk_pengaju` induknya lewat trigger, dan mengubah `untuk_pengaju` setelah terkirim ditolak trigger. | §6.10 nomor 9 menyebut jalur tidak bisa diubah setelah terkirim. Jaminan yang hanya ada di kode akan hilang pada jalur tulis berikutnya yang lupa. |
| **D-7** | **Satu sakelar `KERJA_PINTU_ENABLED`, bawaan mati.** Mati berarti seluruh rute §3 menjawab 404 dan pintu tidak muncul di mana pun. | Rilis boleh masuk production sebelum pintu pertama dibuka, dan gagalnya tertutup. |
| **D-8** | **Batas pengajuan dan lampiran pengaju dihitung di database dalam transaksi yang sama** dengan pembuatan kartu, bukan di lapisan aplikasi. | Dua permintaan serentak dari satu pengaju akan lolos pemeriksaan di aplikasi. Batasnya ada supaya satu orang tidak menghabiskan kuota ruang tujuan (§6.10 nomor 4). |
| **D-9** | **Memindah kartu berpengaju ke ruang lain ditolak**, bukan diam-diam melepas `pengaju`. Kodenya tetap **404**, sama dengan hari ini. | §6.10 tabel keadaan tepi. Melepas pengaju diam-diam akan menghapus jejak siapa yang meminta. Kode 409 tersendiri akan membedakan "kartu ada dan punya pengaju" dari "kolom tidak ada", yaitu oracle yang tidak perlu. |
| **D-10** | **Teks yang sampai ke pengaju diratakan dari sebutan**: `data-sebut` dibuang dan hanya teksnya tinggal. Teks yang **datang dari** pengaju disucikan dengan `canMention = () => false`. | `sanitizeForDisplay` sengaja mempertahankan setiap sebutan yang berbentuk benar (`html.ts`), jadi satu komentar anggota "@Budi, sudah saya kirim" di jalur pengaju mengirimkan `hcis:employee:<uuid>` Budi **dan** bukti Budi anggota ruang yang pengaju tidak boleh tahu. Arah sebaliknya lebih buruk: sebutan yang dikirim pengaju lolos hanya bila orangnya anggota, jadi pengaju bisa menebak keanggotaan dengan membaca kembali uraiannya, sekaligus mengirim notifikasi ke dalam ruang tertutup. |
| **D-11** | **Pembatalan oleh pengaju dinilai dari "belum pernah keluar dari kolom masuk"**, bukan "sedang berada di kolom masuk". Kartu menyimpan `diterima_pada` yang distempel sekali, saat pertama kali meninggalkan kolom masuk. | Mengembalikan kartu ke kolom masuk ("bahannya kurang") adalah hal biasa. Dengan aturan lama, pengaju bisa membatalkan kartu yang sudah dikerjakan, berkomentar, dan berlampiran. |
| **D-13** | **Pengaju melihat lima keadaan, bukan empat: `ditunda` berdiri sendiri.** | Keputusan owner 14 Desember 2026. KERJA-001 §6.10 nomor 6 hanya menyebut empat dan tidak mengatur `ditunda`, yang sudah ada sebagai `selesai_jenis` sejak R1. Dua jalan keluar yang tidak menambah keadaan sama-sama menyesatkan: `selesai` memberi tahu pengaju permintaannya rampung padahal ditunda, `diterima` membuatnya menunggu kabar yang tidak akan datang. KERJA-001 §6.10 nomor 6 diperbarui mengikuti ini. |
| **D-12** | **Notifikasi pengaju punya rute dan daftar izinnya sendiri di `pintu.ts`**, tidak menumpang `GET /kerja/notifikasi`. | Query notifikasi R2 menyaring `k.ruang_id IN (SELECT ruang_id FROM kerja_ruang_anggota ...)`, jadi baris untuk pengaju tertulis tetapi tidak pernah terkirim. Melebarkan `WHERE` itu memindahkan jalur pengaju ke `papan.ts`, di luar jangkauan D-2 dan uji §10, dan akan mengirimkan **setiap** baris notifikasi pada kartu itu — termasuk `sebutan` dari komentar internal. |

## 3. Arsitektur

Tidak ada layanan baru, tidak ada database baru. Kerja SQ tetap berjalan di dalam proses Hub (ADR-0014 D6) dengan tabel berprefiks `kerja_`.

Satu berkas baru di API, `apps/api/src/modules/kerja/pintu.ts`, memuat **seluruh** jalur pengaju. Berkas itu tidak mengimpor apa pun dari `papan.ts` atau `kartu.ts`; §10 nomor 3 menjadikan itu uji, bukan niat.

**Awalan rute menandai batas kepercayaan.** Seluruh jalur pengaju ada di bawah `/kerja/permintaan/*` — termasuk daftar pintu dan pengajuan, yang tidak memakai `/kerja/pintu/*`:

| Rute pengaju (`pintu.ts`, tanpa pemeriksaan ruang) | Isi |
| --- | --- |
| `GET /kerja/permintaan/pintu` | daftar pintu yang bisa diajukan (§5.2) |
| `POST /kerja/permintaan/pintu/:id` | mengajukan (§5.3) |
| `GET /kerja/permintaan` | "Permintaan saya" (§6.3) |
| `GET /kerja/permintaan/:kartuId` | respons pengaju (§6.1) |
| `POST /kerja/permintaan/:kartuId/komentar` | komentar jalur pengaju (§7) |
| `POST /kerja/permintaan/:kartuId/lampiran` | unggah oleh pengaju (§7.2) |
| `GET /kerja/permintaan/:kartuId/lampiran/:id` | unduh oleh pengaju (§7.3) |
| `POST /kerja/permintaan/:kartuId/batal` | membatalkan (§8) |
| `GET /kerja/permintaan/notifikasi` | notifikasi pengaju (§6.4, D-12) |

Pengelolaan pintu dan isian oleh penanggung jawab ruang memakai awalan yang berbeda, `/kerja/pintu/*`, dan tetap di jalur anggota (`ruang.ts`), karena pemeriksaan aksesnya adalah pemeriksaan ruang biasa. Dua awalan yang berbeda berarti seorang peninjau bisa membaca `pintu.ts` dan tahu ia sudah melihat seluruh permukaan tanpa izin ruang — itu yang D-2 janjikan.

`pintu.ts` mendaftarkan rutenya lewat **penolong `get()`/`write()` yang sama** dengan modul Kerja lainnya, sehingga penjaga platform tetap berlaku tanpa diulang: `session()` menegakkan Application Access `kerja-sq` sebelum setiap rute, dan setiap mutasi menuntut `Origin` yang cocok.

## 4. Data (migration `0041_kerja_pintu.sql`)

Seluruhnya menambah; tidak ada data lama yang dibaca, dipindah, atau dihapus. Rilis SQ Hub sebelumnya tidak membaca tabel dan kolom baru, jadi rollback aplikasi tidak menyentuh data.

### 4.1 `kerja_pintu`

| Kolom | Tipe | Catatan |
| --- | --- | --- |
| `id` | uuid PK | |
| `ruang_id` | uuid NOT NULL → `kerja_ruang` | §7.3 nomor 2 |
| `papan_id` | uuid NOT NULL → `kerja_papan` | wajib satu ruang dengan `ruang_id`, ditegakkan trigger |
| `kolom_masuk_id` | uuid NOT NULL → `kerja_kolom` | wajib satu papan dengan `papan_id`, ditegakkan trigger |
| `nama` | text NOT NULL | 1–60 karakter, unik per ruang di antara pintu yang belum dihapus |
| `uraian_baku` | text NOT NULL DEFAULT `''` | ≤ 4000 karakter, menjadi isian awal uraian |
| `aktif` | boolean NOT NULL DEFAULT false | pintu lahir mati; penanggung jawab menyalakannya setelah isiannya siap |
| `dihapus` | boolean NOT NULL DEFAULT false | pintu tidak pernah dihapus keras: kartu lama menunjuk ke sini |
| `dibuat_oleh`, `dibuat_pada`, `diperbarui_pada` | | seperti tabel `kerja_` lain |

### 4.2 `kerja_isian`

| Kolom | Tipe | Catatan |
| --- | --- | --- |
| `id` | uuid PK | |
| `ruang_id` | uuid NOT NULL → `kerja_ruang` | §7.3 nomor 2; wajib sama dengan ruang pintunya (trigger) |
| `pintu_id` | uuid NOT NULL → `kerja_pintu` | D-5 |
| `nama` | text NOT NULL | 1–60 karakter, unik per pintu |
| `jenis` | text NOT NULL | `teks`, `angka`, `uang`, `tanggal`, `pilihan`, `pilihan_ganda` |
| `wajib` | boolean NOT NULL DEFAULT false | |
| `pilihan` | text[] NULL | wajib tidak kosong untuk `pilihan`/`pilihan_ganda`, wajib NULL untuk tipe lain (CHECK) |
| `urutan` | integer NOT NULL DEFAULT 0 | |
| `dihapus` | boolean NOT NULL DEFAULT false | nilai lama tetap terbaca |

### 4.3 `kerja_kartu_isian`

| Kolom | Tipe | Catatan |
| --- | --- | --- |
| `kartu_id` | uuid NOT NULL → `kerja_kartu` | PK bersama `isian_id` |
| `isian_id` | uuid NOT NULL → `kerja_isian` | |
| `nilai_teks` | text NULL | ≤ 2000 karakter |
| `nilai_angka` | numeric(18,2) NULL | dipakai `angka` dan `uang` |
| `nilai_tanggal` | date NULL | |
| `nilai_pilihan` | text[] NULL | |

Tepat satu kolom nilai terisi, dan kolom mana ditentukan `jenis` isiannya. Satu baris CHECK tidak bisa membaca tabel lain, jadi aturan ini ditegakkan **trigger** `kerja_kartu_isian_tipe`: ia membaca `kerja_isian.jenis`, menolak kolom nilai yang tidak cocok, menolak nilai `pilihan` yang di luar daftar, menolak lebih dari satu nilai untuk `pilihan` (bukan `pilihan_ganda`), dan **menolak baris yang seluruh kolom nilainya kosong**. Isian opsional yang dibiarkan kosong tidak menulis baris sama sekali; itu satu-satunya arti "kosong" di tabel ini.

**Isian tidak boleh berubah tipe setelah dipakai.** Mengubah `jenis` sebuah isian yang sudah punya baris `kerja_kartu_isian` akan meninggalkan nilai yang tidak bisa dibaca lagi dan akan ditolak triggernya sendiri bila ditulis ulang — jadi perubahan itu ditolak trigger `kerja_isian_jenis_beku`. `pilihan` hanya boleh **ditambah**, tidak dikurangi dan tidak diganti, dengan alasan yang sama.

### 4.4 Kolom baru pada tabel yang sudah ada

| Tabel | Kolom | Catatan |
| --- | --- | --- |
| `kerja_kartu` | `pengaju` text NULL | pola `^hcis:employee:[0-9a-f-]{36}$`, sama dengan `kerja_ruang_anggota.person_id` |
| `kerja_kartu` | `pintu_id` uuid NULL → `kerja_pintu` | pintu asal, untuk batas §4.5 dan audit |
| `kerja_kartu` | `masuk_kolom_id` uuid NULL → `kerja_kolom` | snapshot kolom masuk (D-4) |
| `kerja_kartu` | `diminta_pada` date NULL | tanggal yang **diminta** pengaju; bukan `tenggat_pada` |
| `kerja_kartu` | `diterima_pada` timestamptz NULL | distempel sekali, saat kartu pertama kali meninggalkan `masuk_kolom_id` (D-11) |
| `kerja_kartu` | `selesai_alasan` text NULL | ≤ 2000 karakter teks biasa; alasan penutupan yang dilihat pengaju |
| `kerja_lampiran` | `untuk_pengaju` boolean NOT NULL DEFAULT false | |
| `kerja_komentar` | `untuk_pengaju` boolean NOT NULL DEFAULT false | |

**CHECK pada `kerja_kartu`.** Tiga kolom asal pengajuan terisi bersama atau kosong bersama —
`(pengaju IS NULL) = (pintu_id IS NULL) AND (pengaju IS NULL) = (masuk_kolom_id IS NULL)`.
`diminta_pada` dan `diterima_pada` boleh kosong meski ada pengaju: tidak setiap permintaan punya tanggal, dan kartu yang belum diterima belum punya stempel.

**CHECK alasan penutupan**, yang membuat kriteria penerimaan nomor 7 tidak bisa dilanggar lewat jalan mana pun:

```sql
CHECK (NOT (pengaju IS NOT NULL AND selesai_jenis = 'batal'
            AND (selesai_alasan IS NULL OR length(trim(selesai_alasan)) = 0)))
```

Ini penting karena **menolak permintaan tidak hanya lewat satu jalan**. Hari ini kartu juga tertutup dengan memindahkannya ke kolom berkategori `batal`, dan lewat `POST /kerja/massal` yang skemanya tidak punya medan alasan sama sekali. Aturan yang hanya ditulis di penangan "tutup" akan bocor lewat dua jalan lain; CHECK ini membuat ketiganya gagal tertutup. §5.4 menyebutkan apa yang harus ditambahkan pada kedua jalan itu.

**CHECK pada `kerja_lampiran`:** lampiran butir ceklis tidak pernah boleh ditandai untuk pengaju —
`pemilik_jenis = 'kartu' OR NOT untuk_pengaju` (§6.10 nomor 8).

**Trigger `kerja_kartu_pengajuan_seruang`:** `pintu_id` dan `masuk_kolom_id` wajib milik `ruang_id` kartu itu sendiri. Ini baris yang menentukan siapa boleh membaca kartu; alasan D-6 berlaku lebih kuat di sini daripada di tempat lain.

Indeks: `kerja_kartu (pengaju) WHERE pengaju IS NOT NULL` untuk "Permintaan saya"; `kerja_kartu (pengaju, pintu_id, dibuat_pada)` untuk batas §4.5; `kerja_pintu (aktif) WHERE aktif AND NOT dihapus` untuk daftar pintu §5.2, yang memindai menurut `aktif` lintas ruang dan bukan menurut `ruang_id`.

Daftar aksi `kerja_riwayat` ditambah: `diajukan`, `dibatalkan_pengaju`, `ubah_diminta_pada`. Daftar `jenis` pada `kerja_notifikasi` ditambah `pengaju_status`, `pengaju_komentar`, `pengaju_tenggat`. Kedua CHECK diganti seperti yang dilakukan `0038`.

**CHECK pada `kerja_notifikasi`** supaya baris untuk bukan-anggota tidak bisa membawa jenis lain: jenis `pengaju_*` dan jenis internal tidak boleh tertukar. Karena satu baris CHECK tidak bisa membaca tabel lain, aturannya ditegakkan trigger `kerja_notifikasi_jenis_pengaju`: jenis `pengaju_*` hanya boleh untuk orang yang **adalah** `kerja_kartu.pengaju` kartu itu, dan jenis internal hanya untuk anggota ruang kartu itu.

### 4.5 Batas pengaju

Dihitung di database, dalam transaksi pengajuan (D-8):

| Batas | Nilai | Alasan |
| --- | --- | --- |
| Pengajuan per pengaju per pintu per 24 jam | **5** | Satu orang tidak bisa membanjiri satu pintu; lima cukup untuk hari sibuk |
| Lampiran pengaju per kartu | **10** | |
| Jumlah bita lampiran pengaju per kartu | **50 MB** | Batas 25 MB per berkas R1 tetap berlaku |
| Isian per pintu | **20** | Menjaga formulir tetap formulir |

Keempatnya diputuskan owner pada 14 Desember 2026 (§16 nomor 1) dan tetap dapat diatur lewat env (§13).

Melewati batas menjawab `429` dengan kode `batas_pengajuan`, tanpa menyebut isi apa pun. Kuota ruang tujuan (KERJA-IMPL-001) tetap ditegakkan lebih dulu; batas ini tambahan, bukan pengganti.

## 5. Pintu: membuka dan mengajukan

### 5.1 Membuka (penanggung jawab ruang)

- `POST /kerja/ruang/:id/pintu` — nama, uraian baku, papan, kolom masuk. Lahir `aktif = false`.
- `PATCH /kerja/pintu/:id` — nama, uraian baku, kolom masuk, `aktif`.
- `POST /kerja/pintu/:id/isian`, `PATCH /kerja/isian/:id`, `DELETE /kerja/isian/:id` — isian bertipe.
- `DELETE /kerja/pintu/:id` — menandai `dihapus` **dan** `aktif = false` sekaligus; kartu lama tetap utuh.

Semuanya tingkat `kelola` (pj ruang). Papan dan kolom masuk wajib milik ruang yang sama; permintaan yang menunjuk papan ruang lain menjawab **404**, bukan 403, supaya keberadaan papan ruang lain tidak bocor.

**`uraian_baku` disucikan saat ditulis** dengan `sanitizeHtml` dan `canMention = () => false`. Ini teks dengan penonton terluas di seluruh sistem: ditulis satu penanggung jawab ruang, dibaca **setiap** pemegang Application Access di layar "Ajukan permintaan". `kerja_pintu.nama`, `kerja_isian.nama`, dan `kerja_isian.pilihan[]` adalah teks biasa dan di-escape saat ditampilkan, bukan HTML.

### 5.2 Daftar pintu (pengaju)

`GET /kerja/permintaan/pintu` mengembalikan pintu yang **benar-benar bisa diajukan**, masing-masing: id pintu, nama pintu, nama ruang, uraian baku, dan daftar isiannya. Penyaringnya tiga, bukan satu:

```sql
WHERE p.aktif AND NOT p.dihapus AND r.status = 'aktif'
```

Ruang yang sudah diarsipkan ikut gugur. Tanpa itu, nama ruang arsip tetap terbit di satu-satunya layar yang pasti dilihat pengaju, dan setiap pintunya menjadi jalan buntu yang menjawab 404 saat dicoba.

Ini memang membuka nama ruang dan nama pintu kepada setiap pemegang Application Access, dan itu disengaja: KERJA-001 §6.10 nomor 1 menyebutnya tujuan pintu. Yang tidak ikut: papan, kolom, anggota, jumlah kartu, dan apa pun tentang isi ruang.

### 5.3 Mengajukan

`POST /kerja/permintaan/pintu/:id`. Server membaca **hanya** lima hal:

| Isian | Aturan |
| --- | --- |
| `judul` | 1–200 karakter, wajib |
| `uraian` | ≤ 40.000 karakter HTML, lewat `sanitizeHtml` dengan **`canMention = () => false`** (D-10) |
| `dimintaPada` | tanggal, opsional → `diminta_pada` |
| `isian` | peta `isianId → nilai`, divalidasi §4.3; isian `wajib` yang kosong ditolak `422` |
| lampiran | diunggah terpisah ke kartu yang sudah lahir, §7 |

`kolomId`, `papanId`, penanggung jawab, label, `tenggatPada`, `posisi`, `arsip`, dan medan lain **diabaikan bila dikirim** (§6.10 nomor 3) — bukan ditolak, supaya klien lama tidak pecah, tetapi juga tidak berpengaruh sedikit pun. §10 nomor 8 menjadikan ini uji dengan badan permintaan yang sengaja berniat jahat.

Papan dan kolom diambil dari pintu. Kartu lahir di `kolom_masuk_id` pintu, `pengaju` diisi **`viewer.personId`** — `person_id` Directory, bukan subjek OIDC, yang tidak akan lolos CHECK §4.4 — lalu `pintu_id` dan `masuk_kolom_id` diisi, dan riwayat mencatat `diajukan`.

**Tidak ada notifikasi `sebutan` yang lahir dari teks pengaju.** Dengan `canMention` selalu palsu, tidak ada sebutan yang tersimpan, jadi tidak ada yang bisa diberitahu. Tanpa aturan ini, sebutan yang lolos hanya bila orangnya anggota menjadi dua hal sekaligus: alat menebak keanggotaan ruang tertutup dengan membaca kembali uraian sendiri, dan saluran mengirim notifikasi ke dalam ruang itu.

Pintu yang `aktif = false`, `dihapus`, atau tidak ada menjawab **404**. Ruang yang sudah diarsipkan menjawab **404** juga, bukan 409: pengaju tidak berhak tahu ruang itu ada.

### 5.4 Dua jalan penutupan lain yang ikut berubah

Menolak permintaan berarti menutup dengan `jenis: batal` dan alasan wajib. Kartu hari ini juga bisa tertutup lewat dua jalan yang tidak punya tempat untuk alasan:

| Jalan | Perubahan |
| --- | --- |
| Memindah kartu ke kolom berkategori `batal` | Untuk kartu berpengaju: ditolak `409 alasan_wajib` kecuali badan permintaan menyertakan `alasan` |
| `POST /kerja/massal` dengan `tindakan: "tutup"` | Kartu berpengaju **dilewati** dan dihitung sebagai ditolak, seperti kartu yang bukan haknya; aksi massal tidak pernah menjadi jalan pintas (KERJA-IMPL-002 §10 nomor 2) |

CHECK di §4.4 adalah jaring terakhirnya: bila satu jalan terlewat, database yang menolak.

## 6. Yang dilihat pengaju

### 6.1 Bentuk respons (daftar izin)

`GET /kerja/permintaan/:kartuId` mengembalikan **tepat** pohon kunci berikut — setiap tingkat, bukan hanya tingkat atas:

```
{
  id, judul, uraian, dimintaPada, diarsipkan, bolehBatal,
  status: "diajukan" | "diterima" | "dikerjakan" | "ditunda" | "selesai",
  tenggatPada,
  pintu:            { id, nama, ruangNama },
  penanggungJawab: [{ nama }],
  isian:           [{ nama, jenis, nilai }],
  selesai:          { jenis, alasan, pada } | null,
  komentar:        [{ id, penulisNama, isi, dibuatPada, indukId }],
  lampiran:        [{ id, nama, ukuran, mime, diunggahPada }]
}
```

Yang **tidak** dikirim, dan tidak boleh ada di query-nya sama sekali: ceklis dan kemajuannya, label, riwayat kartu, penanda terbaca, apresiasi, `asal`, `kegiatan_id`, nama kolom internal, komentar internal, lampiran tanpa tanda atau yang sudah dihapus, posisi, dan identitas selain nama tampilan (§6.10 nomor 5).

Empat aturan yang membuat daftar izin ini benar-benar tertutup:

1. **Tidak ada `person_id` di mana pun.** `penanggungJawab` hanya nama; `isian` hanya nama, jenis, dan nilai — tidak pernah `isianId`, yang akan membuka urutan dan struktur formulir pintu. Respons ini tidak boleh menjadi jalan memetakan identitas Directory.
2. **`uraian` dan `komentar[].isi` diratakan dari sebutan** (D-10): `data-sebut` dibuang, teks di dalamnya tinggal. Jalur tampilan biasa (`sanitizeForDisplay`) justru mempertahankan setiap sebutan, jadi jalur ini **tidak boleh memakainya**.
3. **Komentar yang dihapus tidak ikut.** Penghapusan mengosongkan `isi` tetapi menyisakan barisnya supaya balasannya tidak yatim; mengirimnya ke pengaju hanya menghasilkan gelembung kosong.
4. **`isian` ikut** karena itu separuh isi permintaan yang pengaju tulis sendiri (§1 nomor 2). Tanpa ini ia kehilangan bagian terstruktur permintaannya sendiri begitu terkirim.

### 6.2 Status (D-3)

Diperiksa **berurutan**; yang pertama cocok menang. Urutan ini bagian dari aturannya, bukan selera penulisnya:

| # | Keadaan kartu | Status untuk pengaju |
| --- | --- | --- |
| 1 | `selesai_jenis IN ('tuntas', 'batal')` | `selesai` |
| 2 | `selesai_jenis = 'ditunda'` | `ditunda` (D-13) |
| 3 | masih di `masuk_kolom_id` | `diajukan` |
| 4 | kolom berkategori `akan` | `diterima` |
| 5 | kolom berkategori `dikerjakan` | `dikerjakan` |
| 6 | kolom berkategori `selesai` atau `batal` | `selesai` |

Dua hal yang dibereskan urutan ini, dan keduanya nyata:

- **Menutup kartu tidak memindahkannya.** Jalan paling wajar menolak permintaan — buka kartunya, tutup dengan `jenis: batal` dan alasan, jangan dipindah ke mana-mana — meninggalkan kartu di kolom masuk. Tanpa urutan, pengaju membaca `status: "diajukan"` berdampingan dengan `selesai` yang sudah terisi: diberi tahu permintaannya masih menunggu sekaligus sudah ditolak.
- **`ditunda` berdiri sendiri.** `selesai_jenis` punya tiga nilai, dan `ditunda` salah satunya. Memetakan "kartu ditutup" ke `selesai` akan memberi tahu pengaju bahwa permintaannya sudah rampung padahal baru ditunda; memetakannya ke `diterima` membuat pengaju menunggu kabar yang tidak akan datang. Owner memutuskan keadaan tersendiri (D-13).

Kartu yang diarsipkan menambahkan `diarsipkan: true` dan menjadi baca-saja (§6.10 tabel keadaan tepi).

### 6.3 "Permintaan saya"

`GET /kerja/permintaan` menyaring `pengaju = viewer.personId`. Ini **satu-satunya** pengecualian §7.3 nomor 2, diuji tersendiri (§10 nomor 1), dan isinya ringkasan dengan bentuk §6.1 tanpa `komentar`, `lampiran`, dan `isian`.

**R2.1 tidak membawa pencarian untuk pengaju.** Daftar ini tidak menerima `q` maupun penyaring; urutannya tetap, terbaru dulu, dengan paging sederhana. KERJA-001 §6.10 nomor 15 menyebut kartu pengaju tidak ikut pencarian kecuali judul dan uraiannya sendiri — di R2.1 itu terpenuhi dengan cara paling sederhana: tidak ada pencarian pengaju sama sekali, dan `GET /kerja/cari` tetap hanya menyentuh ruang yang diikuti. Bila kelak ditambahkan, ia lewat uji himpunan kunci §10 nomor 2 seperti rute lain.

### 6.4 Notifikasi pengaju (D-12)

`GET /kerja/permintaan/notifikasi`, di `pintu.ts`, dengan query dan daftar izinnya sendiri:

```sql
WHERE n.person_id = $1 AND k.pengaju = $1
  AND n.jenis IN ('pengaju_status', 'pengaju_komentar', 'pengaju_tenggat')
```

Bentuknya: `{ belumDibaca, items: [{ id, jenis, permintaanId, judul, pintuNama, status, dibuatPada, dibacaPada }] }` — **tanpa** nama ruang mentah di luar `pintuNama`, tanpa isi komentar, tanpa tenggat internal, dan tanpa nama kolom.

Tiga sebab ia tidak boleh menumpang `GET /kerja/notifikasi`:

1. Query R2 menyaring `k.ruang_id IN (SELECT ruang_id FROM kerja_ruang_anggota WHERE person_id = $1)`, jadi baris untuk pengaju tertulis dan **tidak pernah terkirim** — kriteria penerimaan nomor 9 gagal diam-diam.
2. Melebarkan `WHERE` itu memindahkan jalur pengaju ke `papan.ts`, di luar jangkauan D-2 dan uji impor §10 nomor 3.
3. Rute R2 tidak menyaring `n.jenis`, sehingga **setiap** baris pada kartu itu ikut terkirim — termasuk `sebutan` yang lahir dari komentar **internal**. Trigger §4.4 menutup lubang itu dari sisi penulisan; rute tersendiri menutupnya dari sisi pembacaan. Dua-duanya, karena satu saja akan hilang pada perubahan berikutnya.

## 7. Komentar dan lampiran

### 7.1 Komentar

Komentar tingkat atas memilih jalur: `untukPengaju` benar atau salah (bawaan salah = internal). Balasan **tidak** boleh memilih; triggernya menyalin nilai induk. Mengubah `untuk_pengaju` sesudah terkirim ditolak trigger (D-6).

Pengaju menulis lewat `POST /kerja/permintaan/:kartuId/komentar`; server memaksa `untuk_pengaju = true` tanpa membaca badan permintaan untuk itu, dan menyucikan isinya dengan `canMention = () => false` (D-10). Daftar orang yang boleh disebut **tidak pernah** datang dari badan permintaan: ia dibaca server dari `kerja_kartu_orang` kartu itu, dan notifikasi `sebutan` yang lahir dari komentar pengaju hanya menuju penanggung jawab kartu (§6.10 nomor 10). Sebaliknya, pengaju hanya bisa disebut dari komentar jalur pengaju — dan karena jenis notifikasi diperiksa trigger §4.4, sebutan dari komentar internal tidak bisa menghasilkan baris untuknya.

### 7.2 Unggah oleh pengaju

`POST /kerja/permintaan/:kartuId/lampiran`, di `pintu.ts`. Jalur unggah anggota tidak bisa dipakai: ia lewat `requireVia(..., "kartu", ..., "kerja")`, yang menjawab 404 untuk pengaju.

- `untuk_pengaju = true` dipaksa server.
- Batas §4.5 ditegakkan; kuota ruang tujuan diperiksa lebih dulu, tidak diganti.
- **Ditolak setelah kartu ditutup atau diarsipkan** (`409`). Tanpa aturan ini, pengaju yang permintaannya sudah lama ditolak tetap bisa menghabiskan kuota ruang tujuan sampai batas §4.5 — `requireCardWritable` hari ini hanya menahan kartu yang diarsipkan.

### 7.3 Unduh oleh pengaju

`GET /kerja/permintaan/:kartuId/lampiran/:id`. Lolos hanya bila **kelima** syarat terpenuhi dalam satu query:

1. kartu itu miliknya (`kerja_kartu.pengaju = viewer.personId`);
2. lampiran menunjuk kartu itu;
3. `pemilik_jenis = 'kartu'`;
4. `untuk_pengaju = true`;
5. **`NOT dihapus`**.

Syarat kelima bukan kelengkapan: lampiran punya hapus lunak, dan jalur anggota menyaring `NOT dihapus` di mana-mana. Tanpa itu, anggota yang melampirkan berkas salah, menandainya untuk pengaju, lalu sadar dan menghapusnya, tetap menyerahkannya sampai penyapu berkas berjalan. Lampiran yang `di_arsip` tetap bisa diunduh; statusnya soal penyimpanan, bukan izin.

Rutenya **wajib membawa kepala keamanan yang sama** dengan rute unduh anggota, yang ditulis tangan di luar penolong `get()`: `Content-Security-Policy: sandbox`, `X-Content-Type-Options: nosniff`, `Content-Disposition: attachment` untuk jenis yang tidak boleh inline, dan penyandian nama berkas yang sama. Menulis ulang rute unduh tanpa menyalin kepala itu adalah cara paling mudah memasukkan XSS lewat berkas unggahan.

### 7.4 Menandai lampiran untuk pengaju

`POST /kerja/lampiran/:id/untuk-pengaju` di jalur anggota (tingkat `kerja`), badan `{ untukPengaju: boolean }`. Tandanya **boleh dicabut**, dan pencabutan hanya menghentikan unduhan berikutnya — berkas yang sudah diunduh tidak bisa ditarik kembali, dan layarnya mengatakan itu. Lampiran butir ceklis ditolak CHECK §4.4.

## 8. Penutupan, pembatalan, keadaan tepi

- **Menolak** berarti menutup dengan `jenis: batal` dan alasan **wajib**, yang terlihat pengaju. Tidak ada `jenis` baru (§6.10 nomor 12). Ketiga jalan penutupan ditutup §5.4 dan CHECK §4.4.
- **Pengaju membatalkan sendiri** lewat `POST /kerja/permintaan/:kartuId/batal`, dan `bolehBatal` benar hanya bila `diterima_pada IS NULL` — yaitu kartu **belum pernah** meninggalkan kolom masuk (D-11). Sesudah itu `409`.
  Memindah kartu **kembali** ke kolom masuk adalah hal biasa ("bahannya kurang") dan tidak menghidupkan lagi tombol itu; tanpa aturan ini pengaju bisa membatalkan kartu yang sudah punya komentar, lampiran, dan ceklis anggota.
  Membatalkan **menutup kartu** dengan `jenis: batal` dan `selesai_alasan` berbunyi "dibatalkan pengaju" — bukan mengarsipkan dan bukan menghapus, supaya ruang tujuan tetap melihat jejaknya. Riwayat mencatat `dibatalkan_pengaju`.
- **Uraian pengaju beku** setelah diajukan. Catatan anggota masuk ke komentar, tidak menyunting uraian (§6.10 nomor 7).

| Keadaan | Perilaku |
| --- | --- |
| Pengaju kehilangan Application Access | Ditolak di lapisan platform, fail closed. Kartu tetap ada dan notifikasi berhenti. Tanda "pengaju tidak aktif" di layar anggota punya **dua sebab berbeda** yang keduanya harus diperiksa: orangnya tidak aktif di Directory, **atau** Application Access `kerja-sq`-nya dicabut. Keduanya diperiksa terpisah di `viewer()`, jadi memeriksa satu saja akan menampilkan tanda yang salah |
| Pintu ditutup atau dihapus | Kartu lama tetap terlihat pengajunya; pengajuan baru 404 |
| Kartu diarsipkan / ruang panitia berakhir | Pengaju hanya membaca, status menyertakan `diarsipkan` |
| Kartu pindah papan di ruang yang sama | Hak pengaju ikut kartu; `masuk_kolom_id` tidak berubah, jadi statusnya langsung lepas dari `diajukan` |
| Kartu pindah ruang | **Ditolak**, dengan **404** yang sama seperti hari ini (D-9). Pindah antarruang memang belum ada; bila kelak ada, kode 409 tersendiri akan membedakan "kartu punya pengaju" dari "kolom tidak ada" |
| Kartu disalin | `pengaju`, `pintu_id`, `masuk_kolom_id`, `diminta_pada`, `diterima_pada`, `selesai_alasan`, dan `kerja_kartu_isian` tidak ikut tersalin |
| Pengaju juga anggota ruang tujuan | Haknya mengikuti keanggotaan; jalur pengaju tetap jalan untuk kartunya sendiri |
| Pengaju juga peninjau | Tetap hanya baca untuk isi ruang; boleh berkomentar di jalur pengaju pada kartunya sendiri |

## 9. Izin

Tidak ada peran ruang baru. **Pengaju bukan peran ruang** (KERJA-001 §11 nomor 4): haknya melekat pada kartu, diperiksa per kartu di server.

| Tindakan | PJ ruang | Anggota | Peninjau | Pengaju |
| --- | --- | --- | --- | --- |
| Membuka/menyunting pintu dan isiannya | ✅ | ❌ | ❌ | ❌ |
| Melihat daftar pintu aktif | ✅ | ✅ | ✅ | ✅ |
| Mengajukan lewat pintu | ✅ | ✅ | ✅ | ✅ |
| Membaca kartu lengkap | ✅ | ✅ | ✅ | ❌ |
| Membaca respons pengaju atas kartunya | — | — | — | ✅ |
| Komentar internal | ✅ | ✅ | ❌ | ❌ |
| Komentar jalur pengaju | ✅ | ✅ | ❌ | ✅ (kartunya sendiri) |
| Menandai dan mencabut tanda lampiran `untuk_pengaju` | ✅ | ✅ | ❌ | otomatis saat mengunggah |
| Mengunggah lampiran pada kartu berpengaju | ✅ | ✅ | ❌ | ✅ (kartunya sendiri, selama belum ditutup) |
| Membaca notifikasi `pengaju_*` | ❌ | ❌ | ❌ | ✅ (kartunya sendiri) |
| Mengunduh lampiran bertanda pada kartunya | ✅ | ✅ | ✅ | ✅ |
| Membatalkan permintaan di kolom masuk | ✅ | ✅ | ❌ | ✅ |

Bukan anggota ruang tetap menerima **404**, bukan 403 — termasuk pengaju yang menyentuh apa pun di luar daftar rute §3.

## 10. Keamanan dan privasi

Daftar ini adalah inti review §11 nomor 4. Tiap butir punya uji; nomor uji di §12.

1. **"Permintaan saya" adalah satu-satunya query tanpa penyaring ruang.** Penyaringnya `pengaju = viewer.personId`, dipasang di SQL, dan diuji dengan dua pengaju berbeda yang tidak boleh saling melihat.
2. **Respons pengaju diuji sebagai himpunan kunci yang rekursif.** Uji menelusuri **seluruh pohon** §6.1 — setiap objek dan setiap unsur larik, termasuk `pintu`, `penanggungJawab[]`, `isian[]`, `selesai`, `komentar[]`, dan `lampiran[]` — bukan hanya `Object.keys` tingkat atas. Perbandingan tingkat atas saja akan meloloskan `penanggungJawab: [{ nama, id, aktif }]` (bentuk `personRef` yang sudah ada dan paling mudah dipakai ulang), `komentar[].untukPengaju`, dan setiap medan baru yang digantungkan di dalam larik. Ini yang menjaga D-1 tetap benar setelah penulisnya lupa; perbandingan dangkal membuat D-1 tampak terjaga padahal tidak.
3. **`pintu.ts` tidak boleh mengimpor serialisasi kartu anggota.** Diuji dengan membaca berkasnya dan menolak impor dari `papan.ts`/`kartu.ts`. Murah, dan menangkap pelanggaran D-1 pada hari ia ditulis.
4. **Komentar internal tidak pernah sampai ke pengaju** — tidak lewat respons, notifikasi, pencarian, maupun pesan galat. Diuji dengan kartu yang punya komentar internal berisi kata unik, lalu kata itu dicari di seluruh badan respons pengaju.
5. **Nama kolom internal tidak pernah keluar.** Diuji dengan kolom bernama kata unik; kata itu tidak boleh muncul di respons maupun notifikasi pengaju.
6. **Unduh lampiran diuji dengan lima cara gagal**: lampiran kartu lain, lampiran tanpa tanda, lampiran butir ceklis, lampiran kartu orang lain yang bertanda, dan **lampiran bertanda yang sudah dihapus**. Kelimanya 404. Rutenya juga diuji membawa kepala keamanan yang sama dengan rute unduh anggota (§7.3).
7. **Pindah ruang ditolak** selama kartu punya pengaju, dan diuji — termasuk lewat aksi massal, yang tidak boleh menjadi jalan pintas (KERJA-IMPL-002 §10 nomor 2).
8. **Badan pengajuan yang berniat jahat tidak berpengaruh.** Satu uji mengirim `kolomId` kolom ruang lain, `pengaju` orang lain, `tenggatPada`, label, penanggung jawab, dan `posisi`; kartu tetap lahir di kolom masuk pintu, tanpa tenggat, tanpa label, tanpa penanggung jawab, dengan pengaju = penanda tangan.
9. **Pintu nonaktif, terhapus, dan milik ruang arsip menjawab 404**, bukan 403 atau 409.
10. **Batas §4.5 ditegakkan dalam transaksi** dan diuji dengan dua pengajuan serentak pada batas terakhir: tepat satu lolos.
11. **Kehilangan Application Access menutup seluruh jalur ini**, diuji dengan akses dicabut di tengah sesi; fail closed seperti R1.
12. **Pesan galat tidak pernah memuat isi kartu, nama kolom, atau SQL** — sama seperti R1 dan R2.
13. **Pembersih HTML yang sama** berlaku untuk uraian pengaju dan komentar pengaju, dengan berkas uji sendiri.
14. **Tidak ada pencarian pengaju di R2.1** (§6.3), jadi tidak ada kata yang bisa dipakai menebak isi ruang. `GET /kerja/cari` diuji tetap hanya menyentuh ruang yang diikuti, tidak terpengaruh kolom baru.
15. **Teks yang keluar dan masuk diuji terhadap sebutan** (D-10): komentar anggota berisi `@sebutan` di jalur pengaju tidak boleh mengirimkan `hcis:employee:` apa pun; uraian pengaju berisi sebutan ke anggota ruang tujuan tidak boleh menyimpan sebutan dan tidak boleh menghasilkan baris notifikasi.
16. **Notifikasi pengaju diuji dua arah**: baris `pengaju_*` benar-benar sampai (kriteria penerimaan nomor 9 gagal diam-diam tanpa §6.4), dan baris `sebutan` dari komentar **internal** pada kartu yang sama tidak pernah sampai.
17. **Unggah oleh pengaju berhenti setelah kartu ditutup** (§7.2), diuji — supaya kuota ruang tujuan tidak bisa dihabiskan lewat kartu yang sudah lama ditolak.
18. **`uraian_baku` pintu disucikan** (§5.1), diuji dengan skrip dan sebutan; ia dibaca setiap pemegang Application Access, bukan satu ruang.

## 11. Layar

| Layar | Isi |
| --- | --- |
| **Ajukan permintaan** (baru) | Daftar pintu aktif dikelompokkan per ruang; memilih pintu membuka formulirnya: judul, uraian terisi uraian baku, tanggal diminta, isian bertipe, lampiran |
| **Permintaan saya** (baru, di Tugas saya) | Daftar permintaan dengan status untuk pengaju; membukanya menampilkan §6.1 dan kotak komentar jalur pengaju |
| **Kartu** (anggota, berubah) | Panel pengaju: nama pengaju, tanggal diminta, isian yang dikirim, dan tombol menandai lampiran untuk pengaju. Komentar memilih jalur saat ditulis, dan jalur terlihat jelas pada tiap komentar |
| **Pengaturan ruang** (pj, berubah) | Kelola pintu dan isiannya |

Desain C berlaku penuh: cek antarmuka 320/390/1440 px, mode terang dan gelap. Komentar jalur pengaju wajib **terlihat berbeda** dari komentar internal pada pandangan pertama — anggota yang keliru jalur adalah kebocoran yang tidak bisa ditarik kembali.

## 12. Uji

Berkas uji: `apps/api/test/kerja-pintu.integration.test.ts` dan `apps/web/src/kerja/pintu.test.tsx`.

1. §10 nomor 1 — dua pengaju tidak saling melihat.
2. §10 nomor 2 — himpunan kunci respons pengaju persis.
3. §10 nomor 3 — `pintu.ts` tidak mengimpor serialisasi anggota.
4. §10 nomor 4 dan 5 — kata unik dari komentar internal dan nama kolom tidak muncul.
5. §10 nomor 6 — empat cara gagal unduh.
6. §10 nomor 7 — pindah ruang ditolak, termasuk lewat aksi massal.
7. §10 nomor 8 — badan pengajuan jahat.
8. §10 nomor 9 — pintu nonaktif/terhapus/ruang arsip 404.
9. §10 nomor 10 — batas serentak.
10. §10 nomor 11 — akses dicabut.
11. §10 nomor 15 sampai 18 — sebutan, notifikasi dua arah, unggah sesudah ditutup, `uraian_baku`.
12. §6.2 — **keenam** baris status menurut urutannya, termasuk kartu yang ditutup tanpa dipindahkan (harus `selesai`, bukan `diajukan`), kartu `ditunda` (harus `ditunda`, bukan `diterima` dan bukan `selesai`), dan kartu yang kembali ke kolom masuk.
13. §4.3 — trigger tipe isian menolak nilai yang salah kolom, pilihan di luar daftar, nilai ganda pada `pilihan`, dan baris yang seluruh nilainya kosong; `kerja_isian_jenis_beku` menolak perubahan `jenis` dan pengurangan `pilihan` setelah dipakai.
14. §7.1 — trigger jalur komentar: balasan mewarisi, perubahan ditolak.
15. §4.4 — CHECK alasan: menutup kartu berpengaju dengan `batal` tanpa alasan ditolak **lewat ketiga jalan** (tutup, pindah ke kolom `batal`, aksi massal).
16. §8 — salin tidak membawa pengaju; `bolehBatal` palsu setelah kartu pernah keluar dari kolom masuk, termasuk ketika ia sudah kembali ke sana.
17. Web: formulir isian bertipe, status, dan jalur komentar yang terlihat berbeda.

## 13. Konfigurasi (env SQ Hub API)

| Nama | Bawaan | Arti |
| --- | --- | --- |
| `KERJA_PINTU_ENABLED` | `false` | Mati: seluruh rute §3 menjawab 404 dan pintu tidak muncul di layar mana pun (D-7) |
| `KERJA_PINTU_BATAS_HARIAN` | `5` | Pengajuan per pengaju per pintu per 24 jam (§4.5) |
| `KERJA_PINTU_BATAS_LAMPIRAN` | `10` | Lampiran pengaju per kartu |
| `KERJA_PINTU_BATAS_BITA` | `52428800` | Jumlah bita lampiran pengaju per kartu |
| `KERJA_PINTU_BATAS_ISIAN` | `20` | Isian per pintu |

Keempat batas dapat diatur, bukan hanya yang pertama: angka kebijakan tidak pantas ditanam di kode, supaya mengubahnya tidak perlu rilis.

## 14. Kriteria penerimaan

Sembilan pertama disalin dari KERJA-001 §9 R2.1, semuanya dibuktikan dengan uji akses di API, bukan hanya tampilan.

1. Pengaju melihat kartunya sendiri dan tidak bisa membuka kartu lain, ceklis, label, riwayat, atau berkas ruang tujuan; semuanya 404.
2. Respons untuk pengaju tidak memuat riwayat, penanda terbaca, apresiasi, `asal`, kemajuan ceklis, atau nama kolom internal.
3. Komentar internal tidak pernah tampil ke pengaju, juga tidak lewat notifikasi atau pencarian.
4. Pengaju bisa mengunduh lampiran bertanda `untuk_pengaju` pada kartunya; lampiran lain 404.
5. Isian selain judul, uraian, `diminta_pada`, isian khusus pintu, dan lampiran yang dikirim pengaju diabaikan; pintu nonaktif 404; akses yang dicabut ditolak di lapisan platform.
6. Kartu yang dipindah papan di ruang yang sama tetap terlihat oleh pengajunya; pindah ruang ditolak.
7. Penolakan permintaan tanpa alasan ditolak sistem.
8. Status untuk pengaju mengikuti §6.2 dan tidak pernah memuat nama kolom internal; kartu yang ditutup sebagai `ditunda` menampilkan `ditunda`, bukan `diterima` dan bukan `selesai`.
9. Menggeser kartu berpengaju di kalender memberi tahu pengajunya.
10. Dengan `KERJA_PINTU_ENABLED=false`, seluruh rute §3 menjawab 404 dan tidak ada perubahan perilaku R2 sama sekali.
11. Batas §4.5 ditegakkan di database: dua pengajuan serentak pada batas terakhir menghasilkan tepat satu kartu.
12. Uji himpunan kunci §10 nomor 2 gagal bila sebuah medan ditambahkan **di tingkat mana pun** respons pengaju tanpa menambahkannya ke pohon §6.1 — termasuk medan baru di dalam `penanggungJawab[]`, `komentar[]`, atau `isian[]`.
13. Kartu berpengaju yang ditolak dengan menutupnya di tempat, tanpa dipindahkan, menampilkan `status: "selesai"` kepada pengajunya, bukan `diajukan`.
14. Pengaju menerima notifikasi `pengaju_*` kartunya, dan tidak pernah menerima baris `sebutan` yang lahir dari komentar internal pada kartu yang sama.
15. Teks apa pun yang sampai ke pengaju tidak memuat `hcis:employee:`, dan sebutan dalam teks yang dikirim pengaju tidak tersimpan serta tidak menghasilkan notifikasi.

## 15. Langkah production

Mengikuti aturan rilis owner 2026-10-27.

1. Backup `sqcore_hub` sebelum migration (dilakukan `hub-release.sh`).
2. Dry-run migration `0041` pada salinan (dilakukan gate `hub-release.sh`).
3. Rilis dengan `KERJA_PINTU_ENABLED` **mati**. Verifikasi R2 tidak berubah perilakunya.
4. Nyalakan sakelar setelah penanggung jawab ruang pertama siap membuka pintunya; jangan menyalakannya sebelum ada ruang yang mau menerima permintaan.
5. Pintu pertama dibuka **Marketing, Komunikasi & Media** (§16 nomor 3), terbatas pada ruang itu selama sepekan sebelum ditawarkan ke ruang lain.

Jangan merilis pada jam 19 UTC. Rollback: rilis sebelumnya tidak membaca kolom dan tabel baru, jadi cukup mengembalikan rilis.

## 16. Keputusan owner 14 Desember 2026

Enam hal yang ditulis sebagai asumsi `DRAFT` pada 11 Desember diputuskan owner pada 14 Desember. Tidak ada lagi `DRAFT` di dokumen ini.

| # | Keputusan | Catatan |
| --- | --- | --- |
| 1 | **Batas §4.5 dipakai apa adanya**: 5 pengajuan per pengaju per pintu per 24 jam, 10 lampiran dan 50 MB per kartu, 20 isian per pintu | Keempatnya tetap env (§13), supaya mengubahnya tidak perlu rilis kode |
| 2 | **Kartu `ditunda` ditampilkan sebagai keadaan `ditunda`** kepada pengaju, bukan `diterima` dan bukan `selesai` | D-13; KERJA-001 §6.10 nomor 6 ikut diperbarui |
| 3 | **Pintu pertama dibuka Marketing, Komunikasi & Media**, dicoba sepekan sebelum ditawarkan ke ruang lain | Sejalan dengan KERJA-001 §5 nomor 12, yang sudah menempatkan permintaan konten divisi itu di Kerja SQ |
| 4 | **`uang` disimpan `numeric(18,2)` tanpa mata uang** | Seluruh angka yayasan dalam rupiah. Mata uang lain, bila kelak ada, migration tersendiri |
| 5 | **Notifikasi pengaju tiga jenis**: `pengaju_status`, `pengaju_komentar`, `pengaju_tenggat`, lewat rute dan daftar izinnya sendiri | §6.4, D-12 |
| 6 | **`KERJA_PINTU_ENABLED` praktis satu arah** | Setelah pintu pertama dibuka, mematikannya juga memutus pengaju dari kartu yang sudah mereka ajukan. Sakelar rilis, bukan sakelar harian |

Keputusan 3 memilih Marketing karena permintaannya berulang dan mudah dibakukan jadi isian. General Affair tidak dipilih untuk yang pertama karena permintaan perbaikan sering mendesak, sehingga pintu yang lambat dijawab langsung terasa; HCM tidak dipilih karena sebagian permintaannya menyentuh data pribadi, yang pantas menunggu pintu terbukti dulu.

## 17. Yang sengaja tidak dikerjakan

- **Formulir yang dirancang pengguna akhir.** Isian bertipe dimiliki pintu dan diatur penanggung jawab ruang; tidak ada pembuat formulir.
- **SLA otomatis.** Tidak ada janji waktu yang ditegakkan mesin.
- **Permintaan dari luar Kerja SQ.** Pengaju selalu pemegang Application Access. Orang tua, calon pendaftar, dan publik lewat SPMB atau Kirim SQ.
- **Katalog isian bersama antarpintu** (D-5).
- **Pencarian untuk pengaju** (§6.3). "Permintaan saya" adalah daftar, bukan pencarian.
- **Mengubah uraian pengaju.** Beku setelah diajukan.

## 18. Dampak pada dokumen lain

| Dokumen | Perubahan |
| --- | --- |
| KERJA-001 §7.2 | Baris `kerja_pintu`, `kerja_isian`, `kerja_kartu_isian`, dan empat kolom baru ditandai "dibangun" setelah rilis |
| KERJA-001 §9 R2.1 | "Spesifikasi: KERJA-IMPL-003 (belum ditulis)" diganti rujukan ke dokumen ini |
| KERJA-001 §6.10 nomor 6 | Daftar status pengaju menjadi lima: `ditunda` ditambahkan (D-13, §16 nomor 2) |
| KERJA-001 §5 | Baris keputusan owner 14 Desember 2026 ditambahkan |
| KERJA-IMPL-001 §7.3 | Tabel izin ditambah baris pengaju, dengan rujukan ke §9 di sini |
| `docs/product/struktur-sq-suite.md` | Tidak berubah: status aplikasi Kerja SQ tidak berubah oleh R2.1 |

## Riwayat

| Tanggal | Perubahan |
| --- | --- |
| 2026-12-11 | Ditulis |
| 2026-12-11 | Review keamanan independen (KERJA-001 §11 nomor 4) dijalankan; temuannya diterapkan. Tiga kebocoran ditutup: sebutan `hcis:employee:` ikut keluar lewat teks komentar dan masuk lewat uraian pengaju (D-10), uji daftar izin hanya memeriksa kunci tingkat atas sehingga medan di dalam larik lolos (§10 nomor 2), dan notifikasi pengaju akan menumpang rute yang mengirim juga `sebutan` dari komentar internal (D-12, §6.4). Ditambah: urutan status §6.2 beserta `ditunda`, `diterima_pada` untuk pembatalan (D-11), kolom `selesai_alasan` dengan CHECK yang menutup ketiga jalan penutupan, kunci penasihat untuk batas §4.5, syarat `NOT dihapus` pada unduh, penyucian `uraian_baku`, pembekuan tipe isian, dan tiga rute lampiran yang sebelumnya hanya tersirat. Status tetap DRAFT sampai owner memutuskan angka §4.5 dan asumsi §16 |
| 2026-12-14 | **ACCEPTED.** Owner memutuskan keenam hal di §16. Satu di antaranya mengubah rancangan, bukan sekadar mengisi angka: kartu `ditunda` kini keadaan tersendiri bagi pengaju (D-13), bukan `diterima` seperti yang diusulkan DRAFT, sehingga pengaju tidak menunggu kabar yang tidak akan datang. KERJA-001 §6.10 nomor 6 diperbarui mengikutinya |
- 14 Desember 2026 — tahap A terimplementasi: migration `0041`, `pintu.ts` (jalur pengaju), `pintu-kelola.ts` (jalur penanggung jawab), alasan penolakan di ketiga jalur penutupan, jalur komentar pengaju. Lampiran pengaju (§7.3) dan layar web (§11) menyusul di tahap B dan C.
- 14 Desember 2026 — tahap B terimplementasi: lampiran pengaju (§7.3) dan penandaan lampiran anggota (§7.4). Unduhan pengaju memakai fungsi pengirim berkas yang sama dengan jalur anggota, jadi sandbox CSP, `nosniff`, dan penyandian nama berkas tidak bisa berbeda di antara keduanya. Tersisa tahap C: layar web (§11).
- 14 Desember 2026 — tahap C terimplementasi: empat layar §11 (ajukan, daftar permintaan, rincian permintaan, kelola pintu di pengaturan ruang) dan panel pengaju di kartu anggota. Tiga hal ditemukan saat cek antarmuka dan ikut diperbaiki, karena ketiganya baru terlihat di peramban: layar pengaju tidak punya jalan masuk sama sekali sampai diberi pos navigasi sendiri — memakai sorotan "Ruang" salah, sebab pengaju bisa tidak punya ruang mana pun; bilah ponsel memuat lima pos sehingga "Permintaan" dan "Persetujuan" bertabrakan di 320 px, jadi bilah dikunci empat pos dan "Lainnya" memikul titik pemberitahuan pos yang dilipat; dan `diminta_pada` yang bertipe `date` dicetak dengan jam 07.00 hasil pergeseran UTC, padahal tak ada jam yang pernah diisi. Cek antarmuka Desain C dijalankan di 320, 390, 900, dan 1440 px, terang dan gelap
