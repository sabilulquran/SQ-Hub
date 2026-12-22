import type pg from "pg";
import { describe, expect, it } from "vitest";

import { PgOrganDeliveryReader } from "../src/modules/organ-membership/deliveries.js";
import { activationMailText } from "../src/modules/staff-mail/service.js";

function fakePool(whatsapp: unknown[], email: unknown[]): pg.Pool {
  return {
    query: async (sql: string) => ({ rows: sql.includes("kirim_outbox") ? whatsapp : email }),
  } as unknown as pg.Pool;
}

describe("ORGAN-IMPL-002 §2 activation delivery as the administrator reads it", () => {
  it("tells a WhatsApp held for the send window apart from one waiting its turn", async () => {
    const later = new Date(Date.now() + 8 * 3_600_000);
    const reader = new PgOrganDeliveryReader(fakePool([
      { subject: "a", status: "antre", errorCode: null, nextAttemptAt: later, updatedAt: new Date(), linkAt: new Date(), revokedReason: null },
      { subject: "b", status: "antre", errorCode: null, nextAttemptAt: new Date(), updatedAt: new Date(), linkAt: new Date(), revokedReason: null },
      { subject: "c", status: "gagal", errorCode: "expired", nextAttemptAt: new Date(), updatedAt: new Date(), linkAt: new Date(), revokedReason: null },
      { subject: "d", status: "dibaca", errorCode: null, nextAttemptAt: new Date(), updatedAt: new Date(), linkAt: new Date(), revokedReason: null },
      // Replaced while still waiting for 06.00: never "ditahan", the link it carries is dead.
      { subject: "e", status: "antre", errorCode: null, nextAttemptAt: later, updatedAt: new Date(), linkAt: new Date(), revokedReason: "superseded" },
      // Kirim SQ refused the newest one: no outbox row, so no older "dibaca" may stand for it.
      { subject: "f", status: null, errorCode: null, nextAttemptAt: null, updatedAt: null, linkAt: new Date(), revokedReason: "send_failed" },
      // Still being handed over: no row yet, link alive — not a failure.
      { subject: "g", status: null, errorCode: null, nextAttemptAt: null, updatedAt: null, linkAt: new Date(), revokedReason: null },
    ], [
      { subject: "c", status: "failed", errorCode: "550", serverReply: "550 mailbox unavailable", occurredAt: new Date(), sentCopy: null },
      { subject: "d", status: "sent", errorCode: null, serverReply: "250 OK", occurredAt: new Date(), sentCopy: "saved" },
    ]));
    const map = await reader.forSubjects("https://issuer.example.test", ["a", "b", "c", "d", "e", "f", "g"]);
    expect(map.get("a")?.whatsapp).toMatchObject({ state: "ditahan", heldUntil: later.toISOString() });
    expect(map.get("b")?.whatsapp).toMatchObject({ state: "antre", heldUntil: null });
    expect(map.get("c")).toMatchObject({ whatsapp: { state: "gagal", reason: "expired" }, email: { status: "failed", reason: "550" } });
    expect(map.get("e")?.whatsapp).toMatchObject({ state: "diganti", heldUntil: null });
    expect(map.get("f")?.whatsapp).toMatchObject({ state: "gagal", reason: "not_handed_over" });
    expect(map.get("g")?.whatsapp).toMatchObject({ state: "antre" });
    expect(map.get("d")).toMatchObject({ whatsapp: { state: "dibaca" }, email: { status: "sent", reason: null, sentCopy: "saved" } });
  });

  it("asks nothing for nobody", async () => {
    const reader = new PgOrganDeliveryReader({ query: async () => { throw new Error("must not query"); } } as unknown as pg.Pool);
    expect((await reader.forSubjects("https://issuer.example.test", [])).size).toBe(0);
  });
});

describe("HUB-IMPL-028 mail text for an Organ Yayasan member", () => {
  it("names the Portal Organ and the e-mail username, not a NIP", () => {
    const text = activationMailText({
      identity: { issuer: "i", subject: "s" }, employeeRef: null, email: "x@example.test",
      linkUrl: "https://hub.example.test/aktivasi#t=abc", expiresInHours: 12, requestedByRef: "r",
      organ: { username: "x@example.test" },
    });
    expect(text).toContain("Portal Organ");
    expect(text).toContain("x@example.test");
    expect(text).not.toContain("NIP");
  });
});

describe("ORGAN-IMPL-002 §3.5 send-window warning (DRAFT)", () => {
  it("is outside from 21.00 to 06.00 WIB", async () => {
    const { outsideSendWindow } = await import("../src/modules/organ-membership/activation.js");
    expect(outsideSendWindow(new Date("2026-12-22T14:00:00Z"))).toBe(true); // 21.00 WIB
    expect(outsideSendWindow(new Date("2026-12-22T13:59:00Z"))).toBe(false); // 20.59 WIB
    expect(outsideSendWindow(new Date("2026-12-22T22:59:00Z"))).toBe(true); // 05.59 WIB
    expect(outsideSendWindow(new Date("2026-12-22T23:00:00Z"))).toBe(false); // 06.00 WIB
  });
});
