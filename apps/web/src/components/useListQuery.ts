import { useCallback, useEffect, useRef, useState } from "react";

/** A list's page and filters: numbers are pages (1 or more), strings are filter values ("" = none). */
export type ListQuery<T> = Record<keyof T, string | number>;

export interface ListQueryOptions<T extends ListQuery<T>> {
  /** URL parameter for a key when it differs from the key, for example `{ page: "halaman" }`. */
  params?: { [K in keyof T]?: string };
  /** Accepted values for a string key; anything else in the URL falls back to the default. */
  allowed?: { [K in keyof T]?: readonly string[] };
  /**
   * Highest page (number key) the list's server accepts, so `(page - 1) * pageSize` never passes
   * its offset limit; a larger page from the URL or a caller becomes this page.
   */
  maxPage?: number;
}

/** `value` within 1..options.maxPage. */
function clampPage<T extends ListQuery<T>>(value: number, options: ListQueryOptions<T>): number {
  return options.maxPage !== undefined && value > options.maxPage ? Math.max(1, Math.floor(options.maxPage)) : value;
}

/** `value` with every number key kept within options.maxPage. */
export function clampListQuery<T extends ListQuery<T>>(value: T, options: ListQueryOptions<T> = {}): T {
  if (options.maxPage === undefined) return value;
  const result: Record<string, string | number> = { ...value };
  for (const key of keysOf(value)) {
    const current = value[key];
    if (typeof current === "number") result[key] = clampPage(current, options);
  }
  return result as T;
}

function keysOf<T extends ListQuery<T>>(value: T): Array<keyof T & string> {
  return Object.keys(value) as Array<keyof T & string>;
}

function paramName<T extends ListQuery<T>>(key: keyof T & string, options: ListQueryOptions<T>): string {
  return options.params?.[key] ?? key;
}

/** The list state named by `search`; a missing or malformed value keeps its default. */
export function readListQuery<T extends ListQuery<T>>(search: string, defaults: T, options: ListQueryOptions<T> = {}): T {
  const query = new URLSearchParams(search);
  const result: Record<string, string | number> = { ...defaults };
  for (const key of keysOf(defaults)) {
    const raw = query.get(paramName(key, options));
    if (raw === null) continue;
    if (typeof defaults[key] === "number") {
      const value = Number(raw);
      if (Number.isInteger(value) && value >= 1) result[key] = clampPage(value, options);
      continue;
    }
    const allowed = options.allowed?.[key];
    if (!allowed || allowed.includes(raw)) result[key] = raw;
  }
  return result as T;
}

/** `href` with the list state written in: a value equal to its default is left out of the URL. */
export function writeListQuery<T extends ListQuery<T>>(href: string, value: T, defaults: T, options: ListQueryOptions<T> = {}): URL {
  const url = new URL(href);
  for (const key of keysOf(defaults)) {
    const name = paramName(key, options);
    const current: string | number = value[key];
    if (current === defaults[key] || current === "") url.searchParams.delete(name);
    else url.searchParams.set(name, String(current));
  }
  return url;
}

function same<T extends ListQuery<T>>(a: T, b: T): boolean {
  return keysOf(a).every((key) => a[key] === b[key]);
}

/**
 * A list's page and filters kept in the page's own query (`?halaman=2&status=baru`), so reload,
 * a shared link and the browser's Back after leaving the list all come back to the same rows.
 * Changes replace the current history entry: paging or filtering is not a step to go back
 * through, and an open pop-up (`useDialogParam`) keeps its own entry on top. `defaults` and
 * `options` are read once; pass module-level constants.
 */
export function useListQuery<T extends ListQuery<T>>(defaults: T, options: ListQueryOptions<T> = {}): [T, (next: T) => void] {
  const config = useRef({ defaults, options });
  const read = useCallback(
    () => (typeof window === "undefined" ? config.current.defaults : readListQuery(window.location.search, config.current.defaults, config.current.options)),
    [],
  );
  const [value, setValue] = useState<T>(read);

  useEffect(() => {
    // Back or Forward onto this page (or a pop-up closing over it) brings the URL's list state back.
    const sync = () => setValue((current) => {
      const next = read();
      return same(current, next) ? current : next;
    });
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, [read]);

  const update = useCallback((requested: T) => {
    const next = clampListQuery(requested, config.current.options);
    setValue((current) => (same(current, next) ? current : next));
    const url = writeListQuery(window.location.href, next, config.current.defaults, config.current.options);
    if (url.href !== window.location.href) window.history.replaceState(window.history.state, "", url);
  }, []);

  return [value, update];
}
