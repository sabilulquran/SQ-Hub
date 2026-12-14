-- KERJA-IMPL-003 (R2.1): request doors into a room a person is not a member of, and the typed
-- fields that make a door's "uraian baku" a form instead of one free-text box.
--
-- Until now every Kerja SQ query carries a room filter and a non-member gets 404. This migration
-- introduces the one exception: rights that attach to a CARD, held by someone who must not know
-- the room exists. The columns below are what decides who may read such a card, so the invariants
-- that protect them live here rather than only in application code (§4.4, D-6).
--
-- What the database itself enforces:
--   * a door's board and intake column belong to the door's own room, and a card's pintu_id /
--     masuk_kolom_id belong to the card's own room (kerja_pintu_seruang, kerja_kartu_pengajuan_seruang);
--   * the three submission columns are all set or all null (CHECK);
--   * closing a requester's card as 'batal' needs a non-empty reason, whichever of the three paths
--     did it — close, move into a 'batal' column, or bulk action (CHECK);
--   * a reply inherits its parent's comment lane, and a lane cannot change after it is posted
--     (kerja_komentar_jalur, D-6);
--   * an attachment on a checklist item can never be marked for the requester (CHECK);
--   * exactly one value column is filled per field value, matching the field's type, with no
--     all-null row, and choices come from the field's own list (kerja_kartu_isian_tipe);
--   * a field's type is frozen and its choices are append-only once any value references it
--     (kerja_isian_jenis_beku);
--   * a 'pengaju_*' notification can only address that card's requester, and an internal
--     notification only a member of that card's room (kerja_notifikasi_jenis).
--
-- Recovery plan (AGENTS.md §11): dump sq_hub_production before migrating; this file runs in one
-- transaction (migrate.ts), so a failure leaves the database unchanged. Additive only: no existing
-- row is rewritten. The previous SQ Hub release does not read the new tables or columns, so an
-- application rollback needs no data change.
--
-- Rollback (loses every door, field and submission link; the cards themselves stay):
--   DROP TRIGGER IF EXISTS kerja_notifikasi_jenis ON kerja_notifikasi;
--   DROP TRIGGER IF EXISTS kerja_komentar_jalur ON kerja_komentar;
--   DROP TRIGGER IF EXISTS kerja_kartu_pengajuan_seruang ON kerja_kartu;
--   DROP TABLE kerja_kartu_isian, kerja_isian, kerja_pintu;
--   ALTER TABLE kerja_kartu DROP COLUMN pengaju, DROP COLUMN pintu_id, DROP COLUMN masuk_kolom_id,
--     DROP COLUMN diminta_pada, DROP COLUMN diterima_pada, DROP COLUMN selesai_alasan;
--   ALTER TABLE kerja_komentar DROP COLUMN untuk_pengaju;
--   ALTER TABLE kerja_lampiran DROP COLUMN untuk_pengaju;
--   DROP FUNCTION IF EXISTS kerja_pintu_seruang(), kerja_kartu_pengajuan_seruang(),
--     kerja_kartu_isian_tipe(), kerja_isian_jenis_beku(), kerja_komentar_jalur(),
--     kerja_notifikasi_jenis();
--   DELETE FROM schema_migrations WHERE filename = '0041_kerja_pintu.sql';

-- ---------------------------------------------------------------- doors

CREATE TABLE IF NOT EXISTS kerja_pintu (
  id uuid PRIMARY KEY,
  ruang_id uuid NOT NULL REFERENCES kerja_ruang (id),
  papan_id uuid NOT NULL REFERENCES kerja_papan (id),
  kolom_masuk_id uuid NOT NULL REFERENCES kerja_kolom (id),
  nama text NOT NULL CHECK (length(btrim(nama)) BETWEEN 1 AND 60),
  uraian_baku text NOT NULL DEFAULT '' CHECK (length(uraian_baku) <= 4000),
  -- A door is born shut: the penanggung jawab turns it on once its fields are ready.
  aktif boolean NOT NULL DEFAULT false,
  -- Never hard-deleted: old cards point here.
  dihapus boolean NOT NULL DEFAULT false,
  dibuat_oleh text NOT NULL CHECK (length(btrim(dibuat_oleh)) BETWEEN 1 AND 300),
  dibuat_pada timestamptz NOT NULL DEFAULT now(),
  diperbarui_pada timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT (aktif AND dihapus))
);

CREATE UNIQUE INDEX IF NOT EXISTS kerja_pintu_nama_idx
  ON kerja_pintu (ruang_id, lower(btrim(nama))) WHERE NOT dihapus;
-- §5.2 scans by `aktif` across every room, not by ruang_id.
CREATE INDEX IF NOT EXISTS kerja_pintu_aktif_idx ON kerja_pintu (aktif) WHERE aktif AND NOT dihapus;
CREATE INDEX IF NOT EXISTS kerja_pintu_ruang_idx ON kerja_pintu (ruang_id) WHERE NOT dihapus;

CREATE OR REPLACE FUNCTION kerja_pintu_seruang() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  papan_ruang uuid;
  kolom_papan uuid;
BEGIN
  SELECT ruang_id INTO papan_ruang FROM kerja_papan WHERE id = NEW.papan_id;
  IF papan_ruang IS DISTINCT FROM NEW.ruang_id THEN
    RAISE EXCEPTION 'door % points at a board of another room', NEW.id USING ERRCODE = '23514';
  END IF;
  -- Deliberately WITHOUT `AND NOT dihapus`. This trigger answers "is this column on this board",
  -- which a soft delete does not change. With the liveness test in it, a door whose intake column
  -- was later deleted could no longer be switched off or deleted either: every UPDATE would raise,
  -- and the penanggung jawab would be locked out of the door they opened. `deleteColumn` refuses
  -- to delete a column a live door points at, which is where liveness belongs.
  SELECT papan_id INTO kolom_papan FROM kerja_kolom WHERE id = NEW.kolom_masuk_id;
  IF kolom_papan IS DISTINCT FROM NEW.papan_id THEN
    RAISE EXCEPTION 'door % points at a column of another board', NEW.id USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS kerja_pintu_seruang ON kerja_pintu;
CREATE TRIGGER kerja_pintu_seruang BEFORE INSERT OR UPDATE ON kerja_pintu
  FOR EACH ROW EXECUTE FUNCTION kerja_pintu_seruang();

-- ---------------------------------------------------------------- typed fields

CREATE TABLE IF NOT EXISTS kerja_isian (
  id uuid PRIMARY KEY,
  -- Carried for §7.3 nomor 2 even though pintu_id already implies it: no query runs without a
  -- room filter.
  ruang_id uuid NOT NULL REFERENCES kerja_ruang (id),
  pintu_id uuid NOT NULL REFERENCES kerja_pintu (id),
  nama text NOT NULL CHECK (length(btrim(nama)) BETWEEN 1 AND 60),
  jenis text NOT NULL CHECK (jenis IN ('teks', 'angka', 'uang', 'tanggal', 'pilihan', 'pilihan_ganda')),
  wajib boolean NOT NULL DEFAULT false,
  pilihan text[] NULL,
  urutan integer NOT NULL DEFAULT 0 CHECK (urutan >= 0),
  dihapus boolean NOT NULL DEFAULT false,
  CHECK (
    (jenis IN ('pilihan', 'pilihan_ganda') AND pilihan IS NOT NULL AND array_length(pilihan, 1) BETWEEN 1 AND 40)
    OR (jenis NOT IN ('pilihan', 'pilihan_ganda') AND pilihan IS NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS kerja_isian_nama_idx
  ON kerja_isian (pintu_id, lower(btrim(nama))) WHERE NOT dihapus;
CREATE INDEX IF NOT EXISTS kerja_isian_pintu_idx ON kerja_isian (pintu_id, urutan) WHERE NOT dihapus;

CREATE TABLE IF NOT EXISTS kerja_kartu_isian (
  kartu_id uuid NOT NULL REFERENCES kerja_kartu (id),
  isian_id uuid NOT NULL REFERENCES kerja_isian (id),
  nilai_teks text NULL CHECK (nilai_teks IS NULL OR length(nilai_teks) <= 2000),
  nilai_angka numeric(18, 2) NULL,
  nilai_tanggal date NULL,
  nilai_pilihan text[] NULL,
  PRIMARY KEY (kartu_id, isian_id)
);

CREATE OR REPLACE FUNCTION kerja_kartu_isian_tipe() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  f record;
  terisi integer;
BEGIN
  SELECT i.jenis, i.pilihan, i.pintu_id INTO f FROM kerja_isian i WHERE i.id = NEW.isian_id FOR SHARE;
  -- The field must belong to the door this card came through. Without this, a value row pointing
  -- at another room's field would print that field's NAME into the requester's response, which
  -- joins by id alone.
  IF NOT EXISTS (SELECT 1 FROM kerja_kartu k WHERE k.id = NEW.kartu_id AND k.pintu_id = f.pintu_id) THEN
    RAISE EXCEPTION 'field % does not belong to this card''s door', NEW.isian_id USING ERRCODE = '23514';
  END IF;
  terisi := (NEW.nilai_teks IS NOT NULL)::integer + (NEW.nilai_angka IS NOT NULL)::integer
          + (NEW.nilai_tanggal IS NOT NULL)::integer + (NEW.nilai_pilihan IS NOT NULL)::integer;
  -- A blank optional field writes no row at all; that is the only meaning of "empty" here.
  IF terisi <> 1 THEN
    RAISE EXCEPTION 'field value for % must fill exactly one value column', NEW.isian_id USING ERRCODE = '23514';
  END IF;
  IF (f.jenis = 'teks' AND NEW.nilai_teks IS NULL)
     OR (f.jenis IN ('angka', 'uang') AND NEW.nilai_angka IS NULL)
     OR (f.jenis = 'tanggal' AND NEW.nilai_tanggal IS NULL)
     OR (f.jenis IN ('pilihan', 'pilihan_ganda') AND NEW.nilai_pilihan IS NULL) THEN
    RAISE EXCEPTION 'field value for % does not match field type %', NEW.isian_id, f.jenis USING ERRCODE = '23514';
  END IF;
  IF f.jenis IN ('pilihan', 'pilihan_ganda') THEN
    IF array_length(NEW.nilai_pilihan, 1) IS NULL THEN
      RAISE EXCEPTION 'field value for % has no choice', NEW.isian_id USING ERRCODE = '23514';
    END IF;
    IF f.jenis = 'pilihan' AND array_length(NEW.nilai_pilihan, 1) <> 1 THEN
      RAISE EXCEPTION 'field % takes one choice, not %', NEW.isian_id, array_length(NEW.nilai_pilihan, 1) USING ERRCODE = '23514';
    END IF;
    IF EXISTS (SELECT 1 FROM unnest(NEW.nilai_pilihan) AS v WHERE NOT (v = ANY (f.pilihan))) THEN
      RAISE EXCEPTION 'field value for % is outside its choice list', NEW.isian_id USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS kerja_kartu_isian_tipe ON kerja_kartu_isian;
CREATE TRIGGER kerja_kartu_isian_tipe BEFORE INSERT OR UPDATE ON kerja_kartu_isian
  FOR EACH ROW EXECUTE FUNCTION kerja_kartu_isian_tipe();

CREATE OR REPLACE FUNCTION kerja_isian_jenis_beku() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  dipakai boolean;
BEGIN
  IF NEW.pintu_id IS DISTINCT FROM OLD.pintu_id OR NEW.ruang_id IS DISTINCT FROM OLD.ruang_id THEN
    RAISE EXCEPTION 'field % cannot move to another door', OLD.id USING ERRCODE = '23514';
  END IF;
  SELECT EXISTS (SELECT 1 FROM kerja_kartu_isian WHERE isian_id = OLD.id) INTO dipakai;
  IF dipakai THEN
    IF NEW.jenis IS DISTINCT FROM OLD.jenis THEN
      RAISE EXCEPTION 'field % already has values; its type is fixed', OLD.id USING ERRCODE = '23514';
    END IF;
    -- Choices may only be appended: dropping one leaves stored values unreadable.
    IF OLD.pilihan IS NOT NULL AND NOT (OLD.pilihan <@ coalesce(NEW.pilihan, ARRAY[]::text[])) THEN
      RAISE EXCEPTION 'field % already has values; its choices can only be added to', OLD.id USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS kerja_isian_jenis_beku ON kerja_isian;
CREATE TRIGGER kerja_isian_jenis_beku BEFORE UPDATE ON kerja_isian
  FOR EACH ROW EXECUTE FUNCTION kerja_isian_jenis_beku();

/*
 * §4.2: a field's room is its door's room, checked when the row is written and not only when it
 * changes. `requireIsian` authorises `kelola` against `kerja_isian.ruang_id`, so a field whose
 * room ever diverged from its door's would be managed by the wrong room's penanggung jawab.
 * The code gets this right today; a guarantee that lives only in code is the one D-6 says not to
 * rely on.
 */
CREATE OR REPLACE FUNCTION kerja_isian_seruang() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE pintu_ruang uuid;
BEGIN
  SELECT ruang_id INTO pintu_ruang FROM kerja_pintu WHERE id = NEW.pintu_id;
  IF pintu_ruang IS DISTINCT FROM NEW.ruang_id THEN
    RAISE EXCEPTION 'field % belongs to a door of another room', NEW.id USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS kerja_isian_seruang ON kerja_isian;
CREATE TRIGGER kerja_isian_seruang BEFORE INSERT OR UPDATE ON kerja_isian
  FOR EACH ROW EXECUTE FUNCTION kerja_isian_seruang();

-- ---------------------------------------------------------------- cards, comments, attachments

ALTER TABLE kerja_kartu
  ADD COLUMN IF NOT EXISTS pengaju text NULL,
  ADD COLUMN IF NOT EXISTS pintu_id uuid NULL REFERENCES kerja_pintu (id),
  ADD COLUMN IF NOT EXISTS masuk_kolom_id uuid NULL REFERENCES kerja_kolom (id),
  ADD COLUMN IF NOT EXISTS diminta_pada date NULL,
  -- Stamped once, the first time the card leaves its intake column (D-11). `bolehBatal` reads
  -- "never left", not "is in" — moving a card back to intake is routine and must not hand the
  -- requester a cancel button over work already done.
  ADD COLUMN IF NOT EXISTS diterima_pada timestamptz NULL,
  ADD COLUMN IF NOT EXISTS selesai_alasan text NULL;

ALTER TABLE kerja_kartu DROP CONSTRAINT IF EXISTS kerja_kartu_pengaju_check;
ALTER TABLE kerja_kartu ADD CONSTRAINT kerja_kartu_pengaju_check
  CHECK (pengaju IS NULL OR pengaju ~ '^hcis:employee:[0-9a-f-]{36}$');

ALTER TABLE kerja_kartu DROP CONSTRAINT IF EXISTS kerja_kartu_pengajuan_check;
ALTER TABLE kerja_kartu ADD CONSTRAINT kerja_kartu_pengajuan_check
  CHECK ((pengaju IS NULL) = (pintu_id IS NULL) AND (pengaju IS NULL) = (masuk_kolom_id IS NULL));

ALTER TABLE kerja_kartu DROP CONSTRAINT IF EXISTS kerja_kartu_selesai_alasan_check;
ALTER TABLE kerja_kartu ADD CONSTRAINT kerja_kartu_selesai_alasan_check
  CHECK (length(coalesce(selesai_alasan, '')) <= 2000);

-- Rejecting a request is not one code path. A card is also closed by moving it into a 'batal'
-- column and by POST /kerja/massal, whose schema has no reason field at all. A rule written only
-- in the "close" handler leaks through the other two, so the database refuses all three.
ALTER TABLE kerja_kartu DROP CONSTRAINT IF EXISTS kerja_kartu_batal_alasan_check;
ALTER TABLE kerja_kartu ADD CONSTRAINT kerja_kartu_batal_alasan_check
  CHECK (NOT (pengaju IS NOT NULL AND selesai_jenis = 'batal'
              AND (selesai_alasan IS NULL OR length(btrim(selesai_alasan)) = 0)));

CREATE INDEX IF NOT EXISTS kerja_kartu_pengaju_idx ON kerja_kartu (pengaju) WHERE pengaju IS NOT NULL;
CREATE INDEX IF NOT EXISTS kerja_kartu_pengaju_pintu_idx
  ON kerja_kartu (pengaju, pintu_id, dibuat_pada) WHERE pengaju IS NOT NULL;

-- This is the row that decides who may read the card, so D-6's argument applies with more force
-- here than anywhere else: a guarantee that lives only in code is lost on the next write path
-- that forgets it.
CREATE OR REPLACE FUNCTION kerja_kartu_pengajuan_seruang() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  pintu_ruang uuid;
  kolom_ruang uuid;
BEGIN
  IF NEW.pengaju IS NULL THEN RETURN NEW; END IF;
  SELECT ruang_id INTO pintu_ruang FROM kerja_pintu WHERE id = NEW.pintu_id;
  IF pintu_ruang IS DISTINCT FROM NEW.ruang_id THEN
    RAISE EXCEPTION 'card % points at a door of another room', NEW.id USING ERRCODE = '23514';
  END IF;
  SELECT p.ruang_id INTO kolom_ruang FROM kerja_kolom k JOIN kerja_papan p ON p.id = k.papan_id
    WHERE k.id = NEW.masuk_kolom_id;
  IF kolom_ruang IS DISTINCT FROM NEW.ruang_id THEN
    RAISE EXCEPTION 'card % points at an intake column of another room', NEW.id USING ERRCODE = '23514';
  END IF;
  -- D-11: stamped once, here rather than in each handler, because a card leaves its intake column
  -- through the board, through a bulk action, and through anything added later. `bolehBatal` reads
  -- "never left", so moving a card back to intake must not hand the requester a cancel button over
  -- work already done.
  IF NEW.diterima_pada IS NULL AND NEW.kolom_id IS DISTINCT FROM NEW.masuk_kolom_id THEN
    NEW.diterima_pada := now();
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS kerja_kartu_pengajuan_seruang ON kerja_kartu;
CREATE TRIGGER kerja_kartu_pengajuan_seruang BEFORE INSERT OR UPDATE ON kerja_kartu
  FOR EACH ROW EXECUTE FUNCTION kerja_kartu_pengajuan_seruang();

ALTER TABLE kerja_komentar ADD COLUMN IF NOT EXISTS untuk_pengaju boolean NOT NULL DEFAULT false;
ALTER TABLE kerja_lampiran ADD COLUMN IF NOT EXISTS untuk_pengaju boolean NOT NULL DEFAULT false;

-- §6.10 nomor 8: a checklist item's attachment is never the requester's business.
ALTER TABLE kerja_lampiran DROP CONSTRAINT IF EXISTS kerja_lampiran_untuk_pengaju_check;
ALTER TABLE kerja_lampiran ADD CONSTRAINT kerja_lampiran_untuk_pengaju_check
  CHECK (pemilik_jenis = 'kartu' OR NOT untuk_pengaju);

CREATE INDEX IF NOT EXISTS kerja_lampiran_pengaju_idx
  ON kerja_lampiran (pemilik_id) WHERE untuk_pengaju AND NOT dihapus;

-- D-6: a reply inherits its parent's lane, and a lane is fixed once posted. Writing a comment on
-- the wrong lane cannot be taken back, so neither code path nor forgetfulness gets a say.
CREATE OR REPLACE FUNCTION kerja_komentar_jalur() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  induk_jalur boolean;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.untuk_pengaju IS DISTINCT FROM OLD.untuk_pengaju THEN
      RAISE EXCEPTION 'comment % cannot change lane after it is posted', OLD.id USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.induk_id IS NOT NULL THEN
    SELECT untuk_pengaju INTO induk_jalur FROM kerja_komentar WHERE id = NEW.induk_id;
    NEW.untuk_pengaju := coalesce(induk_jalur, false);
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS kerja_komentar_jalur ON kerja_komentar;
CREATE TRIGGER kerja_komentar_jalur BEFORE INSERT OR UPDATE ON kerja_komentar
  FOR EACH ROW EXECUTE FUNCTION kerja_komentar_jalur();

-- ---------------------------------------------------------------- history and notifications

ALTER TABLE kerja_riwayat DROP CONSTRAINT IF EXISTS kerja_riwayat_aksi_check;
ALTER TABLE kerja_riwayat ADD CONSTRAINT kerja_riwayat_aksi_check CHECK (aksi IN (
  'dibuat', 'disalin', 'pindah_kolom', 'tambah_orang', 'lepas_orang', 'ubah_tenggat', 'ubah_mulai',
  'ubah_judul', 'ubah_uraian', 'ditutup', 'dibuka', 'diarsipkan', 'dipulihkan', 'ubah_kegiatan',
  'diajukan', 'dibatalkan_pengaju', 'ubah_diminta_pada'
));

ALTER TABLE kerja_notifikasi DROP CONSTRAINT IF EXISTS kerja_notifikasi_jenis_check;
ALTER TABLE kerja_notifikasi ADD CONSTRAINT kerja_notifikasi_jenis_check CHECK (jenis IN (
  'mulai_h1hari', 'mulai_h1jam', 'tenggat_h1hari', 'tenggat_h1jam', 'penugasan', 'sebutan',
  'pengaju_status', 'pengaju_komentar', 'pengaju_tenggat'
));

-- Closes the leak from the writing side: the requester's own read route (§6.4) filters by jenis,
-- but a 'sebutan' row born of an INTERNAL comment and addressed to the requester would still be a
-- row that exists, one widened WHERE away from delivery. One row CHECK cannot read another table,
-- so this is a trigger.
--
-- The internal branch tests "is not the requester", not "is a member", on purpose. Removing
-- someone from a room does not detach them from the cards they were assigned (ruang.ts keeps
-- kerja_kartu_orang), and the reminder worker inserts one row per assignee with no membership
-- check — so a membership test here would abort a whole reminder batch over an ex-member. The
-- invariant that protects the requester is narrower than that, and it is the one that matters.
CREATE OR REPLACE FUNCTION kerja_notifikasi_jenis() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  kartu_pengaju text;
  kartu_ruang uuid;
BEGIN
  SELECT pengaju, ruang_id INTO kartu_pengaju, kartu_ruang FROM kerja_kartu WHERE id = NEW.kartu_id;
  IF NEW.jenis LIKE 'pengaju\_%' THEN
    IF kartu_pengaju IS DISTINCT FROM NEW.person_id THEN
      RAISE EXCEPTION 'a pengaju notification can only address that card''s requester' USING ERRCODE = '23514';
    END IF;
  ELSIF kartu_pengaju IS NOT DISTINCT FROM NEW.person_id
        AND NOT EXISTS (SELECT 1 FROM kerja_ruang_anggota WHERE ruang_id = kartu_ruang AND person_id = NEW.person_id) THEN
    RAISE EXCEPTION 'an internal notification cannot address a card''s requester' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS kerja_notifikasi_jenis ON kerja_notifikasi;
-- `UPDATE OF` on purpose. This trigger validates a pairing of three columns; marking a row read
-- changes none of them. Firing on every UPDATE would re-validate rows written long ago, and one
-- stale row — a member who submitted through their own room's door and was later removed from it,
-- keeping their kerja_kartu_orang row — would raise on every mark-all-read for that person, for
-- good.
CREATE TRIGGER kerja_notifikasi_jenis BEFORE INSERT OR UPDATE OF jenis, person_id, kartu_id ON kerja_notifikasi
  FOR EACH ROW EXECUTE FUNCTION kerja_notifikasi_jenis();

REVOKE ALL ON kerja_pintu, kerja_isian, kerja_kartu_isian FROM PUBLIC;
