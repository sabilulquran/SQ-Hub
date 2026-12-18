import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";

import { exportJWK, generateKeyPair, SignJWT } from "jose";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { buildApp } from "../src/app.js";
import { PgApplicationAccessRepository } from "../src/modules/application-access/repository.js";
import { ApplicationAccessService } from "../src/modules/application-access/service.js";
import { HubAuthError, type HubAuthRuntime } from "../src/modules/hub-auth/service.js";
import type { KirimConfig } from "../src/modules/kirim/config.js";
import { columnAad, KirimCrypto, signKirimWebhook } from "../src/modules/kirim/crypto.js";
import { enqueueWebhook } from "../src/modules/kirim/repository.js";
import { createKirimModule, pgEngineMediaRefs, type KirimModule } from "../src/modules/kirim/module.js";
import { JalurPesanProvider } from "../src/modules/kirim/providers/jalurpesan.js";
import { LogProvider } from "../src/modules/kirim/providers/log.js";
import type { KirimProvider, ProviderName } from "../src/modules/kirim/providers/types.js";
import { verifyKeyCanaries } from "../src/modules/kirim/service.js";
import { KirimWebhookSender } from "../src/modules/kirim/webhooks.js";
import { KirimHistoryImport, queueStoredImport } from "../src/modules/kirim/history-import.js";
import { KirimSendWorker } from "../src/modules/kirim/worker.js";
import { JalurPesanStub, receiptPayload, receivedPayload } from "./kirim.fixture.js";

const { Pool } = pg;
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required for integration tests");

const pool = new Pool({ connectionString: databaseUrl });
const stub = new JalurPesanStub();
const ORIGIN = "https://kirim.sabilulquran.or.id";
const AUDIENCE = "sq-hub-kirim";
const PHONE = "+6281234567890";
const BODY_TEXT = "Assalamu'alaikum, tautan pendaftaran Ananda: https://spmb.sabilulquran.or.id/d/abc";

let jwksServer: Server;
let issuer: string;
let privateKey: CryptoKey;
let mediaRoot: string;
let config: KirimConfig;
let kirim: KirimModule;
let app: ReturnType<typeof buildApp>;
let providers: Record<ProviderName, KirimProvider>;
const logLines: string[] = [];
const kirimLogs: Array<Record<string, unknown>> = [];
const webhookCalls: Array<{ url: string; body: string; headers: Record<string, string> }> = [];
let webhookStatus = 200;
const sessions = new Map<string, { issuer: string; subject: string; displayName: string }>();
const accessService = new ApplicationAccessService(new PgApplicationAccessRepository(pool));

/**
 * HUB-IMPL-025 §4.3: the runtime is given the request's cookies now, so the fake picks the
 * session cookie out of them just as the real service does.
 */
function sessionTokenFrom(cookies: { header?: string | undefined }, name: string): string | null {
  return new RegExp(`(?:^|;\\s*)${name}=([^;]*)`).exec(cookies.header ?? "")?.[1] ?? null;
}

const adminAuth: HubAuthRuntime = {
  async getSession(cookies) {
    const token = sessionTokenFrom(cookies, "sq_kirim_session");
    const session = token ? sessions.get(token) : undefined;
    if (!session) throw new HubAuthError(401, "UNAUTHENTICATED", "no session");
    return { ...session, sessionId: randomUUID(), username: null, email: null, emailVerified: null, accountRefreshTokenCiphertext: null, createdAt: new Date(), expiresAt: new Date(Date.now() + 3600_000), steppedUpAt: null, oidcSid: null };
  },
  beginLogin: () => Promise.reject(new Error("not used")),
  completeLogin: () => Promise.reject(new Error("not used")),
  getWorkspace: () => Promise.reject(new Error("not used")),
  getAccountAccess: () => Promise.reject(new Error("not used")),
  logout: () => Promise.reject(new Error("not used")),
  revokeOidcSession: () => Promise.reject(new Error("not used")),
  clearTransactionCookie: () => "",
};

async function token(input: { azp: string; aud?: string; serviceAccount?: boolean }) {
  return new SignJWT({ azp: input.azp, ...(input.serviceAccount === false ? {} : { client_id: input.azp }) })
    .setProtectedHeader({ alg: "RS256", kid: "kirim-test" })
    .setIssuer(issuer)
    .setAudience(input.aud ?? AUDIENCE)
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(privateKey);
}

async function send(clientId: string, body: Record<string, unknown>, key: string = randomUUID()) {
  return app.inject({
    method: "POST",
    url: "/internal/kirim/messages",
    headers: { authorization: `Bearer ${await token({ azp: clientId })}`, "idempotency-key": key },
    payload: body,
  });
}

function worker(options: { random?: () => number } = {}) {
  return new KirimSendWorker(pool, kirim.crypto, kirim.service, providers, { random: options.random ?? (() => 0), log: (entry) => kirimLogs.push(entry) });
}

async function outboxFor(messageId: string) {
  const result = await pool.query<{ id: string; status: string; attempts: number; errorCode: string | null; nextAttemptAt: Date; expiresAt: Date; createdAt: Date }>(
    `SELECT id, status, attempts, error_code AS "errorCode", next_attempt_at AS "nextAttemptAt", expires_at AS "expiresAt", created_at AS "createdAt"
     FROM kirim_outbox WHERE message_id = $1`,
    [messageId],
  );
  return result.rows[0]!;
}

async function makeDue() {
  await pool.query("UPDATE kirim_outbox SET next_attempt_at = now() - interval '1 second' WHERE status = 'antre'");
}

async function webhookPayloads(type?: string) {
  const rows = await pool.query<{ id: string; payloadEnc: string; eventType: string }>(
    `SELECT id, payload_enc AS "payloadEnc", event_type AS "eventType" FROM kirim_webhook_deliveries ORDER BY created_at, id`,
  );
  return rows.rows
    .filter((row) => !type || row.eventType === type)
    .map((row) => JSON.parse(kirim.crypto.open(row.payloadEnc, columnAad("kirim_webhook_deliveries", "payload_enc", row.id))) as { event_id: string; type: string; data: Record<string, unknown> });
}

async function auditCount() {
  return Number((await pool.query<{ count: string }>("SELECT count(*) AS count FROM kirim_audit")).rows[0]!.count);
}

function admin(method: "GET" | "POST" | "PATCH" | "DELETE", url: string, options: { session?: string; origin?: string | null; payload?: unknown } = {}) {
  return app.inject({
    method,
    url: `/admin/kirim${url}`,
    headers: {
      cookie: `sq_kirim_session=${options.session ?? "admin-session"}`,
      ...(options.origin === null ? {} : { origin: options.origin ?? ORIGIN }),
    },
    ...(options.payload !== undefined ? { payload: options.payload as Record<string, unknown> } : {}),
  });
}

beforeAll(async () => {
  const pair = await generateKeyPair("RS256", { extractable: true });
  privateKey = pair.privateKey;
  const jwk = await exportJWK(pair.publicKey);
  Object.assign(jwk, { kid: "kirim-test", alg: "RS256", use: "sig" });
  jwksServer = createServer((request, response) => {
    response.writeHead(request.url?.endsWith("/protocol/openid-connect/certs") ? 200 : 404, { "content-type": "application/json" });
    response.end(JSON.stringify({ keys: [jwk] }));
  });
  await new Promise<void>((resolve) => jwksServer.listen(0, "127.0.0.1", resolve));
  const address = jwksServer.address();
  if (!address || typeof address === "string") throw new Error("jwks server did not bind");
  issuer = `http://127.0.0.1:${address.port}/realms/sq-staff`;
  await stub.start();
  mediaRoot = await mkdtemp(join(tmpdir(), "kirim-media-"));
  process.env.KIRIM_CONSUMER_SECRET_SPMB = "spmb-webhook-secret";
  process.env.KIRIM_CONSUMER_SECRET_HCIS = "hcis-webhook-secret";
});

afterAll(async () => {
  await app?.close();
  await stub.stop();
  await new Promise<void>((resolve) => jwksServer.close(() => resolve()));
  await rm(mediaRoot, { recursive: true, force: true });
  await pool.end();
});

beforeEach(async () => {
  await pool.query(`TRUNCATE kirim_audit, kirim_admins, kirim_webhook_deliveries, kirim_events, kirim_optouts, kirim_media_engine_refs,
    kirim_outbox, kirim_messages, kirim_media, kirim_conversations, kirim_routes, kirim_devices, kirim_consumers, kirim_key_canaries CASCADE`);
  await pool.query("TRUNCATE platform_audit_events, application_access, applications CASCADE");
  stub.reset();
  stub.addTenant("spmb");
  logLines.length = 0;
  kirimLogs.length = 0;
  webhookCalls.length = 0;
  webhookStatus = 200;
  sessions.clear();

  config = {
    tokenAudience: AUDIENCE,
    dataKeys: [{ kid: "k1", key: randomBytes(32) }],
    lookupKey: randomBytes(32),
    mediaRoot,
    inboundMediaMaxBytes: 64 * 1024,
    workerIntervalMs: 2000,
    eventPullIntervalMs: 60000,
    jalurpesan: { baseUrl: stub.baseUrl, platformKey: "platform-key", webhookSecret: "jp-webhook-secret" },
    admin: { clientId: "kirim-sq", clientSecret: "unused", publicOrigin: ORIGIN },
  };
  providers = {
    log: new LogProvider((entry) => kirimLogs.push(entry)),
    jalurpesan: new JalurPesanProvider({ baseUrl: stub.baseUrl, platformKey: "platform-key", timeoutMs: 500 }, pgEngineMediaRefs(pool, "jalurpesan")),
  };
  kirim = createKirimModule({
    pool,
    config,
    keycloakIssuer: issuer,
    access: accessService,
    adminAuth,
    providers,
    webhookTransport: async (request) => {
      webhookCalls.push({ url: request.url, body: request.body, headers: request.headers });
      return { status: webhookStatus };
    },
    log: (entry) => kirimLogs.push(entry),
  });
  await app?.close();
  app = buildApp({
    accessService,
    verifyMachineToken: async () => ({ clientId: "unused" }),
    kirim,
    logStream: new Writable({
      write(chunk, _encoding, callback) {
        logLines.push(String(chunk));
        callback();
      },
    }),
  });
  await verifyKeyCanaries(pool, kirim.crypto);

  const consumer = async (nama: string, clientId: string, webhook: string | null, ref: string | null, quota = 500) => {
    const id = randomUUID();
    await pool.query(
      `INSERT INTO kirim_consumers (id, client_id, nama, webhook_url, webhook_secret_ref, kuota_harian) VALUES ($1, $2, $3, $4, $5, $6)`,
      [id, clientId, nama, webhook, ref, quota],
    );
    return id;
  };
  const spmb = await consumer("spmb", "spmb-api", "http://127.0.0.1:3303/kirim/webhook", "KIRIM_CONSUMER_SECRET_SPMB");
  const hcis = await consumer("hcis", "hcis-api", "https://hcis.sabilulquran.or.id/api/kirim/webhook", "KIRIM_CONSUMER_SECRET_HCIS");
  const keluarga = await consumer("keluarga", "keluarga-api", null, null);
  const spmbDevice = randomUUID();
  await pool.query(
    `INSERT INTO kirim_devices (id, kode, label, pemilik_consumer_id, provider, provider_ref, status) VALUES
       ($1, 'spmb', 'SPMB resmi', $2, 'jalurpesan', 'spmb', 'tersambung'),
       ($3, 'hcis', 'HCIS', $4, 'log', NULL, 'tersambung')`,
    [spmbDevice, spmb, randomUUID(), hcis],
  );
  await pool.query("INSERT INTO kirim_routes (consumer_id, device_id, jenis) VALUES ($1, $2, 'kode')", [keluarga, spmbDevice]);
});

describe("POST /internal/kirim/messages (§5.1)", () => {
  it("rejects a token without the sq-hub-kirim audience with 401", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/internal/kirim/messages",
      headers: { authorization: `Bearer ${await token({ azp: "spmb-api", aud: "sq-hub-api" })}`, "idempotency-key": "k" },
      payload: { device: "spmb", jenis: "notifikasi", to: PHONE, text: "x" },
    });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ error: { code: "unauthenticated", message: expect.any(String) } });
  });

  it("rejects a client that is not a registered consumer with 403 consumer_unknown", async () => {
    const response = await send("karir-api", { device: "spmb", jenis: "notifikasi", to: PHONE, text: "x" });
    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe("consumer_unknown");
    await pool.query("UPDATE kirim_consumers SET aktif = false WHERE nama = 'spmb'");
    expect((await send("spmb-api", { device: "spmb", jenis: "notifikasi", to: PHONE, text: "x" })).statusCode).toBe(403);
  });

  it("requires an Idempotency-Key", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/internal/kirim/messages",
      headers: { authorization: `Bearer ${await token({ azp: "spmb-api" })}` },
      payload: { device: "spmb", jenis: "notifikasi", to: PHONE, text: "x" },
    });
    expect(response.statusCode).toBe(400);
  });

  it("answers the same key and body with the same message, and a changed body with 409", async () => {
    const body = { device: "spmb", jenis: "notifikasi", to: PHONE, text: BODY_TEXT, ref: "spmb:lead-1:link:v1" };
    const first = await send("spmb-api", body, "lead-1");
    const second = await send("spmb-api", { ...body }, "lead-1");
    expect(first.statusCode).toBe(202);
    expect(second.statusCode).toBe(202);
    expect(second.json()).toEqual(first.json());
    expect(first.json()).toEqual({ id: expect.any(String), status: "antre" });
    const count = await pool.query<{ count: string }>("SELECT count(*) AS count FROM kirim_messages");
    expect(count.rows[0]!.count).toBe("1");
    const conflict = await send("spmb-api", { ...body, text: "lain" }, "lead-1");
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json().error.code).toBe("idempotency_key_conflict");
  });

  it("returns each 422 code", async () => {
    const base = { device: "spmb", jenis: "notifikasi", to: PHONE, text: "x" };
    const optout = await app.inject({
      method: "POST",
      url: "/internal/kirim/optouts",
      headers: { authorization: `Bearer ${await token({ azp: "spmb-api" })}` },
      payload: { nomor: "0812-3456-7890", cakupan: "consumer", alasan: "Minta berhenti" },
    });
    expect(optout.json()).toEqual({ cakupan: "consumer", dibuat: true });
    const again = await app.inject({
      method: "POST",
      url: "/internal/kirim/optouts",
      headers: { authorization: `Bearer ${await token({ azp: "spmb-api" })}` },
      payload: { nomor: PHONE, cakupan: "consumer", alasan: "Minta berhenti" },
    });
    expect(again.json()).toEqual({ cakupan: "consumer", dibuat: false });
    const semua = await app.inject({
      method: "POST",
      url: "/internal/kirim/optouts",
      headers: { authorization: `Bearer ${await token({ azp: "spmb-api" })}` },
      payload: { nomor: PHONE, cakupan: "semua", alasan: "x" },
    });
    expect(semua.statusCode).toBe(400);

    const cases: Array<[string, () => Promise<{ statusCode: number; json: () => { error: { code: string } } }>]> = [
      ["optout", () => send("spmb-api", base)],
      ["route_denied", () => send("hcis-api", base)],
      ["route_denied", () => send("keluarga-api", base)],
      ["device_inactive", () => send("spmb-api", { ...base, device: "tidak-ada" })],
      ["invalid_number", () => send("spmb-api", { ...base, to: "12345" })],
      ["media_invalid", () => send("spmb-api", { device: "spmb", jenis: "notifikasi", to: "+6281111111111", media_id: randomUUID() })],
    ];
    for (const [code, run] of cases) {
      const response = await run();
      expect({ code, status: response.statusCode, body: response.json().error.code }).toEqual({ code, status: 422, body: code });
    }

    await pool.query("UPDATE kirim_devices SET status = 'nonaktif' WHERE kode = 'hcis'");
    expect((await send("hcis-api", { ...base, device: "hcis" })).json().error.code).toBe("device_inactive");

    await pool.query("UPDATE kirim_consumers SET kuota_harian = 1 WHERE nama = 'spmb'");
    expect((await send("spmb-api", { ...base, to: "+6281111111111" })).statusCode).toBe(202);
    expect((await send("spmb-api", { ...base, to: "+6282222222222" })).json().error.code).toBe("quota_exceeded");
  });

  it("lets kode ignore opt-out and send hours, caps expiry at 10 minutes and marks the body masked", async () => {
    await pool.query(
      `INSERT INTO kirim_optouts (id, nomor_hmac, cakupan, alasan, sumber) VALUES ($1, $2, 'semua', 'admin test', 'admin')`,
      [randomUUID(), kirim.crypto.lookup(`pn:${PHONE}`)],
    );
    // A send window that excludes now: kode must still go out.
    const hour = (new Date().getUTCHours() + 7) % 24;
    await pool.query("UPDATE kirim_devices SET jam_kirim_mulai = $1, jam_kirim_selesai = $2 WHERE kode = 'spmb'", hour < 12 ? ["13:00", "14:00"] : ["01:00", "02:00"]);
    const response = await send("keluarga-api", { device: "spmb", jenis: "kode", to: PHONE, text: "Kode Anda 482913", kedaluwarsa: new Date(Date.now() + 3600_000).toISOString() });
    expect(response.statusCode).toBe(202);
    const outbox = await outboxFor(response.json().id);
    expect(outbox.expiresAt.getTime() - outbox.createdAt.getTime()).toBeLessThanOrEqual(10 * 60_000 + 1000);
    const message = await pool.query<{ masked: boolean; jenis: string }>("SELECT body_disamarkan AS masked, jenis FROM kirim_messages WHERE id = $1", [response.json().id]);
    expect(message.rows[0]).toEqual({ masked: true, jenis: "kode" });
    expect((await pool.query("SELECT prioritas FROM kirim_outbox WHERE message_id = $1", [response.json().id])).rows[0]).toEqual({ prioritas: "kode" });
    expect((await send("spmb-api", { device: "spmb", jenis: "notifikasi", to: PHONE, text: "x" })).json().error.code).toBe("optout");

    await worker().runOnce();
    expect((await outboxFor(response.json().id)).status).toBe("diserahkan");
  });
});

describe("GET /internal/kirim/messages/:id (§6.1)", () => {
  it("shows status to the sender only, without body or full number", async () => {
    const created = await send("spmb-api", { device: "spmb", jenis: "notifikasi", to: PHONE, text: BODY_TEXT, ref: "spmb:lead-2" });
    const id = created.json().id;
    const own = await app.inject({ method: "GET", url: `/internal/kirim/messages/${id}`, headers: { authorization: `Bearer ${await token({ azp: "spmb-api" })}` } });
    expect(own.statusCode).toBe(200);
    expect(own.json()).toEqual({ id, ref: "spmb:lead-2", status: "antre", error_code: null, dry_run: false, updated_at: expect.any(String) });
    expect(own.body).not.toContain("81234567890");
    expect(own.body).not.toContain("tautan");
    const other = await app.inject({ method: "GET", url: `/internal/kirim/messages/${id}`, headers: { authorization: `Bearer ${await token({ azp: "hcis-api" })}` } });
    expect(other.statusCode).toBe(404);
  });
});

describe("POST /internal/kirim/media (§5.4)", () => {
  async function upload(file: Buffer, mime: string, device = "spmb") {
    const boundary = "----kirimtest";
    const payload = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="device"\r\n\r\n${device}\r\n`),
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="slip.pdf"\r\nContent-Type: ${mime}\r\n\r\n`),
      file,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    return app.inject({
      method: "POST",
      url: "/internal/kirim/media",
      headers: { authorization: `Bearer ${await token({ azp: "spmb-api" })}`, "content-type": `multipart/form-data; boundary=${boundary}` },
      payload,
    });
  }

  it("accepts a PDF, stores it encrypted with mode 0600 and lets a message use it", async () => {
    const pdf = Buffer.from("%PDF-1.7\nSlip gaji rahasia\n%%EOF");
    const response = await upload(pdf, "application/pdf");
    expect(response.statusCode).toBe(201);
    expect(response.json()).toEqual({ media_id: expect.any(String), sha256: expect.stringMatching(/^[0-9a-f]{64}$/), ukuran: pdf.length });
    const row = await pool.query<{ path: string }>("SELECT path FROM kirim_media WHERE id = $1", [response.json().media_id]);
    const stored = await readFile(join(mediaRoot, row.rows[0]!.path));
    expect(stored.includes(Buffer.from("Slip gaji rahasia"))).toBe(false);
    const sent = await send("spmb-api", { device: "spmb", jenis: "notifikasi", to: PHONE, media_id: response.json().media_id, caption: "Slip Oktober" });
    expect(sent.statusCode).toBe(202);
  });

  it("rejects a non-PDF, a file over 5 MiB and fake magic bytes", async () => {
    expect((await upload(Buffer.from("%PDF-1.7"), "image/png")).json().error.code).toBe("media_invalid");
    expect((await upload(Buffer.from("MZ not a pdf"), "application/pdf")).json().error.code).toBe("media_invalid");
    const big = Buffer.concat([Buffer.from("%PDF-1.7"), Buffer.alloc(5 * 1024 * 1024)]);
    const response = await upload(big, "application/pdf");
    expect(response.statusCode).toBe(422);
    expect(response.json().error.code).toBe("media_invalid");
    expect(Number((await pool.query<{ count: string }>("SELECT count(*) AS count FROM kirim_media")).rows[0]!.count)).toBe(0);
  });
});

describe("Send worker (§5.2)", () => {
  it("hands log messages over as dry_run without any engine call", async () => {
    const created = await send("hcis-api", { device: "hcis", jenis: "notifikasi", to: PHONE, text: "Slip gaji Oktober sudah tersedia" });
    const hour = (new Date().getUTCHours() + 7) % 24;
    if (hour < 6 || hour >= 21) await pool.query("UPDATE kirim_devices SET jam_kirim_mulai = '00:00', jam_kirim_selesai = '23:59' WHERE kode = 'hcis'");
    await worker().runOnce();
    expect(stub.requests).toHaveLength(0);
    const status = await pool.query<{ status: string; dryRun: boolean; providerMessageId: string }>(
      `SELECT status, dry_run AS "dryRun", provider_message_id AS "providerMessageId" FROM kirim_messages WHERE id = $1`,
      [created.json().id],
    );
    expect(status.rows[0]).toMatchObject({ status: "diserahkan", dryRun: true, providerMessageId: expect.stringMatching(/^log:kirim:/) });
    const events = await webhookPayloads("message.status");
    expect(events.at(-1)?.data).toEqual({ id: created.json().id, ref: null, status: "diserahkan", error_code: null, dry_run: true, conversation_id: expect.any(String) });
  });

  it("retries after 1, 5 and 30 minutes with the same engine key, then fails with message.status", async () => {
    await allDay();
    const created = await send("spmb-api", { device: "spmb", jenis: "notifikasi", to: PHONE, text: "x" });
    const delays: number[] = [];
    for (let attempt = 0; attempt < 4; attempt += 1) {
      stub.sendQueue.push({ status: 503, body: { success: false, error: "WhatsApp is not connected" } });
      const before = Date.now();
      await worker().runOnce();
      const outbox = await outboxFor(created.json().id);
      if (outbox.status === "antre") delays.push(Math.round((outbox.nextAttemptAt.getTime() - before) / 60_000));
      await makeDue();
    }
    expect(delays).toEqual([1, 5, 30]);
    const final = await outboxFor(created.json().id);
    expect(final).toMatchObject({ status: "gagal", attempts: 4, errorCode: "engine_unavailable" });
    const keys = stub.requests.filter((request) => request.path.endsWith("/messages")).map((request) => request.idempotencyKey);
    expect(keys).toEqual(Array(4).fill(`kirim:${final.id}`));
    const statuses = (await webhookPayloads("message.status")).map((event) => event.data.status);
    expect(statuses).toEqual(["gagal"]);
  });

  it("does not send twice after a restart in the middle of a lease", async () => {
    await allDay();
    const created = await send("spmb-api", { device: "spmb", jenis: "notifikasi", to: PHONE, text: "x" });
    const crashing: KirimProvider = {
      ...providers.jalurpesan,
      name: "jalurpesan",
      sendText: async (...args) => {
        await providers.jalurpesan.sendText(...args);
        throw new Error("process died after the engine accepted the message");
      },
    } as KirimProvider;
    await expect(new KirimSendWorker(pool, kirim.crypto, kirim.service, { log: providers.log, jalurpesan: crashing }).runOnce()).rejects.toThrow();
    // Still leased: a second process must not pick it up yet.
    await worker().runOnce();
    expect(stub.requests.filter((request) => request.path.endsWith("/messages"))).toHaveLength(1);
    // Lease expires; the retry reuses kirim:<outbox_id>, so the engine answers with the same message.
    await makeDue();
    await worker().runOnce();
    const outbox = await outboxFor(created.json().id);
    expect(outbox.status).toBe("diserahkan");
    expect([...stub.sendsByKey.keys()]).toEqual([`kirim:${outbox.id}`]);
    expect(stub.messageIdByKey.size).toBe(1);
  });

  it("pauses only the disconnected number and notifies its consumers", async () => {
    await allDay();
    const spmb = await send("spmb-api", { device: "spmb", jenis: "notifikasi", to: PHONE, text: "x" });
    const hcis = await send("hcis-api", { device: "hcis", jenis: "notifikasi", to: PHONE, text: "y" });
    stub.sendQueue.push({ status: 404, body: { success: false, error: "Tenant device not found" } });
    await worker().runOnce();
    expect((await outboxFor(spmb.json().id))).toMatchObject({ status: "antre", attempts: 0 });
    expect((await outboxFor(hcis.json().id)).status).toBe("diserahkan");
    expect((await pool.query("SELECT status FROM kirim_devices WHERE kode = 'spmb'")).rows[0]).toEqual({ status: "terputus" });
    const deviceEvents = await webhookPayloads("device.status");
    expect(deviceEvents.map((event) => event.data)).toEqual([{ device: "spmb", status: "terputus" }]);
    await makeDue();
    await worker().runOnce();
    expect(stub.requests.filter((request) => request.path.endsWith("/messages"))).toHaveLength(1);
    await adminAs("admin-session");
    const devices = await admin("GET", "/devices");
    expect(devices.json().peringatan.terputus).toEqual(["spmb"]);
  });

  it("holds notifikasi outside send hours, respects the rate limit and uploads a document once", async () => {
    const hour = (new Date().getUTCHours() + 7) % 24;
    await pool.query("UPDATE kirim_devices SET jam_kirim_mulai = $1, jam_kirim_selesai = $2 WHERE kode = 'spmb'", hour < 12 ? ["13:00", "14:00"] : ["01:00", "02:00"]);
    const held = await send("spmb-api", { device: "spmb", jenis: "notifikasi", to: PHONE, text: "x" });
    await worker().runOnce();
    const outbox = await outboxFor(held.json().id);
    expect(outbox.status).toBe("antre");
    const local = new Date(outbox.nextAttemptAt.getTime() + 7 * 3600_000);
    expect(`${String(local.getUTCHours()).padStart(2, "0")}:${String(local.getUTCMinutes()).padStart(2, "0")}`).toBe(hour < 12 ? "13:00" : "01:00");
    expect(stub.requests).toHaveLength(0);

    await allDay();
    await pool.query("UPDATE kirim_devices SET rate_per_menit = 1 WHERE kode = 'spmb'");
    await makeDue();
    const pdf = Buffer.from("%PDF-1.7 dokumen");
    const media = await kirim.service.storeOutboundMedia((await kirim.service.requireConsumer("spmb-api")), { deviceKode: "spmb", mime: "application/pdf", data: pdf, truncated: false });
    await send("spmb-api", { device: "spmb", jenis: "notifikasi", to: "+6281111111111", media_id: media.media_id });
    await send("spmb-api", { device: "spmb", jenis: "notifikasi", to: "+6282222222222", media_id: media.media_id });
    await worker().runOnce();
    await worker().runOnce();
    expect(stub.totalSends()).toBe(1);
    await pool.query("UPDATE kirim_messages SET provider_at = provider_at - interval '61 seconds' WHERE provider_at IS NOT NULL");
    await pool.query("UPDATE kirim_devices SET rate_per_menit = 10 WHERE kode = 'spmb'");
    await worker().runOnce();
    await worker().runOnce();
    expect(stub.totalSends()).toBe(3);
    expect(stub.uploads).toBe(1);
  });
});

describe("Ingest (§6.3)", () => {
  async function pull() {
    await kirim.ingest!.runOnce();
  }

  it("stores inbound text and media encrypted, keeps groups out of private chats, and forwards message.received", async () => {
    stub.media.set("engine-media-1", Buffer.from("%PDF-1.7 bukti transfer"));
    stub.addEvent("spmb", "message.received", receivedPayload({ body: "Mau tanya biaya" }));
    stub.addEvent("spmb", "message.received", receivedPayload({ body: null, media: { id: "engine-media-1", sizeBytes: 23 } }));
    stub.addEvent("spmb", "message.received", receivedPayload({ body: "di grup", group: true }));
    stub.addEvent("spmb", "message.received", receivedPayload({ from: "99887766554433@lid", body: "dari lid" }));
    await pull();
    const messages = await pool.query<{ tipe: string; mediaId: string | null }>(`SELECT tipe, media_id AS "mediaId" FROM kirim_messages WHERE arah = 'masuk' AND conversation_id IS NOT NULL ORDER BY provider_at, tipe`);
    expect(messages.rows.map((row) => row.tipe).sort()).toEqual(["dokumen", "teks", "teks"]);
    const media = await pool.query<{ path: string; id: string }>("SELECT id, path FROM kirim_media WHERE arah = 'masuk'");
    const file = await readFile(join(mediaRoot, media.rows[0]!.path));
    expect(file.includes(Buffer.from("bukti transfer"))).toBe(false);
    expect(kirim.crypto.openFile(file, columnAad("kirim_media", "file", media.rows[0]!.id)).toString()).toContain("bukti transfer");
    const received = await webhookPayloads("message.received");
    expect(received).toHaveLength(3);
    expect(received[0]).toMatchObject({ event_id: expect.any(String), data: { device: "spmb", message_id: expect.any(String), conversation_id: expect.any(String), from: PHONE, tipe: "teks", cuplikan: "Mau tanya biaya" } });
    expect(received.find((event) => event.data.cuplikan === "dari lid")?.data.from).toBeNull();
    const cursor = await pool.query("SELECT max(provider_cursor)::int AS cursor FROM kirim_events");
    expect(cursor.rows[0]).toEqual({ cursor: 4 });
  });

  it("stores a duplicate event from webhook and pull only once and drops unknown tenants", async () => {
    const event = stub.addEvent("spmb", "message.received", receivedPayload({ body: "sekali saja" }));
    const raw = JSON.stringify(event);
    const timestamp = Math.floor(Date.now() / 1000);
    const signature = `v1=${createHmac("sha256", "jp-webhook-secret").update(`${timestamp}.${raw}`).digest("hex")}`;
    const post = (body: string, sig = signature) =>
      app.inject({
        method: "POST",
        url: "/internal/kirim/engine/jalurpesan/webhook",
        headers: { "content-type": "application/json", "x-jalurpesan-signature": sig, "x-jalurpesan-timestamp": String(timestamp) },
        payload: body,
      });
    expect((await post(raw, `v1=${"0".repeat(64)}`)).statusCode).toBe(401);
    expect((await post(`${raw} `)).statusCode).toBe(401);
    const first = await post(raw);
    expect(first.statusCode).toBe(200);
    expect(first.json().outcome).toBe("queued");
    await kirim.ingest!.pullDevice((await pool.query<{ id: string }>("SELECT id FROM kirim_devices WHERE kode = 'spmb'")).rows[0]!.id);
    await pull();
    expect((await post(raw)).json().outcome).toBe("duplicate");
    const count = await pool.query<{ count: string }>("SELECT count(*) AS count FROM kirim_messages WHERE arah = 'masuk'");
    expect(count.rows[0]!.count).toBe("1");
    expect(await webhookPayloads("message.received")).toHaveLength(1);

    const stranger = JSON.stringify({ ...event, eventId: randomUUID(), deviceId: randomUUID() });
    const strangerSig = `v1=${createHmac("sha256", "jp-webhook-secret").update(`${timestamp}.${stranger}`).digest("hex")}`;
    expect((await post(stranger, strangerSig)).json().outcome).toBe("unknown_tenant");
  });

  it("advances outbound status from delivery and read receipts, never backwards", async () => {
    await allDay();
    const created = await send("spmb-api", { device: "spmb", jenis: "notifikasi", to: PHONE, text: "x", ref: "spmb:lead-9" });
    await worker().runOnce();
    const whatsappId = [...stub.messageIdByKey.values()][0]!;
    stub.addEvent("spmb", "message.read", receiptPayload(whatsappId, "read"));
    stub.addEvent("spmb", "message.delivered", receiptPayload(whatsappId, "delivered"));
    await pull();
    expect((await outboxFor(created.json().id)).status).toBe("dibaca");
    const statuses = (await webhookPayloads("message.status")).map((event) => event.data.status);
    expect(statuses).toEqual(["diserahkan", "dibaca"]);
  });
});

describe("Outgoing webhooks (§6.2)", () => {
  it("signs, retries with the same event id and body, then marks habis after 8 attempts", async () => {
    await send("spmb-api", { device: "spmb", jenis: "notifikasi", to: PHONE, text: "x" });
    await pool.query("UPDATE kirim_devices SET status = 'terputus' WHERE kode = 'spmb'");
    await pool.query(
      `INSERT INTO kirim_webhook_deliveries (id, consumer_id, event_type, payload_enc)
       SELECT $1, id, 'device.status', $2 FROM kirim_consumers WHERE nama = 'spmb'`,
      [
        "0b6c4f2e-6f37-4c0b-9a59-8a3c4f9f0001",
        kirim.crypto.seal(JSON.stringify({ event_id: "0b6c4f2e-6f37-4c0b-9a59-8a3c4f9f0001", type: "device.status", occurred_at: new Date().toISOString(), data: { device: "spmb", status: "terputus" } }), columnAad("kirim_webhook_deliveries", "payload_enc", "0b6c4f2e-6f37-4c0b-9a59-8a3c4f9f0001")),
      ],
    );
    webhookStatus = 500;
    const sender = new KirimWebhookSender(pool, kirim.crypto, {
      transport: async (request) => {
        webhookCalls.push({ url: request.url, body: request.body, headers: request.headers });
        return { status: webhookStatus };
      },
    });
    for (let attempt = 0; attempt < 8; attempt += 1) {
      await sender.runOnce();
      await pool.query("UPDATE kirim_webhook_deliveries SET next_attempt_at = now() WHERE status = 'retry'");
    }
    const row = await pool.query<{ status: string; attempts: number }>("SELECT status, attempts FROM kirim_webhook_deliveries WHERE id = '0b6c4f2e-6f37-4c0b-9a59-8a3c4f9f0001'");
    expect(row.rows[0]).toEqual({ status: "habis", attempts: 8 });
    const calls = webhookCalls.filter((call) => call.headers["x-kirim-event-id"] === "0b6c4f2e-6f37-4c0b-9a59-8a3c4f9f0001");
    expect(calls).toHaveLength(8);
    expect(new Set(calls.map((call) => call.body)).size).toBe(1);
    const call = calls[0]!;
    expect(call.url).toBe("http://127.0.0.1:3303/kirim/webhook");
    expect(call.headers["x-kirim-signature"]).toBe(
      createHmac("sha256", "spmb-webhook-secret").update(`${call.headers["x-kirim-timestamp"]}.${call.body}`).digest("hex"),
    );
    await pool.query("UPDATE kirim_webhook_deliveries SET status = 'pending', attempts = 0 WHERE status = 'retry'");
    webhookStatus = 204;
    await sender.runOnce();
    expect((await pool.query("SELECT count(*)::int AS count FROM kirim_webhook_deliveries WHERE status = 'habis'")).rows[0]).toEqual({ count: 1 });
  });
});

async function allDay() {
  await pool.query("UPDATE kirim_devices SET jam_kirim_mulai = '00:00', jam_kirim_selesai = '23:59'");
}

async function adminAs(session: string, options: { access?: boolean; admin?: boolean } = {}) {
  const identity = { issuer, subject: `subject-${session}` };
  sessions.set(session, { ...identity, displayName: "Kepala HCM" });
  await accessService.upsertApplication({ applicationKey: "kirim-sq", name: "Kirim SQ", canonicalUrl: ORIGIN, status: "active", actor: { kind: "system", ref: "test" } });
  if (options.access !== false) await accessService.grant({ identity, applicationKey: "kirim-sq", actor: { kind: "system", ref: "test" } });
  if (options.admin !== false) {
    await pool.query(
      "INSERT INTO kirim_admins (id, identity_issuer, identity_subject, granted_by, alasan) VALUES ($1, $2, $3, 'test', 'test') ON CONFLICT DO NOTHING",
      [randomUUID(), identity.issuer, identity.subject],
    );
  }
  return identity;
}

describe("Admin API (§6.4, §7.2)", () => {
  it("HUB-IMPL-022: lists the signed-in person's applications for the launcher, Kirim SQ included", async () => {
    expect((await admin("GET", "/launcher", { session: "nobody" })).statusCode).toBe(401);
    const identity = await adminAs("no-role", { admin: false });
    const actor = { kind: "system" as const, ref: "test" };
    await accessService.upsertApplication({ applicationKey: "hcis", name: "HCIS", canonicalUrl: "https://hcis.sabilulquran.or.id", status: "active", actor });
    await accessService.upsertApplication({ applicationKey: "aset-sq", name: "Aset SQ", canonicalUrl: "https://aset.sabilulquran.or.id", status: "inactive", actor });
    await accessService.grant({ identity, applicationKey: "hcis", actor });
    await accessService.grant({ identity, applicationKey: "aset-sq", actor });

    // No kirim_admins row: the launcher still answers, so the way back to SQ Hub stays.
    const response = await admin("GET", "/launcher", { session: "no-role" });
    expect(response.statusCode).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.json()).toEqual({
      applications: [
        { key: "hcis", name: "HCIS", canonicalUrl: "https://hcis.sabilulquran.or.id" },
        { key: "kirim-sq", name: "Kirim SQ", canonicalUrl: ORIGIN },
      ],
    });
  });

  it("HUB-IMPL-022: answers unavailable instead of an error when the list cannot be read", async () => {
    await adminAs("admin-session");
    const failing = createKirimModule({
      pool,
      config,
      keycloakIssuer: issuer,
      access: accessService,
      adminAuth,
      providers,
      workspaceApplications: { listAuthorizedApplications: () => Promise.reject(new Error("database down")) },
    });
    const failingApp = buildApp({ accessService, verifyMachineToken: async () => ({ clientId: "unused" }), kirim: failing });
    const response = await failingApp.inject({ method: "GET", url: "/admin/kirim/launcher", headers: { cookie: "sq_kirim_session=admin-session" } });
    await failingApp.close();
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ applications: null, unavailable: true });
  });

  it("requires Application Access and a kirim_admins row", async () => {
    expect((await admin("GET", "/devices", { session: "nobody" })).statusCode).toBe(401);
    await adminAs("no-access", { access: false });
    const noAccess = await admin("GET", "/devices", { session: "no-access" });
    expect(noAccess.statusCode).toBe(403);
    expect(noAccess.json().error.code).toBe("kirim_access_denied");
    // sq-core-app-shell.md: a refused session is still a session. /sesi answers it so the account
    // menu and the refusal can name the account; it never names anything but display name and
    // username.
    const sesiDitolak = await admin("GET", "/sesi", { session: "no-access" });
    expect(sesiDitolak.statusCode).toBe(200);
    expect(Object.keys(sesiDitolak.json()).sort()).toEqual(["displayName", "username"]);
    expect((await admin("GET", "/sesi", { session: "nobody" })).statusCode).toBe(401);
    await adminAs("no-role", { admin: false });
    const noRole = await admin("GET", "/devices", { session: "no-role" });
    expect(noRole.statusCode).toBe(403);
    expect(noRole.json().error.code).toBe("kirim_admin_required");
    await adminAs("admin-session");
    const ok = await admin("GET", "/devices");
    expect(ok.statusCode).toBe(200);
    expect(ok.headers["cache-control"]).toBe("no-store");
  });

  it("requires a reason, the kirim origin, and writes exactly one audit row per action", async () => {
    await adminAs("admin-session");
    expect((await admin("POST", "/devices/hcis/deactivate", { payload: {} })).statusCode).toBe(400);
    expect((await admin("POST", "/devices/hcis/deactivate", { payload: { alasan: "x" }, origin: "https://hub.sabilulquran.or.id" })).statusCode).toBe(403);
    expect((await admin("POST", "/devices/hcis/pause", { payload: {}, origin: null })).statusCode).toBe(403);
    expect(await auditCount()).toBe(0);

    const actions: Array<[string, "POST" | "PATCH", string, unknown]> = [
      ["tambah", "POST", "/devices", { kode: "keuangan", label: "Keuangan", pemilik: "hcis" }],
      ["ubah", "PATCH", "/devices/keuangan", { label: "Keuangan SQ", rate_per_menit: 5 }],
      ["jeda", "POST", "/devices/keuangan/pause", { alasan: "persiapan" }],
      ["ganti provider", "PATCH", "/devices/keuangan", { provider: "jalurpesan", provider_ref: "keuangan", alasan: "uji mesin" }],
      ["lanjut", "POST", "/devices/keuangan/resume", {}],
      ["nonaktif", "POST", "/devices/keuangan/deactivate", { alasan: "tidak dipakai" }],
    ];
    for (const [label, method, url, payload] of actions) {
      const before = await auditCount();
      const response = await admin(method, url, { payload });
      expect({ label, status: response.statusCode }).toEqual({ label, status: method === "POST" && url === "/devices" ? 201 : 200 });
      expect({ label, added: (await auditCount()) - before }).toEqual({ label, added: 1 });
    }
    const audit = await pool.query<{ metadata: unknown }>("SELECT metadata FROM kirim_audit");
    expect(JSON.stringify(audit.rows)).not.toMatch(/\+62|628\d{6}/);
  });

  it("blocks a provider change while the queue runs or real hand-overs await receipts", async () => {
    await adminAs("admin-session");
    const unpaused = await admin("PATCH", "/devices/spmb", { payload: { provider: "log", alasan: "uji" } });
    expect(unpaused.json().error.code).toBe("queue_not_paused");
    await allDay();
    await send("spmb-api", { device: "spmb", jenis: "notifikasi", to: PHONE, text: "x" });
    await worker().runOnce();
    await admin("POST", "/devices/spmb/pause", { payload: {} });
    expect((await admin("PATCH", "/devices/spmb", { payload: { provider: "log", alasan: "uji" } })).json().error.code).toBe("handover_pending");
    await pool.query("UPDATE kirim_messages SET provider_at = now() - interval '25 hours'");
    const changed = await admin("PATCH", "/devices/spmb", { payload: { provider: "log", alasan: "uji" } });
    expect(changed.statusCode).toBe(200);
    expect(changed.json()).toMatchObject({ provider: "log", status: "tersambung" });
  });

  it("returns QR and pairing codes once with no-store and never stores or audits them", async () => {
    await adminAs("admin-session");
    stub.tenants.get("spmb")!.live = "disconnected";
    const qr = await admin("POST", "/devices/spmb/pairing", { payload: { mode: "qr" } });
    expect(qr.statusCode).toBe(200);
    expect(qr.headers["cache-control"]).toBe("no-store");
    expect(qr.json()).toEqual({ mode: "qr", qr: "data:image/png;base64,UVJDT0RF" });
    const code = await admin("POST", "/devices/spmb/pairing", { payload: { mode: "kode", phone: "081200001111" } });
    expect(code.json()).toEqual({ mode: "kode", pairing_code: "ABCD-EFGH" });
    const status = await admin("GET", "/devices/spmb/status");
    expect(status.json()).toMatchObject({ status: "menunggu_pairing", qr: expect.stringMatching(/^data:image/) });
    const dump = JSON.stringify((await pool.query("SELECT * FROM kirim_audit")).rows) + JSON.stringify((await pool.query("SELECT * FROM kirim_devices")).rows);
    expect(dump).not.toContain("UVJDT0RF");
    expect(dump).not.toContain("ABCD-EFGH");
    expect(dump).not.toContain("81200001111");
    expect((await admin("POST", "/devices/hcis/pairing", { payload: { mode: "qr" } })).json().error.code).toBe("pairing_not_applicable");
  });

  it("lists the queue without bodies or full numbers, and retries and cancels", async () => {
    await adminAs("admin-session");
    const first = await send("spmb-api", { device: "spmb", jenis: "notifikasi", to: PHONE, text: BODY_TEXT, ref: "spmb:a" });
    const second = await send("spmb-api", { device: "spmb", jenis: "notifikasi", to: "+6281111111111", text: BODY_TEXT, ref: "spmb:b" });
    const queue = await admin("GET", "/queue?device=spmb");
    expect(queue.statusCode).toBe(200);
    expect(queue.body).not.toContain("tautan");
    expect(queue.body).not.toContain("81234567890");
    expect(queue.json().items[0]).toMatchObject({ pemakai: "spmb", tujuan: expect.stringMatching(/^\+62 8\d\d-••••-\d{4}$/), status: "antre" });

    expect((await admin("POST", `/queue/${first.json().id}/cancel`, { payload: {} })).statusCode).toBe(400);
    expect((await admin("POST", `/queue/${first.json().id}/cancel`, { payload: { alasan: "salah kirim" } })).json()).toEqual({ id: first.json().id, status: "dibatalkan" });
    expect((await admin("POST", `/queue/${first.json().id}/retry`, { payload: {} })).json().error.code).toBe("not_retryable");
    await pool.query("UPDATE kirim_outbox SET status = 'gagal', error_code = 'engine_unavailable', attempts = 4 WHERE message_id = $1", [second.json().id]);
    expect((await admin("POST", `/queue/${second.json().id}/retry`, { payload: {} })).json()).toEqual({ id: second.json().id, status: "antre" });
    expect(await outboxFor(second.json().id)).toMatchObject({ status: "antre", attempts: 0 });

    const summary = await admin("GET", "/queue/summary");
    expect(summary.json().per_nomor).toEqual([expect.objectContaining({ nomor: "spmb", antre: 1, dibatalkan: 1 })]);
  });
});

describe("Privacy (§10, §14 no. 6 and 9)", () => {
  it("keeps numbers, bodies, QR, pairing codes and tokens out of logs while sending and receiving", async () => {
    await adminAs("admin-session");
    await allDay();
    const bearer = await token({ azp: "spmb-api" });
    await app.inject({ method: "POST", url: "/internal/kirim/messages?debug=1", headers: { authorization: `Bearer ${bearer}`, "idempotency-key": "p1" }, payload: { device: "spmb", jenis: "notifikasi", to: PHONE, text: BODY_TEXT } });
    await app.inject({ method: "POST", url: "/internal/kirim/messages", headers: { authorization: `Bearer ${await token({ azp: "hcis-api" })}`, "idempotency-key": "p2" }, payload: { device: "hcis", jenis: "notifikasi", to: PHONE, text: BODY_TEXT } });
    await worker().runOnce();
    stub.addEvent("spmb", "message.received", receivedPayload({ body: "Balasan rahasia orang tua" }));
    await kirim.ingest!.runOnce();
    await admin("POST", "/devices/spmb/pairing", { payload: { mode: "kode", phone: "081200001111" } });
    await admin("POST", "/devices/spmb/pairing", { payload: { mode: "qr" } });
    await new Promise((resolve) => setTimeout(resolve, 50));
    const output = logLines.join("\n") + JSON.stringify(kirimLogs);
    expect(logLines.length).toBeGreaterThan(0);
    for (const secret of ["81234567890", "tautan pendaftaran", "Balasan rahasia", "UVJDT0RF", "ABCD-EFGH", "81200001111", bearer, "debug=1"]) {
      expect({ secret, found: output.includes(secret) }).toEqual({ secret, found: false });
    }
  });

  it("leaves no plaintext body or number in a database dump without the keys", async () => {
    await allDay();
    await send("spmb-api", { device: "spmb", jenis: "notifikasi", to: PHONE, text: BODY_TEXT });
    await worker().runOnce();
    stub.addEvent("spmb", "message.received", receivedPayload({ body: "Balasan rahasia orang tua" }));
    await kirim.ingest!.runOnce();
    let dump = "";
    for (const table of ["kirim_conversations", "kirim_messages", "kirim_outbox", "kirim_webhook_deliveries", "kirim_events", "kirim_devices", "kirim_audit"]) {
      dump += JSON.stringify((await pool.query(`SELECT * FROM ${table}`)).rows);
    }
    expect(dump).not.toContain("81234567890");
    expect(dump).not.toContain("tautan pendaftaran");
    expect(dump).not.toContain("Balasan rahasia");
    // With the key from the key backup, a stored message opens (§4.2 step 5).
    const message = await pool.query<{ id: string; bodyEnc: string }>(`SELECT id, body_enc AS "bodyEnc" FROM kirim_messages WHERE arah = 'masuk'`);
    const restored = new KirimCrypto(config.dataKeys, config.lookupKey);
    expect(restored.open(message.rows[0]!.bodyEnc, columnAad("kirim_messages", "body_enc", message.rows[0]!.id))).toBe("Balasan rahasia orang tua");
  });
});

describe("Key canaries (§9)", () => {
  it("refuses to start with a wrong or missing data key, or a wrong lookup key", async () => {
    await expect(verifyKeyCanaries(pool, kirim.crypto)).resolves.toBeUndefined();
    await expect(verifyKeyCanaries(pool, new KirimCrypto([{ kid: "k1", key: randomBytes(32) }], config.lookupKey))).rejects.toThrow(/cannot open/);
    await expect(verifyKeyCanaries(pool, new KirimCrypto([{ kid: "k9", key: randomBytes(32) }], config.lookupKey))).rejects.toThrow(/missing/);
    await expect(verifyKeyCanaries(pool, new KirimCrypto(config.dataKeys, randomBytes(32)))).rejects.toThrow(/lookup key/);
    const rotated = new KirimCrypto([{ kid: "k2", key: randomBytes(32) }, ...config.dataKeys], config.lookupKey);
    await expect(verifyKeyCanaries(pool, rotated)).resolves.toBeUndefined();
  });
});

describe("Media files", () => {
  it("writes media files with mode 0600 where the platform supports it", async () => {
    const media = await kirim.service.storeOutboundMedia(await kirim.service.requireConsumer("spmb-api"), { deviceKode: "spmb", mime: "application/pdf", data: Buffer.from("%PDF-1.7"), truncated: false });
    const row = await pool.query<{ path: string }>("SELECT path FROM kirim_media WHERE id = $1", [media.media_id]);
    expect(row.rows[0]!.path).toMatch(/^\d{4}[\\/]\d{2}[\\/][0-9a-f-]{36}$/);
    expect(await readdir(mediaRoot)).toContain(String(new Date().getUTCFullYear()));
  });
});

describe("Admin R2: Jangan hubungi, Aktivitas, Impor riwayat (KIRIM-IMPL-002 §10, §12)", () => {
  it("adds and removes admin opt-outs, lists module ones without letting the admin remove them", async () => {
    await adminAs("admin-session");
    expect((await admin("POST", "/optouts", { payload: { nomor: PHONE, cakupan: "semua", alasan: "Permintaan orang tua" } })).statusCode).toBe(201);
    expect((await admin("POST", "/optouts", { payload: { nomor: "081200002222", cakupan: "device", device: "spmb", alasan: "Salah sambung" } })).json()).toEqual({ dibuat: true });
    await app.inject({
      method: "POST",
      url: "/internal/kirim/optouts",
      headers: { authorization: `Bearer ${await token({ azp: "spmb-api" })}` },
      payload: { nomor: "081200003333", cakupan: "consumer", alasan: "Dari SPMB" },
    });
    const list = (await admin("GET", "/optouts")).json().optouts;
    expect(list.map((row: { cakupan: string }) => row.cakupan).sort()).toEqual(["consumer", "device", "semua"]);
    expect(JSON.stringify(list)).not.toContain("6281234567890");
    expect(list.find((row: { cakupan: string }) => row.cakupan === "semua").nomor_tersamar).toBe("+62 812-••••-7890");
    const fromModule = list.find((row: { sumber: string }) => row.sumber === "consumer");
    expect(fromModule).toMatchObject({ modul: "spmb", bisa_dihapus: false });
    expect((await admin("DELETE", `/optouts/${fromModule.id}`, { payload: { alasan: "x" } })).statusCode).toBe(404);
    const own = list.find((row: { cakupan: string }) => row.cakupan === "semua");
    expect((await admin("DELETE", `/optouts/${own.id}`, { payload: {} })).statusCode).toBe(400);
    expect((await admin("DELETE", `/optouts/${own.id}`, { payload: { alasan: "Orang tua minta dihubungi lagi" } })).json()).toEqual({ dicabut: true });
    expect((await admin("GET", `/optouts?nomor=${encodeURIComponent(PHONE)}`)).json().optouts).toHaveLength(0);
  });

  it("shows activity and a daily summary without bodies or full numbers", async () => {
    await adminAs("admin-session");
    await allDay();
    await send("spmb-api", { device: "spmb", jenis: "notifikasi", to: PHONE, text: BODY_TEXT });
    await admin("POST", "/devices/spmb/pause", { payload: { alasan: "uji aktivitas" } });
    const activity = (await admin("GET", "/activity?device=spmb")).json().aktivitas;
    expect(activity.map((row: { aksi: string }) => row.aksi)).toContain("antrean.jeda");
    const summary = (await admin("GET", "/activity/summary")).json();
    expect(summary.harian).toEqual([expect.objectContaining({ nomor: "spmb", modul: "spmb", otomatis: 1 })]);
    const serialized = JSON.stringify({ activity, summary });
    expect(serialized).not.toContain("tautan pendaftaran");
    expect(serialized).not.toMatch(/628\d{6}/);
  });

  it("imports an export file once, with the admin picking the yayasan's name, and raises no events", async () => {
    await adminAs("admin-session");
    const teks = [
      "19/10/26 09.12 - Pesan dan panggilan terenkripsi secara end-to-end.",
      "19/10/26 09.12 - Bu Rina: Assalamu'alaikum, mau tanya biaya SDIT",
      "19/10/26 09.15 - SPMB Sabilul Quran: Wa'alaikumsalam Bu,",
      "biaya pendaftaran Rp350.000",
      "19/10/26 09.16 - Bu Rina: <Media tidak disertakan>",
    ].join("\n");
    const preview = await admin("POST", "/devices/spmb/history-exports/preview", { payload: { nomor: PHONE, teks } });
    expect(preview.json()).toMatchObject({ pesan: 2, dilewati: 2, nama: [{ nama: "Bu Rina", jumlah: 1 }, { nama: "SPMB Sabilul Quran", jumlah: 1 }] });
    expect((await admin("POST", "/devices/spmb/history-exports", { payload: { nomor: PHONE, teks, nama_yayasan: "Orang lain" } })).statusCode).toBe(422);
    const first = await admin("POST", "/devices/spmb/history-exports", { payload: { nomor: PHONE, teks, nama_yayasan: "SPMB Sabilul Quran" } });
    expect(first.statusCode).toBe(201);
    expect(first.json()).toMatchObject({ dimasukkan: 2, ganda: 0, dilewati: 2 });
    expect((await admin("POST", "/devices/spmb/history-exports", { payload: { nomor: PHONE, teks, nama_yayasan: "SPMB Sabilul Quran" } })).json()).toMatchObject({ dimasukkan: 0, ganda: 2 });
    const rows = await pool.query<{ arah: string; asal: string | null; diimpor: boolean; createdAt: Date }>(
      `SELECT arah, asal, diimpor, created_at AS "createdAt" FROM kirim_messages ORDER BY created_at`,
    );
    expect(rows.rows.map((row) => [row.arah, row.asal, row.diimpor])).toEqual([["masuk", null, true], ["keluar", "hp", true]]);
    expect(rows.rows[0]!.createdAt.toISOString()).toBe("2026-10-19T02:12:00.000Z");
    const conversation = await pool.query<{ belumDibaca: number; masuk: Date | null }>(`SELECT belum_dibaca AS "belumDibaca", pesan_masuk_terakhir_at AS masuk FROM kirim_conversations`);
    expect(conversation.rows[0]).toEqual({ belumDibaca: 0, masuk: null });
    expect(await webhookPayloads()).toHaveLength(0);
    const imports = (await admin("GET", "/devices/spmb/history-imports")).json();
    expect(imports).toMatchObject({ impor_perangkat_tersedia: false, ringkasan: { selesai: 2, dimasukkan: 2, ganda: 2 } });
    expect((await admin("POST", "/devices/spmb/history-imports", { payload: {} })).json().error.code).toBe("history_import_unavailable");
  });

  it("imports history from the engine (J-2) per conversation without duplicates or events", async () => {
    stub.addEvent("spmb", "message.received", receivedPayload({ body: "Halo lagi", whatsappMessageId: "WA-NEW" }));
    await kirim.ingest!.runOnce();
    const before = (await webhookPayloads()).length;
    stub.pendingHistory.set("6281234567890@s.whatsapp.net", [
      { whatsappMessageId: "WA-OLD-1", direction: "inbound", chatJid: "6281234567890@s.whatsapp.net", messageType: "text", body: "Pesan lama", occurredAt: "2026-09-01T03:00:00.000Z" },
      { whatsappMessageId: "WA-OLD-2", direction: "outbound", chatJid: "6281234567890@s.whatsapp.net", messageType: "text", body: "Balasan lama", occurredAt: "2026-09-01T03:05:00.000Z" },
      { whatsappMessageId: "WA-NEW", direction: "inbound", chatJid: "6281234567890@s.whatsapp.net", messageType: "text", body: "Halo lagi", occurredAt: new Date().toISOString() },
    ]);
    const history = new KirimHistoryImport(pool, kirim.crypto, kirim.service, providers, { enabled: true, inboundMediaMaxBytes: 64 * 1024, now: () => Date.now() + 60_000 });
    expect(await history.startDeviceImport({ ref: "staff:test" }, "spmb", { jumlah_per_percakapan: 100 })).toEqual({ percakapan: 1 });
    await expect(history.startDeviceImport({ ref: "staff:test" }, "spmb", { jumlah_per_percakapan: 100 })).rejects.toMatchObject({ code: "history_import_running" });
    await history.runOnce(); // request
    await history.runOnce(); // completed → insert
    const summary = await history.list("spmb");
    expect(summary.impor[0]).toMatchObject({ status: "selesai", dimasukkan: 2, ganda: 1 });
    const imported = await pool.query<{ count: string }>("SELECT count(*) AS count FROM kirim_messages WHERE diimpor");
    expect(imported.rows[0]!.count).toBe("2");
    expect((await webhookPayloads()).length).toBe(before);
    const request = stub.requests.find((entry) => entry.path.endsWith("/history-imports") && entry.method === "POST");
    expect(JSON.parse(request!.body)).toEqual({ chatJid: "6281234567890@s.whatsapp.net", maxMessages: 100 });
  });

  it("waits while the engine still holds the previous history request instead of failing (409 import_active)", async () => {
    stub.addEvent("spmb", "message.received", receivedPayload({ body: "Halo lagi", whatsappMessageId: "WA-NEW" }));
    await kirim.ingest!.runOnce();
    stub.pendingHistory.set("6281234567890@s.whatsapp.net", [
      { whatsappMessageId: "WA-OLD-1", direction: "inbound", chatJid: "6281234567890@s.whatsapp.net", messageType: "text", body: "Pesan lama", occurredAt: "2026-09-01T03:00:00.000Z" },
    ]);
    stub.historyBusy = 2;
    const history = new KirimHistoryImport(pool, kirim.crypto, kirim.service, providers, { enabled: true, inboundMediaMaxBytes: 64 * 1024, now: () => Date.now() + 60_000 });
    await history.startDeviceImport({ ref: "staff:test" }, "spmb", { jumlah_per_percakapan: 100 });
    await history.runOnce(); // 409 import_active
    await history.runOnce(); // 409 import_active
    expect((await history.list("spmb")).impor[0]).toMatchObject({ status: "antre", galat: null });
    await history.runOnce(); // accepted
    await history.runOnce(); // completed → insert
    expect((await history.list("spmb")).impor[0]).toMatchObject({ status: "selesai", dimasukkan: 1 });
  });

  it("§10.3 imports every chat of the stored copy, creating conversations like inbound messages, with no webhook or unread count", async () => {
    stub.addEvent("spmb", "message.received", receivedPayload({ body: "Halo lagi", whatsappMessageId: "WA-NEW" }));
    await kirim.ingest!.runOnce();
    const before = (await webhookPayloads()).length;
    const lid = "123456789012345@lid";
    stub.storedChats = [
      { chatJid: "6281234567890@s.whatsapp.net", phone: "6281234567890" }, // already a conversation
      { chatJid: lid, phone: "6285711112222" }, // never active in Kirim SQ, known by LID and number
      { chatJid: "6289900001111@s.whatsapp.net", phone: null }, // no stored message: 409 no_anchor
      { chatJid: "120363000000@g.us", phone: null }, // a group is not a private chat
    ];
    stub.pendingHistory.set("6281234567890@s.whatsapp.net", [
      { whatsappMessageId: "WA-OLD-1", direction: "inbound", chatJid: "6281234567890@s.whatsapp.net", messageType: "text", body: "Pesan lama", occurredAt: "2026-09-01T03:00:00.000Z" },
      { whatsappMessageId: "WA-NEW", direction: "inbound", chatJid: "6281234567890@s.whatsapp.net", messageType: "text", body: "Halo lagi", occurredAt: new Date().toISOString() },
    ]);
    stub.pendingHistory.set(lid, [
      { whatsappMessageId: "WA-LID-1", direction: "inbound", chatJid: lid, messageType: "text", body: "Assalamu'alaikum, mau daftar", occurredAt: "2026-08-01T02:00:00.000Z" },
      { whatsappMessageId: "WA-LID-2", direction: "outbound", chatJid: lid, messageType: "text", body: "Wa'alaikumussalam", occurredAt: "2026-08-01T02:05:00.000Z" },
    ]);
    const history = new KirimHistoryImport(pool, kirim.crypto, kirim.service, providers, { enabled: true, inboundMediaMaxBytes: 64 * 1024, ingest: kirim.ingest! });
    expect(await history.startStoredImport({ ref: "staff:test" }, "spmb", { alasan: "salinan awal SPMB" })).toEqual({ permintaan: expect.any(String) });
    await expect(history.startStoredImport({ ref: "staff:test" }, "spmb", {})).rejects.toMatchObject({ code: "history_import_running" });
    await expect(history.startStoredImport({ ref: "staff:test" }, "hcis", {})).rejects.toMatchObject({ code: "history_import_unavailable" });
    await history.runOnce(); // the request becomes one row per private chat
    expect((await pool.query("SELECT 1 FROM kirim_history_imports WHERE jalur = 'salinan' AND chat_enc IS NOT NULL")).rowCount).toBe(3);
    await history.runOnce(); // the chats are imported
    const rows = await pool.query<{ status: string; dimasukkan: number; ganda: number; dilewati: number }>(
      "SELECT status, jumlah_dimasukkan AS dimasukkan, jumlah_ganda AS ganda, jumlah_dilewati AS dilewati FROM kirim_history_imports WHERE jalur = 'salinan' ORDER BY chat_enc IS NULL DESC, jumlah_dimasukkan DESC",
    );
    expect(rows.rows).toEqual([
      { status: "selesai", dimasukkan: 0, ganda: 0, dilewati: 1 },
      { status: "selesai", dimasukkan: 2, ganda: 0, dilewati: 0 },
      { status: "selesai", dimasukkan: 1, ganda: 1, dilewati: 0 },
      { status: "selesai", dimasukkan: 0, ganda: 0, dilewati: 0 },
    ]);
    const conversations = await pool.query<{ id: string; jenis: string; altHmac: string | null; belum: number }>(
      `SELECT id, kontak_jenis AS jenis, kontak_alt_hmac AS "altHmac", belum_dibaca AS belum FROM kirim_conversations ORDER BY created_at`,
    );
    expect(conversations.rows).toHaveLength(2);
    expect(conversations.rows[1]).toMatchObject({ jenis: "lid", altHmac: kirim.crypto.lookup("pn:+6285711112222"), belum: 0 });
    const imported = await pool.query<{ conversationId: string; arah: string; asal: string | null }>(
      `SELECT conversation_id AS "conversationId", arah, asal FROM kirim_messages WHERE diimpor ORDER BY provider_at`,
    );
    expect(imported.rows.map((row) => [row.conversationId === conversations.rows[1]!.id, row.arah, row.asal])).toEqual([
      [true, "masuk", null],
      [true, "keluar", "hp"],
      [false, "masuk", null],
    ]);
    expect((await webhookPayloads()).length).toBe(before);
    const posts = stub.requests.filter((entry) => entry.path.endsWith("/history-imports") && entry.method === "POST").map((entry) => JSON.parse(entry.body));
    expect(posts.every((body) => body.source === "stored")).toBe(true);
    expect(stub.requests.some((entry) => entry.path.includes("/history-imports/") && entry.method === "GET" && !entry.path.endsWith("/messages"))).toBe(false);
    const audit = await pool.query<{ aksi: string; actorKind: string; metadata: Record<string, unknown> }>(
      `SELECT aksi, actor_kind AS "actorKind", metadata FROM kirim_audit WHERE aksi LIKE 'riwayat.%' ORDER BY occurred_at`,
    );
    expect(audit.rows.map((row) => [row.aksi, row.actorKind])).toEqual([["riwayat.impor_salinan", "human"], ["riwayat.salinan_dibagi", "system"]]);
    expect(audit.rows[1]!.metadata).toMatchObject({ percakapan: 3, dilewati: 1 });
    expect(JSON.stringify(audit.rows) + JSON.stringify((await pool.query("SELECT * FROM kirim_history_imports")).rows)).not.toMatch(/85711112222|123456789012345/);
    const summary = await history.list("spmb");
    expect(summary).toMatchObject({ impor_salinan_tersedia: true, ringkasan: { selesai: 3, dimasukkan: 3, ganda: 1 } });
  });

  it("§10.3 puts a chat back in the queue while the engine is down, and a re-run adds nothing", async () => {
    // Live ingest already stored WA-NEW in the number's conversation; the stored copy names the chat by LID only.
    stub.addEvent("spmb", "message.received", receivedPayload({ body: "Halo lagi", whatsappMessageId: "WA-NEW" }));
    await kirim.ingest!.runOnce();
    const lid = "99887766554433@lid";
    stub.storedChats = [{ chatJid: lid, phone: null }];
    stub.pendingHistory.set(lid, [
      { whatsappMessageId: "WA-NEW", direction: "inbound", chatJid: lid, messageType: "text", body: "Halo lagi", occurredAt: new Date().toISOString() },
    ]);
    const history = new KirimHistoryImport(pool, kirim.crypto, kirim.service, providers, { enabled: true, inboundMediaMaxBytes: 64 * 1024, ingest: kirim.ingest! });
    await history.startStoredImport({ ref: "staff:test" }, "spmb", {});
    await history.runOnce(); // expand
    const port = stub.baseUrl;
    (providers.jalurpesan as unknown as { options: { baseUrl: string } }).options.baseUrl = "http://127.0.0.1:9"; // engine unreachable
    await history.runOnce();
    (providers.jalurpesan as unknown as { options: { baseUrl: string } }).options.baseUrl = port;
    expect((await pool.query<{ status: string }>("SELECT status FROM kirim_history_imports WHERE chat_enc IS NOT NULL")).rows).toEqual([{ status: "antre" }]);
    await history.runOnce();
    // The same WhatsApp message is not stored twice, even under the person's other identity.
    expect((await pool.query("SELECT 1 FROM kirim_messages WHERE wa_message_id = 'WA-NEW'")).rowCount).toBe(1);
    expect((await pool.query("SELECT 1 FROM kirim_conversations")).rowCount).toBe(1);
    expect((await pool.query<{ status: string; ganda: number }>("SELECT status, jumlah_ganda AS ganda FROM kirim_history_imports WHERE chat_enc IS NOT NULL")).rows).toEqual([{ status: "selesai", ganda: 1 }]);
  });

  it("§10.3 the operator CLI queues the same request and the runner waits while the engine is down", async () => {
    await expect(queueStoredImport(pool, { kode: "spmb", actorKind: "human", actorRef: "operator:ops", alasan: "agent tidak bisa login" })).resolves.toMatchObject({ device: "spmb" });
    expect((await pool.query<{ ref: string }>("SELECT actor_ref AS ref FROM kirim_audit WHERE aksi = 'riwayat.impor_salinan'")).rows).toEqual([{ ref: "operator:ops" }]);
    stub.historyRoutes = false; // the engine has no stored-copy route for this tenant yet
    const history = new KirimHistoryImport(pool, kirim.crypto, kirim.service, providers, { enabled: true, inboundMediaMaxBytes: 64 * 1024, ingest: kirim.ingest! });
    await history.runOnce();
    const request = await pool.query<{ status: string; galat: string | null }>("SELECT status, galat FROM kirim_history_imports WHERE jalur = 'salinan'");
    expect(request.rows).toEqual([{ status: "gagal", galat: "Mesin belum menyediakan salinan awal untuk nomor ini." }]);
  });
});

describe("Module cards (KIRIM-IMPL-003)", () => {
  async function registry() {
    const register = (key: string, name: string, client: string) =>
      pool.query(
        `INSERT INTO applications (id, application_key, name, canonical_url, status, machine_client_id, whatsapp_capable)
         VALUES ($1, $2, $3, $4, 'active', $5, true)`,
        [randomUUID(), key, name, `https://${key}.sabilulquran.or.id`, client],
      );
    await register("hcis", "HCIS", "hcis-api");
    await register("karir-sq", "Karir SQ", "karir-api");
    await register("spmb-sq", "SPMB SQ", "spmb-api");
    await register("keuangan", "Keuangan", "keuangan-api");
    await pool.query(
      `INSERT INTO applications (id, application_key, name, canonical_url, status) VALUES ($1, 'aset-sq', 'Aset SQ', 'https://aset.sabilulquran.or.id', 'active')`,
      [randomUUID()],
    );
    // The state migration 0013 leaves behind: each consumer's card shows the number it sends through.
    await pool.query(`UPDATE kirim_consumers c SET nomor_device_id = d.id FROM kirim_devices d WHERE d.pemilik_consumer_id = c.id`);
    await pool.query(`UPDATE kirim_consumers SET nomor_device_id = (SELECT id FROM kirim_devices WHERE kode = 'spmb') WHERE nama = 'keluarga'`);
  }

  async function machine(clientId: string, method: "GET" | "PUT", url: string, payload?: Record<string, unknown>) {
    return app.inject({
      method,
      url: `/internal/kirim${url}`,
      headers: { authorization: `Bearer ${await token({ azp: clientId })}` },
      ...(payload ? { payload } : {}),
    });
  }

  it("shows one card per WhatsApp-capable application, shares a number, and lets a user go without cutting the owner", async () => {
    await registry();
    await adminAs("admin-session");
    const list = await admin("GET", "/modules");
    expect(list.statusCode).toBe(200);
    const cards = list.json().modules as Array<{ application_key: string; peran: string; dipakai_juga_oleh: string[] }>;
    expect(cards.map((card) => [card.application_key, card.peran])).toEqual([["hcis", "pemilik"], ["karir-sq", "kosong"], ["keuangan", "kosong"], ["spmb-sq", "pemilik"]]);
    expect(cards.find((card) => card.application_key === "spmb-sq")!.dipakai_juga_oleh).toEqual(["keluarga"]);
    expect(list.json().devices.map((device: { kode: string }) => device.kode)).toEqual(["hcis", "spmb"]);

    const own = await admin("POST", "/modules/hcis/pakai-nomor", { payload: { device: "hcis" } });
    expect(own.json().error.code).toBe("nomor_milik_sendiri");
    const used = await admin("POST", "/modules/karir-sq/pakai-nomor", { payload: { device: "hcis", kode_verifikasi: true } });
    expect(used.statusCode).toBe(200);
    expect(used.json()).toMatchObject({ peran: "pemakai", jenis: ["notifikasi", "kode"], pemilik_nomor: "HCIS", nomor: { kode: "hcis" } });
    const hcisCard = (await admin("GET", "/modules")).json().modules.find((card: { application_key: string }) => card.application_key === "hcis");
    expect(hcisCard.dipakai_juga_oleh).toEqual(["Karir SQ"]);

    // Karir sends with no device: the card's number is used.
    const sent = await send("karir-api", { jenis: "notifikasi", to: PHONE, text: "Undangan tes" });
    expect(sent.statusCode).toBe(202);
    const outbox = await pool.query<{ kode: string }>(`SELECT d.kode FROM kirim_outbox o JOIN kirim_devices d ON d.id = o.device_id`);
    expect(outbox.rows).toEqual([{ kode: "hcis" }]);

    // The owner cannot cut a shared number; pausing stays possible.
    for (const url of ["/devices/hcis/deactivate", "/devices/hcis/disconnect", "/modules/hcis/putuskan"]) {
      const refused = await admin("POST", url, { payload: { alasan: "uji" } });
      expect({ url, status: refused.statusCode, code: refused.json().error.code }).toEqual({ url, status: 409, code: "nomor_dipakai_modul_lain" });
    }
    expect((await admin("POST", "/devices/hcis/pause", { payload: {} })).statusCode).toBe(200);

    const released = await admin("POST", "/modules/karir-sq/putuskan", { payload: { alasan: "uji lepas" } });
    expect(released.json()).toMatchObject({ peran: "kosong", nomor: null });
    const routes = await pool.query(`SELECT 1 FROM kirim_routes r JOIN kirim_consumers c ON c.id = r.consumer_id WHERE c.nama = 'karir'`);
    expect(routes.rowCount).toBe(0);
    const hcisDevice = await pool.query<{ status: string }>("SELECT status FROM kirim_devices WHERE kode = 'hcis'");
    expect(hcisDevice.rows[0]!.status).toBe("tersambung");
    expect((await send("karir-api", { jenis: "notifikasi", to: PHONE, text: "x" })).json().error.code).toBe("device_not_connected");

    const audit = await pool.query<{ aksi: string }>("SELECT aksi FROM kirim_audit WHERE aksi LIKE 'kartu.%' ORDER BY occurred_at");
    expect(audit.rows.map((row) => row.aksi)).toEqual(["kartu.pakai_nomor", "kartu.putuskan"]);
  });

  it("connects a new number with a code, label and tenant chosen by Kirim SQ", async () => {
    await registry();
    await adminAs("admin-session");
    const created = await admin("POST", "/modules/keuangan/nomor-baru", { payload: {} });
    expect(created.statusCode).toBe(200);
    expect(created.json()).toMatchObject({
      peran: "pemilik",
      nomor: { kode: "keuangan", label: "Nomor Keuangan", provider: "jalurpesan", provider_ref: "keuangan", status: "belum_dipasang" },
    });
    expect((await admin("POST", "/modules/keuangan/nomor-baru", { payload: {} })).json().error.code).toBe("kartu_sudah_tersambung");
    // A second application whose short name is taken gets the next free code.
    await pool.query(
      `INSERT INTO applications (id, application_key, name, canonical_url, status, machine_client_id, whatsapp_capable)
       VALUES ($1, 'keuangan-sq', 'Keuangan SQ', 'https://k.sabilulquran.or.id', 'active', 'keuangan-sq-api', true)`,
      [randomUUID()],
    );
    expect((await admin("POST", "/modules/keuangan-sq/nomor-baru", { payload: {} })).json().nomor.kode).toBe("keuangan-2");
    expect((await admin("POST", "/modules/aset-sq/nomor-baru", { payload: {} })).statusCode).toBe(404);
    const consumers = await pool.query<{ nama: string; client_id: string }>(
      "SELECT nama, client_id FROM kirim_consumers WHERE application_key LIKE 'keuangan%' ORDER BY nama",
    );
    expect(consumers.rows).toEqual([{ nama: "keuangan", client_id: "keuangan-api" }, { nama: "keuangan-2", client_id: "keuangan-sq-api" }]);
  });

  it("lets a module read its connection and register its webhook with its own token", async () => {
    await registry();
    expect((await machine("lain-api", "GET", "/sambungan")).statusCode).toBe(403);
    const before = await machine("keuangan-api", "GET", "/sambungan");
    expect(before.json()).toEqual({ modul: "keuangan", nomor: null, jenis: [], webhook: null });
    expect((await send("keuangan-api", { jenis: "notifikasi", to: PHONE, text: "x" })).json().error.code).toBe("device_not_connected");

    const legacy = await machine("spmb-api", "GET", "/sambungan");
    expect(legacy.json()).toEqual({
      modul: "spmb",
      nomor: { kode: "spmb", status: "tersambung", nomor_tersamar: null, peran: "pemilik" },
      jenis: ["notifikasi"],
      webhook: { url: "http://127.0.0.1:3303/kirim/webhook", secret: "spmb-webhook-secret" },
    });

    for (const url of ["https://evil.example.com/hook", "http://127.0.0.1:8080/realms/sq-staff", "http://127.0.0.1:3310/internal/kirim/webhook?x=1"]) {
      expect((await machine("keuangan-api", "PUT", "/sambungan/webhook", { url })).json().error.code).toBe("webhook_url_invalid");
    }
    const registered = await machine("keuangan-api", "PUT", "/sambungan/webhook", { url: "http://127.0.0.1:3310/internal/kirim/webhook" });
    expect(registered.statusCode).toBe(200);
    const secret = registered.json().webhook.secret as string;
    expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const again = await machine("keuangan-api", "PUT", "/sambungan/webhook", { url: "http://127.0.0.1:3311/internal/kirim/webhook" });
    expect(again.json().webhook).toEqual({ url: "http://127.0.0.1:3311/internal/kirim/webhook", secret });
    const stored = await pool.query<{ enc: string }>("SELECT webhook_secret_enc AS enc FROM kirim_consumers WHERE nama = 'keuangan'");
    expect(stored.rows[0]!.enc).not.toContain(secret);

    const consumerId = (await pool.query<{ id: string }>("SELECT id FROM kirim_consumers WHERE nama = 'keuangan'")).rows[0]!.id;
    await enqueueWebhook(pool, kirim.crypto, consumerId, "device.status", { device: "keuangan", status: "tersambung" });
    await kirim.webhooks.runOnce();
    const call = webhookCalls.find((item) => item.url === "http://127.0.0.1:3311/internal/kirim/webhook")!;
    expect(call.headers["x-kirim-signature"]).toBe(signKirimWebhook(secret, Number(call.headers["x-kirim-timestamp"]), call.body));
    expect(JSON.stringify(logLines)).not.toContain(secret);
  });

  it("follows the registry: a replaced machine client or a module without WhatsApp can no longer send", async () => {
    await registry();
    await adminAs("admin-session");
    await admin("POST", "/modules/karir-sq/pakai-nomor", { payload: { device: "hcis" } });
    expect((await send("karir-api", { jenis: "notifikasi", to: PHONE, text: "x" })).statusCode).toBe(202);
    await pool.query("UPDATE applications SET machine_client_id = 'karir-api-2' WHERE application_key = 'karir-sq'");
    expect((await send("karir-api", { jenis: "notifikasi", to: PHONE, text: "y" })).json().error.code).toBe("consumer_unknown");
    await pool.query("UPDATE applications SET machine_client_id = 'karir-api', whatsapp_capable = false WHERE application_key = 'karir-sq'");
    expect((await send("karir-api", { jenis: "notifikasi", to: PHONE, text: "z" })).json().error.code).toBe("consumer_unknown");
  });

  it("empties the owner's card when its number is deactivated, and a new number then needs nomor_berbeda", async () => {
    await registry();
    await adminAs("admin-session");
    expect((await admin("POST", "/devices/hcis/deactivate", { payload: { alasan: "nomor diblokir", konfirmasi: true } })).statusCode).toBe(200);
    const card = (await admin("GET", "/modules")).json().modules.find((item: { application_key: string }) => item.application_key === "hcis");
    expect(card).toMatchObject({ peran: "kosong", nomor: null });
    expect((await admin("POST", "/modules/hcis/nomor-baru", { payload: { nomor_berbeda: true } })).json().nomor.kode).toBe("hcis-2");
    const audit = await pool.query<{ metadata: Record<string, unknown> }>("SELECT metadata FROM kirim_audit WHERE aksi = 'kartu.nomor_baru'");
    expect(audit.rows[0]!.metadata).toMatchObject({ device: "hcis-2", nomor_berbeda_dari: ["hcis"] });
  });

  // ------------------------------------------------------------ KIRIM-IMPL-003 §11 (2026-11-05)

  it("§11.1 Sambungkan ulang re-pairs the same number: same code, conversations, card and routes, and retries a restarting engine", async () => {
    await registry();
    await adminAs("admin-session");
    stub.addEvent("spmb", "message.received", receivedPayload({ body: "Assalamu'alaikum" }));
    await kirim.ingest!.runOnce();
    const conversations = async () =>
      (await pool.query<{ id: string }>("SELECT c.id FROM kirim_conversations c JOIN kirim_devices d ON d.id = c.device_id WHERE d.kode = 'spmb' ORDER BY c.id")).rows;
    const before = await conversations();
    expect(before).toHaveLength(1);

    expect((await admin("POST", "/devices/spmb/sambung-ulang", { payload: { mode: "qr" } })).statusCode).toBe(400);
    expect((await admin("POST", "/devices/hcis/sambung-ulang", { payload: { mode: "qr", alasan: "uji" } })).json().error.code).toBe("pairing_not_applicable");

    // JalurPesan answers 503 once, as while it restarts: the action tries again by itself.
    stub.resetQueue.push({ status: 503, body: {} });
    const response = await admin("POST", "/devices/spmb/sambung-ulang", { payload: { mode: "qr", alasan: "QR gagal saat mesin restart" } });
    expect(response.statusCode).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.json()).toMatchObject({
      mode: "qr",
      qr: "data:image/png;base64,UVJDT0RF",
      nomor: { kode: "spmb", provider_ref: "spmb", status: "menunggu_pairing" },
    });
    expect(stub.requests.filter((request) => request.path === "/api/v1/platform/tenants/spmb/device/reset")).toHaveLength(2);

    // Nothing new was created and nothing moved.
    expect((await pool.query<{ kode: string }>("SELECT kode FROM kirim_devices ORDER BY kode")).rows.map((row) => row.kode)).toEqual(["hcis", "spmb"]);
    expect(await conversations()).toEqual(before);
    const card = (await admin("GET", "/modules")).json().modules.find((item: { application_key: string }) => item.application_key === "spmb-sq");
    expect(card).toMatchObject({ peran: "pemilik", nomor: { kode: "spmb" }, dipakai_juga_oleh: ["keluarga"] });
    const routes = await pool.query(
      "SELECT 1 FROM kirim_routes r JOIN kirim_consumers c ON c.id = r.consumer_id JOIN kirim_devices d ON d.id = r.device_id WHERE c.nama = 'keluarga' AND d.kode = 'spmb' AND r.jenis = 'kode'",
    );
    expect(routes.rowCount).toBe(1);

    const code = await admin("POST", "/devices/spmb/sambung-ulang", { payload: { mode: "kode", phone: "081200001111", alasan: "pakai kode pairing" } });
    expect(code.json()).toMatchObject({ mode: "kode", pairing_code: "ABCD-EFGH", nomor: { kode: "spmb" } });

    const audit = await pool.query<{ hasil: string; metadata: Record<string, unknown> }>("SELECT hasil, metadata FROM kirim_audit WHERE aksi = 'nomor.sambung_ulang' ORDER BY occurred_at");
    expect(audit.rows.map((row) => row.hasil)).toEqual(["berhasil", "berhasil"]);
    expect(audit.rows[0]!.metadata).toMatchObject({ mode: "qr", perangkat_baru: false, status_sebelumnya: "tersambung" });
    const dump = JSON.stringify(audit.rows) + JSON.stringify((await pool.query("SELECT * FROM kirim_devices")).rows);
    expect(dump).not.toContain("UVJDT0RF");
    expect(dump).not.toContain("ABCD-EFGH");
  });

  /**
   * Until 2026-12-02 the button called "Sambungkan ulang" called `/device/reset`, which deletes
   * the WhatsApp session keys without logging out — so the phone kept listing a linked device for
   * a session Kirim had thrown away. This is the repair that keeps the session.
   */
  it("§11.1a Sambungkan ulang opens the session the number already has: no reset and no QR", async () => {
    await registry();
    await adminAs("admin-session");
    stub.connectRestoresSession = true;
    stub.tenants.get("spmb")!.live = "disconnected";
    await pool.query("UPDATE kirim_devices SET status = 'terputus' WHERE kode = 'spmb'");

    const response = await admin("POST", "/devices/spmb/sambungkan", { payload: {} });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ status: "tersambung" });
    expect(stub.requests.filter((request) => request.path === "/api/v1/platform/tenants/spmb/device/connect")).toHaveLength(1);
    expect(stub.requests.filter((request) => request.path === "/api/v1/platform/tenants/spmb/device/reset")).toHaveLength(0);
    expect((await pool.query<{ status: string }>("SELECT status FROM kirim_devices WHERE kode = 'spmb'")).rows[0]!.status).toBe("tersambung");

    const audit = await pool.query<{ hasil: string; metadata: Record<string, unknown> }>("SELECT hasil, metadata FROM kirim_audit WHERE aksi = 'nomor.sambungkan'");
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0]!.hasil).toBe("berhasil");
    expect(audit.rows[0]!.metadata).toMatchObject({ status_sebelumnya: "terputus" });

    // A `log` number has no session to open, and one never paired is told to use Pasang.
    expect((await admin("POST", "/devices/hcis/sambungkan", { payload: {} })).json().error.code).toBe("pairing_not_applicable");
    await pool.query("UPDATE kirim_devices SET status = 'belum_dipasang' WHERE kode = 'spmb'");
    expect((await admin("POST", "/devices/spmb/sambungkan", { payload: {} })).json().error.code).toBe("belum_dipasang");
  });

  it("§11.1 prepares a missing engine device on the same tenant, or moves the same number to a fresh tenant", async () => {
    await registry();
    await adminAs("admin-session");
    stub.tenants.delete("spmb");
    const again = await admin("POST", "/devices/spmb/sambung-ulang", { payload: { mode: "qr", alasan: "perangkat mesin hilang" } });
    expect(again.statusCode).toBe(200);
    expect(again.json().nomor).toMatchObject({ kode: "spmb", provider_ref: "spmb" });
    expect(stub.tenants.has("spmb")).toBe(true);

    stub.addTenant("spmb-2"); // the engine already knows this tenant, so it is skipped
    const fresh = await admin("POST", "/devices/spmb/sambung-ulang", { payload: { mode: "qr", alasan: "sesi mesin rusak", perangkat_baru: true } });
    expect(fresh.statusCode).toBe(200);
    expect(fresh.json().nomor).toMatchObject({ kode: "spmb", provider_ref: "spmb-3", status: "menunggu_pairing" });
    expect((await pool.query("SELECT 1 FROM kirim_devices")).rowCount).toBe(2);
    const audit = await pool.query<{ metadata: Record<string, unknown> }>("SELECT metadata FROM kirim_audit WHERE aksi = 'nomor.sambung_ulang' ORDER BY occurred_at DESC LIMIT 1");
    expect(audit.rows[0]!.metadata).toMatchObject({ perangkat_baru: true, tenant_lama: "spmb", tenant_baru: "spmb-3" });

    // A new number's code never names a tenant another number already holds.
    expect((await admin("POST", "/modules/keuangan/nomor-baru", { payload: {} })).json().nomor).toMatchObject({ kode: "keuangan", provider_ref: "keuangan" });
    await pool.query("UPDATE kirim_devices SET provider_ref = 'karir' WHERE kode = 'spmb'");
    expect((await admin("POST", "/modules/karir-sq/nomor-baru", { payload: {} })).json().nomor).toMatchObject({ kode: "karir-2", provider_ref: "karir-2" });
  });

  it("§11.2 Nonaktifkan names the cards and routes on the number and needs konfirmasi", async () => {
    await registry();
    await adminAs("admin-session");
    // Keluarga still uses spmb: K-3 refuses before any confirmation.
    expect((await admin("POST", "/devices/spmb/deactivate", { payload: { alasan: "uji", konfirmasi: true } })).json().error.code).toBe("nomor_dipakai_modul_lain");

    const usage = await admin("GET", "/devices/hcis/pemakaian");
    expect(usage.json()).toEqual({ kartu: ["HCIS"], rute: [] });
    const refused = await admin("POST", "/devices/hcis/deactivate", { payload: { alasan: "pindai ulang" } });
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error).toMatchObject({ code: "konfirmasi_diperlukan", dipakai: { kartu: ["HCIS"], rute: [] } });
    expect(refused.json().error.message).toContain("Sambungkan ulang");
    expect((await pool.query<{ status: string }>("SELECT status FROM kirim_devices WHERE kode = 'hcis'")).rows[0]!.status).toBe("tersambung");
    expect((await pool.query("SELECT 1 FROM kirim_audit WHERE aksi = 'nomor.nonaktif'")).rowCount).toBe(0);

    const done = await admin("POST", "/devices/hcis/deactivate", { payload: { alasan: "nomor diblokir", konfirmasi: true } });
    expect(done.json()).toMatchObject({ kode: "hcis", status: "nonaktif" });
    const audit = await pool.query<{ metadata: Record<string, unknown> }>("SELECT metadata FROM kirim_audit WHERE aksi = 'nomor.nonaktif'");
    expect(audit.rows[0]!.metadata).toEqual({ alasan: "nomor diblokir", dipakai: ["HCIS"] });
  });

  it("§11.3 an emptied card gets its old number back instead of a silent second number", async () => {
    await registry();
    await adminAs("admin-session");
    await admin("POST", "/devices/hcis/deactivate", { payload: { alasan: "salah tekan", konfirmasi: true } });
    const card = (await admin("GET", "/modules")).json().modules.find((item: { application_key: string }) => item.application_key === "hcis");
    expect(card).toMatchObject({ peran: "kosong", nomor_lama: [{ kode: "hcis", label: "HCIS", status: "nonaktif" }] });

    const refused = await admin("POST", "/modules/hcis/nomor-baru", { payload: {} });
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error).toMatchObject({ code: "nomor_modul_ada", nomor: [{ kode: "hcis", label: "HCIS", status: "nonaktif" }] });
    expect((await pool.query("SELECT 1 FROM kirim_devices")).rowCount).toBe(2);

    expect((await admin("POST", "/modules/karir-sq/pakai-nomor-lama", { payload: { device: "hcis" } })).json().error.code).toBe("nomor_bukan_milik_modul");
    const back = await admin("POST", "/modules/hcis/pakai-nomor-lama", { payload: { device: "hcis" } });
    expect(back.statusCode).toBe(200);
    expect(back.json()).toMatchObject({ peran: "pemilik", nomor: { kode: "hcis", status: "tersambung" }, nomor_lama: [] });
    const audit = await pool.query<{ metadata: Record<string, unknown> }>("SELECT metadata FROM kirim_audit WHERE aksi = 'kartu.pakai_nomor_lama'");
    expect(audit.rows[0]!.metadata).toEqual({ device: "hcis", diaktifkan: true });
  });

  it("§12 a card on another module's number moves to a third one or back to its own number without Putuskan", async () => {
    await registry();
    await adminAs("admin-session");
    // The owner's 7 November path: own number deactivated, card parked on another module's number.
    await admin("POST", "/devices/hcis/deactivate", { payload: { alasan: "ganti nomor", konfirmasi: true } });
    // A route left behind on a number this card no longer uses (e.g. after that number was deactivated).
    const stale = randomUUID();
    await pool.query(
      `INSERT INTO kirim_devices (id, kode, label, pemilik_consumer_id, provider, provider_ref, status)
       VALUES ($1, 'lama', 'Nomor lama', (SELECT id FROM kirim_consumers WHERE nama = 'keluarga'), 'log', NULL, 'nonaktif')`, [stale]);
    await pool.query(`INSERT INTO kirim_routes (consumer_id, device_id, jenis) VALUES ((SELECT id FROM kirim_consumers WHERE nama = 'hcis'), $1, 'kode')`, [stale]);
    expect((await admin("POST", "/modules/hcis/pakai-nomor", { payload: { device: "spmb", kode_verifikasi: true } })).statusCode).toBe(200);
    const firstAudit = await pool.query<{ metadata: Record<string, unknown> }>("SELECT metadata FROM kirim_audit WHERE aksi = 'kartu.pakai_nomor' AND metadata->>'device' = 'spmb'");
    expect(firstAudit.rows[0]!.metadata).toEqual({ device: "spmb", kode_verifikasi: true, rute_lama: ["lama"] });
    const routes = async () =>
      (await pool.query<{ kode: string; jenis: string }>(
        `SELECT d.kode, r.jenis FROM kirim_routes r JOIN kirim_consumers c ON c.id = r.consumer_id JOIN kirim_devices d ON d.id = r.device_id
          WHERE c.nama = 'hcis' ORDER BY 1, 2`,
      )).rows;
    expect(await routes()).toEqual([{ kode: "spmb", jenis: "kode" }, { kode: "spmb", jenis: "notifikasi" }]);

    // Ubah: straight to a third active number; the borrowed one keeps no route of this module.
    await pool.query(
      `INSERT INTO kirim_devices (id, kode, label, pemilik_consumer_id, provider, provider_ref, status)
       VALUES ($1, 'uji', 'Nomor uji', (SELECT id FROM kirim_consumers WHERE nama = 'keluarga'), 'log', NULL, 'tersambung')`,
      [randomUUID()],
    );
    const moved = await admin("POST", "/modules/hcis/pakai-nomor", { payload: { device: "uji" } });
    expect(moved.json()).toMatchObject({ peran: "pemakai", nomor: { kode: "uji" }, jenis: ["notifikasi"] });
    expect(await routes()).toEqual([{ kode: "uji", jenis: "notifikasi" }]);
    const usedAudit = await pool.query<{ metadata: Record<string, unknown> }>("SELECT metadata FROM kirim_audit WHERE aksi = 'kartu.pakai_nomor' ORDER BY occurred_at DESC, id LIMIT 1");
    expect(usedAudit.rows[0]!.metadata).toEqual({ device: "uji", kode_verifikasi: false, dilepas: "spmb" });

    // Back to its own deactivated number in one step.
    const back = await admin("POST", "/modules/hcis/pakai-nomor-lama", { payload: { device: "hcis" } });
    expect(back.json()).toMatchObject({ peran: "pemilik", nomor: { kode: "hcis", status: "tersambung" } });
    expect(await routes()).toEqual([]);
    const ownAudit = await pool.query<{ metadata: Record<string, unknown> }>("SELECT metadata FROM kirim_audit WHERE aksi = 'kartu.pakai_nomor_lama'");
    expect(ownAudit.rows[0]!.metadata).toEqual({ device: "hcis", diaktifkan: true, dilepas: "uji" });

    // A card on its own number is never moved this way: that number changes WhatsApp with Ganti nomor.
    const refused = await admin("POST", "/modules/hcis/pakai-nomor", { payload: { device: "uji" } });
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error).toMatchObject({ code: "kartu_sudah_tersambung" });
    expect(refused.json().error.message).toContain("Ganti nomor WhatsApp");
    expect(await routes()).toEqual([]);
  });

  it("§12 Ganti nomor WhatsApp re-pairs the same number and says so in the audit", async () => {
    await registry();
    await adminAs("admin-session");
    const response = await admin("POST", "/devices/spmb/sambung-ulang", { payload: { mode: "qr", alasan: "Ganti nomor WhatsApp", ganti_nomor: true } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ nomor: { kode: "spmb", status: "menunggu_pairing" } });
    const audit = await pool.query<{ metadata: Record<string, unknown> }>("SELECT metadata FROM kirim_audit WHERE aksi = 'nomor.sambung_ulang'");
    expect(audit.rows[0]!.metadata).toMatchObject({ ganti_nomor: true, perangkat_baru: false, alasan: "Ganti nomor WhatsApp", status_sebelumnya: "tersambung" });
    const card = (await admin("GET", "/modules")).json().modules.find((item: { application_key: string }) => item.application_key === "spmb-sq");
    expect(card).toMatchObject({ peran: "pemilik", nomor: { kode: "spmb" }, dipakai_juga_oleh: ["keluarga"] });
  });

  it("§11.3 holds a second number paired to the same WhatsApp and merges it into the older number", async () => {
    await registry();
    await adminAs("admin-session");
    await admin("GET", "/devices/spmb/status"); // spmb learns its phone
    expect((await admin("POST", "/devices", { payload: { kode: "spmb-baru", label: "SPMB baru", pemilik: "spmb", provider: "jalurpesan", provider_ref: "spmb-baru" } })).statusCode).toBe(201);
    stub.addTenant("spmb-baru"); // linked to the same phone as spmb

    const status = await admin("GET", "/devices/spmb-baru/status");
    expect(status.json()).toMatchObject({ status: "tersambung", nomor_sama: [{ kode: "spmb", label: "SPMB resmi", status: "tersambung", lebih_dulu: true }] });
    expect(JSON.stringify(status.json())).not.toContain("81200001111");
    const list = (await admin("GET", "/devices")).json();
    expect(list.peringatan.nomor_ganda).toEqual(["spmb-baru"]);
    expect(list.devices.find((device: { kode: string }) => device.kode === "spmb-baru").nomor_ganda).toEqual({ kode: "spmb", label: "SPMB resmi" });
    expect(list.devices.find((device: { kode: string }) => device.kode === "spmb").nomor_ganda).toBeNull();

    // Held: its messages wait in the engine instead of starting a second conversation history. Meanwhile the
    // older number records a later event of its own tenant, so the engine's global cursor runs past the held one.
    stub.addEvent("spmb-baru", "message.received", receivedPayload({ body: "Halo dari HP" }));
    stub.addEvent("spmb", "device.connection", { version: 1 });
    await kirim.ingest!.runOnce();
    expect((await pool.query("SELECT 1 FROM kirim_messages")).rowCount).toBe(0);
    expect((await pool.query<{ ref: string }>("SELECT provider_ref AS ref FROM kirim_events")).rows).toEqual([{ ref: "spmb" }]);

    expect((await admin("POST", "/devices/spmb/pakai-nomor-yang-ada", { payload: { ke: "spmb-baru", alasan: "uji" } })).json().error.code).toBe("nomor_lebih_baru");
    expect((await admin("POST", "/devices/spmb-baru/pakai-nomor-yang-ada", { payload: { ke: "hcis", alasan: "uji" } })).json().error.code).toBe("nomor_tidak_sama");
    // §17: the older number has lost its session (as SPMB had on 5 November), so the duplicate's session moves onto it.
    stub.tenants.get("spmb")!.live = "disconnected";
    await pool.query("UPDATE kirim_devices SET status = 'terputus' WHERE kode = 'spmb'");
    const merged = await admin("POST", "/devices/spmb-baru/pakai-nomor-yang-ada", { payload: { ke: "spmb", alasan: "WhatsApp sama, nomor kedua tidak sengaja" } });
    expect(merged.statusCode).toBe(200);
    expect(merged.json()).toMatchObject({ kode: "spmb", provider_ref: "spmb-baru", status: "tersambung", nomor_ganda: null });
    expect(stub.requests.some((request) => request.path.endsWith("/device/logout"))).toBe(false);
    expect((await pool.query<{ kode: string }>("SELECT kode FROM kirim_devices ORDER BY kode")).rows.map((row) => row.kode)).toEqual(["hcis", "spmb"]);

    await kirim.ingest!.runOnce();
    const messages = await pool.query<{ kode: string }>("SELECT d.kode FROM kirim_messages m JOIN kirim_devices d ON d.id = m.device_id");
    expect(messages.rows).toEqual([{ kode: "spmb" }]);
    const card = (await admin("GET", "/modules")).json().modules.find((item: { application_key: string }) => item.application_key === "spmb-sq");
    expect(card).toMatchObject({ nomor: { kode: "spmb" }, dipakai_juga_oleh: ["keluarga"] });
    const audit = await pool.query<{ aksi: string; objek_ref: string }>("SELECT aksi, objek_ref FROM kirim_audit WHERE aksi LIKE 'nomor.%_duplikat' ORDER BY aksi");
    expect(audit.rows).toEqual([{ aksi: "nomor.gabung_duplikat", objek_ref: "spmb" }, { aksi: "nomor.hapus_duplikat", objek_ref: "spmb-baru" }]);
  });

  it("§11.3 never holds a number that already took in messages, so an existing pair keeps running", async () => {
    await registry();
    await adminAs("admin-session");
    await admin("GET", "/devices/spmb/status");
    await admin("POST", "/devices", { payload: { kode: "spmb-baru", label: "SPMB baru", pemilik: "spmb", provider: "jalurpesan", provider_ref: "spmb-baru" } });
    const tenant = stub.addTenant("spmb-baru", { phone: null });
    stub.addEvent("spmb-baru", "message.received", receivedPayload({ body: "Pesan pertama" }));
    await kirim.ingest!.runOnce();
    tenant.phone = "6281200001111"; // the engine now reports the same WhatsApp as spmb
    const status = await admin("GET", "/devices/spmb-baru/status");
    expect(status.json().nomor_sama).toEqual([expect.objectContaining({ kode: "spmb", lebih_dulu: true })]);
    expect((await admin("GET", "/devices")).json().peringatan.nomor_ganda).toEqual([]);
    stub.addEvent("spmb-baru", "message.received", receivedPayload({ body: "Pesan kedua", id: "wa-2", whatsappMessageId: "wa-2" }));
    await kirim.ingest!.pullDevice((await pool.query<{ id: string }>("SELECT id FROM kirim_devices WHERE kode = 'spmb-baru'")).rows[0]!.id);
    expect((await pool.query("SELECT 1 FROM kirim_messages m JOIN kirim_devices d ON d.id = m.device_id WHERE d.kode = 'spmb-baru'")).rowCount).toBe(2);
  });

  it("§11.3 refuses to merge a duplicate that already holds its own queue", async () => {
    await registry();
    await adminAs("admin-session");
    await admin("GET", "/devices/spmb/status");
    await admin("POST", "/devices", { payload: { kode: "spmb-baru", label: "SPMB baru", pemilik: "spmb", provider: "jalurpesan", provider_ref: "spmb-baru" } });
    stub.addTenant("spmb-baru");
    await admin("GET", "/devices/spmb-baru/status");
    expect((await send("spmb-api", { device: "spmb-baru", jenis: "notifikasi", to: PHONE, text: "x" })).statusCode).toBe(202);
    const refused = await admin("POST", "/devices/spmb-baru/pakai-nomor-yang-ada", { payload: { ke: "spmb", alasan: "uji" } });
    expect(refused.json().error.code).toBe("nomor_sudah_berisi");
    expect((await pool.query("SELECT 1 FROM kirim_devices WHERE kode = 'spmb-baru'")).rowCount).toBe(1);
  });

  /**
   * §17 (2026-11-24): "Pakai nomor yang ada" across applications. Production case: the outside number
   * "Google App Script" was paired to the WhatsApp of Nomor HCIS and the merge stopped at `pemilik_berbeda`.
   * Here SPMB plays the module number the outside application wants to send payroll through.
   */
  const GATEWAY_ID = "00000000-0000-4000-8000-00000000a1a1";

  function api(key: string | null, method: "GET" | "POST" | "PUT", url: string, payload?: Record<string, unknown>, idempotencyKey?: string) {
    return app.inject({
      method,
      url,
      headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}) },
      ...(payload !== undefined ? { payload } : {}),
    });
  }

  async function gatewayConsumer() {
    await pool.query("INSERT INTO kirim_consumers (id, client_id, nama, gerbang) VALUES ($1, 'gerbang:aplikasi-luar', 'aplikasi-luar', true)", [GATEWAY_ID]);
  }

  /** A new outside number, paired to the same WhatsApp as `spmb`; returns its code and key. */
  async function outsideDuplicate(label: string) {
    await admin("GET", "/devices/spmb/status"); // spmb learns its phone
    const created = await admin("POST", "/gerbang/nomor-baru", { payload: {} });
    expect(created.statusCode).toBe(201);
    const kode = created.json().kode as string;
    await pool.query("UPDATE kirim_devices SET label = $2 WHERE kode = $1", [kode, label]);
    stub.addTenant(kode); // the same phone as spmb
    expect((await admin("GET", `/devices/${kode}/status`)).json()).toMatchObject({ status: "tersambung", nomor_sama: [expect.objectContaining({ kode: "spmb", lebih_dulu: true })] });
    const detail = (await admin("GET", "/gerbang")).json() as { nomor: Array<{ kode: string; kunci: { kunci: string } }> };
    return { kode, kunci: detail.nomor.find((nomor) => nomor.kode === kode)!.kunci.kunci };
  }

  async function gatewayRoutes(kode: string) {
    const rows = await pool.query<{ jenis: string }>(
      "SELECT r.jenis FROM kirim_routes r JOIN kirim_devices d ON d.id = r.device_id WHERE r.consumer_id = $1 AND d.kode = $2 ORDER BY 1",
      [GATEWAY_ID, kode],
    );
    return rows.rows.map((row) => row.jenis);
  }

  it("§17 moves an outside number onto a module's number: one owner, one session, the same key, its routes and webhook", async () => {
    await registry();
    await adminAs("admin-session");
    await gatewayConsumer();
    const { kode, kunci } = await outsideDuplicate("Google App Script");
    const hook = await api(kunci, "PUT", "/v1/sambungan/webhook", { url: "https://gas.example.com/kirim" });
    expect(hook.statusCode).toBe(200);
    const secret = hook.json().webhook.secret as string;

    const merged = await admin("POST", `/devices/${kode}/pakai-nomor-yang-ada`, { payload: { ke: "spmb", alasan: "Nomor payroll sama dengan nomor SPMB" } });
    expect(merged.statusCode).toBe(200);
    // spmb keeps its one owner and its live session; the duplicate's session is logged out of WhatsApp.
    expect(merged.json()).toMatchObject({ kode: "spmb", pemilik: "spmb", provider_ref: "spmb", status: "tersambung", nomor_ganda: null });
    expect(stub.tenants.get(kode)!.live).toBe("disconnected");
    expect(stub.tenants.get("spmb")!.live).toBe("connected");
    expect((await pool.query<{ kode: string }>("SELECT kode FROM kirim_devices ORDER BY kode")).rows.map((row) => row.kode)).toEqual(["hcis", "spmb"]);

    // The outside application changes nothing: the same key, now on spmb, with its webhook and secret.
    const connection = await api(kunci, "GET", "/v1/sambungan");
    expect(connection.statusCode).toBe(200);
    expect(connection.json()).toMatchObject({ nomor: { kode: "spmb", status: "tersambung" }, webhook: { url: "https://gas.example.com/kirim", secret } });
    const body = { jenis: "notifikasi", to: PHONE, text: "Slip gaji November sudah terbit" };
    const sent = await api(kunci, "POST", "/v1/messages", body, "payroll-2026-11-001");
    expect(sent.statusCode).toBe(202);
    expect(sent.json()).toEqual({ id: expect.any(String), status: "antre" });
    const replayed = await api(kunci, "POST", "/v1/messages", body, "payroll-2026-11-001");
    expect(replayed.json().id).toBe(sent.json().id);
    expect(Number((await pool.query("SELECT count(*) AS c FROM kirim_outbox o JOIN kirim_devices d ON d.id = o.device_id WHERE d.kode = 'spmb' AND o.consumer_id = $1", [GATEWAY_ID])).rows[0].c)).toBe(1);
    expect((await api(kunci, "GET", `/v1/messages/${sent.json().id}`)).json()).toMatchObject({ id: sent.json().id, status: "antre" });
    expect(await gatewayRoutes("spmb")).toEqual(["kode", "notifikasi"]);
    // On a number it only uses, the key cannot stop the owner's messages with a number-wide opt-out (D-5);
    // an opt-out for its own messages stays open.
    const wide = await api(kunci, "POST", "/v1/optouts", { nomor: PHONE, cakupan: "device", device: "spmb", alasan: "minta berhenti" });
    expect(wide.statusCode).toBe(403);
    expect(wide.json().error.code).toBe("not_owner");
    expect((await api(kunci, "POST", "/v1/optouts", { nomor: PHONE, cakupan: "consumer", alasan: "minta berhenti" })).statusCode).toBe(200);
    expect((await pool.query("SELECT 1 FROM kirim_optouts WHERE cakupan = 'device'")).rowCount).toBe(0);
    // The duplicate's code and engine tenant stay retired: a new outside number gets another one.
    const fresh = await admin("POST", "/gerbang/nomor-baru", { payload: {} });
    expect(fresh.json().kode).not.toBe(kode);
    expect(fresh.json().provider_ref).not.toBe(kode);
    await admin("POST", `/gerbang/nomor/${fresh.json().kode}/hapus`, { payload: {} });

    // One card owns the number; the outside card uses it, under the application's name, with its key.
    const screen = (await admin("GET", "/modules")).json();
    const owner = screen.modules.find((card: { application_key: string }) => card.application_key === "spmb-sq");
    expect(owner).toMatchObject({ peran: "pemilik", nomor: { kode: "spmb" } });
    expect(owner.dipakai_juga_oleh).toContain("Google App Script");
    expect(screen.gerbang.nomor).toEqual([expect.objectContaining({ kode: "spmb", peran: "pemakai", nama_aplikasi: "Google App Script", kunci: expect.objectContaining({ awalan: kunci.slice(0, 12) }) })]);
    expect(JSON.stringify(screen.gerbang)).not.toContain(kunci);

    // Reason and actor are audited.
    const audit = await pool.query<{ actor_ref: string; metadata: Record<string, unknown> }>("SELECT actor_ref, metadata FROM kirim_audit WHERE aksi = 'nomor.gabung_duplikat'");
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0]!.actor_ref).not.toBe("");
    expect(audit.rows[0]!.metadata).toMatchObject({
      dari: kode, sesi: "tetap", tenant_dilepas: kode, pemilik_tetap: "spmb", pemakai_baru: "aplikasi-luar", kunci_pindah: kunci.slice(0, 12), alasan: "Nomor payroll sama dengan nomor SPMB",
    });

    // A second click answers with the same result and changes nothing.
    const before = await auditCount();
    const again = await admin("POST", `/devices/${kode}/pakai-nomor-yang-ada`, { payload: { ke: "spmb", alasan: "Nomor payroll sama dengan nomor SPMB" } });
    expect(again.statusCode).toBe(200);
    expect(again.json()).toMatchObject({ kode: "spmb", provider_ref: "spmb" });
    expect(await auditCount()).toBe(before);

    // The owner cannot cut the number while the outside application sends through it (K-3).
    const cut = await admin("POST", "/devices/spmb/disconnect", { payload: { alasan: "uji" } });
    expect(cut.statusCode).toBe(409);
    expect(cut.json().error.message).toContain("Google App Script");

    // Hapus on the outside card lets go: the key is refused, its routes go, spmb runs on.
    const released = await admin("POST", "/gerbang/nomor/spmb/hapus", { payload: {} });
    expect(released.statusCode).toBe(200);
    expect(released.json()).toMatchObject({ kode: "spmb", dilepas: true });
    expect((await api(kunci, "GET", "/v1/sambungan")).statusCode).toBe(401);
    expect(await gatewayRoutes("spmb")).toEqual([]);
    expect((await admin("GET", "/modules")).json().gerbang.nomor).toEqual([]);
    expect((await pool.query<{ status: string }>("SELECT status FROM kirim_devices WHERE kode = 'spmb'")).rows[0]!.status).toBe("tersambung");
  });

  it("§17 refuses a second outside key on a number, and a module number onto an outside number", async () => {
    await registry();
    await adminAs("admin-session");
    await gatewayConsumer();
    const first = await outsideDuplicate("Google App Script");
    expect((await admin("POST", `/devices/${first.kode}/pakai-nomor-yang-ada`, { payload: { ke: "spmb", alasan: "uji" } })).statusCode).toBe(200);

    const second = await outsideDuplicate("Aplikasi kedua");
    const refused = await admin("POST", `/devices/${second.kode}/pakai-nomor-yang-ada`, { payload: { ke: "spmb", alasan: "uji" } });
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error.code).toBe("nomor_sudah_berkunci");
    // Refused before the engine step: the second number, its session and its key are as they were.
    expect(stub.tenants.get(second.kode)!.live).toBe("connected");
    expect((await api(second.kunci, "GET", "/v1/sambungan")).json()).toMatchObject({ nomor: { kode: second.kode } });
    expect((await api(first.kunci, "GET", "/v1/sambungan")).json()).toMatchObject({ nomor: { kode: "spmb" } });

    // An outside number stays with the "Aplikasi luar" card: a module's newer number is not merged into one.
    const outside = await admin("POST", "/gerbang/nomor-baru", { payload: {} });
    const outsideKode = outside.json().kode as string;
    stub.addTenant(outsideKode, { phone: "6281299990000" });
    await admin("GET", `/devices/${outsideKode}/status`);
    await admin("POST", "/devices", { payload: { kode: "hcis-wa", label: "HCIS WhatsApp", pemilik: "hcis", provider: "jalurpesan", provider_ref: "hcis-wa" } });
    stub.addTenant("hcis-wa", { phone: "6281299990000" });
    await admin("GET", "/devices/hcis-wa/status");
    const wrongWay = await admin("POST", "/devices/hcis-wa/pakai-nomor-yang-ada", { payload: { ke: outsideKode, alasan: "uji" } });
    expect(wrongWay.statusCode).toBe(409);
    expect(wrongWay.json().error.code).toBe("pemilik_berbeda");
    expect(stub.tenants.get("hcis-wa")!.live).toBe("connected");
  });

  it("§17 rolls the whole transfer back when a step fails, and a retry then completes it", async () => {
    await registry();
    await adminAs("admin-session");
    await gatewayConsumer();
    const { kode, kunci } = await outsideDuplicate("Google App Script");
    await pool.query("CREATE OR REPLACE FUNCTION kirim_test_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'uji gagal'; END $$");
    await pool.query("CREATE TRIGGER kirim_test_fail BEFORE DELETE ON kirim_devices FOR EACH ROW EXECUTE FUNCTION kirim_test_fail()");
    try {
      const failed = await admin("POST", `/devices/${kode}/pakai-nomor-yang-ada`, { payload: { ke: "spmb", alasan: "uji" } });
      expect(failed.statusCode).toBeGreaterThanOrEqual(500);
    } finally {
      await pool.query("DROP TRIGGER IF EXISTS kirim_test_fail ON kirim_devices");
      await pool.query("DROP FUNCTION IF EXISTS kirim_test_fail()");
    }
    // Nothing moved: the duplicate, its key, its routes, spmb's routes; no successful merge audited.
    expect((await pool.query("SELECT 1 FROM kirim_devices WHERE kode = $1", [kode])).rowCount).toBe(1);
    expect((await pool.query<{ kode: string }>("SELECT d.kode FROM kirim_api_keys k JOIN kirim_devices d ON d.id = k.device_id")).rows).toEqual([{ kode }]);
    expect(await gatewayRoutes(kode)).toEqual(["kode"]);
    expect(await gatewayRoutes("spmb")).toEqual([]);
    expect((await pool.query("SELECT 1 FROM kirim_audit WHERE aksi = 'nomor.gabung_duplikat' AND hasil = 'berhasil'")).rowCount).toBe(0);
    expect((await api(kunci, "GET", "/v1/sambungan")).json()).toMatchObject({ nomor: { kode } });

    const retried = await admin("POST", `/devices/${kode}/pakai-nomor-yang-ada`, { payload: { ke: "spmb", alasan: "uji" } });
    expect(retried.statusCode).toBe(200);
    expect((await api(kunci, "GET", "/v1/sambungan")).json()).toMatchObject({ nomor: { kode: "spmb" } });
    expect((await pool.query("SELECT 1 FROM kirim_devices WHERE kode = $1", [kode])).rowCount).toBe(0);
  });

  it("§17 lets a module's duplicate number join another module's number as a user of it", async () => {
    await registry();
    await adminAs("admin-session");
    await admin("GET", "/devices/spmb/status");
    await admin("POST", "/devices", { payload: { kode: "hcis-wa", label: "HCIS WhatsApp", pemilik: "hcis", provider: "jalurpesan", provider_ref: "hcis-wa" } });
    await pool.query("UPDATE kirim_consumers SET nomor_device_id = (SELECT id FROM kirim_devices WHERE kode = 'hcis-wa') WHERE nama = 'hcis'");
    stub.addTenant("hcis-wa");
    await admin("GET", "/devices/hcis-wa/status");

    const merged = await admin("POST", "/devices/hcis-wa/pakai-nomor-yang-ada", { payload: { ke: "spmb", alasan: "WhatsApp sama" } });
    expect(merged.statusCode).toBe(200);
    expect(merged.json()).toMatchObject({ kode: "spmb", pemilik: "spmb", provider_ref: "spmb" });
    const card = (await admin("GET", "/modules")).json().modules.find((item: { application_key: string }) => item.application_key === "hcis");
    expect(card).toMatchObject({ peran: "pemakai", nomor: { kode: "spmb" }, pemilik_nomor: "SPMB SQ" });
    const routes = await pool.query<{ jenis: string }>(
      "SELECT r.jenis FROM kirim_routes r JOIN kirim_consumers c ON c.id = r.consumer_id JOIN kirim_devices d ON d.id = r.device_id WHERE c.nama = 'hcis' AND d.kode = 'spmb'",
    );
    expect(routes.rows.map((row) => row.jenis)).toEqual(["notifikasi"]);
    expect((await send("hcis-api", { jenis: "notifikasi", to: PHONE, text: "Pengumuman" })).statusCode).toBe(202);
  });
});
