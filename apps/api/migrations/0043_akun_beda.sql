-- HUB-IMPL-025 / ADR-0019 D4: an application opened from another one with `akun=<fingerprint>`
-- must not become a different account without the person choosing it.
--
-- 1. The fingerprint the person arrived with is carried across the OIDC redirect, so the callback
--    can hold Keycloak's answer against it. It is persisted column by column like every other
--    transaction field: a field without a column is silently dropped (see 0029).
-- 2. `hub_account_notes` holds the short-lived note behind the "Akun berbeda" screen, and the
--    continuation after the person chooses to sign the other account out of Akun SQ. It never
--    holds a token, a `sub` of the other account, a NIP or an email address.
--
-- Rollback:
--   DROP TABLE IF EXISTS hub_account_notes;
--   ALTER TABLE hub_oidc_transactions
--     DROP CONSTRAINT IF EXISTS hub_oidc_transactions_expected_fingerprint_check,
--     DROP COLUMN IF EXISTS expected_fingerprint;
ALTER TABLE hub_oidc_transactions
  ADD COLUMN IF NOT EXISTS expected_fingerprint text NULL;

ALTER TABLE hub_oidc_transactions
  DROP CONSTRAINT IF EXISTS hub_oidc_transactions_expected_fingerprint_check;

ALTER TABLE hub_oidc_transactions
  ADD CONSTRAINT hub_oidc_transactions_expected_fingerprint_check CHECK (
    expected_fingerprint IS NULL OR expected_fingerprint ~ '^[A-Za-z0-9_-]{22}$'
  );

CREATE TABLE IF NOT EXISTS hub_account_notes (
  token_hash text PRIMARY KEY,
  cookie_name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('sso', 'sesi-lokal', 'lanjut')),
  requested_fingerprint text NOT NULL CHECK (requested_fingerprint ~ '^[A-Za-z0-9_-]{22}$'),
  available_fingerprint text NULL CHECK (available_fingerprint IS NULL OR available_fingerprint ~ '^[A-Za-z0-9_-]{22}$'),
  available_name text NULL CHECK (available_name IS NULL OR length(available_name) <= 200),
  available_username_masked text NULL CHECK (available_username_masked IS NULL OR length(available_username_masked) <= 40),
  return_path text NOT NULL CHECK (return_path IN ('/', '/account')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS hub_account_notes_expiry_idx ON hub_account_notes (expires_at);
