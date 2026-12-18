import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import Fastify from "fastify";
import { describe, expect, it } from "vitest";

import { registerHubAuthRoutes } from "../src/modules/hub-auth/routes.js";
import {
  gateRefusalCode,
  HubAuthError,
  type HubAuthRuntime,
  type HubBeginLogin,
} from "../src/modules/hub-auth/service.js";
import { registerKerjaAuthRoutes } from "../src/modules/kerja/routes.js";
import { registerKirimAuthRoutes } from "../src/modules/kirim/routes-admin.js";
import { registerOrganAuthRoutes } from "../src/modules/organ-portal/routes.js";
import { registerQuranAuthRoutes } from "../src/modules/quran/routes.js";
import { registerSekretariatAuthRoutes } from "../src/modules/sekretariat/routes.js";

/**
 * HUB-IMPL-025 §4.4 across the six clients. The silent check only exists if two things hold at
 * once: the browser is told `GERBANG_PERLU_DIPERIKSA` rather than a generic code, and the start
 * route actually turns `periksa=1` into a silent request. A module that gets either wrong has a
 * dead route and sends everyone to a sign-in page instead.
 */

function runtime(seen: HubBeginLogin[]): HubAuthRuntime {
  return {
    beginLogin: async (options = {}) => {
      seen.push(options);
      return { authorizationUrl: new URL("https://login.example/realms/sq-staff/auth"), setCookies: [] };
    },
    completeLogin: async () => ({ setCookies: [], returnPath: "/" }),
    getWorkspace: async () => {
      throw new Error("unused");
    },
    getSession: async () => {
      throw new Error("unused");
    },
    getAccountAccess: async () => {
      throw new Error("unused");
    },
    logout: async () => ({ clearCookies: [], logoutUrl: null }),
    revokeOidcSession: async () => 0,
    clearTransactionCookie: () => "",
  };
}

const MODULES = [
  { name: "Kerja SQ", register: registerKerjaAuthRoutes, origin: "https://kerja.sabilulquran.or.id" },
  { name: "Kirim SQ", register: registerKirimAuthRoutes, origin: "https://kirim.sabilulquran.or.id" },
  { name: "Sekretariat SQ", register: registerSekretariatAuthRoutes, origin: "https://sekretariat.sabilulquran.or.id" },
  { name: "Al-Qur'an", register: registerQuranAuthRoutes, origin: "https://quran.sabilulquran.or.id" },
] as const;

describe("HUB-IMPL-025 §4.1: periksa=1 is a live route in every module", () => {
  it.each(MODULES.map((module) => [module.name, module] as const))(
    "%s asks for a silent check, and for an ordinary one without it",
    async (_label, module) => {
      const seen: HubBeginLogin[] = [];
      const app = Fastify();
      module.register(app, { auth: runtime(seen), publicOrigin: module.origin });
      const host = { host: new URL(module.origin).host };

      expect((await app.inject({ method: "GET", url: "/auth/oidc/start?periksa=1", headers: host })).statusCode).toBe(302);
      expect(seen.at(-1)?.silent).toBe(true);
      // §4.3: the silent check records the gate it is leaving with, so it needs the cookies.
      expect(seen.at(-1)?.cookies).toBeDefined();

      await app.inject({ method: "GET", url: "/auth/oidc/start", headers: host });
      expect(seen.at(-1)?.silent).toBeUndefined();
      await app.close();
    },
  );

  it("Portal Organ asks for a silent check, and never together with a step-up", async () => {
    const seen: HubBeginLogin[] = [];
    const app = Fastify();
    const origin = "https://organ.sabilulquran.or.id";
    registerOrganAuthRoutes(app, {
      auth: runtime(seen),
      publicOrigin: origin,
      gate: {
        applicationKey: "organ",
        access: { checkAccess: async () => ({ allowed: true }) },
        memberships: { getEffective: async () => ({ organ: "pengurus" as const, positionLabel: "Ketua" }) },
      },
    });
    const host = { host: "organ.sabilulquran.or.id" };

    await app.inject({ method: "GET", url: "/auth/oidc/start?periksa=1", headers: host });
    expect(seen.at(-1)?.silent).toBe(true);
    expect(seen.at(-1)?.stepUp).toBeUndefined();

    await app.inject({ method: "GET", url: "/auth/oidc/start?periksa=1&stepUp=1", headers: host });
    expect(seen.at(-1)?.silent).toBeUndefined();
    expect(seen.at(-1)?.stepUp).toBeDefined();
    await app.close();
  });

  it("SQ Hub asks for a silent check and keeps the account return path", async () => {
    const seen: HubBeginLogin[] = [];
    const app = Fastify();
    registerHubAuthRoutes(app, runtime(seen), "https://hub.sabilulquran.or.id/auth/callback");

    await app.inject({ method: "GET", url: "/auth/oidc/start?periksa=1" });
    expect(seen.at(-1)?.silent).toBe(true);
    await app.inject({ method: "GET", url: "/auth/oidc/start?returnTo=account&periksa=1" });
    expect(seen.at(-1)?.silent).toBe(true);
    expect(seen.at(-1)?.returnPath).toBe("/account");
    // A silent check must not also be bound to the account the old session belonged to.
    expect(seen.at(-1)?.replaceSession).toBeUndefined();
    await app.close();
  });
});

describe("HUB-IMPL-025 §4.4: the gate codes reach the browser", () => {
  it("passes the two gate codes through and flattens nothing else", () => {
    const gate = (code: string) => gateRefusalCode(new HubAuthError(401, code, "x"), "unauthenticated");
    expect(gate("GERBANG_PERLU_DIPERIKSA")).toBe("GERBANG_PERLU_DIPERIKSA");
    expect(gate("GERBANG_BERUBAH")).toBe("GERBANG_BERUBAH");
    expect(gate("UNAUTHENTICATED")).toBe("unauthenticated");
    expect(gate("ACCOUNT_REAUTH_REQUIRED")).toBe("unauthenticated");
  });

  /**
   * Four modules used to answer a flat `unauthenticated` for every refusal, which made their own
   * `periksa=1` route unreachable. A literal code beside a `HubAuthError` is how that happens, so
   * it is forbidden outright rather than left to be re-introduced.
   */
  it("leaves no module mapping a refusal to a literal code of its own", async () => {
    const files = [
      "../src/modules/kerja/routes.ts",
      "../src/modules/kirim/routes-admin.ts",
      "../src/modules/quran/routes.ts",
      "../src/modules/sekretariat/routes.ts",
      "../src/modules/organ-portal/routes.ts",
    ];
    for (const file of files) {
      const source = await readFile(fileURLToPath(new URL(file, import.meta.url)), "utf8");
      expect(source).toContain("gateRefusalCode(error,");
      expect(source).not.toMatch(/401,\s*"unauthenticated"/);
    }
  });
});
