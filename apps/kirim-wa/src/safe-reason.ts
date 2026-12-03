/**
 * KIRIM-IMPL-005 §12 and §19.6. An error's own words, which are what actually say what broke —
 * with anything that could be a phone number, a chat id or a media link taken out first. Without
 * this the engine logs only a class name or a status code, and neither is something anyone can
 * act on: a `TypeError` with no message, or a bare `500`, names nothing.
 *
 * It lives in its own file because two very different places need it: the engine's `failed()`
 * (§19.6) and the socket's close handler (§19.7). Both write to the same log under the same rule.
 */
export function safeReason(error: unknown): string | undefined {
  if (!(error instanceof Error) || typeof error.message !== "string" || error.message === "") return undefined;
  return scrub(error.message);
}

/**
 * The same scrubbing for a string that did not come from an `Error`. WhatsApp's own close reasons
 * arrive as plain text on a Boom, not as a nested error, so they would otherwise bypass the rule.
 */
export function safeText(text: unknown): string | undefined {
  const value = typeof text === "number" && Number.isFinite(text) ? String(text) : text;
  if (typeof value !== "string" || value === "") return undefined;
  const scrubbed = scrub(value);
  return scrubbed === "" ? undefined : scrubbed;
}

function scrub(text: string): string {
  return (
    text
      // Bounded before the scrubbing, not after: a megabyte-long message should not be scanned in
      // full only to be thrown away. Four hundred leaves room for the placeholders to shorten it.
      .slice(0, 400)
      .replace(/https?:\/\/\S+/gi, "<url>")
      // Long runs first. A hash usually contains a run of digits, so masking digits first would
      // cut the hash into fragments too short for this rule and leave most of it in the log.
      .replace(/[A-Za-z0-9+/=_-]{24,}/g, "<token>")
      // Then anything shaped like a phone number, however it is written: a person's WhatsApp name
      // is very often their own number with spaces, dots or brackets in it.
      .replace(/[+(]?\d[\d\s().-]{5,}\d/g, "<digits>")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 160)
  );
}
