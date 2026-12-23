import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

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

/**
 * HUB-IMPL-025 §4.3: the runtime is given the request's cookies now, so the fake picks the
 * session cookie out of them just as the real service does.
 */
function sessionTokenFrom(cookies: { header?: string | undefined }, name: string): string | null {
  return new RegExp(`(?:^|;\\s*)${name}=([^;]*)`).exec(cookies.header ?? "")?.[1] ?? null;
}

const auth: HubAuthRuntime = {
  async getSession(cookies) {
    const token = sessionTokenFrom(cookies, "sq_quran_session");
    const id = Object.keys(NAMES).find((candidate) => `s-${candidate}` === token);
    if (!id) throw new HubAuthError(401, "UNAUTHENTICATED", "no session");
    return {
      issuer: ISSUER, subject: `sub-${id}`, displayName: NAMES[id]!, sessionId: randomUUID(), username: null, email: null,
      emailVerified: null, accountRefreshTokenCiphertext: null, createdAt: new Date(), expiresAt: new Date(Date.now() + 3600_000), steppedUpAt: null, oidcSid: null,
    };
  },
  beginLogin: () => Promise.reject(new Error("not used")),
  completeLogin: () => Promise.reject(new Error("not used")),
  getWorkspace: () => Promise.reject(new Error("not used")),
  getAccountAccess: () => Promise.reject(new Error("not used")),
  logout: () => Promise.reject(new Error("not used")),
  revokeOidcSession: () => Promise.reject(new Error("not used")),
  clearTransactionCookie: () => "",
};

/**
 * A two-page edition on disk, in the shape `build.mjs` writes. No licensed content: the glyphs
 * are placeholders and the real mushaf never enters this repository (QF-3). What it proves is
 * the serving rules — gate, ETag, 304, the versioned font path — which are the same either way.
 */
const EDISI = "qcf-v2-1441.v1";
const contentRoot = mkdtempSync(join(tmpdir(), "quran-konten-"));
const SHA_HALAMAN = "a".repeat(64);
const SHA_FONT = "b".repeat(64);

function pasangEdisi() {
  const dir = join(contentRoot, EDISI);
  mkdirSync(join(dir, "pages"), { recursive: true });
  mkdirSync(join(dir, "fonts", "v2"), { recursive: true });
  const halaman = JSON.stringify({ halaman: 45, baris: [] });
  const font = "woff2-palsu";
  writeFileSync(join(dir, "pages", "045.json"), halaman);
  writeFileSync(join(dir, "fonts", "v2", "p45.woff2"), font);
  writeFileSync(join(dir, "surahs.json"), JSON.stringify({ edisi: EDISI, items: [] }));
  mkdirSync(join(dir, "translations", "id-kemenag"), { recursive: true });
  const terjemah = JSON.stringify({
    surah: 18,
    id: "id-kemenag",
    versi: "1.0.1",
    penerbit: "Kementerian Agama Republik Indonesia",
    sumber: "QuranEnc.com",
    jumlah_ayat: 1,
    items: [{ ayat: "18:1", teks: "Segala puji bagi Allah…", catatan: "" }],
  });
  writeFileSync(join(dir, "translations", "id-kemenag", "018.json"), terjemah);
  mkdirSync(join(dir, "audio"), { recursive: true });
  const audio = JSON.stringify({ id: "alafasy", nama: "Mishary Rashid Alafasy", surah: [] });
  writeFileSync(join(dir, "audio", "alafasy.json"), audio);
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({
    edisi: EDISI,
    audio: [{ id: "alafasy", nama: "Mishary Rashid Alafasy" }],
    lengkap: true,
    mushaf: { nama: "QCF V2", keterangan: "uji", halaman: 604, baris_per_halaman: 15, qirat: "Hafs" },
    jumlah: { halaman: 604, surah: 114, ayat: 6236, font: 604 },
    dibangun_pada: "2026-12-15T07:00:00.000Z",
    sumber: { qf_sync_pada: "2026-12-15T07:00:00.000Z", qf_schema: 1 },
    atribusi: "uji",
    berkas: {
      "surahs.json": { sha256: "c".repeat(64), ukuran: Buffer.byteLength(JSON.stringify({ edisi: EDISI, items: [] })) },
      "translations/id-kemenag/018.json": { sha256: "d".repeat(64), ukuran: Buffer.byteLength(terjemah) },
      "audio/alafasy.json": { sha256: "e".repeat(64), ukuran: Buffer.byteLength(audio) },
      "pages/045.json": { sha256: SHA_HALAMAN, ukuran: Buffer.byteLength(halaman) },
      "fonts/v2/p45.woff2": { sha256: SHA_FONT, ukuran: Buffer.byteLength(font) },
    },
  }));
  const current = join(contentRoot, "current");
  rmSync(current, { recursive: true, force: true });
  if (process.platform === "win32") symlinkSync(dir, current, "junction");
  else symlinkSync(EDISI, current, "dir");
}
pasangEdisi();

function config(): QuranConfig {
  return {
    oidc: { clientId: "quran-sq", clientSecret: "test-secret" },
    publicOrigin: ORIGIN,
    content: { root: contentRoot, staleHours: 336 },
  };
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
  rmSync(contentRoot, { recursive: true, force: true });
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
    expect(response.body).toMatchObject({ displayName: NAMES[PEMBACA], pengelola: false, edisi: EDISI });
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

  it("/sesi menyebut akun yang sedang masuk meski aksesnya ditolak (sq-core-app-shell.md)", async () => {
    // Menu akun harus tampil di layar tolak juga: tanpa itu pembaca tidak tahu akun mana yang
    // ditolak dan tidak bisa keluar darinya.
    const response = await call(TANPA_AKSES, "GET", "/quran/v1/sesi");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ displayName: NAMES[TANPA_AKSES], username: null });
  });

  it("/sesi tetap menolak yang belum masuk sama sekali", async () => {
    const response = await call(null, "GET", "/quran/v1/sesi");
    expect(response.status).toBe(401);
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

describe("QURAN-IMPL-001 §8.1 rute konten (potongan Q3)", () => {
  const JALUR = [
    "/quran/v1/edition",
    "/quran/v1/surahs",
    "/quran/v1/pages/45",
    "/quran/v1/audio/alafasy",
    "/quran/v1/package",
    `/quran/v1/content/${EDISI}/fonts/v2/p45.woff2`,
  ];

  it("setiap rute konten ada di balik kedua gerbang §8.3", async () => {
    for (const jalur of JALUR) {
      expect((await call(null, "GET", jalur)).status, `tanpa sesi: ${jalur}`).toBe(401);
      expect((await call(TANPA_AKSES, "GET", jalur)).status, `tanpa akses: ${jalur}`).toBe(403);
    }
  });

  it("gagal tertutup juga di rute konten, bukan hanya di context", async () => {
    accessThrows = true;
    for (const jalur of JALUR) {
      expect((await call(PEMBACA, "GET", jalur)).status, jalur).toBe(403);
    }
  });

  it("melayani halaman dengan ETag checksum pipeline, dan 304 pada permintaan kedua", async () => {
    const pertama = await call(PEMBACA, "GET", "/quran/v1/pages/45");
    expect(pertama.status).toBe(200);
    expect(pertama.raw.headers.etag).toBe(`"${SHA_HALAMAN}"`);
    expect(pertama.raw.headers["x-quran-edisi"]).toBe(EDISI);

    const kedua = await app.inject({
      method: "GET",
      url: "/quran/v1/pages/45",
      headers: { cookie: `sq_quran_session=s-${PEMBACA}`, "if-none-match": `"${SHA_HALAMAN}"` },
    });
    expect(kedua.statusCode).toBe(304);
    expect(kedua.body).toBe("");
  });

  it("font berversi boleh immutable; halaman tidak", async () => {
    const font = await call(PEMBACA, "GET", `/quran/v1/content/${EDISI}/fonts/v2/p45.woff2`);
    expect(font.status).toBe(200);
    // `private`: the files sit behind a session (QF-5), so no shared cache may keep them.
    expect(font.raw.headers["cache-control"]).toBe("private, max-age=31536000, immutable");
    expect(font.raw.headers["content-type"]).toBe("font/woff2");

    const halaman = await call(PEMBACA, "GET", "/quran/v1/pages/45");
    expect(halaman.raw.headers["cache-control"]).toBe("private, max-age=0, must-revalidate");
  });

  it("menolak font dari edisi lain, bukan diam-diam melayani glyph mushaf berbeda", async () => {
    const response = await call(PEMBACA, "GET", "/quran/v1/content/edisi-lama.v1/fonts/v2/p45.woff2");
    expect(response.status).toBe(409);
    expect(response.body.error).toBe("edisi_berbeda");
  });

  it("menolak nomor halaman di luar 1..604 dan nama font yang dikarang", async () => {
    for (const jalur of ["/quran/v1/pages/0", "/quran/v1/pages/605", "/quran/v1/pages/abc"]) {
      expect((await call(PEMBACA, "GET", jalur)).status, jalur).toBe(400);
    }
    for (const nama of ["p0.woff2", "p605.woff2", "p045.woff2", "..%2F..%2Fmanifest.json"]) {
      const response = await call(PEMBACA, "GET", `/quran/v1/content/${EDISI}/fonts/v2/${nama}`);
      expect([400, 404], `${nama} -> ${response.status}`).toContain(response.status);
    }
  });

  it("halaman yang tidak ada di edisi ini 404, bukan 500", async () => {
    const response = await call(PEMBACA, "GET", "/quran/v1/pages/46");
    expect(response.status).toBe(404);
    expect(response.body.error).toBe("tidak_ditemukan");
  });

  it("terjemah dilayani dengan penerbit, sumber, dan nomor versinya", async () => {
    const response = await call(PEMBACA, "GET", "/quran/v1/surahs/18/translation");
    expect(response.status).toBe(200);
    // Syarat 2 dan 3 QuranEnc (§2.4): ketiganya ikut ke pembaca, bukan hanya tersimpan di
    // manifest. Rute yang mengirim teksnya saja akan membuat layar melanggar syaratnya.
    expect(response.body.penerbit).toContain("Kementerian Agama");
    expect(response.body.sumber).toBe("QuranEnc.com");
    expect(response.body.versi).toBe("1.0.1");
    expect(response.body.items[0]).toMatchObject({ ayat: "18:1", catatan: "" });
  });

  it("waktu ayat seorang qari dilayani, dan hanya qari yang ada di edisi ini", async () => {
    expect((await call(PEMBACA, "GET", "/quran/v1/edition")).body.audio).toEqual([{ id: "alafasy", nama: "Mishary Rashid Alafasy" }]);
    const response = await call(PEMBACA, "GET", "/quran/v1/audio/alafasy");
    expect(response.status).toBe(200);
    expect(response.body.id).toBe("alafasy");
    expect((await call(PEMBACA, "GET", "/quran/v1/audio/lain")).status).toBe(404);
    expect((await call(PEMBACA, "GET", "/quran/v1/audio/..%2Fmanifest")).status).toBe(400);
  });

  it("surah yang terjemahnya belum dipasang menjawab jujur, bukan kosong", async () => {
    const response = await call(PEMBACA, "GET", "/quran/v1/surahs/19/translation");
    expect(response.status).toBe(404);
    expect(response.body.error).toBe("terjemah_belum_dipasang");
  });

  it("/package mendaftar berkas dan checksum, bukan mengalirkan 101 MB lewat Hub", async () => {
    const response = await call(PEMBACA, "GET", "/quran/v1/package");
    expect(response.status).toBe(200);
    expect(response.body.edisi).toBe(EDISI);
    expect(response.body.jumlah_berkas).toBe(5);
    const font = response.body.berkas.find((b: { nama: string }) => b.nama === "fonts/v2/p45.woff2");
    expect(font.url).toBe(`/api/quran/v1/content/${EDISI}/fonts/v2/p45.woff2`);
    expect(font.sha256).toBe(SHA_FONT);
  });

  it("§5.5 menolak melayani salinan yang tua DAN sinkronnya gagal", async () => {
    await pool.query(
      "INSERT INTO quran_status (kunci, nilai) VALUES ('sinkron', $1)",
      [JSON.stringify({ last_synced_at: "2026-10-01T00:00:00.000Z", gagal_berturut: 4 })],
    );
    const response = await call(PEMBACA, "GET", "/quran/v1/pages/45");
    expect(response.status).toBe(503);
    expect(response.body.error).toBe("content_stale");
    expect(response.body.message).toMatch(/sejak 2026-10-01/);
  });

  it("§5.5 tetap melayani salinan lama selama sinkronnya tidak gagal", async () => {
    await pool.query(
      "INSERT INTO quran_status (kunci, nilai) VALUES ('sinkron', $1)",
      [JSON.stringify({ last_synced_at: "2026-10-01T00:00:00.000Z", gagal_berturut: 0 })],
    );
    expect((await call(PEMBACA, "GET", "/quran/v1/pages/45")).status).toBe(200);
  });
});
