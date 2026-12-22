import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ActivationDone } from "@/ActivationPage";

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
