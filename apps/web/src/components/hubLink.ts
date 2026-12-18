import { useSyncExternalStore } from "react";

/** SQ Hub's public address, for links from apps on other hosts (HUB-IMPL-022). */
export const HUB_PUBLIC_URL = "https://hub.sabilulquran.or.id";

const FINGERPRINT = /^[A-Za-z0-9_-]{22}$/;

let hubOrigin = HUB_PUBLIC_URL;
let akun: string | null = null;
const listeners = new Set<() => void>();

/**
 * HUB-IMPL-025 §3: the launcher answer's `hubUrl` (SQ Hub with this session's account). Links to
 * SQ Hub then carry the account, so SQ Hub does not open as whoever Akun SQ holds instead.
 * Anything that is not an https SQ Hub address with a fingerprint is ignored.
 */
export function rememberHubUrl(value: unknown): void {
  if (typeof value !== "string") return;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return;
  }
  const fingerprint = url.searchParams.get("akun") ?? "";
  if (url.protocol !== "https:" || !FINGERPRINT.test(fingerprint)) return;
  if (hubOrigin === url.origin && akun === fingerprint) return;
  hubOrigin = url.origin;
  akun = fingerprint;
  for (const listener of listeners) listener();
}

/** A link to `path` on SQ Hub, carrying the account when the launcher answer gave one. */
export function hubLink(path: string): string {
  const url = new URL(path, hubOrigin);
  if (akun) url.searchParams.set("akun", akun);
  return url.href;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useHubLink(path: string): string {
  return useSyncExternalStore(subscribe, () => hubLink(path), () => hubLink(path));
}

/** Test seam. */
export function forgetHubUrl(): void {
  hubOrigin = HUB_PUBLIC_URL;
  akun = null;
  for (const listener of listeners) listener();
}
