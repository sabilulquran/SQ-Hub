import { createHmac } from "node:crypto";

import { DEFAULT_CONNECTION_CONFIG } from "@whiskeysockets/baileys";
import Fastify from "fastify";
import multipart from "@fastify/multipart";
import pg from "pg";

import { loadConfig, type WaConfig } from "./config.js";
import { WaCrypto } from "./crypto.js";
import { WaEngine, type EngineStores, type WaLog } from "./engine.js";
import { registerPlatformRoutes } from "./routes/platform.js";
import type { WhatsAppServiceFactory } from "./wa/device-manager.js";
import { ContactStore } from "./store/contacts.js";
import { PgDeviceRegistry } from "./store/device-registry.js";
import { EventStore } from "./store/events.js";
import { IdempotencyStore } from "./store/idempotency.js";
import { MediaStore } from "./store/media.js";
import { HistoryImportStore, MessageIndex } from "./store/messages.js";
import { PhoneStateStore } from "./store/phone-state.js";

/** KIRIM-IMPL-005 §2: the worker process. One Node process for every number, loopback only. */

const HOUSEKEEPING_INTERVAL_MS = 15 * 60 * 1000;
const RECONNECT_SWEEP_INTERVAL_MS = 2 * 60 * 1000;
/** A send is given a minute by Baileys; a pending key older than this was left by a dead process. */
const STALE_IDEMPOTENCY_MINUTES = 10;

export interface RunningWorker {
  /** Where the worker is listening, so a test can talk to it without guessing a port. */
  url: string;
  stop(): Promise<void>;
}

export interface WorkerOverrides {
  /** Test seam: a WhatsApp service that does not open a socket. */
  serviceFactory?: WhatsAppServiceFactory;
}

export async function startWorker(env: NodeJS.ProcessEnv = process.env, overrides: WorkerOverrides = {}): Promise<RunningWorker> {
  const config = loadConfig(env);
  const log: WaLog = (entry, message) => {
    if (config.logLevel === "silent") return;
    // JSON lines, and never a number, a body, a QR or a pairing code (§12).
    process.stdout.write(`${JSON.stringify({ time: new Date().toISOString(), ...entry, message })}\n`);
  };

  const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 2, application_name: "kirim-wa" });
  const crypto = new WaCrypto(config.dataKeys);
  const stores: EngineStores = {
    devices: new PgDeviceRegistry(pool, log),
    events: new EventStore(pool, crypto),
    media: new MediaStore(pool, crypto, config.mediaRoot),
    messages: new MessageIndex(pool, crypto),
    imports: new HistoryImportStore(pool),
    contacts: new ContactStore(pool, crypto),
    phoneState: new PhoneStateStore(pool, crypto, log),
  };
  const idempotency = new IdempotencyStore(pool, crypto);
  const engine = new WaEngine(config, stores, log, overrides.serviceFactory);

  await engine.load();

  const app = Fastify({ logger: false, bodyLimit: 32 * 1024 * 1024 });
  await app.register(multipart, { limits: { fileSize: 64 * 1024 * 1024, files: 1 } });
  await registerPlatformRoutes(app, { config, engine, stores, idempotency, log });

  // The push path (§5): a nudge so Kirim SQ pulls sooner. It is never the source of truth, so a
  // failed push is logged and forgotten; the cursor still carries the event. Wrapped before the
  // numbers connect, so the messages WhatsApp replays on reconnect are pushed too.
  if (config.webhook) notifyOnAppend(stores, config.webhook, log);

  await app.listen({ port: config.port, host: config.host });
  const address = app.server.address();
  const port = typeof address === "object" && address ? address.port : config.port;
  // KIRIM-IMPL-005 §19.4. WhatsApp refuses a handshake from a client build it has retired, and the
  // refusal arrives as a plain 405 that looks exactly like throttling. The only way to tell the two
  // apart afterwards is to know which WhatsApp Web build this engine announced, so it is logged at
  // every start; Baileys pins it per release, so it changes only when the dependency is upgraded.
  log(
    { event: "kirim_wa.listening", port, waWebVersion: DEFAULT_CONNECTION_CONFIG.version.join(".") },
    "kirim-wa is listening on loopback",
  );

  // Reconnecting the numbers happens after the port is open, and is not awaited. The Mi8 watchdog
  // gives a service 90 seconds to answer `/health` before it kills and relaunches it, and one
  // number whose phone is unreachable can hold a `connect()` far longer than that. Restoring
  // before listening would therefore let a single bad number restart-loop the whole engine and
  // keep every other number down with it.
  const restored = engine
    .start()
    .catch((error: unknown) => log({ event: "kirim_wa.restore.failed", errorType: error instanceof Error ? error.name : "unknown" }, "restoring numbers failed"));

  // KIRIM-IMPL-005 §19.2: short beat, so a number that nothing else is working on is never more
  // than a couple of minutes away from being tried again.
  const reconnectSweep = setInterval(() => {
    void engine.reviveNumbers();
  }, RECONNECT_SWEEP_INTERVAL_MS);
  reconnectSweep.unref();

  const housekeeping = setInterval(() => {
    void (async () => {
      await idempotency.releaseStale(STALE_IDEMPOTENCY_MINUTES).catch(() => 0);
      await idempotency.prune(config.messageRetentionDays).catch(() => 0);
      await engine.housekeeping();
    })();
  }, HOUSEKEEPING_INTERVAL_MS);
  housekeeping.unref();

  return {
    url: `http://${config.host}:${port}`,
    async stop() {
      clearInterval(housekeeping);
      clearInterval(reconnectSweep);
      await restored;
      await app.close().catch(() => undefined);
      // The sockets' listeners write in the background, so the queued writes are let through
      // before the pool closes under them.
      await Promise.all([
        stores.events.drain().catch(() => undefined),
        stores.devices.drain().catch(() => undefined),
        stores.phoneState.drain().catch(() => undefined),
      ]);
      await pool.end().catch(() => undefined);
    },
  };
}

/**
 * Wraps the event store's append so each new event also pokes Kirim SQ. The signature is the one
 * `/internal/kirim/engine/jalurpesan/webhook` already checks, so one secret and one route serve
 * both engines and Kirim SQ needs no change (§5).
 */
function notifyOnAppend(stores: EngineStores, webhook: { url: string; secret: string }, log: WaLog): void {
  const append = stores.events.append.bind(stores.events);
  stores.events.append = async (input) => {
    const event = await append(input);
    void push(webhook, { eventId: event.eventId, deviceId: event.deviceId, type: event.type }, log);
    return event;
  };
}

async function push(webhook: { url: string; secret: string }, body: Record<string, unknown>, log: WaLog): Promise<void> {
  try {
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const payload = JSON.stringify(body);
    const signature = createHmac("sha256", webhook.secret).update(`${timestamp}.${payload}`).digest("hex");
    await fetch(webhook.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-jalurpesan-signature": `v1=${signature}`,
        "x-jalurpesan-timestamp": timestamp,
      },
      body: payload,
      signal: AbortSignal.timeout(5_000),
    });
  } catch (error) {
    log({ event: "kirim_wa.push.failed", errorType: error instanceof Error ? error.name : "unknown" }, "push to Kirim SQ failed; the cursor still carries the event");
  }
}

export type { WaConfig };
