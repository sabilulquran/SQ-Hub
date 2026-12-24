# ORGAN-IMPL-002 — Kelola anggota Organ Yayasan, dari tambah sampai hapus

**Status:** ACCEPTED (Product Owner, 22 Des 2026: "Ya, pakai semua" atas rancangan dan kelima keputusan di §1). Butir bertanda `DRAFT` adalah default agent yang belum diputuskan owner.
**Mengubah:** HUB-IMPL-021 §1 (cara menambah, mengubah, dan mengakhiri keanggotaan), ORGAN-IMPL-001 §1.2 (`TBD` pencabutan akses `organ` saat keanggotaan berakhir).
**Memakai ulang:** HUB-IMPL-027 (tautan aktivasi dan halaman `/aktivasi`), HUB-IMPL-013 (offboarding), KIRIM-IMPL-003 (kartu aplikasi Kirim SQ).
**Terkait di HCIS:** ORG-010, ORG-013 (akun `FOUNDATION_BOARD`), AUTH-003-WA.

## Hasil yang dituju

Admin Platform mengelola Pembina, Pengurus, dan Pengawas dari **satu pintu**: SQ Hub → Admin → Organ Yayasan (`hub.sabilulquran.or.id/admin/organ`). Tabel `organ_memberships` di SQ Hub adalah **satu-satunya catatan** keanggotaan organ. Aplikasi lain mengikutinya otomatis, dan tidak ada formulir organ di tempat lain.

## 1. Keputusan owner, 22 Des 2026

| # | Keputusan |
|---|---|
| K-1 | **Masa jabatan habis**: diingatkan 30 dan 7 hari sebelumnya (halaman Organ Yayasan dan dasbor admin), lalu **dicabut otomatis** pada hari terakhir kecuali sudah diperpanjang. Pencabutan otomatis memakai jalur yang sama dengan "Akhiri", tercatat dengan pelaku sistem. Akhir masa jabatan **wajib** untuk anggota baru. |
| K-2 | **Aktivasi lewat WhatsApp otomatis**, surel sebagai cadangan. |
| K-3 | **Tampilan organ lama di HCIS (`/board`, ORG-010) dipensiunkan**; organ memakai Portal Organ. Baris `FOUNDATION_BOARD` lama dibereskan sekali, dengan dry-run, cadangan, dan rollback. |
| K-4 | **Pengelola tetap Admin Platform**, seperti sekarang. |
| K-5 | **Keanggotaan uji "Coba"** di production dihapus beserta Akun SQ ujinya, setelah dipastikan bukan milik orang sungguhan dan tidak pernah dipakai. Kalau ragu, diakhiri saja. |

## 2. Status dan siapa yang bisa melihatnya

Status dihitung server dari keanggotaan, Akun SQ (Keycloak, dibaca langsung), dan tabel tautan aktivasi. Kata-katanya ditujukan untuk orang awam.

| Status | Kapan |
|---|---|
| **Menunggu aktivasi** | Akun SQ buatan jalur organ masih berutang kata sandi (`UPDATE_PASSWORD`) dan masih ada tautan hidup: tautan WhatsApp/surel SQ Hub yang belum kedaluwarsa, atau surel Keycloak yang dikirim kurang dari 12 jam lalu. |
| **Tautan kedaluwarsa** | Masih berutang kata sandi, tetapi tidak ada tautan hidup. Tombolnya: *Kirim ulang*. |
| **Masa jabatan segera habis** | Aktif, dan akhir masa jabatan dalam 30 hari ke depan (termasuk hari ini). |
| **Aktif** | Keanggotaan aktif dan tidak termasuk salah satu di atas. |
| **Berakhir** | Keanggotaan sudah diakhiri (oleh admin, offboarding, atau pencabutan otomatis). |

Daftar bisa disaring per organ dan per status. Detail anggota tetap pop-up `?anggota=<id>` (sq-core-app-shell.md).

## 3. Tambah (tahap a)

### 3.1 Satu formulir, tanpa pertanyaan "sudah punya Akun SQ?"

Isian: nama lengkap, surel, nomor WhatsApp, organ, jabatan (Ketua, Sekretaris, Bendahara, Anggota, atau isian bebas), mulai dan akhir masa jabatan, akses aplikasi, alasan.

- **Akhir masa jabatan wajib** (K-1). Bawaan formulir: mulai + 5 tahun − 1 hari. `DRAFT`: tidak ada dokumen tata kelola yayasan (Anggaran Dasar) di repo mana pun yang menyebut lama masa jabatan; 5 tahun diambil sebagai bawaan yang lazim dan selalu bisa diubah admin.
- **Akses aplikasi** terisi bawaan: Portal Organ Yayasan (`organ`, wajib — tanpa itu anggota tidak bisa masuk portal, ORGAN-IMPL-001 §1.2) ditambah setiap aplikasi yang menerbitkan ringkasan tata kelola. Keputusan owner 17 Okt 2026 tetap berlaku: ketiga organ melihat hal yang sama, jadi bawaannya sama untuk ketiganya. Sejak ORGAN-IMPL-003 revisi 2 (24 Des 2026, `DRAFT`) formulir hanya memberi Portal Organ: laporan tiap aplikasi ikut keanggotaan, dan memakai aplikasi sebagai staf diatur lewat Akses aplikasi biasa.
- **Verifikasi dua langkah tetap wajib** (HUB-IMPL-021 §1).

### 3.2 Pencarian otomatis

`POST /admin/organ-memberships/lookup` `{ email, whatsapp? }` mencari sendiri:

1. Akun SQ di realm staf yang username **atau** surelnya sama persis dengan surel itu (Keycloak, tanpa beda huruf besar-kecil);
2. Akun SQ yang nomor WhatsApp-nya tercatat di `staff_contacts` SQ Hub sama dengan nomor itu (dibandingkan tanpa `+62`/`0` di depan).

Jawabannya satu dari:

| `kind` | Arti | Yang tampil ke admin sebelum disimpan |
|---|---|---|
| `staff` | Pegawai yang sudah punya Akun SQ → **Jalur A** | Nama, NIP/nama pengguna, surel tersamar, apakah verifikasi dua langkah sudah aktif |
| `organ_account` | Akun SQ yang dulu dibuat SQ Hub untuk organ (keanggotaannya sudah berakhir, atau percobaan sebelumnya gagal di tengah) → **Jalur B, akun yang sama dipakai lagi** | Nama, surel, apakah akunnya sedang nonaktif (akan diaktifkan lagi) |
| `new` | Tidak ditemukan → **Jalur B, Akun SQ baru** dengan surel sebagai nama pengguna | — |
| `blocked` | Tidak bisa dipakai, dengan **kalimat sebab**, bukan kode galat | lihat §3.3 |

Admin memastikan orang yang ditemukan, lalu menyimpan. `POST /admin/organ-memberships` membawa `expect: { kind, subject }` dari pencarian itu; server **mencari ulang** dan menolak dengan `ORGAN_LOOKUP_CHANGED` (409) bila hasilnya berbeda, sehingga yang tersimpan selalu orang yang tadi dilihat admin.

### 3.3 Sebab penolakan

| Kode | Kalimat di layar |
|---|---|
| `ALREADY_MEMBER` | "{Nama} sudah tercatat sebagai {organ} sejak {tanggal}. Ubah keanggotaan itu dari daftar, jangan menambah baru." |
| `SELF` | "Anda tidak bisa menambahkan diri sendiri sebagai anggota organ. Minta Admin Platform lain." |
| `STAFF_DISABLED` | "Surel ini milik Akun SQ pegawai yang sedang nonaktif (misalnya sudah keluar). Aktifkan dulu lewat Pegawai masuk & keluar, atau pakai surel lain." |
| `AMBIGUOUS` | "Surel dan nomor WhatsApp ini menunjuk dua Akun SQ yang berbeda. Periksa lagi keduanya." (juga bila satu surel cocok dengan lebih dari satu akun) |
| `PROVISIONING_UNAVAILABLE` | "Pembuatan Akun SQ baru belum dinyalakan di server ini." (hanya untuk `new`/`organ_account`) |

### 3.4 Jalur B dan aktivasi (K-2)

1. Buat Akun SQ (`VERIFY_EMAIL`, `UPDATE_PASSWORD`, `CONFIGURE_TOTP`), atau pakai lagi akun organ lama (diaktifkan bila nonaktif). Bila akun lama sudah punya kata sandi, tidak ada aktivasi yang dikirim; yang tersisa hanya kewajiban verifikasi dua langkah.
2. Catat nomor WhatsApp dan surel di `staff_contacts` sebagai kontak **belum terverifikasi**.
3. Buat keanggotaan, lalu beri akses aplikasi.
4. **Aktivasi lewat WhatsApp**: terbitkan tautan HUB-IMPL-027 (kanal `whatsapp`, 12 jam, satu tautan hidup per identitas) dan serahkan pesannya ke Kirim SQ sebagai pemakai kartu aplikasi **Portal Organ Yayasan** (`organ`). Tautannya **tidak pernah tampil di layar** bila penyerahan berhasil, dan statusnya ditulis "diserahkan ke Kirim SQ", bukan "terkirim" — sama seperti aturan aktivasi pegawai di HCIS (hcisysq#513).
5. **Surel sebagai cadangan**: bila tidak ada nomor WhatsApp, kartu Portal Organ belum tersambung ke WhatsApp, atau Kirim SQ menolak, tautan WhatsApp-nya dimatikan (`send_failed`) dan surel aktivasi dikirim. Dengan `AKUN_MAIL_MODE=smtp` (production) SQ Hub mengirimnya sendiri seperti surel pegawai (HUB-IMPL-028, 22 Des 2026): tautan SQ Hub bertanda `sq-hub-organ` di `staff_activation_links` (kanal `email`, 12 jam), tercatat di `staff_mail_deliveries` dengan jawaban server surat, dan salinannya disimpan ke folder Sent tanpa tautan. Audit penerbitannya `organ_identity.activation_link_issued` (kanal `email`); bila server surat menolak, tautannya dicabut (`send_failed`) dan audit `organ_identity.activation_email` gagal. Tanpa mode itu Keycloak yang mengirim (`execute-actions-email`, `VERIFY_EMAIL` + `UPDATE_PASSWORD`, 12 jam). Layar mengatakan dengan jelas kanal mana yang dipakai dan kenapa.
6. `DRAFT`: **tidak ada "salin tautan" untuk organ.** Pada pegawai, salin manual adalah cadangan karena surel sering tidak sampai; di sini cadangannya surel, dan tombol *Kirim ulang* bisa memilih WhatsApp atau surel. Satu jalan lebih sedikit untuk kredensial yang bocor lewat layar.
7. Satu orang per tekanan. Tidak ada kiriman massal.

**Halaman `/aktivasi` untuk organ.** Halaman yang sama dengan pegawai. `preview` menjawab `account: "organ"`, dan halaman menulis "Untuk akun {surel}" (bukan "NIP"), lalu mengingatkan bahwa saat masuk pertama Akun SQ meminta pemasangan aplikasi autentikator. Sesudah kata sandi jadi, tombolnya **Masuk ke Portal Organ** (`/api/auth/oidc/start` di host portal), bila portal dinyalakan.

**Aturan yang sama dengan pegawai (HUB-IMPL-027 §3–§4):**

- Tautan WhatsApp yang dipakai menandai nomor WhatsApp terverifikasi; surelnya tetap belum.
- Begitu satu tautan dipakai, tautan lain untuk orang yang sama mati. Arah surel → WhatsApp: `preview`/`complete` membaca langsung ke Keycloak dan menolak bila kata sandi sudah dibuat. Arah WhatsApp → surel: surel Keycloak dicabut dengan mengosongkan alamat surel di Keycloak, **hanya** bila surel aktivasi organ terakhir lebih muda dari 12 jam (dibaca dari audit `organ_identity.activation_email`). Nama pengguna organ adalah alamat surelnya, jadi masuk tetap jalan; alamatnya disimpan di `staff_contacts` dan dipasang lagi dari laman Akun.
- `setActivationPassword` hanya menerima identitas non-pegawai bila SQ Hub sendiri yang membuatnya untuk organ (catatan Hub, bukan atribut Keycloak — HUB-IMPL-021 §1 langkah 3). Identitas lain tanpa `hcisEmployeeId` tetap ditolak.

- **Hanya SQ Hub yang menerbitkan tautan untuk akun organ.** Pengecualian organ di `setActivationPassword` hanya berlaku untuk tautan yang `issued_by_client`-nya `sq-hub-organ` (tanda khusus jalur organ, terpisah dari `sq-hub` milik surel aktivasi pegawai HUB-IMPL-028); tautan dari client mesin (HCIS) untuk akun organ dibaca sebagai akun pegawai dan ditolak. Endpoint mesin `issueLink` menolak (`EMPLOYEE_IDENTITY_CONFLICT`) bila subjeknya akun organ buatan SQ Hub, sehingga tidak bisa menggugurkan tautan organ atau menimpa nomor WhatsApp-nya.
- **Kirim ulang lewat surel** mematikan tautan WhatsApp yang masih hidup (`superseded`), misalnya yang terkirim ke nomor salah ketik.
- **Pencarian** juga membaca alamat surel di `staff_contacts`, karena pegawai yang aktivasi lewat WhatsApp bisa tidak punya surel lagi di Keycloak.
- **Gangguan saat mengirim aktivasi** (database tautan, Kirim) tidak menggagalkan simpanan yang sudah membuat keanggotaan; ia tampil sebagai langkah *Gagal* dengan arahan *Kirim ulang*.
- `DRAFT` (diterima): *Kirim ulang* lewat WhatsApp ketika kartu Portal Organ ternyata belum siap mematikan tautan lama lebih dulu, lalu jatuh ke surel. Orangnya tetap mendapat satu tautan yang hidup.

**Hasil tombol** tampil sebagai dialog di tengah layar, berisi langkah per langkah dengan kata "Berhasil / Tetap / Gagal".

### 3.5 Pengirim WhatsApp

Pesan dikirim lewat Kirim SQ di proses yang sama, seperti Kerja SQ (`kerja/wa.ts`, `kirimSender`), memakai kartu aplikasi `organ`: `applications.whatsapp_capable = true` dan `machine_client_id` terisi, lalu kartunya disambungkan ke nomor di Kirim SQ. Tanpa itu, WhatsApp dinyatakan "belum tersambung" dan surel dipakai. Tidak ada jalur pengiriman ketiga dan tidak ada nomor pengirim yang dipilih SQ Hub sendiri.

Isi pesan (`DRAFT`, mengikuti pesan pegawai HCIS):

```
Assalamu'alaikum, {nama}.

Anda dicatat sebagai {Organ} Yayasan Sabilul Qur'an{, jabatan}.

1. Buka tautan ini untuk membuat kata sandi Akun SQ Anda: {url}
   Tautan berlaku {12} jam dan hanya bisa dipakai satu kali.
2. Setelah itu masuk ke Portal Organ dengan surel {surel} dan kata sandi baru Anda.
   Saat masuk pertama, Anda diminta memasang aplikasi autentikator di HP.

Tautan ini khusus untuk Anda. Jangan diteruskan kepada siapa pun.
```

### 3.6 Hasil kiriman di layar (22 Des 2026)

Detail anggota yang belum aktif menampilkan hasil sebenarnya dari kiriman terakhir di tiap kanal, bukan sekadar "terkirim": WhatsApp dibaca dari `kirim_outbox` lewat `ref` `organ-aktivasi:<link>` (antre, **ditahan sampai pukul berapa** karena jam kirim perangkat, diserahkan, sampai, dibaca, gagal beserta sebabnya), surel dari `staff_mail_deliveries` (diterima server surat beserta status salinan Sent, atau ditolak beserta kodenya). Tidak ada nomor, alamat, atau token yang ditampilkan. Yang dibaca selalu tautan WhatsApp terbaru: bila Kirim SQ menolaknya, layar menyebut gagal (bukan hasil pesan sebelumnya), dan bila tautannya sudah diganti tautan baru, layar menyebut "sudah diganti" karena pesan yang masih menyusul membawa tautan mati. Surel yang gagal tanpa jawaban server (putus, waktu habis) dibedakan dari surel yang ditolak server.

Pesan WhatsApp yang masih antre tidak dibatalkan otomatis saat tautannya diganti; ia tetap berangkat pukul 06.00 dengan tautan yang sudah tidak berlaku. Ini tidak membuka akses apa pun, hanya membingungkan penerima; pembatalan otomatis adalah tindak lanjut.

Bila pengiriman surel gagal, hanya tautan yang baru diterbitkan itu yang dicabut, bukan tautan lebih baru yang mungkin diterbitkan admin lain di antaranya.

`DRAFT`: aktivasi **tidak** dikecualikan dari jam kirim perangkat (06.00–21.00 WIB); pesan di luar jam itu menunggu pukul 06.00 dan Kirim SQ menggagalkannya bila tautannya sudah habis sebelum berangkat. Saat menyimpan di luar jam kirim, langkah WhatsApp memberi tahu admin dan menyarankan kirim ulang lewat surel bila perlu lebih cepat. Alasannya: jam kirim adalah pengaturan owner pada perangkat, dan surel tersedia sebagai jalan cepat.

## 4. Ubah (tahap b)

- Bisa diubah: jabatan, masa jabatan, surel, nomor WhatsApp, akses aplikasi. **Setiap perubahan wajib alasan** dan menulis audit platform.
- **Pindah organ** (misalnya Pengurus → Pembina) **mengakhiri keanggotaan lama dan membuat yang baru** dalam satu transaksi, supaya riwayat tetap utuh. Akun SQ dan akses aplikasinya tidak disentuh.
- **Ganti surel** hanya untuk Akun SQ jalur organ (jalur A: surel milik HCIS). Nama pengguna dan surel di Keycloak diganti bersama, `emailVerified = false`, lalu dikirim verifikasi ulang (`VERIFY_EMAIL`). Ditolak dengan kalimat jelas bila surel baru sudah dipakai akun lain.
- **Ganti nomor WhatsApp** menulis nilai baru di `staff_contacts`; tanda terverifikasi hilang sendiri karena nilainya berbeda (HUB-IMPL-027 §3). Tautan aktivasi yang masih hidup dimatikan (`superseded`), karena bisa jadi terkirim ke nomor lama. Mengosongkan nomor menghapus kontak WhatsApp-nya.
- **Akses aplikasi**: aplikasi tata kelola yang dicentang diberikan. Untuk akun jalur B, yang tidak dicentang dicabut. Untuk pegawai (jalur A) halaman ini **hanya menambah**: akses HCIS dan aplikasi lain adalah akses kerjanya, dicabut lewat Akses aplikasi atau offboarding (`DRAFT`). Portal Organ tidak pernah diubah dari sini; ia mengikuti keanggotaan.
- Ganti surel juga mematikan tautan aktivasi yang masih hidup, karena alasan umumnya salah ketik. Ganti surel dan nomor masing-masing menulis audit `organ_identity.email_change` / `organ_identity.whatsapp_change`.
- Surel dan nomor hanya bisa diubah untuk Akun SQ jalur B (`ORGAN_PATH_B_ONLY`); semua penolakan diperiksa **sebelum** ada yang berubah. Bila realm menolak mengganti nama pengguna, akunnya dikembalikan seperti semula dan langkahnya tampil *Gagal*.

## 5. Akhiri (tahap b)

- **Bukan pegawai (jalur B)**: keanggotaan berakhir, semua akses aplikasi dicabut, Akun SQ dinonaktifkan, dan sesi di semua aplikasi diputus (offboarding HUB-IMPL-013).
- **Pegawai (jalur A)**: keanggotaan organnya berakhir **dan akses `organ` dicabut** (menutup `TBD` ORGAN-IMPL-001 §1.2). Akun pegawai dan akses aplikasi lain utuh.
- Riwayat keputusan (`organ_decision_events`) dan audit tidak pernah dihapus.

## 6. Hapus (tahap b)

Hanya untuk keanggotaan yang **belum pernah aktif**: Akun SQ belum pernah dipakai masuk (kata sandi belum dibuat) dan tidak ada `organ_decision_events` untuk orang itu. Contohnya salah ketik atau batal diundang.

"Pernah dipakai" dibaca dari dua jejak: sesi Portal Organ (`hub_sessions` dengan `client_id` portal, yang tidak pernah dihapus) dan `organ_decision_events` (pseudonim HMAC yang sama dengan portal). Jalur B juga harus masih berutang kata sandi; klien Keycloak membacanya sekali lagi tepat sebelum menghapus dan menolak akun pegawai atau akun yang kata sandinya sudah dibuat. Hanya keanggotaan yang masih aktif dan satu-satunya baris orang itu yang boleh dihapus (`HISTORY` bila sudah berakhir atau pernah pindah organ), supaya tidak ada baris lain yang tertinggal menunjuk akun terhapus. Bila jejak apa pun tidak bisa dibaca — Keycloak, catatan pemakaian, atau konfigurasi Portal Organ — penghapusan ditolak (`UNKNOWN`, gagal tertutup) dan keanggotaan hanya bisa diakhiri. Detail anggota membawa `deletion: { allowed, reason: ACTIVATED | USED | HISTORY | UNKNOWN, path }` agar halaman hanya menawarkan tombol yang mungkin.

- Akun SQ buatan jalur ini dihapus dari Keycloak; akses aplikasi dicabut; baris keanggotaan dihapus.
- Tersisa **satu baris audit** `organ_membership.delete` berisi organ, jabatan, masa jabatan, jalur, dan alasan — tanpa nama, surel, atau nomor.
- Yang pernah aktif hanya bisa **diakhiri**. Jalur A tidak pernah menghapus Akun SQ pegawai.

## 7. Masa jabatan (tahap c, K-1)

- `term_end` adalah **hari terakhir** menjabat (inklusif). Keanggotaan efektif selama `term_start ≤ hari ini ≤ term_end`, menurut kalender WIB. (Sebelumnya `term_end` tidak inklusif; perubahan ini membuat tanggal di formulir berarti apa yang dibaca orang.)
- Pengingat 30 dan 7 hari: tampil di halaman Organ Yayasan dan kartu dasbor admin.
- Pekerja harian di proses Hub (03:15 WIB, di luar jam 19 UTC) mengakhiri setiap keanggotaan aktif yang `term_end`-nya sudah lewat, lewat jalur §5 yang sama, dengan pelaku `system:organ-term-expiry`. Pekerja ini idempoten; gagal untuk satu orang tidak menghentikan yang lain, dan dicoba lagi pada putaran berikutnya.
- Pelaksanaan (tahap c): putaran berdetak tiap 10 menit dan baru bertindak mulai 03:15 WIB; karena idempoten, setelah itu putaran hanya menemukan baris kosong. Pekerja hanya hidup bila `ORGAN_TERM_EXPIRY_ENABLED=true` (production). Detak pertama menunggu 15 menit, sehingga kandidat gerbang rilis — yang memakai salinan database tetapi realm Keycloak yang sungguhan — tidak pernah sempat menonaktifkan siapa pun.
- Sebelum bertindak, putaran membaca ulang baris itu; keanggotaan yang sementara itu diperpanjang, dipindah, atau diakhiri dilewati.
- Kegagalan sebagian (mis. akun gagal dinonaktifkan sesudah keanggotaan berakhir, atau akses Portal Organ Jalur A gagal dicabut) dihitung gagal dan diselesaikan pada putaran berikutnya: keanggotaan yang diakhiri putaran ini dalam 14 hari terakhir, tanpa keanggotaan aktif baru bagi orang itu, yang masih memegang akses `organ` (Jalur A) atau operasi offboarding-nya oleh putaran ini belum `COMPLETED` dan sudah diam 5 menit (Jalur B). Pengulangan berhenti begitu administrator bertindak atas identitas atau akses orang itu sesudah tanggal berakhir (orang yang mengambil alih), dan dicek ulang tepat sebelum bertindak bahwa orang itu belum diberi keanggotaan aktif lagi. Bila orang itu masih punya operasi offboarding lama yang belum tuntas milik administrator, putaran tidak mengulanginya; operasi itu tetap terlihat di halaman Siklus akun untuk diulang administrator.
- `term_end` yang sudah lewat ditolak saat tambah dan ubah (`ORGAN_TERM_END_PAST`), agar salah ketik tahun tidak menonaktifkan akun dalam hitungan menit; mengakhiri memakai tombol Akhiri. Tanggal lama yang tidak diubah tetap diterima.
- `term_end` tetap harus **setelah** `term_start` (batasan database 0008); masa jabatan satu hari tidak didukung.
- Pengingat 30/7 hari dihitung dari daftar di halaman Organ Yayasan, dan kartu di Administrasi platform membaca `GET /admin/organ-memberships/reminders` (`{ within30, within7 }`, hitungan saja).

## 8. HCIS (tahap d, K-3)

Rinciannya ditulis di repo HCIS dengan ID spesifikasinya sendiri. Ringkasnya: `/board` dialihkan ke Portal Organ; baris `FOUNDATION_BOARD` yang masih dipakai HCIS untuk hal lain (pemberi persetujuan, peran ADR-0008) mengikuti keanggotaan SQ Hub, bukan dihapus.

## 9. Kontrak API (Admin Platform, sesi segar, same-origin untuk perubahan)

| Rute | Tahap | Isi |
|---|---|---|
| `GET /admin/organ-memberships` | a | `{ members[], governanceApplications[], defaultApplicationKeys[], capabilities }`; tiap anggota membawa `state` §2 |
| `POST /admin/organ-memberships/lookup` | a | §3.2 |
| `POST /admin/organ-memberships` | a | tambah, §3 |
| `POST /admin/organ-memberships/:id/resend-activation` | a | `{ reason, confirm, channel: "whatsapp" \| "email" }` |
| `POST /admin/organ-memberships/:id/change` | b | §4 |
| `POST /admin/organ-memberships/:id/end` | — | §5 |
| `GET /admin/organ-memberships/:id/delete-preview` | b | `{ deletable, reason, path }` |
| `GET /admin/organ-memberships/reminders` | c | `{ within30, within7 }` §7 |
| `DELETE /admin/organ-memberships/:id` | b | `{ reason, confirm: true }`, §6; `ORGAN_DELETE_NOT_ALLOWED` 409 bila pernah dipakai |

Rute lama `POST …/existing-staff` dan `POST …/new-identity` dicabut di tahap a; satu-satunya jalan menambah adalah `POST /admin/organ-memberships`.

## 10. Uji wajib

- Pencarian: surel pegawai → `staff`; surel tak dikenal → `new`; nomor WhatsApp yang menunjuk akun lain daripada surelnya → `blocked/AMBIGUOUS`; akun pegawai nonaktif → `blocked/STAFF_DISABLED`; anggota aktif → `blocked/ALREADY_MEMBER`.
- Simpan dengan `expect` yang tidak lagi cocok → `ORGAN_LOOKUP_CHANGED`, tanpa perubahan.
- Akhir masa jabatan kosong ditolak untuk anggota baru.
- Jalur B: pesan diserahkan ke Kirim SQ, tautan tidak ada di jawaban API; Kirim menolak → tautan `send_failed`, surel Keycloak dikirim, jawaban menyebut kanalnya.
- `/aktivasi` untuk identitas organ buatan Hub berhasil dan menandai WhatsApp terverifikasi; identitas non-pegawai yang **bukan** buatan Hub tetap ditolak.
- Status §2 untuk kelima keadaan.

## 11. Rilis dan rollback

Setiap tahap satu PR dan satu rilis, tanpa flag baru: pengelolaan organ sudah hidup dan hanya dipakai Admin Platform. Rollback = rilis sebelumnya. Tahap a tidak menambah migrasi. Kartu Kirim `organ` adalah konfigurasi data (registry + Kirim SQ), bukan kode; tanpa itu aktivasi jatuh ke surel.

## 12. Asumsi `DRAFT`

1. Bawaan masa jabatan 5 tahun (§3.1).
2. Tidak ada salin tautan untuk organ; cadangannya surel (§3.4 butir 6).
3. Isi pesan WhatsApp (§3.5).
4. Akun organ lama yang nonaktif diaktifkan lagi saat orang yang sama diangkat kembali, memakai kata sandi lamanya (§3.2 `organ_account`).
5. `term_end` inklusif (§7).
6. Jam pekerja pencabutan otomatis 03:15 WIB (§7).
7. Surel baru diverifikasi lewat `VERIFY_EMAIL` saat orangnya masuk berikutnya; Hub tidak mengirim surel verifikasi terpisah (§4).
8. Keanggotaan jalur A yang belum pernah membuka Portal Organ juga boleh dihapus; yang dihapus hanya keanggotaan dan akses `organ`, tidak pernah Akun SQ pegawai (§6).
