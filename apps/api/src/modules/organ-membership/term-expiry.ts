/**
 * ORGAN-IMPL-002 §7 (K-1): the daily round that ends memberships whose last day has passed.
 *
 * Runs inside the Hub process on a ten-minute tick and acts only from 03:15 WIB (well clear of
 * the 19:00 UTC backup hour). The round itself is idempotent, so ticking all day costs one small
 * query. The first tick waits fifteen minutes: a release-gate candidate, which talks to the real
 * realm while reading a database copy, never lives that long, so it can never disable anyone.
 */
export const TERM_EXPIRY_ACTOR = "system:organ-term-expiry";
const START_MINUTE_WIB = 3 * 60 + 15;

export function jakartaMinuteOfDay(now: Date): number {
  const wib = new Date(now.getTime() + 7 * 3_600_000);
  return wib.getUTCHours() * 60 + wib.getUTCMinutes();
}

export function startOrganTermExpiry(input: {
  expire: () => Promise<{ ended: number; failed: number; retried?: number }>;
  log: (entry: Record<string, unknown>, message: string) => void;
  now?: () => Date;
  intervalMs?: number;
  firstDelayMs?: number;
}): () => Promise<void> {
  let stopped = false;
  let running: Promise<void> | null = null;
  const tick = () => {
    if (stopped || running) return;
    if (jakartaMinuteOfDay(input.now?.() ?? new Date()) < START_MINUTE_WIB) return;
    running = input.expire()
      .then((result) => {
        if (result.ended > 0 || result.failed > 0 || (result.retried ?? 0) > 0) {
          input.log({ event: "organ.term_expiry", ...result }, "organ memberships past their term were ended");
        }
      })
      .catch((error: unknown) => input.log(
        { event: "organ.term_expiry.failed", errorType: error instanceof Error ? error.name : "unknown" },
        "organ term expiry round failed",
      ))
      .finally(() => {
        running = null;
      });
  };
  let interval: ReturnType<typeof setInterval> | undefined;
  const first = setTimeout(() => {
    tick();
    interval = setInterval(tick, input.intervalMs ?? 600_000);
    interval.unref();
  }, input.firstDelayMs ?? 900_000);
  first.unref();
  return async () => {
    stopped = true;
    clearTimeout(first);
    if (interval) clearInterval(interval);
    await running;
  };
}
