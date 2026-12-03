import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { MachineClientInUseError, PgApplicationAccessRepository, makeAccessTargetRef } from "../src/modules/application-access/repository.js";
import { ApplicationAccessService } from "../src/modules/application-access/service.js";
import { listWhatsAppApplications } from "../src/modules/kirim/repository.js";

const { Pool } = pg;
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required for integration tests");

const pool = new Pool({ connectionString: databaseUrl });
const repository = new PgApplicationAccessRepository(pool);
const service = new ApplicationAccessService(repository);
const actor = { kind: "human" as const, ref: "test:operator" };
const stagingUrl = "https://hcis-staging.sabilulquran.or.id";

beforeEach(async () => {
  await pool.query("TRUNCATE platform_audit_events, application_access, applications, kirim_consumers CASCADE");
  await service.upsertApplication({
    applicationKey: "hcis",
    name: "HCIS",
    canonicalUrl: stagingUrl,
    status: "active",
    actor,
  });
});

afterAll(async () => {
  await pool.end();
});

describe("Application Access", () => {
  it("stores the environment-local canonical URL for the application registry", async () => {
    await expect(service.listApplications()).resolves.toEqual([
      expect.objectContaining({
        applicationKey: "hcis",
        canonicalUrl: stagingUrl,
        status: "active",
      }),
    ]);
  });

  it("returns UNKNOWN_APPLICATION for an unregistered application", async () => {
    await expect(
      service.checkAccess(
        {
          issuer: "https://login.sabilulquran.or.id/realms/sq-staff-staging",
          subject: "user-unknown-app",
        },
        "spmb",
      ),
    ).resolves.toEqual({
      allowed: false,
      applicationKey: "spmb",
      decision: "UNKNOWN_APPLICATION",
    });
  });

  it("denies, grants, then revokes one exact issuer+subject", async () => {
    const identity = {
      issuer: "https://login.sabilulquran.or.id/realms/sq-staff-staging",
      subject: "user-001",
    };

    await expect(service.checkAccess(identity, "hcis")).resolves.toMatchObject({
      allowed: false,
      decision: "NO_GRANT",
    });

    await service.grant({ identity, applicationKey: "hcis", actor, reason: "wave-1-test" });
    await expect(service.checkAccess(identity, "hcis")).resolves.toEqual({
      allowed: true,
      applicationKey: "hcis",
      decision: "active_grant",
    });

    await service.revoke({ identity, applicationKey: "hcis", actor, reason: "test-revoke" });
    await expect(service.checkAccess(identity, "hcis")).resolves.toMatchObject({
      allowed: false,
      decision: "GRANT_REVOKED",
    });
  });

  it("keeps grant and revoke operations idempotent at the current-state level", async () => {
    const identity = {
      issuer: "https://login.sabilulquran.or.id/realms/sq-staff-staging",
      subject: "user-idempotent",
    };

    await service.grant({ identity, applicationKey: "hcis", actor });
    await service.grant({ identity, applicationKey: "hcis", actor });
    const granted = await service.getAccess(identity, "hcis");
    expect(granted).toMatchObject({ status: "active" });

    await service.revoke({ identity, applicationKey: "hcis", actor });
    await service.revoke({ identity, applicationKey: "hcis", actor });
    const revoked = await service.getAccess(identity, "hcis");
    expect(revoked).toMatchObject({ status: "revoked" });

    const count = await pool.query<{ count: string }>(
      `
        SELECT count(*)::text AS count
        FROM application_access aa
        JOIN applications a ON a.id = aa.application_id
        WHERE aa.identity_issuer = $1
          AND aa.identity_subject = $2
          AND a.application_key = 'hcis'
      `,
      [identity.issuer, identity.subject],
    );
    expect(count.rows[0]?.count).toBe("1");
  });

  it("does not collide the same subject from a different issuer", async () => {
    const allowed = {
      issuer: "https://login.sabilulquran.or.id/realms/sq-staff-staging",
      subject: "same-sub",
    };
    const otherIssuer = {
      issuer: "https://example.invalid/realms/other",
      subject: "same-sub",
    };

    await service.grant({ identity: allowed, applicationKey: "hcis", actor });
    await expect(service.checkAccess(allowed, "hcis")).resolves.toMatchObject({ allowed: true });
    await expect(service.checkAccess(otherIssuer, "hcis")).resolves.toMatchObject({
      allowed: false,
      decision: "NO_GRANT",
    });
  });

  it("denies access when the application is inactive", async () => {
    const identity = {
      issuer: "https://login.sabilulquran.or.id/realms/sq-staff-staging",
      subject: "user-002",
    };
    await service.grant({ identity, applicationKey: "hcis", actor });
    await service.upsertApplication({
      applicationKey: "hcis",
      name: "HCIS",
      canonicalUrl: stagingUrl,
      status: "inactive",
      actor,
    });

    await expect(service.checkAccess(identity, "hcis")).resolves.toMatchObject({
      allowed: false,
      decision: "APPLICATION_INACTIVE",
    });
  });

  it("writes an audit trail for application and access mutations", async () => {
    const identity = {
      issuer: "https://login.sabilulquran.or.id/realms/sq-staff-staging",
      subject: "user-003",
    };
    await service.grant({ identity, applicationKey: "hcis", actor, reason: "needed" });
    await service.revoke({ identity, applicationKey: "hcis", actor, reason: "removed" });

    const targetRef = makeAccessTargetRef(identity, "hcis");
    const audit = await service.listAudit(targetRef, 10);
    expect(audit.map((item) => item.action)).toEqual([
      "application_access.revoke",
      "application_access.grant",
    ]);
  });

  it("pages the audit trail newest first with a stable order, and counts every event", async () => {
    const identity = {
      issuer: "https://login.sabilulquran.or.id/realms/sq-staff-staging",
      subject: "user-004",
    };
    for (let round = 0; round < 3; round += 1) {
      await service.grant({ identity, applicationKey: "hcis", actor, reason: `needed ${round}` });
      await service.revoke({ identity, applicationKey: "hcis", actor, reason: `removed ${round}` });
    }
    const all = await service.listAudit(undefined, 200);
    // beforeEach's HCIS upsert plus at least the 6 access events.
    expect(all.length).toBeGreaterThanOrEqual(7);
    await expect(service.countAudit()).resolves.toBe(all.length);

    const pages: Array<typeof all> = [];
    for (let offset = 0; offset < all.length; offset += 3) {
      pages.push(await service.listAudit(undefined, 3, offset));
    }
    expect(pages.slice(0, -1).every((page) => page.length === 3)).toBe(true);
    // Pages concatenate to exactly the unpaged list: no event repeated or skipped.
    expect(pages.flat().map((item) => item.id)).toEqual(all.map((item) => item.id));
    await expect(service.listAudit(undefined, 3, all.length)).resolves.toEqual([]);
    // One look-ahead row above the page maximum is allowed; anything larger is refused.
    await expect(service.listAudit(undefined, 201)).resolves.toHaveLength(all.length);
    await expect(service.listAudit(undefined, 202)).rejects.toThrow();
    await expect(service.listAudit(undefined, 10, -1)).rejects.toThrow();
  });

  it("searches the whole trail over browser-visible fields only, and counts the matches", async () => {
    const identity = {
      issuer: "https://login.sabilulquran.or.id/realms/sq-staff-staging",
      subject: "subject-sentinel-777",
    };
    // The oldest event carries the unique reason; eight newer events push it past the first page of 3.
    await service.grant({ identity, applicationKey: "hcis", actor, reason: "alasan-unik 50%_x" });
    for (let round = 0; round < 4; round += 1) {
      await service.revoke({ identity, applicationKey: "hcis", actor, reason: `removed ${round}` });
      await service.grant({ identity, applicationKey: "hcis", actor, reason: `needed ${round}` });
    }
    // A raw event with a payload key the browser never sees, and a non-string value under an allowed key.
    await pool.query(
      `INSERT INTO platform_audit_events (id, actor_kind, actor_ref, action, target_type, target_ref, outcome, payload)
       VALUES (gen_random_uuid(), 'system', 'test:raw', 'raw.event', 'raw', 'raw-target-sentinel', 'noop', $1::jsonb)`,
      [JSON.stringify({ secretToken: "token-sentinel", whatsappCapable: true, status: "status-visible" })],
    );

    const unpaged = await service.listAudit(undefined, 3, 0);
    expect(unpaged.some((item) => item.payload.reason === "alasan-unik 50%_x")).toBe(false);

    // Found on the first page, and the total is the match count, not the whole trail.
    const found = await service.listAudit(undefined, 3, 0, "ALASAN-UNIK");
    expect(found.map((item) => item.payload.reason)).toEqual(["alasan-unik 50%_x"]);
    await expect(service.countAudit("alasan-unik")).resolves.toBe(1);

    // Paging and counting a broader search agree.
    const grants = await service.listAudit(undefined, 200, 0, "application_access.grant");
    expect(grants).toHaveLength(5);
    await expect(service.countAudit("application_access.grant")).resolves.toBe(5);
    expect((await service.listAudit(undefined, 2, 4, "application_access.grant")).map((item) => item.id)).toEqual(
      grants.slice(4).map((item) => item.id),
    );

    // LIKE wildcards are literal.
    await expect(service.countAudit("50%_x")).resolves.toBe(1);
    await expect(service.countAudit("%")).resolves.toBe(1);
    await expect(service.countAudit("_")).resolves.toBeGreaterThanOrEqual(1);
    await expect(service.countAudit("5_%")).resolves.toBe(0);

    // Allowed string payload values, actor and the ISO occurredAt text are searchable.
    await expect(service.countAudit("status-visible")).resolves.toBe(1);
    await expect(service.countAudit("test:raw")).resolves.toBe(1);
    const isoDay = found[0]!.occurredAt.slice(0, 10);
    await expect(service.countAudit(isoDay)).resolves.toBeGreaterThanOrEqual(1);

    // Never target_ref, never a payload key outside the allowlist, never key names, never a non-string value.
    await expect(service.countAudit("subject-sentinel-777")).resolves.toBe(0);
    await expect(service.countAudit("raw-target-sentinel")).resolves.toBe(0);
    await expect(service.countAudit("token-sentinel")).resolves.toBe(0);
    await expect(service.countAudit("secretToken")).resolves.toBe(0);
    await expect(service.countAudit("whatsappCapable")).resolves.toBe(0);
    await expect(service.listAudit(undefined, 10, 0, "subject-sentinel-777")).resolves.toEqual([]);

    // A blank search is no search; an over-long one is refused.
    await expect(service.countAudit("  ")).resolves.toBe(await service.countAudit());
    await expect(service.countAudit("x".repeat(121))).rejects.toThrow();
  });
});

// ADR-0011 amendment 2026-11-16: applications outside SQ Core are registered from the GUI and get
// a Kirim SQ card like a module (KIRIM-IMPL-003 K-2), through the same registry upsert.
describe("Application registry: kind and WhatsApp lewat Kirim", () => {
  const samijaya = { applicationKey: "samijaya", name: "Samijaya", canonicalUrl: "https://samijaya.example.test", status: "active" as const, actor };

  it("stores kind luar, but only a Suite application (kind modul) gets a Kirim card", async () => {
    const stored = await service.upsertApplication({ ...samijaya, kind: "luar", whatsapp: { capable: true, machineClientId: "samijaya" } });
    expect(stored).toMatchObject({ kind: "luar", whatsappCapable: true, machineClientId: "samijaya" });
    // ADR-0011 amendment 2026-11-17: outside applications use the gateway card and API keys, so no card here.
    await expect(listWhatsAppApplications(pool)).resolves.toEqual([]);
    await service.upsertApplication({ ...samijaya, kind: "modul" });
    await expect(listWhatsAppApplications(pool)).resolves.toEqual([
      expect.objectContaining({ applicationKey: "samijaya", name: "Samijaya", machineClientId: "samijaya", status: "active" }),
    ]);
    // The existing module stays `modul` and off the Kirim list.
    const hcis = (await service.listApplications()).find((application) => application.applicationKey === "hcis");
    expect(hcis).toMatchObject({ kind: "modul", whatsappCapable: false, machineClientId: null });
  });

  it("keeps the stored kind and WhatsApp registration when an upsert leaves them out", async () => {
    await service.upsertApplication({ ...samijaya, kind: "luar", whatsapp: { capable: true, machineClientId: "samijaya" } });
    const again = await service.upsertApplication({ ...samijaya, name: "Samijaya Store" });
    expect(again).toMatchObject({ name: "Samijaya Store", kind: "luar", whatsappCapable: true, machineClientId: "samijaya" });
    const off = await service.upsertApplication({ ...samijaya, kind: "modul", whatsapp: { capable: false, machineClientId: null } });
    expect(off).toMatchObject({ kind: "modul", whatsappCapable: false, machineClientId: null });
    await expect(listWhatsAppApplications(pool)).resolves.toEqual([]);
  });

  it("refuses WhatsApp without a machine client and a client id that another application holds", async () => {
    await expect(service.upsertApplication({ ...samijaya, whatsapp: { capable: true, machineClientId: null } })).rejects.toThrow();
    await service.upsertApplication({ ...samijaya, whatsapp: { capable: true, machineClientId: "samijaya" } });
    await expect(
      service.upsertApplication({ applicationKey: "toko-lain", name: "Toko lain", canonicalUrl: "https://toko.example.test", status: "active", actor, whatsapp: { capable: true, machineClientId: "samijaya" } }),
    ).rejects.toBeInstanceOf(MachineClientInUseError);
    // The refused upsert left nothing behind.
    expect((await service.listApplications()).map((application) => application.applicationKey)).toEqual(["hcis", "samijaya"]);
  });

  it("moves the application's Kirim consumer to the new machine client", async () => {
    await service.upsertApplication({ ...samijaya, whatsapp: { capable: true, machineClientId: "samijaya" } });
    await pool.query("INSERT INTO kirim_consumers (id, client_id, nama, application_key) VALUES (gen_random_uuid(), 'samijaya', 'samijaya', 'samijaya')");
    await service.upsertApplication({ ...samijaya, whatsapp: { capable: true, machineClientId: "samijaya-api" } });
    const consumer = await pool.query<{ client_id: string }>("SELECT client_id FROM kirim_consumers WHERE application_key = 'samijaya'");
    expect(consumer.rows[0]?.client_id).toBe("samijaya-api");
  });

  it("audits the kind and WhatsApp fields of the upsert without a secret", async () => {
    await service.upsertApplication({ ...samijaya, kind: "luar", whatsapp: { capable: true, machineClientId: "samijaya" } });
    const audit = await service.listAudit("samijaya", 5);
    expect(audit[0]).toMatchObject({ action: "application.upsert", payload: { kind: "luar", whatsappCapable: true, machineClientId: "samijaya" } });
  });
});
