import { describe, expect, it } from "vitest";

import { readActivationToken, refusalMessage } from "@/activation-link";
import { resolveHubRoute } from "@/routes";

// HUB-IMPL-027, web side. Synthetic tokens only.

describe("HUB-IMPL-027 reading the activation token", () => {
  it("reads the token out of the fragment", () => {
    expect(readActivationToken("#t=" + "a".repeat(43))).toBe("a".repeat(43));
  });

  it("ignores a query string, where a token would reach the server", () => {
    expect(readActivationToken("")).toBeNull();
    expect(readActivationToken("#")).toBeNull();
    expect(readActivationToken("#other=" + "a".repeat(43))).toBeNull();
  });

  it("refuses a fragment too short to be a token", () => {
    expect(readActivationToken("#t=abc")).toBeNull();
  });

  it("routes /aktivasi to the activation page, with no session needed", () => {
    expect(resolveHubRoute("/aktivasi")).toBe("activation");
    expect(resolveHubRoute("/aktivasi/")).toBe("activation");
    expect(resolveHubRoute("/aktivasixyz")).toBe("not-found");
  });

  it("says something different, and actionable, for each refusal", () => {
    const codes = [
      "ACTIVATION_LINK_INVALID",
      "ACTIVATION_LINK_SUPERSEDED",
      "ACTIVATION_LINK_EXPIRED",
      "ACTIVATION_ALREADY_DONE",
      "ACTIVATION_UNAVAILABLE",
    ];
    const messages = codes.map(refusalMessage);
    expect(new Set(messages).size).toBe(codes.length);
    for (const message of messages) expect(message.length).toBeGreaterThan(20);
  });

  it("tidak menuduh pegawai salah menyalin tautan yang digantikan tautan baru", () => {
    // HC menekan tombolnya dua kali lalu mengirim pesan yang pertama. Tautan itu disalin dengan
    // benar; yang terjadi adalah ia sudah dimatikan oleh tautan berikutnya. Kalimat "pastikan
    // tautan disalin utuh" mengirim pegawainya memeriksa hal yang sudah benar.
    const digantikan = refusalMessage("ACTIVATION_LINK_SUPERSEDED");
    expect(digantikan).not.toContain("disalin");
    expect(digantikan).not.toContain("tidak dikenali");
    expect(digantikan).toContain("lebih baru");
    // Dan tetap menyebut satu jalan keluar yang bisa ditempuh sendiri.
    expect(digantikan).toContain("pesan terakhir");
  });
});
