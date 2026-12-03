import { describe, expect, it } from "vitest";

import { HUB_SIGN_IN_START, hubSignInPath, pathWithoutAuthError } from "@/sign-in";

// Audit 2026-12-02 R015: a deep link survived sign-in only as far as `/`. The page now sends its
// own path; the API checks it again (apps/api/src/modules/hub-auth/return-path.ts).
describe("SQ Hub sign-in keeps the page that was asked for", () => {
  it("sends the admin page and its pop-up as returnTo", () => {
    expect(hubSignInPath("/admin/access", "?orang=19870001")).toBe(
      `${HUB_SIGN_IN_START}?returnTo=${encodeURIComponent("/admin/access?orang=19870001")}`,
    );
    expect(hubSignInPath("/admin/organ", "?anggota=00000000-0000-4000-8000-000000000001")).toContain("returnTo=%2Fadmin%2Forgan%3Fanggota%3D");
    expect(hubSignInPath("/yayasan", "")).toBe(`${HUB_SIGN_IN_START}?returnTo=%2Fyayasan`);
    expect(hubSignInPath("/apps", "")).toBe(`${HUB_SIGN_IN_START}?returnTo=%2Fapps`);
  });

  it("keeps the plain start for Beranda and for pages the Hub does not have", () => {
    expect(hubSignInPath("/", "")).toBe(HUB_SIGN_IN_START);
    expect(hubSignInPath("/", "?authError=oidc_failed")).toBe(HUB_SIGN_IN_START);
    expect(hubSignInPath("/help", "")).toBe(HUB_SIGN_IN_START);
    expect(hubSignInPath("/admin/tidak-ada", "")).toBe(HUB_SIGN_IN_START);
    expect(hubSignInPath("//evil.example", "")).toBe(HUB_SIGN_IN_START);
    expect(hubSignInPath("/admin/audit", `?q=${"x".repeat(600)}`)).toBe(HUB_SIGN_IN_START);
  });

  it("never carries a sign-in error marker into the next sign-in", () => {
    expect(hubSignInPath("/admin/audit", "?authError=oidc_failed&q=x")).toBe(
      `${HUB_SIGN_IN_START}?returnTo=${encodeURIComponent("/admin/audit?q=x")}`,
    );
    expect(pathWithoutAuthError("/admin/access", "?authError=identity_unavailable&orang=1")).toBe("/admin/access?orang=1");
    expect(pathWithoutAuthError("/account", "?authError=oidc_failed")).toBe("/account");
  });
});
