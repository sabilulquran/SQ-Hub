import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ActivationDone, PasswordInput } from "@/ActivationPage";

describe("ORGAN-IMPL-002 §3.4 the activation page's last screen", () => {
  it("sends an Organ Yayasan member to Portal Organ and reminds them of the authenticator", () => {
    const html = renderToStaticMarkup(
      <ActivationDone stage={{ account: "organ", signInPath: "https://organ.example.test/api/auth/oidc/start" }} />,
    );
    expect(html).toContain("Masuk ke Portal Organ");
    expect(html).toContain('href="https://organ.example.test/api/auth/oidc/start"');
    expect(html).toContain("aplikasi autentikator");
    expect(html).not.toContain("Nomor WhatsApp Anda ikut tercatat");
  });

  it("keeps an employee on Akun SQ, and an organ member too while Portal Organ is off", () => {
    const staff = renderToStaticMarkup(<ActivationDone stage={{ account: "staff", signInPath: "/api/auth/oidc/start?returnTo=account" }} />);
    expect(staff).toContain("Masuk ke Akun SQ");
    expect(staff).toContain("Nomor WhatsApp Anda ikut tercatat");
    const organOff = renderToStaticMarkup(<ActivationDone stage={{ account: "organ", signInPath: "/api/auth/oidc/start?returnTo=account" }} />);
    expect(organOff).toContain("Masuk ke Akun SQ");
  });
});

describe("the activation page's password fields", () => {
  it("bring their own show/hide control, because Safari on iOS has none", () => {
    const html = renderToStaticMarkup(<PasswordInput id="activation-password" value="" onChange={() => undefined} minLength={12} />);
    expect(html).toContain('type="password"');
    expect(html).toContain('aria-label="Tampilkan kata sandi"');
    expect(html).not.toContain("aria-pressed");
    expect(html).toContain('aria-controls="activation-password"');
    // A control that submitted the form would send a half-typed password.
    expect(html).toContain('<button type="button"');
    expect(html).toContain('autoComplete="new-password"');
  });

  it("show the password when asked, and say what the next press does", () => {
    const html = renderToStaticMarkup(<PasswordInput id="activation-password" value="" onChange={() => undefined} defaultShown />);
    expect(html).toContain('type="text"');
    expect(html).toContain('aria-label="Sembunyikan kata sandi"');
    // Readable, a phone keyboard would otherwise capitalise and "correct" it.
    expect(html).toContain('autoCapitalize="none"');
    expect(html).toContain('autoCorrect="off"');
  });

  it("mask the password again while the form is being sent, whatever was chosen", () => {
    const html = renderToStaticMarkup(<PasswordInput id="activation-password" value="" onChange={() => undefined} defaultShown disabled />);
    expect(html).toContain('type="password"');
    expect(html).toContain('aria-label="Tampilkan kata sandi"');
  });

  it("switch Edge's built-in reveal off so there is never a second eye", () => {
    const html = renderToStaticMarkup(<PasswordInput id="activation-confirm" value="" onChange={() => undefined} />);
    expect(html).toContain("[&amp;::-ms-reveal]:hidden");
  });
});
