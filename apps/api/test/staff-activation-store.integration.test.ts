import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { lifecycleTargetRef } from "../src/modules/staff-lifecycle/audit.js";
import {
  PgStaffActivationStore,
  hashActivationToken,
  type ActivationIdentity,
} from "../src/modules/staff-activation/store.js";

/**
 * HUB-IMPL-027 against the real schema. The in-memory store in staff-activation-link.test.ts
 * re-implements the rules in TypeScript, so it cannot show what the partial unique index, the
 * advisory lock, or `reopen`'s guard actually do when two calls arrive at once. This file runs
 * them on Postgres, where the two-door rule is actually enforced.
 */

const { Pool } = pg;
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required for integration tests");

const pool = new Pool({ connectionString: databaseUrl });
const store = new PgStaffActivationStore(pool);

const IDENTITY: ActivationIdentity = {
  issuer: "https://login.sabilulquran.or.id/realms/sq-staff-itest",
  subject: "11111111-2222-3333-4444-5555activation",
};

function issue(channel: "whatsapp" | "email" = "whatsapp") {
  return store.issueLink({
    identity: IDENTITY,
    employeeNumber: "19870099",
    channel,
    contactHint: "62•••••1234",
    issuedByRef: "account:00000000-0000-4000-8000-000000000001",
    issuedByClient: "hcis-api",
    ttlMinutes: 720,
  });
}

beforeEach(async () => {
  await pool.query("DELETE FROM staff_activation_links WHERE identity_issuer = $1", [IDENTITY.issuer]);
  await pool.query("DELETE FROM staff_contacts WHERE identity_issuer = $1", [IDENTITY.issuer]);
  await pool.query("DELETE FROM platform_audit_events WHERE target_ref = $1", [lifecycleTargetRef(IDENTITY)]);
});

afterAll(async () => {
  await pool.end();
});

describe("HUB-IMPL-027 activation link store on Postgres", () => {
  it("stores only the hash, and finds the row by the raw token", async () => {
    const link = await issue();
    const stored = await pool.query<{ token_hash: string }>(
      "SELECT token_hash FROM staff_activation_links WHERE id = $1",
      [link.id],
    );
    expect(stored.rows[0]?.token_hash).toBe(hashActivationToken(link.token));
    expect(stored.rows[0]?.token_hash).not.toBe(link.token);
    expect((await store.findLiveByToken(link.token))?.id).toBe(link.id);
  });

  it("waits its turn instead of racing another issue for the same identity", async () => {
    // Without the lock, two issues that overlap both find nothing to revoke, both insert, and the
    // loser dies on staff_activation_links_live_idx with an opaque 500 in the HC panel -- HC
    // double-clicking "buat tautan" is enough. Holding the same lock from outside proves the
    // transaction really takes it: the issue cannot start until the holder lets go.
    const holder = await pool.connect();
    let settled = false;
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT pg_advisory_xact_lock(hashtext($1 || E'\n' || $2))", [
        IDENTITY.issuer,
        IDENTITY.subject,
      ]);
      const pending = issue().then((link) => {
        settled = true;
        return link;
      });
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(settled).toBe(false);
      await holder.query("ROLLBACK");
      await expect(pending).resolves.toMatchObject({ token: expect.any(String) });
    } finally {
      await holder.query("ROLLBACK").catch(() => undefined);
      holder.release();
    }

    // And the invariant the lock protects still holds afterwards.
    await issue();
    const live = await pool.query(
      `SELECT id FROM staff_activation_links
        WHERE identity_issuer = $1 AND consumed_at IS NULL AND revoked_at IS NULL`,
      [IDENTITY.issuer],
    );
    expect(live.rowCount).toBe(1);
  });

  it("retires the previous link when HC issues a replacement", async () => {
    const first = await issue();
    await issue();
    // Sebab matinya ikut keluar dari pencarian token, bukan hanya tersimpan di tabel: itulah yang
    // dipakai layanan untuk memilih kalimat yang benar bagi pegawai yang memegang tautan lama.
    expect(await store.findLiveByToken(first.token)).toMatchObject({
      id: first.id,
      revokedReason: "superseded",
    });
    const retired = await pool.query<{ revoked_reason: string }>(
      "SELECT revoked_reason FROM staff_activation_links WHERE id = $1",
      [first.id],
    );
    expect(retired.rows[0]?.revoked_reason).toBe("superseded");
  });

  it("claims a link exactly once", async () => {
    const link = await issue();
    const [a, b] = await Promise.all([store.consume(link.id), store.consume(link.id)]);
    expect([a, b].filter(Boolean)).toHaveLength(1);
  });

  it("does not reopen a claimed link once a replacement is live", async () => {
    // reopen() runs when the Keycloak write did not happen. If HC issued a replacement while that
    // call hung, putting this one back would mean two live links -- and would fail on the index.
    const first = await issue();
    expect(await store.consume(first.id)).toBe(true);
    await issue();
    await expect(store.reopen(first.id)).resolves.toBeUndefined();
    const live = await pool.query(
      `SELECT id FROM staff_activation_links
        WHERE identity_issuer = $1 AND consumed_at IS NULL AND revoked_at IS NULL`,
      [IDENTITY.issuer],
    );
    expect(live.rowCount).toBe(1);
    expect(live.rows[0]?.id).not.toBe(first.id);
  });

  it("reopens a claimed link when nothing has taken its place", async () => {
    const link = await issue();
    expect(await store.consume(link.id)).toBe(true);
    await store.reopen(link.id);
    expect(await store.findLiveByToken(link.token)).toMatchObject({ consumedAt: null });
  });

  it("will not claim an expired link", async () => {
    const link = await issue();
    await pool.query("UPDATE staff_activation_links SET expires_at = now() - interval '1 minute' WHERE id = $1", [
      link.id,
    ]);
    expect(await store.consume(link.id)).toBe(false);
  });

  it("reads contacts back one row per channel, in batch", async () => {
    await store.recordContact({
      identity: IDENTITY,
      channel: "whatsapp",
      value: "628000000000",
      verifiedAt: new Date(),
      method: "activation_link_whatsapp",
    });
    await store.recordContact({
      identity: IDENTITY,
      channel: "email",
      value: "pegawai@example.test",
      verifiedAt: null,
      method: "revoked_for_whatsapp_activation",
    });
    // Same channel again: the row is replaced, never added to.
    await store.recordContact({
      identity: IDENTITY,
      channel: "email",
      value: "pegawai.baru@example.test",
      verifiedAt: null,
      method: "revoked_for_whatsapp_activation",
    });
    const single = await store.contactsFor(IDENTITY);
    expect(single).toHaveLength(2);
    expect(single.find((item) => item.channel === "email")?.value).toBe("pegawai.baru@example.test");
    expect(single.find((item) => item.channel === "whatsapp")?.verifiedAt).not.toBeNull();

    const batch = await store.contactsForMany([IDENTITY, { issuer: IDENTITY.issuer, subject: "tidak-ada" }]);
    expect(batch.size).toBe(1);
  });

  it("reads back when Keycloak was last asked to e-mail a password link", async () => {
    expect(await store.lastPasswordEmailAt(IDENTITY)).toBeNull();
    await pool.query(
      `INSERT INTO platform_audit_events (id, actor_kind, actor_ref, action, target_type, target_ref, outcome, payload)
       VALUES (gen_random_uuid(), 'service', 'itest', 'staff_identity.password_initialization',
               'staff_identity', $1, 'succeeded', '{}'::jsonb)`,
      [lifecycleTargetRef(IDENTITY)],
    );
    const seen = await store.lastPasswordEmailAt(IDENTITY);
    expect(seen).toBeInstanceOf(Date);
    expect(Date.now() - (seen as Date).getTime()).toBeLessThan(60_000);
  });
});

/**
 * HUB-IMPL-028 §2 — syarat mutlaknya: jaminan saling menggugurkan tidak boleh melemah ketika
 * tautan surel pindah ke tabel yang sama. Uji ini menegakkannya di kedua arah pada Postgres, di
 * mana indeks parsial dan advisory lock benar-benar berjalan.
 */
/**
 * HUB-IMPL-028 dulu menuntut satu tautan hidup per identitas **lintas saluran**, dan tiga uji di
 * sini menegaskannya. ACT-PAR-001 (keputusan owner 24 Des 2026) membatalkan tuntutan itu: justru
 * pasangan di saluran lain harus hidup. Ketiganya diganti, bukan dihapus diam-diam -- yang dijaga
 * sekarang adalah bentuk barunya, satu tautan hidup **per saluran**.
 */
describe("HUB-IMPL-028/ACT-PAR-001 satu tautan hidup per saluran", () => {
  it("tautan surel tidak lagi mencabut tautan WhatsApp yang hidup", async () => {
    const whatsapp = await issue("whatsapp");
    const email = await issue("email");

    const wa = await store.findLiveByToken(whatsapp.token);
    expect(wa?.revokedAt).toBeNull();
    const surel = await store.findLiveByToken(email.token);
    expect(surel?.channel).toBe("email");
    expect(surel?.revokedAt).toBeNull();
  });

  it("tautan WhatsApp tidak lagi mencabut tautan surel yang hidup", async () => {
    const email = await issue("email");
    const whatsapp = await issue("whatsapp");

    expect((await store.findLiveByToken(email.token))?.revokedAt).toBeNull();
    expect((await store.findLiveByToken(whatsapp.token))?.revokedAt).toBeNull();
  });

  it("tidak pernah memegang dua tautan hidup di satu saluran", async () => {
    await issue("whatsapp");
    await issue("email");
    await issue("whatsapp");
    const open = await pool.query<{ channel: string; count: string }>(
      `SELECT channel, count(*)::text AS count FROM staff_activation_links
        WHERE identity_issuer = $1 AND identity_subject = $2
          AND consumed_at IS NULL AND revoked_at IS NULL
        GROUP BY channel ORDER BY channel`,
      [IDENTITY.issuer, IDENTITY.subject],
    );
    // Dua baris hidup, satu per saluran -- bukan satu, dan bukan dua di saluran yang sama.
    expect(open.rows.map((row) => [row.channel, row.count])).toEqual([["email", "1"], ["whatsapp", "1"]]);
  });

  it("an e-mail link can only be redeemed once", async () => {
    const email = await issue("email");
    expect(await store.consume(email.id)).toBe(true);
    expect(await store.consume(email.id)).toBe(false);
    const row = await store.findLiveByToken(email.token);
    expect(row?.consumedAt).not.toBeNull();
  });
});

/**
 * ACT-PAR-001 terhadap skema sungguhan. Aturannya hidup di dua tempat yang hanya PostgreSQL bisa
 * membuktikannya: indeks parsial unik per saluran, dan transaksi di `consume` yang mematikan
 * pasangan. Store tiruan di `staff-activation-link.test.ts` menulis ulang aturan itu dalam
 * TypeScript, jadi ia tidak bisa menunjukkan keduanya.
 */
describe("ACT-PAR-001 pasangan tautan di PostgreSQL", () => {
  async function hidup() {
    const rows = await pool.query<{ channel: string; revoked_reason: string | null; consumed_at: Date | null }>(
      `SELECT channel, revoked_reason, consumed_at FROM staff_activation_links
        WHERE identity_issuer = $1 AND identity_subject = $2
        ORDER BY channel`,
      [IDENTITY.issuer, IDENTITY.subject],
    );
    return rows.rows;
  }

  it("membiarkan tautan WhatsApp dan surel hidup berdampingan", async () => {
    // Inilah yang dulu mustahil: indeks lama unik atas (issuer, subject) selama tautan hidup,
    // sehingga menerbitkan yang kedua akan mencabut yang pertama.
    const wa = await issue("whatsapp");
    const email = await issue("email");

    const semua = await hidup();
    expect(semua).toHaveLength(2);
    expect(semua.every((row) => row.revoked_reason === null)).toBe(true);
    expect(await store.findLiveByToken(wa.token)).not.toBeNull();
    expect(await store.findLiveByToken(email.token)).not.toBeNull();
  });

  it("memakai satu tautan mematikan pasangannya, dan hanya pasangannya", async () => {
    const wa = await issue("whatsapp");
    const email = await issue("email");

    expect(await store.consume(wa.id)).toBe(true);

    const semua = await hidup();
    const surel = semua.find((row) => row.channel === "email")!;
    const whatsapp = semua.find((row) => row.channel === "whatsapp")!;
    expect(surel.revoked_reason).toBe("paired_link_used");
    // Yang dipakai tidak boleh ikut tercabut oleh pernyataannya sendiri.
    expect(whatsapp.revoked_reason).toBeNull();
    expect(whatsapp.consumed_at).not.toBeNull();
    expect(await store.usedChannel(IDENTITY)).toBe("whatsapp");
    void email;
  });

  it("kirim ulang di saluran yang sama hanya mencabut saluran itu", async () => {
    await issue("whatsapp");
    const email = await issue("email");
    await issue("whatsapp");

    const semua = await hidup();
    // Dua WhatsApp: yang lama 'superseded', yang baru hidup. Surelnya tidak tersentuh.
    expect(semua.filter((row) => row.channel === "whatsapp" && row.revoked_reason === "superseded")).toHaveLength(1);
    expect(semua.filter((row) => row.channel === "whatsapp" && row.revoked_reason === null)).toHaveLength(1);
    expect(await store.findLiveByToken(email.token)).not.toBeNull();
  });

  it("menolak tautan kedua yang hidup di saluran yang sama", async () => {
    // Penjagaan ini tetap ada: indeks parsial unik kini per (issuer, subject, channel).
    await issue("whatsapp");
    await pool.query(
      `INSERT INTO staff_activation_links (
         id, identity_issuer, identity_subject, employee_number, token_hash,
         channel, issued_by_ref, issued_by_client, expires_at
       ) VALUES (gen_random_uuid(), $1, $2, '19870099', 'hash-sintetis-a',
         'whatsapp', 'account:x', 'hcis-api', now() + interval '1 hour')`,
      [IDENTITY.issuer, IDENTITY.subject],
    ).then(
      () => { throw new Error("indeks seharusnya menolak tautan WhatsApp kedua yang hidup"); },
      (error: { code?: string }) => { expect(error.code).toBe("23505"); },
    );
  });

  it("memakai tautan yang sudah dicabut tidak mengubah apa pun", async () => {
    const wa = await issue("whatsapp");
    await issue("email");
    await store.consume(wa.id);
    const surel = (await pool.query<{ id: string }>(
      "SELECT id FROM staff_activation_links WHERE identity_issuer=$1 AND channel='email'",
      [IDENTITY.issuer])).rows[0]!;

    // Pasangannya sudah mati; mengklaimnya harus gagal, bukan membalik keadaan.
    expect(await store.consume(surel.id)).toBe(false);
    expect(await store.usedChannel(IDENTITY)).toBe("whatsapp");
  });
});

describe("ACT-PAR-001 pemulihan dan keadaan yang dibaca panel", () => {
  it("memulihkan pasangannya ketika klaimnya dibatalkan", async () => {
    // `complete()` mengklaim tautan dulu, baru menulis kata sandi ke Keycloak. Kata sandi yang
    // ditolak memanggil `reopen`. Tanpa pemulihan pasangan, akun yang **belum** aktif
    // meninggalkan tautan surel mati selamanya -- dan pemiliknya dijawab "akun sudah diaktifkan
    // lewat WhatsApp, silakan masuk", kalimat yang tidak benar dan menyuruhnya berhenti mencoba.
    const wa = await issue("whatsapp");
    const surel = await issue("email");
    expect(await store.consume(wa.id)).toBe(true);
    await store.reopen(wa.id);

    const rows = await pool.query<{ channel: string; revoked_reason: string | null; consumed_at: Date | null }>(
      `SELECT channel, revoked_reason, consumed_at FROM staff_activation_links
        WHERE identity_issuer = $1 ORDER BY channel`,
      [IDENTITY.issuer],
    );
    expect(rows.rows.every((row) => row.revoked_reason === null && row.consumed_at === null)).toBe(true);
    expect(await store.findLiveByToken(surel.token)).not.toBeNull();
    expect(await store.findLiveByToken(wa.token)).not.toBeNull();
  });

  it("tidak memulihkan tautan yang mati karena alasannya sendiri", async () => {
    const wa = await issue("whatsapp");
    await issue("email");
    await store.revokeLive(IDENTITY, "send_failed", undefined, "email");
    expect(await store.consume(wa.id)).toBe(true);
    await store.reopen(wa.id);

    const surel = await pool.query<{ revoked_reason: string | null }>(
      "SELECT revoked_reason FROM staff_activation_links WHERE identity_issuer = $1 AND channel = 'email'",
      [IDENTITY.issuer],
    );
    expect(surel.rows[0]?.revoked_reason).toBe("send_failed");
  });

  it("menyebut tautan WhatsApp yang hidup, bukan tautan surel yang gagal terkirim", async () => {
    // Inilah yang membuat panel berkata "tautan kedaluwarsa" padahal tautan WhatsApp-nya hidup
    // 12 jam lagi: surel selalu terbit belakangan, jadi "yang terbaru" selalu surel.
    await issue("whatsapp");
    await issue("email");
    await store.revokeLive(IDENTITY, "send_failed", undefined, "email");

    const keadaan = (await store.latestLinks([IDENTITY])).get(`${IDENTITY.issuer}\n${IDENTITY.subject}`)!;
    expect(keadaan.channel).toBe("whatsapp");
    expect(keadaan.revokedAt).toBeNull();
    expect(keadaan.semua.map((item) => item.channel).sort()).toEqual(["email", "whatsapp"]);
  });

  it("menyebut tautan yang sudah dipakai lebih dulu daripada yang masih hidup", async () => {
    const wa = await issue("whatsapp");
    await store.consume(wa.id);
    await issue("email");

    const keadaan = (await store.latestLinks([IDENTITY])).get(`${IDENTITY.issuer}\n${IDENTITY.subject}`)!;
    // Akunnya aktif: itu fakta terpenting, dan tautan surel yang terbit sesudahnya tidak mengubahnya.
    expect(keadaan.channel).toBe("whatsapp");
    expect(keadaan.consumedAt).not.toBeNull();
  });
});
