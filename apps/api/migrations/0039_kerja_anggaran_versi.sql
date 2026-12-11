-- KERJA-IMPL-006 tahap B: budget versions. "Ajukan" freezes the program's worksheet (0038) into a
-- numbered version; the snapshot of candidate approvers is stored with the Directory version it was
-- resolved from (AGENTS.md §6), and the decision is checked against that snapshot only.
--
-- What the database itself enforces (§4.1):
--   * at most one `diajukan` version per program (partial unique index);
--   * a version is inserted only as `diajukan`; its frozen columns never change, and an update
--     must move its status away from `diajukan`, once;
--   * only a candidate in the snapshot decides, and never the submitter (CHECKs);
--   * versions and their lines are never deleted; lines are never updated, and lines can only be
--     added in the transaction that created their (still pending) version;
--   * each line carries the four ADR-0017 dimensions, Program and Unit equal to its version's
--     through a composite foreign key, and `jumlah` equals volume x harga.
--
-- Recovery plan (AGENTS.md §11): dump sq_hub_production before migrating; this file runs in one
-- transaction (migrate.ts), so a failure leaves the database unchanged. Additive only: no existing
-- table, column or row is touched. The previous SQ Hub release does not read the new tables, so an
-- application rollback needs no data change.
--
-- Rollback (loses every submitted and approved version). The schema_migrations row goes too, so
-- a later redeploy applies this file again instead of skipping it (then `/context` would fail):
--   DROP TABLE IF EXISTS kerja_anggaran_versi_baris, kerja_anggaran_versi;
--   DROP FUNCTION IF EXISTS kerja_anggaran_versi_beku(), kerja_anggaran_versi_baris_beku();
--   DELETE FROM schema_migrations WHERE filename = '0039_kerja_anggaran_versi.sql';

CREATE TABLE IF NOT EXISTS kerja_anggaran_versi (
  id uuid PRIMARY KEY,
  program_id uuid NOT NULL,
  program_kode text NOT NULL,
  unit_id text NOT NULL,
  nomor integer NOT NULL CHECK (nomor BETWEEN 1 AND 9999),
  status text NOT NULL DEFAULT 'diajukan' CHECK (status IN ('diajukan', 'disetujui', 'ditolak', 'ditarik')),
  total bigint NOT NULL CHECK (total BETWEEN 0 AND 1000000000000000),
  catatan text NOT NULL DEFAULT '' CHECK (length(catatan) <= 2000),
  diajukan_oleh text NOT NULL CHECK (length(btrim(diajukan_oleh)) BETWEEN 1 AND 300),
  diajukan_pada timestamptz NOT NULL DEFAULT now(),
  -- §4.2 (A-01): the resolved approvers, the rule that found them, and the Directory version used.
  penyetuju text[] NOT NULL CHECK (cardinality(penyetuju) BETWEEN 1 AND 50),
  penyetuju_dasar jsonb NOT NULL,
  directory_versi text NOT NULL CHECK (length(btrim(directory_versi)) BETWEEN 1 AND 200),
  -- ADR-0017 D6: the catalog revision the lines were coded against, frozen with them.
  katalog text NOT NULL CHECK (length(btrim(katalog)) BETWEEN 1 AND 40),
  diputus_oleh text NULL CHECK (diputus_oleh IS NULL OR length(btrim(diputus_oleh)) BETWEEN 1 AND 300),
  diputus_pada timestamptz NULL,
  alasan text NULL CHECK (alasan IS NULL OR length(alasan) <= 2000),
  UNIQUE (program_id, nomor),
  UNIQUE (id, program_kode, unit_id),
  FOREIGN KEY (program_id, program_kode, unit_id) REFERENCES kerja_program (id, kode, unit_id),
  CHECK ((status = 'diajukan') = (diputus_pada IS NULL AND diputus_oleh IS NULL)),
  CHECK (status <> 'ditolak' OR length(btrim(alasan)) >= 1),
  CHECK (status = 'ditolak' OR alasan IS NULL),
  -- Only a candidate in the snapshot decides, never the submitter; withdrawing is not deciding.
  CHECK (status IN ('diajukan', 'ditarik') OR (diputus_oleh <> diajukan_oleh AND diputus_oleh = ANY (penyetuju)))
);
CREATE UNIQUE INDEX IF NOT EXISTS kerja_anggaran_versi_satu_diajukan ON kerja_anggaran_versi (program_id) WHERE status = 'diajukan';
-- Serves `penyetuju @> ARRAY[person]` for the approver's queue and the /context count.
CREATE INDEX IF NOT EXISTS kerja_anggaran_versi_menunggu_idx ON kerja_anggaran_versi USING gin (penyetuju) WHERE status = 'diajukan';

CREATE TABLE IF NOT EXISTS kerja_anggaran_versi_baris (
  id bigserial PRIMARY KEY,
  versi_id uuid NOT NULL,
  program_kode text NOT NULL,
  unit_id text NOT NULL,
  -- The worksheet line it was copied from; no foreign key, the worksheet keeps changing.
  baris_id uuid NOT NULL,
  kegiatan_id uuid NOT NULL,
  kegiatan_nama text NOT NULL CHECK (length(btrim(kegiatan_nama)) BETWEEN 1 AND 160),
  kegiatan_urutan integer NOT NULL CHECK (kegiatan_urutan >= 0),
  uraian text NOT NULL CHECK (length(btrim(uraian)) BETWEEN 1 AND 300),
  pos text NOT NULL REFERENCES kerja_pos (kode),
  -- The Pos's external account code at submission, so an approved export never changes.
  akun_eksternal text NULL CHECK (akun_eksternal IS NULL OR length(btrim(akun_eksternal)) BETWEEN 1 AND 40),
  sumber_dana text NOT NULL REFERENCES kerja_sumber_dana (kode),
  volume numeric(12, 2) NOT NULL CHECK (volume > 0 AND volume <= 100000),
  satuan text NOT NULL CHECK (length(btrim(satuan)) BETWEEN 1 AND 30),
  harga_satuan bigint NOT NULL CHECK (harga_satuan BETWEEN 0 AND 10000000000),
  jumlah bigint NOT NULL,
  bulan date NULL CHECK (bulan IS NULL OR extract(day FROM bulan) = 1),
  urutan integer NOT NULL CHECK (urutan >= 0),
  CHECK (jumlah = round(volume * harga_satuan)::bigint),
  UNIQUE (versi_id, baris_id),
  FOREIGN KEY (versi_id, program_kode, unit_id) REFERENCES kerja_anggaran_versi (id, program_kode, unit_id)
);
CREATE INDEX IF NOT EXISTS kerja_anggaran_versi_baris_versi_idx ON kerja_anggaran_versi_baris (versi_id, kegiatan_urutan, urutan);

-- §4.1: a version is frozen. It starts as `diajukan`; the only update fills the decision columns
-- and moves the status away from `diajukan`, once.
CREATE OR REPLACE FUNCTION kerja_anggaran_versi_beku() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'kerja_anggaran_versi is append-only' USING ERRCODE = '55000';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'diajukan' THEN
      RAISE EXCEPTION 'a version is inserted as diajukan' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status <> 'diajukan' THEN
    RAISE EXCEPTION 'version % is already decided', OLD.id USING ERRCODE = '55000';
  END IF;
  IF NEW.status = 'diajukan' THEN
    RAISE EXCEPTION 'version % changes only by a decision or withdrawal', OLD.id USING ERRCODE = '55000';
  END IF;
  IF ROW(NEW.id, NEW.program_id, NEW.program_kode, NEW.unit_id, NEW.nomor, NEW.total, NEW.catatan, NEW.diajukan_oleh,
         NEW.diajukan_pada, NEW.penyetuju, NEW.penyetuju_dasar, NEW.directory_versi, NEW.katalog)
     IS DISTINCT FROM
     ROW(OLD.id, OLD.program_id, OLD.program_kode, OLD.unit_id, OLD.nomor, OLD.total, OLD.catatan, OLD.diajukan_oleh,
         OLD.diajukan_pada, OLD.penyetuju, OLD.penyetuju_dasar, OLD.directory_versi, OLD.katalog) THEN
    RAISE EXCEPTION 'version % is frozen', OLD.id USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS kerja_anggaran_versi_beku ON kerja_anggaran_versi;
CREATE TRIGGER kerja_anggaran_versi_beku BEFORE INSERT OR UPDATE OR DELETE ON kerja_anggaran_versi
  FOR EACH ROW EXECUTE FUNCTION kerja_anggaran_versi_beku();

-- Lines are never changed or removed, and are only written with their version: same transaction
-- (its `diajukan_pada` is this transaction's start) and still `diajukan`.
CREATE OR REPLACE FUNCTION kerja_anggaran_versi_baris_beku() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'kerja_anggaran_versi_baris is append-only' USING ERRCODE = '55000';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM kerja_anggaran_versi v
    WHERE v.id = NEW.versi_id AND v.status = 'diajukan' AND v.diajukan_pada = transaction_timestamp()
  ) THEN
    RAISE EXCEPTION 'lines of version % are frozen', NEW.versi_id USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS kerja_anggaran_versi_baris_beku ON kerja_anggaran_versi_baris;
CREATE TRIGGER kerja_anggaran_versi_baris_beku BEFORE INSERT OR UPDATE OR DELETE ON kerja_anggaran_versi_baris
  FOR EACH ROW EXECUTE FUNCTION kerja_anggaran_versi_baris_beku();

REVOKE ALL ON kerja_anggaran_versi, kerja_anggaran_versi_baris FROM PUBLIC;
