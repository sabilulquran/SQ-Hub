import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Boom } from "@hapi/boom";
import { DisconnectReason } from "@whiskeysockets/baileys";
import { describe, expect, it } from "vitest";

import {
  AUTO_RECONNECT_BAD_SESSION_MIN_DELAY_MS,
  AUTO_RECONNECT_DELAYS_MS,
  AUTO_RECONNECT_MAX_DELAY_MS,
  AUTO_RECONNECT_THROTTLED_MIN_DELAY_MS,
  AUTO_RECONNECT_VISIBLE_ATTEMPTS,
  BAD_SESSION_CLOSES_BEFORE_RESET,
  WHATSAPP_THROTTLED_STATUS,
  WhatsAppService,
  WhatsAppSessionResetRequiredError,
  autoReconnectDelayMs,
  classifyDisconnect,
  isUnmappedStreamError,
  type DeviceState,
  type WhatsAppServiceDependencies,
} from "../src/wa/service.js";

/**
 * Carried over from JalurPesan `server/test/whatsapp-reconnect.test.ts` (KIRIM-IMPL-005 §13).
 * This is the behaviour a number on a phone depends on: an ordinary network drop heals itself,
 * a logout never reconnects behind the owner's back, and a session WhatsApp has rejected stops
 * trying instead of hammering until the number is blocked.
 */

type ConnectionUpdateListener = (update: {
  connection?: "open" | "close" | "connecting";
  lastDisconnect?: { error: Error };
}) => void;

class FakeSocket {
  readonly user = { id: "628123456789@s.whatsapp.net", name: "Test device" };
  private connectionListener: ConnectionUpdateListener = () => undefined;
  readonly ev = {
    on: (event: string, listener: (...args: never[]) => void) => {
      if (event === "connection.update") {
        this.connectionListener = listener as unknown as ConnectionUpdateListener;
      }
    },
  };

  emitOpen(): void {
    this.connectionListener({ connection: "open" });
  }

  emitClose(statusCode: number): void {
    this.connectionListener({ connection: "close", lastDisconnect: { error: new Boom("closed", { statusCode }) } });
  }

  /**
   * A `<stream:error>` exactly as Baileys 7.0.0 hands it on: the tag in the sentence, the node as
   * `data`, and 500 only because `CODE_MAP` has no number for that tag.
   */
  emitStreamError(tag: string): void {
    const error = new Boom(`Stream Errored (${tag})`, {
      statusCode: DisconnectReason.badSession,
      data: { tag, attrs: {}, content: undefined },
    });
    this.connectionListener({ connection: "close", lastDisconnect: { error } });
  }

  end(): void {}
  async logout(): Promise<void> {}
  async sendMessage(): Promise<{ key: { id: string } }> {
    return { key: { id: "message-1" } };
  }
}

function dependencies(options: {
  sockets: FakeSocket[];
  sleep?: (milliseconds: number) => Promise<void>;
  failAfterFirstSocket?: boolean;
}): WhatsAppServiceDependencies {
  let createCount = 0;
  return {
    createSocket: (() => {
      createCount += 1;
      if (options.failAfterFirstSocket && createCount > 1) throw new Error("start failed");
      const socket = new FakeSocket();
      options.sockets.push(socket);
      return socket;
    }) as WhatsAppServiceDependencies["createSocket"],
    loadAuthState: (async () => ({ state: {}, saveCreds: async () => undefined })) as WhatsAppServiceDependencies["loadAuthState"],
    qrToDataUrl: (async () => "data:image/png;base64,test") as WhatsAppServiceDependencies["qrToDataUrl"],
    sleep: options.sleep ?? (async () => undefined),
    now: () => "2026-11-17T12:00:00.000Z",
  };
}

async function flushAsyncWork(): Promise<void> {
  await new Promise<void>((resolve) => setImmediate(resolve));
  await new Promise<void>((resolve) => setImmediate(resolve));
}

describe("reconnect", () => {
  it("recovers from an ordinary connection loss and says why, without content", async () => {
    const sockets: FakeSocket[] = [];
    const states: DeviceState[] = [];
    const service = new WhatsAppService(join(tmpdir(), "kirim-wa-reconnect-ordinary"), (state) => states.push(state), dependencies({ sockets }));

    await service.connect();
    sockets[0]!.emitOpen();
    sockets[0]!.emitClose(DisconnectReason.connectionLost);
    await flushAsyncWork();

    expect(sockets).toHaveLength(2);
    expect(service.getState().lastDisconnectReason).toBe("connection_lost");
    expect(service.getState().lastDisconnectCode).toBe(DisconnectReason.connectionLost);
    expect(service.getState().requiresReset).toBe(false);
    expect(service.getState().reconnectAttempts).toBe(1);
    expect(states.some((state) => state.status === "connecting")).toBe(true);
  });

  it("never reconnects after a logout and asks for a reset", async () => {
    const sockets: FakeSocket[] = [];
    const service = new WhatsAppService(join(tmpdir(), "kirim-wa-reconnect-logged-out"), undefined, dependencies({ sockets }));

    await service.connect();
    sockets[0]!.emitClose(DisconnectReason.loggedOut);
    await flushAsyncWork();

    expect(sockets).toHaveLength(1);
    expect(service.getState()).toEqual({
      status: "disconnected",
      qr: null,
      jid: null,
      name: null,
      connectedAt: null,
      lastDisconnectReason: "logged_out",
      lastDisconnectCode: DisconnectReason.loggedOut,
      // §19.7: whatever the socket said on its way out, kept beside the code.
      lastDisconnectDetail: "closed",
      lastDisconnectedAt: "2026-11-17T12:00:00.000Z",
      loggedOut: true,
      requiresReset: true,
      reconnectAttempts: 0,
    });
  });

  it("stops retrying a session WhatsApp rejected again and again, until it is reset", async () => {
    const directory = await mkdtemp(join(tmpdir(), "kirim-wa-reconnect-stale-"));
    const sockets: FakeSocket[] = [];
    try {
      await mkdir(directory, { recursive: true });
      await writeFile(join(directory, "creds.json"), "{}", "utf8");
      const service = new WhatsAppService(directory, undefined, dependencies({ sockets }));

      await service.connect();
      for (let close = 0; close < BAD_SESSION_CLOSES_BEFORE_RESET; close += 1) {
        expect(sockets).toHaveLength(close + 1);
        sockets[close]!.emitClose(DisconnectReason.badSession);
        await flushAsyncWork();
      }

      // The last close is the one that is believed, so it opened no further socket.
      expect(sockets).toHaveLength(BAD_SESSION_CLOSES_BEFORE_RESET);
      expect(service.getState().lastDisconnectReason).toBe("bad_session");
      expect(service.getState().requiresReset).toBe(true);
      await expect(service.connect()).rejects.toBeInstanceOf(WhatsAppSessionResetRequiredError);
      await expect(service.reconnect()).rejects.toBeInstanceOf(WhatsAppSessionResetRequiredError);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  /**
   * The HCIS number on 2026-12-02: one 500 took it off the air for fifteen hours, and the session
   * it was said to have lost then connected on the first retry. A number is only given up on once
   * WhatsApp has said the same thing several times over.
   */
  it("keeps a number whose session was rejected once, and forgets it after a connection opens", async () => {
    const directory = await mkdtemp(join(tmpdir(), "kirim-wa-reconnect-badsession-"));
    const sockets: FakeSocket[] = [];
    try {
      await mkdir(directory, { recursive: true });
      await writeFile(join(directory, "creds.json"), "{}", "utf8");
      const service = new WhatsAppService(directory, undefined, dependencies({ sockets }));

      await service.connect();
      sockets[0]!.emitClose(DisconnectReason.badSession);
      await flushAsyncWork();

      expect(sockets).toHaveLength(2);
      expect(service.getState().lastDisconnectReason).toBe("bad_session");
      expect(service.getState().lastDisconnectCode).toBe(DisconnectReason.badSession);
      expect(service.getState().requiresReset).toBe(false);

      sockets[1]!.emitOpen();
      expect(service.getState().status).toBe("connected");

      // The count started again, so the next rejection is a first one, not the second of a run.
      sockets[1]!.emitClose(DisconnectReason.badSession);
      await flushAsyncWork();
      expect(service.getState().requiresReset).toBe(false);
      expect(sockets).toHaveLength(3);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("gives a connect asked for from outside the whole tolerance, not what is left of a run", async () => {
    const directory = await mkdtemp(join(tmpdir(), "kirim-wa-reconnect-manual-"));
    const sockets: FakeSocket[] = [];
    try {
      await mkdir(directory, { recursive: true });
      await writeFile(join(directory, "creds.json"), "{}", "utf8");
      // The ladder never gets past its first sleep, so every socket here is one this test asked for.
      const service = new WhatsAppService(directory, undefined, dependencies({ sockets, sleep: () => new Promise<void>(() => undefined) }));

      for (let attempt = 0; attempt < BAD_SESSION_CLOSES_BEFORE_RESET; attempt += 1) {
        await service.connect();
        expect(sockets).toHaveLength(attempt + 1);
        sockets[attempt]!.emitClose(DisconnectReason.badSession);
        await flushAsyncWork();
        // Each of these is a first rejection, not the next in a run, so none is ever believed.
        expect(service.getState().requiresReset).toBe(false);
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("makes one reconnect out of duplicate close events and never stops trying after that", async () => {
    const sockets: FakeSocket[] = [];
    let releaseDelay: (() => void) | undefined;
    let sleepCalls = 0;
    const sleep = () => {
      sleepCalls += 1;
      return new Promise<void>((resolve) => {
        releaseDelay = resolve;
      });
    };
    const service = new WhatsAppService(join(tmpdir(), "kirim-wa-reconnect-duplicate"), undefined, dependencies({ sockets, sleep }));

    await service.connect();
    sockets[0]!.emitClose(DisconnectReason.connectionClosed);
    sockets[0]!.emitClose(DisconnectReason.connectionClosed);
    expect(sleepCalls).toBe(1);
    releaseDelay!();
    await flushAsyncWork();
    expect(sockets).toHaveLength(2);

    // A socket that can never be built again: before 2026-12-02 the number was given up on after
    // three tries and stayed down until somebody pressed a button. It now keeps climbing.
    const failingSockets: FakeSocket[] = [];
    const delays: number[] = [];
    let releaseRetry: (() => void) | undefined;
    const failing = new WhatsAppService(
      join(tmpdir(), "kirim-wa-reconnect-persistent"),
      undefined,
      dependencies({
        sockets: failingSockets,
        failAfterFirstSocket: true,
        sleep: (milliseconds) => {
          delays.push(milliseconds);
          return new Promise<void>((resolve) => {
            releaseRetry = resolve;
          });
        },
      }),
    );
    await failing.connect();
    failingSockets[0]!.emitClose(DisconnectReason.connectionLost);
    for (let round = 0; round < AUTO_RECONNECT_VISIBLE_ATTEMPTS + 2; round += 1) {
      releaseRetry!();
      await flushAsyncWork();
    }

    expect(failing.getState().reconnectAttempts).toBeGreaterThan(AUTO_RECONNECT_VISIBLE_ATTEMPTS);
    expect(delays.slice(0, 4)).toEqual([2_000, 5_000, 15_000, 60_000]);
    // Honest in Kirim SQ while the engine keeps working in the background.
    expect(failing.getState().status).toBe("disconnected");
    expect(failingSockets).toHaveLength(1);
    await failing.stop("test over");
  });

  it("waits out a handshake WhatsApp refused instead of hammering it", () => {
    const refused = classifyDisconnect(WHATSAPP_THROTTLED_STATUS);
    expect(refused.reason).toBe("connection_throttled");
    expect(refused.autoReconnect).toBe(true);
    expect(refused.requiresReset).toBe(false);
    expect(autoReconnectDelayMs(1, WHATSAPP_THROTTLED_STATUS)).toBe(AUTO_RECONNECT_THROTTLED_MIN_DELAY_MS);
    expect(autoReconnectDelayMs(1, DisconnectReason.connectionLost)).toBe(2_000);
    expect(autoReconnectDelayMs(99, null)).toBe(AUTO_RECONNECT_MAX_DELAY_MS);
  });

  /**
   * KIRIM-IMPL-005 §19.8. The HCIS number on 2026-12-03: a `<stream:error>` tagged `ack` every
   * fifty minutes, reported as 500 only because Baileys has no number for that tag, reconnecting
   * on the very same keys each time. Waiting out the rejected-session floor for it spent about a
   * quarter of an hour of the number's day off the air for nothing.
   */
  it("comes straight back from a stream error Baileys only guessed at", async () => {
    const sockets: FakeSocket[] = [];
    const delays: number[] = [];
    const service = new WhatsAppService(
      join(tmpdir(), "kirim-wa-reconnect-unmapped"),
      undefined,
      dependencies({ sockets, sleep: async (milliseconds) => void delays.push(milliseconds) }),
    );

    await service.connect();
    sockets[0]!.emitOpen();
    sockets[0]!.emitStreamError("ack");
    await flushAsyncWork();

    expect(delays).toEqual([AUTO_RECONNECT_DELAYS_MS[0]]);
    expect(sockets).toHaveLength(2);
    // Reported exactly as it arrived: the code is not softened, only the waiting is.
    expect(service.getState().lastDisconnectCode).toBe(DisconnectReason.badSession);
    expect(service.getState().lastDisconnectDetail).toBe("Stream Errored (ack)");
    expect(service.getState().requiresReset).toBe(false);
  });

  it("still waits out a session WhatsApp itself rejected", async () => {
    const sockets: FakeSocket[] = [];
    const delays: number[] = [];
    const service = new WhatsAppService(
      join(tmpdir(), "kirim-wa-reconnect-real-rejection"),
      undefined,
      dependencies({ sockets, sleep: async (milliseconds) => void delays.push(milliseconds) }),
    );

    await service.connect();
    sockets[0]!.emitOpen();
    sockets[0]!.emitClose(DisconnectReason.badSession);
    await flushAsyncWork();

    expect(delays).toEqual([AUTO_RECONNECT_BAD_SESSION_MIN_DELAY_MS]);
  });

  it("never retires a number over stream errors it was only guessing about", async () => {
    const sockets: FakeSocket[] = [];
    const service = new WhatsAppService(join(tmpdir(), "kirim-wa-reconnect-unmapped-run"), undefined, dependencies({ sockets }));

    await service.connect();
    for (let close = 0; close <= BAD_SESSION_CLOSES_BEFORE_RESET; close += 1) {
      sockets[close]!.emitStreamError("ack");
      await flushAsyncWork();
      expect(service.getState().requiresReset).toBe(false);
    }
    // Still trying, with one more socket than closes: a guess never spends the tolerance.
    expect(sockets).toHaveLength(BAD_SESSION_CLOSES_BEFORE_RESET + 2);
  });

  it("leaves a run of real rejections exactly where it was when a guessed one lands in it", async () => {
    const sockets: FakeSocket[] = [];
    const service = new WhatsAppService(join(tmpdir(), "kirim-wa-reconnect-interleaved"), undefined, dependencies({ sockets }));

    await service.connect();
    let socket = 0;
    for (; socket < BAD_SESSION_CLOSES_BEFORE_RESET - 1; socket += 1) {
      sockets[socket]!.emitClose(DisconnectReason.badSession);
      await flushAsyncWork();
    }
    expect(service.getState().requiresReset).toBe(false);

    sockets[socket]!.emitStreamError("ack");
    await flushAsyncWork();
    socket += 1;
    expect(service.getState().requiresReset).toBe(false);

    // Neither counted nor forgiven: the next real rejection is still the one that is believed.
    sockets[socket]!.emitClose(DisconnectReason.badSession);
    await flushAsyncWork();
    expect(service.getState().requiresReset).toBe(true);
  });

  it("tells a 500 Baileys fell back to from a 500 WhatsApp gave", () => {
    const unmapped = new Boom("Stream Errored (ack)", { statusCode: DisconnectReason.badSession, data: { tag: "ack", attrs: {} } });
    expect(isUnmappedStreamError(unmapped)).toBe(true);
    expect(autoReconnectDelayMs(1, DisconnectReason.badSession, true)).toBe(AUTO_RECONNECT_DELAYS_MS[0]);

    // WhatsApp's own refusal, which keeps the floor.
    expect(isUnmappedStreamError(new Boom("Connection Failure", { statusCode: DisconnectReason.badSession, data: { reason: "500" } }))).toBe(false);
    // A stream error Baileys did map is not a fallback, whatever it says.
    expect(isUnmappedStreamError(new Boom("Stream Errored (conflict)", { statusCode: DisconnectReason.connectionReplaced }))).toBe(false);
    expect(isUnmappedStreamError(new Error("Stream Errored (ack)"))).toBe(false);
    expect(isUnmappedStreamError(undefined)).toBe(false);
  });

  it("tells a session that must be re-paired from one that may simply be retried", () => {
    expect(classifyDisconnect(DisconnectReason.loggedOut).requiresReset).toBe(true);
    expect(classifyDisconnect(DisconnectReason.badSession).requiresReset).toBe(true);
    expect(autoReconnectDelayMs(1, DisconnectReason.badSession)).toBe(AUTO_RECONNECT_BAD_SESSION_MIN_DELAY_MS);
    expect(autoReconnectDelayMs(6, DisconnectReason.badSession)).toBe(900_000);
    expect(classifyDisconnect(DisconnectReason.connectionLost).autoReconnect).toBe(true);
    expect(classifyDisconnect(DisconnectReason.restartRequired).autoReconnect).toBe(true);
  });
});
