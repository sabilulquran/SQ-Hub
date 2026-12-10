-- KERJA-IMPL-005 (ADR-0016 D2–D4): paket tugas berperan. Additive only: four nullable columns,
-- no data rewritten, no existing column or constraint changed.
--
-- kerja_cetakan_kartu gains one role rule per baku card, resolved when the card is born:
--   penugasan_jenis  POSITION | UNIT | SUBJECT_MANAGER | SUBJECT  (ADR-0016 D3; PERSON stays in
--                    kerja_cetakan_kartu_orang, as before)
--   penugasan_ref    hcis:org-position:<uuid> for POSITION, hcis:org-node:<uuid> for UNIT, NULL
--                    otherwise — the Organization Directory identifiers (ADR-0007)
-- kerja_cetakan_jalan records what a run was anchored to:
--   tanggal_acuan    the date offsets were counted from (the activity date). NULL on rows written
--                    before this migration; for them the anchor was the run date (§6.2), and a
--                    scheduled run's anchor stays its period.
--   subjek           the person the run is about (hcis:employee:<uuid>), NULL when none.
--
-- Recovery plan (AGENTS.md §11): dump sq_hub_production before migrating; this file runs in one
-- transaction (migrate.ts), so a failure leaves the database unchanged. The previous SQ Hub release
-- does not read these columns and inserts without them, so an application rollback needs no data
-- change.
--
-- Rollback (loses only the role rules and anchors written since):
--   ALTER TABLE kerja_cetakan_jalan DROP COLUMN IF EXISTS subjek, DROP COLUMN IF EXISTS tanggal_acuan;
--   ALTER TABLE kerja_cetakan_kartu DROP CONSTRAINT IF EXISTS kerja_cetakan_kartu_penugasan_check,
--     DROP COLUMN IF EXISTS penugasan_ref, DROP COLUMN IF EXISTS penugasan_jenis;

ALTER TABLE kerja_cetakan_kartu
  ADD COLUMN IF NOT EXISTS penugasan_jenis text NULL,
  ADD COLUMN IF NOT EXISTS penugasan_ref text NULL;

ALTER TABLE kerja_cetakan_kartu DROP CONSTRAINT IF EXISTS kerja_cetakan_kartu_penugasan_check;
ALTER TABLE kerja_cetakan_kartu ADD CONSTRAINT kerja_cetakan_kartu_penugasan_check CHECK (
  (penugasan_jenis IS NULL AND penugasan_ref IS NULL)
  OR (penugasan_jenis = 'POSITION' AND penugasan_ref ~ '^hcis:org-position:[0-9a-f-]{36}$')
  OR (penugasan_jenis = 'UNIT' AND penugasan_ref ~ '^hcis:org-node:[0-9a-f-]{36}$')
  OR (penugasan_jenis IN ('SUBJECT_MANAGER', 'SUBJECT') AND penugasan_ref IS NULL)
);

ALTER TABLE kerja_cetakan_jalan
  ADD COLUMN IF NOT EXISTS tanggal_acuan date NULL,
  ADD COLUMN IF NOT EXISTS subjek text NULL CHECK (subjek IS NULL OR subjek ~ '^hcis:employee:[0-9a-f-]{36}$');
