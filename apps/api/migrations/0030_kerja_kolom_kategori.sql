-- KERJA-IMPL-002 §4.1, §4.3, §4.4: give every board column a category.
--
-- Scope: this migration carries only the kerja_kolom change that the "kategori kolom" item needs.
-- The rest of the R2 schema (§4.2 new tables, kerja_kartu.diperbarui_oleh) lands in its own
-- per-feature migration alongside the code that uses it; the migrate runner locks an applied file
-- by checksum, so one migration per feature keeps parallel R2 work from colliding in a shared file.
--
-- Additive only: no column is dropped. `menandai_selesai` is KEPT (§4.4) because the R2 build reads
-- `kategori` but writes BOTH columns for one release, so a rollback to the previous build still has
-- a working "Selesai" column. The follow-up migration drops `menandai_selesai` once R2 is stable.
--
-- Recovery plan (AGENTS.md §11): dump sq_hub_production before migrating; this file runs in one
-- transaction (migrate.ts), so a failure leaves the database unchanged. Application rollback returns
-- to the previous SQ Hub release, which ignores `kategori` and still reads `menandai_selesai`.
--
-- Rollback (only before the follow-up migration drops menandai_selesai):
--   ALTER TABLE kerja_kolom
--     DROP CONSTRAINT kerja_kolom_kategori_check,
--     DROP COLUMN kategori,
--     DROP COLUMN kategori_ditinjau;

ALTER TABLE kerja_kolom
  ADD COLUMN IF NOT EXISTS kategori text NOT NULL DEFAULT 'akan',
  ADD COLUMN IF NOT EXISTS kategori_ditinjau boolean NOT NULL DEFAULT false;

ALTER TABLE kerja_kolom
  DROP CONSTRAINT IF EXISTS kerja_kolom_kategori_check;

ALTER TABLE kerja_kolom
  ADD CONSTRAINT kerja_kolom_kategori_check
    CHECK (kategori IN ('akan', 'dikerjakan', 'selesai', 'batal'));

-- §4.3 backfill. The mapping is deliberately narrow; the default 'akan' catches everything else.
-- A column that marked a card done becomes 'selesai'; the system's default middle column becomes
-- 'dikerjakan'. The penanggung jawab fixes the rest in Pengaturan ruang -> Kolom, where a bar shows
-- until every column of the room has been reviewed once (kategori_ditinjau). Existing rows start
-- unreviewed (DEFAULT false) so the bar appears for every room after the upgrade.
UPDATE kerja_kolom SET kategori = 'selesai' WHERE menandai_selesai = true;
UPDATE kerja_kolom SET kategori = 'dikerjakan' WHERE menandai_selesai = false AND nama = 'Sedang dikerjakan';
