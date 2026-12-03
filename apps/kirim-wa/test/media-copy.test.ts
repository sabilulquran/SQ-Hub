import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";

import { Boom } from "@hapi/boom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MEDIA_DOWNLOAD_ATTEMPTS, MEDIA_DOWNLOAD_RETRY_MS, WaEngine, safeReason, type EngineStores, type WaConfig } from "../src/engine.js";
import { MediaTooLargeError } from "../src/store/media.js";

/**
 * KIRIM-IMPL-005 §19.6. Between 19 and 30 November 2026 fourteen inbound files were lost, every
 * one of them logged as nothing but `"errorType":"TypeError"` — not enough to tell anybody what
 * broke. These are the two things that episode asked for: say what happened, and try twice.
 */

const config = (authRoot: string, mediaRoot: string): WaConfig => ({
  port: 0,
  host: "127.0.0.1",
  databaseUrl: "postgres://unused",
  platformKey: "unused",
  platformId: "sq-hub",
  authRoot,
  mediaRoot,
  dataKeys: [{ kid: "k1", key: Buffer.alloc(32) }],
  maxDevices: 6,
  connectStaggerMs: 0,
  mediaTtlHours: 24,
  messageRetentionDays: 30,
  webhook: null,
  logLevel: "silent",
});

/** Only the two stores this path touches are real enough to answer; the rest are never reached. */
const stores = (storeStream: () => Promise<never>): EngineStores =>
  ({
    devices: { list: () => [], load: async () => undefined },
    media: { storeStream },
  }) as unknown as EngineStores;

const inbound = (download: () => Promise<Readable>) => ({
  mediaType: "image",
  mimeType: "image/jpeg",
  originalFilename: null,
  download,
});

describe("copying an inbound file", () => {
  let authRoot: string;
  let mediaRoot: string;
  const entries: Array<Record<string, unknown>> = [];

  const engineWith = (storeStream: () => Promise<never>) =>
    new WaEngine(config(authRoot, mediaRoot), stores(storeStream), (entry) => entries.push(entry), (() => {
      throw new Error("no socket in this test");
    }) as never);

  /** Runs the copy with the retry delay skipped, so the test does not wait two seconds for it. */
  const copy = async (engine: WaEngine, message: ReturnType<typeof inbound>) => {
    const run = (engine as unknown as { copyInboundMedia: (id: string, m: unknown) => Promise<unknown> }).copyInboundMedia("hcis", message);
    await vi.advanceTimersByTimeAsync(MEDIA_DOWNLOAD_RETRY_MS * MEDIA_DOWNLOAD_ATTEMPTS);
    return run;
  };

  beforeEach(async () => {
    vi.useFakeTimers();
    entries.length = 0;
    authRoot = await mkdtemp(join(tmpdir(), "kirim-wa-media-auth-"));
    mediaRoot = await mkdtemp(join(tmpdir(), "kirim-wa-media-root-"));
  });

  afterEach(async () => {
    vi.useRealTimers();
    await rm(authRoot, { recursive: true, force: true });
    await rm(mediaRoot, { recursive: true, force: true });
  });

  it("fetches the file again when the first try breaks, and says what broke", async () => {
    let downloads = 0;
    const engine = engineWith(() => {
      throw new TypeError("Cannot read properties of undefined (reading 'mediaKey')");
    });

    expect(
      await copy(
        engine,
        inbound(async () => {
          downloads += 1;
          return Readable.from([Buffer.from("x")]);
        }),
      ),
    ).toBeNull();

    expect(downloads).toBe(MEDIA_DOWNLOAD_ATTEMPTS);
    const failures = entries.filter((entry) => entry.event === "kirim_wa.media_download.failed");
    expect(failures).toHaveLength(MEDIA_DOWNLOAD_ATTEMPTS);
    expect(failures[0]).toMatchObject({ device: "hcis", errorType: "TypeError", mediaType: "image", attempt: 1, retrying: true });
    // The whole point: the error's own words reach the log, not just its class name.
    expect(failures[0]!.reason).toBe("Cannot read properties of undefined (reading 'mediaKey')");
    expect(failures[1]).toMatchObject({ attempt: MEDIA_DOWNLOAD_ATTEMPTS, retrying: false });
  });

  it("does not fetch the file again when this worker is the one refusing it", async () => {
    let downloads = 0;
    const engine = engineWith(() => {
      throw new MediaTooLargeError();
    });

    expect(
      await copy(
        engine,
        inbound(async () => {
          downloads += 1;
          return Readable.from([Buffer.from("x")]);
        }),
      ),
    ).toBeNull();

    // A file over the limit is over the limit the second time too; the phone is not asked again.
    expect(downloads).toBe(1);
    expect(entries.filter((entry) => entry.event === "kirim_wa.media_download.failed")).toHaveLength(1);
  });

  it("carries WhatsApp's own status code when the media host is the one saying no", async () => {
    const engine = engineWith(() => {
      throw new Boom("Media not found", { statusCode: 404 });
    });

    await copy(
      engine,
      inbound(async () => Readable.from([Buffer.from("x")])),
    );

    expect(entries.find((entry) => entry.event === "kirim_wa.media_download.failed")).toMatchObject({ status: 404, reason: "Media not found" });
  });
});

describe("safeReason", () => {
  it("keeps the words and drops what could identify anyone", () => {
    expect(safeReason(new Error("download failed for https://mmg.whatsapp.net/d/f/Ab12Cd.enc"))).toBe("download failed for <url>");
    expect(safeReason(new Error("no session for 6285175201627:1@s.whatsapp.net"))).toBe("no session for <digits>:1@s.whatsapp.net");
    expect(safeReason(new Error("chat 62-851-7520-1627"))).toBe("chat <digits>");
    // A short number is a length, an index or a status — those are the useful part of a message.
    expect(safeReason(new Error("expected 112 bytes, got 48"))).toBe("expected 112 bytes, got 48");
    expect(safeReason(new Error("bad mac for 3EB0C767D82B1E4A9F5C2D18B7A64E0913FF"))).toBe("bad mac for <token>");
    expect(safeReason(new Error(`${"x".repeat(200)}`))).toBe("<token>");
    expect(safeReason(new Error(""))).toBeUndefined();
    expect(safeReason("not an error")).toBeUndefined();
  });
});
