import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { clampListQuery, readListQuery, useListQuery, writeListQuery } from "@/components/useListQuery";

interface Daftar {
  page: number;
  status: string;
  q: string;
}

const DEFAULTS: Daftar = { page: 1, status: "", q: "" };
const OPTIONS = { params: { page: "halaman", q: "cari" }, allowed: { status: ["", "baru", "selesai"] } } as const;

describe("useListQuery: a list's page and filters in the URL", () => {
  afterEach(() => vi.unstubAllGlobals());

  function stubWindow(href: string, state: unknown = null) {
    const history = { state, pushState: vi.fn(), replaceState: vi.fn(), back: vi.fn() };
    const url = new URL(href);
    vi.stubGlobal("window", { location: { href, search: url.search, pathname: url.pathname }, history, addEventListener: vi.fn(), removeEventListener: vi.fn() });
    return history;
  }

  type Result = [Daftar, (next: Daftar) => void];

  function capture() {
    let result: Result | null = null;
    function Probe() {
      const current: Result = useListQuery(DEFAULTS, OPTIONS);
      result = current;
      return <span>{`${current[0].page}|${current[0].status}|${current[0].q}`}</span>;
    }
    const html = renderToStaticMarkup(<Probe />);
    return { html, result: result! as Result };
  }

  it("reads the page and filters, keeping defaults for missing, malformed or unknown values", () => {
    expect(readListQuery("?halaman=3&status=baru&cari=rapat", DEFAULTS, OPTIONS)).toEqual({ page: 3, status: "baru", q: "rapat" });
    expect(readListQuery("?halaman=0&status=rahasia", DEFAULTS, OPTIONS)).toEqual(DEFAULTS);
    expect(readListQuery("?halaman=2.5", DEFAULTS, OPTIONS).page).toBe(1);
    expect(readListQuery("", DEFAULTS, OPTIONS)).toEqual(DEFAULTS);
  });

  it("writes only values that differ from the default and keeps every other parameter, such as an open pop-up", () => {
    const url = writeListQuery("https://kirim.example/antrean?batalkan=m-1&halaman=4", { page: 1, status: "selesai", q: "" }, DEFAULTS, OPTIONS);
    expect(url.searchParams.get("batalkan")).toBe("m-1");
    expect(url.searchParams.has("halaman")).toBe(false);
    expect(url.searchParams.get("status")).toBe("selesai");
    expect(url.searchParams.has("cari")).toBe(false);
  });

  it("starts from the URL, so a reload or a shared link shows the same rows", () => {
    stubWindow("https://sekretariat.example/kotak/x?halaman=2&cari=surat");
    expect(capture().html).toContain("2||surat");
  });

  it("replaces the current entry instead of adding one, so paging is not a step for Back to walk through", () => {
    const history = stubWindow("https://kirim.example/antrean?status=baru", { dialog: null, other: true });
    const [, update] = capture().result;
    update({ page: 3, status: "baru", q: "" });
    expect(history.pushState).not.toHaveBeenCalled();
    expect(history.replaceState).toHaveBeenCalledTimes(1);
    const [state, , url] = history.replaceState.mock.calls[0]!;
    expect(state).toEqual({ dialog: null, other: true });
    expect(String(url)).toBe("https://kirim.example/antrean?status=baru&halaman=3");
  });

  it("keeps the page within maxPage, so the offset never passes the server's limit", () => {
    const capped = { ...OPTIONS, maxPage: 10_001 };
    expect(readListQuery("?halaman=10001", DEFAULTS, capped).page).toBe(10_001);
    expect(readListQuery("?halaman=999999999", DEFAULTS, capped).page).toBe(10_001);
    expect(readListQuery("?halaman=999999999", DEFAULTS, OPTIONS).page).toBe(999_999_999);
    expect(clampListQuery({ page: 20_000, status: "baru", q: "x" }, capped)).toEqual({ page: 10_001, status: "baru", q: "x" });
    expect(clampListQuery({ page: 5, status: "", q: "" }, capped)).toEqual({ page: 5, status: "", q: "" });
  });
});
