import { Boom } from "@hapi/boom";
import { describe, expect, it } from "vitest";

import { closeDetail } from "../src/wa/service.js";

/**
 * KIRIM-IMPL-005 §19.7. On 3 December 2026 the HCIS number was closing with a 500 about every
 * fifty minutes and the log could not say why, because the engine kept the status code and threw
 * away the sentence. These are the two shapes Baileys actually produces, taken from
 * `Socket/socket.js`: a `<stream:error>` becomes `Stream Errored (<tag>)` with the node attached,
 * and a `<failure>` becomes `Connection Failure` with the node's attributes attached. Both arrive
 * as 500 — the first because `CODE_MAP` has no entry for the tag, the second because WhatsApp
 * said so — so the sentence is the only thing that separates them.
 */

describe("closeDetail", () => {
  it("names the stream error that Baileys could not map to a code", () => {
    const error = new Boom("Stream Errored (frequent-disconnects)", {
      statusCode: 500,
      data: { tag: "frequent-disconnects", attrs: {}, content: undefined },
    });
    // The tag is already in the sentence; it is not repeated on the end of it.
    expect(closeDetail(error)).toBe("Stream Errored (frequent-disconnects)");
  });

  it("separates WhatsApp's own refusal from an unmapped stream error", () => {
    const failure = new Boom("Connection Failure", { statusCode: 500, data: { reason: "500", location: "fra" } });
    expect(closeDetail(failure)).toBe("Connection Failure (500)");

    const unmapped = new Boom("Stream Errored (unknown)", { statusCode: 500, data: { tag: "unknown", attrs: {} } });
    // Same status code, different sentence. Without this the two read identically in the log,
    // which is exactly why the cause could not be named.
    expect(closeDetail(unmapped)).not.toBe(closeDetail(failure));
  });

  it("still reads when the failure node carries no reason of its own", () => {
    expect(closeDetail(new Boom("Connection Failure", { statusCode: 500, data: {} }))).toBe("Connection Failure");
  });

  it("takes a number for a reason as readily as a string", () => {
    expect(closeDetail(new Boom("Connection Failure", { statusCode: 401, data: { reason: 401 } }))).toBe("Connection Failure (401)");
  });

  it("keeps nobody's number, however the node carries it", () => {
    const error = new Boom("Stream Errored (conflict)", {
      statusCode: 440,
      data: { reason: "6285175201627:1@s.whatsapp.net" },
    });
    const detail = closeDetail(error);
    expect(detail).toBe("Stream Errored (conflict) (<digits>:1@s.whatsapp.net)");
    expect(detail).not.toContain("6285175201627");
  });

  it("says nothing when there is nothing to say", () => {
    expect(closeDetail(undefined)).toBeUndefined();
    expect(closeDetail(new Error(""))).toBeUndefined();
    expect(closeDetail("not an error")).toBeUndefined();
  });

  it("reads a plain error too, since not every close arrives as a Boom", () => {
    expect(closeDetail(new Error("socket hang up"))).toBe("socket hang up");
  });
});
