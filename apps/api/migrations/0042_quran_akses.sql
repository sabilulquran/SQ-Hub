-- QURAN-IMPL-001 §6: the three tables slice Q1 needs — who may administer Al-Qur'an, the
-- pipeline's own state, and the audit trail. Reader data (quran_readers, quran_marks,
-- quran_bookmarks, quran_daily_scores) arrives in 0043, the scoreboard in 0044.
--
-- Recovery: every table here is new and empty at deploy. Rolling back means
--   DROP TABLE IF EXISTS quran_audit, quran_status, quran_admins;
-- which loses only the administrator grants, re-creatable with `npm run quran:admin -- grant`.

CREATE TABLE IF NOT EXISTS quran_admins (
  id uuid PRIMARY KEY,
  identity_issuer text NOT NULL,
  identity_subject text NOT NULL,
  granted_by text NOT NULL,
  alasan text NOT NULL CHECK (length(trim(alasan)) BETWEEN 1 AND 500),
  granted_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS quran_admins_aktif_idx
  ON quran_admins (identity_issuer, identity_subject) WHERE revoked_at IS NULL;

-- Pipeline state, one row per key (QURAN-IMPL-001 §5.4 and §5.5): `edisi` holds the live edition
-- version, `sinkron` holds last_synced_at and the consecutive-failure count that §5.5 turns into
-- `503 content_stale`. No Qur'an content lives here — only bookkeeping about it.
CREATE TABLE IF NOT EXISTS quran_status (
  kunci text PRIMARY KEY CHECK (kunci ~ '^[a-z][a-z0-9_]{0,40}$'),
  nilai jsonb NOT NULL DEFAULT '{}',
  diperbarui_pada timestamptz NOT NULL DEFAULT now()
);

-- QURAN-IMPL-001 §10: administrator actions, content swaps, and (from Q9) every machine read of
-- the internal scoreboard. Never an ayah key, a page number, or a reading time: those are a
-- person's reading record, and §10 keeps them out of the audit trail as well as out of the log.
CREATE TABLE IF NOT EXISTS quran_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  aktor text NOT NULL,
  aksi text NOT NULL,
  objek_jenis text NOT NULL,
  objek_ref text NOT NULL,
  alasan text NOT NULL DEFAULT '',
  metadata jsonb NOT NULL DEFAULT '{}',
  pada timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS quran_audit_pada_idx ON quran_audit (pada DESC);
