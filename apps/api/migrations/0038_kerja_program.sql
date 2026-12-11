-- KERJA-IMPL-006 tahap A: program -> kegiatan -> baris anggaran rencana, with the four shared
-- dimensions of ADR-0017 (Unit, Sumber Dana, Program, Pos) on every budget line.
--
-- What the database itself enforces (ADR-0017 D4):
--   * `program_kode` and `unit_id` on a budget line equal its program's, through a composite
--     foreign key to kerja_program (id, kode, unit_id): the `tetap` rule. Its kegiatan belongs to
--     the same program, through a composite foreign key to kerja_kegiatan (id, program_id), so
--     neither side can be moved away from the other.
--   * `pos` and `sumber_dana` are required and must exist in the read-only catalog copies
--     (DIM-001): an unknown code is refused, never mapped. Inactive codes are refused by the code
--     on new and changed lines and stay valid on old ones (ADR-0017 D3).
--   * money is whole rupiah; `jumlah` is computed here, not typed.
-- kerja_anggaran_realisasi is the place for Keuangan's actuals (§3.6). Nothing writes it yet.
--
-- Recovery plan (AGENTS.md §11): dump sq_hub_production before migrating; this file runs in one
-- transaction (migrate.ts), so a failure leaves the database unchanged. The only change to an
-- existing object is a longer CHECK list on kerja_riwayat.aksi and one nullable column on
-- kerja_kartu; nothing is read, moved or dropped. The previous SQ Hub release does not read the
-- new tables or the new column, so an application rollback needs no data change.
--
-- Rollback (loses every program, kegiatan and budget line; cards keep everything else). The wider
-- kerja_riwayat CHECK stays: card history is kept forever (KERJA-IMPL-001 D-5) and the previous
-- release never writes 'ubah_kegiatan'. The schema_migrations row goes too, so a later redeploy
-- applies this file again instead of skipping it:
--   ALTER TABLE kerja_kartu DROP COLUMN IF EXISTS kegiatan_id;
--   DROP TABLE kerja_program_riwayat, kerja_anggaran_realisasi, kerja_anggaran_baris,
--     kerja_kegiatan, kerja_program, kerja_program_nomor, kerja_pos, kerja_sumber_dana;
--   DROP FUNCTION IF EXISTS kerja_anggaran_baris_bulan();
--   DELETE FROM schema_migrations WHERE filename = '0038_kerja_program.sql';

-- ---- read-only catalog copies (ADR-0017 D8, DIM-001 r0) ----

CREATE TABLE IF NOT EXISTS kerja_sumber_dana (
  kode text PRIMARY KEY CHECK (kode ~ '^[A-Z][A-Z0-9-]{1,19}$'),
  nama text NOT NULL CHECK (length(btrim(nama)) BETWEEN 1 AND 120),
  pembatasan text NOT NULL CHECK (pembatasan IN ('tanpa', 'dengan')),
  aktif boolean NOT NULL DEFAULT true,
  katalog text NOT NULL DEFAULT 'DIM-001 r0'
);

CREATE TABLE IF NOT EXISTS kerja_pos (
  kode text PRIMARY KEY CHECK (kode ~ '^[A-Z][A-Z0-9-]{1,19}$'),
  nama text NOT NULL CHECK (length(btrim(nama)) BETWEEN 1 AND 120),
  jenis text NOT NULL CHECK (jenis IN ('pendapatan', 'belanja')),
  akun_eksternal text NULL CHECK (akun_eksternal IS NULL OR length(btrim(akun_eksternal)) BETWEEN 1 AND 40),
  aktif boolean NOT NULL DEFAULT true,
  katalog text NOT NULL DEFAULT 'DIM-001 r0'
);

-- DIM-001 r0. A later catalog change is a new migration (DIM-001 §1), never an edit of this one.
INSERT INTO kerja_sumber_dana (kode, nama, pembatasan) VALUES
  ('UMUM', 'Dana umum yayasan', 'tanpa'),
  ('SPP', 'SPP murid', 'tanpa'),
  ('UANG-MASUK', 'Uang masuk murid baru', 'tanpa'),
  ('BOS', 'Bantuan operasional pemerintah (BOS / BOP)', 'dengan'),
  ('OTA', 'Dana orang tua asuh', 'dengan'),
  ('WAKAF', 'Wakaf', 'dengan'),
  ('INFAK-TERIKAT', 'Infak/sedekah untuk program donasi tertentu', 'dengan'),
  ('USAHA', 'Hasil divisi usaha', 'tanpa')
ON CONFLICT (kode) DO NOTHING;

INSERT INTO kerja_pos (kode, nama, jenis) VALUES
  ('PDP-PENDIDIKAN', 'Pendapatan pendidikan (SPP, uang masuk)', 'pendapatan'),
  ('PDP-DONASI', 'Pendapatan donasi', 'pendapatan'),
  ('PDP-PROGRAM', 'Pendapatan kegiatan (kontribusi peserta, penjualan)', 'pendapatan'),
  ('PDP-LAIN', 'Pendapatan lain-lain', 'pendapatan'),
  ('GAJI', 'Gaji dan tunjangan pegawai', 'belanja'),
  ('HONOR', 'Honor dan insentif kegiatan', 'belanja'),
  ('KONSUMSI', 'Konsumsi', 'belanja'),
  ('ATK', 'Alat tulis dan bahan habis pakai', 'belanja'),
  ('CETAK', 'Cetak dan publikasi', 'belanja'),
  ('TRANSPORT', 'Transportasi dan perjalanan', 'belanja'),
  ('SEWA', 'Sewa tempat dan peralatan', 'belanja'),
  ('JASA', 'Jasa pihak ketiga', 'belanja'),
  ('UTILITAS', 'Listrik, air, dan internet', 'belanja'),
  ('PEMELIHARAAN', 'Pemeliharaan dan perbaikan', 'belanja'),
  ('ASET', 'Belanja aset tetap', 'belanja'),
  ('BANTUAN', 'Bantuan dan penyaluran ke penerima manfaat', 'belanja'),
  ('LAIN', 'Belanja lain-lain', 'belanja')
ON CONFLICT (kode) DO NOTHING;

-- ---- program (ADR-0017: Kerja SQ owns the Program dimension) ----

-- §3.2: one row per year, locked while a code is taken, so two programs never share a code.
CREATE TABLE IF NOT EXISTS kerja_program_nomor (
  tahun integer PRIMARY KEY CHECK (tahun BETWEEN 2000 AND 2999),
  terakhir integer NOT NULL CHECK (terakhir BETWEEN 0 AND 999)
);

CREATE TABLE IF NOT EXISTS kerja_program (
  id uuid PRIMARY KEY,
  ruang_id uuid NOT NULL REFERENCES kerja_ruang (id),
  unit_id text NOT NULL CHECK (unit_id ~ '^hcis:org-node:[0-9a-f-]{36}$'),
  kode text NOT NULL UNIQUE CHECK (kode ~ '^PRG-[0-9]{4}-[0-9]{3}$'),
  tahun integer NOT NULL CHECK (tahun BETWEEN 2000 AND 2999),
  nama text NOT NULL CHECK (length(btrim(nama)) BETWEEN 1 AND 160),
  uraian text NOT NULL DEFAULT '' CHECK (length(uraian) <= 5000),
  mulai date NULL,
  selesai date NULL,
  status text NOT NULL DEFAULT 'aktif' CHECK (status IN ('aktif', 'selesai', 'batal')),
  dibuat_oleh text NOT NULL CHECK (length(btrim(dibuat_oleh)) BETWEEN 1 AND 300),
  dibuat_pada timestamptz NOT NULL DEFAULT now(),
  diperbarui_oleh text NOT NULL CHECK (length(btrim(diperbarui_oleh)) BETWEEN 1 AND 300),
  diperbarui_pada timestamptz NOT NULL DEFAULT now(),
  CHECK (substring(kode FROM 5 FOR 4)::integer = tahun),
  CHECK (selesai IS NULL OR mulai IS NULL OR selesai >= mulai),
  -- Target of the composite foreign keys that make Program and Unit `tetap` on child lines.
  UNIQUE (id, kode, unit_id)
);
CREATE INDEX IF NOT EXISTS kerja_program_ruang_idx ON kerja_program (ruang_id, tahun DESC, kode);

CREATE TABLE IF NOT EXISTS kerja_kegiatan (
  id uuid PRIMARY KEY,
  program_id uuid NOT NULL REFERENCES kerja_program (id),
  nama text NOT NULL CHECK (length(btrim(nama)) BETWEEN 1 AND 160),
  uraian text NOT NULL DEFAULT '' CHECK (length(uraian) <= 5000),
  mulai date NULL,
  selesai date NULL,
  urutan integer NOT NULL CHECK (urutan >= 0),
  dibuat_pada timestamptz NOT NULL DEFAULT now(),
  CHECK (selesai IS NULL OR mulai IS NULL OR selesai >= mulai),
  -- Target of the composite foreign key that keeps a line's kegiatan in the line's program.
  UNIQUE (id, program_id)
);
CREATE INDEX IF NOT EXISTS kerja_kegiatan_program_idx ON kerja_kegiatan (program_id, urutan);

-- ---- budget worksheet: the draft of tahap B ----

CREATE TABLE IF NOT EXISTS kerja_anggaran_baris (
  id uuid PRIMARY KEY,
  program_id uuid NOT NULL,
  program_kode text NOT NULL,
  unit_id text NOT NULL,
  kegiatan_id uuid NOT NULL,
  uraian text NOT NULL CHECK (length(btrim(uraian)) BETWEEN 1 AND 300),
  pos text NOT NULL REFERENCES kerja_pos (kode),
  sumber_dana text NOT NULL REFERENCES kerja_sumber_dana (kode),
  -- Bounds keep one line's `jumlah` (at most 10^15) inside JavaScript's exact integers (2^53).
  volume numeric(12, 2) NOT NULL CHECK (volume > 0 AND volume <= 100000),
  satuan text NOT NULL CHECK (length(btrim(satuan)) BETWEEN 1 AND 30),
  harga_satuan bigint NOT NULL CHECK (harga_satuan BETWEEN 0 AND 10000000000),
  jumlah bigint GENERATED ALWAYS AS (round(volume * harga_satuan)::bigint) STORED,
  bulan date NULL CHECK (bulan IS NULL OR extract(day FROM bulan) = 1),
  urutan integer NOT NULL CHECK (urutan >= 0),
  dibuat_oleh text NOT NULL CHECK (length(btrim(dibuat_oleh)) BETWEEN 1 AND 300),
  dibuat_pada timestamptz NOT NULL DEFAULT now(),
  diperbarui_oleh text NOT NULL CHECK (length(btrim(diperbarui_oleh)) BETWEEN 1 AND 300),
  diperbarui_pada timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (program_id, program_kode, unit_id) REFERENCES kerja_program (id, kode, unit_id),
  FOREIGN KEY (kegiatan_id, program_id) REFERENCES kerja_kegiatan (id, program_id)
);
CREATE INDEX IF NOT EXISTS kerja_anggaran_baris_program_idx ON kerja_anggaran_baris (program_id, kegiatan_id, urutan);

-- `bulan` lies inside the program's year. The year itself cannot change once lines exist: it is
-- part of the program code, which the composite foreign key above pins.
CREATE OR REPLACE FUNCTION kerja_anggaran_baris_bulan() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.bulan IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM kerja_program p WHERE p.id = NEW.program_id AND extract(year FROM NEW.bulan)::integer = p.tahun
  ) THEN
    RAISE EXCEPTION 'bulan % is outside the program year', NEW.bulan USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS kerja_anggaran_baris_bulan ON kerja_anggaran_baris;
CREATE TRIGGER kerja_anggaran_baris_bulan BEFORE INSERT OR UPDATE ON kerja_anggaran_baris
  FOR EACH ROW EXECUTE FUNCTION kerja_anggaran_baris_bulan();

-- ---- actuals from Keuangan (§3.6): the place only, no writer yet ----

CREATE TABLE IF NOT EXISTS kerja_anggaran_realisasi (
  id uuid PRIMARY KEY,
  program_id uuid NOT NULL,
  program_kode text NOT NULL,
  unit_id text NOT NULL,
  pos text NOT NULL REFERENCES kerja_pos (kode),
  sumber_dana text NOT NULL REFERENCES kerja_sumber_dana (kode),
  tanggal date NOT NULL,
  jumlah bigint NOT NULL CHECK (jumlah BETWEEN -1000000000000000 AND 1000000000000000),
  keterangan text NOT NULL DEFAULT '' CHECK (length(keterangan) <= 300),
  -- Keuangan's own reference; a re-import of the same row is refused, never doubled.
  rujukan_keuangan text NOT NULL UNIQUE CHECK (length(btrim(rujukan_keuangan)) BETWEEN 1 AND 120),
  diimpor_pada timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (program_id, program_kode, unit_id) REFERENCES kerja_program (id, kode, unit_id)
);
CREATE INDEX IF NOT EXISTS kerja_anggaran_realisasi_program_idx ON kerja_anggaran_realisasi (program_id, pos);

-- ---- history (§6) ----

CREATE TABLE IF NOT EXISTS kerja_program_riwayat (
  id bigserial PRIMARY KEY,
  program_id uuid NOT NULL REFERENCES kerja_program (id),
  aksi text NOT NULL CHECK (aksi ~ '^[a-z_]{3,40}$'),
  aktor text NOT NULL CHECK (length(btrim(aktor)) BETWEEN 1 AND 300),
  pada timestamptz NOT NULL DEFAULT now(),
  lama jsonb NULL,
  baru jsonb NULL
);
CREATE INDEX IF NOT EXISTS kerja_program_riwayat_program_idx ON kerja_program_riwayat (program_id, pada DESC);

-- ---- cards link to a kegiatan (§3.4) ----

ALTER TABLE kerja_kartu ADD COLUMN IF NOT EXISTS kegiatan_id uuid NULL REFERENCES kerja_kegiatan (id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS kerja_kartu_kegiatan_idx ON kerja_kartu (kegiatan_id) WHERE kegiatan_id IS NOT NULL;

ALTER TABLE kerja_riwayat DROP CONSTRAINT IF EXISTS kerja_riwayat_aksi_check;
ALTER TABLE kerja_riwayat ADD CONSTRAINT kerja_riwayat_aksi_check CHECK (aksi IN (
  'dibuat', 'disalin', 'pindah_kolom', 'tambah_orang', 'lepas_orang', 'ubah_tenggat', 'ubah_mulai',
  'ubah_judul', 'ubah_uraian', 'ditutup', 'dibuka', 'diarsipkan', 'dipulihkan', 'ubah_kegiatan'
));

REVOKE ALL ON kerja_sumber_dana, kerja_pos, kerja_program_nomor, kerja_program, kerja_kegiatan,
  kerja_anggaran_baris, kerja_anggaran_realisasi, kerja_program_riwayat FROM PUBLIC;
