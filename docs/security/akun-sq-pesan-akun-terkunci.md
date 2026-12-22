# Pesan "akun terkunci" di halaman masuk: apa yang bocor dan apa yang tidak

Dokumen ini menyertai [HUB-IMPL-029](../specs/HUB-IMPL-029-pesan-akun-terkunci.md). Ia menjawab
satu pertanyaan saja, sejujur mungkin: **sesudah halaman masuk `sq-staff` mengatakan "akun
terkunci", apa yang bisa dipelajari seseorang yang tidak berhak, yang sebelumnya tidak bisa?**

Keputusan owner (22 Desember 2026) adalah membedakan pesan terkunci dari pesan kata sandi salah,
dengan alasan nama pengguna di `sq-staff` adalah NIP yang sudah diketahui sesama pegawai. Dokumen
ini tidak menimbang ulang keputusan itu. Ia mencatat harganya dengan tepat, supaya keputusan
berikutnya dibuat di atas angka, bukan di atas ingatan.

## 1. Keadaan sebelum perubahan — diukur, bukan diasumsikan

Dugaan yang wajar adalah "Keycloak menyamarkan semuanya, jadi tidak ada yang bocor". Itu diperiksa
pada Keycloak 26.7.2 yang jar-nya identik dengan production, dengan tema `sq-hub` apa adanya.
Hasilnya:

| Yang diketik | Pesan | Melekat pada ruas |
|---|---|---|
| nama pengguna ada, kata sandi salah | Nama pengguna atau kata sandi tidak valid. | nama pengguna |
| nama pengguna tidak ada | Nama pengguna atau kata sandi tidak valid. | nama pengguna |
| nama pengguna ada dan terkunci, kata sandi benar | Nama pengguna atau kata sandi tidak valid. | nama pengguna |
| nama pengguna ada dan terkunci, kata sandi salah | Nama pengguna atau kata sandi tidak valid. | nama pengguna |

Keempatnya menghasilkan halaman yang sama. Perlu dicatat bahwa di dalam kode Keycloak keempatnya
**tidak** sama: kata sandi salah melekat pada ruas kata sandi (`FIELD_PASSWORD`), sedangkan nama
pengguna tak dikenal melekat pada ruas nama pengguna (`FIELD_USERNAME`). Template `keycloak.v2`
yang menjadi induk tema `sq-hub` menampilkan keduanya di tempat yang sama, sehingga perbedaan itu
tidak terlihat dari luar.

**Kesimpulan keadaan sebelumnya: halaman masuk `sq-staff` tidak membocorkan apa pun tentang
keberadaan sebuah akun.** Jadi perubahan ini betul-betul menambah sesuatu; ia tidak sekadar
mengakui kebocoran yang sudah ada.

## 2. Keadaan sesudah perubahan

| Yang diketik | Pesan |
|---|---|
| nama pengguna ada, kata sandi salah, tidak terkunci | Nama pengguna atau kata sandi tidak valid. |
| nama pengguna **tidak ada** | Nama pengguna atau kata sandi tidak valid. |
| nama pengguna ada dan **terkunci** (kata sandi benar atau salah) | Akun terkunci sementara karena terlalu banyak percobaan masuk yang gagal… |

### Yang kini bocor

**Satu hal, dan hanya satu:** bahwa sebuah nama pengguna tertentu **ada dan sedang terkunci**.

Untuk memperolehnya, penyerang harus terlebih dahulu **mengunci akun itu sendiri** dengan lima
percobaan gagal. Artinya kalimat ini hanya menjawab "akun ini ada" bagi penyerang yang bersedia
mengunci pemiliknya dari akunnya sendiri selama 15 menit — tindakan yang berisik, tercatat
sebagai `USER_DISABLED_BY_TEMPORARY_LOCKOUT` di event Keycloak, dan langsung terasa oleh
pemiliknya. Dibandingkan dengan oracle enumerasi yang sesungguhnya — yang menjawab "ada atau
tidak" dalam satu permintaan, diam-diam, tanpa jejak — ini jauh lebih mahal bagi penyerang.

Perlu jujur juga: biaya itu **bukan nol**. Seseorang yang memang ingin memetakan daftar NIP yang
aktif bisa melakukannya, dengan harga mengunci setiap orang yang ia periksa.

### Yang tidak bocor

- **Nama pengguna yang tidak ada tidak pernah memicu pesan terkunci.** Ini syarat yang diminta
  secara khusus, dan ia bukan kebetulan: jalur kunci Keycloak menuntut sebuah `UserModel`, dan
  nama pengguna tak dikenal tidak pernah menghasilkan satu pun. Diuji secara terpisah, termasuk
  dalam keadaan di mana akun lain di realm yang sama sedang terkunci — acceptance criterion 3,
  dijaga CI.
- **Benar atau salahnya kata sandi tidak bocor selama akun terkunci.** Keycloak memeriksa kunci
  **sebelum** membandingkan kata sandi, jadi halaman yang terkunci tidak bisa dipakai sebagai
  pemeriksa kata sandi.
- **Sisa waktu tidak bocor**, karena memang tidak pernah dikirim ke halaman.
- **Jumlah percobaan yang tersisa sebelum terkunci tidak bocor.**
- **`sq-karir` dan `sq-keluarga` tidak berubah sama sekali.** Lihat §3.

### Yang tidak berubah

Kalimat ini tidak menambah atau mengurangi satu pun percobaan yang diizinkan. Brute force
protection bekerja persis seperti sebelumnya; yang berubah hanya apa yang diberitahukan kepada
orang yang sudah terkunci.

## 3. Mengapa Karir dan Keluarga tidak ikut

Penimbangan owner berlaku untuk `sq-staff`: di sana nama pengguna adalah NIP, yang sudah beredar
di antara sesama pegawai, sehingga menyamarkannya tidak melindungi apa pun.

Di `sq-karir` dan `sq-keluarga` nama penggunanya NIK, nomor WhatsApp, atau alamat surel pelamar
dan orang tua. Di sana kalimat "terkunci" akan menjawab pertanyaan yang sungguh-sungguh sensitif —
"apakah orang ini melamar kerja di yayasan ini?", "apakah nomor ini milik orang tua murid di
sini?" — kepada siapa saja di internet. Keuntungannya pun jauh lebih kecil, karena
`NikPasswordAuthenticator` memang sudah dirancang untuk tidak membedakan keadaan ini.

Karena itu kedua realm tetap memakai kalimat umum. Ini **mempersempit** keputusan owner ke
tempat alasannya berlaku, bukan melonggarkannya.

## 4. Yang dipertimbangkan dan tidak dipakai

**Memberi tahu pengguna tanpa memberi tahu penyerang.** Dicari, tidak ditemukan dalam batas
"tanpa SPI". Halaman masuk tidak tahu siapa yang sedang melihatnya; apa pun yang ditampilkannya
kepada pemilik akun yang sah, ditampilkan juga kepada siapa pun yang mengetikkan nama pengguna
yang sama. Jalur yang benar-benar tidak membocorkan apa pun adalah mengirimkan keterangan itu ke
saluran yang sudah dimiliki akun tersebut — surel atau WhatsApp yang terverifikasi — dan bukan ke
halaman. Itu perubahan yang jauh lebih besar (Keycloak tidak mengirim apa pun saat mengunci), dan
tidak dikerjakan di sini. Kalau kelak kebocoran §2 dinilai terlalu mahal, inilah arah yang
sebaiknya ditempuh, bukan kembali menyamarkan pesannya.

## 5. Yang harus tetap benar

Kalau salah satu dari ini tidak lagi benar, dokumen ini sudah usang dan kebocorannya lebih besar
dari yang tertulis di atas:

1. Nama pengguna yang tidak ada tidak pernah melihat kalimat terkunci.
2. `sq-karir` dan `sq-keluarga` tetap memakai kalimat umum.
3. `waitIncrementSeconds` dan `maxFailureWaitSeconds` pada `sq-staff` tetap 900, sehingga "paling
   lama 15 menit" tetap merupakan batas atas yang benar.
4. Halaman yang terkunci tidak membedakan kata sandi benar dari kata sandi salah.

Keempatnya dijaga oleh `.github/workflows/keycloak-infra.yml` pada Keycloak sungguhan, bukan oleh
pembacaan berkas. Nomor 2 dijaga dua kali: nilai efektifnya dihitung mengikuti urutan penggabungan
Keycloak sendiri (Inggris sepanjang rantai induk dulu, lalu locale yang diminta), dan sesudah itu
sebuah realm sekali pakai bertema `sq-keluarga` benar-benar dikunci lalu halamannya dibaca.

### Satu hal yang belum terverifikasi: realm `master`

`infra/keycloak/realm/master-production-recovery.json` memakai `loginTheme: sq-hub`, jadi halaman
masuk realm `master` ikut memakai kalimat baru ini. Repositori tidak mengatur brute force untuk
`master` sama sekali, dan bawaan Keycloak adalah mati, jadi seharusnya kalimat itu tidak pernah
muncul di sana. Dua hal yang perlu dicatat jujur:

- Nilai `bruteForceProtected` realm `master` di production tidak bisa dibaca dari repositori, jadi
  pernyataan di atas adalah bawaan Keycloak, bukan hasil pengukuran.
- Kalaupun menyala, `/admin/` dan `/realms/master/` ditutup di proxy publik, sehingga halaman itu
  tidak terjangkau dari internet. Nama pengguna admin juga bukan NIP, jadi alasan owner membedakan
  kalimatnya tidak berlaku di sana.

Kalau realm `master` suatu saat dibuka ke publik, periksa dulu brute force-nya dan beri `master`
tema sendiri yang mengembalikan kalimat umum, seperti yang dilakukan `sq-karir`.
