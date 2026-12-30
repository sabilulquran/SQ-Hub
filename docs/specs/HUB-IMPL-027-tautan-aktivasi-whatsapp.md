# HUB-IMPL-027 — Tautan aktivasi Akun SQ untuk WhatsApp

Status: **ACCEPTED** 2026-12-18.
Terkait: HUB-IMPL-024 (undangan aktivasi dari HCIS), ADR-0006 R-1 (pemisahan principal Keycloak),
HCIS AUTH-003-WA.

## 1. Masalah

Satu-satunya jalur aktivasi Akun SQ selama ini adalah surel dari Keycloak
(`execute-actions-email` dengan `VERIFY_EMAIL` + `UPDATE_PASSWORD`). Pada 17–18 Desember 2026 empat
undangan tercatat terkirim — HCIS `email_status=sent`, baris `admin_event_entity` Keycloak tanpa
`error` — tetapi surelnya tidak sampai ke kotak masuk pegawai. Tanpa jalur lain, pegawai itu tidak
punya cara membuat kata sandi.

Keputusan owner 2026-12-18: *"ya ga masalah sih aktivasi hcis tapi linknya pake akun SQ untuk
awal"*. Tombolnya tetap di panel HC di HCIS; tautan yang dibuka pegawai adalah tautan Akun SQ.

## 2. Keputusan

1. HCIS meminta tautan lewat `POST /internal/v1/staff-activation/link`; SQ Hub mengembalikan satu
   alamat `https://hub.sabilulquran.or.id/aktivasi#t=<token>`. HC menempelkannya ke WhatsApp
   pegawai, satu per satu, sendiri.
2. Laman tempat pegawai mengetik kata sandi ada di SQ Hub (`/aktivasi`), terbuka tanpa sesi. Kata
   sandi ditulis ke Keycloak dari sana, karena kata sandi itu milik Akun SQ.
3. Token ada di **fragment** URL, bukan query: peramban tidak pernah mengirim fragment ke server
   dan tidak memasukkannya ke `Referer`. Laman menghapusnya dari bilah alamat begitu dibaca.
4. Basis data hanya menyimpan SHA-256 token. Token mentah tidak pernah masuk basis data, log, atau
   audit.
5. Masa berlaku 12 jam, satu angka untuk kedua jalur: sama dengan `lifespan=43200` yang dipakai
   `sendPasswordInitialization`. Angka di pesan WhatsApp berasal dari nilai yang sama
   (`expiresInHours` pada jawaban), bukan ditulis tangan.
6. Satu tautan hidup per identitas. Menerbitkan tautan baru mencabut tautan lama dalam transaksi
   yang sama (indeks parsial `staff_activation_links_live_idx`).

## 3. Verifikasi kontak

Aturan owner 2026-12-18: *"ada verifikasi kontak berarti, wa dan email. kalau login dari link wa
berarti sejak awal wa terkonfirmasi, begitu juga sebaliknya. tapi satu link aktivasi terpakai link
lain harus kadaluarsa. verifikasi email nantinya dari laman akun pegawai"*.

| Kontak | Terbukti ketika | Disimpan di |
| --- | --- | --- |
| WhatsApp | pegawai membuka tautan WhatsApp dan membuat kata sandi | `staff_contacts` (SQ Hub) |
| Surel | pegawai memakai tautan surel Keycloak, atau menekan "Kirim verifikasi" di laman Akun | `emailVerified` Keycloak; dicerminkan ke `staff_contacts` |

Nilai kontaknya ikut disimpan, jadi nomor atau alamat yang kemudian diganti otomatis kehilangan
status terverifikasi lewat perbandingan — tanpa trigger dan tanpa pekerjaan pembersih.

## 4. Satu tautan terpakai, tautan lain kedaluwarsa

### 4.0 ACT-PAR-001 — keduanya dikirim, bukan salah satu (24 Des 2026)

Keputusan owner 24 Desember 2026: *"keduanya jalan paralel aja. tapi link mana yg dipakai duluan,
link yg lainnya expired. nanti bikin link verifikasi lagi dari pengaturan akun. ... ini diterapkan
untuk semua terkait aktivasi dan verifikasi akun."* Owner juga menegaskan **tidak pernah**
memutuskan bahwa surel hanya cadangan bila WhatsApp gagal.

Yang terjadi sebelumnya, dan itulah cacatnya: pada jalur organ, WhatsApp yang berhasil membuat
surelnya tidak pernah berangkat. Anggota yang nomornya salah ketik karena itu tidak punya jalan
kedua sama sekali — padahal alamat surelnya ada dan benar. Persis kebalikan dari alasan jalur
WhatsApp dibuat.

Berlaku untuk **semua** jalur aktivasi: pegawai dari panel HCIS, anggota organ dari SQ Hub, kiriman
pertama maupun kiriman ulang.

1. **Keduanya dikirim sekaligus**, masing-masing dengan tautannya sendiri. Bila hanya satu kontak
   yang diketahui, yang ada saja yang dikirim.
2. **Yang dipakai lebih dulu menang.** Ia mengaktifkan akunnya dan menandai kontak itu
   terverifikasi; pasangannya dicabut dengan `revoked_reason = 'paired_link_used'` **dalam
   transaksi yang sama** dengan klaimnya. Kalau pencabutan itu dipisah dan gagal, tautan kedua
   tetap hidup padahal akunnya sudah aktif — pintu kedua yang justru hendak ditutup aturan ini.
3. **Yang membuka tautan pasangan tidak melihat galat.** Jawabannya `ACTIVATION_DONE_VIA_WHATSAPP`
   atau `ACTIVATION_DONE_VIA_EMAIL`, dan halamannya berbunyi "Akun ini sudah diaktifkan lewat
   tautan yang dikirim ke WhatsApp/surel Anda. Silakan langsung masuk." Salurannya **dibaca** dari
   tautan yang benar-benar dipakai (`usedChannel`), bukan ditebak.
4. **Kontak yang belum terbukti diverifikasi belakangan** dari halaman pengaturan akun.
   `VERIFY_EMAIL` karena itu **tidak lagi dipasang saat pembuatan akun**, pegawai maupun organ:
   memaksa verifikasi surel pada login pertama akan mengurung orang yang mengaktifkan lewat
   WhatsApp justru karena surelnya tidak sampai.

   Butir ini **belum lengkap**: jalan bagi pemilik akun untuk membuktikan alamatnya sendiri adalah
   pekerjaan lanjutan, bukan sesuatu yang sudah ada. Timbangannya ada di runbook hardening
   `sq-core-ops` (repository privat).

Dua perubahan skema memungkinkannya (migrasi `0047_aktivasi_paralel.sql`):

- `channel` menerima `'email'`, bukan `'whatsapp'` saja.
- Indeks hidupnya menjadi unik per `(issuer, subject, channel)`, bukan per `(issuer, subject)`.
  Jadi tetap **satu tautan hidup per saluran** — kirim ulang di saluran yang sama tetap mencabut
  yang lama (`superseded`) — tetapi pasangan di saluran lain boleh hidup berdampingan.

Kegagalan kirim mencabut **tautan yang gagal itu saja**, bukan semua tautan hidup orang itu:
kegagalan surel tidak boleh meniadakan WhatsApp yang sudah jalan.

Jam kirim WhatsApp tetap 06.00–21.00 WIB; surel tidak menunggu.

**Asumsi `DRAFT`** (diambil sendiri karena belum ada keputusan owner; dilaporkan untuk dikoreksi):

1. `revoked_reason = 'paired_link_used'` sebagai nama keadaan "mati karena pasangannya dipakai",
   dibedakan dari `superseded` (kirim ulang) dan `send_failed` (tidak jadi berangkat), karena
   ketiganya harus dijawab dengan kalimat yang berbeda kepada orangnya.
2. Kirim ulang membatalkan tautan lama **di saluran itu saja**, bukan kedua-duanya. Kirim ulang
   lewat WhatsApp berarti nomornya yang dibetulkan; membunuh surel yang sudah sampai dengan benar
   hanya mengurangi jalan.
3. Umur tautan surel sama dengan tautan WhatsApp, 12 jam.
4. Pesan penolakan **menyebut salurannya** ("sudah diaktifkan lewat WhatsApp Anda") alih-alih
   kalimat umum. Yang memegang tautan itu memang pemilik kontaknya, jadi yang diberitahukan bukan
   hal baru baginya, dan tanpa saluran kalimatnya tidak menolong siapa pun.
5. `sendPasswordInitialization` **tetap** mengirim `VERIFY_EMAIL` ke Keycloak. Itu jalur surel
   milik Keycloak, yang tautannya memang membuktikan alamat; melepasnya akan menghilangkan cap
   `emailVerified` Keycloak tanpa menggantinya dengan apa pun.
6. Pada `AKUN_MAIL_MODE=keycloak`, aktivasi lewat WhatsApp tetap **mengosongkan alamat surel** di
   Keycloak, karena token surel Keycloak tidak bisa dicabut dengan cara lain (§4.1). Sejak
   pengiriman paralel hal itu terjadi setiap kali, bukan hanya ketika WhatsApp gagal. Alamatnya
   tidak hilang: tersimpan di `staff_contacts` dan dipasang kembali dari laman Akun. Di production
   SQ Hub memegang surelnya sendiri, jadi cabang ini mati di sana.
7. Akun tanpa alamat surel menghasilkan langkah `noop`, bukan `failed`: tidak punya alamat adalah
   keadaan yang sah (butir 1), dan melaporkannya sebagai gagal menandai seluruh penyimpanan
   sebagai `partial_failure`.

### 4.1 Ketika tautan surelnya milik Keycloak

Bagian di bawah ini berlaku hanya selama `ownsActivationMail` mati, yaitu ketika tautan surelnya
diterbitkan Keycloak dan karena itu tidak bisa dicabut SQ Hub. Di production SQ Hub mengirim
surelnya sendiri, sehingga pasangan surel adalah baris `staff_activation_links` biasa dan §4.0 yang
berlaku.

Dua arah, keduanya wajib.

**Tautan surel dipakai lebih dulu → tautan WhatsApp mati.** Dicek hidup-hidup ke Keycloak: bila
`UPDATE_PASSWORD` tidak lagi tertunda, SQ Hub mencabut tautan WhatsApp dan menjawab
`ACTIVATION_ALREADY_DONE`. Bukan tanda tersimpan yang bisa basi.

**Tautan WhatsApp dipakai lebih dulu → tautan surel mati.** Keycloak 26.7.2 tidak punya endpoint
admin untuk mencabut action token yang sudah terbit. Dari sumbernya, satu-satunya keadaan yang bisa
diubah lewat admin API dan membuat token itu ditolak — tanpa menonaktifkan akunnya — adalah alamat
surelnya:

- `AbstractActionTokenHandler.verifyEmail`: `t.getEmail() == null || t.getEmail().equals(context.getAuthenticationSession().getAuthenticatedUser().getEmail())`, gagal dengan `Errors.INVALID_EMAIL`. Token membawa klaim `eml` berisi alamat saat token diterbitkan (`UserResource.executeActionsEmail`).
- `LoginActionsService.handleActionToken` memeriksa realm aktif, `checkSsl`, pengguna ada dan **enabled**, klien ada dan enabled, redirect URI, required action, dan kunci tanda tangan. **Tidak ada** pemeriksaan `notBefore` pengguna maupun realm, jadi `POST users/{id}/logout` tidak mencabut apa pun di sini.
- Menyetel kata sandi tidak mencabut token; mencabut required action juga tidak.

Karena itu `setActivationPassword` mengosongkan `email` di Keycloak saat tautan WhatsApp dipakai.
Alamatnya tidak hilang: disimpan di `staff_contacts` sebagai kontak yang belum terverifikasi, dan
laman Akun pegawai memasangnya kembali ketika pegawai menekan "Kirim verifikasi".

**Hanya selagi ada yang perlu dicabut.** Mengosongkan alamat itu mahal bagi pegawai — selama kosong
ia tidak punya jalur pemulihan kata sandi sendiri — jadi pengosongan hanya dilakukan bila undangan
surel terakhir masih lebih muda dari `lifespan` token Keycloak (12 jam, sama dengan
`ACTIVATION_LINK_TTL_HOURS`). Lewat itu tautan surelnya sudah mati sendiri dan tidak ada yang
dicabut, jadi alamatnya dibiarkan. Waktunya dibaca dari `platform_audit_events`
(`staff_identity.password_initialization`, `outcome = 'succeeded'`), bukan dari salinan baru yang
bisa berbeda. Dalam kasus yang biasa — "surelnya tidak sampai" baru ketahuan keesokan harinya —
pegawai jadi tetap memegang alamatnya.

Akibat yang disengaja selama alamat itu kosong: masuk memakai alamat surel tidak jalan (NIP tetap
jalan), pemulihan kata sandi lewat surel tidak jalan, dan pemulihan lewat Google tidak jalan. Semua
pulih begitu pegawai memverifikasi alamatnya dari laman Akun. `toIdentity` sengaja dilonggarkan
supaya identitas tanpa surel tetap terbaca oleh Admin SQ.

## 5. Kontrak

| Rute | Pemanggil | Isi |
| --- | --- | --- |
| `POST /internal/v1/staff-activation/link` | machine client HCIS (`STAFF_ACTIVATION_ALLOWED_CLIENTS`, service account) | `{employeeNumber, identitySubject, whatsapp, requestedBy:{accountId}}` → `{url, expiresAt, expiresInHours}` |
| `POST /internal/v1/staff-activation/contact-status` | machine client HCIS | `{identitySubjects:[…≤200], refresh?}` → `{contacts:[{identitySubject, emailVerified, emailPresent, whatsappVerified}]}` |
| `POST /activation/preview` | laman `/aktivasi`, tanpa sesi | `{token}` → `{employeeNumber, expiresAt}` |
| `POST /activation/complete` | laman `/aktivasi`, tanpa sesi | `{token, password}` → `{employeeNumber, signInPath}` |
| `POST /account/contacts/email` | pegawai yang sudah masuk, same-origin | `{email}` → `{sent:true}` |

Penolakan: `ACTIVATION_LINK_INVALID` (404), `ACTIVATION_LINK_SUPERSEDED` (410),
`ACTIVATION_LINK_EXPIRED` (410), `ACTIVATION_ALREADY_DONE` (409), `PASSWORD_ALREADY_SET` (409),
`EMPLOYEE_IDENTITY_CONFLICT` (409), `STAFF_NOT_FOUND` (404), `CONTACT_EMAIL_TAKEN` (409),
`ACTIVATION_UNAVAILABLE` (503).

**Tautan yang dimatikan, dan kenapa itu dibedakan (2026-12-21).** Tautan baru selalu mematikan
tautan sebelumnya, dan sebabnya dicatat pada `staff_activation_links.revoked_reason`. Sebab itu
sekarang ikut dibaca, karena ketiga sebabnya berarti tiga hal yang sama sekali berbeda bagi orang
yang memegang tautannya:

| `revoked_reason` | Penolakan | Kenapa |
| --- | --- | --- |
| `superseded` | `ACTIVATION_LINK_SUPERSEDED` (410) | Ada tautan yang lebih baru. Tautan yang dipegang pegawai **benar dan disalin utuh**; yang menolong dia hanyalah mengetahui bahwa ada pesan yang lebih baru. |
| `email_link_used` | `ACTIVATION_ALREADY_DONE` (409) | Kata sandinya memang sudah dibuat, lewat tautan surel. Itu persis yang sudah dikatakan kode ini. |
| `send_failed`, sebab lain, atau token yang tidak dikenal | `ACTIVATION_LINK_INVALID` (404) | Tautannya tidak pernah sampai ke tangan siapa pun. |

Sebelum pembedaan ini ketiganya dijawab `ACTIVATION_LINK_INVALID`, yang di halaman `/aktivasi`
berbunyi "Pastikan tautan disalin utuh, atau mintalah tautan baru kepada bagian SDM" — menyuruh
pegawai memeriksa salinan yang sudah benar, dan menyembunyikan satu-satunya hal yang menolong.
Keadaan yang paling mungkin terjadi justru yang paling salah dijawab: HC menekan tombolnya dua
kali, lalu mengirim pesan yang pertama.

Tidak satu pun badan permintaan di jalur ini masuk log: dua di antaranya membawa kata sandi, dua
lagi membawa token. Penolakan hanya menyebut aturan yang menolak.

## 6. Audit

- `staff_identity.activation_link_issued` — siapa membuat, untuk identitas mana, kapan kedaluwarsa. Tanpa token, tanpa nomor.
- `staff_identity.activation_link_redeemed` — tautan mana dipakai, dan apakah tautan surel ikut dicabut.
- `staff_identity.email_verification_requested` — pegawai meminta verifikasi alamatnya sendiri.

## 7. Asumsi DRAFT

1. **Alamat tautan `/aktivasi` di SQ Hub.** Serumpun dengan `/account`, dan tidak bertabrakan dengan rute mana pun. Belum ada keputusan owner tentang alamatnya.
2. **Sesudah kata sandi jadi, pegawai diarahkan ke Akun SQ**, bukan langsung ke HCIS: dari peluncur SQ Hub, HCIS tinggal satu klik, dan tidak perlu env baru berisi alamat web HCIS.
3. **Verifikasi nomor WhatsApp hanya terjadi lewat tautan aktivasi.** Verifikasi mandiri lewat OTP WhatsApp dari laman Akun belum dibangun; penggantian nomor tetap lewat HC. Spesifikasi tersendiri bila owner menginginkannya.
4. **Pemulihan kata sandi lewat surel hanya untuk akun yang surelnya terverifikasi.** Itu akibat langsung §4; akun yang aktif lewat WhatsApp mengurus lupa kata sandi lewat HC sampai ia memverifikasi surelnya.
5. **Penanda di panel HC berbunyi "terverifikasi" / "belum terverifikasi"**, bukan istilah teknis Keycloak.
6. **Laman Akun hanya boleh memverifikasi alamat yang sudah dipegang Akun SQ** untuk orang itu (baris `staff_contacts`, atau alamat yang sekarang ada di Keycloak). Alamat bebas akan membuat pegawai bisa memakai alamat rekannya: dengan `loginWithEmailAllowed`, alamat rekan itu lalu sampai ke akun ini saat masuk, rekannya tidak bisa lagi mendaftarkannya sendiri, dan surel verifikasi kita bisa dikirim ke mana saja. Pemilik alamat tetap HC, di HCIS.
7. **`UPDATE_EMAIL` tetap mati di realm `sq-staff`.** Jalur §5 `POST /account/contacts/email` tidak memakainya; ia memasang alamat lewat principal identity-management lalu mengirim `VERIFY_EMAIL` saja.
