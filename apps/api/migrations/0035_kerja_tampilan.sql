-- KERJA-IMPL-002 §4.2, §21 (D-16): tampilan tersimpan, a named filter a person keeps for Tugas Saya
-- or for one room. Additive only: one new table, no existing table is altered.
--
-- A tampilan belongs to a person, never to a room, and holds the filter, never its result: no card
-- id, no card text. Every read and write selects on `person_id`, so the table opens no way to read
-- across rooms (§4.2). `penyaring` is validated by the code against the filters the screen offers
-- (§21.2); the database only insists that it is an object.
--
-- `lingkup = 'ruang'` carries the room; `lingkup = 'tugas-saya'` carries none. A name is used once
-- per person and place, whatever its capitals. `urutan` is the person's own order, 0 first.
--
-- Recovery plan (AGENTS.md §11): dump sq_hub_production before migrating; this file runs in one
-- transaction (migrate.ts), so a failure leaves the database unchanged. The previous SQ Hub
-- release does not read this table, so an application rollback needs no data change.
--
-- Rollback (a tampilan carries no content of its own; people would rebuild their filters by hand):
--   DROP TABLE kerja_tampilan;

CREATE TABLE IF NOT EXISTS kerja_tampilan (
  id uuid PRIMARY KEY,
  person_id text NOT NULL CHECK (person_id ~ '^hcis:employee:[0-9a-f-]{36}$'),
  lingkup text NOT NULL CHECK (lingkup IN ('tugas-saya', 'ruang')),
  ruang_id uuid REFERENCES kerja_ruang (id),
  nama text NOT NULL CHECK (length(trim(nama)) BETWEEN 1 AND 60),
  penyaring jsonb NOT NULL CHECK (jsonb_typeof(penyaring) = 'object'),
  urutan integer NOT NULL CHECK (urutan >= 0),
  dibuat_pada timestamptz NOT NULL DEFAULT now(),
  diperbarui_pada timestamptz NOT NULL DEFAULT now(),
  CHECK ((lingkup = 'ruang') = (ruang_id IS NOT NULL))
);

-- One name per person and place, whatever its capitals or its surrounding spaces, enforced by the
-- database itself and not only by the code. `NULLS NOT DISTINCT` (PostgreSQL 15+) makes the rule
-- hold for Tugas Saya too, where `ruang_id` is null. Plain columns, so the list query
-- (`person_id`, `lingkup`, `ruang_id`) reads through this index.
CREATE UNIQUE INDEX IF NOT EXISTS kerja_tampilan_nama_idx
  ON kerja_tampilan (person_id, lingkup, ruang_id, lower(btrim(nama))) NULLS NOT DISTINCT;

REVOKE ALL ON kerja_tampilan FROM PUBLIC;
