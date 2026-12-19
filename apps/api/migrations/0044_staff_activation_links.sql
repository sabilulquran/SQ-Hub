-- HUB-IMPL-027: tautan aktivasi Akun SQ yang dikirim HC lewat WhatsApp, dan status verifikasi kontak.
--
-- Latar: jalur aktivasi satu-satunya selama ini adalah surel dari Keycloak. Ketika surel itu tidak
-- sampai, pegawai tidak punya jalan lain untuk membuat kata sandi Akun SQ. Tabel ini menyimpan
-- tautan sekali pakai yang dibuat panel HC di HCIS dan ditempelkan HC ke WhatsApp pegawai.
--
-- `token_hash` menyimpan SHA-256 dari token; token mentahnya tidak pernah masuk basis data, log,
-- atau audit. Indeks uniknya ada di hash itu, jadi pencarian token cukup satu baris.
--
-- Indeks parsial `staff_activation_links_live_idx` menegakkan aturan "satu tautan hidup per
-- identitas": menerbitkan tautan baru harus mencabut tautan lama di transaksi yang sama. Aturan
-- owner 2026-12-18: satu tautan terpakai, tautan lain harus kedaluwarsa.
--
-- `staff_contacts` memegang dua kontak yang berdiri sendiri (WhatsApp dan surel) beserta status
-- verifikasinya. `verified_at NULL` berarti nilainya diketahui tetapi belum terbukti. Nilai yang
-- terbukti disimpan ikut (`value`) supaya kontak yang diubah kemudian otomatis kehilangan status
-- terverifikasi lewat perbandingan, tanpa trigger atau pekerjaan pembersih.
--
-- Rollback:
--   DROP TABLE IF EXISTS staff_activation_links;
--   DROP TABLE IF EXISTS staff_contacts;
CREATE TABLE IF NOT EXISTS staff_activation_links (
  id uuid PRIMARY KEY,
  identity_issuer text NOT NULL,
  identity_subject text NOT NULL,
  employee_number text NOT NULL,
  token_hash text NOT NULL,
  channel text NOT NULL DEFAULT 'whatsapp' CHECK (channel IN ('whatsapp')),
  contact_hint text NULL,
  issued_by_ref text NOT NULL,
  issued_by_client text NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz NULL,
  revoked_at timestamptz NULL,
  revoked_reason text NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS staff_activation_links_token_idx
  ON staff_activation_links (token_hash);

CREATE UNIQUE INDEX IF NOT EXISTS staff_activation_links_live_idx
  ON staff_activation_links (identity_issuer, identity_subject)
  WHERE consumed_at IS NULL AND revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS staff_contacts (
  identity_issuer text NOT NULL,
  identity_subject text NOT NULL,
  channel text NOT NULL CHECK (channel IN ('whatsapp', 'email')),
  value text NOT NULL,
  verified_at timestamptz NULL,
  verified_method text NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (identity_issuer, identity_subject, channel)
);
