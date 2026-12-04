import { useEffect, useState } from "react";

/**
 * KERJA-IMPL-002 §8: the open cetakan is `?cetakan=<id>` (or `baru`) on the current path, so links
 * and Back work, the same way a card opens (`?kartu=`).
 */
export const CETAKAN_PARAM = "cetakan";
const EVENT = "kerja:cetakan";

export function openCetakan(id: string | null): void {
  const url = new URL(window.location.href);
  if (id) url.searchParams.set(CETAKAN_PARAM, id);
  else url.searchParams.delete(CETAKAN_PARAM);
  if (id) window.history.pushState({ cetakan: id }, "", url);
  else window.history.replaceState({}, "", url);
  window.dispatchEvent(new Event(EVENT));
}

export function useOpenCetakan(): string | null {
  const read = () => (typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get(CETAKAN_PARAM));
  const [id, setId] = useState<string | null>(read);
  useEffect(() => {
    const sync = () => setId(read());
    window.addEventListener("popstate", sync);
    window.addEventListener(EVENT, sync);
    return () => {
      window.removeEventListener("popstate", sync);
      window.removeEventListener(EVENT, sync);
    };
  }, []);
  return id;
}

/** Closing goes Back when the dialog was opened on this page, so Back and the close button agree. */
export function closeCetakan(): void {
  if ((window.history.state as { cetakan?: string } | null)?.cetakan) window.history.back();
  else openCetakan(null);
}
