-- HUB-IMPL-028 §5b: salinan surel terkirim di folder Sent kotak surat `akun@`.
--
-- Latar: owner membuka webmail `akun@sabilulquran.or.id` dan mendapati folder Sent kosong, karena
-- kiriman SMTP tidak pernah menaruh salinan di sana. Keputusannya (22 Des 2026): "dibuat tersimpan
-- di sent aja biar saya juga bisa pantau". Sejak itu setiap kiriman yang diterima server surat
-- disalin ke folder Sent lewat IMAP APPEND, dengan tautan aktivasi diganti kalimat pengganti.
--
-- Hasil salinannya dicatat terpisah dari hasil kirimannya: gagal menyimpan salinan tidak pernah
-- menggagalkan atau mengulang kiriman, tetapi harus kelihatan di Riwayat kiriman surel.
--
--   sent_copy_status  NULL     tidak ada salinan yang dicoba (Keycloak, mode log, kiriman gagal)
--                     pending  kiriman diterima, salinan sedang disimpan atau hasilnya tak tercatat
--                     saved    salinan ada di folder Sent
--                     failed   salinan tidak tersimpan; `sent_copy_detail` menyebut sebabnya
--
-- Seperti kolom lain di tabel ini, tidak ada isi surel, tautan, atau token yang masuk ke sini.
-- Murni tambahan kolom yang boleh NULL: baris lama tetap sah, dan kode lama tetap bisa membaca.
--
-- Rollback: ALTER TABLE staff_mail_deliveries
--             DROP COLUMN IF EXISTS sent_copy_at,
--             DROP COLUMN IF EXISTS sent_copy_detail,
--             DROP COLUMN IF EXISTS sent_copy_status;

ALTER TABLE staff_mail_deliveries
  ADD COLUMN IF NOT EXISTS sent_copy_status text,
  ADD COLUMN IF NOT EXISTS sent_copy_detail text,
  ADD COLUMN IF NOT EXISTS sent_copy_at timestamptz;

ALTER TABLE staff_mail_deliveries DROP CONSTRAINT IF EXISTS staff_mail_deliveries_sent_copy_status_check;
ALTER TABLE staff_mail_deliveries
  ADD CONSTRAINT staff_mail_deliveries_sent_copy_status_check
  CHECK (sent_copy_status IS NULL OR sent_copy_status IN ('pending', 'saved', 'failed'));

ALTER TABLE staff_mail_deliveries DROP CONSTRAINT IF EXISTS staff_mail_deliveries_sent_copy_detail_len;
ALTER TABLE staff_mail_deliveries
  ADD CONSTRAINT staff_mail_deliveries_sent_copy_detail_len
  CHECK (sent_copy_detail IS NULL OR length(sent_copy_detail) <= 300);
