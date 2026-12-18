import { createHash, timingSafeEqual } from "node:crypto";

/**
 * HUB-IMPL-025 §2 / ADR-0019 D3: the `akun` value links between SQ Suite applications carry.
 * It names the account the person was using where they came from, without putting the OIDC `sub`
 * or the username (a NIP) into URLs, browser history, access logs, or `Referer` headers.
 *
 * A fingerprint only ever narrows: it can make an application refuse or ask, never grant access.
 */
const FINGERPRINT_PATTERN = /^[A-Za-z0-9_-]{22}$/;

export function accountFingerprint(identity: { issuer: string; subject: string }): string {
  return createHash("sha256")
    .update(`sq-akun/v1\n${identity.issuer.replace(/\/+$/, "")}\n${identity.subject}`)
    .digest("base64url")
    .slice(0, 22);
}

/** A value that does not look like a fingerprint is treated as absent, not as an error. */
export function parseFingerprint(value: unknown): string | null {
  return typeof value === "string" && FINGERPRINT_PATTERN.test(value) ? value : null;
}

export function sameFingerprint(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function identityMatchesFingerprint(
  identity: { issuer: string; subject: string },
  fingerprint: string,
): boolean {
  return sameFingerprint(accountFingerprint(identity), fingerprint);
}

/** `url` with `akun=<fingerprint>` added; other query parameters are kept. */
export function withAccountFingerprint(url: string, fingerprint: string): string {
  try {
    const parsed = new URL(url);
    parsed.searchParams.set("akun", fingerprint);
    return parsed.href;
  } catch {
    return url;
  }
}
