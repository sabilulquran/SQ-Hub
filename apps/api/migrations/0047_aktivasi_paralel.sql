-- ACT-PAR-001: aktivasi dikirim lewat WhatsApp dan surel sekaligus, bukan salah satu.
--
-- Keputusan owner 24 Desember 2026: "keduanya jalan paralel aja. tapi link mana yg dipakai
-- duluan, link yg lainnya expired. nanti bikin link verifikasi lagi dari pengaturan akun."
-- Owner juga menegaskan tidak pernah memutuskan bahwa surel hanya cadangan bila WhatsApp gagal.
--
-- Dua hal di skema lama menghalanginya:
--
-- 1. `channel` hanya menerima 'whatsapp', sehingga tautan surel tidak bisa disimpan di sini sama
--    sekali; surel pegawai selama ini adalah tautan milik Keycloak, yang tidak bisa kita batalkan
--    sendiri ketika pasangannya dipakai.
-- 2. `staff_activation_links_live_idx` unik atas (issuer, subject) selama tautan masih hidup,
--    sehingga dua tautan hidup untuk satu orang mustahil. Aturan "satu tautan terpakai, yang lain
--    kedaluwarsa" dulu ditegakkan dengan melarang pasangannya ada; sekarang ditegakkan pada saat
--    salah satunya dipakai, dan pasangannya dicabut dengan alasan `paired_link_used`.
--
-- Yang tidak berubah: tetap satu tautan hidup **per saluran**, jadi kirim ulang di saluran yang
-- sama tetap mencabut yang lama, dan tidak pernah ada dua pintu terbuka di saluran yang sama.
--
-- Rollback:
--   DROP INDEX IF EXISTS staff_activation_links_live_channel_idx;
--   CREATE UNIQUE INDEX staff_activation_links_live_idx
--     ON staff_activation_links (identity_issuer, identity_subject)
--     WHERE consumed_at IS NULL AND revoked_at IS NULL;
--   ALTER TABLE staff_activation_links DROP CONSTRAINT staff_activation_links_channel_check;
--   ALTER TABLE staff_activation_links ADD CONSTRAINT staff_activation_links_channel_check
--     CHECK (channel IN ('whatsapp'));
-- Rollback hanya aman selama belum ada baris ber-channel 'email' yang masih hidup; bila ada,
-- cabut dulu: UPDATE staff_activation_links SET revoked_at = now(), revoked_reason = 'rollback'
--   WHERE channel = 'email' AND consumed_at IS NULL AND revoked_at IS NULL;

ALTER TABLE staff_activation_links
  DROP CONSTRAINT IF EXISTS staff_activation_links_channel_check;

ALTER TABLE staff_activation_links
  ADD CONSTRAINT staff_activation_links_channel_check
  CHECK (channel IN ('whatsapp', 'email'));

-- Urutannya disengaja: indeks per saluran dibuat lebih dulu, baru indeks lama dibuang, sehingga
-- tidak pernah ada jeda tanpa penjagaan "satu tautan hidup per saluran".
CREATE UNIQUE INDEX IF NOT EXISTS staff_activation_links_live_channel_idx
  ON staff_activation_links (identity_issuer, identity_subject, channel)
  WHERE consumed_at IS NULL AND revoked_at IS NULL;

DROP INDEX IF EXISTS staff_activation_links_live_idx;
