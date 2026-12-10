-- KERJA-IMPL-002 §4.2 and §7: the two WhatsApp switches belong to a person, not to a card, so
-- there is no second set of anti-resend markers anywhere (§3, worker pengingat).
--
-- Recovery plan: this migration only adds a table. Nothing existing is read, moved or dropped, so
-- it is safe to run on a live database and safe to run twice.
-- Rollback: DROP TABLE kerja_preferensi;  -- loses only people's own switches, which default to on.
CREATE TABLE IF NOT EXISTS kerja_preferensi (
  person_id text PRIMARY KEY CHECK (person_id ~ '^hcis:employee:[0-9a-f-]{36}$'),
  wa_pengingat boolean NOT NULL DEFAULT true,
  wa_penugasan boolean NOT NULL DEFAULT true,
  diperbarui_pada timestamptz NOT NULL DEFAULT now()
);
