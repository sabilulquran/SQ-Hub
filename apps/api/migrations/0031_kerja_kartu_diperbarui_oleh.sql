-- KERJA-IMPL-002 §4.1: record who last changed a card, so a bulk action (§8, massal.ts) can show
-- the last actor without reading kerja_riwayat row by row.
--
-- Scope: this migration carries only the kerja_kartu change that the "aksi massal" item needs. The
-- rest of the R2 schema (§4.2 new tables) lands in its own per-feature migration alongside the code
-- that uses it; the migrate runner locks an applied file by checksum, so one migration per feature
-- keeps parallel R2 work from colliding in a shared file.
--
-- Additive only, nullable: existing rows stay NULL (no last-known bulk actor), and the previous SQL
-- Hub release ignores the column, so an application rollback keeps working with no data change.
--
-- Recovery plan (AGENTS.md §11): dump sq_hub_production before migrating; this file runs in one
-- transaction (migrate.ts), so a failure leaves the database unchanged.
--
-- Rollback:
--   ALTER TABLE kerja_kartu DROP COLUMN diperbarui_oleh;

ALTER TABLE kerja_kartu
  ADD COLUMN IF NOT EXISTS diperbarui_oleh text NULL;
