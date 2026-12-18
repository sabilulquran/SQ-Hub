-- HUB-IMPL-025 / ADR-0019 revisi 3 (SQ-GATE): satu peramban, satu akun.
--
-- Sesi aplikasi harus bisa menjawab satu pertanyaan: "sesi SSO mana yang melahirkanmu?" Jawabannya
-- adalah klaim `sid` ID token — pengenal sesi SSO Keycloak, acak dan berganti tiap sesi SSO baru.
-- Tanpa kolom ini aturan §4.3 tidak bisa ditegakkan sama sekali, dan back-channel logout tidak
-- punya apa pun untuk dicocokkan: token logout hanya menyebut `sid`.
--
-- `oidc_sid` sengaja NULL-able. Baris yang sudah ada saat rilis tidak punya `sid`, dan §4.3
-- memperlakukannya sebagai "perlu diperiksa" (401 GERBANG_PERLU_DIPERIKSA) — tidak dicabut,
-- hanya tidak dipakai sampai satu pemeriksaan senyap menggantinya.
--
-- Indeks parsialnya melayani satu pertanyaan saja: "sesi mana yang masih hidup dengan sid ini?"
-- Itu jalur penerima back-channel logout, yang harus cepat dan tidak boleh memindai tabel.
--
-- `silent` di hub_oidc_transactions membawa tanda "ini pemeriksaan senyap" melewati pengalihan ke
-- Keycloak. Transaksi disimpan kolom per kolom, jadi tanda yang tidak punya kolom akan hilang di
-- tengah jalan — persis kesalahan yang diperbaiki migrasi 0029 untuk step-up.
--
-- Rollback:
--   DROP INDEX IF EXISTS hub_sessions_oidc_sid_active_idx;
--   ALTER TABLE hub_sessions DROP COLUMN IF EXISTS oidc_sid;
--   ALTER TABLE hub_oidc_transactions DROP COLUMN IF EXISTS silent;
-- Keduanya aditif, jadi rollback aplikasi saja sudah aman: kolomnya tinggal tidak terpakai.
ALTER TABLE hub_sessions ADD COLUMN IF NOT EXISTS oidc_sid text NULL;

CREATE INDEX IF NOT EXISTS hub_sessions_oidc_sid_active_idx
  ON hub_sessions (oidc_sid)
  WHERE revoked_at IS NULL AND oidc_sid IS NOT NULL;

ALTER TABLE hub_oidc_transactions
  ADD COLUMN IF NOT EXISTS silent boolean NOT NULL DEFAULT false;
