import { randomUUID } from "node:crypto";

import Fastify, { type FastifyInstance } from "fastify";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { HubAuthError, type HubAuthRuntime } from "../src/modules/hub-auth/service.js";
import type { QuranConfig } from "../src/modules/quran/config.js";
import { createQuranModule } from "../src/modules/quran/module.js";

const { Pool } = pg;
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required for integration tests");
const pool = new Pool({ connectionString: databaseUrl });

const ORIGIN = "https://quran.sabilulquran.or.id";
const ISSUER = "https://sso.sabilulquran.or.id/realms/sq-staff";

const PENGELOLA = "pengelola"; // in quran_admins
const PEMBACA = "pembaca"; // has `al-quran`, not an admin
const TANPA_AKSES = "tanpa-akses"; // signed in, no `al-quran` grant

const NAMES: Record<string, string> = {
  [PENGELOLA]: "Kepala Biro Qur'an",
  [PEMBACA]: "Guru Tahfiz",
  [TANPA_AKSES]: "Staf Umum",
};

const auth: HubAuthRuntime = {
  async getSession(token) {
    const id = Object.keys(NAMES).find((candidate) => `s-${candidate}` === token);
    if (!id) throw new HubAuthError(401, "UNAUTHENTICATED", "no session");
    return {
      issuer: ISSUER, subject: `sub-${id}`, displayName: NAMES[id]!, sessionId: randomUUID(), username: null, email: null,
      emailVerified: null, accountRefreshTokenCiphertext: null, createdAt: new Date(), expiresAt: new Date(Date.now() + 3600_000),
    };
  },
  beginLogin: () => Promise.reject(new Error("not used")),
  completeLogin: () => Promise.reject(new Error("not used")),
  getWorkspace: () => Promise.reject(new Error("not used")),
  getAccountAccess: () => Promise.reject(new Error("not used")),
  logout: () => Promise.reject(new Error("not used")),
  clearTransactionCookie: () => "",
};

function config(): QuranConfig {
  return { oidc: { clientId: "quran-sq", clientSecret: "test-secret" }, publicOrigin: ORIGIN };
}

let app: FastifyInstance;
/** Flipped by a test to prove §8.3's fail-closed rule: an unreadable check must not pass. */
let accessThrows = false;

async function call(who: string | null, method: "GET" | "POST", url: string, options: { origin?: string | null } = {}) {
  const response = await app.inject({
    method,
    url,
    headers: {
      ...(who ? { cookie: `sq_quran_session=s-${who}` } : {}),
      ...(options.origin === null ? {} : { origin: options.origin ?? ORIGIN }),
    },
  });
  return { status: response.statusCode, body: response.headers["content-type"]?.toString().includes("json") ? response.json() : response.body, raw: response };
}

afterAll(async () => {
  await app?.close();
  await pool.end();
});

beforeEach(async () => {
  await pool.query("TRUNCATE quran_admins, quran_audit, quran_status CASCADE");
  accessThrows = false;
  const quran = createQuranModule({
    pool,
    config: config(),
    keycloakIssuer: ISSUER,
    access: {
      checkAccess: async (_identity, key) => {
        if (accessThrows) throw new Error("application access unreadable");
        const identity = _identity as { subject: string };
        return { allowed: key === "al-quran" && identity.subject !== `sub-${TANPA_AKSES}` } as never;
      },
    },
    workspaceApplications: { listAuthorizedApplications: async () => [] } as never,
    hubOrigin: "https://hub.sabilulquran.or.id",
    auth,
  });
  await app?.close();
  app = Fastify();
  quran.register(app);
  await app.ready();
  await pool.query(
    "INSERT INTO quran_admins (id, identity_issuer, identity_subject, granted_by, alasan) VALUES ($1, $2, $3, 'operator:test', 'uji')",
    [randomUUID(), ISSUER, `sub-${PENGELOLA}`],
  );
});

describe("QURAN-IMPL-001 §8.3 pintu dan akses", () => {
  it("menolak tanpa sesi", async () => {
    const response = await call(null, "GET", "/quran/v1/context");
    expect(response.status).toBe(401);
    expect(response.body.error).toBe("unauthenticated");
  });

  it("menolak identitas tanpa akses aplikasi al-quran", async () => {
    const response = await call(TANPA_AKSES, "GET", "/quran/v1/context");
    expect(response.status).toBe(403);
    expect(response.body.error).toBe("quran_access_denied");
  });

  it("membuka context untuk pembaca, tanpa menandai dia pengelola", async () => {
    const response = await call(PEMBACA, "GET", "/quran/v1/context");
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ displayName: NAMES[PEMBACA], pengelola: false, edisi: null });
  });

  it("menandai pengelola yang ada di quran_admins", async () => {
    const response = await call(PENGELOLA, "GET", "/quran/v1/context");
    expect(response.body.pengelola).toBe(true);
  });

  it("gagal tertutup: Application Access yang tidak terbaca dijawab 403, bukan diizinkan", async () => {
    accessThrows = true;
    const response = await call(PEMBACA, "GET", "/quran/v1/context");
    expect(response.status).toBe(403);
    expect(response.body.error).toBe("quran_access_denied");
  });

  it("tidak pernah menyimpan jawaban rute Al-Qur'an di cache peramban", async () => {
    const response = await call(PEMBACA, "GET", "/quran/v1/context");
    expect(response.raw.headers["cache-control"]).toBe("no-store");
  });
});

describe("QURAN-IMPL-001 §8.3 rute pengelola", () => {
  it("menolak pembaca biasa di /admin/quran", async () => {
    const response = await call(PEMBACA, "GET", "/admin/quran/pengelola");
    expect(response.status).toBe(403);
    expect(response.body.error).toBe("quran_admin_required");
  });

  it("menolak pengelola yang tidak punya akses aplikasi, sebelum memeriksa peran", async () => {
    await pool.query(
      "INSERT INTO quran_admins (id, identity_issuer, identity_subject, granted_by, alasan) VALUES ($1, $2, $3, 'operator:test', 'uji')",
      [randomUUID(), ISSUER, `sub-${TANPA_AKSES}`],
    );
    const response = await call(TANPA_AKSES, "GET", "/admin/quran/pengelola");
    expect(response.status).toBe(403);
    expect(response.body.error).toBe("quran_access_denied");
  });

  it("memberi daftar pengelola kepada pengelola", async () => {
    const response = await call(PENGELOLA, "GET", "/admin/quran/pengelola");
    expect(response.status).toBe(200);
    expect(response.body.items).toHaveLength(1);
    expect(response.body.items[0]).toMatchObject({ issuer: ISSUER, sub: `sub-${PENGELOLA}`, dicabut_pada: null });
  });

  it("tidak lagi mengakui pengelola yang dicabut", async () => {
    await pool.query("UPDATE quran_admins SET revoked_at = now()");
    const response = await call(PENGELOLA, "GET", "/admin/quran/pengelola");
    expect(response.status).toBe(403);
  });
});

describe("QURAN-IMPL-001 §10 jejak audit", () => {
  it("quran_audit tidak punya kolom untuk kunci ayat, halaman, atau waktu membaca", async () => {
    const columns = (await pool.query<{ column_name: string }>(
      "SELECT column_name FROM information_schema.columns WHERE table_name = 'quran_audit'",
    )).rows.map((row) => row.column_name);
    expect(columns.sort()).toEqual(["aksi", "aktor", "alasan", "id", "metadata", "objek_jenis", "objek_ref", "pada"]);
  });

  it("quran_status menampung keadaan pipeline, bukan isi mushaf", async () => {
    await pool.query("INSERT INTO quran_status (kunci, nilai) VALUES ('sinkron', '{\"gagal\": 0}')");
    const row = (await pool.query<{ nilai: { gagal: number } }>("SELECT nilai FROM quran_status WHERE kunci = 'sinkron'")).rows[0]!;
    expect(row.nilai.gagal).toBe(0);
    await expect(pool.query("INSERT INTO quran_status (kunci) VALUES ('Sinkron Besar')")).rejects.toThrow();
  });
});
