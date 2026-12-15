# Tanzil Project — sumber Al-Qur'an di repositori ini

Dua berkas di folder ini berasal dari [Tanzil Project](https://tanzil.net/), dan **keduanya
dipakai apa adanya**. Tidak pernah diedit tangan, tidak pernah dinormalisasi "sedikit", tidak
pernah diperbaiki. Lihat QURAN-IMPL-001 §2 (L-1 dan L-2) dan §5.

| Berkas | Isi | Diambil |
| --- | --- | --- |
| `quran-uthmani.txt` | Teks Uthmani versi 1.1, 6.236 baris `surah\|ayat\|teks`, lengkap dengan blok hak cipta Tanzil di akhirnya | 2026-12-15 dari <https://tanzil.net/download/> |
| `quran-data.xml` | Metadata: 114 surah, 604 awal halaman, 30 juz, 240 rubu' hizb, 7 manzil, 556 ruku, 15 sajdah | 2026-12-15 dari <https://tanzil.net/docs/quran_metadata> |

## Lisensi

**Creative Commons Attribution 3.0**, sebagaimana tertulis di dalam `quran-uthmani.txt` sendiri:

> Tanzil Quran Text (Uthmani, Version 1.1)
> Copyright (C) 2007-2026 Tanzil Project
> License: Creative Commons Attribution 3.0

Syarat pemakaian yang mengikat kita, dikutip dari berkas yang sama:

> - Permission is granted to copy and distribute verbatim copies of this text, but CHANGING IT IS NOT ALLOWED.
> - This Quran text can be used in any website or application, provided that its source (Tanzil Project) is clearly indicated, and a link is made to tanzil.net to enable users to keep track of changes.
> - This copyright notice shall be included in all verbatim copies of the text, and shall be reproduced appropriately in all files derived from or containing substantial portion of this text.

`quran-data.xml` membawa pernyataannya sendiri di elemen akarnya: `license="cc-by"`.

## Checksum

Diambil 2026-12-15 dan tidak pernah disentuh sejak itu. Angka ini yang membuktikannya.

| Berkas | SHA-256 | Besar |
| --- | --- | --- |
| `quran-uthmani.txt` | `bf4f57b968d03f4131c070b1e285da9be0e0a108a21c910e872801ca273312c8` | 1.370.878 bita |
| `quran-data.xml` | `8867c1d88191472adec9db694b3cd9f135b1a2ef580574d32cf888dcb22c5c7a` | 77.234 bita |

`.gitattributes` memberi kedua berkas `-text -whitespace`, supaya git tidak mengubah akhiran baris
dan gate whitespace CI tidak menuntut kita menyunting salinan yang tidak boleh disunting.

## Yang harus kita kerjakan karena syarat di atas

1. **Blok hak cipta di `quran-uthmani.txt` tidak boleh dihapus atau diubah.** Ada tes yang
   menjaganya (`apps/api/test/quran-konten.unit.test.ts`).
2. **Sumber dan tautan ditampilkan di aplikasi**, di halaman "Tentang mushaf ini"
   (QURAN-IMPL-001 §8.4), bukan terkubur di berkas.
3. **Setiap berkas turunan ikut membawa pernyataannya.** `build.mjs` (Q2) menuliskan atribusi
   Tanzil ke `manifest.json` setiap edisi yang dibangun.
4. **Perubahan di hulu diikuti.** Tanzil meminta tautan dipasang supaya pemakai bisa mengikuti
   perubahan; lihat <https://tanzil.net/updates/>.

## Yang tidak ada di sini

Tata letak 15 baris, font per halaman, dan terjemah **tidak pernah masuk repositori ini**.
`SQ-Hub` adalah repositori publik, dan Terms Quran Foundation menyebut repositori publik sebagai
redistribusi (QURAN-IMPL-001 §2.3 QF-3). Semuanya dibangun ke `QURAN_CONTENT_ROOT` di Mi8.
