-- KERJA-IMPL-002 §4.2, §19 (D-19): pengumuman ruang and penanda terbaca. Additive only: two new
-- tables, no existing table is altered.
--
-- kerja_pengumuman is a room's broadcast to its members. It is written by the penanggung jawab
-- through the shared composer and stored already sanitized (`isi`), with a plain-text copy
-- (`isi_teks`). There is no edit and no delete in R2 (§19.1): a correction is a new pengumuman.
-- `kirim_wa` stays false until the Kirim SQ item of R2 (§7) is built; the API does not accept it
-- yet.
--
-- kerja_terbaca records who opened a card or a pengumuman, once: `pada` is the first time and is
-- never updated (§19.2). It is polymorphic, so `objek_id` carries no foreign key; the code only
-- ever inserts an id it has just resolved to a room the reader belongs to.
--
-- Recovery plan (AGENTS.md §11): dump sq_hub_production before migrating; this file runs in one
-- transaction (migrate.ts), so a failure leaves the database unchanged. The previous SQ Hub
-- release does not read these tables, so an application rollback needs no data change.
--
-- Rollback (only while no pengumuman has been written; read markers carry no content):
--   DROP TABLE kerja_terbaca, kerja_pengumuman;

CREATE TABLE IF NOT EXISTS kerja_pengumuman (
  id uuid PRIMARY KEY,
  ruang_id uuid NOT NULL REFERENCES kerja_ruang (id),
  penulis text NOT NULL CHECK (length(trim(penulis)) BETWEEN 1 AND 300),
  isi text NOT NULL CHECK (length(isi) BETWEEN 1 AND 20000),
  isi_teks text NOT NULL CHECK (length(isi_teks) <= 10000),
  kirim_wa boolean NOT NULL DEFAULT false,
  dibuat_pada timestamptz NOT NULL DEFAULT now()
);

-- The list is newest first and paged by (dibuat_pada, id).
CREATE INDEX IF NOT EXISTS kerja_pengumuman_ruang_idx ON kerja_pengumuman (ruang_id, dibuat_pada DESC, id DESC);

CREATE TABLE IF NOT EXISTS kerja_terbaca (
  jenis_objek text NOT NULL CHECK (jenis_objek IN ('kartu', 'pengumuman')),
  objek_id uuid NOT NULL,
  person_id text NOT NULL CHECK (person_id ~ '^hcis:employee:[0-9a-f-]{36}$'),
  pada timestamptz NOT NULL DEFAULT now(),
  -- One row per reader and object: opening again changes nothing.
  PRIMARY KEY (jenis_objek, objek_id, person_id)
);

REVOKE ALL ON kerja_pengumuman, kerja_terbaca FROM PUBLIC;
