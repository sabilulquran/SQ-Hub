-- KERJA-IMPL-006 tahap C: program indicators with baseline, target and actual values per period.
--
-- What the database itself enforces (§5.1):
--   * values are append-only: a correction is a new row for the same kind and period, and the
--     latest recorded row applies; UPDATE and DELETE are refused by a trigger;
--   * `periode` is the first day of a period of the indicator's `periode_jenis` (1 January, April,
--     July or October for triwulan; 1 January or July for semester; 1 January for tahun);
--   * an indicator's `periode_jenis` cannot change once it has values, so old values stay aligned.
--
-- Recovery plan (AGENTS.md §11): dump sq_hub_production before migrating; this file runs in one
-- transaction (migrate.ts), so a failure leaves the database unchanged. Additive only: no existing
-- table, column or row is touched. The previous SQ Hub release does not read the new tables, so an
-- application rollback needs no data change.
--
-- Rollback (loses every indicator and value; program history rows that mention them stay):
--   DROP TABLE kerja_indikator_nilai, kerja_indikator;
--   DROP FUNCTION IF EXISTS kerja_indikator_nilai_beku(), kerja_indikator_periode_tetap();
--   DELETE FROM schema_migrations WHERE filename = '0040_kerja_indikator.sql';

CREATE TABLE IF NOT EXISTS kerja_indikator (
  id uuid PRIMARY KEY,
  program_id uuid NOT NULL REFERENCES kerja_program (id),
  nama text NOT NULL CHECK (length(btrim(nama)) BETWEEN 1 AND 160),
  satuan text NOT NULL CHECK (length(btrim(satuan)) BETWEEN 1 AND 30),
  periode_jenis text NOT NULL CHECK (periode_jenis IN ('bulan', 'triwulan', 'semester', 'tahun')),
  arah text NOT NULL CHECK (arah IN ('naik', 'turun')),
  urutan integer NOT NULL CHECK (urutan >= 0),
  aktif boolean NOT NULL DEFAULT true,
  dibuat_oleh text NOT NULL CHECK (length(btrim(dibuat_oleh)) BETWEEN 1 AND 300),
  dibuat_pada timestamptz NOT NULL DEFAULT now(),
  diperbarui_oleh text NOT NULL CHECK (length(btrim(diperbarui_oleh)) BETWEEN 1 AND 300),
  diperbarui_pada timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS kerja_indikator_program_idx ON kerja_indikator (program_id, urutan);

CREATE TABLE IF NOT EXISTS kerja_indikator_nilai (
  id bigserial PRIMARY KEY,
  indikator_id uuid NOT NULL REFERENCES kerja_indikator (id),
  jenis text NOT NULL CHECK (jenis IN ('baseline', 'target', 'aktual')),
  periode date NOT NULL CHECK (periode BETWEEN DATE '2000-01-01' AND DATE '2100-12-01'),
  nilai numeric(18, 4) NOT NULL CHECK (abs(nilai) <= 1000000000000),
  catatan text NOT NULL DEFAULT '' CHECK (length(catatan) <= 500),
  dicatat_oleh text NOT NULL CHECK (length(btrim(dicatat_oleh)) BETWEEN 1 AND 300),
  dicatat_pada timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS kerja_indikator_nilai_idx ON kerja_indikator_nilai (indikator_id, jenis, periode, id DESC);

-- §5.1: append-only, and every period starts where its kind starts.
CREATE OR REPLACE FUNCTION kerja_indikator_nilai_beku() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  jenis_periode text;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'kerja_indikator_nilai is append-only' USING ERRCODE = '55000';
  END IF;
  SELECT periode_jenis INTO jenis_periode FROM kerja_indikator WHERE id = NEW.indikator_id FOR SHARE;
  IF extract(day FROM NEW.periode) <> 1
     OR (jenis_periode = 'triwulan' AND extract(month FROM NEW.periode)::integer NOT IN (1, 4, 7, 10))
     OR (jenis_periode = 'semester' AND extract(month FROM NEW.periode)::integer NOT IN (1, 7))
     OR (jenis_periode = 'tahun' AND extract(month FROM NEW.periode)::integer <> 1) THEN
    RAISE EXCEPTION 'periode % is not the start of a % period', NEW.periode, jenis_periode USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS kerja_indikator_nilai_beku ON kerja_indikator_nilai;
CREATE TRIGGER kerja_indikator_nilai_beku BEFORE INSERT OR UPDATE OR DELETE ON kerja_indikator_nilai
  FOR EACH ROW EXECUTE FUNCTION kerja_indikator_nilai_beku();

CREATE OR REPLACE FUNCTION kerja_indikator_periode_tetap() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.periode_jenis IS DISTINCT FROM OLD.periode_jenis
     AND EXISTS (SELECT 1 FROM kerja_indikator_nilai WHERE indikator_id = OLD.id) THEN
    RAISE EXCEPTION 'indicator % already has values; its period kind is fixed', OLD.id USING ERRCODE = '23514';
  END IF;
  IF NEW.program_id IS DISTINCT FROM OLD.program_id THEN
    RAISE EXCEPTION 'indicator % cannot move to another program', OLD.id USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS kerja_indikator_periode_tetap ON kerja_indikator;
CREATE TRIGGER kerja_indikator_periode_tetap BEFORE UPDATE ON kerja_indikator
  FOR EACH ROW EXECUTE FUNCTION kerja_indikator_periode_tetap();

REVOKE ALL ON kerja_indikator, kerja_indikator_nilai FROM PUBLIC;
