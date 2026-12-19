-- HUB-IMPL-028: catatan kiriman surel milik SQ Hub sendiri.
--
-- Latar: pada 17-18 Desember 2026 empat undangan aktivasi tercatat terkirim dan tidak satu pun
-- sampai. Yang bisa kita katakan hanyalah "Keycloak diminta mengirim dan tidak menolak", karena
-- SQ Hub tidak punya pengirim surel sama sekali dan Keycloak tidak menyimpan balasan server surat.
-- Jejak yang sesungguhnya ada di cPanel, yang tidak bisa dibaca dari aplikasi.
--
-- Satu baris per percobaan kirim. `server_reply` menyimpan balasan server surat apa adanya,
-- dipotong 500 aksara, karena justru di situ jawabannya ("250 2.0.0 OK", "550 5.7.1 ...").
--
-- Yang TIDAK pernah masuk ke sini: tautan aktivasi, tokennya, kata sandi, isi surel, dan alamat
-- surel utuh. Siapa pun yang bisa membaca catatan ini tidak boleh bisa memakai tautannya; alamat
-- disimpan tersamar (`to_masked`) seperti pola penyamaran yang sudah dipakai di panel.
--
-- Rollback: DROP TABLE IF EXISTS staff_mail_deliveries;

CREATE TABLE IF NOT EXISTS staff_mail_deliveries (
  id                uuid PRIMARY KEY,
  identity_issuer   text NOT NULL,
  identity_subject  text NOT NULL,
  -- Rujukan pegawai HCIS (`hcis:employee:<id>`), supaya barisnya tetap terbaca bila pemetaan
  -- identitasnya berubah kemudian. Bukan NIP: NIP tidak tersedia pada semua jalur pengiriman.
  employee_ref      text,
  kind              text NOT NULL CHECK (kind IN ('activation', 'email_verification', 'test')),
  to_masked         text NOT NULL,
  transport         text NOT NULL CHECK (transport IN ('smtp', 'keycloak', 'log')),
  status            text NOT NULL CHECK (status IN ('sent', 'rejected', 'failed', 'handed_to_keycloak')),
  server_reply      text,
  error_code        text,
  requested_by_ref  text NOT NULL,
  occurred_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT staff_mail_deliveries_reply_len CHECK (server_reply IS NULL OR length(server_reply) <= 500)
);

-- Pembacaannya selalu "kiriman terakhir untuk identitas ini", di layar Admin SQ maupun di panel HC.
CREATE INDEX IF NOT EXISTS staff_mail_deliveries_identity_idx
  ON staff_mail_deliveries (identity_issuer, identity_subject, occurred_at DESC);

-- Satu token, bukan dua (HUB-IMPL-028 §2). Begitu SQ Hub mengirim surel aktivasinya sendiri, surel
-- itu membawa tautan SQ Hub juga, jadi tautan boleh lahir dari saluran surel. Nilainya ikut aturan
-- yang sama: indeks parsial `staff_activation_links_live_idx` tetap menjamin satu tautan hidup per
-- identitas, apa pun salurannya, sehingga menerbitkan tautan surel mencabut tautan WhatsApp yang
-- hidup dan sebaliknya.
ALTER TABLE staff_activation_links DROP CONSTRAINT IF EXISTS staff_activation_links_channel_check;
ALTER TABLE staff_activation_links
  ADD CONSTRAINT staff_activation_links_channel_check CHECK (channel IN ('whatsapp', 'email'));
