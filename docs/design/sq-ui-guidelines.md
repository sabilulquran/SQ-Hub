# Pedoman antarmuka SQ Suite

Pedoman ini berlaku sejak rancangan untuk aplikasi baru dan untuk perubahan antarmuka pada rute yang terdampak. Acuannya adalah [Desain C](sq-core-design-system-c.md), [shell aplikasi](sq-core-app-shell.md), dan [satu langkah per layar](sq-step-flow.md).

## Sebelum implementasi

1. Di spesifikasi yang sudah ada, tulis siapa penggunanya, tugas utama tiap layar, dan rute yang akan dibuka pengguna. Sertakan rute turunan seperti detail, pengaturan, dan langkah formulir, serta dialog yang menjalankan tugas penting.
2. Tentukan pola SQ yang dipakai untuk navigasi, formulir, daftar, dan status. Gunakan logo yang disetujui, tipografi, token warna, dan skala jarak SQ. Bila kebutuhan baru memerlukan pola berbeda, catat alasannya pada spesifikasi atau PR.
3. Periksa satu alur utama dari halaman awal hingga halaman turunan di HP dan desktop sebelum menerapkan pola yang sama ke rute lain. Gunakan data uji dengan panjang nama, jumlah pilihan, dan isi tabel yang mendekati pemakaian sehari-hari.

## Saat membuat layar

- Beri setiap halaman atau langkah judul yang spesifik, hierarki yang mudah dibaca, dan satu aksi utama bila ada. Tunjukkan cara menemukan formulir penting dari awal halaman. Letakkan tombol kirim pada akhir formulir yang dilayaninya.
- Pakai komponen dan jarak yang konsisten. Pertahankan teks, badge, ikon, gambar, dan gerakan yang membantu pengguna memahami isi, status, atau tindakan. Gunakan warna aksen SQ sesuai perannya.
- Pastikan menu bagian dan label aktif mudah ditemukan di layar sempit. Bila pilihan mulai bertumpuk atau keluar dari layar, gunakan pemilih bagian berlabel yang memuat semua tujuan sesuai hak akses. Pastikan fokus keyboard terlihat, navigasi Kembali bekerja, dan ukuran kontrol mengikuti Desain C. Penanda langkah aktif harus terbaca utuh.
- Untuk daftar, pertahankan keadaan kosong, memuat, dan galat yang informatif. Jika daftar berpaginasi, uji tombol Berikutnya dan pastikan rentang serta isi baris ikut berubah. Tabel lebar boleh bergulir di wadahnya sendiri selama halaman tetap pas dengan lebar layar.

## Bukti sebelum merge

- Untuk aplikasi baru, cocokkan daftar rute dengan router. Untuk perubahan berikutnya, periksa rute yang disentuh dan rute yang terkena perubahan komponen bersama.
- Periksa di browser pada HP dan desktop. Gunakan lebar 320 px untuk menangkap masalah layar sempit, sekitar 390 px untuk tampilan HP reguler, dan 1440 px untuk desktop. Buka rute turunan secara langsung, lalu jalankan aksi utama dan navigasi yang relevan. Periksa label terpotong, menu tersembunyi, isi yang meluap, dan penggunaan keyboard pada kontrol yang berubah.
- Catat tautan atau nama rute, ukuran layar, kondisi data, dan hasilnya di PR. Lampirkan tangkapan layar atau bukti uji browser dengan data sintetis. Sebutkan lingkup yang sudah diperiksa dan temuan yang masih terbuka. Bila ada pengecualian, sebutkan rute, alasan, dan tindak lanjutnya.

Bagian tentang hierarki, jarak, teks antarmuka, dan peninjauan visual diadaptasi dari [Unslop oleh Damir Sokolovsky](https://heydamir.design/unslop), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
