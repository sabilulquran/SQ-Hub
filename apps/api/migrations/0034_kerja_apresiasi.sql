-- KERJA-IMPL-002 §4.2, §20 (D-20): apresiasi, recognition from one person to another on a card, a
-- comment, an attachment or a pengumuman (KERJA-001 §12.1). Additive only: one new table, no
-- existing table is altered.
--
-- One giver gives at most once per object. The row names the receiver explicitly, so this is
-- "A thanked B for this", not a like counter: a card with two penanggung jawab yields two rows for
-- one giver, one per receiver. The receivers are those of the moment of giving and are not
-- rewritten when the card changes hands later (§20.2).
--
-- `jenis_fitur` is the feature the object lives in (papan, berkas, pengumuman), so that a later
-- feature (check-in) adds a value instead of a table.
--
-- The table is polymorphic, so `objek_id` carries no foreign key; the code only ever inserts an id
-- it has just resolved to a room the giver may work in.
--
-- Recovery plan (AGENTS.md §11): dump sq_hub_production before migrating; this file runs in one
-- transaction (migrate.ts), so a failure leaves the database unchanged. The previous SQ Hub
-- release does not read this table, so an application rollback needs no data change.
--
-- Rollback (apresiasi carry no content of their own):
--   DROP TABLE kerja_apresiasi;

CREATE TABLE IF NOT EXISTS kerja_apresiasi (
  jenis_objek text NOT NULL CHECK (jenis_objek IN ('kartu', 'komentar', 'lampiran', 'pengumuman')),
  objek_id uuid NOT NULL,
  pemberi text NOT NULL CHECK (pemberi ~ '^hcis:employee:[0-9a-f-]{36}$'),
  penerima text NOT NULL CHECK (penerima ~ '^hcis:employee:[0-9a-f-]{36}$'),
  jenis_fitur text NOT NULL CHECK (jenis_fitur IN ('papan', 'berkas', 'pengumuman')),
  pada timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (jenis_objek, objek_id, pemberi, penerima),
  -- Recognition goes to someone else.
  CHECK (pemberi <> penerima)
);

-- "What has this person been thanked for", newest first.
CREATE INDEX IF NOT EXISTS kerja_apresiasi_penerima_idx ON kerja_apresiasi (penerima, pada DESC);

REVOKE ALL ON kerja_apresiasi FROM PUBLIC;
