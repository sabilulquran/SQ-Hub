-- HUB-IMPL-030 §3: akses dasar aplikasi umum mengikuti status pegawai.
--
-- Dua penanda baru pada registry aplikasi, satu penanda asal pada baris akses, dan dua tabel
-- kecil untuk saklar serta hasil tiap putaran penyelaras. Semuanya additive: rilis lama
-- mengabaikan kolom baru, dan tidak ada baris akses yang diubah oleh migrasi ini.
--
-- Pemulihan: `pg_dump` basis data Hub sebelum migrasi (prosedur rilis OPS-MI8-REL-001).
-- Membatalkan migrasi ini tanpa dump:
--   DROP TABLE IF EXISTS akses_dasar_putaran, akses_dasar_setelan;
--   ALTER TABLE application_access DROP CONSTRAINT IF EXISTS application_access_sumber_check;
--   ALTER TABLE application_access DROP COLUMN IF EXISTS sumber;
--   ALTER TABLE applications DROP CONSTRAINT IF EXISTS applications_akses_dasar_check;
--   ALTER TABLE applications DROP COLUMN IF EXISTS akses_dasar;
--   ALTER TABLE applications DROP COLUMN IF EXISTS cabut_saat_keluar;
-- Baris akses yang terlanjur diberi penyelaras tetap hidup setelah itu; cabut lebih dulu dengan
-- `npm run akses-dasar -- pulihkan --apply` selagi kolom `sumber` masih ada.

-- §3.1 Penanda aplikasi dasar: diberikan otomatis kepada setiap pegawai aktif yang punya Akun SQ.
ALTER TABLE applications ADD COLUMN IF NOT EXISTS akses_dasar boolean NOT NULL DEFAULT false;

-- §3.2 Dicabut otomatis saat status kepegawaian berakhir. Bawaannya menyala supaya aplikasi baru
-- tidak diam-diam tertinggal pada orang yang sudah keluar.
ALTER TABLE applications ADD COLUMN IF NOT EXISTS cabut_saat_keluar boolean NOT NULL DEFAULT true;

-- Aplikasi yang diberikan otomatis wajib ikut dicabut otomatis: memberi tanpa mencabut adalah
-- justru keadaan yang keputusan owner 26 Desember 2026 hendak dihentikan.
ALTER TABLE applications DROP CONSTRAINT IF EXISTS applications_akses_dasar_check;
ALTER TABLE applications ADD CONSTRAINT applications_akses_dasar_check
  CHECK (NOT akses_dasar OR cabut_saat_keluar);

-- Nilai awal §3.3: tiga aplikasi umum menyala. Yang lain mati sampai Platform Administrator
-- menyalakannya dari layar registry.
UPDATE applications SET akses_dasar = true, cabut_saat_keluar = true
  WHERE application_key IN ('hcis', 'kerja-sq', 'al-quran');

-- DRAFT C (HUB-IMPL-030 §9): keanggotaan organ yayasan diatur di ORGAN-IMPL-002, bukan oleh
-- status kepegawaian, jadi akses `organ` tidak ikut dicabut saat seorang pegawai keluar.
UPDATE applications SET cabut_saat_keluar = false WHERE application_key = 'organ';

-- §3.4 Asal baris akses. Semua baris yang ada hari ini menjadi `manual`: tidak satu pun lahir
-- dari penyelaras, dan yang pernah dicabut manusia tidak boleh dikembalikan otomatis (DRAFT B).
ALTER TABLE application_access ADD COLUMN IF NOT EXISTS sumber text NOT NULL DEFAULT 'manual';
ALTER TABLE application_access DROP CONSTRAINT IF EXISTS application_access_sumber_check;
ALTER TABLE application_access ADD CONSTRAINT application_access_sumber_check
  CHECK (sumber IN ('manual', 'otomatis'));

CREATE INDEX IF NOT EXISTS application_access_sumber_status_idx
  ON application_access (sumber, status);

-- §5 Saklar. Satu baris saja; `tunggal` memaksanya begitu.
CREATE TABLE IF NOT EXISTS akses_dasar_setelan (
  tunggal boolean PRIMARY KEY DEFAULT true CHECK (tunggal),
  -- `mati`: penyelaras tidak berjalan. `laporan`: menghitung dan mencatat tanpa menulis akses.
  -- `tulis`: menerapkan. Production dimulai dari `laporan` (§7).
  mode text NOT NULL DEFAULT 'laporan' CHECK (mode IN ('mati', 'laporan', 'tulis')),
  -- DRAFT D: satu putaran yang hendak mencabut lebih dari sekian orang berhenti dan menunggu admin.
  batas_pencabutan integer NOT NULL DEFAULT 5 CHECK (batas_pencabutan BETWEEN 0 AND 10000),
  -- Tombol "lanjutkan": izin sekali pakai, berlaku sampai waktu ini, untuk melewati batas di atas.
  lanjutkan_sampai timestamptz NULL,
  diperbarui_pada timestamptz NOT NULL DEFAULT now(),
  diperbarui_oleh text NOT NULL DEFAULT 'migration:0048'
);

INSERT INTO akses_dasar_setelan (tunggal) VALUES (true) ON CONFLICT (tunggal) DO NOTHING;

-- §6 Hasil tiap putaran. `rincian` hanya memuat angka dan kunci aplikasi: tidak ada nama, NIP,
-- nomor, alamat surel, atau subject OIDC utuh (§10).
CREATE TABLE IF NOT EXISTS akses_dasar_putaran (
  id uuid PRIMARY KEY,
  mulai_pada timestamptz NOT NULL,
  selesai_pada timestamptz NOT NULL DEFAULT now(),
  mode text NOT NULL CHECK (mode IN ('mati', 'laporan', 'tulis')),
  hasil text NOT NULL CHECK (hasil IN ('selesai', 'tertahan', 'dilewati', 'gagal')),
  sebab text NULL,
  diberi integer NOT NULL DEFAULT 0 CHECK (diberi >= 0),
  dicabut integer NOT NULL DEFAULT 0 CHECK (dicabut >= 0),
  dilewati integer NOT NULL DEFAULT 0 CHECK (dilewati >= 0),
  -- Berapa pencabutan yang dihitung putaran ini, dipakai atau tidak. Ini angka yang ditahan batas.
  akan_dicabut integer NOT NULL DEFAULT 0 CHECK (akan_dicabut >= 0),
  pegawai_aktif integer NOT NULL DEFAULT 0 CHECK (pegawai_aktif >= 0),
  rincian jsonb NOT NULL DEFAULT '{}'::jsonb,
  dipicu_oleh text NOT NULL CHECK (length(trim(dipicu_oleh)) > 0)
);

CREATE INDEX IF NOT EXISTS akses_dasar_putaran_waktu_idx
  ON akses_dasar_putaran (selesai_pada DESC);
