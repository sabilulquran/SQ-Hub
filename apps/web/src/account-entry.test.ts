import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { accountEntry } from "@/account-entry";
import { MismatchCard, safeRedirect } from "@/AccountMismatchPage";
import { AppLauncher } from "@/components/AppLauncher";
import { forgetHubUrl, hubLink, rememberHubUrl } from "@/components/hubLink";

const A = "b5rtPigRsBqUdEFW_JQAG7";
const at = (href: string) => {
  const url = new URL(href, "https://kerja.sabilulquran.or.id");
  return { pathname: url.pathname, search: url.search, hash: url.hash, protocol: url.protocol };
};

describe("HUB-IMPL-025 §4.1 entry in the browser", () => {
  it("hands `akun` to the start route and removes it from the address", () => {
    expect(accountEntry(at(`/?akun=${A}`), "")).toEqual({ cleanUrl: "/", start: `/api/auth/oidc/start?akun=${A}` });
    expect(accountEntry(at(`/rapat?id=1&akun=${A}#x`), "")).toEqual({
      cleanUrl: "/rapat?id=1#x",
      start: `/api/auth/oidc/start?akun=${A}`,
    });
  });

  it("returns to Akun SQ in SQ Hub on its own path", () => {
    expect(accountEntry(at(`/account?akun=${A}`), "").start).toBe(`/api/auth/oidc/start?returnTo=account&akun=${A}`);
  });

  it("removes a value that is not a fingerprint and loads the application as before", () => {
    for (const value of ["sysadmin", "8ce9c75d-0000-4000-8000-000000000000", "", `${A}x`, "a/b"]) {
      expect(accountEntry(at(`/?akun=${encodeURIComponent(value)}`), "")).toEqual({ cleanUrl: "/", start: null });
    }
  });

  it("goes to the start route once more after the other account was signed out of Akun SQ", () => {
    expect(accountEntry(at("/"), "theme=dark; __Host-sq_kerja_akun_lanjut_ada=1").start).toBe("/api/auth/oidc/start");
    expect(accountEntry(at("/akun-berbeda"), "__Host-sq_hub_akun_lanjut_ada=1").start).toBeNull();
    // Local development has no `__Host-` (http).
    expect(accountEntry(at("http://localhost:5173/"), "sq_hub_akun_lanjut_ada=1").start).toBe("/api/auth/oidc/start");
  });

  it("ignores a marker a sibling subdomain could plant, and never loops after a failed start", () => {
    expect(accountEntry(at("/"), "sq_hub_akun_lanjut_ada=1").start).toBeNull();
    expect(accountEntry(at("/?authError=identity_unavailable"), "__Host-sq_hub_akun_lanjut_ada=1").start).toBeNull();
    expect(accountEntry(at("/"), "sq_hub_akun_lanjut_ada=0; x_akun_lanjut_ada=1").start).toBeNull();
  });

  it("does nothing on an ordinary visit", () => {
    expect(accountEntry(at("/rapat?id=1"), "sq_kerja_session=x")).toEqual({ cleanUrl: null, start: null });
  });
});

describe("HUB-IMPL-025 §3 links carry the account", () => {
  afterEach(() => forgetHubUrl());

  it("links SQ Hub from another app with this session's account, once the launcher answered", () => {
    expect(hubLink("/account")).toBe("https://hub.sabilulquran.or.id/account");
    rememberHubUrl(`https://hub.sabilulquran.or.id/?akun=${A}`);
    expect(hubLink("/account")).toBe(`https://hub.sabilulquran.or.id/account?akun=${A}`);
    const html = renderToStaticMarkup(
      createElement(AppLauncher, {
        previewOpen: true,
        current: { key: "kerja-sq", name: "Kerja", canonicalUrl: "/" },
        applications: [
          { key: "kerja-sq", name: "Kerja", canonicalUrl: "https://kerja.sabilulquran.or.id", launchUrl: `https://kerja.sabilulquran.or.id/?akun=${A}` },
          { key: "hcis", name: "HCIS", canonicalUrl: "https://hcis.sabilulquran.or.id", launchUrl: `https://hcis.sabilulquran.or.id/?akun=${A}` },
          { key: "aset-sq", name: "Aset SQ", canonicalUrl: "https://aset.sabilulquran.or.id" },
        ],
      }),
    );
    expect(html).toContain(`href="https://hcis.sabilulquran.or.id/?akun=${A}"`);
    expect(html).toContain('href="https://aset.sabilulquran.or.id"');
    expect(html).toContain(`href="https://hub.sabilulquran.or.id/?akun=${A}"`);
    expect(html).toContain(`href="https://hub.sabilulquran.or.id/apps?akun=${A}"`);
    // The app the launcher sits in links to itself, not through the start route.
    expect(html).not.toContain(`href="https://kerja.sabilulquran.or.id/?akun=${A}"`);
  });

  it("ignores an answer that is not an https SQ Hub address with a fingerprint", () => {
    for (const value of [undefined, 42, "javascript:alert(1)", `http://hub.example/?akun=${A}`, "https://hub.sabilulquran.or.id/?akun=sysadmin"]) {
      rememberHubUrl(value);
    }
    expect(hubLink("/")).toBe("https://hub.sabilulquran.or.id/");
  });
});

describe("HUB-IMPL-025 §5 Akun berbeda", () => {
  const view = { aplikasi: "Kerja SQ", jenis: "sso" as const, namaTersedia: "Admin Sintetis", penggunaTersedia: "sysa••••in", batal: `https://hub.sabilulquran.or.id/?akun=${A}` };

  it("says which account is here and offers the three ways out", () => {
    const html = renderToStaticMarkup(createElement(MismatchCard, { view, busy: null, failed: false, onChoose: () => undefined }));
    expect(html).toContain("Akun berbeda");
    expect(html).toContain("Akun SQ di peramban ini sedang masuk sebagai <strong");
    expect(html).toContain("Admin Sintetis</strong> (sysa••••in)");
    expect(html).toContain("Masuk dengan akun yang tadi");
    expect(html).toContain("akan dikeluarkan dari Akun SQ");
    expect(html).toContain("Lanjut sebagai Admin Sintetis");
    expect(html).toContain(`href="https://hub.sabilulquran.or.id/?akun=${A}"`);
  });

  it("speaks about the application's own session for `sesi-lokal`, without the Akun SQ warning", () => {
    const html = renderToStaticMarkup(
      createElement(MismatchCard, { view: { ...view, jenis: "sesi-lokal", penggunaTersedia: null, batal: null }, busy: null, failed: false, onChoose: () => undefined }),
    );
    expect(html).toContain("Di Kerja SQ, Anda sedang masuk sebagai <strong");
    expect(html).not.toContain("akan dikeluarkan dari Akun SQ");
    expect(html).not.toContain("Batal");
    expect(html).not.toContain("()");
  });

  it("follows only a path on this host or an https address", () => {
    expect(safeRedirect("/")).toBe("/");
    expect(safeRedirect("https://login.sabilulquran.or.id/realms/sq-staff/protocol/openid-connect/logout?x=1")).toContain("https://login.");
    for (const value of ["//evil.example", "/\\evil.example", "javascript:alert(1)", "http://evil.example", 7, null]) {
      expect(safeRedirect(value)).toBeNull();
    }
  });
});
