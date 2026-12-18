import { readdir, readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { AccountChangedNoticeView } from "@/components/AccountChangedNotice";
import {
  ACCOUNT_NOTICE_VISIBLE_MS,
  accountNoticeCookieName,
  GATE_CHANGED_CODE,
  GATE_RECHECK_CODE,
  refusalCode,
  signInPathFor,
  takeAccountNotice,
  type NoticeJar,
} from "@/gate";

// HUB-IMPL-025 (SQ-GATE) §4.4 and §5, web side. Synthetic names only.

function jar(initial: string): NoticeJar & { written: string[] } {
  let cookie = initial;
  const written: string[] = [];
  return {
    read: () => cookie,
    write: (entry) => {
      written.push(entry);
      cookie = "";
    },
    secure: true,
    written,
  };
}

describe("HUB-IMPL-025 §4.4: where a 401 sends the browser", () => {
  it("asks for the silent check only on GERBANG_PERLU_DIPERIKSA", () => {
    expect(signInPathFor(GATE_RECHECK_CODE)).toBe("/api/auth/oidc/start?periksa=1");
    expect(signInPathFor(GATE_CHANGED_CODE)).toBe("/api/auth/oidc/start");
    expect(signInPathFor("UNAUTHENTICATED")).toBe("/api/auth/oidc/start");
    expect(signInPathFor(null)).toBe("/api/auth/oidc/start");
    expect(signInPathFor(undefined)).toBe("/api/auth/oidc/start");
  });

  it("keeps the Akun SQ page's return path, with and without the check", () => {
    expect(signInPathFor(GATE_RECHECK_CODE, "account")).toBe("/api/auth/oidc/start?returnTo=account&periksa=1");
    expect(signInPathFor("UNAUTHENTICATED", "account")).toBe("/api/auth/oidc/start?returnTo=account");
  });

  it("reads the code out of a refusal, and survives a body that is not JSON", async () => {
    const json = new Response(JSON.stringify({ error: GATE_RECHECK_CODE }), { status: 401 });
    expect(await refusalCode(json)).toBe(GATE_RECHECK_CODE);
    expect(await refusalCode(new Response("<html>", { status: 401 }))).toBeNull();
    expect(await refusalCode(new Response("{}", { status: 401 }))).toBeNull();
  });
});

describe("HUB-IMPL-025 §5: the one-time notice", () => {
  it("is taken once and cleared, so a reload does not bring it back", () => {
    const store = jar(`${accountNoticeCookieName("sq_kerja")}=1`);
    expect(takeAccountNotice("sq_kerja", store)).toBe(true);
    expect(store.written[0]).toContain("Max-Age=0");
    expect(takeAccountNotice("sq_kerja", store)).toBe(false);
  });

  it("belongs to one application: another's cookie is not this one's notice", () => {
    const store = jar(`${accountNoticeCookieName("sq_hub")}=1`);
    expect(takeAccountNotice("sq_kerja", store)).toBe(false);
    expect(takeAccountNotice("sq_hub", store)).toBe(true);
  });

  it("stays silent when no cookie is there and when the jar is unavailable", () => {
    expect(takeAccountNotice("sq_hub", jar("sq_hub_session=opaque"))).toBe(false);
    expect(takeAccountNotice("sq_hub", undefined)).toBe(false);
  });

  it("hides itself after eight seconds", () => {
    expect(ACCOUNT_NOTICE_VISIBLE_MS).toBe(8_000);
  });

  it("says the display name and the application, and nothing that identifies further", () => {
    const html = renderToStaticMarkup(
      <AccountChangedNoticeView aplikasi="Kerja SQ" nama="Pegawai Sintetis" />,
    );
    const text = html.replace(/<[^>]*>/g, " ").replace(/&#x27;|&apos;/g, "'").replace(/\s+/g, " ").trim();
    expect(text).toContain("Anda sekarang masuk sebagai Pegawai Sintetis.");
    expect(text).toContain("Akun SQ di peramban ini berganti, jadi Kerja SQ mengikutinya.");
    // §5: no NIP, NIK, e-mail or username — the notice is given only the display name.
    expect(text).not.toMatch(/@|NIP|NIK/);
    // It can be dismissed, and it is announced to a screen reader without stealing focus.
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-label="Tutup pemberitahuan"');
  });
});

const sourceRoot = fileURLToPath(new URL(".", import.meta.url));

async function runtimeSources(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await runtimeSources(path)));
      continue;
    }
    if (!entry.isFile()) continue;
    if (![".ts", ".tsx"].includes(extname(entry.name))) continue;
    if (/\.(?:test|spec)\.[^.]+$/.test(entry.name)) continue;
    files.push(path);
  }
  return files;
}

describe("HUB-IMPL-025 §4.4 guardrail: nothing writes the start route by hand", () => {
  it("leaves the path to the one helper that knows about periksa=1", async () => {
    const files = await runtimeSources(sourceRoot);
    expect(files.length).toBeGreaterThan(0);
    const owner = join(sourceRoot, "gate.ts");
    let checked = 0;
    for (const file of files) {
      if (file === owner) continue;
      const source = await readFile(file, "utf8");
      // A page that writes the start path itself cannot know about `periksa=1`, so a changed
      // account would bounce it to a sign-in screen the person did not need. An earlier version
      // of this guardrail named three exact literals, and three pages simply wrote a fourth.
      expect(source, file).not.toContain("/api/auth/oidc/start");
      expect(source, file).not.toMatch(/location\.(?:assign|replace|href)\s*[(=]\s*["'`]\/api\/auth/);
      checked += 1;
    }
    expect(checked).toBeGreaterThan(20);
  });
});
