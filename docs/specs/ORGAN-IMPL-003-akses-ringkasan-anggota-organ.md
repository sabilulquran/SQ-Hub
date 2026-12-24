# ORGAN-IMPL-003 — Anggota organ langsung melihat laporan nyata

**Status:** `DRAFT`, revisi 2 (24 Des 2026). Revisi 1 (pagi 24 Des, SQ-Hub #375) memberi Application Access ke setiap aplikasi yang menerbitkan ringkasan. Owner meluruskan maknanya: "saya kira akses itu adalah akses ke aplikasi dalam konteks menggunakan aplikasi hcis seperti pegawai (krn ada beberapa pengurus yayasan yg digaji seperti pegawai) bukan akses data". Revisi 2 memisahkan dua hal itu.
**Mengubah:** ORGAN-IMPL-002 §3.1 dan §4 (akses aplikasi di formulir organ), ORGAN-IMPL-001 §3 (kartu yang tidak dikembalikan aplikasi).
**Terkait:** HCIS ORG-010-Q, Aset SQ ASQ-003 §3.5, Karir SQ REC-IMPL-007 §5. Masing-masing memakai fakta di §2.3 untuk aturannya sendiri.

## 1. Sebab

Satu baris `application_access` dipakai untuk dua hal sekaligus:
- pintu masuk aplikasi untuk staf: peluncur dan ruang kerja;
- syarat Portal Organ meminta ringkasan.

Admin membaca centang aplikasi di formulir organ sebagai "boleh memakai aplikasinya seperti pegawai", jadi wajar tidak mencentang HCIS dan Aset untuk anggota yang bukan pegawai. Akibatnya Portal Organ tidak meminta ringkasan apa pun. Selain itu, setiap aplikasi menuntut hak di sisinya sendiri:
- HCIS: akun terpetakan dengan akses dewan;
- Aset: `asset.governance.view`;
- Karir: peran `governance_viewer`.

Anggota baru tidak punya satu pun. Akibatnya semua kartu jatuh ke angka contoh tanpa penjelasan.

## 2. Aturan (`DRAFT`)

1. **Laporan ikut keanggotaan.** Setiap anggota organ yang efektif hari ini boleh membaca laporan tata kelola setiap aplikasi lewat Portal Organ. Laporan itu terdiri dari ringkasan, dan, bila aplikasinya menyediakan, daftar pegawai enam kolom ORG-014. Membaca saja: bukan memutuskan. Ketiga organ sama (keputusan owner 17 Okt 2026). **Rincian gaji per orang tidak pernah ikut** (HCIS ADR-0008, `payroll.governance.results.read`): izin itu tetap diberikan satu per satu, dan tidak ada jalur yang memberikannya sebagai akibat keanggotaan.
2. **Keanggotaan tidak memberi akses memakai aplikasi.** Tambah anggota hanya memberi Portal Organ (pintu masuknya). Formulir tidak lagi menerima atau menawarkan daftar aplikasi, dan ubah anggota tidak memberi atau mencabut akses aplikasi apa pun. Memakai sebuah aplikasi sebagai staf, misalnya pengurus yang digaji seperti pegawai, mengikuti data pegawainya di HCIS dan Akses aplikasi biasa di Admin SQ, pada Akun SQ yang sama.
3. **SQ Hub memegang faktanya, aplikasi memegang aturannya.**
   - Hub menerbitkan `POST /internal/v1/organ-membership/check`, dengan token mesin yang sama dengan `/internal/v1/application-access/check`.
   - Badan: `{"identity":{"issuer","subject"}}`.
   - Jawaban: `{"member":true,"organ":"pembina|pengurus|pengawas"}` atau `{"member":false,"organ":null}`, dengan `no-store`.
   - Fakta = keanggotaan aktif dengan `term_start <= hari ini <= term_end` (WIB).
   - Aplikasi melayani laporan untuk anggota **tanpa mensyaratkan Application Access aplikasinya**. Sebaliknya, Application Access atau peran staf tidak membuka Portal Organ, karena Portal Organ hanya menerima anggota efektif.
   - Hub tidak terjangkau berarti 503, tidak pernah izin.
4. **Portal Organ meminta laporan ke setiap aplikasi aktif yang menerbitkannya**, tanpa melihat Application Access ke aplikasi itu. Aplikasinya yang memutuskan. Pintu Portal Organ (Application Access ke `organ`) tetap disyaratkan di setiap permintaan laporan: itulah yang dicabut admin untuk menghentikan satu anggota membaca laporan. Halaman Keputusan tidak berubah: memutuskan tetap butuh akses dan peran di aplikasinya.
5. **Pembersihan revisi 1.**
   - Akses yang sempat diberikan revisi 1 bertanda `[ikut keanggotaan organ]` di alasannya.
   - `npm run organ:access-cleanup` melaporkan akses bertanda yang masih aktif. `-- --apply` mencabutnya dengan aktor `system:organ-access-cleanup`.
   - Portal Organ dan akses tanpa tanda (akses kerja pegawai, atau yang diberi admin dengan tangan) tidak pernah disentuh.
   - Keluar dengan kode 1 bila ada yang gagal. Jalan mundur: beri lagi baris yang tercetak `revoked`.
   - Mengakhiri atau menghapus keanggotaan pegawai (jalur A) tetap mencabut akses bertanda lebih dulu dan Portal Organ terakhir, supaya pengulangan otomatis tidak melewatkannya. Jalur B tetap mencabut semuanya lewat offboarding (ORGAN-IMPL-002 §5).

## 3. Layar

- **Formulir tambah anggota.** Menjelaskan dengan kalimat awam apa yang didapat: Portal Organ berisi laporan ringkas tiap aplikasi, ikut keanggotaan, tidak membuka aplikasinya untuk dipakai, tanpa rincian gaji per orang. Bila orang itu ditemukan sebagai pegawai, ditambahkan bahwa aplikasi yang ia pakai untuk bekerja tetap mengikuti akses pegawainya.
- **Detail anggota.** Menampilkan pintu masuk Portal Organ, hasil terakhir laporan tiap aplikasi, dan keterangan "juga memakai … sebagai pegawai" bila memang ada. Tidak ada kotak "pulihkan akses".
- **Portal Organ.** Aplikasi yang menolak (403) disebut dengan kalimat sederhana: "… belum mengizinkan akun Anda membaca laporannya. Pengelola … perlu memeriksanya." Angka contoh tidak dipakai diam-diam. Aplikasi yang belum menerbitkan laporan sama sekali tetap memakai contoh bertanda "contoh".
- **Kartu snapshot.** Bentuk barunya: `{ state: "withheld", name, reason: "refused" }`.

## 4. Uji wajib

- **Rute fakta:** anggota, bukan anggota, tanpa token, klien ditolak, badan salah, dan rute tidak ada bila sumbernya tidak dipasang.
- **Tambah anggota:** hanya memberi Portal Organ, dan daftar aplikasi ditolak.
- **Ubah anggota:** tidak memberi dan tidak mencabut akses.
- **Akhiri atau hapus keanggotaan jalur A:** mencabut yang bertanda dan meninggalkan akses kerja. Pengulangan masa jabatan berjalan sampai yang bertanda habis.
- **Pembersihan:** laporan tanpa mencabut, mencabut saat `--apply`, Portal Organ tidak disentuh, kegagalan dilaporkan.
- **Snapshot:** semua aplikasi yang menerbitkan diminta tanpa melihat akses, dan 403 menjadi `refused`.
- **Layar:** kalimat di formulir, detail, Ringkasan, baris aplikasi, dan halaman aplikasi.

## 5. Rilis dan rollback

1. HCIS, Aset SQ, Karir SQ dirilis lebih dulu, dengan aturan baru §2.3: laporan untuk anggota tanpa Application Access.
2. Lalu Hub.
3. Lalu pembersihan: dry-run, kemudian `--apply`.

Urutan sebaliknya aman tetapi sementara menampilkan "belum mengizinkan" untuk anggota tanpa akses. Rollback Hub: rilis sebelumnya. Akses yang dicabut pembersihan diberikan lagi dari daftar yang tercetak. Tanpa migrasi.
