# HUB-IMPL-029 — Halaman masuk mengatakan akun terkunci

**Status:** `DRAFT` 2026-12-22. Dibangun atas keputusan owner 2026-12-22 (lewat sesi penugas):
"kalau memang terkunci, katakan terkunci, dan tampilkan hitung mundur kapan boleh mencoba lagi",
beserta penimbangannya bahwa nama pengguna di `sq-staff` adalah NIP yang sudah diketahui sesama
pegawai.

## 1. Mengapa

Pagi 22 Desember 2026 owner tidak bisa masuk ke akunnya sendiri. Ia mengklik lupa sandi, membuat
kata sandi baru, dan mendaftarkan authenticator baru — semuanya tersimpan — dan tetap ditolak
dengan "Nama pengguna atau kata sandi tidak valid". Catatan Keycloak menunjukkan setiap
percobaannya ditolak dengan `LOGIN_ERROR / user_temporarily_disabled`: akunnya terkunci sementara
oleh brute force protection, bukan salah kata sandi.

Ia tidak punya cara mengetahuinya, dan karena mengira kata sandinya yang salah, ia mengganti kata
sandi — yang tidak membuka kunci sama sekali. Halaman masuk membuatnya memperbaiki hal yang tidak
rusak.

## 2. Apa yang sebenarnya terjadi di Keycloak 26.7.2

Diukur, bukan diduga. Semua yang di bawah ini diperiksa pada Keycloak 26.7.2 yang jar-nya
identik bita-per-bita dengan yang berjalan di production (`org.keycloak.keycloak-services-26.7.2.jar`
sha256 `213c45bb…`, `org.keycloak.keycloak-themes-26.7.2.jar` sha256 `a89cbd82…`).

**Keycloak sudah membedakan keadaan ini; yang disamakan hanyalah terjemahannya.**
`AbstractUsernameFormAuthenticator.disabledByBruteForceError()` mengembalikan kunci pesan
tersendiri, `accountTemporarilyDisabledMessage`, bukan `invalidUserMessage` yang dipakai untuk
kata sandi salah. Tetapi berkas bahasa bawaan Keycloak menerjemahkan ketiganya menjadi kalimat
yang sama persis:

```
invalidUserMessage=Nama pengguna atau kata sandi tidak valid.
accountTemporarilyDisabledMessage=Nama pengguna atau kata sandi tidak valid.
accountPermanentlyDisabledMessage=Nama pengguna atau kata sandi tidak valid.
```

Jadi perbaikannya ada di tema, bukan di kode: **tidak perlu authenticator SPI sendiri.**

**Tidak ada sisa waktu yang sampai ke halaman.** `isDisabledByBruteForce()` memanggil
`challenge(context, error, field)`, yang membuat `new FormMessage(field, error)` tanpa satu pun
parameter. Tidak ada `{0}` yang bisa diisi, dan tidak ada endpoint non-admin yang menyebutkan
`failedLoginNotBefore`. **Hitung mundur sungguhan menuntut authenticator SPI sendiri.** Itu tidak
dibangun di sini; lihat §6.

**Mencoba lagi selama terkunci TIDAK memperpanjang kuncian.** Ini diukur, dan hasilnya kebalikan
dari dugaan awal. Jalur kunci memakai `context.forceChallenge(...)`, bukan `failureChallenge(...)`,
sehingga percobaan yang ditolak tidak pernah sampai ke `badPasswordHandler` dan tidak pernah
memanggil `BruteForceProtector.failedLogin()`. Pada Keycloak lokal yang sama, sesudah lima
kegagalan sungguhan lalu dua percobaan lagi selama terkunci:

| | `numFailures` | `lastFailure` | `failedLoginNotBefore` |
|---|---|---|---|
| sesudah 5 kegagalan sungguhan | 5 | 1797903209311 | 1797904109 |
| sesudah percobaan dengan kata sandi **benar** | 5 | 1797903209311 | 1797904109 |
| sesudah percobaan dengan kata sandi **salah** | 5 | 1797903209311 | 1797904109 |

Tidak satu angka pun bergerak. Karena itu pesannya **tidak** boleh berbunyi "setiap percobaan
memulai ulang hitungannya": itu tidak benar, dan menakut-nakuti orang tanpa sebab. Yang benar
adalah sebaliknya, dan itulah yang ditulis.

## 3. Keputusan

Tema `sq-hub` menerjemahkan ulang dua kunci pesan itu. Tidak ada perubahan kode, tidak ada
perubahan setelan realm.

```
accountTemporarilyDisabledMessage=Akun terkunci sementara karena terlalu banyak percobaan masuk
yang gagal. Tunggu paling lama 15 menit, lalu coba lagi. Mencoba lebih awal tidak menambah lama
kuncian. Kata sandi Anda tidak berubah, jadi tidak perlu membuat yang baru.
```

Tiga kalimat, masing-masing menjawab satu hal yang tidak diketahui owner pagi itu: **apa** yang
terjadi, **kapan** boleh mencoba lagi, dan bahwa **mengganti kata sandi tidak ada gunanya**.

- **"paling lama 15 menit"** bukan tebakan dan bukan hitung mundur palsu. Pada `sq-staff`,
  `bruteForceStrategy=MULTIPLE`, `waitIncrementSeconds=900` dan `maxFailureWaitSeconds=900`,
  sehingga `waitSeconds = min(900, 900 × ⌊numFailures ÷ 5⌋)` selalu bernilai 900 begitu akun
  terkunci. Lima belas menit karena itu adalah **batas atas yang tepat**, berapa pun jumlah
  kegagalannya; sisa waktu yang sebenarnya hanya bisa lebih pendek, tidak pernah lebih panjang.
  CI menegaskan ketiga setelan itu masih bernilai demikian, sehingga angkanya tidak bisa diam-diam
  menjadi salah.
- **`accountPermanentlyDisabledMessage`** juga diterjemahkan. `permanentLockout=false`, jadi
  jalur ini tidak terjangkau hari ini; ia diisi supaya tidak tertinggal sebagai kalimat
  menyesatkan kalau setelan itu pernah berubah.

Setelan brute force realm (angka 5 dan 900) **tidak disentuh** oleh perubahan ini.

## 4. Karir dan Keluarga tetap memakai kalimat umum

Keputusan owner menimbang `sq-staff`, di mana nama pengguna adalah NIP yang sudah diketahui
sesama pegawai. Penimbangan itu tidak berlaku untuk `sq-karir` dan `sq-keluarga`, yang nama
penggunanya NIK, nomor WhatsApp, atau alamat surel pelamar dan orang tua, dan yang halaman
masuknya terbuka untuk siapa saja di internet. Karena itu kedua tema anak **mengembalikan**
kalimat umum Keycloak, dan tidak ikut berubah.

Lapis penjaganya ada dua, dan keduanya sudah ada tesnya:

1. `NikPasswordAuthenticator` memang tidak pernah memakai kunci pesan ini; ia memakai
   `karirInvalidCredentials` sendiri, termasuk pada jalur terkunci
   (`KarirIdentityIT.bruteForceLockKeepsTheGenericMessage`).
2. `themes/sq-karir/login/messages/messages_id.properties` menuliskan kembali teks umum itu,
   supaya warisan dari `sq-hub` tidak diam-diam melonggarkannya kalau suatu saat jalur masuk
   bawaan Keycloak ikut terpakai di realm itu. `sq-keluarga` mewarisi `sq-karir`.

## 5. Apa yang bocor dan apa yang tidak

Ada di [docs/security/akun-sq-pesan-akun-terkunci.md](../security/akun-sq-pesan-akun-terkunci.md),
termasuk pengukuran keadaan **sebelum** perubahan ini.

## 6. Yang tidak dibangun

- **Hitung mundur sungguhan.** Menuntut authenticator SPI sendiri (§2). Tidak dibangun, dan tidak
  ada angka tiruan yang dipasang sebagai penggantinya. Kalau kelak diinginkan, bentuknya: sebuah
  authenticator yang menggantikan `auth-username-password-form`, membaca
  `UserLoginFailureModel.getFailedLoginNotBefore()`, dan meneruskannya sebagai parameter
  `FormMessage`. Biayanya satu provider JAR baru pada jalur masuk seluruh SQ Suite, yang jauh
  lebih berat daripada nilai tambahnya di atas kalimat §3.
- **Perubahan setelan brute force.** Lihat §7.

## 7. Usul terpisah, bukan bagian dari perubahan ini

`maxDeltaTimeSeconds=43200` berarti hitungan kegagalan baru benar-benar nol sesudah 12 jam tanpa
kegagalan. Dengan `failureFactor=5`, lima salah ketik yang tersebar sepanjang satu hari kerja
tetap menumpuk menjadi kunci 15 menit. Angka itu mungkin terlalu ketat untuk pegawai yang
mengetik NIP panjang di ponsel. Ini **tidak** diubah di sini; owner yang memutuskan apakah perlu
ditinjau.

## 8. Acceptance criteria

1. Akun `sq-staff` yang terkunci sementara melihat kalimat §3, baik ketika kata sandi yang
   diketik benar maupun salah.
2. Akun `sq-staff` yang **tidak** terkunci dan salah kata sandi tetap melihat kalimat umum.
3. Nama pengguna yang **tidak ada** tidak pernah melihat kalimat terkunci, termasuk ketika akun
   lain di realm yang sama sedang terkunci.
4. Percobaan yang ditolak karena terkunci tidak menggeser `failedLoginNotBefore`.
5. `sq-karir` dan `sq-keluarga` tetap memakai kalimat umum di semua keadaan.
6. Setelan realm yang menjadikan "15 menit" benar masih bernilai demikian.

(1)–(4) dan (6) diuji ujung ke ujung pada Keycloak sungguhan di
`.github/workflows/keycloak-infra.yml`, langkah "Verify the locked-account message
(HUB-IMPL-029)". (5) dijaga oleh langkah "Karir and Keluarga keep the generic message" dan oleh
`KarirIdentityIT`.

## 9. Pemasangan

Tema hidup di repositori ini (`infra/keycloak/themes/`). Perubahan yang hanya menyentuh tema tidak
perlu membangun ulang provider, jadi urutannya (semua di repo `sq-core-ops`):

| Langkah | Perintah | Akibatnya pada pengguna |
| --- | --- | --- |
| Bangun bundel | `scripts/build/keycloak-inputs.sh <checkout SQ-Hub> <commit> --themes-only` | tidak ada; berjalan di workstation, tanpa Maven |
| Salin ke Mi8 | `ssh mi8vps-root 'cat > /data/local/tmp/…' < …` | tidak ada |
| Periksa dulu | `keycloak-release.sh themes-check` | tidak ada; baca-saja, tanpa kunci rilis |
| Pasang | `keycloak-release.sh themes /data/local/tmp/keycloak-themes-<sha8>` | **tidak ada**: tema dibaca saat Keycloak mulai |
| Buktikan | `keycloak-release.sh themes-verify /data/local/tmp/keycloak-themes-<sha8>` | tidak ada; baca-saja |
| Aktifkan | `keycloak-release.sh restart` | **seluruh proses masuk SQ Suite putus 1–6 menit** |

Hanya langkah terakhir yang terasa. Tema di-cache pada mode production, jadi pemasangannya bisa
dilakukan kapan saja dan perubahan ini **baru terlihat sesudah Keycloak dimulai ulang**. Jalankan
`restart` di jam sepi, dan tidak pernah pada jam 19 UTC (jam backup).

`themes` mengembalikan sendiri pemasangannya bila salah satu gerbang menolaknya; untuk membatalkan
sesudah pemasangan diterima, pasang bundel tema rilis sebelumnya dengan perintah yang sama.
