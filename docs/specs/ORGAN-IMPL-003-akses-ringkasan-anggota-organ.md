# ORGAN-IMPL-003 — Anggota organ langsung melihat ringkasan nyata

**Status:** `DRAFT` (default agent, 24 Des 2026; owner belum memutuskan rinciannya). Diminta owner setelah uji 24 Des: "dasbor organ contoh semua ya tidak ada yg nyata?".
**Mengubah:** ORGAN-IMPL-002 §3.1 dan §4 (akses aplikasi dipilih admin), ORGAN-IMPL-001 §3 (kartu yang tidak dikembalikan aplikasi).
**Terkait:** HCIS ORG-010, Aset SQ ASQ-003, Karir SQ REC-IMPL-007 (masing-masing memakai fakta di §2 untuk aturannya sendiri).

## 1. Sebab

Anggota organ yang ditambahkan lewat SQ Hub → Organ Yayasan hanya mendapat Application Access untuk aplikasi yang dicentang di formulir, dan setiap aplikasi yang menerbitkan ringkasan tata kelola menuntut hak di sisinya sendiri: HCIS akun terpetakan dengan akses dewan, Aset principal dengan `asset.governance.view`, Karir peran `governance_viewer`. Anggota baru tidak punya satu pun, sehingga Portal Organ tidak menerima ringkasan apa pun dan semua kartu jatuh ke angka contoh tanpa penjelasan.

## 2. Aturan (`DRAFT`)

1. **Setiap anggota organ yang efektif hari ini boleh membaca ringkasan tata kelola setiap aplikasi.** Membaca saja: bukan memutuskan, bukan daftar pegawai, bukan gaji. Ketiga organ sama (keputusan owner 17 Okt 2026).
2. **Akses aplikasi ikut keanggotaan.** Tambah anggota selalu memberi Portal Organ dan semua aplikasi yang menerbitkan ringkasan; formulir tidak lagi menawarkan pilihan. Ubah anggota hanya memulihkan yang belum ada (`applicationKeys` apa pun berarti "pulihkan"), tidak pernah mencabut selama keanggotaan berjalan. Setiap akses yang diberikan karena keanggotaan menyimpan tanda `[ikut keanggotaan organ]` di alasannya. Mengakhiri atau menghapus keanggotaan pegawai (jalur A) mencabut Portal Organ dan hanya akses yang bertanda itu; akses kerja pegawai (tanpa tanda) tetap. Jalur B tetap mencabut semuanya lewat offboarding (ORGAN-IMPL-002 §5). Kotak "pulihkan" di halaman ubah tidak tercentang bawaan, supaya pencabutan yang disengaja admin tidak dibatalkan tanpa sadar.
3. **SQ Hub memegang faktanya, aplikasi memegang aturannya.** Hub menerbitkan `POST /internal/v1/organ-membership/check` (token mesin yang sama dengan `/internal/v1/application-access/check`): badan `{"identity":{"issuer","subject"}}`, jawaban `{"member":true,"organ":"pembina|pengurus|pengawas"}` atau `{"member":false,"organ":null}`, `no-store`. Fakta = keanggotaan aktif dengan `term_start <= hari ini <= term_end` (WIB). Tiap aplikasi menanyakannya hanya bila jalur lamanya menolak karena belum terpetakan atau belum punya peran tata kelola; Hub tidak terjangkau berarti 503, tidak pernah izin.
4. **Isi susulan.** `npm run organ:access-backfill` melaporkan akses yang belum ada untuk anggota efektif; `-- --apply` memberikannya dengan aktor `system:organ-access-backfill`. Tidak pernah mencabut, dan tidak memberi ulang akses yang pernah dicabut (dilaporkan `kept_revoked`). Akses yang diberikannya juga bertanda. Keluar dengan kode 1 bila ada yang gagal. Jalan mundur: cabut baris yang tercetak `granted`.

## 3. Layar Portal Organ

Aplikasi yang menerbitkan ringkasan tetapi tidak menyajikannya untuk anggota ini tidak lagi diam-diam diganti angka contoh:
- **Belum punya akses** (Hub belum memberikan aplikasinya): "Akun Anda belum diberi akses ke …, minta admin SQ Hub memulihkan akses Anda di halaman Organ Yayasan."
- **Aplikasi menolak** (aplikasi menjawab 403): "… belum mengizinkan akun Anda membaca ringkasannya. Pengelola … perlu memeriksanya."
- Aplikasi yang belum menerbitkan ringkasan sama sekali tetap memakai contoh bertanda "contoh".

Kartu snapshot bertambah satu bentuk: `{ state: "withheld", name, reason: "no_access" | "refused" }`.

## 4. Uji wajib

Rute fakta: anggota, bukan anggota, tanpa token, klien ditolak, badan salah, rute tidak ada bila sumbernya tidak dipasang. Tambah memberi semua aplikasi ringkasan; ubah memulihkan dan tidak mencabut; kunci asing tetap ditolak. Isi susulan: laporan tanpa memberi, memberi saat `--apply`, kegagalan dilaporkan. Snapshot: 403 menjadi `refused`, aplikasi yang tidak diberikan menjadi `no_access` tanpa permintaan ke aplikasinya. Layar: kalimat di Ringkasan, baris aplikasi, dan halaman aplikasi.

## 5. Rilis dan rollback

Hub dirilis lebih dulu (rute fakta harus ada sebelum aplikasi menanyakannya), lalu isi susulan (dry-run, lalu `--apply`), lalu HCIS, Aset SQ, Karir SQ. Rollback Hub: rilis sebelumnya; akses yang diberikan isi susulan dicabut dari daftar yang tercetak. Tanpa migrasi.
