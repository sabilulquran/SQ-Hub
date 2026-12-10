-- KERJA-IMPL-002 §4.2 and §7: the two WhatsApp switches belong to a person, not to a card, so
-- there is no second set of anti-resend markers anywhere (§3, worker pengingat).
CREATE TABLE IF NOT EXISTS kerja_preferensi (
  person_id text PRIMARY KEY,
  wa_pengingat boolean NOT NULL DEFAULT true,
  wa_penugasan boolean NOT NULL DEFAULT true,
  diperbarui_pada timestamptz NOT NULL DEFAULT now()
);
