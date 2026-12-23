# QURAN-IMPL-001 — Al-Qur'an R1: mushaf, tanda baca, dan papan tilawah

**Status:** DRAFT (2026-12-15). **Gate lisensi §2 sudah dijalankan dan hasilnya mengubah sumber konten.** Owner menjawab O-1 dengan **pilihan A** pada 2026-12-15: yayasan didaftarkan sebagai developer Quran Foundation dan terikat sembilan syarat §2.3. Tidak ada lagi pertanyaan owner yang memblokir; Q2 ke atas menunggu kredensial, bukan keputusan.
**Produk:** SQ Hub — aplikasi `quran` (Al-Qur'an), berjalan di dalam proses Hub (ADR-0014 D6 alasan 3, kompromi)
**Owner produk:** Kepala HCM (`quran_admin`, QURAN-001 §15 D-06)
**Tanggal:** 2026-12-15
**Depends on:**
- [QURAN-001](../product/quran-module-design.md) revisi 0, terutama §4–§13 dan §15
- [ADR-0013](../architecture/adr/0013-al-quran-shared-module.md) (ACCEPTED), termasuk bagian "Release gates"
- [ADR-0011](../architecture/adr/0011-kirim-sq-shared-whatsapp-capability.md) (pola aplikasi di dalam proses Hub), [ADR-0014](../architecture/adr/0014-sq-suite-ecosystem-structure.md) D6 dan D9, ADR-0001, ADR-0003, ADR-0006, ADR-0007, ADR-0008, ADR-0010
- [HUB-IMPL-018](HUB-IMPL-018-organization-directory-foundation.md) (kontrak baca Directory), HUB-IMPL-002 / HUB-IMPL-009 (Application Registry dan Access), HUB-IMPL-016 dan HUB-IMPL-022 (launcher)
- [KERJA-IMPL-001](KERJA-IMPL-001-r1-papan-kerja.md) dan [KIRIM-IMPL-001](KIRIM-IMPL-001-r1-nomor-dan-kirim.md) sebagai preseden bentuk aplikasi di proses Hub, login host sendiri, CLI peran, dan gate Mi8
- [STRUKTUR-001](../product/struktur-sq-suite.md) §5.2 (baris Al-Qur'an) dan §9

**Pemakai pertama:** seluruh pegawai aktif yayasan. Al-Qur'an adalah aplikasi pertama di proses Hub yang pemakai hariannya seluruh angkatan kerja, bukan sekelompok admin (ADR-0013, "Consequences").

---

## 1. Tujuan dan batas rilis

R1 membuat **mushaf yang benar-benar bisa dibaca dari HCIS, dengan tanda terakhir baca yang menghasilkan papan skor bulanan yang bisa dipakai HCIS untuk penghargaan.**

R1 berisi delapan butir QURAN-001 §13. Di luar R1: R2 (audio), R3 (pengingat), R4 (keluarga dan mobile). REWARD-001 di HCIS berjalan paralel dan **bukan** bagian specification ini; yang menjadi kewajiban R1 hanyalah kontrak §11.3 (di sini §9).

---

## 2. Gate lisensi (QURAN-001 §5.2, ADR-0013 "Release gates")

Gate ini dijalankan pada **2026-12-15** dengan membuka pernyataan lisensi masing-masing penerbit, satu per satu, bukan rata-rata per penyedia. **Hasilnya: tiga baris QURAN-001 §5.1 tidak lolos dan sumbernya diganti.** Sesuai §5.2, sumber yang tidak mengizinkan disimpan dan dilayani sendiri **diganti, bukan dipakai diam-diam**.

### 2.1 Hasil per sumber daya

| # | Isi | Sumber yang diperiksa | Pernyataan lisensi | Tanggal cek | Putusan |
| --- | --- | --- | --- | --- | --- |
| L-1 | Teks Arab Uthmani | [tanzil.net/download](https://tanzil.net/download/) — "Terms of Use" | "Permission is granted to copy and distribute verbatim copies of the Quran text provided here, but changing the text is not allowed. The text can be used in any website or application, provided that its source (Tanzil Project) is clearly indicated, and a link is made to tanzil.net…" | 2026-12-15 | **LOLOS.** Boleh disimpan, dilayani sendiri, dan **boleh ikut di repositori publik**. Lisensinya dipastikan lagi saat berkasnya diunduh: lihat §2.2. |
| L-2 | Batas ayat per halaman (pembanding) | [tanzil.net/docs/quran_metadata](https://tanzil.net/docs/quran_metadata) (`quran-data.xml`, `quran-data.js`) | Terbit di situs yang sama dengan Terms of Use L-1, sebagai "additional resources" pada halaman unduh itu | 2026-12-15 | **LOLOS** dengan syarat yang sama. Dipakai sebagai pembanding otomatis di tes (QURAN-001 §5.3). |
| L-3 | Tata letak 15 baris edisi 1421 H | [QUL — KFGQPC V2 layout (1421H print)](https://qul.tarteel.ai/resources/mushaf-layout/kfgqpc-v2-layout-1421h-print?tab=licence) | **"Licence not yet confirmed. We have not confirmed the licence of this resource yet. Until we do, treat it as all rights reserved and check its terms with the publisher before you use it."** | 2026-12-15 | **TIDAK LOLOS.** Diganti (§2.3). |
| L-4 | Font per halaman (QCF V2) | [QUL — QPC V2 Font](https://qul.tarteel.ai/resources/font/qpc-v2-font) | Teks yang sama persis dengan L-3: "Not yet confirmed… treat it as all rights reserved" | 2026-12-15 | **TIDAK LOLOS.** Diganti (§2.3). |
| L-5 | Font kepala surah dan basmalah | QUL — "Surah name font v2", "Surah header font" | Sama: "Not yet confirmed… all rights reserved" | 2026-12-15 | **TIDAK LOLOS.** Diganti (§2.3). |
| L-6 | Font KFGQPC langsung dari penerbitnya | [qurancomplex.gov.sa/fonts](https://qurancomplex.gov.sa/fonts) | **Tidak ada pernyataan lisensi di mana pun di situs itu** — tidak di halaman koleksi, tidak di halaman tiap font, tidak di footer. Halaman hak cipta lama yang dirujuk mirror pihak ketiga (`dm.qurancomplex.gov.sa/copyright-2/`) menjawab **404**. | 2026-12-15 | **TIDAK JELAS.** Lihat §2.2. |
| L-7 | Terjemah Indonesia Kemenag | [quranenc.com — `indonesian_affairs`](https://quranenc.com/en/browse/indonesian_affairs), dialog "Terms and Policies" | Tujuh syarat eksplisit, dikutip lengkap di §2.4 | 2026-12-15 | **LOLOS, bersyarat.** Syaratnya membawa kewajiban operasional, bukan sekadar atribusi. |
| L-8 | Nama surah Indonesia | `api.quran.com/api/v4/chapters?language=id` (seperti ditulis QURAN-001 §5.1) | Host itu kini **deprecated**; penggantinya `apis.quran.foundation` tunduk pada [Developer Terms](https://api-docs.quran.foundation/legal/developer-terms/) yang **melarang menyimpan konten lebih dari 1 pekan** di luar Content Sync | 2026-12-15 | **TIDAK LOLOS seperti dipakai di QURAN-001.** Diganti (§2.5). |

### 2.2 Dua temuan yang harus dibaca apa adanya

**QUL bukan penerbit, dan QUL tidak menyatakan lisensi apa pun.** QUL sendiri mengatakannya: FAQ-nya menulis *"We recommend reviewing the licensing information provided by each resource's author before use."* Saat gate ini dijalankan, **setiap** sumber daya yang diperiksa — sembilan tata letak dan font yang relevan, ditambah enam terjemah sebagai sampel pembanding — menampilkan kalimat yang sama: *licence not yet confirmed, treat it as all rights reserved*. Jadi bukan "lisensinya berbeda per sumber daya" seperti dugaan QURAN-001 §5.1; yang benar adalah **belum ada satu pun yang dikonfirmasi**. Mengambil berkas dari QUL hari ini berarti memakai karya yang penerbitnya sendiri belum menyatakan izin apa pun.

**KFGQPC tidak menerbitkan font per halaman, dan tidak menerbitkan syarat pemakaian.** Koleksi resmi di `qurancomplex.gov.sa/fonts` berisi 22 font umum (Naskh, Kufi, Kerajaan, layar, dan lain-lain), 8 font Qira'at, dan 3 font Mudrajat. **Font glyph per halaman (QCF V1/V2, `QCF_PNNN`) tidak ada di sana.** Berkas yang beredar luas itu diambil dari produk penerbitan desktop KFGQPC atau dari URL `qurancomplex.gov.sa/TTF/` yang sudah mati, lalu disebarkan pihak ketiga. EULA KFGQPC yang beredar ("free to use, copy and distribute; the Font Software cannot be Sold, Modified, Altered…") **hanya ditemukan di situs font pihak ketiga**, tidak di situs penerbitnya, dan tidak bisa dipastikan masih berlaku maupun mencakup berkas per halaman.

Catatan jujur: ini **tidak** berarti memakai font KFGQPC itu melanggar. Artinya **kita tidak bisa membuktikan izinnya**, dan ADR-0013 mensyaratkan izin yang "confirmed and recorded", bukan izin yang diduga. Jadi jalurnya ditutup untuk R1.

**Satu tambahan yang menguatkan L-1 dan L-2.** Saat berkasnya benar-benar diunduh (2026-12-15), blok hak cipta di dalam `quran-uthmani.txt` sendiri menyatakan lisensinya dengan jelas dan dengan tahun berjalan: *"Tanzil Quran Text (Uthmani, Version 1.1) / Copyright (C) 2007-2026 Tanzil Project / License: Creative Commons Attribution 3.0"*. Elemen akar `quran-data.xml` membawa `license="cc-by"`. Jadi penyebutan CC BY 3.0 di QURAN-001 §5.1 **masih berlaku hari ini**, bukan peninggalan lama. Blok itu juga berisi perintah *"PLEASE DO NOT REMOVE OR CHANGE THIS COPYRIGHT BLOCK"* dan syarat bahwa pernyataan itu ikut di setiap salinan verbatim serta "reproduced appropriately" di berkas turunan — karena itu blok tersebut ikut utuh di repositori, ada tes yang menjaganya, dan `build.mjs` menuliskan atribusi Tanzil ke `manifest.json` setiap edisi.

### 2.3 Pengganti untuk L-3, L-4, L-5: Quran Foundation

Satu-satunya jalur yang ditemukan dengan izin **tertulis, terbit hari ini, dan mencakup persis yang dibutuhkan** adalah Quran Foundation (penerbit Quran.com).

| Yang dibutuhkan | Jalur berizin | Pernyataan |
| --- | --- | --- |
| Tata letak 604 halaman × 15 baris edisi QCF V2 (1441 H; `mushafs:1` menyebut dirinya "King Fahd Complex Mushaf 1441 hijri print") | Content Sync, grup `mushafs:1` | *"mushafs — Mushaf metadata, page mappings, and positioned words."* |
| Teks dan metadata surah kanonik | Content Sync, grup `quran_core:1` | *"canonical Uthmani verse text, …, Surah metadata, and Juz/Hizb/Rub-el-Hizb boundaries"* |
| Font glyph per halaman QCF V2 | CDN `verses.quran.foundation/fonts/quran/hafs/v2/woff2/p{1..604}.woff2` | *"Local font caching and bundling font files with your application are also allowed if both of these conditions are met: You maintain an active account in the Developer Console. You credit Quran Foundation somewhere reasonably accessible…"* |

**Syarat yang mengikat kita, dan konsekuensinya pada desain:**

| # | Syarat (Developer Terms, "Last updated 2026-11-20") | Akibat di R1 |
| --- | --- | --- |
| QF-1 | Butuh **akun Developer Console** atas nama yayasan, dan yang mendaftar menyatakan punya wewenang mengikat organisasinya | Owner, bukan agent (§17 pertanyaan O-1) |
| QF-2 | Konten tidak boleh disimpan lebih dari **1 pekan** kecuali diperoleh dan dipelihara lewat **Content Sync**, dengan sinkron ulang **minimal tiap 7 hari** | Ada **timer sinkron mingguan** di proses Hub (§5.4), bukan skrip build sekali jalan |
| QF-3 | *"Including Quran Foundation Content or raw API data in a public source-code repository, package, or other downloadable data file is redistribution"* — dan **`SQ-Hub` adalah repositori publik** | **Konten dan font tidak pernah masuk git.** Semuanya dibangun ke `QURAN_CONTENT_ROOT` di Mi8 (§5.3) |
| QF-4 | *"a website generated once and left unsynced is a build-time bundle"* | Versi konten kedaluwarsa bila sinkron terakhir > 7 hari; aplikasi menolak melayani dan berkata apa adanya (§5.5) |
| QF-5 | Font boleh di-cache dan dilayani sendiri **hanya sebagai bagian terpadu aplikasi**, tidak boleh ditawarkan terpisah | Font dilayani di balik sesi Al-Qur'an, bukan sebagai unduhan publik (§6.1) |
| QF-6 | Wajib mencantumkan kredit, misalnya *"Quran fonts provided by Quran Foundation"* | Halaman "Tentang mushaf ini" (§8.4) |
| QF-7 | Aplikasi wajib punya **Privacy Policy dan Terms of Use yang bisa dibuka publik** | Dua halaman statis di `quran.sabilulquran.or.id` (§8.4) |
| QF-8 | Dilarang memakai kontennya untuk melatih, menyetel, atau mengevaluasi model ML/AI | Dicatat di `AGENTS.md` aplikasi; tidak ada pekerjaan R1 yang menyentuhnya |
| QF-9 | Insiden keamanan dilaporkan ke mereka dalam 24 jam; mereka boleh meminta log untuk audit | Masuk runbook OPS |

QF-2 dan QF-3 bukan rincian kecil. Keduanya **membalik rancangan pipeline** yang tersirat di QURAN-001: bukan "unduh sekali, verifikasi, simpan selamanya", melainkan "sinkron berkala, verifikasi tiap sinkron, simpan di luar git".

### 2.4 Syarat QuranEnc untuk terjemah Kemenag (L-7)

Dikutip lengkap dari dialog "Terms and Policies" di halaman terjemah itu:

> 1. No modification, addition, or deletion of the content.
> 2. Clearly referring to the publisher and the source (QuranEnc.com).
> 3. Mentioning the version number when re-publishing the translation.
> 4. Keeping the transcript information inside the document.
> 5. Notifying the source (QuranEnc.com) of any note on the translation.
> 6. Updating the translation according to the latest version issued from the source (QuranEnc.com).
> 7. Inappropriate advertisements must not be included when displaying translations of the meanings of the Noble Quran.

Syarat 3 dan 6 juga bukan sekadar atribusi: nomor versi QuranEnc (`version`, misalnya `1.0.x`, tersedia di `GET /api/v1/translations/list`) **wajib ditampilkan**, dan terjemahnya **wajib diperbarui** mengikuti rilis terbaru. Jadi terjemah ikut ke dalam timer sinkron §5.4, bukan sekali unduh.

**Diperiksa ulang 17 Des 2026 saat `fetch-enc.mjs` ditulis:** kunci `indonesian_affairs` masih terbit, versi **1.0.1**, judul "Indonesian Translation - Ministry of Religious Affairs". Dua terjemah Indonesia lain ada di QuranEnc (`indonesian_sabiq` 1.1.3, `indonesian_complex` 1.0.1); yang dipakai tetap `indonesian_affairs`, sesuai QURAN-001.

Ketujuh syarat dibawa oleh kode, bukan ditinggal di dokumen ini: syarat 1 dengan menyalin teks dan `footnotes` apa adanya (ada tes yang menjaga spasi di ujung tidak dirapikan), syarat 2 dan 3 dengan menulis penerbit, sumber, dan nomor versi ke **setiap berkas terjemah** dan menampilkannya di layar tempat terjemahnya dibaca, syarat 4 dengan menyimpan `catatan` walau kosong di berkas edisi, syarat 6 dengan menempatkan `fetch-enc.mjs` di dalam `jalankan.sh` dan timer §5.4. Syarat 5 (memberi tahu QuranEnc bila ada catatan atas terjemahnya) adalah pekerjaan orang, bukan kode. Syarat 7 terpenuhi karena tidak ada iklan di mana pun di aplikasi ini.

**Catatan kaki tidak ditampilkan (keputusan owner, 23 Des 2026).** Lembar ayat menampilkan terjemahnya saja. Angka seperti "[1]" di dalam teks dibiarkan, karena menghapusnya mengubah teks (syarat 1), dan nama sumber menaut ke ayat itu di QuranEnc.com, tempat catatan aslinya terbit. Catatannya tetap tersimpan di berkas edisi.

### 2.5 Pengganti untuk L-8: nama surah Indonesia

Nama dan arti surah di QURAN-001 §5.1 diambil dari Quran.com API. Jalur itu tertutup seperti ditulis (L-8). Tiga pengganti ditimbang:

| Pilihan | Masalahnya |
| --- | --- |
| Tetap Quran Foundation (`quran_core:1` memuat "Surah metadata") | Bisa, tetapi ikut QF-2: tidak boleh ada salinan di luar Content Sync, dan arti surah dalam bahasa Indonesia belum tentu ada di grup itu |
| API pihak ketiga Indonesia (mis. `equran.id`) | Pihak ketiga lagi, lisensinya tidak dinyatakan — persoalan yang sama dengan QUL |
| **Tabel 114 baris milik SQ sendiri** | **Dipilih.** Nama surah, nama Latin, jumlah ayat, tempat turun, dan artinya adalah **fakta**, bukan karya; daftarnya kita susun sendiri, dicocokkan dengan judul surah di mushaf cetak Kemenag |

**Keputusan:** nama dan arti surah dalam bahasa Indonesia disimpan sebagai berkas `content/surah-id.json` **milik SQ**, 114 baris, ikut di repositori, dan diperiksa oleh tes terhadap jumlah ayat per surah dari Tanzil. Uraian panjang (deskripsi surah) **tidak** diambil dari mana pun — R1 tidak menampilkannya. Dicatat sebagai asumsi **QURAN-A-01**.

**Hasil pemeriksaan silang (2026-12-15).** Tabel yang sudah disusun dibandingkan dengan satu daftar Indonesia lain (`equran.id`) — sebagai **pemeriksa**, bukan sumber; tidak ada satu nilai pun yang disalin dari sana. Hasilnya:

| Yang dibandingkan | Beda |
| --- | --- |
| Jumlah ayat, 114 angka | **0** |
| Tempat turun, setelah "Mekah/Madinah" disamakan dengan "makkiyah/madaniyah" | **2** — surah 113 Al-Falaq dan 114 An-Nas |
| Nama Latin | 3, semuanya varian ejaan: Gafir/Ghafir, Al-Mujadalah/Al-Mujadilah, Asy-Syarh/Al-Insyirah |
| Arti | 40, hampir semuanya perbedaan gaya ("Sapi Betina" lawan "Sapi", "Gua" lawan "Goa") |

Dua yang terakhir mengikuti ejaan Pedoman Transliterasi Arab-Latin dan arti di mushaf cetak Kemenag, jadi dibiarkan.

Yang **tidak** dibiarkan diam adalah tempat turun surah 113 dan 114. Tanzil menyebut keduanya Makkiyah; `equran.id` menyebutnya Madaniyah. Ini perselisihan ulama yang nyata tentang al-Mu'awwizatain, bukan salah salin salah satu pihak. Tabel kita mengikuti Tanzil (**makkiyah**), sama dengan label di mushaf cetak Kemenag, dan ada tes yang menyebut kedua surah itu secara terpisah supaya perubahannya tidak pernah terjadi diam-diam. **Owner yang memutuskan** bila mushaf cetak yang dipakai yayasan ternyata berbeda.

### 2.6 Ringkasan gate

| Putusan | Sumber |
| --- | --- |
| **LOLOS, boleh di repositori** | Teks Uthmani Tanzil v1.1, metadata halaman Tanzil, tabel nama surah milik SQ |
| **LOLOS, bersyarat, tidak di repositori** | Tata letak + font + teks dari Quran Foundation (QF-1…QF-9), terjemah Kemenag dari QuranEnc (syarat 1–7) |
| **TIDAK LOLOS, dibuang** | Seluruh berkas dari QUL (tata letak 1421 H, QPC V2 Font, font kepala surah) |
| **TIDAK JELAS, tidak dipakai** | Font KFGQPC langsung dari penerbitnya |

**Gate lisensi dinyatakan lulus hanya bila owner menerima QF-1** (§17 O-1). Sampai itu, potongan Q2 ke atas tidak boleh menyentuh production.

### 2.7 Audio murattal (R2, gate dijalankan 23 Des 2026)

Sumbernya Quran Foundation, di bawah Developer Terms yang sama dengan §2.3. Yang ditentukan untuk audio, dan cara memenuhinya:

| Syarat | Dipenuhi dengan |
| --- | --- |
| Rekaman boleh diputar dari host mereka, tidak boleh di-host ulang | Peramban memutar langsung dari `download.quranicaudio.com`; server yayasan tidak pernah menyimpan atau meneruskan rekamannya |
| Data waktu yang disimpan lebih dari sepekan harus lewat Content Sync | `audio.mjs` memakai Content Sync `chapter_recitations:{id}` di dalam `jalankan.sh`, dengan token sinkron sendiri |
| Kredit untuk Quran Foundation dan qarinya | Nama qari di bilah pemutar; keduanya di "Tentang mushaf ini" |

Karena peramban menghubungi server mereka, Kebijakan Privasi menyebutkannya.

**Qari: tiga saja (owner, 23 Des 2026: "ga perlu semua qari ditampilkan").** Mishary Rashid Alafasy (bawaan), Abdurrahman As-Sudais, Mahmoud Khalil Al-Husary. Al-Husary menggantikan Ad-Dossary dari usulan D-08 karena bacaannya pelan dan jelas untuk hafalan; pilihan nama dicatat sebagai asumsi **QURAN-A-09** (`DRAFT`). Mengubahnya cukup di daftar `QARI` pada `audio.mjs`.

**Batas ayat.** Sebuah ayat berlangsung sampai ayat berikutnya mulai, dan ayat tidak pernah mulai sebelum yang sebelumnya berakhir. Aturan ini membetulkan dua baris janggal pada rekaman Alafasy (14:17 berpanjang nol, 60:12 bertumpang); untuk 60:12 dan 60:13 hasilnya dicocokkan dengan jeda senyap di rekamannya sendiri (370,4 dan 420,8 detik).

**Basmalah.** Rekaman tiap surah mulai langsung di ayat 1. Karena itu pemutar membunyikan 1:1 dari qari yang sama di awal setiap surah yang diputar, kecuali Al-Fatihah (ayatnya sendiri), At-Taubah (tidak ada), dan saat hanya satu ayat yang diminta.

**Mushaf tidak bergantung pada audio.** Sinkron audio yang gagal, qari yang datanya berlubang, atau data yang lebih dari 336 jam tanpa sinkron membuat edisi dibangun tanpa audio itu, tidak pernah menggagalkan mushafnya.

---

## 3. Keputusan teknis

| Topik | Keputusan | Alasan / sumber |
| --- | --- | --- |
| Letak kode | `apps/api/src/modules/quran/` dan layar di `apps/web/src/quran/`. Modul hanya mengimpor auth (hub-auth), Application Access, dan pembaca Organization Directory | ADR-0013: bisa diekstrak kelak |
| Proses | **Tidak ada proses baru.** Timer sinkron konten dan timer finalisasi papan berjalan di proses SQ Hub API (3302) | ADR-0011; memori Mi8 |
| Stack | ADR-0006: Fastify 5, `pg`, Zod, Vitest, SQL migration polos. Dependensi baru: `@fastify/static` untuk melayani berkas konten | ADR-0006 |
| Database | Tabel berawalan `quran_` di database SQ Hub (`sq_hub_production`); migration mulai `0042_quran_akses.sql` (nomor berikutnya setelah `0041_kerja_pintu.sql`) | ADR-0013 |
| Rute | `/api/quran/*` untuk peramban dan aplikasi, `/api/admin/quran/*` untuk `quran_admin`, `/internal/quran/*` untuk HCIS. `/internal/*` **ditutup 404 di edge** | QURAN-001 §11, ADR-0013 |
| Hostname | `quran.sabilulquran.or.id` → edge 3180 → web 3202 / API 3302, pola persis `kerja.` | ADR-0013 |
| Login | Client OIDC sendiri `quran-sq` (realm `sq-staff`, confidential, PKCE S256), cookie sesi host-only `sq_quran_session` | AGENTS.md §5: tidak ada cookie wildcard lintas subdomain |
| Audience mesin | Client `sq-hub-quran` **dibuat di R1**, karena §9 (API internal HCIS) ada di dalam R1 | QURAN-001 §11.3 |
| Sumber orang dan unit | Pembaca Organization Directory yang sudah ada. Modul **tidak** menyentuh tabel HCIS | ADR-0007 |
| Identitas | `quran_readers` dikunci `issuer + sub`; `person_id` Directory diisi untuk pegawai. Nama dan unit **tidak** disalin; dibaca saat tampil | QURAN-001 §3, §9.1 |
| **Letak konten** | `QURAN_CONTENT_ROOT` (`/srv/sq-hub/quran-content`, milik `sqhub`, 0700), **di luar git** | QF-3: `SQ-Hub` publik |
| **Pengambilan konten** | Adapter sumber yang dipilih di konfigurasi: `fixture` (bawaan, untuk tes dan pengembangan) dan `qf` (production, Content Sync + CDN font). Pola `log`/`jalurpesan` Kirim SQ | QF-1 belum ada saat kode ditulis; tanpa adapter, pekerjaan berhenti menunggu akun |
| Melayani konten | `@fastify/static` dari `QURAN_CONTENT_ROOT`, jalur berversi, `Cache-Control: public, max-age=31536000, immutable`, ETag. **Di balik sesi** (QF-5) | QURAN-001 §4: beban API hanya untuk catatan dan papan |
| Jalan keluar bila gate memori gagal | Pindahkan jalur berkas statis ke nginx Mi8 yang sudah berjalan, tanpa mengubah kontrak rute | §16 |
| Zona waktu | Semua waktu `timestamptz` UTC; tanggal skor dihitung `Asia/Jakarta` | QURAN-001 §12, S-05 |
| Web | Bundle `apps/web` yang sama; bila `location.host` diawali `quran.`, router memuat shell Al-Qur'an | Tanpa proses web baru |
| Flag rilis | `QURAN_ENABLED` (bawaan `false`). Modul tidak diteruskan ke `buildApp` bila mati, jadi tidak ada rute yang terbentuk | Pola `KIRIM_ENABLED`, `KERJA_ENABLED` |

---

## 4. Arsitektur

```text
Pengguna (seluruh pegawai) ── https://quran.sabilulquran.or.id
                               │
                            Tunnel ── edge 3180 ── web 3202 / API 3302
                                                   (/internal/* → 404 di edge)
                               ▼
SQ Hub API (3302) ─ modul quran
   ├─ routes-app      : /api/quran/v1/*        (sesi sq_quran_session + Application Access al-quran)
   ├─ routes-admin    : /api/admin/quran/*     (tambahan: baris quran_admins aktif)
   ├─ routes-internal : /internal/quran/v1/*   (token mesin sq-hub-quran, audit tiap baca)
   ├─ content.ts      : indeks edisi + @fastify/static dari QURAN_CONTENT_ROOT
   ├─ marks.ts        : tanda terakhir baca, rentang, khatam (S-01…S-11)
   ├─ scoring.ts      : bobot halaman, kuota harian, hitung ulang quran_daily_scores
   ├─ bookmarks.ts    : bookmark satu ayat dan deretan
   ├─ scoreboard.ts   : papan berjalan (dihitung saat dibaca) + snapshot periode final
   ├─ units.ts        : quran_scoreboard_units + ancestry dari Organization Directory
   ├─ directory.ts    : pembaca Organization Directory (orang, unit, ancestry)
   └─ sync.ts         : timer sinkron konten (QF-2) + timer finalisasi periode

scripts/quran/ (di luar proses API, dijalankan rilis dan oleh timer sinkron)
   ├─ fetch-qf.mjs    : Content Sync quran_core:1 + mushafs:1 + translations, font CDN
   ├─ fetch-enc.mjs   : terjemah Kemenag QuranEnc + nomor versinya
   ├─ build.mjs       : susun berkas per halaman + manifest + checksum → QURAN_CONTENT_ROOT
   └─ verify.mjs      : gate konten §5.6; keluar bukan-nol bila satu pun gagal
```

### 4.1 Struktur kode (usulan)

```text
apps/api/src/modules/quran/
  config.ts              # env + validasi (content root, sumber, interval sinkron, batas)
  module.ts              # perakitan, register(), start() untuk timer
  db.ts                  # QuranError, helper
  access.ts              # viewer pegawai/keluarga, quran_admin, aturan per rute
  directory.ts           # pembaca Organization Directory
  content.ts             # indeks edisi, berkas statis, ETag, penjaga kedaluwarsa QF-4
  marks.ts               # POST/GET/DELETE tanda, idempotency
  scoring.ts             # bobot halaman, S-01…S-11, hitung ulang harian
  bookmarks.ts           # bookmark
  scoreboard.ts          # papan berjalan dan snapshot
  units.ts               # quran_scoreboard_units
  sync.ts                # timer sinkron konten dan finalisasi
  sources/qf.ts          # adapter Quran Foundation (Content Sync + font CDN)
  sources/fixture.ts     # adapter bawaan untuk tes dan pengembangan
  sources/types.ts       # kontrak adapter
  routes.ts              # /api/quran/v1/*
  routes-admin.ts        # /api/admin/quran/*
  routes-internal.ts     # /internal/quran/v1/*
apps/api/src/cli/quran-admin.ts    # bootstrap quran_admin, daftar unit papan skor
apps/api/migrations/0042_quran_akses.sql
apps/api/migrations/0043_quran_tanda.sql
apps/api/migrations/0044_quran_papan.sql
apps/web/src/quran/                # shell Al-Qur'an dan layar §8
scripts/quran/{fetch-qf,fetch-enc,build,verify}.mjs
content/surah-id.json              # 114 nama dan arti surah, milik SQ (QURAN-A-01)
content/tanzil/                    # teks Uthmani v1.1 + quran-data.js (L-1, L-2)
```

Hanya dua baris terakhir yang ikut git. Semua keluaran `build.mjs` tinggal di `QURAN_CONTENT_ROOT` (QF-3).

---

## 5. Pipeline konten

**Aturan yang tidak boleh dilanggar: teks Al-Qur'an tidak pernah diedit tangan.** Tidak ada langkah manual di pipeline ini, tidak ada "perbaiki satu ayat", tidak ada tambalan. Setiap berkas yang dilayani adalah keluaran skrip yang bisa dijalankan ulang dan menghasilkan checksum yang sama.

### 5.1 Versi konten

Satu edisi punya satu **versi**: `qcf-v2-1441.v1`. Versi muncul di jalur berkas (`/api/quran/v1/content/qcf-v2-1441.v1/pages/045.json`), di `GET /api/quran/v1/edition`, dan di manifest. Versi berikutnya ditulis ke direktori baru; versi lama tetap ada sampai dihapus manual, jadi pergantian versi tidak pernah membuat halaman separuh jadi.

**Catatan pengguna menyimpan kunci ayat (`surah:ayat`), bukan nomor halaman** (QURAN-001 §5.3). Nomor halaman dihitung ulang dari tata letak versi yang sedang aktif. Konsekuensinya: skor halaman yang **sudah masuk** `quran_daily_scores` tidak dihitung ulang saat edisi berganti — ia sudah final sebagai angka. Yang dihitung ulang hanya tanda yang belum diskor. Dicatat sebagai **QURAN-A-02**.

### 5.2 Langkah

| # | Langkah | Keluaran |
| --- | --- | --- |
| 1 | `fetch-qf.mjs` — Content Sync `quran_core:1` + `mushafs:1`, simpan sync token per sumber daya | `raw/qf/*.json`, `raw/qf/.sync-token` |
| 2 | `fetch-qf.mjs` — unduh 604 font `p{n}.woff2` dari CDN berdokumen | `raw/fonts/v2/p1.woff2` … `p604.woff2` (tanpa nol di depan, §5.7) |
| 3 | `fetch-enc.mjs` — terjemah `indonesian_affairs` + `version` dari `translations/list` | `raw/enc/surah-{1..114}.json`, `raw/enc/version.txt` |
| 4 | `build.mjs` — susun 604 berkas halaman (baris bertipe: ayat, kepala surah, basmalah, kosong; kata, kode glyph, kunci ayat, penanda juz dan hizb), satu `surahs.json` | `qcf-v2-1441.v1/**` |
| 5 | `build.mjs` — hitung SHA-256 tiap berkas, tulis `manifest.json` berisi versi, keterangan mushaf, waktu bangun, waktu sinkron QF, dan checksum tiap berkas | `qcf-v2-1441.v1/manifest.json` |
| 6 | `verify.mjs` — gate konten §5.6 terhadap hasil langkah 4–5 | keluar 0 atau bukan-nol |
| 7 | Tukar symlink `current` → `qcf-v2-1441.v1` hanya bila langkah 6 keluar 0 | `QURAN_CONTENT_ROOT/current` |

Langkah 7 adalah satu-satunya langkah yang membuat konten baru terlihat. **Konten yang gagal verifikasi tidak pernah dilayani.**

### 5.3 Letak di Mi8

Tiap bangunan masuk direktori sendiri bernama edisi + waktu bangun, dan `current` baru dipindahkan setelah gate lolos. Jadi edisi yang sedang dibaca tidak pernah ditimpa, dan build yang gagal tidak meninggalkan apa pun selain satu direktori yang dibuang bangunan berikutnya. Nama direktori bukan nama edisi: yang dipakai di URL dan dibandingkan klien adalah `manifest.edisi`.

```text
/srv/sq-hub/quran-content/
  current -> qcf-v2-1441.v1.20261217T041500Z
  qcf-v2-1441.v1.20261217T041500Z/
    manifest.json
    surahs.json
    pages/001.json … 604.json
    fonts/v2/p1.woff2 … p604.woff2
    translations/id-kemenag/001.json … 114.json
  raw/           # bahan mentah, tidak dilayani
```

### 5.4 Timer sinkron (QF-2, QuranEnc syarat 6)

Timer di proses Hub API, bangun tiap 6 jam, bekerja hanya bila sinkron terakhir lebih tua dari `QURAN_SYNC_INTERVAL_HOURS` (bawaan 144 jam = 6 hari, sengaja di bawah batas 7 hari). Satu putaran: Content Sync `resources/sync` dengan token tersimpan → bila ada perubahan, bangun versi baru dan jalankan `verify.mjs` → tukar `current` hanya bila lolos. Bila tidak ada perubahan, hanya `last_synced_at` yang diperbarui.

Sinkron yang gagal **tidak** menukar `current`; versi lama tetap dilayani dan kegagalannya tercatat. Ini sesuai Developer Terms: *"If connectivity to Quran Foundation is unavailable for longer than seven days, the Application may continue using its previously synced Content Sync copy."*

### 5.5 Penjaga kedaluwarsa (QF-4)

`content.ts` membaca `last_synced_at` dari `quran_status`. Bila lebih tua dari `QURAN_SYNC_STALE_HOURS` (bawaan 336 jam = 14 hari) **dan** sinkron gagal berturut-turut, rute konten menjawab `503 content_stale` dengan pesan yang jujur ("Isi mushaf belum bisa disegarkan sejak <tanggal>"), bukan diam-diam melayani salinan basi. Tanda baca, bookmark, dan papan skor tetap jalan — itu data kita sendiri.

### 5.6 Gate konten (tes otomatis)

`verify.mjs` dan tes Vitest memeriksa, masing-masing sebagai asersi tersendiri:

| # | Pemeriksaan | Sumber kebenaran |
| --- | --- | --- |
| C-1 | 114 surah | Tanzil (di repositori), dan dicocokkan dengan 114 baris chapter di snapshot `quran_core:1` |
| C-2 | 6.236 ayat | Tanzil, dan dicocokkan dengan 6.236 baris verse di snapshot `quran_core:1` |
| C-3 | Jumlah ayat tiap surah, 114 angka, dibandingkan satu per satu | Tanzil `quran-data.xml` dan teks Uthmani, saling dicocokkan |
| C-4 | 604 halaman, tidak ada nomor yang bolong atau ganda | Tata letak |
| C-5 | `lines_per_page` = 15 di metadata mushaf, dan tidak ada `line_number` > 15 di seluruh 83.665 kata | Tata letak (§5.7) |
| C-6 | 604 awal halaman cocok dengan daftar beku di `halaman-qf.json`; selisih terhadap Tanzil tepat 25 halaman yang sudah dicatat, tidak lebih dan tidak kurang | Tata letak QF, disilang dengan Tanzil (§5.7) |
| C-7 | Checksum SHA-256 tiap berkas cocok dengan `manifest.json` | Manifest |
| C-8 | Tiap kunci ayat `surah:ayat` muncul di tepat satu rentang halaman yang bersambung | Tata letak |
| C-9 | Jumlah kata tiap halaman > 0, dan tiap kata punya kode glyph | Tata letak |
| C-10 | 604 berkas font ada, tidak nol-byte, dan terbaca sebagai woff2. Nama berkasnya `p1.woff2` … `p604.woff2`, **tanpa nol di depan** (§5.7) | Berkas font |
| C-11 | 114 berkas terjemah, tiap ayat punya terjemah, nomor versi QuranEnc tercatat | QuranEnc |
| C-12 | Teks Arab QF **identik** dengan Tanzil pada 6.236 dari 6.236 ayat, setelah empat normalisasi yang namanya disebut satu per satu di `verify.mjs` (§5.7) | Tanzil |
| C-13 | Tiap surah yang dibuka di sebuah halaman punya baris kepala surah, dan baris basmalah bila surah itu memilikinya; tidak ada baris bukan-ayat yang berisi kata | Tata letak (§5.7) |
| C-14 | Tiap qari yang ditawarkan punya rekaman 114 surah di host Quran Foundation dan batas waktu untuk setiap ayat, selalu maju | Tanzil (jumlah ayat), §2.7 |

C-6 berubah bentuk setelah §5.7: tata letak QF, bukan Tanzil, yang menjadi sumber kebenaran halaman, karena itulah tata letak yang benar-benar dirender. Seluruh C-1…C-13 berjalan di CI lewat sumber **`fixture`**: satu mushaf kecil (halaman 1, 2, 45, 604) yang dibangun dari salinan Tanzil di repositori, dengan bentuk data yang sama persis seperti Quran Foundation — termasuk baris kepala surah dan basmalah yang tidak memuat kata, bagian yang paling mudah salah. Fixture itu menandai dirinya `lengkap: false`, sehingga C-1, C-2, dan sisi 604/604 dari C-4, C-6, dan C-10 **dilaporkan dilewati, bukan lulus**; tidak ada gate yang lulus palsu karena datanya kecil. Yang lengkap berjalan **saat rilis di Mi8** dan laporannya disimpan di `sq-core-ops`.

Fixture itu bukan tiruan data Quran Foundation: glyph-nya adalah kata Tanzil sendiri dan baris mushafnya menyebut dirinya fixture, karena tidak satu baris pun data Quran Foundation boleh masuk repositori publik ini (QF-3).


### 5.7 Hasil pembuktian terhadap data Quran Foundation yang sebenarnya

Kredensial production dipakai pada 2026-12-15 dan seluruh isi `quran_core:1` dan `mushafs:1` diunduh serta diperiksa. Yang berikut ini **diukur, bukan diperkirakan**, dan beberapa di antaranya membetulkan asumsi di §5.6 versi sebelumnya.

**Jumlah baris snapshot, persis seperti yang didokumentasikan QF:**

| Catatan | Jumlah |
| --- | --- |
| chapter | 114 |
| verse | 6.236 |
| word | 83.665 |
| juz | 30 |
| hizb | 60 |
| rub_el_hizb | 240 |

`mushafs:1` menambah 1 baris `mushaf`, 604 baris `mushaf_page`, dan 83.665 baris `mushaf_word`. Seluruh snapshot datang dalam satu tanggapan, tanpa halaman lanjutan.

**Edisinya bukan 1421 H.** `mushafs:1` menyebut dirinya `QCF V2`, *"King Fahd Complex Mushaf 1441 hijri print"*, `pages_count` 604, `lines_per_page` 15, qirat Hafs. Nama edisi di §5.1 karena itu menjadi **`qcf-v2-1441.v1`**, bukan `qcf-v2-1441.v1`. Penggantian nama ini tidak mengubah apa pun pada data pengguna, karena §5.1 memang menyimpan kunci ayat, bukan nomor halaman.

**C-5 yang lama akan gagal, dan memang salah.** Bukan hanya halaman 1 dan 2: **116 halaman** punya kurang dari 15 nomor baris yang terisi kata, karena baris kepala surah dan baris basmalah tidak memuat kata di tabel `mushaf_word`. Yang benar dan terbukti: metadata menyebut 15, dan **tidak ada satu pun** `line_number` di atas 15 pada 83.665 kata.

**Batas halaman QF berbeda dari Tanzil pada 25 halaman.** 579 dari 604 cocok persis. Selisihnya diperiksa langsung ke posisi kata QF sendiri, dan QF konsisten dengan dirinya: pada halaman 586, misalnya, `verse_mapping` menyebut `{"80":"41-42","81":"1-29"}` dan kata pertama di baris 1 memang 80:41, sedangkan Tanzil menyebut halaman itu mulai di 81:1. Jadi ini **dua paginasi yang berbeda, bukan data yang rusak**. Yang dirender adalah tata letak QF bersama font QCF V2-nya, jadi **QF yang menjadi sumber kebenaran halaman**; Tanzil tetap dipakai sebagai pemeriksa silang, dan ke-25 selisih itu dibekukan dalam daftar supaya perubahan diam-diam tetap ketahuan.

**Teks Arabnya sama, seluruhnya.** Setelah empat perbedaan penulisan yang tidak mengubah satu huruf pun, teks QF dan Tanzil **identik pada 6.236 dari 6.236 ayat**:

| | Perbedaan penulisan | Penanganan di `verify.mjs` |
| --- | --- | --- |
| N-1 | QF menulis alif khanjariyah di atas tatwil (U+0640), Tanzil menulisnya telanjang | Buang U+0640 |
| N-2 | QF memuat tanda waqaf (U+06D6–U+06ED), edisi Uthmani polos Tanzil tidak | Buang rentang itu |
| N-3 | Ekspor txt-2 Tanzil menempelkan basmalah pada ayat 1 tiap surah selain 1 dan 9; QF memisahkannya | Lepas awalan basmalah |
| N-4 | Harakat dengan kelas kanonis sama kadang tersimpan berurutan berbeda | Urutkan tiap rentetan harakat sebelum membandingkan |

Satu kehalusan yang ditemukan sambil jalan dan dicatat supaya tidak membingungkan di kemudian hari: pada **surah 95 dan 97** basmalah yang ditempelkan Tanzil ditulis `بِّسْمِ` dengan tasydid pada bāʾ, sehingga pelepasan awalan N-3 harus mengenali bentuk itu juga. Tanpa itu dua ayat tampak berbeda padahal isinya sama persis.

**Pembuka surah memakan satu atau dua baris, dan itu tidak bisa diterka.** Dugaan pertama — satu baris kepala surah lalu satu baris basmalah — gagal di **18 surah** saat pipeline dijalankan terhadap data sungguhan. Sebarannya, diukur pada seluruh 604 halaman:

| Bentuk pembuka | Jumlah surah |
| --- | --- |
| Dua baris kosong: kepala surah, lalu basmalah | 94 |
| Satu baris kosong: basmalah digambar pada baris kepala surah | 18 |
| Satu baris kosong, tanpa basmalah (surah 1 dan 9) | 2 |

Ini keputusan penataan huruf mushafnya, bukan aturan yang bisa diturunkan. Karena itu `edisi.mjs` **membaca** berapa baris kosong yang benar-benar ada di atas kata pertama tiap surah, dan menandai baris kepala surah dengan `basmalah_sebaris` pada ke-18 surah itu. Ketiga angka di atas dibekukan di `BENTUK_PEMBUKA` supaya perubahan penataan dari Quran Foundation menggagalkan build, bukan merender halaman yang salah. Yang dibekukan hanya cacahnya, bukan daftarnya: daftar itu data mereka (QF-3).

**Ukuran di Mi8, diukur setelah pipeline berjalan penuh.** Edisi jadi **101 MB** (font 94 MB, halaman 6,4 MB, sisanya `surahs.json` dan manifest), ditambah **150 MB** bahan mentah di `raw/`. Totalnya **251 MB**, jauh di atas perkiraan 40 MB yang dipakai sebelumnya. Disk `/data` tersisa 13 GB dari 49 GB sesudahnya, jadi muat dengan lapang, tetapi angkanya perlu dipakai apa adanya di perencanaan berikutnya. `raw/` ditahan karena sinkron lanjutan memerlukan token dan C-12 memerlukan teks `quran_core`.

**Pola nama berkas font tidak berangka nol di depan.** `…/woff2/p1.woff2` dan `…/woff2/p604.woff2` menjawab 200; `p001.woff2` dan `p01.woff2` menjawab **404**. Jadi polanya `p{nomor}.woff2` apa adanya.

**Content Sync berjalan.** Bootstrap `quran_core:1;mushafs:1` menjawab 200 dengan dua mutasi `RESOURCE_CREATE`, `has_more` false, dan `next_sync_token` terisi — persis alur §5.2. Catatan jalan: titik koma di `resources` **wajib** dipersenkan menjadi `%3B`; bila tidak, hanya kelompok pertama yang ikut tersinkron, diam-diam.

---

## 6. Data

Semua tabel berawalan `quran_`. Waktu `timestamptz` UTC; tanggal skor `date` dalam Asia/Jakarta.

| Tabel | Isi utama | Migration |
| --- | --- | --- |
| `quran_admins` | `person_id`, `dicatat_oleh`, `dicatat_pada`, `dicabut_pada` | 0042 |
| `quran_status` | `kunci`, `nilai jsonb`, `diperbarui_pada` — versi aktif, `last_synced_at`, hasil verifikasi terakhir | 0042 |
| `quran_audit` | `aktor`, `jenis`, `rincian jsonb`, `pada` — perubahan admin, perubahan konten, dan **tiap pembacaan konsumen** (§9) | 0042 |
| `quran_readers` | `id`, `issuer`, `sub`, `realm`, `person_id` (null untuk keluarga), `dibuat_pada`, `terakhir_aktif_pada`. Unik per (`issuer`, `sub`) | 0043 |
| `quran_marks` | `id`, `reader_id`, `urutan bigserial`, `kunci_ayat`, `surah`, `ayat`, `waktu_tanda`, `tanggal_wib date`, `jenis` (`tanda`/`otomatis`/`mandiri`), `tertunda bool`, `dari_kunci`, `sampai_kunci`, `halaman_mentah numeric(12,6)`, `halaman_skor numeric(12,6)`, `khatam int`, `dibatalkan bool`, `idempotency_key` | 0043 |
| `quran_bookmarks` | `id`, `reader_id`, `awal_surah`, `awal_ayat`, `akhir_surah`, `akhir_ayat`, `nama`, `warna`, `catatan`, `dibuat_pada` | 0043 |
| `quran_daily_scores` | `reader_id`, `tanggal date`, `halaman_skor numeric(12,6)`, `khatam int`, `label_otomatis bool`, `label_mandiri bool`. Primary key (`reader_id`, `tanggal`) | 0043 |
| `quran_scoreboard_units` | `unit_id` (`hcis:org-node:<stable_key>`), `urutan`, `aktif bool`, `dicatat_oleh`, `dicatat_pada` | 0044 |
| `quran_scoreboard_snapshots` | `id`, `periode` (`week`/`month`), `mulai date`, `selesai date`, `versi int`, `final_pada`, `directory_version`, `directory_as_of`, `directory_stale bool` | 0044 |
| `quran_scoreboard_rows` | `snapshot_id`, `cakupan` (`foundation` atau `unit:<unitId>`), `person_id`, `unit_id`, `peringkat`, `halaman numeric(12,6)`, `hari_aktif int`, `khatam int`, `label_otomatis bool`, `label_mandiri bool` | 0044 |

`urutan bigserial` di `quran_marks` adalah **urutan penyimpanan di server** yang dirujuk S-02, S-03 dan S-11. Ia tidak pernah sama dengan urutan `waktu_tanda`, dan itu disengaja.

`idempotency_key` unik per (`reader_id`, `idempotency_key`), supaya tanda yang diantre saat offline dan dikirim ulang tidak menghasilkan dua baris (QURAN-001 §14).

---

## 7. Perhitungan (QURAN-001 §7)

### 7.1 Bobot halaman

Untuk rentang ayat `dari`..`sampai` (inklusif), halaman mentah dihitung dari tata letak:

```
bobot(ayat a, halaman h) = jumlah kata a di h ÷ jumlah kata seluruh ayat di h
halaman_mentah = Σ bobot(a, h) untuk setiap (a, h) dalam rentang
```

- Kepala surah dan baris basmalah **tidak** masuk penyebut maupun pembilang.
- Ayat yang terbelah dua halaman dihitung per bagian, jadi satu ayat bisa menyumbang ke dua halaman.
- Disimpan `numeric(12,6)` **tanpa pembulatan**; pembulatan satu desimal hanya di tampilan.

Jumlah kata per ayat per halaman sudah ada di berkas halaman (langkah 4 §5.2), jadi perhitungan ini satu lintasan atas berkas halaman yang relevan saja — bukan atas seluruh mushaf.

### 7.2 Aturan S-01 sampai S-11

| # | Aturan | Implementasi |
| --- | --- | --- |
| S-01 | Satuan skor adalah halaman | `numeric(12,6)` di seluruh jalur; tidak pernah integer |
| S-02 | Tanda **mundur** tidak menambah skor dan jadi titik awal baru | Bandingkan indeks ayat global tanda baru vs tanda aktif terakhir. Bila mundur dan bukan S-08: `halaman_mentah = 0`, `halaman_skor = 0`, baris tetap disimpan |
| S-03 | Paling banyak **60 halaman per tanggal WIB** | Kuota diisi menurut `urutan`. Tanda ke-n menerima `min(halaman_mentah, 60 − Σ halaman_skor tanda sebelumnya pada tanggal itu)`. Sisanya tetap di `halaman_mentah` |
| S-04 | Catatan `otomatis` dan `mandiri` masuk skor dan berlabel | `jenis` ikut ke `quran_daily_scores` sebagai dua boolean |
| S-05 | Pekan Senin–Ahad, bulan kalender, Asia/Jakarta, hari berganti 00.00 WIB | Satu helper `jakartaDate()`, dipakai di seluruh modul. Tidak ada `new Date()` telanjang di jalur skor |
| S-06 | Kandidat penghargaan dari papan bulanan | Di luar modul ini; §9 menyediakan datanya |
| S-07 | Peringkat sama → **hari aktif**, lalu **khatam**, lalu berbagi peringkat | `ORDER BY halaman DESC, hari_aktif DESC, khatam DESC`; peringkat sama diberi nomor sama (`RANK()`) |
| S-08 | Melewati akhir mushaf: tanda sebelumnya di **20 halaman terakhir** (585–604) dan tanda baru di **20 halaman pertama** (1–20) | Rentangnya `dari` = ayat sesudah tanda lama sampai 114:6, **ditambah** 1:1 sampai tanda baru. Lompatan mundur lain ikut S-02 |
| S-09 | Hanya **tanda terakhir** yang bisa dibatalkan pemiliknya, hanya pada tanggal WIB yang sama | `DELETE /me/marks/{id}` menolak bila ada tanda dengan `urutan` lebih besar, atau `tanggal_wib ≠` hari ini. Menandai `dibatalkan`, tidak menghapus baris |
| S-10 | **Khatam** saat halaman **mentah** (tanpa batas S-03) sejak tanda pertama atau khatam sebelumnya mencapai **604** dan bacaan sudah melewati **114:6** | Akumulator `halaman_mentah` berjalan per pembaca sejak titik khatam terakhir; dua syarat harus terpenuhi bersamaan |
| S-11 | Tiap tanda baru, catatan mandiri, atau pembatalan **menghitung ulang** `quran_daily_scores` untuk tanggal terdampak, dari seluruh tanda pada tanggal itu menurut `urutan` | Satu transaksi: baca seluruh tanda tanggal itu urut `urutan`, hitung ulang `halaman_skor` tiap baris dari nol, tulis ulang baris `quran_daily_scores`. Tidak ada penambahan inkremental |

S-11 ditulis sebagai hitung-ulang penuh per tanggal, bukan delta, karena S-03 membuat skor tiap tanda **bergantung pada tanda sebelum dan sesudahnya pada tanggal yang sama**. Satu tanggal paling banyak berisi beberapa belas tanda, jadi ongkosnya kecil dan benarnya mudah dibuktikan.

### 7.3 Cadangan bila lupa menandai (§7.3)

- **Otomatis:** halaman yang terbuka di layar minimal **40 detik** dicatat di peramban sebagai *halaman terlihat* (tidak dikirim ke server saat itu). Bila hari itu belum ada tanda, pada pembukaan berikutnya aplikasi menawarkan **sekali**: "Tadi Anda membaca sampai halaman 45. Tandai?" Halaman terlihat **tidak masuk skor dengan sendirinya**; ia masuk hanya setelah pengguna menyetujui, dan catatannya `jenis = otomatis` (D-01).
- **Mandiri:** pengguna memilih ayat terakhir yang dibaca, dengan tanggal hari ini atau **paling lambat 2 hari kalender WIB ke belakang** (D-02). Di luar batas itu ditolak `422 di_luar_batas_tanggal`.

Akibat yang harus dipegang oleh §9: papan bulanan **final pada tanggal 3 bulan berikutnya pukul 00.00 WIB**, papan pekanan final **Rabu 00.00 WIB**.

---

## 8. Rute dan layar

### 8.1 Konten (semua identitas yang sudah masuk)

| Rute | Isi |
| --- | --- |
| `GET /api/quran/v1/edition` | Versi edisi, daftar berkas, checksum, atribusi, nomor versi QuranEnc, waktu sinkron terakhir |
| `GET /api/quran/v1/surahs` | 114 surah: nama Arab, Latin, arti Indonesia, jumlah ayat, tempat turun, halaman awal |
| `GET /api/quran/v1/pages/{1..604}` | Tata letak 15 baris: baris, kata, kode glyph, kunci ayat, penanda juz dan hizb |
| `GET /api/quran/v1/surahs/{n}/translation` | Terjemah dan catatan kaki per ayat |
| `GET /api/quran/v1/audio/{qari}` | Alamat rekaman tiap surah dan saat tiap ayat mulai, bukan rekamannya (§2.7) |
| `GET /api/quran/v1/package` | Paket lengkap untuk offline, ETag sesuai versi |
| `GET /api/quran/v1/content/{versi}/fonts/v2/p{nnn}.woff2` | Font per halaman, `immutable`, di balik sesi (QF-5) |

### 8.2 Pribadi

| Rute | Isi |
| --- | --- |
| `GET/POST /api/quran/v1/me/marks` | Tanda terakhir baca; POST butuh `Idempotency-Key` |
| `DELETE /api/quran/v1/me/marks/{id}` | Batalkan tanda hari ini (S-09) |
| `GET /api/quran/v1/me/summary` | Posisi terakhir, skor pekan, bulan, sepanjang masa, khatam |
| `GET/POST/PATCH/DELETE /api/quran/v1/me/bookmarks` | Bookmark satu ayat atau deretan |
| `GET /api/quran/v1/scoreboards` | `scope=foundation\|unit:<unitId>`, `period=week\|month\|all`, `at=<tanggal>`, `page`/`pageSize` (bawaan 25, maks 100, dengan `total`) |

Tanda biasa memakai **waktu server**. Hanya tanda yang diantre saat offline boleh membawa waktu tanda asli, dan hanya dalam batas 2 hari; di luar itu ditolak. Tanda seperti itu diberi label *tertunda*, terlihat oleh pemiliknya dan `quran_admin`, **tidak** di papan skor.

### 8.3 Aturan per rute (QURAN-001 §10)

| Rute | Pegawai | Keluarga (R4) | Tanpa akses `al-quran` |
| --- | --- | --- | --- |
| Konten dan `me/*` | Ya | Ya | 403 |
| `scoreboards` | Ya | **403** | 403 |
| `/api/admin/quran/*` | Hanya `quran_admin` | 403 | 403 |
| `/internal/quran/*` | — | — | Token mesin saja; 404 di edge |

Fail-closed: Application Access yang tidak bisa dibaca dijawab 403, bukan diizinkan.

### 8.4 Layar

Shell `quran.sabilulquran.or.id`: **Mushaf** (bawaan), **Terjemah**, **Bookmark**, **Papan skor**, **Tentang mushaf ini**, dan untuk `quran_admin` sebuah layar **Kelola**.

- HP satu halaman; layar lebar dua halaman berdampingan, **ganjil di kanan** (1 berhadapan dengan 2, 3 dengan 4). Geser ke kanan untuk halaman berikutnya. Semua kendali mengikuti arah itu: tombol **Berikutnya** di kiri dan **Sebelumnya** di kanan, panah kiri pada papan ketik ke halaman berikutnya.
- **Layar penuh** (permintaan owner, 23 Des 2026): tombol di baris navigasi menyembunyikan kepala, navigasi, dan garis kaki, lalu meminta layar penuh ke peramban. Kendalinya melayang di atas saat baru masuk, dengan petunjuk singkat, lalu hilang sendiri; sesudah itu hanya **ketuk dua kali** (atau fokus papan ketik) yang memunculkannya, sedangkan membalik halaman tidak pernah (permintaan owner, 23 Des 2026). Karena ketukan pertama bisa menjadi awal ketukan ganda, lembar ayat di layar penuh terbuka 0,3 detik lebih lambat. Peramban yang tidak punya layar penuh (Safari di iPhone) tetap mendapat tampilan yang sama di dalam jendelanya. Baris kredit font dan teks tidak tampil di layar penuh; kreditnya tetap ada di tampilan biasa dan di "Tentang mushaf ini", sesuai QF-6 dan L-1.
- **Satu layar, di mana pun dibuka.** Kerangka layar mushaf setinggi viewport, tidak menggulir. Halaman mengambil tinggi yang tersisa dan menentukan lebarnya dari situ (rasio 100 : 158,6, dihitung dari jumlah seluruh bagian tingginya), dibatasi `min(34rem, 100%)`. Navigasi halaman ada di satu baris **di atas** mushaf, bukan di bawahnya — apa pun yang berada di bawah halaman berarti di luar layar. Layar lain (Tentang mushaf ini, Privasi, Ketentuan) tetap menggulir seperti dokumen biasa.
- Lompat ke halaman, surah, juz, hizb; pencarian nama surah dalam huruf Latin dan Arab.
- Halaman dibuka di posisi terakhir baca. Font diunduh per halaman dan di-cache peramban; halaman sebelum dan sesudahnya dimuat lebih dulu.
- Ketuk ayat → lembar bawah: **Tandai terakhir baca**, terjemah (tanpa catatan kaki, §2.4), bookmark/mulai deretan, salin rujukan ayat, **Putar ayat ini**, **Putar dari sini**.
- **Murattal** (R2, 23 Des 2026): tombol di baris navigasi membuka panel untuk memutar halaman ini, satu surah, satu juz, atau rentang ayat, dengan pilihan qari, ulangi tiap ayat, ulangi seluruhnya, jeda sepanjang ayat untuk menirukan, kecepatan, dan berhenti otomatis di akhir ayat. Ayat yang dibaca disorot. Halaman berganti mengikuti bacaan, kecuali pembaca sudah membuka halaman lain. Bilah pemutar ada di atas garis kaki; di layar penuh ia mengikuti aturan kendali yang lain (hilang sendiri, kembali dengan ketuk dua kali), kecuali saat gagal. Mendengar tidak dihitung tilawah. Setelan berlaku selama halaman terbuka, karena tidak ada yang disimpan di peramban
- **Tentang mushaf ini** memuat seluruh atribusi: Tanzil Project dengan tautan ke tanzil.net; penerbit terjemah dan QuranEnc.com beserta **nomor versinya** (syarat 2 dan 3); "Quran fonts provided by Quran Foundation" (QF-6); versi edisi dan waktu sinkron terakhir.
- Dua halaman statis **Kebijakan Privasi** dan **Ketentuan Penggunaan** yang bisa dibuka tanpa masuk (QF-7).
- Jam membaca **tidak pernah ditampilkan** (QURAN-001 §9.2).

**Tata letak baris mushaf Madinah.** Halaman 1 dan 2 dicetak di dalam bingkai medali: barisnya pendek dan **ditengahkan**. Mulai halaman 3 tiap baris **rata penuh di kedua tepi** — mulai dan berakhir di tempat yang sama, kelima belasnya. Itu tanda pengenal mushaf Madinah, bukan selera tata letak.

Tiga aturan yang menjaganya:

1. **Satu ukuran huruf untuk seluruh halaman**, dipilih supaya baris terlebar menyentuh lebar halaman. Pada halaman yang dirata ukurannya boleh membesar, karena QCF memotong tiap baris satu halaman ke lebar yang sama: membawa yang terlebar ke tepi membawa semuanya, dan perataan tinggal menutup sisa yang tipis. Pada halaman 1 dan 2 ukurannya hanya boleh mengecil.
2. **Perataan memakai `text-align-last`, bukan flex.** Flex menaruh seluruh renggang di celah antar potongan ayat: satu baris berisi dua ayat akan membuka satu jurang di tengah sementara kata lain tidak bergerak. Potongan ayat karenanya `<span>`, bukan `<button>` — teks di dalam `<button>` berada di konteks format sendiri, sehingga spasi di dalamnya tidak pernah ikut melar.
3. **Baris yang jauh lebih pendek dari lebar halaman ditengahkan, tidak direntangkan.** Pada halaman mushaf yang benar ini tidak pernah terjadi; ia menjaga satu baris yang tidak seperti yang lain agar tidak membuka jurang antar katanya.

4. **Ukuran huruf dihitung dari ukuran yang benar-benar tergambar**, dibaca dari peramban, bukan dari ukuran yang terakhir diminta. Chrome bisa menata satu putaran dengan ukuran lama; menganggapnya sudah berganti membuat galat berlipat, sehingga di sebagian halaman huruf mengecil sampai batas bawah dan di halaman lain baris melewati tepi. Baris juga tidak pernah dipotong diam-diam.

**Ornamen (keputusan owner, 23 Des 2026).** Halaman memakai ornamen bergaya mushaf Madinah: kertas gading, bingkai berpita, kepala surah dalam panel lengkung, nama surah (kanan) dan juz (kiri) di atas bingkai, nomor halaman dalam medali, dan latar bintang penuh di halaman 1 dan 2. Aturannya:

- **Gambar sendiri.** Seluruhnya vektor di `Ornamen.tsx`. Ukiran cetak milik King Fahd Complex tidak dijiplak, dan "Tentang mushaf ini" mengatakannya. Ini menggantikan kalimat lama yang melarang ornamen sama sekali.
- **Irama baris tidak berubah.** Lima belas baris sama tinggi, rata kedua tepi. Di layar yang lebih tinggi dari proporsi halaman (HP), bingkai dan jarak baris ikut mengisi tingginya.
- **Basmalah memakai huruf mushaf**: empat kata QS. 1:1 dari font halaman 1. Bila halaman 1 gagal dimuat, barulah huruf Arab perangkat dipakai.
- **Hanya hiasan**: `aria-hidden`, tidak menghalangi ketukan, dan punya warna sendiri di mode gelap (`--mushaf-*`).

Seluruh layar mengikuti [cek antarmuka Desain C](../design/sq-core-design-system-c.md#cek-antarmuka) sejak specification ini, sebagaimana diwajibkan AGENTS.md §8 dan STRUKTUR-001 §9 butir 6. Satu pengecualian yang disengaja: **halaman mushaf itu sendiri** mengikuti tata letak cetak edisi 1441 H, bukan grid design system — bingkai, kepala surah, baris basmalah, dan penanda juz dan hizb adalah bagian dari halaman, bukan komponen. Design system berlaku penuh untuk kerangka di sekelilingnya (header, navigasi, lembar bawah, papan skor, Kelola).

---

## 9. Papan skor, snapshot, dan API internal

### 9.1 Grup

Dihitung saat dibaca dari Organization Directory, tanpa salinan struktur organisasi. Papan sebuah unit memuat semua orang yang **unit utamanya** adalah unit itu **atau turunannya**. Daftar unit papan skor adalah `quran_scoreboard_units`, daftar eksplisit yang dipelihara `quran_admin` — bukan "tingkat sekian" dalam pohon, karena kedalaman struktur yayasan tidak seragam. Orang yang unit utamanya tidak berada di bawah unit papan skor mana pun tetap ada di papan seluruh yayasan.

Isi awal daftar itu: **sepuluh unit** — empat unit sekolah (TTSQ, SDIT TSQ, SMPIT TSQ, PKBM SQ), lima unit operasional (Human Capital Management, General Affair, Keuangan, Marketing Komunikasi & Media, Sosial dan Dakwah), dan **Biro Qur'an**.

Ini mengikuti D-03 ("unit sekolah dan unit operasional yang sama dengan ruang tetap Kerja SQ"), dengan satu tambahan dan satu pengurangan yang disengaja:

- **Biro Qur'an ditambahkan.** D-03 menyebut "unit sekolah dan unit operasional"; Biro Qur'an bukan keduanya dalam taksonomi Kerja SQ §1.3, jadi membaca D-03 secara harfiah akan menjatuhkannya. Unit pelatih Qur'an yang tidak punya papan tilawah sendiri adalah hasil yang jelas tidak dimaksudkan.
- **Tiga ruang tetap Kerja SQ tidak masuk**: Direksi, Bidang Pendidikan, dan Pesantren. Ketiganya lapisan pimpinan, bukan tempat orang bekerja; Direksi berisi satu orang, yang berarti ia menang di papannya sendiri tiap bulan tanpa ada yang dikalahkan. Orangnya tetap ada di papan seluruh yayasan.

Dicatat sebagai **QURAN-A-05**. Daftar ini dapat diubah `quran_admin` kapan saja dengan audit, jadi mengubahnya tidak memerlukan rilis.

### 9.2 Snapshot

Saat sebuah periode final (pekanan: Rabu 00.00 WIB; bulanan: tanggal 3 pukul 00.00 WIB), timer menyimpan **satu snapshot per periode** yang mencakup papan seluruh yayasan dan setiap unit papan skor, beserta `directory_version` dan `directory_as_of` yang dipakai.

Bila Directory sedang tertinggal saat waktu final, pembuatan snapshot **ditunda dan dicoba ulang tiap jam sampai 24 jam**; sesudah itu dibuat dengan data Directory terakhir dan ditandai `directory_stale` (D-12). Tanda itu ikut ke HCIS.

### 9.3 `GET /internal/quran/v1/scoreboards/monthly?month=YYYY-MM`

- Token `sq-staff` client-credentials, audiens `sq-hub-quran`, scope `quran.scoreboard.read`, hanya untuk konsumen terdaftar.
- **Tiap pembacaan dicatat di `quran_audit`** (konsumen, bulan, waktu).
- Hanya untuk bulan yang sudah final; bulan berjalan dijawab `409 period_not_final`.
- Satu respons berisi satu snapshot: cakupan yayasan dan tiap unit papan skor, masing-masing daftar peringkat berisi `personId` Directory (`hcis:employee:<uuid>`), unit saat final, halaman, hari aktif, khatam, dan label.
- **Tanpa nama, NIP, atau `sub`.** Mengembalikan versi snapshot, versi dan `asOf` Directory, serta `directory_stale`.

---

## 10. Keamanan dan log

1. Rute `/internal/quran/*` **ditutup 404 di edge**, sama seperti `kerja.` dan `organ.`
2. Query string rute Al-Qur'an **tidak pernah masuk log** (`safeLogUrl`), karena `at=`, kunci ayat, dan nomor halaman adalah catatan bacaan seseorang.
3. Catatan rinci seseorang — rentang ayat dan waktu tanda — hanya terlihat oleh pemiliknya. `quran_admin` **tidak** bisa membacanya dan **tidak** bisa mengubah catatan orang; yang ia lihat adalah status konten dan audit.
4. Papan skor hanya menampilkan kolom §9.2 QURAN-001. Pegawai berskor 0 tidak diberi baris, hanya jumlahnya (D-04).
5. Pegawai keluar: akses dicabut di Application Access; ia hilang dari papan berjalan tetapi tetap ada di snapshot final (D-09). Catatannya disimpan.
6. Satu orang dengan dua identitas (pegawai dan wali santri) punya dua catatan terpisah; tidak digabung tanpa ADR baru (D-10).
7. Kredensial Quran Foundation (`QURAN_QF_CLIENT_ID`, `QURAN_QF_CLIENT_SECRET`) hanya di `shared/final.env` Mi8, tidak pernah di git, tidak pernah di log, dan **tidak pernah sampai ke peramban** — token diambil di server.

---

## 11. Gate rilis

| Gate | Cara mengukur | Lolos bila |
| --- | --- | --- |
| **Lisensi** | §2, sudah dijalankan 2026-12-15 | Owner menerima QF-1 (§17 O-1). Tanpa itu, **tidak lolos** |
| **Konten** | `verify.mjs` penuh di Mi8, C-1…C-12 | Seluruh 12 asersi lolos; laporannya disimpan di `sq-core-ops` |
| **Memori** | RSS Hub API sebelum dan sesudah, pola Kirim SQ (93 → 122 MiB), ditambah satu putaran 40 halaman serentak | Kenaikan RSS **di bawah 25 MiB** dalam keadaan tenang. Di atas itu: pindahkan jalur berkas statis ke nginx (§3) sebelum rilis |
| **Disk** | `du -sh` `QURAN_CONTENT_ROOT` sesudah pipeline, dan `df /data` | Dilaporkan apa adanya. Terukur 15 Des 2026: **101 MB per edisi** (font 94 MB) ditambah 150 MB bahan mentah; perkiraan ±40 MB yang lama salah |
| **Directory** | Snapshot pertama dibuat dengan Directory tidak stale | `directory_stale = false` pada snapshot bulanan pertama yang dibaca HCIS |

Konten **dibaca dari berkas statis per halaman dan tidak pernah dimuat seluruhnya ke memori**. Yang boleh tinggal di memori hanya indeks kecil: versi aktif, waktu sinkron, dan peta nama berkas (604 entri). Bila implementasi melanggar itu, yang diperbaiki adalah implementasinya, bukan gate-nya.

### 11.1 Hasil pengukuran memori, 15 Desember 2026

Diukur di Mi8 terhadap edisi `qcf-v2-1441.v1` yang sungguhan (101 MB, 1.209 berkas), memakai kelas
`QuranContent` dari rilis `hub-ece97ac8-20261215`.

| Keadaan | RSS | Keterangan |
| --- | --- | --- |
| Hub API sebelum rilis, tenang | 80.556 kB | PID 27630, tiga contoh berselang 3 detik: 80.556 / 80.556 / 80.560 |
| Proses node kosong | 22.216 kB | garis dasar harness |
| Indeks dimuat (1.209 berkas) | 23.460 kB | **+1.244 kB** — inilah "keadaan tenang" yang gate maksud |
| Sepuluh putaran × 40 halaman + 40 font serentak | +37.968 kB | 66,4 MB dialirkan tanpa backpressure sama sekali |

**Gate lolos pada yang diukurnya: kenaikan di keadaan tenang 1,2 MiB, jauh di bawah 25 MiB.**
Indeks memang kecil dan konten memang tidak dimuat seluruhnya.

Yang perlu dicatat terus terang: di bawah ledakan 40 permintaan serentak RSS naik sampai puluhan
MiB dan **tidak turun lagi** sesudahnya. Itu bukan kebocoran. `heapUsed` hanya bergerak +0,6 MB
sepanjang 400 aliran berkas dan `arrayBuffers` kembali persis ke nilai awalnya (1.760 kB), jadi
tidak ada satu pun rujukan yang ditahan kode ini; yang terjadi adalah alokator tidak mengembalikan
halaman memorinya ke sistem. `MALLOC_ARENA_MAX` diuji (2 dan 1) dan hampir tidak mengubah apa pun,
jadi sebabnya bukan arena glibc.

Yang bisa diperbaiki sudah diperbaiki: `aliran()` memakai `highWaterMark` 16 kB, bukan 64 kB
bawaan Node. Pembandingnya harness yang sama di mesin yang sama, +44,2 MB menjadi +38,0 MB.

### 11.2 Gate memori pada proses Hub yang sebenarnya, 15 Desember 2026

Diukur sesudah `QURAN_ENABLED=true`, rilis `hub-a6a0feeb-20261215`, dengan modul dimatikan dan
dinyalakan lagi supaya pembandingnya rilis yang sama dan umur proses yang sama.

| Menit sejak restart | Modul MATI | Modul MENYALA | Selisih |
| --- | --- | --- | --- |
| 0 | 131.304 kB | 139.740 kB | — (belum mengendap) |
| 1 | 101.556 kB | 102.724 kB | +1.168 kB |
| 2 | 102.252 kB | 102.932 kB | +680 kB |
| 3 | 103.224 kB | 104.308 kB | +1.084 kB |
| 4 | 106.020 kB | 106.756 kB | +736 kB |
| 5 | 106.736 kB | 108.328 kB | +1.592 kB |
| 6 | 108.508 kB | 109.740 kB | +1.232 kB |

**Modul Al-Qur'an memakai sekitar 1,1 MiB pada proses Hub yang sebenarnya — jauh di bawah batas
25 MiB.** Angkanya sejalan dengan pengukuran lapisan konten di §11.1 (+1,2 MiB untuk indeks),
yang memang seharusnya begitu: yang tinggal di memori hanya indeks.

Dua hal yang pengukuran ini ajarkan, dan keduanya menyelamatkan kesimpulan yang salah:

1. **RSS satu menit pertama tidak berarti apa-apa.** Pada menit 0 ia 131–140 MB, lalu jatuh ke
   101 MB. Contoh tunggal sesudah restart pernah memberi 141.864, 132.696, dan 67.980 kB
   berturut-turut dalam dua puluh detik.
2. **Rayapan 101 → 109 MB selama lima menit itu bukan milik modul ini.** Ia muncul sama persis
   ketika modulnya mati. Membandingkan "sesudah" yang sudah merayap dengan "sebelum" yang baru
   hidup akan memberi selisih ~20 MiB yang seluruhnya palsu.

Yang **belum** terukur: satu putaran 40 halaman serentak pada proses yang hidup. Rute konten
menuntut sesi, dan sesi hanya ada setelah seseorang benar-benar masuk; §11.1 mengukur ledakan itu
di lapisan konten saja. Ulangi pada proses hidup begitu ada pembaca yang masuk, dan bila kenaikan
tenangnya melewati 25 MiB, jalan keluarnya tetap yang tertulis di tabel: pindahkan jalur berkas
statis keluar dari Node.

---

## 12. Pemecahan R1

Delapan butir QURAN-001 §13 terlalu besar untuk satu PR. Dipecah menjadi **sembilan potongan di `SQ-Hub` dan `sq-core-ops`, ditambah satu di `hcisysq`**. Tiap potongan bisa di-merge sendiri dan meninggalkan `main` dalam keadaan jalan.

| # | Potongan | Isi | Repo | Review independen? |
| --- | --- | --- | --- | --- |
| **Q1** | **Pintu masuk dan akses** | Blok host `quran.` di `directory-proxy.mjs` (`/api/*` dan `/internal/*` ditutup), client OIDC `quran-sq`, aplikasi `al-quran` di Application Registry, shell web kosong, tile Launcher, `quran_admins` + CLI, migration `0042` | `sq-core-ops` + `SQ-Hub` | **Ya** (izin + migration) |
| **Q2a** | **Sumber Tanzil** | Teks Uthmani dan metadata Tanzil di repositori, `content/surah-id.json`, C-1, C-2, C-3, sisi Tanzil dari C-6 | `SQ-Hub` | Tidak |
| **Q2b** | **Pipeline konten dan gate konten** | `scripts/quran/*`, adapter `fixture` dan `qf`, manifest + checksum, C-1…C-10, C-12, C-13 | `SQ-Hub` | Tidak |
| **Q2c** | **Terjemah dan timer sinkron** | `fetch-enc.mjs` (QuranEnc, L-7 dan tujuh syaratnya), C-11, timer sinkron §5.4, penjaga kedaluwarsa §5.5 | `SQ-Hub` | Tidak |
| **Q3** | **Konten dilayani** | `/edition`, `/surahs`, `/pages/{n}`, `/surahs/{n}/translation`, `/package`, font statis berversi, penjaga kedaluwarsa, **gate memori diukur di sini** | `SQ-Hub` | Tidak |
| **Q4** | **Tampilan mushaf dan navigasi** | Satu dan dua halaman, geser, lompat halaman/surah/juz/hizb, pencarian nama surah, mode terjemah, ketuk ayat (tanpa tombol tandai), halaman "Tentang mushaf ini", Privasi, Ketentuan | `SQ-Hub` | Tidak |
| **Q5** | **Tanda terakhir baca dan perhitungan** | `quran_readers`, `quran_marks`, `quran_daily_scores`, S-01…S-11, `/me/marks`, `/me/summary`, idempotency, migration `0043` | `SQ-Hub` | **Ya** (migration) |
| **Q6** | **Cadangan otomatis dan mandiri** | Halaman terlihat 40 detik, tawaran sekali, catatan mandiri 2 hari, label di skor | `SQ-Hub` | Tidak |
| **Q7** | **Bookmark** | Satu ayat dan deretan, 5 warna, nama, catatan, sorot tipis di halaman, urutan mushaf/waktu | `SQ-Hub` | Tidak |
| **Q8** | **Papan skor dan snapshot** | `quran_scoreboard_units` (sepuluh unit, QURAN-A-05), papan berjalan, finalisasi pekanan dan bulanan, snapshot, `directory_stale`, migration `0044` | `SQ-Hub` | **Ya** (migration) |
| **Q9** | **API internal untuk HCIS** | `/internal/quran/v1/scoreboards/monthly`, client `sq-hub-quran`, scope, `quran_audit` per pembacaan | `SQ-Hub` | **Ya** (audit) |
| **Q10** | **Menu "Al-Qur'an" di HCIS** | Tautan ke `quran.sabilulquran.or.id` dengan SSO senyap | `hcisysq` | Tidak |

### 12.1 Mengapa berbeda dari urutan yang diusulkan

Tugas mengusulkan tujuh potongan yang dimulai dari konten. Tiga perubahan, dengan alasannya:

1. **Pintu masuk dipindah ke depan (Q1).** `quran.sabilulquran.or.id` menjawab **421** hari ini karena edge belum punya blok host untuk alamat itu. Selama blok itu belum ada, Q2 sampai Q8 tidak punya tempat untuk dilihat, diuji di production, atau didemokan — dan butir 6 usulan asli (Application Access, tile, menu) baru tiba di akhir, saat semua yang sebelumnya sudah ditulis tanpa pernah bisa dibuka. Q1 adalah potongan paling tipis yang menyentuh ujung ke ujung, dan ia membuka jalan bagi delapan potongan sesudahnya.
2. **Pipeline dipisah dari penyajian (Q2 dan Q3).** Q2 adalah bagian yang paling sensitif lisensi dan paling mudah salah; memisahkannya membuat satu PR yang isinya hanya "dari mana konten datang dan bagaimana ia dibuktikan benar", yang bisa ditinjau tanpa tercampur perkara HTTP, cache, dan ETag.
3. **Cadangan otomatis dan mandiri jadi potongan sendiri (Q6).** Usulan asli melipatnya ke dalam potongan tanda baca. Ia menyentuh jalur skor (label `otomatis`/`mandiri` ikut S-04 dan S-11) **dan** membawa alur layar sendiri (deteksi 40 detik, tawaran sekali, pemilih tanggal). Digabung, potongan tanda baca jadi potongan terbesar di R1.

Sisanya mengikuti urutan yang diusulkan.

### 12.2 Yang memblokir apa

```
Q1 ──┬── Q2 ── Q3 ── Q4 ──┬── Q5 ── Q6
     │                    │     └── Q7
     │                    │
     └────────────────────┴── Q8 ── Q9
                                └── Q10
```

Q1 tidak menunggu apa pun dan **tidak terblokir pertanyaan owner**. Q2 dan semua yang di atasnya menunggu O-1.

---

## 13. Rencana tes

| Lapis | Isi |
| --- | --- |
| Gate konten | C-1…C-12 (§5.6), penuh di CI untuk yang bersumber Tanzil, fixture untuk sisanya |
| Perhitungan | Tabel kasus untuk S-02 (mundur), S-03 (kuota 60 terisi berurutan, kelebihan tersimpan), S-08 (lewat akhir mushaf vs mundur biasa), S-09 (pembatalan di tanggal lain ditolak), S-10 (dua syarat khatam), S-11 (hitung ulang penuh setelah sisipan di tengah tanggal) |
| Bobot halaman | Halaman 1, 2, 45, 604 dengan angka yang dihitung tangan sekali dan dikunci sebagai fixture; ayat yang terbelah dua halaman diuji tersendiri |
| Zona waktu | Tanda pada 23.59 dan 00.01 WIB jatuh ke tanggal berbeda; pekan Senin–Ahad; bulan kalender |
| Akses | Identitas keluarga ditolak 403 di `scoreboards`; tanpa Application Access 403 di semua rute; Application Access tidak terbaca → 403, bukan lolos |
| Idempotency | Dua POST dengan kunci sama → satu baris, respons sama |
| Snapshot | Pindah unit setelah final tidak mengubah snapshot; Directory stale → tunda, lalu tandai |
| Internal | `409 period_not_final` untuk bulan berjalan; satu baris `quran_audit` per pembacaan; respons tidak memuat nama, NIP, atau `sub` |
| Edge | `/internal/quran/*` 404 di `directory-proxy.mjs`; `/api/*` dipotong prefiksnya |

---

## 14. Konfigurasi

| Env | Bawaan | Isi |
| --- | --- | --- |
| `QURAN_ENABLED` | `false` | Modul tidak dirakit bila mati |
| `QURAN_PUBLIC_ORIGIN` | — | `https://quran.sabilulquran.or.id` |
| `QURAN_OIDC_CLIENT_ID` / `_SECRET` | — | Client `quran-sq` |
| `QURAN_CONTENT_ROOT` | `/srv/sq-hub/quran-content` | Di luar git (QF-3) |
| `QURAN_CONTENT_SOURCE` | `fixture` | `fixture` atau `qf` |
| `QURAN_QF_CLIENT_ID` / `_SECRET` | — | Developer Console Quran Foundation (QF-1); aplikasi **Backend/server**, hanya di `shared/final.env` |
| `QURAN_QF_ENV` | `prelive` | `prelive` (surah 1–2 saja) atau `production`. Rilis memakai `production` (QURAN-A-06) |
| `QURAN_QF_SCOPES` | `content.sync.read content.quran.read content.metadata.read` | Scope granular; meminta `content` dijawab `invalid_scope` |
| `QURAN_SYNC_INTERVAL_HOURS` | `144` | Di bawah batas 7 hari (QF-2) |
| `QURAN_SYNC_STALE_HOURS` | `336` | Ambang `503 content_stale` (QF-4) |
| `QURAN_DAILY_PAGE_CAP` | `60` | S-03 |
| `QURAN_BACKDATE_DAYS` | `2` | D-02 |
| `QURAN_WRAP_PAGES` | `20` | D-11 (S-08) |

---

## 15. Langkah production

Mengikuti aturan rilis owner 2026-10-27: dry-run dulu, backup database sebelum migrasi, gate kandidat lolos, rollback otomatis bila verifikasi gagal, laporkan sesudahnya. **Tidak merilis pada jam 19 UTC.**

1. DNS `quran.sabilulquran.or.id` — **sudah siap**, dan tunnel sudah siap. Yang kurang hanya blok host di edge (Q1).
2. Q1 rilis: blok host, client Keycloak, aplikasi `al-quran`, migration `0042`. Setelah ini `quran.` menjawab halaman, bukan 421. Edge masih menutup `/api/*`, jadi rute §8 ada di kode tetapi belum bisa dijangkau dari luar; `/api/*` dibuka (prefiks dipotong, `/internal/*` tetap 404) bersama Q3, saat ada yang dilayani.
3. Quran ID dan aplikasi Backend/server didaftarkan **oleh owner** (O-1, langkahnya di §17.1), kredensialnya masuk `shared/final.env` sebagai `QURAN_QF_CLIENT_ID` dan `QURAN_QF_CLIENT_SECRET`. Tidak ada antrean persetujuan untuk izin baca Content, jadi langkah 4 bisa menyusul langsung.
4. Q2–Q3 rilis dengan `QURAN_CONTENT_SOURCE=qf`; `verify.mjs` penuh dijalankan; gate konten, memori, dan disk dilaporkan. **Selesai 15 Des 2026.**
4b. Q2c rilis: `fetch-enc.mjs`, terjemah `id-kemenag` masuk edisi, C-11 hidup, terjemah tampil di layar ayat dengan penerbit, sumber, dan nomor versinya. Edisi di Mi8 **harus dibangun ulang** sesudahnya, karena edisi yang terpasang sebelumnya tidak memuat terjemah.
5. Q4 rilis, lalu modulnya dinyalakan: `quran-kcadm-login.sh` dijalankan owner (kcadm meminta sandi master, jadi hanya owner yang bisa), lalu `quran-keycloak.sh clients` + `hub` + `grant <email>` + `cleanup` di `sq-core-ops/scripts/mi8/`. Client secret dibaca langsung dari Keycloak ke `final.env` tanpa pernah ditampilkan. **Selesai 15 Des 2026.** Q5–Q7 menyusul.
6. Pemberian akses `al-quran` massal sekali untuk seluruh pegawai aktif oleh admin (D-07).
7. Q8–Q9 rilis; snapshot bulanan pertama menunggu tanggal 3 bulan berikutnya.
8. Q10 di HCIS; REWARD-001 mulai membaca §9 setelah snapshot pertama ada.

---

## 16. Risiko

| Risiko | Pengaman |
| --- | --- |
| Lisensi tata letak dan font tidak bisa dibuktikan | §2: QUL dibuang, Quran Foundation dipakai dengan syarat tertulis, KFGQPC tidak dipakai |
| Owner menolak Developer Terms Quran Foundation | O-1 menawarkan jalan keluar; tanpa salah satunya, K-04 (tampilan Mushaf Madinah persis) tidak bisa dipenuhi di R1 |
| Sinkron mingguan gagal diam-diam dan kita melanggar QF-2 | Penjaga kedaluwarsa §5.5 membuat kegagalan terlihat sebagai `503`, bukan sebagai salinan basi |
| Teks Al-Qur'an rusak saat diproses | C-1…C-12, checksum, dan aturan "tidak pernah diedit tangan"; `current` tidak ditukar bila verifikasi gagal |
| Beban serentak selepas salat di Mi8 | Berkas statis berversi dengan cache panjang; gate memori diukur di Q3; nginx sebagai jalan keluar |
| Lompat tanda untuk menaikkan skor | S-03, label otomatis/mandiri terlihat, penghargaan tetap ditetapkan Kepala HCM di HCIS |
| Tekanan sosial karena papan terbuka | Keputusan owner K-10; yang ditampilkan dibatasi, tidak dipakai untuk penilaian, pegawai skor 0 tidak disebut namanya |

---

## 17. Pertanyaan owner

**O-1 — TERJAWAB 2026-12-15: pilihan A.** Owner memilih mendaftarkan yayasan sebagai developer Quran Foundation dan menerima sembilan syarat §2.3. Pendaftarannya dikerjakan owner sendiri (agent tidak pernah mengisi kredensial login); daftar persiapannya ada di §17.1. Tidak ada pertanyaan owner lain yang memblokir R1.

Catatan keputusan, apa adanya:

**O-1 — Mendaftar sebagai developer Quran Foundation atas nama yayasan, dan menerima syaratnya.**

Gate lisensi menutup QUL dan font KFGQPC. Satu-satunya jalur dengan izin tertulis untuk tata letak 15 baris **dan** font per halaman adalah Quran Foundation, dan jalur itu menuntut akun Developer Console atas nama yayasan. Yang mendaftar **menyatakan punya wewenang mengikat organisasinya**, jadi ini keputusan owner. Agent juga tidak membuat akun atas nama yayasan sendiri.

| Pilihan | Yang didapat | Ongkosnya |
| --- | --- | --- |
| **A. Daftar dan terima syaratnya** (rekomendasi) | K-04 terpenuhi penuh: Mushaf Madinah 604 halaman, 15 baris, persis seperti cetakan | Yayasan terikat sembilan syarat §2.3, termasuk sinkron mingguan, konten di luar git, dan dua halaman kebijakan publik |
| B. Tanpa tata letak persis | Teks Uthmani Tanzil yang mengalir, dengan batas halaman saja; bisa seluruhnya milik sendiri, tanpa pihak ketiga mana pun | **Membatalkan K-04.** Baris tidak sama dengan mushaf cetak, yang merusak hafalan visual — alasan ADR-0013 menolak opsi ini |
| C. Menyurati KFGQPC meminta izin tertulis | Izin langsung dari penerbit aslinya, paling bersih | Tidak ada tenggat yang bisa dijanjikan; R1 berhenti sampai ada jawaban |

Owner memilih **A**. Yang memblokir Q2 ke atas sekarang bukan lagi keputusan, melainkan kredensial: `QURAN_QF_CLIENT_ID` dan `QURAN_QF_CLIENT_SECRET` belum ada.

### 17.1 Pendaftaran: apa yang sebenarnya diminta

Portalnya dibuka dan dibaca langsung pada 2026-12-15. Bentuknya **bukan** formulir "Request Access" seperti dikira sebelumnya, dan beberapa dugaan awal meleset. Ini keadaan sebenarnya.

**Pintu masuknya satu: Quran ID.** `dev-console.quran.foundation` hanya punya satu tombol, *"Sign in with Quran ID"* (OAuth2 + PKCE). Jadi langkah pertama adalah owner membuat **Quran ID** atas nama yayasan — itu akun orang, bukan akun organisasi, jadi pakai alamat e-mail yayasan yang tidak melekat pada satu orang.

**Tidak ada antrean persetujuan untuk yang kita butuhkan.** Dokumentasinya menyatakan dua kali: *"default Production Content read permissions, including `content.sync.read`, are granted immediately in Developer Console with no manual approval wait."* Persetujuan manual (ditinjau dalam 24 jam) hanya untuk Search, Analytics, App State, dan User APIs — **tidak satu pun kita pakai**. Jadi begitu aplikasinya dibuat, kredensialnya langsung bisa dipakai.

**Jenis aplikasinya menentukan segalanya.** Harus **Backend/server app** (confidential client, punya `client_secret`). Frontend atau mobile app **tidak mendapat scope Content sama sekali**. Ini cocok dengan rancangan kita: token diambil di proses Hub API, tidak pernah sampai ke peramban.

**Kita tidak butuh Quran ID sign-in, dan karena itu tidak butuh redirect URI.** Pembaca kita masuk lewat Keycloak (`quran-sq`), bukan lewat Quran ID. Yang kita pakai hanya Content APIs dengan Client Credentials. Jadi capability-nya `api-access`, bukan `oauth`.

#### Isian yang diminta

| Isian | Jawabannya | Catatan |
| --- | --- | --- |
| App name | `Al-Qur'an SQ Suite` | Terlihat pembaca hanya bila kita pakai Quran ID sign-in; kita tidak |
| App type | **Backend/server app** | Satu-satunya yang mendapat scope Content |
| Capability | `api-access` | `oauth` hanya untuk Quran ID sign-in |
| Platform | `server` | |
| Environment | **production** | Prelive hanya berisi surah 1 dan 2, tidak memenuhi kontrak `quran_core:1` |
| Homepage URL | `https://quran.sabilulquran.or.id` | |
| Privacy policy URL | `https://quran.sabilulquran.or.id/privasi` | **Halamannya dibangun di Q4.** Boleh dikosongkan sekarang dan diisi belakangan lewat App profile |
| Terms of service URL | `https://quran.sabilulquran.or.id/ketentuan` | Sama |
| Logo URL | kosongkan dulu | Bila diisi: persegi, minimal 512×512, PNG atau SVG, di URL `https://` publik tanpa cookie |
| Redirect URI | **tidak perlu** | Hanya wajib untuk capability `oauth` |

Privacy policy dan Terms **opsional di formulir**, tetapi QF-7 tetap mewajibkan keduanya ada dan terbuka untuk umum. Keduanya dibangun di Q4 dan alamatnya diisi ke App profile saat itu. Satu kali simpan memperbarui client prelive dan production sekaligus, tanpa mengubah kredensial.

#### Dua cara, owner pilih salah satu

**Cara A — lewat layar Developer Console.** Buka <https://dev-console.quran.foundation/projects/new>, masuk dengan Quran ID, isi tabel di atas.

**Cara B — lewat CLI**, lebih sedikit salah isi. Butuh `@quranjs/create-app` 0.4.0 ke atas (terbaru 0.4.1, terbit 2026-12-12). Dua perintah:

```
npx @quranjs/create-app@latest login
```

```
npx @quranjs/create-app@latest apps create --name "Al-Qur'an SQ Suite" --capability api-access --platform server --client-type confidential --env production --accept-terms --yes --env-path "$HOME/quran-foundation.env"
```

`login` membuka peramban untuk Quran ID; **di situlah owner mengetik kredensialnya sendiri.** `--accept-terms` adalah persetujuan atas Developer Terms, jadi perintah kedua pun dijalankan owner, bukan agent.

`--env-path` sengaja menunjuk ke luar repositori. Berkas itu akan berisi `QF_CLIENT_ID`, `QF_CLIENT_SECRET`, dan `QF_ENV`; isinya dipindahkan ke `shared/final.env` di Mi8 sebagai `QURAN_QF_CLIENT_ID` dan `QURAN_QF_CLIENT_SECRET`, lalu berkas sementaranya dihapus. Jangan pakai `--show-secret`: itu mencetak rahasianya ke terminal dan ikut ke riwayat.

**`client_secret` hanya ditampilkan sekali.** Hilang berarti harus dirotasi di Developer Console.

#### Scope: dugaan lama salah

Aplikasi Backend/server yang **baru** tidak lagi menerima scope `content`. Ia menerima delapan scope granular, dan meminta `content` dijawab `invalid_scope`. Yang kita butuhkan:

| Scope | Untuk |
| --- | --- |
| `content.sync.read` | Content Sync — inti pipeline §5 |
| `content.quran.read` | Teks dan ayat |
| `content.metadata.read` | Surah, juz, hizb |

Ketiganya termasuk izin baca Production bawaan, jadi tidak ada yang perlu diminta terpisah.

#### Sembilan syarat §2.3, satu baris masing-masing

| | Syarat |
| --- | --- |
| QF-1 | Akun Developer Console atas nama yayasan harus tetap aktif, dan pendaftar menyatakan punya wewenang mengikat yayasan |
| QF-2 | Konten tidak boleh disimpan lebih dari 7 hari tanpa sinkron ulang lewat Content Sync |
| QF-3 | Konten dan font tidak boleh masuk repositori publik — dan `SQ-Hub` publik, jadi semuanya tinggal di luar git |
| QF-4 | Situs yang dibangun sekali lalu tidak pernah disinkronkan dihitung sebagai bundel; sinkron harus benar-benar berjalan |
| QF-5 | Font hanya boleh dipakai sebagai bagian aplikasi, tidak diedarkan sebagai berkas font |
| QF-6 | Quran Foundation harus dikreditkan di tempat yang wajar di dalam aplikasi |
| QF-7 | Aplikasi wajib punya halaman Kebijakan Privasi dan Ketentuan Pemakaian yang bisa dibuka umum |
| QF-8 | Konten tidak boleh dipakai untuk melatih model machine learning atau AI |
| QF-9 | Insiden keamanan dilaporkan dalam 24 jam, dan yayasan bersedia diaudit kepatuhannya |

### 17.2 Yang ikut berubah karena pembacaan portal

| | Dugaan sebelumnya | Keadaan sebenarnya |
| --- | --- | --- |
| Cara mendaftar | Formulir "Request Access" | Masuk dengan **Quran ID**, lalu buat aplikasi di Developer Console |
| Menunggu persetujuan | Mungkin ada antrean | **Tidak ada** untuk izin baca Content; hanya Search/Analytics/App State/User APIs yang ditinjau 24 jam |
| Scope | `content` | Delapan scope granular; `content` dijawab `invalid_scope` |
| Lingkungan | Satu | **Dua** — prelive (hanya surah 1–2) dan production. `quran_core:1` hanya terpenuhi di production |
| Redirect URI | Mungkin diminta | Tidak perlu; hanya untuk capability `oauth`, dan kita tidak memakai Quran ID sign-in |

Lingkungan prelive tetap berguna: adapter `fixture` §3 bisa diganti sementara dengan prelive untuk menguji alur sinkron tanpa menyentuh data penuh. Dicatat sebagai **QURAN-A-06**: pengembangan memakai `QURAN_QF_ENV=prelive`, rilis memakai `production`, dan `verify.mjs` menolak berjalan penuh di prelive karena 112 surah tidak ada di sana.

---

## 18. Asumsi DRAFT yang diambil sendiri

| # | Hal | Default yang dipakai |
| --- | --- | --- |
| QURAN-A-01 | Sumber nama dan arti surah Indonesia | Tabel 114 baris milik SQ di `content/surah-id.json` (§2.5) |
| QURAN-A-02 | Skor yang sudah masuk `quran_daily_scores` saat edisi berganti | Tidak dihitung ulang; sudah final sebagai angka (§5.1) |
| QURAN-A-03 | Ambang kenaikan RSS yang dianggap lolos | Di bawah 25 MiB (§11) |
| QURAN-A-04 | Interval sinkron dan ambang kedaluwarsa | 144 jam dan 336 jam (§14) |
| QURAN-A-05 | Unit papan skor (D-03) | Sepuluh: empat unit sekolah, lima unit operasional, dan Biro Qur'an; lapisan pimpinan tidak punya papan sendiri (§9.1) |
| QURAN-A-06 | Lingkungan Quran Foundation | Pengembangan di `prelive` (surah 1–2 saja), rilis di `production`; `verify.mjs` menolak berjalan penuh di prelive (§17.2) |
| QURAN-A-07 | Sumber kebenaran halaman saat QF dan Tanzil berbeda | Tata letak QF, karena itulah yang dirender; 25 selisih dibekukan dalam daftar, bukan dianggap gagal (§5.7) |
| QURAN-A-09 | Tiga qari yang ditampilkan | Alafasy (bawaan), As-Sudais, Al-Husary (§2.7) |
| D-01 | Hitung otomatis masuk skor hanya setelah disetujui pengguna | Ya |
| D-02 | Catatan mandiri paling lambat | 2 hari |
| D-04 | Pegawai skor 0 hanya ditampilkan sebagai jumlah | Ya |
| D-05 | Pembatalan hanya tanda terakhir, tanggal sama | Ya |
| D-06 | `quran_admin` | Kepala HCM, dapat didelegasikan — mengikuti preseden `kirim_admin` dan `kerja_admin` |
| D-07 | Pemberian akses `al-quran` | Massal sekali oleh admin untuk seluruh pegawai aktif, lalu lewat onboarding |
| D-09 | Pegawai keluar | Hilang dari papan berjalan, tetap di snapshot final |
| D-10 | Dua identitas untuk satu orang | Tidak digabung |
| D-11 | Ambang "melewati akhir mushaf" | 20 halaman |
| D-12 | Directory tertinggal saat snapshot | Tunda sampai 24 jam, lalu tandai `directory_stale` |

D-03 diambil sendiri sebagai QURAN-A-05, karena QURAN-001 §9.1 sudah memberi defaultnya dan daftarnya bisa diubah `quran_admin` tanpa rilis. D-08 (qari) diputuskan di R2 sebagai QURAN-A-09 (§2.7).

---

## 19. Yang sengaja belum dikerjakan

- Tidak ada kode. Specification ini belum menyentuh `apps/api` maupun `apps/web`.
- R2 (audio), R3 (pengingat), R4 (keluarga dan mobile) tidak dirinci.
- REWARD-001 di HCIS tidak disentuh; ia berjalan paralel.
- Warna tajwid, tafsir, dan terjemah per kata tetap di luar R1 (QURAN-001 §6.5).
- Lampiran C QURAN-001 tidak diverifikasi ulang; perbandingan 604 dari 604 halaman di sana dipakai apa adanya sebagai dasar C-6.
- Baris Al-Qur'an di STRUKTUR-001 §5.2 belum diubah; ia berubah saat Q1 di-merge, mengikuti §9 aturan itu.
