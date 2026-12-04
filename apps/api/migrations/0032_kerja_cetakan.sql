-- KERJA-IMPL-002 §4.2, §6 (D-13, D-14): cetakan — one entity for "tugas berulang" (jadwal terisi)
-- and "paket tugas" (jadwal kosong). Additive only: six new tables, no existing table is altered.
--
-- A cetakan lives in a room and carries one to twenty baku cards; each card carries its target
-- board and column, default assignees, labels, checklists, and day offsets counted from the
-- "tanggal jalan" (§6.2). kerja_cetakan_jalan is both the run history and the idempotency key
-- (§6.3): `periode` is the period date (YYYY-MM-DD) of a scheduled run, or `manual:<uuid>` when a
-- paket tugas is run with the button.
--
-- `jadwal` (jsonb) is NULL for a paket tugas, otherwise
--   {"jenis": "harian" | "mingguan" | "bulanan" | "tahunan", "hari"?: 1-7, "tanggal"?: 1-31,
--    "bulan"?: 1-12, "sejak": "YYYY-MM-DD"}
-- where `sejak` is written by the server whenever the schedule is set or the cetakan is switched
-- on again: a period dated before it is never born, so a new or re-activated cetakan does not
-- create cards that are already overdue.
--
-- There is no hard delete (KERJA-001 §7.3): a cetakan is switched off with `aktif = false`.
--
-- Recovery plan (AGENTS.md §11): dump sq_hub_production before migrating; this file runs in one
-- transaction (migrate.ts), so a failure leaves the database unchanged. The previous SQ Hub
-- release does not read these tables, so an application rollback needs no data change.
--
-- Rollback (only while no cetakan has been created):
--   DROP TABLE kerja_cetakan_jalan, kerja_cetakan_ceklis, kerja_cetakan_kartu_label,
--     kerja_cetakan_kartu_orang, kerja_cetakan_kartu, kerja_cetakan;

CREATE TABLE IF NOT EXISTS kerja_cetakan (
  id uuid PRIMARY KEY,
  ruang_id uuid NOT NULL REFERENCES kerja_ruang (id),
  nama text NOT NULL CHECK (length(trim(nama)) BETWEEN 1 AND 120),
  jadwal jsonb NULL CHECK (jadwal IS NULL OR (
    jsonb_typeof(jadwal) = 'object'
    AND jadwal->>'jenis' IN ('harian', 'mingguan', 'bulanan', 'tahunan')
    AND jadwal->>'sejak' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
  )),
  lahir_h_minus integer NOT NULL DEFAULT 0 CHECK (lahir_h_minus BETWEEN 0 AND 60),
  aktif boolean NOT NULL DEFAULT true,
  terakhir_jalan_pada timestamptz NULL,
  dibuat_oleh text NOT NULL CHECK (length(trim(dibuat_oleh)) BETWEEN 1 AND 300),
  dibuat_pada timestamptz NOT NULL DEFAULT now(),
  diperbarui_pada timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS kerja_cetakan_ruang_idx ON kerja_cetakan (ruang_id, aktif);
-- The daily job reads only the scheduled, active ones.
CREATE INDEX IF NOT EXISTS kerja_cetakan_berjadwal_idx ON kerja_cetakan (ruang_id) WHERE jadwal IS NOT NULL AND aktif;

CREATE TABLE IF NOT EXISTS kerja_cetakan_kartu (
  id uuid PRIMARY KEY,
  cetakan_id uuid NOT NULL REFERENCES kerja_cetakan (id),
  urutan integer NOT NULL CHECK (urutan >= 0),
  papan_id uuid NOT NULL REFERENCES kerja_papan (id),
  kolom_id uuid NOT NULL REFERENCES kerja_kolom (id),
  judul text NOT NULL CHECK (length(trim(judul)) BETWEEN 1 AND 200),
  uraian text NOT NULL DEFAULT '' CHECK (length(uraian) <= 40000),
  uraian_teks text NOT NULL DEFAULT '' CHECK (length(uraian_teks) <= 20000),
  tenggat_offset_hari integer NULL CHECK (tenggat_offset_hari IS NULL OR tenggat_offset_hari BETWEEN -365 AND 365),
  mulai_offset_hari integer NULL CHECK (mulai_offset_hari IS NULL OR mulai_offset_hari BETWEEN -365 AND 365),
  CHECK (mulai_offset_hari IS NULL OR tenggat_offset_hari IS NULL OR mulai_offset_hari <= tenggat_offset_hari)
);

CREATE INDEX IF NOT EXISTS kerja_cetakan_kartu_cetakan_idx ON kerja_cetakan_kartu (cetakan_id, urutan);

CREATE TABLE IF NOT EXISTS kerja_cetakan_kartu_orang (
  cetakan_kartu_id uuid NOT NULL REFERENCES kerja_cetakan_kartu (id) ON DELETE CASCADE,
  person_id text NOT NULL CHECK (person_id ~ '^hcis:employee:[0-9a-f-]{36}$'),
  PRIMARY KEY (cetakan_kartu_id, person_id)
);

CREATE TABLE IF NOT EXISTS kerja_cetakan_kartu_label (
  cetakan_kartu_id uuid NOT NULL REFERENCES kerja_cetakan_kartu (id) ON DELETE CASCADE,
  label_id uuid NOT NULL REFERENCES kerja_label (id),
  PRIMARY KEY (cetakan_kartu_id, label_id)
);

CREATE TABLE IF NOT EXISTS kerja_cetakan_ceklis (
  id uuid PRIMARY KEY,
  cetakan_kartu_id uuid NOT NULL REFERENCES kerja_cetakan_kartu (id) ON DELETE CASCADE,
  urutan integer NOT NULL CHECK (urutan >= 0),
  nama text NOT NULL CHECK (length(trim(nama)) BETWEEN 1 AND 120),
  -- [{"nama": text, "offset_hari": integer | null}], validated by the API (cetakan.ts).
  butir jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(butir) = 'array')
);

CREATE INDEX IF NOT EXISTS kerja_cetakan_ceklis_kartu_idx ON kerja_cetakan_ceklis (cetakan_kartu_id, urutan);

CREATE TABLE IF NOT EXISTS kerja_cetakan_jalan (
  id bigserial PRIMARY KEY,
  cetakan_id uuid NOT NULL REFERENCES kerja_cetakan (id),
  dijalankan_pada timestamptz NOT NULL DEFAULT now(),
  oleh text NOT NULL CHECK (length(trim(oleh)) BETWEEN 1 AND 300),
  periode text NOT NULL CHECK (periode ~ '^([0-9]{4}-[0-9]{2}-[0-9]{2}|manual:[0-9a-f-]{36})$'),
  kartu_dibuat integer NOT NULL DEFAULT 0 CHECK (kartu_dibuat >= 0),
  -- §6.3 idempotency: the daily job running twice on one date never bears the same period twice.
  UNIQUE (cetakan_id, periode)
);

CREATE INDEX IF NOT EXISTS kerja_cetakan_jalan_cetakan_idx ON kerja_cetakan_jalan (cetakan_id, dijalankan_pada DESC);
