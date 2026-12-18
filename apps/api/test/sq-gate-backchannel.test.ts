import { exportJWK, generateKeyPair, SignJWT, type JWK } from "jose";
import { createLocalJWKSet } from "jose";
import Fastify from "fastify";
import { beforeAll, describe, expect, it } from "vitest";

import {
  HUB_BACKCHANNEL_LOGOUT_PATH,
  moduleBackchannelLogoutPath,
  registerBackchannelLogoutRoute,
} from "../src/modules/hub-auth/backchannel-routes.js";
import { createLogoutTokenVerifier, LogoutTokenError } from "../src/modules/hub-auth/logout-token.js";

/**
 * HUB-IMPL-025 §4.6, §6.6 and §7: the back-channel logout receiver. Synthetic keys, synthetic
 * `sid`s, no real token anywhere.
 */

const ISSUER = "https://login.example/realms/sq-staff";
const CLIENT = "sq-hub";
const EVENT = "http://schemas.openid.net/event/backchannel-logout";
const SID = "f1a2b3c4-0000-4000-8000-000000000001";

let privateKey: CryptoKey;
let publicJwk: JWK;
let otherPrivateKey: CryptoKey;

beforeAll(async () => {
  const pair = await generateKeyPair("RS256", { extractable: true });
  privateKey = pair.privateKey;
  publicJwk = await exportJWK(pair.publicKey);
  publicJwk.kid = "k1";
  publicJwk.alg = "RS256";
  otherPrivateKey = (await generateKeyPair("RS256", { extractable: true })).privateKey;
});

function keys() {
  return createLocalJWKSet({ keys: [publicJwk] });
}

function verifier(options: { clientId?: string } = {}) {
  return createLogoutTokenVerifier({ issuer: ISSUER, clientId: options.clientId ?? CLIENT, keys: keys() });
}

async function logoutToken(
  claims: Record<string, unknown> = {},
  options: { key?: CryptoKey; issuedAt?: number } = {},
) {
  const body: Record<string, unknown> = {
    events: { [EVENT]: {} },
    sid: SID,
    jti: `jti-${Math.random().toString(36).slice(2)}`,
    ...claims,
  };
  return new SignJWT(body)
    .setProtectedHeader({ alg: "RS256", kid: "k1" })
    .setIssuer(ISSUER)
    .setAudience(CLIENT)
    .setIssuedAt(options.issuedAt ?? Math.floor(Date.now() / 1000))
    .sign(options.key ?? privateKey);
}

describe("HUB-IMPL-025 §6.6: the logout token verifier", () => {
  it("accepts a well-formed token and answers with its sid", async () => {
    await expect(verifier()(await logoutToken())).resolves.toBe(SID);
  });

  it("refuses a token signed by another key", async () => {
    await expect(verifier()(await logoutToken({}, { key: otherPrivateKey }))).rejects.toMatchObject({
      code: "INVALID_LOGOUT_TOKEN",
    });
  });

  it("refuses another client's audience", async () => {
    await expect(verifier({ clientId: "sq-kerja" })(await logoutToken())).rejects.toMatchObject({
      code: "INVALID_LOGOUT_TOKEN",
    });
  });

  it("refuses a token without the back-channel logout event", async () => {
    await expect(verifier()(await logoutToken({ events: {} }))).rejects.toBeInstanceOf(LogoutTokenError);
    await expect(verifier()(await logoutToken({ events: undefined }))).rejects.toBeInstanceOf(LogoutTokenError);
  });

  // An ID token has the same issuer, audience and signing key: it must not sign anyone out.
  it("refuses an ID token wearing a logout token's clothes", async () => {
    await expect(verifier()(await logoutToken({ nonce: "n" }))).rejects.toMatchObject({
      code: "INVALID_LOGOUT_TOKEN",
    });
  });

  it("refuses a token that names only a person, never widening it to every session", async () => {
    await expect(verifier()(await logoutToken({ sid: undefined, sub: "pegawai-a" }))).rejects.toMatchObject({
      code: "INVALID_LOGOUT_TOKEN",
    });
  });

  it("refuses a token older than two minutes", async () => {
    const stale = Math.floor(Date.now() / 1000) - 600;
    await expect(verifier()(await logoutToken({}, { issuedAt: stale }))).rejects.toMatchObject({
      code: "INVALID_LOGOUT_TOKEN",
    });
  });

  it("refuses an unsigned token", async () => {
    const unsigned = `${Buffer.from(JSON.stringify({ alg: "none" })).toString("base64url")}.${Buffer.from(
      JSON.stringify({ iss: ISSUER, aud: CLIENT, sid: SID }),
    ).toString("base64url")}.`;
    await expect(verifier()(unsigned)).rejects.toMatchObject({ code: "INVALID_LOGOUT_TOKEN" });
  });

  it("tells an unreachable key set apart from a bad token", async () => {
    const unreachable = createLogoutTokenVerifier({
      issuer: ISSUER,
      clientId: CLIENT,
      keys: async () => {
        throw new TypeError("fetch failed");
      },
    });
    await expect(unreachable(await logoutToken())).rejects.toMatchObject({ code: "JWKS_UNAVAILABLE" });
  });
});

describe("HUB-IMPL-025 §7: the receivers", () => {
  function app(options: { revoke?: (sid: string) => Promise<number>; path?: string } = {}) {
    const seen: string[] = [];
    const instance = Fastify();
    registerBackchannelLogoutRoute(instance, {
      path: options.path ?? HUB_BACKCHANNEL_LOGOUT_PATH,
      client: "hub",
      verify: verifier(),
      revoke:
        options.revoke ??
        (async (sid) => {
          seen.push(sid);
          return 3;
        }),
    });
    return { instance, seen };
  }

  async function post(instance: ReturnType<typeof Fastify>, path: string, token: string | null) {
    return instance.inject({
      method: "POST",
      url: path,
      headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: token === null ? "" : new URLSearchParams({ logout_token: token }).toString(),
    });
  }

  it("ends every session of the sid and answers 200", async () => {
    const { instance, seen } = app();
    const response = await post(instance, HUB_BACKCHANNEL_LOGOUT_PATH, await logoutToken());
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ended: 3 });
    expect(seen).toEqual([SID]);
    // The caller is Keycloak, not a browser: no cookie is read and none is set.
    expect(response.headers["set-cookie"]).toBeUndefined();
    await instance.close();
  });

  it("answers 200 when nothing matched, so Keycloak does not retry forever", async () => {
    const { instance } = app({ revoke: async () => 0 });
    const response = await post(instance, HUB_BACKCHANNEL_LOGOUT_PATH, await logoutToken());
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ended: 0 });
    await instance.close();
  });

  it("answers 400 without a token and 400 on a bad one", async () => {
    const { instance, seen } = app();
    expect((await post(instance, HUB_BACKCHANNEL_LOGOUT_PATH, null)).statusCode).toBe(400);
    const bad = await post(instance, HUB_BACKCHANNEL_LOGOUT_PATH, await logoutToken({}, { key: otherPrivateKey }));
    expect(bad.statusCode).toBe(400);
    expect(seen).toEqual([]);
    await instance.close();
  });

  it("answers 503 when the realm's keys cannot be reached, so Keycloak retries", async () => {
    const instance = Fastify();
    registerBackchannelLogoutRoute(instance, {
      path: HUB_BACKCHANNEL_LOGOUT_PATH,
      client: "hub",
      verify: createLogoutTokenVerifier({
        issuer: ISSUER,
        clientId: CLIENT,
        keys: async () => {
          throw new TypeError("fetch failed");
        },
      }),
      revoke: async () => 0,
    });
    const response = await post(instance, HUB_BACKCHANNEL_LOGOUT_PATH, await logoutToken());
    expect(response.statusCode).toBe(503);
    await instance.close();
  });

  // The form-body parser belongs to this route's scope only.
  it("does not teach the rest of the process to accept form bodies", async () => {
    const { instance } = app();
    instance.post("/elsewhere", async () => ({ ok: true }));
    const response = await instance.inject({
      method: "POST",
      url: "/elsewhere",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: "a=b",
    });
    expect(response.statusCode).toBe(415);
    await instance.close();
  });

  it("gives each client its own unconstrained path, answering on any host", async () => {
    expect(moduleBackchannelLogoutPath("kerja")).toBe("/internal/backchannel-logout/kerja");
    expect(moduleBackchannelLogoutPath("organ")).toBe("/internal/backchannel-logout/organ");
    const { instance } = app({ path: moduleBackchannelLogoutPath("kerja") });
    const response = await instance.inject({
      method: "POST",
      url: moduleBackchannelLogoutPath("kerja"),
      // Keycloak calls over loopback: the Host header says nothing about which client this is.
      headers: { "content-type": "application/x-www-form-urlencoded", host: "127.0.0.1:3302" },
      payload: new URLSearchParams({ logout_token: await logoutToken() }).toString(),
    });
    expect(response.statusCode).toBe(200);
    await instance.close();
  });
});
