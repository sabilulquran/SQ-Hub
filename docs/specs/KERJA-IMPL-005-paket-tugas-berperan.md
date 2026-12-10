# KERJA-IMPL-005 — Paket tugas berperan

**Status:** ACCEPTED (agent, atas instruksi tetap owner 2026-10-27 dan tugas CHECKLIST-001). Isi yang belum diputuskan owner ditandai `DRAFT`.
**Aplikasi:** Kerja SQ (folder kode `kerja`), berjalan di proses Hub menurut ADR-0014 D6
**Tanggal:** 2026-12-10
**Depends on:**
- [ADR-0016](../architecture/adr/0016-templated-checklist-engine.md) — checklist bertemplat, satu bentuk data untuk HCIS dan Kerja SQ
- [KERJA-IMPL-002](KERJA-IMPL-002-r2-papan-harian.md) §6 — cetakan, tugas berulang, dan paket tugas
- ADR-0007 dan HUB-IMPL-018 — Organization Directory (jabatan, unit, pemegang jabatan)

Nomor 003 dan 004 sudah dipesan (R2.1 dan kalender ADR-0015), jadi spesifikasi ini memakai 005.

## 1. Tujuan

Paket tugas R2 hanya bisa menunjuk **orang tertentu**. Untuk kegiatan yang berulang tetapi orangnya berganti — serah terima jabatan, persiapan rapat, penerimaan pegawai di unit — penunjukan nama cepat basi: orangnya pindah, kartunya lahir tanpa penanggung jawab. KERJA-IMPL-005 menambah tiga hal pada cetakan yang sudah ada, mengikuti ADR-0016:

1. **Penugasan menurut peran** pada tiap kartu baku (§3).
2. **Tanggal acuan dan orang yang bersangkutan** saat paket tugas dijalankan (§4).
3. **Kartu tidak pernah menggantung**: kartu yang tidak menemukan orang jatuh ke orang yang menjalankan paket, dengan alasan tercatat (§5).

Tidak ada tabel baru dan tidak ada daftar orang baru. Fakta organisasi dibaca dari Organization Directory yang sudah disinkronkan ke Hub.

## 2. Bentuk data

Migration `0036_kerja_cetakan_penugasan.sql`, hanya menambah kolom yang boleh kosong:

| Tabel | Kolom | Isi |
| --- | --- | --- |
| `kerja_cetakan_kartu` | `penugasan_jenis` | `POSITION`, `UNIT`, `SUBJECT_MANAGER`, `SUBJECT`, atau kosong |
| `kerja_cetakan_kartu` | `penugasan_ref` | id jabatan (`hcis:org-position:…`) untuk `POSITION`, id unit (`hcis:org-node:…`) untuk `UNIT`, kosong untuk jenis lain |
| `kerja_cetakan_jalan` | `tanggal_acuan` | tanggal yang dipakai sebagai hari nol offset; kosong pada jalan sebelum migration ini |
| `kerja_cetakan_jalan` | `subjek` | id orang (`hcis:employee:…`) yang dibicarakan jalan itu; boleh kosong |

Constraint `kerja_cetakan_kartu_penugasan_check` memastikan pasangan jenis dan ref selalu cocok. Penugasan `PERSON` tetap memakai `kerja_cetakan_kartu_orang` seperti R2, sehingga cetakan lama tidak berubah arti.

Aturan penugasan memakai `apps/api/src/modules/kerja/checklist-engine.ts`, salinan byte-identik dari mesin aturan HCIS (ADR-0016 D1). Kesamaannya dikunci oleh `test/fixtures/checklist-conformance.v1.json` dan hash di dalamnya. Tanggal kartu dihitung dengan helper tanggal Kerja SQ yang sudah ada (offset hari kalender dari tanggal acuan, jam WIB tetap); hasilnya sama dengan `dueDate` mesin itu (A-01).

## 3. Penugasan menurut peran

Satu kartu baku membawa **paling banyak satu** aturan peran, di samping nol sampai dua puluh orang tertentu.

| Jenis | Di layar | Siapa yang ditugaskan saat kartu lahir |
| --- | --- | --- |
| `POSITION` | Pemegang jabatan | pemegang aktif jabatan itu menurut Directory |
| `UNIT` | Pimpinan unit | pemegang jabatan pimpinan unit itu (`DRAFT` A-03: jabatan aktif di unit itu yang induknya di luar unit atau tidak ada; lihat catatan di bawah) |
| `SUBJECT_MANAGER` | Atasan langsung orang yang bersangkutan | pemegang jabatan induk dari jabatan utama orang yang bersangkutan, naik melewati jabatan kosong (`DRAFT` A-05) |
| `SUBJECT` | Orang yang bersangkutan | orang yang dipilih saat paket dijalankan (§4) |

Aturan pemilihan:

- Hanya **anggota ruang dengan peran pj atau anggota** yang boleh ditugaskan, sama seperti penanggung jawab kartu biasa. Peninjau dan orang di luar ruang tidak pernah ditugaskan lewat aturan peran.
- Bila satu jabatan punya lebih dari satu pemegang, yang dipilih adalah pemegang dengan id terkecil yang memenuhi syarat (`DRAFT` A-04). Satu kartu punya satu penanggung jawab yang lahir dari aturan.
- Jabatan dan unit diperiksa **saat cetakan disimpan**: harus ada dan aktif di Directory. Bila tidak, simpan ditolak `penugasan_tidak_sah`. Jabatan yang belakangan dihapus atau dinonaktifkan di HCIS tetap tersimpan di cetakan; penyunting menandainya `tersedia: false` dan kartu yang lahir jatuh ke pemilik (§5).
- Pemilih jabatan dan unit di penyunting memakai `GET /api/kerja/ruang/:id/peran-organisasi?q=…`, hanya untuk pj ruang. Jawabannya hanya nama jabatan, nama unitnya, dan nama unit, paling banyak dua puluh tiap jenis. Tidak ada daftar orang.
- Directory yang belum pernah tersinkron membuat simpan cetakan yang memakai jabatan/unit, pemilih, dan jalan cetakan yang memakai aturan peran gagal tertutup dengan `503 directory_belum_tersedia`. Cetakan tanpa aturan peran tidak membaca Directory dan berjalan seperti R2.
- **Tugas berulang tidak tentang siapa pun.** Cetakan berjadwal yang memakai `SUBJECT` atau `SUBJECT_MANAGER` ditolak saat disimpan (`penugasan_tidak_sah`), dan penyunting tidak menawarkan kedua pilihan itu untuk tugas berulang.
- **Catatan A-03.** Directory belum menerbitkan jabatan pimpinan tiap unit, sehingga Kerja SQ menyimpulkannya dari pohon jabatan: setiap jabatan aktif di unit itu yang induknya di luar unit dihitung pimpinan. Pada struktur yang punya jabatan staf langsung di bawah jabatan unit lain (misalnya bendahara unit yang melapor ke kepala bidang), jabatan staf itu ikut terhitung. HCIS memakai pengikatan `LEADER` dari ORG-004, jadi aturan `UNIT` yang sama bisa menghasilkan orang berbeda di kedua aplikasi. Perbedaan ini `DRAFT` sampai Directory menerbitkan jabatan pimpinan tiap unit; sampai saat itu, pilih `POSITION` bila jabatan pimpinannya sudah jelas.
- *Jadikan paket tugas* dari kartu yang sudah ada (KERJA-IMPL-002 §6.4) tidak membuat aturan peran; orangnya ikut sebagai orang tertentu seperti sebelumnya.

## 4. Menjalankan paket tugas

`POST /api/kerja/cetakan/:id/jalankan` kini menerima badan opsional:

```json
{ "tanggal_acuan": "2026-12-01", "subjek": "hcis:employee:…" }
```

- **`tanggal_acuan`** adalah hari nol offset — misalnya tanggal rapat, tanggal pegawai mulai bekerja, atau tanggal serah terima. Tanpa isian, tanggal acuan adalah hari tombol ditekan (WIB), persis seperti KERJA-IMPL-002 §6.2. Tanggal harus tanggal kalender yang nyata dan paling jauh 365 hari dari hari ini, ke depan atau ke belakang (`tanggal_acuan_tidak_sah`). Batas itu sama dengan batas offset di mesin aturan.
- **`subjek`** adalah orang yang dibicarakan paket itu dan harus anggota ruang (`subjek_bukan_anggota`). Tanpa subjek, aturan `SUBJECT` dan `SUBJECT_MANAGER` tidak menemukan orang dan kartunya jatuh ke pemilik (§5).
- Badan kosong atau tanpa badan tetap sah, jadi klien R2 tidak berubah.
- Jalan menyimpan `tanggal_acuan` dan `subjek`; riwayat jalan di pop-up cetakan menampilkannya.
- **Tugas berulang** tetap tidak dijalankan dengan tombol. Tanggal acuannya adalah tanggal periode (KERJA-IMPL-002 §6.3) dan tidak pernah punya subjek.

Jam bawaan tetap 08.00 WIB untuk mulai dan 16.00 WIB untuk tenggat (KERJA-IMPL-002 §6.2, `DRAFT`). Offset dihitung dalam hari kalender (`DRAFT` A-01).

## 5. Kartu yang tidak menemukan orang

Kartu baku yang **menunjuk seseorang** — orang tertentu atau aturan peran — tetapi akan lahir tanpa penanggung jawab mengikuti urutan ini:

1. Orang tertentu yang masih pj/anggota ruang ditugaskan seperti R2.
2. Aturan peran diselesaikan; orang yang ditemukan ditambahkan bila belum ada.
3. Bila tetap tidak ada orang, kartu diberikan kepada **pemilik jalan**, yaitu orang yang menekan *Jalankan sekarang* (selama ia masih pj/anggota ruang). Riwayat `tambah_orang` mencatat `pemilik: true` dan alasannya.
4. Jalan yang tidak dihadiri orang — tugas berulang — tidak punya pemilik. Kartunya lahir tanpa penanggung jawab dan muncul di daftar "yatim" pj ruang (`GET /api/kerja/ruang/:id/yatim`, dengan `orang: null` dan `alasan`) sampai seseorang ditugaskan, kartunya ditutup, atau diarsipkan; riwayat `dibuat` mencatat `tanpa_penanggung_jawab` dengan alasannya.

Alasan yang dicatat (kode mesin, di layar memakai teks Indonesia):

| Kode | Di layar |
| --- | --- |
| `POSITION_VACANT` | jabatannya kosong atau tidak aktif |
| `UNIT_WITHOUT_LEADER` | unitnya tidak punya pimpinan |
| `NO_MANAGER` | atasannya tidak tercatat |
| `NO_SUBJECT` | tidak ada orang yang bersangkutan |
| `NOT_ELIGIBLE` | orangnya bukan anggota ruang |
| `PERSON_INACTIVE` | orangnya tidak aktif |
| `RULE_INVALID` | aturan penugasannya tidak sah |

Kartu baku yang sejak awal **tidak menunjuk siapa pun** tetap lahir tanpa penanggung jawab, sesuai yang ditulis penyusunnya, dan tidak jatuh ke pemilik.

**Perubahan terhadap KERJA-IMPL-002 §6.2.** Di R2, paket tugas yang semua orang tertentunya sudah keluar dari ruang melahirkan kartu tanpa penanggung jawab. Sejak KERJA-IMPL-005, pada jalan manual kartu itu jatuh ke orang yang menjalankannya dengan alasan `NOT_ELIGIBLE`. Tugas berulang tidak berubah. KERJA-IMPL-002 §6.2 diberi catatan yang menunjuk ke bagian ini.

## 6. Yang sengaja tidak dikerjakan

- **WhatsApp untuk kartu Kerja SQ.** Directory tidak memuat nomor telepon dan KERJA-IMPL-002 §7 belum dibangun; pengingat tetap in-app H−1 seperti sekarang (ADR-0016 D6).
- **Ketergantungan antarkartu.** Urutan kartu di cetakan sudah menjadi urutan kerja (ADR-0016 D5).
- **Lebih dari satu aturan peran per kartu**, dan pustaka tugas terpisah: *Jadikan paket tugas* sudah berperan sebagai pustaka.
- **Menulis ulang penanggung jawab kartu yang sudah lahir** ketika struktur organisasi berubah. Kartu adalah salinan hidup; perubahan sesudahnya dilakukan orang di kartu itu.

## 7. Uji

- `test/kerja.checklist-engine.unit.test.ts` — mesin aturan terhadap vektor bersama dan hash berkas.
- `test/kerja.integration.test.ts` › *KERJA-IMPL-005 paket tugas berperan* — jabatan, atasan, subjek, jabatan kosong, peninjau yang tidak memenuhi syarat, offset dari tanggal acuan, badan kosong, validasi `tanggal_acuan_tidak_sah`/`subjek_bukan_anggota`/`penugasan_tidak_sah`, pemilih khusus pj, tugas berulang tanpa pemilik dan daftar yatimnya, penolakan aturan subjek pada tugas berulang, gagal tertutup tanpa Directory (simpan, jalan, pemilih, dan periode berjadwal yang diulang, bukan hilang), peninjau yang tidak boleh menjalankan, dan orang tertentu yang semuanya sudah keluar.

## 8. Rilis dan pemulihan

- Fitur ini ikut rilis Kerja SQ R2 yang belum dirilis ke production (STRUKTUR-001 §5); tidak ada flag sendiri.
- Migration hanya menambah kolom kosong. Pemulihan: kolom boleh dibiarkan (kode lama tidak membacanya) atau dibuang dengan SQL di kepala berkas migration setelah aplikasi dikembalikan ke versi sebelumnya.

## Riwayat

| Tanggal | Perubahan |
| --- | --- |
| 2026-12-10 | Pertama, bagian dari CHECKLIST-001 (ADR-0016). |
| 2026-12-10 | Hasil review independen: kartu tanpa penanggung jawab dari tugas berulang masuk daftar yatim; aturan subjek ditolak pada tugas berulang; catatan A-03 tentang perbedaan pimpinan unit dengan HCIS; uji gagal tertutup. |
