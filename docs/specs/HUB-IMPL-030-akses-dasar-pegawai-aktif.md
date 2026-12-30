# HUB-IMPL-030 — Akses dasar pegawai aktif

**Status:** `ACCEPTED` (30 Des 2026): terpasang di production sebagai `hub-da0a1064-20261230`, dan owner menerima kelima asumsi di §9 pada hari yang sama ("Ya, pakai semua"). Dibangun atas keputusan owner 26 Des 2026 ("Setuju.") bahwa bagan dan status pegawai menjadi sumber akses, dan jawaban owner 30 Des 2026 "Ya, semua pegawai" atas pertanyaan "Kerja diberikan ke semua pegawai aktif?".
**Mengubah:** baris "Staff changes" pada [roadmap dan decision register](../product/roadmap-and-decision-register.md), yang sampai hari ini melarang perubahan status pegawai memberi atau mencabut Application Access.
**Terkait:** HUB-IMPL-002 (registry dan Application Access), HUB-IMPL-013 (Identity Lifecycle), HUB-IMPL-018 (Organization Directory), HUB-IMPL-024 (aktivasi diminta HCIS), ORGAN-IMPL-002 dan ORGAN-IMPL-003 (keanggotaan organ), KERJA-IMPL-001 §7.2 dan QURAN-IMPL-001 §8.3 (dua aplikasi yang memeriksa akses).

## 1. Sebab

Hari ini setiap akses aplikasi diberikan satu per satu dengan tangan di Admin SQ. Akibatnya, di production: 97 pegawai aktif tercatat di HCIS, 14 identitas punya akses `hcis`, 2 punya `al-quran`, 1 punya `kerja-sq`. Pegawai yang sudah punya Akun SQ membuka peluncur dan tidak menemukan aplikasi yang sebetulnya memang untuk semua orang. Di arah sebaliknya, saat seseorang berhenti bekerja, aksesnya hanya hilang bila ada admin yang ingat mencabutnya.

Keputusan owner membalik aturannya: untuk aplikasi yang memang dipakai semua orang, status pegawai di HCIS yang menentukan, bukan ingatan admin.

## 2. Yang tidak berubah

- HCIS tetap pemilik fakta kepegawaian. SQ Hub membaca lewat Organization Directory (ADR-0007, HUB-IMPL-018) dan tidak pernah menulis ke HCIS.
- Permission dan peran di dalam tiap aplikasi tetap milik aplikasi itu. Yang diatur di sini hanya pintu masuk (Application Access).
- Akses tidak diturunkan dari posisi atau unit. HUB-IMPL-018 §10 tetap benar: ini berdasar **status** kepegawaian, bukan jabatan.
- Keanggotaan organ yayasan tetap diatur ORGAN-IMPL-002, dan laporan organ tetap mengikuti keanggotaan (ORGAN-IMPL-003), bukan akses aplikasi.
- Mematikan akun login tetap operasi Identity Lifecycle dengan tangan (HUB-IMPL-013). Penyelaras ini tidak pernah menyentuh akun Keycloak.

## 3. Registry

1. **`applications.akses_dasar`** — aplikasi ini diberikan otomatis kepada setiap pegawai aktif yang sudah punya Akun SQ.
2. **`applications.cabut_saat_keluar`** — aksesnya ditutup otomatis saat HCIS menyatakan orangnya tidak lagi aktif. Bawaannya menyala untuk aplikasi baru.
3. Nilai awal migrasi `0048`: `hcis`, `kerja-sq`, dan `al-quran` menyala keduanya; `organ` dimatikan `cabut_saat_keluar`-nya (asumsi C di §9); sisanya `cabut_saat_keluar` menyala, `akses_dasar` mati.
4. **`application_access.sumber`** — `manual` bila seorang manusia yang menaruhnya di keadaan sekarang, `otomatis` bila penyelaras. Semua baris yang ada saat migrasi menjadi `manual`.

Aplikasi yang diberikan otomatis **wajib** ikut dicabut otomatis. Aturan itu dipegang `applications_akses_dasar_check` di tabel dan diperiksa lagi di service: memberi tanpa pernah mengambil kembali adalah persis keadaan yang hendak dihentikan.

Kedua penanda diubah Platform Administrator dari layar Registry aplikasi, lewat `PUT /admin/applications/:key/akses-dasar` yang menuntut alasan dan same-origin. Ia terpisah dari simpan registry biasa supaya suntingan nama atau URL tidak pernah bisa menyalakan akses dasar tanpa disadari.

### 3.5 Menarik kembali saat aplikasi berhenti menjadi akses dasar

Ditambahkan 30 Des 2026 atas jawaban owner "Tarik juga": Kerja SQ baru dibuka sesuai jadwal, sedangkan delapan orang sudah terlanjur mendapatkannya pada putaran pertama.

Mematikan `akses_dasar` hanya menghentikan pemberian baru; yang sudah dibagikan tetap terbuka. Untuk menariknya, pop-up aplikasi menampilkan pilihan **"Tarik juga dari N orang yang sudah mendapatkannya otomatis"** begitu centang "Berikan otomatis" dilepas dan N lebih dari nol. `PUT /admin/applications/:key/akses-dasar` menerima `tarikOtomatis: true` hanya bersama `aksesDasar: false`; `GET` pada alamat yang sama menjawab N.

Aturannya:

1. Yang ditutup hanya baris **aktif bersumber `otomatis`** pada aplikasi itu. Akses yang diberikan manusia tetap, begitu pula aplikasi lain.
2. Baris yang ditarik tetap `sumber = 'otomatis'`, jadi ini **bukan** pencabutan tangan yang lengket (§9 B). Saat aplikasinya dijadikan akses dasar lagi, penyelaras mengembalikannya sendiri.
3. Penanda dimatikan dan akses ditarik dalam **satu transaksi** yang memegang kunci putaran. Tidak ada keadaan "penanda mati, akses masih terbuka", dan putaran yang sempat membaca penanda lama sudah selesai menulis sebelum penarikan mulai. Bila putaran tidak melepas kuncinya dalam 15 detik, jawabannya `409 AKSES_DASAR_SIBUK` dan **tidak ada yang berubah**; administrator menyimpan lagi.
4. Jejak: satu `application.akses_dasar`, satu `application_access.revoke` per orang, dan satu `application.akses_dasar_tarik` berisi jumlahnya, semuanya atas nama administrator itu dengan alasannya.
5. Orang yang aksesnya ditarik dengan cara ini tidak muncul di pengingat "akses sudah dicabut, akun masih hidup" (§8): pengingat itu hanya membaca pencabutan oleh penyelaras sendiri.

Batas yang diketahui: jalur provisioning (§4.1) tidak memegang kunci putaran. Undangan yang membaca penanda sepersekian detik sebelum penarikan bisa menulis satu pemberian sesudahnya. Baris itu terlihat sebagai N = 1 saat pop-up dibuka lagi dan bisa ditarik ulang.

Tiga hal berikut adalah pilihan pelaksana, bukan kata owner, dan berstatus `DRAFT` sampai owner mengoreksinya:

- **F.** `hcis` tidak bisa ditarik sekaligus (`409 TARIK_TIDAK_BERLAKU`, dan pilihannya tidak ditampilkan). Setiap undangan menulis akses `hcis` sebagai baris otomatis apa pun penandanya (§9 E), jadi "yang dibagikan penyelaras" di sana adalah pintu masuk hampir semua pegawai, dan tidak ada yang mengembalikannya selama penandanya mati.
- **G.** Penarikan tidak dibatasi `batas_pencabutan`: administrator melihat jumlahnya lebih dulu, dan ini bukan keputusan penyelaras.
- **H.** Platform Administrator tidak dikecualikan: yang ditarik hanya akses otomatisnya ke aplikasi itu, bukan haknya atas Admin SQ.

## 4. Penyelaras

### 4.1 Kapan berjalan

- **Setiap sinkron Organization Directory selesai** (berhasil maupun UNCHANGED). Putaran yang gagal tidak menghentikan sinkron berikutnya.
- **Saat Akun SQ pegawai diprovisikan** lewat HUB-IMPL-024. Jalur ini menggantikan pemberian `hcis` yang dahulu ditulis tangan di `staff-lifecycle`. Ia tidak menunggu Directory, karena HCIS baru saja memverifikasi pegawainya dan tautan identitas belum tentu sudah sampai ke proyeksi. Ia hanya memberi; tidak pernah mencabut. Dengan saklar `mati` hanya `hcis` yang diberi, persis seperti sebelum spesifikasi ini.
- **Atas permintaan administrator**, dari kartu di Admin SQ atau `npm run akses-dasar -- jalankan`.

### 4.2 Sasaran

- **Diberi:** identitas Akun SQ yang tertaut ke pegawai berstatus aktif menurut Directory, untuk setiap aplikasi aktif bertanda `akses_dasar`. Pegawai aktif tanpa Akun SQ tidak diberi apa pun dan **tidak dibuatkan akun**; ia hanya dihitung sebagai `tanpa_akun`.
- **Dicabut:** identitas yang tertaut ke pegawai yang kini dinyatakan tidak aktif oleh HCIS, untuk setiap aplikasi bertanda `cabut_saat_keluar` (termasuk aplikasi yang statusnya nonaktif: statusnya bisa dinyalakan lagi kapan saja).
- **Tidak disentuh sama sekali:** identitas yang tidak pernah tertaut ke seorang pegawai — akun organ yayasan, akun luar, akun uji. Perhitungan selalu berangkat dari daftar orang di Directory, jadi identitas itu tidak pernah masuk perulangannya.

**Titik buta yang diketahui.** Yang dibaca hanya `snapshot.people`. Pegawai yang **hilang** dari feed HCIS — bukan dikirim dengan `active: false` melainkan lenyap dan menjadi tombstone — tidak pernah dicabut, karena tombstone HUB-IMPL-018 tidak membawa `identityRefs`. Arah kegagalannya adalah "akses tertinggal", bukan "akses hilang", jadi ia ditutup dengan daftar pengingat di §8, bukan oleh penyelaras ini.

**Bentuk issuer.** Baris akses baru ditulis dengan issuer SQ Hub sendiri (`KEYCLOAK_ISSUER`), bukan dengan bentuk apa adanya dari snapshot HCIS: pemeriksaan akses mencocokkan issuer huruf demi huruf, jadi satu garis miring penutup di feed akan membuat ratusan pemberian tercatat tanpa satu pun berlaku. Baris yang sudah ada ditulis ulang pada bentuk issuer-nya sendiri, dan pencabutan mengenai **setiap** baris yang cocok, bukan satu saja.

### 4.3 Cara menulis

Satu fungsi murni (`hitungRencana`) menghitung selisih; satu pelaksana menerapkannya. Pemberian dan pencabutan memakai alasan tetap ("Akses dasar pegawai aktif (otomatis)" dan "Pegawai tidak lagi aktif di HCIS (otomatis)") dan aktor `system:akses-dasar`, kecuali pada jalur provisioning yang memakai aktor pemanggilnya supaya jejaknya tetap menyebut siapa yang meminta.

Aturan kelengketan dipegang di klausa `WHERE` upsert-nya, bukan hanya di perencana: antara menghitung dan menerapkan, seorang admin bisa saja mencabut dengan tangan, dan rencana harus kalah dalam perlombaan itu.

- Pemberian tidak menyentuh baris yang sudah aktif, dan tidak membuka kembali baris yang dicabut dengan `sumber = 'manual'`.
- Pencabutan hanya menutup baris yang terbuka, jadi mengulang putaran tidak menulis apa pun untuk kedua kalinya.
- Setiap perubahan menulis satu baris audit `application_access.grant`/`revoke` dengan keadaan sebelumnya di payload-nya.

### 4.4 Pengaman

Masing-masing punya uji sendiri. Empat yang pertama menutup **pencabutan** pada putaran itu; pemberian tetap jalan, karena menahannya tidak membuat siapa pun lebih aman.

1. Sinkron Directory yang memicu putaran ini gagal → `sinkron_gagal`.
2. Proyeksi lebih tua dari 15 menit → `direktori_basi` (aturan kesegaran yang sama dengan HUB-IMPL-018 §11). Yang diukur adalah waktu **tarik** (`synchronized_at`), bukan `snapshot.asOf`: ekspor HCIS yang membeku dan selalu mengirim snapshot lama yang sama tidak akan tertangkap pengaman ini. `asOf` dicatat di `rincian` setiap putaran supaya keadaan itu terlihat; ambang untuk `asOf` sendiri masih `TBD` sampai semantiknya di HCIS dipastikan.
3. Daftar orang kosong → `direktori_kosong`.
4. Jumlah pegawai aktif turun di bawah 90% jumlah pada putaran tercatat terakhir → `penyusutan_tidak_wajar` (ambang diterima owner, §9 D).
5. Rencana hendak mencabut lebih banyak dari `batas_pencabutan` (nilai awal 5, diterima owner, §9 D) → putaran berhenti **sebelum mencabut siapa pun**, hasilnya `tertahan`, sebabnya `batas_pencabutan`, dan administrator melihat tombol "Lanjutkan". Tombol itu memberi izin sekali pakai berlaku 30 menit; putaran berikut menghitung ulang dari awal, bukan menerapkan rencana lama.
6. Platform Administrator tidak pernah dicabut otomatis, dan keanggotaan adminnya tidak disentuh.

### 4.5 Idempotensi dan putaran berbarengan

Satu putaran memegang `pg_try_advisory_lock(77241030)`. Putaran kedua yang menemukannya terkunci berhenti diam-diam, tanpa baris log. Satu langkah yang gagal tidak menghentikan sisanya; jumlah kegagalan masuk ke `rincian.gagal` dan hasil putarannya menjadi `gagal`.

## 5. Saklar

`akses_dasar_setelan`, satu baris:

| | |
| --- | --- |
| `mode` | `mati` (penyelaras tidak berjalan), `laporan` (menghitung dan mencatat tanpa menulis akses), `tulis` (menerapkan). Production dimulai dari `laporan`. |
| `batas_pencabutan` | §4.4 nomor 5. |
| `lanjutkan_sampai` | izin sekali pakai dari tombol "Lanjutkan". |

Saklarnya ada di basis data, bukan di env, supaya rilis tidak pernah diam-diam menyalakan mode tulis dan owner bisa mematikannya dari layar tanpa menunggu rilis. Setiap perubahannya menulis baris audit `akses_dasar.setelan` dengan nilai sebelum dan sesudah serta alasannya: kolom `diperbarui_oleh` hanya menyimpan yang terakhir, sedangkan pertanyaan "siapa yang pernah menyalakannya" dijawab audit.

Izin "Lanjutkan" hanya habis ketika sebuah putaran benar-benar menulis pencabutan. Pada mode `laporan` tombolnya tidak ditawarkan sama sekali, karena izin yang habis tanpa satu pun akses berubah hanyalah jebakan.

## 6. Catatan putaran

`akses_dasar_putaran` menyimpan satu baris per putaran: waktu, mode, hasil, sebab, jumlah diberi/dicabut/dilewati, jumlah yang *akan* dicabut, jumlah pegawai aktif, dan `rincian` berisi angka per aplikasi. Putaran yang tidak menemukan apa pun dan tidak tertahan hanya ditulis sekali sejam, supaya tabelnya tetap terbaca.

`diberi` dan `dicabut` selalu berarti **baris yang benar-benar ditulis**; pada mode `laporan` keduanya nol dan rencananya ada di `akan_dicabut` serta `rincian.akanDiberi`. Angka di tabel ini tidak pernah mengklaim penulisan yang tidak terjadi.

## 7. Urutan menyalakan di production

1. Rilis dengan `mode = 'laporan'` (nilai migrasi).
2. **Buktikan penandanya benar-benar menyala**: `UPDATE` pada migrasi tidak berbuat apa-apa untuk aplikasi yang belum terdaftar di `applications`, jadi periksa `hcis`, `kerja-sq`, dan `al-quran` di basis data. Periksa juga `ORGAN_APPLICATION_KEY` di production: pengecualian DRAFT C ditulis untuk kunci `organ`, dan kunci lain akan membuat akses organ ikut dicabut.
3. Jalankan satu putaran, baca angkanya.
4. Bila laporannya bersih, nyalakan mode `tulis` dari kartu Admin SQ atau `npm run akses-dasar -- mode tulis`, lalu jalankan putaran dan buktikan dari basis data.

Bila laporan pertama sudah memuat pencabutan, mode tulis **tidak** dinyalakan sampai sebabnya dijelaskan kepada owner.

## 8. Layar

- **Registry aplikasi**: lencana "Akses dasar pegawai" pada kartunya; dua kotak centang dan sebuah alasan di pop-up aplikasinya, ditambah pilihan menarik akses otomatis yang sudah dibagikan (§3.5) bila penandanya sedang dimatikan dan ada yang bisa ditarik.
- **Akses aplikasi**: baris yang diatur penyelaras diberi lencana "Diatur otomatis", dengan satu kalimat yang mengatakan mencabutnya dengan tangan membuatnya tetap tercabut.
- **Registry aplikasi, di bawah daftarnya**: satu kartu berisi mode, hasil putaran terakhir dengan kalimat awam, sebab bila tertahan (yang menyebut **berapa orang** akan kehilangan akses), tombol "Lanjutkan" bila tahanannya soal batas dan modenya `tulis`, saklar tiga pilihan dengan tombol "Jalankan sekarang", dan daftar pengingat orang yang aksesnya sudah dicabut otomatis tetapi akun loginnya masih hidup (dibaca dari Keycloak, dibatasi 25 orang; bila ada yang gagal diperiksa, jumlahnya dikatakan supaya daftar yang pendek tidak terbaca sebagai "tidak ada").
- **Kerja SQ**: pegawai yang punya akses tetapi belum ada di ruang mana pun melihat penjelasan apa itu Kerja, siapa yang memasukkan orang ke ruang, dan tautan ke pintu permintaan **bila memang ada yang terbuka**.

## 9. Keputusan owner atas lima asumsi awal

Kelima butir di bawah mula-mula diambil sebagai asumsi `DRAFT`. Pada 30 Des 2026 semuanya disajikan kepada owner sebagai tabel A-E dengan pertanyaan "Lima asumsi akses dasar dipakai apa adanya?", dan dijawab **"Ya, pakai semua"**. Sejak itu kelimanya adalah aturan, bukan asumsi. Angka di butir D tetap bisa diubah Platform Administrator dari Admin SQ tanpa keputusan baru.

- **A.** Saat pegawai keluar, semua akses aplikasinya dicabut otomatis (kecuali yang penandanya dimatikan); mematikan akun login tetap dengan tangan, dengan daftar pengingat.
- **B.** Akses yang pernah dicabut dengan tangan tidak dikembalikan otomatis.
- **C.** Akses `organ` tidak ikut dicabut saat status kepegawaian berakhir, karena keanggotaan organ diatur ORGAN-IMPL-002. Ini setelan per aplikasi, bukan nama yang ditulis di kode.
- **D.** Batas pencabutan 5 orang per putaran, dan ambang penyusutan 10%.
- **E.** Provisioning memberi seluruh set dasar walaupun saklarnya masih `laporan`, dan `hcis` selalu ikut diberikan di jalur itu apa pun penandanya, supaya kontrak HUB-IMPL-024 tidak berubah diam-diam. Mode laporan ada untuk melihat akibat **borongan** sebelum ia terjadi; pemberian satu orang saat aktivasi adalah tindakan admin yang disengaja dan jumlahnya kecil. Dengan saklar `mati` jalur itu kembali memberi `hcis` saja.

## 10. Data pribadi

`akses_dasar_putaran.rincian`, log, dan keluaran CLI hanya memuat angka, kunci aplikasi, dan paling banyak delapan karakter pertama sebuah subject. Tidak pernah nama, NIP, nomor WhatsApp, alamat surel, atau subject OIDC utuh.

## 11. Jalan pulih

| Keadaan | Tindakan |
| --- | --- |
| Putaran berikutnya harus berhenti | `npm run akses-dasar -- mode mati`, atau ubah modenya dari Admin SQ. Tidak perlu rilis. |
| Akses yang sudah diberi harus ditarik | `npm run akses-dasar -- pulihkan` melaporkan setiap baris `sumber = 'otomatis'` yang masih aktif; `-- --apply` mencabutnya. Baris yang diberikan manusia tidak tersentuh. Perintah ini adalah jalan mundur, bukan putaran biasa: ia sengaja melewati batas pencabutan, kunci putaran, dan kekebalan Platform Administrator, dan ia juga mencabut baris yang lahir dari jalur provisioning. |
| Satu aplikasi berhenti menjadi akses dasar dan yang sudah dibagikan harus ditarik | Dari pop-up aplikasinya di Admin SQ (§3.5). Tidak menyentuh aplikasi lain dan tidak lengket. |
| Skema harus dibatalkan | Perintahnya ada di kepala `apps/api/migrations/0048_akses_dasar.sql`. Cabut dulu baris otomatisnya selagi kolom `sumber` masih ada. |
| Satu orang keliru dicabut | Perbaiki statusnya di HCIS, atau matikan `cabut_saat_keluar` pada aplikasi itu. Memberikannya lagi dari Admin SQ **tidak** menahan putaran berikutnya: kelengketan hanya berlaku ke arah pemberian (asumsi A sengaja mencabut juga pemberian tangan saat orangnya keluar), jadi selama HCIS masih menyatakan orang itu tidak aktif, pemberian tangan akan dicabut lagi pada putaran berikutnya. |

## 12. Uji wajib

- Perencana murni: pemberian, pegawai tanpa akun, kelengketan pencabutan manual, pencabutan saat keluar, pengecualian `organ` dan Platform Administrator, identitas yang tidak tertaut pegawai, penyamaan issuer bergaris miring.
- Terhadap PostgreSQL: putaran penuh, pengulangan tanpa tulis kedua, mode `laporan`, saklar `mati`, keempat pengaman, batas dan "Lanjutkan", audit beraktor sistem, audit perubahan saklar, patokan penyusutan yang tidak teracuni putaran tertahan, izin "Lanjutkan" yang tidak habis pada mode laporan, akses yang benar-benar berlaku walau feed mengirim issuer bergaris miring, jalur provisioning (termasuk saklar mati dan hcis yang dicabut admin), daftar pengingat, jalan pulih, dan penanda registry.
- Rute admin: keempat rute mutasi menolak origin lain dan sesi yang bukan Platform Administrator, menolak mode yang tidak dikenal dan perubahan tanpa alasan, dan penolakan itu tidak menyentuh setelan.
- Layar: kalimat mode laporan, putaran tertahan dengan dan tanpa tombol, daftar pengingat, dan layar kosong Kerja dengan serta tanpa ruang.
- Penarikan per aplikasi (§3.5), terhadap PostgreSQL: hanya baris otomatis aplikasi itu yang tertutup dan penandanya ikut mati; tidak lengket; tidak ada yang berubah selama kunci putaran dipegang; `hcis` ditolak; pengingat tidak menampilkan orang yang ditarik administrator, dengan pembanding beraktor penyelaras. Rute: satu panggilan untuk keduanya, penolakan origin dan sesi, dua jawaban 409.
