import { useEffect, useState } from "react";

/**
 * A pop-up whose open state is one query parameter on the current path, so a link to it works and
 * Back closes it: the same way a card opens with `?kartu=` (docs/design/sq-core-app-shell.md
 * "Detail views open as a pop-up").
 */
export function popupParam(param: string) {
  const event = `kerja:${param}`;

  function open(value: string | null): void {
    const url = new URL(window.location.href);
    if (value) url.searchParams.set(param, value);
    else url.searchParams.delete(param);
    if (value) window.history.pushState({ [param]: value }, "", url);
    else window.history.replaceState({}, "", url);
    window.dispatchEvent(new Event(event));
  }

  /** Closing goes Back when the pop-up was opened on this page, so Back and the close button agree. */
  function close(): void {
    if ((window.history.state as Record<string, unknown> | null)?.[param]) window.history.back();
    else open(null);
  }

  function useOpen(): string | null {
    const read = () => (typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get(param));
    const [value, setValue] = useState<string | null>(read);
    useEffect(() => {
      const sync = () => setValue(read());
      window.addEventListener("popstate", sync);
      window.addEventListener(event, sync);
      return () => {
        window.removeEventListener("popstate", sync);
        window.removeEventListener(event, sync);
      };
    }, []);
    return value;
  }

  return { open, close, useOpen };
}
