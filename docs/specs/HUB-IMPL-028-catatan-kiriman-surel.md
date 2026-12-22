# HUB-IMPL-028 — Catatan kiriman surel Akun SQ

**Status:** `DRAFT` 2026-12-19. Dibangun atas keputusan owner 2026-12-19 (lewat sesi penugas):
"SQ Hub mengirim sendiri lewat SMTP dan menyimpan kode balasan server surat".

## 1. Mengapa

Pada 17–18 Desember 2026 empat undangan aktivasi tercatat terkirim dan tidak satu pun sampai.
Yang bisa kita katakan tentang salah satunya — pegawai dengan NIP berakhiran `1181` — hanyalah
"Keycloak diminta mengirim dan tidak menolak". Itu saja yang kita punya, karena:

- SQ Hub dan HCIS **tidak punya pengirim surel sama sekali**; semua surel berangkat dari Keycloak.
- Keycloak hanya mencatat admin event `execute-actions-email`; balasan server surat tidak disimpan.
- Folder Terkirim `akun@` kosong, dan itu wajar: SMTP tidak meninggalkan salinan IMAP.
- Jejak yang sesungguhnya ada di cPanel → Email → Track Delivery, yang tidak bisa dibaca dari
  aplikasi, dan yang hanya owner bisa buka.

Jadi pertanyaan "kenapa tidak sampai" tidak bisa dijawab dari dalam SQ Suite. HUB-IMPL-028
memberi SQ Hub catatan kirimannya sendiri, yang bisa dibaca tanpa membuka cPanel.

## 2. Keputusan rancangan: satu token, bukan dua

Hari ini ada **dua sistem token** untuk hal yang sama:

| | Token | Yang memegang | Yang membatalkannya |
|---|---|---|---|
| Tautan WhatsApp (HUB-IMPL-027) | baris `staff_activation_links` | SQ Hub | `consume()`, indeks unik parsial |
| Surel undangan (AUTH-002-INVITE) | `execute-actions-email` | Keycloak | kata sandi sudah dibuat, **atau alamat surelnya dikosongkan** |

Begitu SQ Hub mengirim surelnya sendiri, surel itu **harus** membawa tautan SQ Hub: tautan
Keycloak dibuat dan dikirim oleh Keycloak sendiri, URL-nya tidak pernah kita pegang. Jadi
"mengirim sendiri" dan "satu token" adalah satu keputusan, bukan dua.

**Jaminan saling menggugurkan menjadi lebih kuat, bukan lebih lemah.** Sesudah perubahan ini
kedua tautan adalah baris pada tabel yang sama untuk identitas yang sama, sehingga:

1. Indeks unik parsial `(issuer, subject) WHERE consumed_at IS NULL AND revoked_at IS NULL`
   menjamin **paling banyak satu tautan hidup per identitas**, apa pun salurannya. Menerbitkan
   tautan surel mencabut tautan WhatsApp yang hidup, dan sebaliknya, dalam satu transaksi di
   bawah advisory lock (diuji di Postgres, `staff-activation-store.integration.test.ts`).
2. Penukarannya satu `UPDATE` atomik (`consume()`), juga diuji di Postgres.
3. `setActivationPassword` tetap menolak bila `UPDATE_PASSWORD` tidak lagi menunggu — penjaga
   kedua yang berdiri sendiri.

Perubahan skemanya hanya satu baris: `staff_activation_links.channel` yang semula hanya menerima
`whatsapp` kini menerima `email` juga. Indeks, kunci, dan penukarannya tidak disentuh, dan
migration 0045 menambahkan uji Postgres yang membuktikan kedua arah penggugurannya.

Membuka tautan surel membuktikan **alamat yang tautannya dikirimi**, persis seperti `VERIFY_EMAIL`
milik Keycloak pada jalur lama, jadi `emailVerified` kami bubuhkan sendiri — tetapi hanya bila
alamat Akun SQ masih sama dengan alamat yang kami tulisi. Bila alamatnya berganti setelah tautan
terbit, yang terbukti bukan alamat yang sekarang, dan tidak ada yang dibubuhkan. Tautan WhatsApp
tetap hanya membuktikan nomornya.

Pengirimannya juga tidak boleh terbaca berhasil kalau tidak berhasil: bila server surat menolak
atau tidak bisa dihubungi, barisnya ditulis lebih dulu (itu buktinya), tautan yang tidak jadi
berangkat dicabut, lalu galatnya dilempar supaya layar HC mengatakan gagal. Jalur SQ Hub juga
menolak persis apa yang ditolak jalur Keycloak (`IDENTITY_ACTION_NOT_PENDING`), supaya "kirim
instruksi password" pada akun yang kata sandinya sudah ada tidak mencabut tautan hidup milik
pegawai.

Yang **hilang** justru bagian paling rapuh dari rancangan lama: mengosongkan alamat surel di
Keycloak sebagai cara mencabut token. Itu bertumpu pada pembacaan sumber Keycloak 26.7.2 (klaim
`eml` pada `AbstractActionTokenHandler.verifyEmail`) dan membuat pegawai kehilangan jalur
pemulihan kata sandinya. Untuk tautan yang diterbitkan sesudah perubahan ini, mekanisme itu tidak
dipakai lagi.

**Masa peralihan.** Token `execute-actions-email` yang sudah terbit sebelum perubahan ini masih
hidup paling lama 12 jam. Penjagaan bersyarat yang sudah ada (mengosongkan alamat hanya bila
`staff_identity.password_initialization` terakhir lebih muda dari 12 jam) menangani persis hal itu
dan mati dengan sendirinya begitu Keycloak berhenti mengirim. Tidak ada yang perlu dihapus.

**Yang tidak disentuh:** "Lupa kata sandi" Keycloak tetap memakai SMTP realm dan tokennya sendiri.
Itu kebutaan terpisah dan bukan bagian dari HUB-IMPL-028; dicatat sebagai V1 di §7.

## 3. Saklar, supaya jalur kredensial baru tidak dinyalakan diam-diam

`AKUN_MAIL_MODE` menentukan dari mana surel aktivasi berangkat:

| Nilai | Siapa yang mengirim | Tautan di dalamnya | Yang tercatat |
|---|---|---|---|
| `keycloak` (bawaan) | Keycloak | `execute-actions-email` | "diminta", dan apakah Keycloak menolak |
| `smtp` | SQ Hub | `/aktivasi#t=…` milik SQ Hub | **balasan server surat** (alamat di dalamnya tersamar) |
| `log` | tidak ada (pengembangan dan uji) | sama seperti `smtp` | "tidak dikirim (mode log)" |

Production menyala di `keycloak` saat rilis dan hanya pindah ke `smtp` sesudah satu surel uji
berhasil. Dengan begitu rilisnya sendiri tidak mengubah jalur aktivasi siapa pun.

Kredensialnya mengikuti pola yang sudah ada di Karir SQ, dengan awalan `AKUN_` supaya kotak surat
Akun SQ tidak tertukar dengan kotak surat aplikasi lain di mesin yang sama: `AKUN_MAIL_MODE`,
`AKUN_MAIL_FROM`, `AKUN_SMTP_HOST`, `AKUN_SMTP_PORT`, `AKUN_SMTP_SECURE`, `AKUN_SMTP_USER`,
`AKUN_SMTP_PASSWORD`. Tidak ada tempat penyimpanan kredensial baru; nilainya hanya di
`/data/local/ubuntu26/srv/sq-hub/shared/final.env` di Mi8.

### 3.1 Kalau satu kunci pun tidak diisi

`AKUN_MAIL_MODE` bawaannya **`keycloak`** (`config.ts`: `.default("keycloak")`), dan pada mode itu
`loadStaffMailConfig` langsung mengembalikan `{ mode: "keycloak" }` **sebelum satu kunci SMTP pun
dibaca**. Jadi env tanpa satu pun kunci `AKUN_*` berarti surel aktivasi tetap dikirim Keycloak,
persis seperti sebelum HUB-IMPL-028. Dipasang oleh uji `defaults to keycloak, so a release changes
nobody's activation path`.

Kelalaian yang berbahaya bukan "tidak mengisi apa-apa", melainkan **mengisi `AKUN_MAIL_MODE=smtp`
dengan salah satu dari `AKUN_SMTP_HOST`, `AKUN_SMTP_USER`, `AKUN_SMTP_PASSWORD` kosong**. Di situ
`loadStaffMailConfig` melempar galat, dan karena `server.ts` memanggilnya saat boot, **API tidak
mau hidup sama sekali** — gagal keras, bukan diam-diam mati. Pengawas akan terus mencoba
menghidupkannya; kembalikan env-nya lalu jalankan ulang.

### 3.2 Kalau kata sandinya salah ketik

Gejalanya terbaca di catatan kiriman, satu baris per percobaan:

| Yang terlihat | Artinya |
|---|---|
| `status=rejected`, `error_code=535`, balasan `535 Incorrect authentication data` | Kata sandinya salah. Server surat menolak otentikasinya, tidak ada surel yang berangkat. |
| `status=failed`, `error_code=ETIMEDOUT` atau `ECONNREFUSED` | Bukan kata sandinya; host atau port yang tidak terjangkau. |

Pada keduanya pegawai **tidak** menerima apa pun, HC melihat baris merah, dan tautan yang sudah
terlanjur diterbitkan digugurkan di tempat (`revokeLive(..., "send_failed")`) sehingga tidak ada
tautan hidup yang menggantung. Permintaannya sendiri dijawab `502 MAIL_SEND_FAILED`.

Mengembalikan keadaan, satu langkah, tanpa menyentuh kata sandinya:

```sh
ssh mi8vps-root
F=/data/local/ubuntu26/srv/sq-hub/shared/final.env
sed -i 's/^AKUN_MAIL_MODE=smtp$/AKUN_MAIL_MODE=keycloak/' "$F"
sh /data/local/mi8vps/sq-corectl.sh restart hub
```

`sq-corectl.sh restart` menerima **satu** layanan, dan cukup `hub`: hanya API yang membaca
`AKUN_MAIL_MODE`, `hub-web` tidak perlu disentuh.

Sesudah itu pengiriman kembali ke Keycloak seperti sebelumnya; kunci `AKUN_SMTP_*` boleh tetap
tertinggal di env karena mode `keycloak` tidak pernah membacanya. Perbaiki kata sandinya dengan
`/data/local/mi8vps/akun-smtp-set.sh` (skrip itu tidak menyentuh `AKUN_MAIL_MODE`), lalu nyalakan
lagi dengan urutan yang sama: satu surel uji dulu, pindah mode sesudah balasannya tersimpan.

## 4. Apa yang dicatat, dan apa yang tidak

Satu baris `staff_mail_deliveries` per percobaan kirim.

| Kolom | Isi |
|---|---|
| `identity_issuer`, `identity_subject` | identitas Akun SQ penerima |
| `employee_ref` | rujukan pegawai HCIS, supaya baris tetap terbaca bila identitasnya berubah; bukan NIP, yang tidak ada di semua jalur |
| `kind` | `activation`, `email_verification`, `test` |
| `to_masked` | alamat tersamar, mis. `pa•••@g•••.com` |
| `transport` | `smtp`, `keycloak`, `log` |
| `status` | `sent`, `rejected`, `failed`, `handed_to_keycloak` |
| `server_reply` | balasan server surat, dipotong 500 aksara; alamat surel di dalamnya ikut disamarkan |
| `error_code` | kode ringkas untuk disaring (`550`, `ETIMEDOUT`, …) |
| `requested_by_ref` | siapa yang memintanya |
| `occurred_at` | kapan |
| `sent_copy_status`, `sent_copy_detail`, `sent_copy_at` | hasil salinan di folder Sent (§5b): `pending`, `saved`, `failed`, atau NULL bila tidak dicoba |

**Tidak pernah dicatat:** tautan aktivasi, tokennya, kata sandi, isi surel, dan alamat surel utuh.
Siapa pun yang bisa membaca catatan ini tidak boleh bisa memakai tautannya.

Balasan SMTP hampir selalu mengulang alamat penerimanya — `550 5.1.1 <nama@contoh.test>: Recipient
address rejected` — jadi menyimpannya mentah akan membatalkan penyamaran di `to_masked`. Alamat di
dalam balasan karena itu disamarkan dengan aturan yang sama sebelum disimpan (`maskEmailsIn`), dan
hanya alamatnya: kode dan alasannya tetap utuh, dan itulah yang dibutuhkan untuk menjawab "kenapa
tidak sampai".

## 5. Yang dilihat orang

- **Admin SQ → Staff Lifecycle:** di bawah identitas yang sedang ditampilkan, daftar kiriman
  terakhir dengan kalimat yang dimengerti manusia — "Server surat menerima (250)", "Ditolak server
  surat (550)", "Diserahkan ke Akun SQ; balasan server surat tidak tersimpan" — dan balasan
  aslinya di baris kedua untuk yang mau membacanya.
- **HCIS panel Akun & Akses:** riwayat yang sama per pegawai, lewat rute mesin. Itu PR tersendiri
  di `hcisysq`, karena HC bekerja di sana, bukan di Admin SQ.

## 5a. Verifikasi alamat surel, dan tombol surel uji (21 Des 2026)

Ditambahkan sesudah mode `smtp` dinyalakan di production, karena hari itu memperlihatkan dua lubang
yang tidak terlihat dari rancangan semula.

### Permintaan verifikasi alamat kini tercatat

`verifyEmailFromAccount` tetap meminta **Keycloak** yang mengirim. Itu bukan pilihan: tautan
verifikasinya memuat token milik Keycloak, dan tidak ada API yang menyerahkan token itu kepada kita,
jadi SQ Hub tidak dapat mengirimkannya sendiri tanpa memiliki token **dan** halaman penerimanya
sendiri. Membangun itu adalah fitur tersendiri; belum diputuskan (lihat §7.6).

Yang berubah: permintaannya dicatat di `staff_mail_deliveries` dengan `kind = 'email_verification'`
dan `transport = 'keycloak'` — jenis yang sejak awal diizinkan skema. Kalimatnya karena itu jujur
apa adanya: *diserahkan untuk dikirim; balasan server surat tidak tersimpan*. Sebelum ini riwayat
satu orang terbelah — aktivasinya tercatat, verifikasinya tidak — padahal justru verifikasilah yang
gagal pada 21 Des 2026. Pencatatnya opsional: tanpa dia jalur verifikasi tetap berjalan.

### Jeda minimum 60 detik, di server

`EMAIL_VERIFICATION_MIN_INTERVAL_SECONDS = 60`. Permintaan kedua dalam jeda itu dijawab
`EMAIL_VERIFICATION_TOO_SOON` (429), dan Keycloak tidak diminta mengirim apa pun.

Barisnya **ditulis sebelum Keycloak diminta mengirim**, bukan sesudah. Urutan sebaliknya punya satu
kegagalan yang buruk: bila penulisannya gagal setelah surelnya berangkat, tidak ada jejak apa pun,
jedanya lepas, dan layar menjawab "coba lagi" dengan tombol yang hidup — kegagalan mencatat berubah
menjadi surel berganda. Dengan urutan ini, penulisan yang gagal berarti tidak ada surel yang
berangkat sama sekali. Bila Keycloak kemudian menolak, baris kedua mengatakannya, supaya riwayat
orang itu tidak berhenti pada "diserahkan" untuk surel yang tidak pernah ada.

Batasnya dikatakan apa adanya: ini menahan permintaan yang **berurutan**. Dua permintaan yang
benar-benar bersamaan sama-sama membaca keadaan "belum ada kiriman" sebelum salah satunya menulis,
jadi keduanya lolos. Menutup itu menuntut kunci atau unique index beserta migration-nya, dan tiga
surel menjadi dua bukan alasan yang cukup untuk itu (§7.7).

Sebabnya tercatat: pada 21 Des 2026 pukul 08.24 WIB satu pegawai menekan tombol **tiga kali dalam
satu menit**. Tombolnya tidak memberi tanda apa pun — satu-satunya tanda adalah spanduk di puncak
kolom, dua kartu di atas tombolnya, di luar layar pada ponsel. Layarnya ikut diperbaiki (keadaan
"Mengirim...", hitung mundur, dan kalimat hasil tepat di bawah tombolnya), tetapi penjagaan yang
sesungguhnya ada di server: memuat ulang halaman mengembalikan tombol yang bisa ditekan lagi.

### Tombol surel uji, dan kenapa ia lebih penting daripada kelihatannya

Rutenya sudah ada sejak awal (§6) tetapi tidak punya pemanggil di antarmuka mana pun, jadi tidak ada
cara memeriksanya dari layar. Sekarang ada kartu **"Jalur surat Akun SQ"** di Admin SQ → Pegawai
masuk dan keluar, dengan status, balasan server, dan jam server.

Kenapa itu penting: pada 20 Des 2026 sebuah surel aktivasi **tidak pernah berangkat**, dan tidak ada
satu pun galat di SQ Hub maupun di Keycloak. Server suratnya sendiri yang membuangnya —
*"Domain ... has exceeded the max defers and failures per hour (5/5 (100%)) allowed. Message
discarded."* — karena jatah kegagalan per jam untuk domain yayasan sudah penuh, terpakai oleh
penerusan otomatis sebuah kotak surat lain yang ditolak berkali-kali. Sebabnya di luar aplikasi ini,
tetapi akibatnya mendarat di sini.

Dua hal mengikuti dari itu:

1. **Balasan server tidak pernah dipendekkan**, di kartu uji maupun di daftar kiriman. Kalimat
   seperti di atas adalah seluruh jawabannya; memotongnya menjadi "gagal" membuang satu-satunya hal
   yang menolong.
2. **Surel uji adalah satu-satunya cara memeriksa jalur surat sebelum mengirim ke pegawai
   sungguhan.** Ia tetap hanya pernah dikirim ke `EMAIL_FROM`, tidak pernah ke alamat pegawai
   (§7.2), dan batas itu ada di server, bukan di layar.

## 5b. Salinan di folder Sent `akun@` (22 Des 2026)

**Keputusan owner, 22 Des 2026:** *"dibuat tersimpan di sent aja biar saya juga bisa pantau"*. Owner
membuka webmail `akun@sabilulquran.or.id`, mendapati folder Sent kosong, dan ingin memantau sendiri
apa yang dikirim aplikasi. Kosongnya wajar (§1): kiriman SMTP tidak pernah meninggalkan salinan;
hanya aplikasi surel yang menaruhnya di Sent, lewat IMAP APPEND.

### Yang dilakukan

Setiap surel yang **diterima server surat** lewat pengirim SMTP SQ Hub — tautan aktivasi pegawai
maupun surel uji — disalin ke folder Sent kotak surat pengirimnya:

- **Pesan yang sama.** SQ Hub membuat sendiri Message-ID (`<uuid@domain-pengirim>`) dan tanggalnya
  (dibulatkan ke detik, karena header Date hanya sampai detik), mengirim dengan keduanya, lalu
  menyimpan salinan dengan Message-ID, header Date, dan tanggal simpan IMAP yang sama.
- **Sudah dibaca.** Disimpan dengan tanda `\Seen`, seperti salinan yang dibuat aplikasi surel.
- **Folder dicari dari penandanya, tidak dari namanya.** Yang dipakai adalah folder yang oleh server
  sendiri ditandai special-use `\Sent` (RFC 6154). Di cPanel/Dovecot yayasan itu `INBOX.Sent`
  (diperiksa 22 Des 2026); di server lain bisa `Sent` atau nama berbahasa lain. Tebakan dari nama
  ditolak, termasuk tebakan imapflow sendiri (`specialUseSource = 'name'`): menebak salah berarti
  membuat atau mengisi folder yang tidak dibuka siapa pun. Bila tidak ada folder bertanda `\Sent`,
  salinannya gagal dengan keterangan yang mengatakan itu.
- **Kredensial yang sama dengan SMTP.** Tidak ada tempat penyimpanan kredensial baru.

| Kunci env | Bawaan | Arti |
|---|---|---|
| `AKUN_MAIL_SENT_COPY` | `true` | `false` mematikan salinan; kiriman tidak berubah |
| `AKUN_IMAP_HOST` | sama dengan `AKUN_SMTP_HOST` | host IMAP bila berbeda |
| `AKUN_IMAP_PORT` | `993` | 993 = TLS sejak awal; port lain **mewajibkan** STARTTLS, seperti kotak surat Sekretariat |

Ketiganya hanya berlaku pada `AKUN_MAIL_MODE=smtp`. Mode `keycloak` dan `log` tidak menyalin apa pun.

### Tautan aktivasi disembunyikan di salinan — keputusan `DRAFT`

Di salinan, tautan aktivasi diganti kalimat **"[tautan aktivasi disembunyikan — tautan asli hanya
dikirim ke penerima]"**, di versi teks maupun HTML. Selebihnya utuh: penerima, perihal, jam, dan
isi pesan.

Ini asumsi `DRAFT` yang diambil atas nama owner (22 Des 2026), dengan alasan: **tautan aktivasi
setara kata sandi.** Siapa pun yang bisa membuka webmail `akun@` — sekarang atau kelak, termasuk
siapa saja yang kata sandi kotak surat itu pernah dibagikan kepadanya — akan bisa mengaktifkan akun
pegawai lain sebelum pegawainya sendiri, lalu masuk ke aplikasi yayasan sebagai pegawai itu. Owner
tetap bisa memantau yang ia minta: ke siapa, kapan, dan apa isinya. Bila owner ingin tautannya
tetap utuh di salinan, itu keputusan tersendiri yang membatalkan asumsi ini.

Penjagaannya berlapis, dan yang terakhir gagal tertutup:

1. Salinan surel aktivasi disusun dari teks yang tautannya **sudah diganti**, bukan dari surel
   aslinya.
2. Penyimpan salinan menyaring lagi isi teks dan HTML: setiap tautan halaman `/aktivasi` (juga yang
   terkode `%2F`), dan setiap bentuk tautan, fragmen, dan token yang disebut pemanggil — polos,
   terkode URL, ter-escape HTML, base64.
3. Pesan jadinya diperiksa sekali lagi **setelah didekodekan** (quoted-printable bisa memotong token
   dengan `=` di ujung baris; base64 menyamarkannya sama sekali), di badan, header, dan pesan
   mentahnya, termasuk setiap potongan 12 aksara dari tokennya. Tautan utuh dicari sebagai tautan
   utuh, tidak dipotong: potongannya memuat `sabilulquran`, yang selalu ada di alamat pengirim dan
   Message-ID, dan akan membuat setiap salinan ditolak (temuan review PR #357). Bila masih ada sisa, salinan **tidak
   disimpan** dan barisnya tercatat gagal dengan keterangan itu.

Ujinya (`apps/api/test/staff-mail-sent-copy.test.ts`) memeriksa tautan biasa, tautan di atribut
HTML, tautan terkode, token polos, token sebagai parameter alamat lain, token base64, potongan token,
dan token yang terbelah quoted-printable; dan terbukti gagal bila penyaringannya dicabut.

### Gagal menyimpan salinan tidak pernah menggagalkan kiriman

- Salinan baru dicoba **setelah** server surat menerima kirimannya dan barisnya tercatat. Kiriman
  yang ditolak atau gagal tidak disalin.
- Untuk tautan aktivasi, salinan disimpan **di latar**: HCIS menunggu jawaban permintaan aktivasi,
  dan IMAP yang lambat tidak boleh membuatnya mengira kirimannya gagal lalu mengirim ulang.
- Untuk surel uji, salinan **ditunggu**, karena tombol itu justru dipakai memeriksa jalurnya; hasil
  salinannya tampil di kartu "Jalur surat Akun SQ".
- Salinan disimpan **satu per satu**, satu login IMAP untuk masing-masing: undangan massal tidak
  boleh membuka puluhan sambungan sekaligus ke Dovecot, yang membatasi sambungan per pengguna.
- Satu penyimpanan dibatasi 45 detik keseluruhan (plus batas soket imapflow); lewat dari itu
  sambungannya ditutup, supaya salinan tidak tersimpan diam-diam sesudah barisnya tercatat gagal.
  Ia tidak pernah melempar dan tidak pernah diulang otomatis.
- Hasilnya dicatat di kolom `sent_copy_*` baris kirimannya, **terpisah** dari `status` kiriman, dan
  hanya sekali (`pending` → `saved`/`failed`). Riwayat kiriman surel menampilkannya dengan kalimat
  yang tidak bisa dibaca sebagai "surel gagal": *"Salinan di folder Sent tidak tersimpan; surelnya
  sendiri tetap terkirim."* Baris yang tetap `pending` berarti hasilnya tidak sempat tercatat
  (misalnya proses berhenti di tengah); saat berhenti, server memberi salinan yang sedang berjalan
  10 detik untuk selesai.

### Yang tetap tidak muncul di Sent

Surel yang dikirim **Keycloak sendiri** tidak lewat pengirim SQ Hub, jadi tidak tersalin, dan
balasan server suratnya pun tidak tersimpan (§1):

| Surel | Siapa yang memicu | Jalannya |
|---|---|---|
| Aktivasi akun Organ Yayasan | Admin SQ | `execute-actions-email` (`sendOrganActivation`) |
| Verifikasi alamat surel | pegawai, dari halaman Akun SQ | `execute-actions-email` (`sendEmailVerification`, §5a) |
| Lupa kata sandi | siapa pun, dari layar masuk Akun SQ | langsung oleh Keycloak; tidak tercatat di SQ Hub sama sekali (§7.5) |
| Aktivasi pegawai **bila** `AKUN_MAIL_MODE` dikembalikan ke `keycloak` | HCIS / Admin SQ | `execute-actions-email` (`sendPasswordInitialization`) |

Cara menyusul yang masuk akal, belum diputuskan: memindahkan jalur-jalur itu ke pengirim SQ Hub
seperti aktivasi pegawai. Yang paling murah adalah **aktivasi Organ**, karena tabel tautan dan
halaman `/aktivasi` sudah ada. Verifikasi surel dan lupa kata sandi butuh token dan halaman
penerima milik SQ Hub sendiri (§7.6), satu alur kredensial baru beserta tinjauan keamanannya.
Membelokkan SMTP Keycloak lewat perantara yang menyalin ke Sent tidak dianjurkan: perantara itu
akan memegang token Keycloak yang tidak bisa kita kenali bentuknya untuk disembunyikan.

## 6. Kontrak

| Rute | Siapa | Isi |
|---|---|---|
| `GET /admin/staff-lifecycle/:subject/mail-deliveries` | sesi Admin SQ | 20 kiriman terakhir (`?limit=`, maks 100) |
| `POST /internal/v1/staff-activation/mail-deliveries` | machine client HCIS | `{identitySubjects:[…≤50]}` → kiriman terakhir per identitas |
| `POST /admin/staff-lifecycle/mail-test` | sesi Admin SQ | mengirim satu surel uji **hanya ke `EMAIL_FROM`**, alamat milik yayasan; tidak pernah ke alamat pegawai. Jawabannya memuat `sentCopy: {status, detail} \| null` (§5b) |

Kedua rute baca kiriman membawa `sentCopy: {status, detail, at} | null` per baris (§5b). Tambahan
murni: HCIS mem-parse jawabannya tanpa `strict`, jadi kolom baru tidak memecahkan panel HC.
`detail` berisi nama folder tujuan atau jawaban server IMAP (alamat surel di dalamnya tersamar,
maks 300 aksara), tidak pernah isi surel; lewat rute mesin ia ikut sampai ke HCIS.

## 7. Asumsi DRAFT dan pertanyaan terbuka

1. **Bawaan `EMAIL_MODE=keycloak`.** Rilis tidak mengubah perilaku; perpindahan ke `smtp` adalah
   satu perubahan env yang disengaja sesudah surel uji berhasil.
2. **Surel uji hanya boleh ke `EMAIL_FROM`.** Alamat bebas akan menjadikan Admin SQ pengirim surel
   ke mana saja.
3. **Catatan disimpan tanpa batas waktu**, karena isinya fakta pengiriman tersamar, bukan data
   pribadi utuh. Bila nanti perlu retensi, itu keputusan tersendiri.
4. **Percobaan ulang tidak otomatis.** Satu permintaan = satu baris = satu percobaan; HC mengulang
   dengan tombol yang sama. Outbox dengan backoff seperti Karir SQ bisa menyusul bila perlu.
5. **V1 (terbuka):** "Lupa kata sandi" Keycloak masih tidak meninggalkan jejak pada kita. Perlu
   keputusan tersendiri apakah jalur itu juga pindah ke SQ Hub.
6. **Gagasan, belum diputuskan:** memindahkan verifikasi alamat surel sepenuhnya ke SQ Hub, dengan
   token dan halaman penerimanya sendiri seperti tautan aktivasi. Itu akan membuat balasan server
   suratnya tersimpan seperti aktivasi. Biayanya satu alur kredensial baru beserta tinjauan
   keamanannya, jadi jangan dibangun sebelum ada keputusan.
7. **`EMAIL_VERIFICATION_MIN_INTERVAL_SECONDS = 60` adalah `DRAFT`**, dan jedanya sengaja tidak
   dikunci terhadap permintaan yang benar-benar bersamaan (lihat §5a). Angkanya cukup untuk
   menahan tekanan berulang, cukup pendek supaya orang yang salah ketik tidak menunggu lama.
   Belum ada keputusan owner atas angkanya maupun atas perlunya kunci.
8. **Tautan aktivasi disembunyikan di salinan folder Sent adalah `DRAFT`** (§5b), diambil atas nama
   owner pada 22 Des 2026 karena tautan itu setara kata sandi. Owner bisa membatalkannya.
9. **Salinan Sent menyala bawaan** (`AKUN_MAIL_SENT_COPY=true`), mengikuti keputusan owner
   22 Des 2026. Tidak ada percobaan ulang otomatis untuk salinan yang gagal; keterangannya terlihat
   di Riwayat kiriman surel.
