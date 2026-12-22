import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { PgMailDeliveryStore, SERVER_REPLY_MAX } from "../src/modules/staff-mail/deliveries.js";

/**
 * HUB-IMPL-028 terhadap skema sungguhan. Yang tidak bisa ditunjukkan store di memori: batas per
 * identitas yang dijalankan di dalam basis data, dan CHECK yang menjaga panjang balasan server.
 */

const { Pool } = pg;
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required for integration tests");

const pool = new Pool({ connectionString: databaseUrl });
const store = new PgMailDeliveryStore(pool);

const ISSUER = "https://login.sabilulquran.or.id/realms/sq-staff-mailtest";

function record(subject: string, over: Partial<Parameters<typeof store.record>[0]> = {}) {
  return store.record({
    identityIssuer: ISSUER,
    identitySubject: subject,
    employeeRef: "hcis:employee:1",
    kind: "activation",
    toMasked: "pe•••@co•••.test",
    transport: "smtp",
    status: "sent",
    serverReply: "250 2.0.0 Ok",
    errorCode: "250",
    requestedByRef: "account:00000000-0000-4000-8000-000000000001",
    ...over,
  });
}

beforeEach(async () => {
  await pool.query("DELETE FROM staff_mail_deliveries WHERE identity_issuer = $1", [ISSUER]);
});

afterAll(async () => {
  await pool.end();
});

describe("HUB-IMPL-028 delivery log on Postgres", () => {
  it("keeps the mail server's reply verbatim", async () => {
    await record("subject-a", { serverReply: "550 5.7.1 Message rejected due to policy" });
    const [row] = await store.recent({ issuer: ISSUER, subject: "subject-a" });
    expect(row?.serverReply).toBe("550 5.7.1 Message rejected due to policy");
  });

  it("holds neither a link nor a token, because its readers must not be able to use one", async () => {
    await record("subject-a");
    const columns = await pool.query<{ column_name: string }>(
      "SELECT column_name FROM information_schema.columns WHERE table_name = 'staff_mail_deliveries'",
    );
    const names = columns.rows.map((row) => row.column_name);
    expect(names).not.toContain("token");
    expect(names).not.toContain("token_hash");
    expect(names).not.toContain("url");
    expect(names).not.toContain("link");
    expect(names).not.toContain("to_address");
    expect(names).toContain("employee_ref");
  });

  it("cuts an over-long reply instead of letting the row be refused", async () => {
    await record("subject-a", { serverReply: "x".repeat(SERVER_REPLY_MAX + 200) });
    const [row] = await store.recent({ issuer: ISSUER, subject: "subject-a" });
    expect(row?.serverReply).toHaveLength(SERVER_REPLY_MAX);
  });

  it("returns the newest first", async () => {
    await record("subject-a", { kind: "activation" });
    await record("subject-a", { kind: "test" });
    const rows = await store.recent({ issuer: ISSUER, subject: "subject-a" });
    expect(rows.map((row) => row.kind)).toEqual(["test", "activation"]);
  });

  it("limits per identity inside the database, so a busy account cannot drown a quiet one", async () => {
    for (let index = 0; index < 8; index += 1) await record("subject-busy");
    await record("subject-quiet");
    const found = await store.recentForMany(
      { issuer: ISSUER, subjects: ["subject-busy", "subject-quiet"] },
      3,
    );
    expect(found.get("subject-busy")).toHaveLength(3);
    expect(found.get("subject-quiet")).toHaveLength(1);
  });

  it("does not answer for an identity of another realm", async () => {
    await record("subject-a");
    const rows = await store.recent({ issuer: "https://login.example/realms/other", subject: "subject-a" });
    expect(rows).toEqual([]);
  });

  it("finds the last of one kind inside the database, however many newer rows of other kinds there are", async () => {
    // Menyaring potongan `recent` di memori akan kehilangan baris ini diam-diam: jedanya lepas
    // tepat untuk akun yang paling banyak dikirimi surel (ENG-LIST-001).
    await record("subject-a", { kind: "email_verification" });
    for (let index = 0; index < 25; index += 1) await record("subject-a", { kind: "activation" });

    const found = await store.lastOfKind({ issuer: ISSUER, subject: "subject-a" }, "email_verification");
    expect(found?.kind).toBe("email_verification");
  });

  it("answers nothing when that kind was never sent, and never crosses identities", async () => {
    await record("subject-a", { kind: "email_verification" });
    expect(await store.lastOfKind({ issuer: ISSUER, subject: "subject-b" }, "email_verification")).toBeNull();
    expect(await store.lastOfKind({ issuer: ISSUER, subject: "subject-a" }, "test")).toBeNull();
  });
});

/** HUB-IMPL-028 §5b — hasil salinan Sent, dicatat terpisah dari hasil kirimannya. */
describe("HUB-IMPL-028 sent copy outcome on Postgres", () => {
  it("records a copy as pending, then once as saved, without touching the send's own status", async () => {
    const id = await record("subject-a", { sentCopy: "pending" });
    let [row] = await store.recent({ issuer: ISSUER, subject: "subject-a" });
    expect(row?.sentCopy).toMatchObject({ status: "pending", detail: null, at: null });

    await store.recordSentCopy(id, { status: "saved", detail: "Tersimpan di INBOX.Sent." });
    [row] = await store.recent({ issuer: ISSUER, subject: "subject-a" });
    expect(row?.status).toBe("sent");
    expect(row?.sentCopy).toMatchObject({ status: "saved", detail: "Tersimpan di INBOX.Sent." });
    expect(row?.sentCopy?.at).not.toBeNull();

    // Hasilnya ditulis sekali: tidak ada yang bisa membalik "tersimpan" menjadi "gagal" sesudahnya.
    await store.recordSentCopy(id, { status: "failed", detail: "terlambat" });
    [row] = await store.recent({ issuer: ISSUER, subject: "subject-a" });
    expect(row?.sentCopy?.status).toBe("saved");
  });

  it("shows no copy for a row that never had one", async () => {
    const id = await record("subject-a");
    await store.recordSentCopy(id, { status: "saved", detail: "tidak boleh tertulis" });
    const [row] = await store.recent({ issuer: ISSUER, subject: "subject-a" });
    expect(row?.sentCopy).toBeNull();
  });

  it("cuts an over-long detail instead of letting the update be refused", async () => {
    const id = await record("subject-a", { sentCopy: "pending" });
    await store.recordSentCopy(id, { status: "failed", detail: "y".repeat(1000) });
    const [row] = await store.recent({ issuer: ISSUER, subject: "subject-a" });
    expect(row?.sentCopy?.detail).toHaveLength(300);
  });

  it("refuses a copy status the code does not know", async () => {
    await expect(pool.query(
      `INSERT INTO staff_mail_deliveries (id, identity_issuer, identity_subject, kind, to_masked, transport, status, requested_by_ref, sent_copy_status)
       VALUES (gen_random_uuid(), $1, 'subject-a', 'test', '•••', 'smtp', 'sent', 'x', 'copied')`,
      [ISSUER],
    )).rejects.toThrow(/sent_copy_status_check/);
  });
});
