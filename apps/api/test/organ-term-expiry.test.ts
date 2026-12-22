import { afterEach, describe, expect, it, vi } from "vitest";

import { jakartaMinuteOfDay, startOrganTermExpiry } from "../src/modules/organ-membership/term-expiry.js";

afterEach(() => {
  vi.useRealTimers();
});

describe("ORGAN-IMPL-002 §7 daily round", () => {
  it("reads the clock in WIB", () => {
    expect(jakartaMinuteOfDay(new Date("2026-12-21T20:15:00Z"))).toBe(3 * 60 + 15);
  });

  it("waits fifteen minutes, then acts only from 03:15 WIB", async () => {
    vi.useFakeTimers();
    let now = new Date("2026-12-21T19:00:00Z"); // 02:00 WIB
    const expire = vi.fn(async () => ({ ended: 0, failed: 0 }));
    const stop = startOrganTermExpiry({ expire, log: () => undefined, now: () => now });
    await vi.advanceTimersByTimeAsync(14 * 60_000);
    expect(expire).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(expire).not.toHaveBeenCalled(); // still before 03:15 WIB
    now = new Date("2026-12-21T20:20:00Z"); // 03:20 WIB
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(expire).toHaveBeenCalledTimes(1);
    await stop();
  });
});
