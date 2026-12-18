import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import Fastify, { type FastifyInstance } from "fastify";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { HubAuthError, type HubAuthRuntime } from "../src/modules/hub-auth/service.js";
import type { KerjaConfig } from "../src/modules/kerja/config.js";
import { createKerjaModule, type KerjaModule } from "../src/modules/kerja/module.js";
import type { Projection } from "../src/modules/organization-directory/repository.js";

const { Pool } = pg;
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required for integration tests");
const pool = new Pool({ connectionString: databaseUrl });

const ORIGIN = "https://kerja.sabilulquran.or.id";
const ISSUER = "https://sso.sabilulquran.or.id/realms/sq-staff";
const unit = (n: number) => `hcis:org-node:00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const person = (n: number) => `hcis:employee:00000000-0000-4000-9000-${String(n).padStart(12, "0")}`;

// Directory: Bidang Pendidikan (1) above SMPIT (2) and PKBM (3); Keuangan (4) elsewhere.
const U_BIDANG = unit(1), U_SMPIT = unit(2), U_PKBM = unit(3), U_KEU = unit(4);
const KABID = person(1), KEPALA_SMP = person(2), WAKASEK = person(3), TU_SMP = person(4), KEPALA_PKBM = person(5), KEUANGAN = person(6), HCM = person(7), BARU = person(8);
const NAMES: Record<string, [string, string]> = {
  [KABID]: ["Kepala Bidang", U_BIDANG], [KEPALA_SMP]: ["Kepala SMPIT", U_SMPIT], [WAKASEK]: ["Wakasek Bersama", U_SMPIT],
  [TU_SMP]: ["TU SMPIT", U_SMPIT], [KEPALA_PKBM]: ["Kepala PKBM", U_PKBM], [KEUANGAN]: ["Staf Keuangan", U_KEU], [HCM]: ["Kepala HCM", U_KEU],
};
const session = (id: string) => `s-${id.slice(-4)}`;
// KERJA-IMPL-005: seats. Kepala SMPIT reports to the Kabid seat; TU reports to Kepala SMPIT; the PKBM seat is empty.
const seat = (n: number) => `hcis:org-position:00000000-0000-4000-a000-${String(n).padStart(12, "0")}`;
const P_KABID = seat(1), P_KEPALA_SMP = seat(2), P_TU = seat(3), P_PKBM_KOSONG = seat(4);
const SEATS: Array<[string, string, string, string | null]> = [
  [P_KABID, "Kepala Bidang Pendidikan", U_BIDANG, null], [P_KEPALA_SMP, "Kepala SMPIT", U_SMPIT, P_KABID],
  [P_TU, "Staf Tata Usaha SMPIT", U_SMPIT, P_KEPALA_SMP], [P_PKBM_KOSONG, "Bendahara PKBM", U_PKBM, P_KABID],
];
const HOLDS: Record<string, string[]> = { [KABID]: [P_KABID], [KEPALA_SMP]: [P_KEPALA_SMP], [TU_SMP]: [P_TU] };
/** §7.1: a stable E.164 number per person, the shape the Directory contract accepts. */
const NOMOR = new Map<string, string>();
function nomorUji(personId: string): string {
  const ada = NOMOR.get(personId);
  if (ada) return ada;
  const baru = `+62811${String(1_000_000 + NOMOR.size)}`;
  NOMOR.set(personId, baru);
  return baru;
}

let directoryState: { people: Record<string, [string, string]>; inactive: Set<string>; synchronizedAt: string; version: string };
function projection(): Projection {
  const units = [[U_BIDANG, "Bidang Pendidikan", null], [U_SMPIT, "SMPIT Tahfizh Sabilul Qur'an", U_BIDANG], [U_PKBM, "PKBM Sabilul Qur'an", U_BIDANG], [U_KEU, "Keuangan", null]] as const;
  return {
    snapshot: {
      asOf: "2026-11-10",
      version: directoryState.version,
      units: units.map(([id, name, parent]) => ({ id, name, nodeType: "unit", parentUnitId: parent, active: true, effectiveFrom: "2020-01-01", effectiveTo: null })),
      positions: SEATS.map(([id, title, unitId, parent]) => ({ id, unitId, title, parentPositionId: parent, active: true, effectiveFrom: "2020-01-01", effectiveTo: null })),
      people: Object.entries(directoryState.people).map(([id, [name, unitId]]) => ({
        id, employeeNumber: `NIP${id.slice(-4)}`, displayName: name, active: !directoryState.inactive.has(id), employmentStatus: "tetap",
        startedOn: null, endedOn: null, currentPrimaryUnitId: unitId, structuralPositionIds: HOLDS[id] ?? [], primaryStructuralPositionId: HOLDS[id]?.[0] ?? null,
        identityRefs: [{ issuer: ISSUER, subject: `sub-${id.slice(-4)}` }],
        // §7.1: the number reaches Kerja SQ only this way, so the tests drive the real path.
        whatsappNumber: waNomorAda ? (nomorRusak ? `0${nomorUji(id).slice(3)}` : nomorUji(id)) : null,
      })),
    },
    tombstones: { units: [], positions: [], people: [] },
    synchronizedAt: directoryState.synchronizedAt,
  } as unknown as Projection;
}

const allowed = new Set<string>();
let accessFails = false;
/** KERJA-IMPL-005: true makes the Directory look never synchronized (the source returns nothing). */
let directoryDown = false;
/**
 * HUB-IMPL-025 §4.3: the runtime is given the request's cookies now, so the fake picks the
 * session cookie out of them just as the real service does.
 */
function sessionTokenFrom(cookies: { header?: string | undefined }, name: string): string | null {
  return new RegExp(`(?:^|;\\s*)${name}=([^;]*)`).exec(cookies.header ?? "")?.[1] ?? null;
}

const auth: HubAuthRuntime = {
  async getSession(cookies) {
    const token = sessionTokenFrom(cookies, "sq_kerja_session");
    const id = Object.keys(NAMES).concat(BARU).find((candidate) => session(candidate) === token);
    if (!id) throw new HubAuthError(401, "UNAUTHENTICATED", "no session");
    return {
      issuer: ISSUER, subject: `sub-${id.slice(-4)}`, displayName: NAMES[id]?.[0] ?? "Baru", sessionId: randomUUID(), username: null, email: null,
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

let mediaRoot: string;
let freeBytes = 50 * 1024 * 1024 * 1024;
let kerja: KerjaModule;
let app: FastifyInstance;
let now = new Date("2026-11-10T03:00:00Z");

function config(): KerjaConfig {
  return {
    oidc: { clientId: "kerja-sq", clientSecret: "test-secret" }, publicOrigin: ORIGIN, mediaRoot,
    maxUploadBytes: 64 * 1024, roomQuotaBytes: 100 * 1024, reminderIntervalMs: 60_000, directorySyncHour: 5, minFreeDiskBytes: 10 * 1024 * 1024 * 1024,
    massalMaxKartu: 100, cetakanMaxKartu: 20, cariLintasAktif: true, waAktif: true, waConsumer: "kerja",
    // KERJA-IMPL-003: on here so the path is exercised; production ships with it off (D-7), and
    // one test turns it back off to prove every route then answers 404.
    pintuAktif: true, pintuBatasHarian: 5, pintuBatasLampiran: 10, pintuBatasBita: 50 * 1024 * 1024, pintuBatasIsian: 20,
  };
}

/** The config object the module holds, so a test can flip a switch without rebuilding it. */
let activeConfig: KerjaConfig;
let waDikirim: Array<{ key: string; to: string; text: string }> = [];
/** §7.1: no number exists in production; a test turns one on to exercise the path. */
let waNomorAda = false;
/** §7.1: HCIS sending a local `08…` instead of E.164, which the shared contract allows through. */
let nomorRusak = false;
let waGagal: string | null = null;

async function call(who: string, method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", url: string, payload?: unknown, options: { origin?: string | null } = {}) {
  const response = await app.inject({
    method,
    url: url.startsWith("/admin/") ? url : `/kerja${url}`,
    headers: { cookie: `sq_kerja_session=${session(who)}`, ...(options.origin === null ? {} : { origin: options.origin ?? ORIGIN }) },
    ...(payload !== undefined ? { payload: payload as Record<string, unknown> } : {}),
  });
  return { status: response.statusCode, body: response.headers["content-type"]?.toString().includes("json") ? response.json() : response.body, raw: response };
}

async function upload(who: string, path: string, filename: string, content: Buffer) {
  const boundary = `----kerja${randomUUID()}`;
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="berkas"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
    content,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const response = await app.inject({
    method: "POST", url: `/kerja${path}`, payload: body,
    headers: { cookie: `sq_kerja_session=${session(who)}`, origin: ORIGIN, "content-type": `multipart/form-data; boundary=${boundary}` },
  });
  return { status: response.statusCode, body: response.json() };
}

async function auditCount() {
  return Number((await pool.query<{ c: string }>("SELECT count(*) AS c FROM kerja_audit")).rows[0]!.c);
}

/** Two permanent rooms (SMPIT, PKBM) sharing the wakasek, and Keuangan; Kabid reviews SMPIT. */
async function seedRooms() {
  const smp = await kerja.rooms.adminCreate("operator:test", { jenis: "tetap", unit_id: U_SMPIT, pj: KEPALA_SMP, alasan: "Peluncuran" });
  const pkbm = await kerja.rooms.adminCreate("operator:test", { jenis: "tetap", unit_id: U_PKBM, pj: KEPALA_PKBM, alasan: "Peluncuran" });
  const keu = await kerja.rooms.adminCreate("operator:test", { jenis: "tetap", unit_id: U_KEU, pj: KEUANGAN, alasan: "Peluncuran" });
  expect((await call(KEPALA_SMP, "POST", `/ruang/${smp.id}/anggota`, { person_id: WAKASEK, peran: "anggota", alasan: "Wakasek" })).status).toBe(201);
  expect((await call(KEPALA_SMP, "POST", `/ruang/${smp.id}/anggota`, { person_id: TU_SMP, peran: "anggota", alasan: "TU" })).status).toBe(201);
  expect((await call(KEPALA_SMP, "POST", `/ruang/${smp.id}/anggota`, { person_id: KABID, peran: "peninjau", alasan: "Kabid" })).status).toBe(201);
  expect((await call(KEPALA_PKBM, "POST", `/ruang/${pkbm.id}/anggota`, { person_id: WAKASEK, peran: "anggota", alasan: "Wakasek bersama" })).status).toBe(201);
  const smpRoom = (await call(KEPALA_SMP, "GET", `/ruang/${smp.id}`)).body;
  const pkbmRoom = (await call(KEPALA_PKBM, "GET", `/ruang/${pkbm.id}`)).body;
  const smpBoard = (await call(KEPALA_SMP, "GET", `/papan/${smpRoom.papan[0].id}`)).body;
  const pkbmBoard = (await call(KEPALA_PKBM, "GET", `/papan/${pkbmRoom.papan[0].id}`)).body;
  const keuRoom = (await call(KEUANGAN, "GET", `/ruang/${keu.id}`)).body;
  return { smp: smp.id, pkbm: pkbm.id, keu: keu.id, smpBoard, pkbmBoard, keuBoard: keuRoom.papan[0].id as string };
}

async function card(who: string, kolomId: string, input: Record<string, unknown>) {
  const response = await call(who, "POST", `/kolom/${kolomId}/kartu`, input);
  expect(response.status).toBe(201);
  return response.body.id as string;
}

beforeAll(async () => {
  mediaRoot = await mkdtemp(join(tmpdir(), "kerja-media-"));
});

afterAll(async () => {
  await app?.close();
  await pool.end();
  await rm(mediaRoot, { recursive: true, force: true });
});

beforeEach(async () => {
  await pool.query(`TRUNCATE kerja_ruang, kerja_ruang_anggota, kerja_ruang_usulan, kerja_papan, kerja_kolom, kerja_kartu, kerja_kartu_orang,
    kerja_label, kerja_kartu_label, kerja_ceklis, kerja_ceklis_item, kerja_ceklis_item_orang, kerja_lampiran, kerja_komentar,
    kerja_pengingat, kerja_notifikasi, kerja_riwayat, kerja_admins, kerja_audit, kerja_cetakan, kerja_cetakan_kartu, kerja_cetakan_kartu_orang,
    kerja_cetakan_kartu_label, kerja_cetakan_ceklis, kerja_cetakan_jalan, kerja_pengumuman, kerja_terbaca, kerja_apresiasi, kerja_tampilan,
    kerja_preferensi, kerja_program_nomor, kerja_pintu, kerja_isian, kerja_kartu_isian CASCADE`);
  await pool.query("DELETE FROM kerja_status WHERE kunci <> 'pencarian'");
  directoryState = { people: { ...NAMES }, inactive: new Set(), synchronizedAt: "2026-11-10T03:00:00Z", version: "sha256:" + "a".repeat(64) };
  allowed.clear();
  for (const id of [...Object.keys(NAMES), BARU]) allowed.add(`sub-${id.slice(-4)}`);
  accessFails = false;
  directoryDown = false;
  freeBytes = 50 * 1024 * 1024 * 1024;
  now = new Date("2026-11-10T03:00:00Z");
  activeConfig = config();
  waDikirim = [];
  waNomorAda = false;
  nomorRusak = false;
  waGagal = null;
  await app?.close();
  kerja = createKerjaModule({
    pool, config: activeConfig, keycloakIssuer: ISSUER, auth,
    access: { async checkAccess(identity) {
      if (accessFails) throw new Error("access store down");
      return { allowed: allowed.has(identity.subject) } as Awaited<ReturnType<import("../src/modules/application-access/service.js").ApplicationAccessService["checkAccess"]>>;
    } },
    directorySource: { read: async () => (directoryDown ? null : projection()) },
    workspaceApplications: { listApplications: async () => [] } as never,
    now: () => now,
    freeBytes: async () => freeBytes,
    // §7.1: a stand-in for Kirim SQ, so a test can see whether anything was handed to it.
    kirim: {
      requireConsumer: (async () => ({ id: "c1" })) as never,
      acceptMessage: (async (_consumer: unknown, key: string, body: { to: string; text?: string }) => {
        if (waGagal) throw new Error(waGagal);
        // Like Kirim SQ: the same key twice is a conflict, not a second message.
        if (waDikirim.some((item) => item.key === key)) throw new Error("idempotency_key_conflict");
        waDikirim.push({ key, to: body.to, text: body.text ?? "" });
        return { id: key, status: "antre" };
      }) as never,
    },
  });
  app = Fastify();
  kerja.register(app);
  await app.ready();
});

describe("KERJA-IMPL-001 access (§7, §10, §12)", () => {
  it("answers 404 to a non-member for room, board, card, attachment and search", async () => {
    const seed = await seedRooms();
    const kartu = await card(KEPALA_SMP, seed.smpBoard.kolom[0].id, { judul: "Rekap nilai" });
    const file = await upload(KEPALA_SMP, `/kartu/${kartu}/lampiran`, "nilai.pdf", Buffer.from("%PDF-1.7\nisi"));
    expect(file.status).toBe(201);
    for (const path of [`/ruang/${seed.smp}`, `/papan/${seed.smpBoard.id}`, `/kartu/${kartu}`, `/lampiran/${file.body.id}`, `/ruang/${seed.smp}/cari?q=rekap`]) {
      const response = await call(KEUANGAN, "GET", path);
      expect(response.status, path).toBe(404);
    }
    expect((await call(KEUANGAN, "PATCH", `/kartu/${kartu}`, { judul: "x" })).status).toBe(404);
    expect((await call(KEUANGAN, "GET", "/ruang")).body.items.map((r: { id: string }) => r.id)).toEqual([seed.keu]);
  });

  it("lets a reviewer read but not write, and keeps board settings and members to the pj", async () => {
    const seed = await seedRooms();
    const kartu = await card(WAKASEK, seed.smpBoard.kolom[0].id, { judul: "Jadwal ujian" });
    expect((await call(KABID, "GET", `/kartu/${kartu}`)).status).toBe(200);
    for (const [method, path, payload] of [
      ["POST", `/kolom/${seed.smpBoard.kolom[0].id}/kartu`, { judul: "x" }],
      ["PATCH", `/kartu/${kartu}`, { judul: "x" }],
      ["POST", `/kartu/${kartu}/komentar`, { isi: "x" }],
      ["POST", `/kartu/${kartu}/tutup`, { jenis: "tuntas" }],
    ] as const) {
      expect((await call(KABID, method, path, payload)).status, path).toBe(403);
    }
    expect((await upload(KABID, `/kartu/${kartu}/lampiran`, "a.txt", Buffer.from("teks"))).status).toBe(403);
    expect((await call(WAKASEK, "POST", `/papan/${seed.smpBoard.id}/kolom`, { nama: "Tinjau" })).status).toBe(403);
    expect((await call(WAKASEK, "POST", `/papan/${seed.smpBoard.id}/label`, { nama: "Penting", warna: "merah" })).status).toBe(403);
    expect((await call(WAKASEK, "POST", `/ruang/${seed.smp}/anggota`, { person_id: KEPALA_PKBM, peran: "anggota", alasan: "x" })).status).toBe(403);
    expect((await call(KEPALA_SMP, "POST", `/papan/${seed.smpBoard.id}/kolom`, { nama: "Tinjau" })).status).toBe(201);
  });

  it("refuses people without Application Access, fails closed when the check fails, and needs kerja_admins for admin routes", async () => {
    await seedRooms();
    allowed.delete(`sub-${TU_SMP.slice(-4)}`);
    expect((await call(TU_SMP, "GET", "/ruang")).status).toBe(403);
    expect((await call(TU_SMP, "GET", "/context")).status).toBe(403);
    // sq-core-app-shell.md: a refused session is still a session, and the screen must be able to
    // say whose it is, so the account menu and the refusal can name it. Name and username only.
    const sesi = await call(TU_SMP, "GET", "/sesi");
    expect(sesi.status).toBe(200);
    expect(Object.keys(sesi.body).sort()).toEqual(["displayName", "username"]);
    expect(sesi.body.displayName).toBe(NAMES[TU_SMP]?.[0]);
    expect((await call("tanpa-sesi", "GET", "/sesi")).status).toBe(401);
    accessFails = true;
    const failed = await call(KEPALA_SMP, "GET", "/ruang");
    expect(failed.status).toBe(503);
    expect(JSON.stringify(failed.body)).not.toContain("access store down");
    accessFails = false;
    expect((await call(HCM, "GET", "/admin/kerja/ruang")).status).toBe(403);
    await pool.query("INSERT INTO kerja_admins (id, identity_issuer, identity_subject, granted_by, alasan) VALUES ($1, $2, $3, 'operator:test', 'Kepala HCM')", [randomUUID(), ISSUER, `sub-${HCM.slice(-4)}`]);
    expect((await call(HCM, "GET", "/admin/kerja/ruang")).body.items).toHaveLength(3);
    expect((await call(HCM, "GET", "/context")).body).toMatchObject({ pengelola: true, orang: { id: HCM } });
  });

  it("rejects writes from another origin and people missing from the Directory", async () => {
    const seed = await seedRooms();
    expect((await call(KEPALA_SMP, "POST", `/kolom/${seed.smpBoard.kolom[0].id}/kartu`, { judul: "x" }, { origin: "https://evil.example" })).status).toBe(403);
    expect((await call(KEPALA_SMP, "POST", `/kolom/${seed.smpBoard.kolom[0].id}/kartu`, { judul: "x" }, { origin: null })).status).toBe(403);
    directoryState.inactive.add(KEPALA_SMP);
    kerja.directory.invalidate();
    expect((await call(KEPALA_SMP, "GET", "/ruang")).body.error).toBe("orang_belum_tercatat");
  });
});

describe("KERJA-IMPL-001 rooms and membership (§5, §10 nomor 6)", () => {
  it("rejects a committee room without an end date and a permanent room without a unit", async () => {
    await expect(pool.query("INSERT INTO kerja_ruang (id, jenis, nama, dibuat_oleh) VALUES ($1, 'panitia', 'Panitia', 'x')", [randomUUID()])).rejects.toThrow(/check/i);
    await expect(pool.query("INSERT INTO kerja_ruang (id, jenis, nama, dibuat_oleh) VALUES ($1, 'tetap', 'Unit', 'x')", [randomUUID()])).rejects.toThrow(/check/i);
    await pool.query("INSERT INTO kerja_admins (id, identity_issuer, identity_subject, granted_by, alasan) VALUES ($1, $2, $3, 'operator:test', 'x')", [randomUUID(), ISSUER, `sub-${HCM.slice(-4)}`]);
    expect((await call(HCM, "POST", "/admin/kerja/ruang", { jenis: "panitia", nama: "Panitia SPMB 2027", pj: KEPALA_SMP, alasan: "x" })).status).toBe(400);
    const created = await call(HCM, "POST", "/admin/kerja/ruang", { jenis: "panitia", nama: "Panitia SPMB 2027", berakhir_pada: "2027-03-31", pj: KEPALA_SMP, alasan: "Permintaan kepala unit" });
    expect(created.status).toBe(201);
    expect((await call(HCM, "POST", "/admin/kerja/ruang", { jenis: "tetap", unit_id: U_KEU, pj: KEUANGAN, alasan: "x" })).status).toBe(201);
    expect((await call(HCM, "POST", "/admin/kerja/ruang", { jenis: "tetap", unit_id: U_KEU, pj: KEUANGAN, alasan: "x" })).body.error).toBe("unit_sudah_punya_ruang");
  });

  it("writes exactly one audit row per admin or membership action and requires a reason", async () => {
    const before = await auditCount();
    const seed = await seedRooms();
    // 3 rooms + 4 members.
    expect(await auditCount()).toBe(before + 7);
    expect((await call(KEPALA_SMP, "PATCH", `/ruang/${seed.smp}/anggota/${TU_SMP}`, { peran: "peninjau" })).status).toBe(400);
    expect((await call(KEPALA_SMP, "PATCH", `/ruang/${seed.smp}/anggota/${TU_SMP}`, { peran: "peninjau", alasan: "Pindah tugas" })).status).toBe(200);
    expect((await call(KEPALA_SMP, "DELETE", `/ruang/${seed.smp}/anggota/${TU_SMP}`, {})).status).toBe(400);
    expect((await call(KEPALA_SMP, "DELETE", `/ruang/${seed.smp}/anggota/${TU_SMP}`, { alasan: "Selesai" })).status).toBe(200);
    expect(await auditCount()).toBe(before + 9);
    const log = await pool.query<{ aksi: string; alasan: string }>("SELECT aksi, alasan FROM kerja_audit ORDER BY id DESC LIMIT 2");
    expect(log.rows.map((r) => r.aksi)).toEqual(["anggota.keluarkan", "anggota.ubah_peran"]);
    expect((await call(KEPALA_SMP, "DELETE", `/ruang/${seed.smp}/anggota/${KEPALA_SMP}`, { alasan: "x" })).body.error).toBe("pj_terakhir");
  });

  it("only proposes membership changes from the Directory, and not while it is stale", async () => {
    const seed = await seedRooms();
    directoryState.people[BARU] = ["Guru Baru", U_SMPIT];
    directoryState.synchronizedAt = new Date(now.getTime() - 3600_000).toISOString();
    expect(await kerja.rooms.compareWithDirectory()).toEqual({ skipped: "stale", created: 0 });
    expect((await call(KEPALA_SMP, "GET", `/ruang/${seed.smp}/usulan`)).body.items).toHaveLength(0);

    directoryState.synchronizedAt = now.toISOString();
    directoryState.people[TU_SMP] = ["TU SMPIT", U_PKBM];
    const result = await kerja.rooms.compareWithDirectory();
    expect(result.skipped).toBeNull();
    const proposals = (await call(KEPALA_SMP, "GET", `/ruang/${seed.smp}/usulan`)).body.items as Array<{ id: string; jenis: string; orang: { id: string } }>;
    expect(proposals.map((p) => [p.jenis, p.orang.id]).sort()).toEqual([["keluarkan", TU_SMP], ["tambah", BARU]].sort());
    // PKBM: the shared wakasek (primary unit SMPIT) is proposed for removal, the moved TU for addition.
    const pkbm = (await call(KEPALA_PKBM, "GET", `/ruang/${seed.pkbm}/usulan`)).body.items as Array<{ id: string; jenis: string; orang: { id: string } }>;
    expect(pkbm.map((p) => [p.jenis, p.orang.id]).sort()).toEqual([["keluarkan", WAKASEK], ["tambah", TU_SMP]].sort());
    // The reviewer above SMPIT is never proposed for removal.
    expect(proposals.some((p) => p.orang.id === KABID)).toBe(false);
    // Proposals change nothing on their own.
    const members = (await call(KEPALA_SMP, "GET", `/ruang/${seed.smp}`)).body.anggota.map((a: { id: string }) => a.id);
    expect(members).toContain(TU_SMP);
    expect(members).not.toContain(BARU);

    const keluarkan = pkbm.find((p) => p.jenis === "keluarkan")!;
    const reject = await call(KEPALA_PKBM, "POST", `/usulan/${keluarkan.id}/tolak`, { alasan: "Wakasek melayani dua sekolah" });
    expect(reject.status).toBe(200);
    await kerja.rooms.compareWithDirectory();
    // A rejected proposal is not raised again.
    expect((await call(KEPALA_PKBM, "GET", `/ruang/${seed.pkbm}/usulan`)).body.items.map((p: { orang: { id: string } }) => p.orang.id)).toEqual([TU_SMP]);
    const tambah = proposals.find((p) => p.jenis === "tambah")!;
    expect((await call(KEPALA_SMP, "POST", `/usulan/${tambah.id}/terima`, { alasan: "Guru baru" })).status).toBe(200);
    expect((await call(KEPALA_SMP, "GET", `/ruang/${seed.smp}`)).body.anggota.map((a: { id: string }) => a.id)).toContain(BARU);
  });

  it("archives committee rooms past their end date and keeps them readable", async () => {
    const created = await kerja.rooms.adminCreate("operator:test", { jenis: "panitia", nama: "Akreditasi", berakhir_pada: "2026-11-10", pj: KEPALA_SMP, alasan: "x" });
    const room = (await call(KEPALA_SMP, "GET", `/ruang/${created.id}`)).body;
    now = new Date("2026-11-11T00:00:00Z");
    expect(await kerja.rooms.expireCommittees()).toBe(1);
    expect((await call(KEPALA_SMP, "GET", `/ruang/${created.id}`)).body.status).toBe("arsip");
    const board = (await call(KEPALA_SMP, "GET", `/papan/${room.papan[0].id}`)).body;
    expect((await call(KEPALA_SMP, "POST", `/kolom/${board.kolom[0].id}/kartu`, { judul: "x" })).body.error).toBe("ruang_diarsipkan");
    expect((await call(KEPALA_SMP, "PATCH", `/ruang/${created.id}`, { status: "aktif", alasan: "Diperpanjang" })).body.error).toBe("perlu_perpanjang");
    expect((await call(KEPALA_SMP, "PATCH", `/ruang/${created.id}`, { status: "aktif", berakhir_pada: "2026-12-31", alasan: "Diperpanjang" })).status).toBe(200);
  });

  it("lists orphan cards of people who left the room", async () => {
    const seed = await seedRooms();
    const kartu = await card(KEPALA_SMP, seed.smpBoard.kolom[0].id, { judul: "Inventaris", orang: [TU_SMP] });
    await call(KEPALA_SMP, "DELETE", `/ruang/${seed.smp}/anggota/${TU_SMP}`, { alasan: "Pindah" });
    const orphans = (await call(KEPALA_SMP, "GET", `/ruang/${seed.smp}/yatim`)).body.items;
    expect(orphans).toEqual([expect.objectContaining({ kartuId: kartu, orang: expect.objectContaining({ id: TU_SMP }) })]);
  });
});

describe("KERJA-IMPL-001 cards (§6)", () => {
  it("creates, assigns, moves, closes by column category, and records history with actor and time", async () => {
    const seed = await seedRooms();
    const [todo, doing, done] = seed.smpBoard.kolom.map((k: { id: string }) => k.id);
    const kartu = await card(KEPALA_SMP, todo, { judul: "Rapat wali", tenggat_pada: "2026-11-20T09:00:00+07:00", orang: [WAKASEK] });
    expect((await call(WAKASEK, "POST", `/kartu/${kartu}/pindah`, { kolom_id: doing, indeks: 0 })).status).toBe(200);
    // §5.1: moving into a 'selesai' column closes the card as 'tuntas' with no prompt.
    expect((await call(WAKASEK, "POST", `/kartu/${kartu}/pindah`, { kolom_id: done, indeks: 0 })).status).toBe(200);
    expect((await call(WAKASEK, "PATCH", `/kartu/${kartu}`, { tenggat_pada: "2026-11-21T09:00:00+07:00" })).status).toBe(200);
    const detail = (await call(KABID, "GET", `/kartu/${kartu}`)).body;
    expect(detail.selesai).toMatchObject({ jenis: "tuntas", oleh: { id: WAKASEK } });
    expect(detail.riwayat.map((r: { aksi: string }) => r.aksi).reverse()).toEqual(["dibuat", "tambah_orang", "pindah_kolom", "pindah_kolom", "ditutup", "ubah_tenggat"]);
    expect(detail.riwayat[0]).toMatchObject({ aktor: { id: WAKASEK, nama: "Wakasek Bersama" } });
    expect(detail.riwayat.find((r: { aksi: string }) => r.aksi === "pindah_kolom").baru.kolom).toBeDefined();
    // §5.1: moving back into an open-category column reopens the card, out of the done column.
    expect((await call(WAKASEK, "POST", `/kartu/${kartu}/pindah`, { kolom_id: todo, indeks: 0 })).status).toBe(200);
    expect((await call(WAKASEK, "GET", `/kartu/${kartu}`)).body.selesai).toBeNull();
    // Reopening from the card panel also moves it out of the done column.
    expect((await call(WAKASEK, "POST", `/kartu/${kartu}/pindah`, { kolom_id: done, indeks: 0 })).status).toBe(200);
    expect((await call(WAKASEK, "POST", `/kartu/${kartu}/buka`)).status).toBe(200);
    expect((await call(WAKASEK, "GET", `/kartu/${kartu}`)).body.kolom.id).toBe(todo);
  });

  it("§5.1 column categories: 'batal' cancels, a hand-chosen 'ditunda' is not overwritten, and a board keeps one 'selesai' column", async () => {
    const seed = await seedRooms();
    const [todo, , done] = seed.smpBoard.kolom.map((k: { id: string }) => k.id);
    // A 'batal' column closes a card it receives as 'batal'.
    const batalBoard = (await call(KEPALA_SMP, "POST", `/papan/${seed.smpBoard.id}/kolom`, { nama: "Dibatalkan", kategori: "batal" })).body;
    const batalKolom = batalBoard.kolom.find((k: { kategori: string }) => k.kategori === "batal").id;
    const a = await card(KEPALA_SMP, todo, { judul: "Kegiatan batal" });
    expect((await call(KEPALA_SMP, "POST", `/kartu/${a}/pindah`, { kolom_id: batalKolom, indeks: 0 })).status).toBe(200);
    expect((await call(KEPALA_SMP, "GET", `/kartu/${a}`)).body.selesai.jenis).toBe("batal");
    // A card closed 'ditunda' by hand keeps that kind when moved to a 'selesai' column (§5.1).
    const b = await card(KEPALA_SMP, todo, { judul: "Kegiatan ditunda" });
    expect((await call(KEPALA_SMP, "POST", `/kartu/${b}/tutup`, { jenis: "ditunda" })).status).toBe(200);
    expect((await call(KEPALA_SMP, "POST", `/kartu/${b}/pindah`, { kolom_id: done, indeks: 0 })).status).toBe(200);
    expect((await call(KEPALA_SMP, "GET", `/kartu/${b}`)).body.selesai.jenis).toBe("ditunda");
    // §5.2: the last 'selesai' column cannot be re-typed or removed.
    expect((await call(KEPALA_SMP, "PATCH", `/kolom/${done}`, { kategori: "akan" })).body.error).toBe("kolom_selesai_terakhir");
    // A new card cannot be created in a closing column.
    expect((await call(KEPALA_SMP, "POST", `/kolom/${done}/kartu`, { judul: "x" })).body.error).toBe("kolom_selesai");
  });

  it("§4.3 migration backfill maps menandai_selesai and the default middle column to the right kategori", async () => {
    const seed = await seedRooms();
    // Three columns in the pre-0030 state: kategori still at its 'akan' default, menandai_selesai
    // and nama set to the three cases the backfill must distinguish.
    const cases = [
      { nama: "Kelar", menandai: true, expect: "selesai" },
      { nama: "Sedang dikerjakan", menandai: false, expect: "dikerjakan" },
      { nama: "Catatan lepas", menandai: false, expect: "akan" },
    ];
    const ids = cases.map(() => randomUUID());
    for (const [index, c] of cases.entries()) {
      await pool.query(
        "INSERT INTO kerja_kolom (id, papan_id, nama, urutan, kategori, menandai_selesai, kategori_ditinjau) VALUES ($1, $2, $3, $4, 'akan', $5, false)",
        [ids[index], seed.smpBoard.id, c.nama, 10 + index, c.menandai],
      );
    }
    // Re-run the real migration file (it is written idempotently) so the test breaks if its mapping changes.
    const sql = await readFile(fileURLToPath(new URL("../migrations/0030_kerja_kolom_kategori.sql", import.meta.url)), "utf8");
    await pool.query(sql);
    for (const [index, c] of cases.entries()) {
      const row = (await pool.query<{ kategori: string }>("SELECT kategori FROM kerja_kolom WHERE id = $1", [ids[index]])).rows[0]!;
      expect(row.kategori).toBe(c.expect);
    }
  });

  it("§4.3 review bar: a board with an unreviewed column reports it, and marking clears it", async () => {
    const seed = await seedRooms();
    const first = seed.smpBoard.kolom[0].id;
    // Simulate a column left from the backfill, before the pj has reviewed it.
    await pool.query("UPDATE kerja_kolom SET kategori_ditinjau = false WHERE id = $1", [first]);
    expect((await call(KEPALA_SMP, "GET", `/papan/${seed.smpBoard.id}`)).body.kategoriPerluTinjau).toBe(true);
    // Only the pj can mark the board reviewed.
    expect((await call(WAKASEK, "POST", `/papan/${seed.smpBoard.id}/kolom-ditinjau`)).status).toBe(403);
    expect((await call(KEPALA_SMP, "POST", `/papan/${seed.smpBoard.id}/kolom-ditinjau`)).status).toBe(200);
    expect((await call(KEPALA_SMP, "GET", `/papan/${seed.smpBoard.id}`)).body.kategoriPerluTinjau).toBe(false);
  });

  it("only assigns people who are pj or anggota of the room", async () => {
    const seed = await seedRooms();
    const todo = seed.smpBoard.kolom[0].id;
    expect((await call(KEPALA_SMP, "POST", `/kolom/${todo}/kartu`, { judul: "x", orang: [KEUANGAN] })).body.error).toBe("orang_bukan_anggota");
    expect((await call(KEPALA_SMP, "POST", `/kolom/${todo}/kartu`, { judul: "x", orang: [KABID] })).body.error).toBe("orang_bukan_anggota");
  });

  it("keeps order with fractional positions and rebalances after repeated inserts at one spot", async () => {
    const seed = await seedRooms();
    const todo = seed.smpBoard.kolom[0].id;
    const first = await card(KEPALA_SMP, todo, { judul: "pertama" });
    const last = await card(KEPALA_SMP, todo, { judul: "terakhir" });
    const inserted: string[] = [];
    for (let index = 0; index < 60; index += 1) {
      const id = await card(KEPALA_SMP, todo, { judul: `sisip ${index}` });
      // Always just after "pertama": the gap halves each time until a rebalance.
      expect((await call(KEPALA_SMP, "POST", `/kartu/${id}/pindah`, { kolom_id: todo, indeks: 1 })).status).toBe(200);
      inserted.unshift(id);
    }
    const board = (await call(KEPALA_SMP, "GET", `/papan/${seed.smpBoard.id}`)).body;
    const order = board.kolom[0].kartu.map((k: { id: string }) => k.id);
    expect(order).toEqual([first, ...inserted, last]);
    const positions = board.kolom[0].kartu.map((k: { posisi: string }) => Number(k.posisi));
    expect(Math.max(...positions)).toBeLessThan(1024 * 100);
  });

  it("copies only what was chosen and never comments, history, closed state or reminders", async () => {
    const seed = await seedRooms();
    const todo = seed.smpBoard.kolom[0].id;
    await call(KEPALA_SMP, "POST", `/papan/${seed.smpBoard.id}/label`, { nama: "Penting", warna: "merah" });
    const label = (await call(KEPALA_SMP, "GET", `/papan/${seed.smpBoard.id}`)).body.label[0].id;
    const kartu = await card(KEPALA_SMP, todo, { judul: "Laporan bulanan", orang: [TU_SMP], tenggat_pada: "2026-11-11T02:00:00Z" });
    await call(KEPALA_SMP, "PUT", `/kartu/${kartu}/label`, { label: [label] });
    const list = (await call(KEPALA_SMP, "POST", `/kartu/${kartu}/ceklis`, { nama: "Langkah" })).body.id;
    const item = (await call(KEPALA_SMP, "POST", `/ceklis/${list}/butir`, { nama: "Kumpulkan data", orang: [TU_SMP] })).body.id;
    await call(KEPALA_SMP, "PATCH", `/butir/${item}`, { selesai: true });
    await call(KEPALA_SMP, "POST", `/kartu/${kartu}/komentar`, { isi: "Catatan" });
    await upload(KEPALA_SMP, `/kartu/${kartu}/lampiran`, "a.txt", Buffer.from("isi"));
    await call(KEPALA_SMP, "POST", `/kartu/${kartu}/tutup`, { jenis: "tuntas" });
    await kerja.reminders.runOnce(new Date("2026-11-10T03:00:00Z"));

    const plain = (await call(KEPALA_SMP, "POST", `/kartu/${kartu}/salin`, {})).body.id;
    const plainDetail = (await call(KEPALA_SMP, "GET", `/kartu/${plain}`)).body;
    expect(plainDetail).toMatchObject({ label: [], orang: [], ceklis: [], komentar: [], lampiran: [], selesai: null });
    expect(plainDetail.riwayat.map((r: { aksi: string }) => r.aksi)).toEqual(["disalin"]);

    const full = (await call(KEPALA_SMP, "POST", `/kartu/${kartu}/salin`, { label: true, orang: true, ceklis: true, ceklis_isi: true, lampiran: true })).body.id;
    const fullDetail = (await call(KEPALA_SMP, "GET", `/kartu/${full}`)).body;
    expect(fullDetail.label.map((l: { id: string }) => l.id)).toEqual([label]);
    expect(fullDetail.orang.map((o: { id: string }) => o.id)).toEqual([TU_SMP]);
    expect(fullDetail.ceklis[0].butir[0]).toMatchObject({ nama: "Kumpulkan data", selesai: false, orang: [expect.objectContaining({ id: TU_SMP })] });
    expect(fullDetail.lampiran).toHaveLength(1);
    expect(fullDetail.komentar).toEqual([]);
    expect(fullDetail.selesai).toBeNull();
    const reminder = await pool.query("SELECT * FROM kerja_pengingat WHERE kartu_id = $1", [full]);
    expect(reminder.rows[0]).toMatchObject({ tenggat_h1hari_pada: null, tenggat_h1jam_pada: null });
    const download = await call(KEPALA_SMP, "GET", `/lampiran/${fullDetail.lampiran[0].id}`);
    expect(download.raw.body).toBe("isi");
  });

  it("allows replies to comments but not replies to replies, and empties deleted comments", async () => {
    const seed = await seedRooms();
    const kartu = await card(KEPALA_SMP, seed.smpBoard.kolom[0].id, { judul: "Diskusi" });
    const top = (await call(KEPALA_SMP, "POST", `/kartu/${kartu}/komentar`, { isi: "<p>Usul <b>A</b><script>x</script></p>" })).body.id;
    const reply = (await call(WAKASEK, "POST", `/kartu/${kartu}/komentar`, { isi: "Setuju", induk_id: top })).body.id;
    expect((await call(TU_SMP, "POST", `/kartu/${kartu}/komentar`, { isi: "Saya juga", induk_id: reply })).body.error).toBe("balasan_bersarang");
    expect((await call(WAKASEK, "PATCH", `/komentar/${top}`, { isi: "ubah" })).status).toBe(403);
    expect((await call(KEPALA_SMP, "DELETE", `/komentar/${top}`)).status).toBe(200);
    const detail = (await call(TU_SMP, "GET", `/kartu/${kartu}`)).body;
    expect(detail.komentar).toEqual([expect.objectContaining({ id: top, dihapus: true, isi: "", balasan: [expect.objectContaining({ id: reply, isi: "Setuju" })] })]);
    const stored = await pool.query<{ isi: string }>("SELECT isi FROM kerja_komentar WHERE id = $1", [reply]);
    expect(stored.rows[0]!.isi).toBe("Setuju");
  });

  it("notifies mentioned members and new assignees, but never mentions from outside the room", async () => {
    const seed = await seedRooms();
    const kartu = await card(KEPALA_SMP, seed.smpBoard.kolom[0].id, {
      judul: "Persiapan", orang: [TU_SMP],
      uraian: `<p>Mohon <span data-sebut="${WAKASEK}">@Wakasek</span> dan <span data-sebut="${KEUANGAN}">@Keu</span></p>`,
    });
    const tu = (await call(TU_SMP, "GET", "/notifikasi")).body;
    expect(tu.items.map((n: { jenis: string }) => n.jenis)).toEqual(["penugasan"]);
    expect((await call(WAKASEK, "GET", "/notifikasi")).body.items.map((n: { jenis: string; kartuId: string }) => [n.jenis, n.kartuId])).toEqual([["sebutan", kartu]]);
    expect((await call(KEUANGAN, "GET", "/notifikasi")).body.items).toHaveLength(0);
    expect((await call(KEPALA_SMP, "GET", `/kartu/${kartu}`)).body.uraian).not.toContain(KEUANGAN);
    expect((await call(TU_SMP, "POST", "/notifikasi/dibaca")).body.belumDibaca).toBe(0);
  });
});

describe("KERJA-IMPL-001 Tugas Saya and search (§8, §12)", () => {
  it("merges cards and checklist items from both rooms of the shared wakasek, overdue first", async () => {
    const seed = await seedRooms();
    const late = await card(KEPALA_PKBM, seed.pkbmBoard.kolom[0].id, { judul: "PKBM terlambat", orang: [WAKASEK], tenggat_pada: "2026-11-01T02:00:00Z" });
    const soon = await card(KEPALA_SMP, seed.smpBoard.kolom[0].id, { judul: "SMPIT besok", orang: [WAKASEK], tenggat_pada: "2026-11-11T02:00:00Z" });
    const none = await card(KEPALA_SMP, seed.smpBoard.kolom[0].id, { judul: "SMPIT tanpa tenggat", orang: [WAKASEK] });
    const viaItem = await card(KEPALA_SMP, seed.smpBoard.kolom[0].id, { judul: "Lewat butir" });
    const list = (await call(KEPALA_SMP, "POST", `/kartu/${viaItem}/ceklis`, { nama: "Langkah" })).body.id;
    await call(KEPALA_SMP, "POST", `/ceklis/${list}/butir`, { nama: "Bagian wakasek", orang: [WAKASEK], tenggat_pada: "2026-11-15T02:00:00Z" });
    await card(KEPALA_SMP, seed.smpBoard.kolom[0].id, { judul: "Bukan milik wakasek", orang: [TU_SMP] });
    const tasks = (await call(WAKASEK, "GET", "/tugas-saya")).body;
    expect(tasks.items.map((t: { id: string }) => t.id)).toEqual([late, soon, viaItem, none]);
    expect(tasks.items[0].lewatTenggat).toBe(true);
    expect(tasks.items[2]).toMatchObject({ ditugaskanKeSaya: false, butirSaya: [expect.objectContaining({ nama: "Bagian wakasek" })] });
    expect(tasks.ruang).toHaveLength(2);
    expect((await call(WAKASEK, "GET", `/tugas-saya?ruang=${seed.pkbm}`)).body.items.map((t: { id: string }) => t.id)).toEqual([late]);
  });

  it("finds cards by title, description and comment, only inside the room", async () => {
    const seed = await seedRooms();
    const byTitle = await card(KEPALA_SMP, seed.smpBoard.kolom[0].id, { judul: "Akreditasi sekolah" });
    const byText = await card(KEPALA_SMP, seed.smpBoard.kolom[0].id, { judul: "Berkas", uraian: "<p>Siapkan dokumen akreditasi tahap dua</p>" });
    const byComment = await card(KEPALA_SMP, seed.smpBoard.kolom[0].id, { judul: "Rapat" });
    await call(WAKASEK, "POST", `/kartu/${byComment}/komentar`, { isi: "Bahas akreditasi juga" });
    await card(KEPALA_PKBM, seed.pkbmBoard.kolom[0].id, { judul: "Akreditasi PKBM" });
    await card(KEUANGAN, (await call(KEUANGAN, "GET", `/papan/${seed.keuBoard}`)).body.kolom[0].id, { judul: "Akreditasi anggaran" });
    const found = (await call(WAKASEK, "GET", `/ruang/${seed.smp}/cari?q=akreditasi`)).body.items.map((k: { id: string }) => k.id).sort();
    expect(found).toEqual([byTitle, byText, byComment].sort());
    expect((await call(KEUANGAN, "GET", `/ruang/${seed.smp}/cari?q=akreditasi`)).status).toBe(404);
    const archived = await card(KEPALA_SMP, seed.smpBoard.kolom[0].id, { judul: "Akreditasi lama" });
    await call(KEPALA_SMP, "POST", `/kartu/${archived}/arsip`);
    expect((await call(WAKASEK, "GET", `/ruang/${seed.smp}/cari?q=akreditasi`)).body.items).toHaveLength(3);
    expect((await call(WAKASEK, "GET", `/ruang/${seed.smp}/cari?q=akreditasi&arsip=true`)).body.items).toHaveLength(4);
    expect((await call(WAKASEK, "GET", `/ruang/${seed.smp}/arsip`)).body.items.map((k: { id: string }) => k.id)).toEqual([archived]);
  });

  it("§23: searches every room the viewer follows, and never one they do not", async () => {
    const seed = await seedRooms();
    const smp = await card(KEPALA_SMP, seed.smpBoard.kolom[0].id, { judul: "Akreditasi sekolah" });
    const pkbm = await card(KEPALA_PKBM, seed.pkbmBoard.kolom[0].id, { judul: "Akreditasi PKBM" });
    const keuKolom = (await call(KEUANGAN, "GET", `/papan/${seed.keuBoard}`)).body.kolom[0].id;
    const keu = await card(KEUANGAN, keuKolom, { judul: "Akreditasi anggaran" });
    const ids = (body: { items: Array<{ id: string }> }) => body.items.map((item) => item.id).sort();

    // The wakasek follows SMPIT and PKBM; the Keuangan card is not theirs to see.
    const mine = (await call(WAKASEK, "GET", "/cari?q=akreditasi")).body;
    expect(ids(mine)).toEqual([smp, pkbm].sort());
    expect(mine.berikutnya).toBeNull();
    expect(ids((await call(KEUANGAN, "GET", "/cari?q=akreditasi")).body)).toEqual([keu]);
    // A comment in a room they do not follow does not pull its card in either.
    await call(KEUANGAN, "POST", `/kartu/${keu}/komentar`, { isi: "Bahas akreditasi juga" });
    expect(ids((await call(WAKASEK, "GET", "/cari?q=akreditasi")).body)).toEqual([smp, pkbm].sort());
    // One room stays one room, and its filters still work.
    expect(ids((await call(WAKASEK, "GET", `/ruang/${seed.smp}/cari?q=akreditasi`)).body)).toEqual([smp]);
    // §23.1: a peninjau searches what they follow, like anyone else — the Kabid reviews SMPIT only.
    expect(ids((await call(KABID, "GET", "/cari?q=akreditasi")).body)).toEqual([smp]);
    // §23.1: an archived room is still readable, so its cards are still found.
    expect((await call(KEPALA_SMP, "PATCH", `/ruang/${seed.smp}`, { status: "arsip", alasan: "Tutup tahun" })).status).toBe(200);
    expect(ids((await call(WAKASEK, "GET", "/cari?q=akreditasi")).body)).toEqual([smp, pkbm].sort());
  });

  it("§23.2: pages a long result without losing or repeating a card", async () => {
    const seed = await seedRooms();
    const made: string[] = [];
    for (let index = 0; index < 32; index += 1) {
      made.push(await card(KEPALA_SMP, seed.smpBoard.kolom[0].id, { judul: `Paginasi ${index}` }));
    }
    const first = (await call(WAKASEK, "GET", "/cari?q=paginasi")).body;
    expect(first.items).toHaveLength(30);
    expect(first.berikutnya).toBeTruthy();
    // Editing a card between the pages must not shift page two or repeat a row. The edited card
    // itself climbs to the top of the "last updated" order, above the cursor, so it is not shown
    // again on page two — it is at the head of a fresh search, which is where a reader expects it.
    await call(KEPALA_SMP, "PATCH", `/kartu/${made[0]}`, { judul: "Paginasi disunting" });
    const second = (await call(WAKASEK, "GET", `/cari?q=paginasi&kursor=${encodeURIComponent(String(first.berikutnya))}`)).body;
    expect(second.berikutnya).toBeNull();
    const seen = [...first.items, ...second.items].map((item: { id: string }) => item.id);
    expect(new Set(seen).size).toBe(seen.length);
    // Every card nobody touched is seen exactly once; only the edited one may be missing.
    expect(made.slice(1).filter((id) => !seen.includes(id))).toEqual([]);
    expect(seen).toHaveLength(31);
    // And it really did climb to the top rather than vanish.
    expect((await call(WAKASEK, "GET", "/cari?q=paginasi")).body.items[0].id).toBe(made[0]);
    // A cursor we never issued restarts paging instead of failing or leaking — including one
    // shaped like ours whose time cannot exist, which used to reach Postgres and become a 503.
    const uuid = "11111111-1111-4111-8111-111111111111";
    for (const bogus of ["bukan-kursor", `2026-12-10T99:99:99.000000Z|${uuid}`, `2026-13-45T00:00:00.000000Z|${uuid}`, `2026-12-10T00:00:00Z|${uuid}`]) {
      const restart = await call(WAKASEK, "GET", `/cari?q=paginasi&kursor=${encodeURIComponent(bogus)}`);
      expect(restart.status).toBe(200);
      expect(restart.body.items).toHaveLength(30);
    }
  });

  it("§11: the cross-room switch is a real gate, and the screen is told", async () => {
    const seed = await seedRooms();
    await card(KEPALA_SMP, seed.smpBoard.kolom[0].id, { judul: "Akreditasi sekolah" });
    expect((await call(WAKASEK, "GET", "/cari/lingkup")).body).toEqual({ lintas: true });
    activeConfig.cariLintasAktif = false;
    expect((await call(WAKASEK, "GET", "/cari/lingkup")).body).toEqual({ lintas: false });
    const refused = await call(WAKASEK, "GET", "/cari?q=akreditasi");
    expect(refused.status).toBe(409);
    expect(refused.body.error).toBe("cari_lintas_mati");
    // Searching one room keeps working while the switch is off.
    const one = await call(WAKASEK, "GET", `/ruang/${seed.smp}/cari?q=akreditasi`);
    expect(one.status).toBe(200);
    expect(one.body.items).toHaveLength(1);
  });
});

describe("KERJA-IMPL-001 reminders (§6.4)", () => {
  it("sends each marker exactly once, skips done and archived cards, and re-arms when the deadline moves", async () => {
    const seed = await seedRooms();
    const todo = seed.smpBoard.kolom[0].id;
    const kartu = await card(KEPALA_SMP, todo, { judul: "Kirim laporan", orang: [TU_SMP, WAKASEK], tenggat_pada: "2026-11-11T02:00:00Z" });
    const done = await card(KEPALA_SMP, todo, { judul: "Sudah", orang: [TU_SMP], tenggat_pada: "2026-11-11T02:00:00Z" });
    await call(KEPALA_SMP, "POST", `/kartu/${done}/tutup`, { jenis: "batal" });
    const archived = await card(KEPALA_SMP, todo, { judul: "Arsip", orang: [TU_SMP], tenggat_pada: "2026-11-11T02:00:00Z" });
    await call(KEPALA_SMP, "POST", `/kartu/${archived}/arsip`);
    const count = async () => Number((await pool.query<{ c: string }>("SELECT count(*) AS c FROM kerja_notifikasi WHERE jenis LIKE 'tenggat%'")).rows[0]!.c);

    expect(await kerja.reminders.runOnce(new Date("2026-11-10T01:00:00Z"))).toBe(0);
    // H−1 hari reached: two assignees, once.
    expect(await kerja.reminders.runOnce(new Date("2026-11-10T03:00:00Z"))).toBe(2);
    await Promise.all([kerja.reminders.runOnce(new Date("2026-11-10T03:01:00Z")), kerja.reminders.runOnce(new Date("2026-11-10T03:01:00Z"))]);
    expect(await count()).toBe(2);
    // H−1 jam reached.
    expect(await kerja.reminders.runOnce(new Date("2026-11-11T01:30:00Z"))).toBe(2);
    expect(await kerja.reminders.runOnce(new Date("2026-11-11T01:31:00Z"))).toBe(0);
    expect(await count()).toBe(4);
    // Moving the deadline clears only the deadline markers.
    await call(KEPALA_SMP, "PATCH", `/kartu/${kartu}`, { tenggat_pada: "2026-11-20T02:00:00Z" });
    expect((await pool.query("SELECT tenggat_h1hari_pada, tenggat_h1jam_pada FROM kerja_pengingat WHERE kartu_id = $1", [kartu])).rows[0]).toEqual({ tenggat_h1hari_pada: null, tenggat_h1jam_pada: null });
    // A card already inside its last hour gets only the H−1 jam reminder.
    expect(await kerja.reminders.runOnce(new Date("2026-11-20T01:30:00Z"))).toBe(2);
    expect(await kerja.reminders.runOnce(new Date("2026-11-20T01:40:00Z"))).toBe(0);
    const kinds = await pool.query<{ jenis: string }>("SELECT jenis FROM kerja_notifikasi WHERE kartu_id = $1 AND person_id = $2 ORDER BY dibuat_pada", [kartu, TU_SMP]);
    expect(kinds.rows.map((r) => r.jenis)).toEqual(["penugasan", "tenggat_h1hari", "tenggat_h1jam", "tenggat_h1jam"]);
  });
});

describe("KERJA-IMPL-001 attachments (§9)", () => {
  it("rejects oversize, disguised and over-quota uploads and low disk, and stores keys, not names", async () => {
    const seed = await seedRooms();
    const kartu = await card(KEPALA_SMP, seed.smpBoard.kolom[0].id, { judul: "Berkas" });
    expect((await upload(KEPALA_SMP, `/kartu/${kartu}/lampiran`, "besar.txt", Buffer.alloc(65 * 1024, "a"))).body.error).toBe("lampiran_terlalu_besar");
    expect((await upload(KEPALA_SMP, `/kartu/${kartu}/lampiran`, "surat.pdf", Buffer.from([0x4d, 0x5a, 0x90, 0, 3, 0, 0, 0]))).body.error).toBe("jenis_berkas_ditolak");
    for (let index = 0; index < 3; index += 1) {
      expect((await upload(KEPALA_SMP, `/ruang/${seed.smp}/lampiran`, `bagian${index}.txt`, Buffer.alloc(30 * 1024, "b"))).status).toBe(201);
    }
    expect((await upload(KEPALA_SMP, `/kartu/${kartu}/lampiran`, "lebih.txt", Buffer.alloc(30 * 1024, "c"))).body.error).toBe("kuota_ruang_habis");
    freeBytes = 1024;
    expect((await upload(KEPALA_SMP, `/kartu/${kartu}/lampiran`, "kecil.txt", Buffer.from("x"))).body.error).toBe("disk_hampir_penuh");
    const files = await readdir(join(mediaRoot, seed.smp));
    expect(files.every((name) => /^[0-9a-f-]{36}$/.test(name))).toBe(true);
    expect(files).toHaveLength(3);
    const room = (await call(TU_SMP, "GET", `/ruang/${seed.smp}/berkas`)).body;
    expect(room.kuota).toEqual({ terpakai: 90 * 1024, batas: 100 * 1024 });
  });

  it("serves files only to members, deletes softly, and purges the file later", async () => {
    const seed = await seedRooms();
    const kartu = await card(KEPALA_SMP, seed.smpBoard.kolom[0].id, { judul: "Berkas" });
    const file = (await upload(TU_SMP, `/kartu/${kartu}/lampiran`, "Rapor Mei.pdf", Buffer.from("%PDF-1.7\nhalo"))).body;
    const ok = await call(KABID, "GET", `/lampiran/${file.id}`);
    expect(ok.status).toBe(200);
    expect(ok.raw.headers["content-disposition"]).toContain("inline");
    expect(ok.raw.headers["content-security-policy"]).toContain("sandbox");
    expect((await call(KEPALA_PKBM, "GET", `/lampiran/${file.id}`)).status).toBe(404);
    expect((await call(WAKASEK, "DELETE", `/lampiran/${file.id}`)).status).toBe(403);
    expect((await call(TU_SMP, "DELETE", `/lampiran/${file.id}`)).status).toBe(200);
    expect((await call(KEPALA_SMP, "GET", `/lampiran/${file.id}`)).status).toBe(404);
    expect(await readdir(join(mediaRoot, seed.smp))).toHaveLength(1);
    await pool.query("UPDATE kerja_lampiran SET dihapus_pada = now() - interval '31 days' WHERE id = $1", [file.id]);
    expect(await kerja.attachments.purgeDeleted()).toBe(1);
    expect(await readdir(join(mediaRoot, seed.smp))).toHaveLength(0);
  });
});

describe("KERJA-IMPL-001 review follow-ups", () => {
  it("answers 404, not a database error, to a malformed room id", async () => {
    await seedRooms();
    expect((await call(KEPALA_SMP, "PATCH", "/ruang/bukan-uuid", { nama: "x" })).status).toBe(404);
    expect((await call(KEPALA_SMP, "GET", "/ruang/bukan-uuid")).status).toBe(404);
  });

  it("frees the quota of attachments whose checklist item or checklist is deleted", async () => {
    const seed = await seedRooms();
    const kartu = await card(KEPALA_SMP, seed.smpBoard.kolom[0].id, { judul: "Butir berlampiran" });
    const list = (await call(KEPALA_SMP, "POST", `/kartu/${kartu}/ceklis`, { nama: "Langkah" })).body.id;
    const item = (await call(KEPALA_SMP, "POST", `/ceklis/${list}/butir`, { nama: "Foto" })).body.id;
    const other = (await call(KEPALA_SMP, "POST", `/ceklis/${list}/butir`, { nama: "Scan" })).body.id;
    expect((await upload(KEPALA_SMP, `/butir/${item}/lampiran`, "a.txt", Buffer.alloc(10 * 1024, "a"))).status).toBe(201);
    expect((await upload(KEPALA_SMP, `/butir/${other}/lampiran`, "b.txt", Buffer.alloc(20 * 1024, "b"))).status).toBe(201);
    const used = async () => (await call(KEPALA_SMP, "GET", `/ruang/${seed.smp}/berkas`)).body.kuota.terpakai;
    expect(await used()).toBe(30 * 1024);
    await call(KEPALA_SMP, "DELETE", `/butir/${item}`);
    await call(KEPALA_SMP, "DELETE", `/ceklis/${list}`);
    // A deleted file holds its quota until it has left the disk, so upload-and-delete cannot fill the disk.
    expect(await used()).toBe(30 * 1024);
    expect(await pool.query("SELECT 1 FROM kerja_lampiran WHERE dihapus = false AND pemilik_jenis = 'ceklis_item'")).toMatchObject({ rowCount: 0 });
    await pool.query("UPDATE kerja_lampiran SET dihapus_pada = now() - interval '2 days' WHERE dihapus");
    expect(await kerja.attachments.purgeDeleted()).toBe(2);
    expect(await used()).toBe(0);
  });

  it("audits an admin rename, keeps archived cards read-only, and drops other boards' labels on move", async () => {
    const seed = await seedRooms();
    const before = await auditCount();
    await kerja.rooms.adminUpdate("operator:test", seed.smp, { nama: "SMPIT", alasan: "Nama pendek" });
    expect(await auditCount()).toBe(before + 1);

    const kartu = await card(KEPALA_SMP, seed.smpBoard.kolom[0].id, { judul: "Arsip" });
    const comment = (await call(KEPALA_SMP, "POST", `/kartu/${kartu}/komentar`, { isi: "Catatan" })).body.id;
    const list = (await call(KEPALA_SMP, "POST", `/kartu/${kartu}/ceklis`, { nama: "L" })).body.id;
    const item = (await call(KEPALA_SMP, "POST", `/ceklis/${list}/butir`, { nama: "B" })).body.id;
    const file = (await upload(KEPALA_SMP, `/butir/${item}/lampiran`, "a.txt", Buffer.from("isi"))).body.id;
    await call(KEPALA_SMP, "POST", `/kartu/${kartu}/arsip`);
    expect((await call(KEPALA_SMP, "DELETE", `/komentar/${comment}`)).body.error).toBe("kartu_diarsipkan");
    expect((await call(KEPALA_SMP, "DELETE", `/lampiran/${file}`)).body.error).toBe("kartu_diarsipkan");

    await call(KEPALA_SMP, "POST", `/papan/${seed.smpBoard.id}/label`, { nama: "Penting", warna: "merah" });
    const label = (await call(KEPALA_SMP, "GET", `/papan/${seed.smpBoard.id}`)).body.label[0].id;
    const moving = await card(KEPALA_SMP, seed.smpBoard.kolom[0].id, { judul: "Pindah papan" });
    await call(KEPALA_SMP, "PUT", `/kartu/${moving}/label`, { label: [label] });
    const other = (await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/papan`, { nama: "Kalender" })).body;
    expect((await call(KEPALA_SMP, "POST", `/kartu/${moving}/pindah`, { kolom_id: other.kolom[0].id, indeks: 0 })).status).toBe(200);
    expect((await call(KEPALA_SMP, "GET", `/kartu/${moving}`)).body.label).toEqual([]);
  });

  it("raises a rejected proposal again when the reason changes", async () => {
    const seed = await seedRooms();
    directoryState.people[TU_SMP] = ["TU SMPIT", U_PKBM];
    await kerja.rooms.compareWithDirectory();
    const first = (await call(KEPALA_SMP, "GET", `/ruang/${seed.smp}/usulan`)).body.items as Array<{ id: string; alasan: string }>;
    await call(KEPALA_SMP, "POST", `/usulan/${first[0]!.id}/tolak`, { alasan: "Masih membantu SMPIT" });
    await kerja.rooms.compareWithDirectory();
    expect((await call(KEPALA_SMP, "GET", `/ruang/${seed.smp}/usulan`)).body.items).toHaveLength(0);
    directoryState.inactive.add(TU_SMP);
    kerja.directory.invalidate();
    await kerja.rooms.compareWithDirectory();
    const again = (await call(KEPALA_SMP, "GET", `/ruang/${seed.smp}/usulan`)).body.items as Array<{ alasan: string }>;
    expect(again.map((p) => p.alasan)).toEqual(["Tidak lagi aktif di Organization Directory."]);
  });
});

describe("KERJA-IMPL-002 aksi massal (§8, §9, §10, §14)", () => {
  it("§14 nomor 3: assigns, labels, moves, closes and archives many cards in one step, with history", async () => {
    const seed = await seedRooms();
    const [todo, , done] = seed.smpBoard.kolom.map((k: { id: string }) => k.id);
    const a = await card(KEPALA_SMP, todo, { judul: "Kartu A" });
    const b = await card(KEPALA_SMP, todo, { judul: "Kartu B" });

    // tugaskan: add the wakasek to both cards at once.
    let res = await call(KEPALA_SMP, "POST", "/massal", { tindakan: "tugaskan", kartu: [a, b], orang: [WAKASEK] });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ diubah: 2, dilewati: 0 });
    const cardA = (await call(KEPALA_SMP, "GET", `/kartu/${a}`)).body;
    expect(cardA.orang.map((o: { id: string }) => o.id)).toContain(WAKASEK);
    expect(cardA.riwayat.some((r: { aksi: string }) => r.aksi === "tambah_orang")).toBe(true);

    // beri_label: adds, never replaces. POST /label returns the board, so read the id back from it.
    const withLabel = (await call(KEPALA_SMP, "POST", `/papan/${seed.smpBoard.id}/label`, { nama: "Penting", warna: "merah" })).body;
    const labelId = withLabel.label.find((l: { nama: string }) => l.nama === "Penting").id;
    res = await call(KEPALA_SMP, "POST", "/massal", { tindakan: "beri_label", kartu: [a, b], label: [labelId] });
    expect(res.body).toEqual({ diubah: 2, dilewati: 0 });
    expect((await call(KEPALA_SMP, "GET", `/kartu/${b}`)).body.label.map((l: { id: string }) => l.id)).toContain(labelId);

    // pindahkan into the 'selesai' column closes both as 'tuntas' (§5.1).
    res = await call(KEPALA_SMP, "POST", "/massal", { tindakan: "pindahkan", kartu: [a, b], kolom_id: done });
    expect(res.body).toEqual({ diubah: 2, dilewati: 0 });
    expect((await call(KEPALA_SMP, "GET", `/kartu/${a}`)).body.selesai.jenis).toBe("tuntas");
    expect((await call(KEPALA_SMP, "GET", `/kartu/${b}`)).body.kolom.id).toBe(done);

    // arsipkan both; a second pass over already-archived cards changes nothing.
    res = await call(KEPALA_SMP, "POST", "/massal", { tindakan: "arsipkan", kartu: [a, b] });
    expect(res.body).toEqual({ diubah: 2, dilewati: 0 });
    expect((await call(KEPALA_SMP, "GET", `/kartu/${a}`)).body.arsip).toBe(true);
    expect((await call(KEPALA_SMP, "POST", "/massal", { tindakan: "arsipkan", kartu: [a, b] })).body).toEqual({ diubah: 0, dilewati: 2 });

    // tutup lets a bulk 'ditunda' close an open card.
    const c = await card(KEPALA_SMP, todo, { judul: "Kartu C" });
    res = await call(KEPALA_SMP, "POST", "/massal", { tindakan: "tutup", kartu: [c], jenis: "ditunda" });
    expect(res.body).toEqual({ diubah: 1, dilewati: 0 });
    expect((await call(KEPALA_SMP, "GET", `/kartu/${c}`)).body.selesai.jenis).toBe("ditunda");
  });

  it("§14 nomor 4 / §10 nomor 2: skips cards in another room or shown to a reviewer, reports the count, changes none", async () => {
    const seed = await seedRooms();
    const [smpTodo] = seed.smpBoard.kolom.map((k: { id: string }) => k.id);
    const keuBoard = (await call(KEUANGAN, "GET", `/papan/${seed.keuBoard}`)).body;
    const mine = await card(KEPALA_SMP, smpTodo, { judul: "Punya SMP" });
    const theirs = await card(KEUANGAN, keuBoard.kolom[0].id, { judul: "Punya Keuangan" });

    // The smp pj bulk-archives both; only their own card is theirs to change.
    const res = await call(KEPALA_SMP, "POST", "/massal", { tindakan: "arsipkan", kartu: [mine, theirs] });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ diubah: 1, dilewati: 1 });
    expect((await call(KEPALA_SMP, "GET", `/kartu/${mine}`)).body.arsip).toBe(true);
    expect((await call(KEUANGAN, "GET", `/kartu/${theirs}`)).body.arsip).toBe(false);

    // A reviewer (kabid) can read the room but changes nothing: every card is skipped.
    const fresh = await card(KEPALA_SMP, smpTodo, { judul: "Masih terbuka" });
    const reviewer = await call(KABID, "POST", "/massal", { tindakan: "arsipkan", kartu: [fresh] });
    expect(reviewer.body).toEqual({ diubah: 0, dilewati: 1 });
    expect((await call(KEPALA_SMP, "GET", `/kartu/${fresh}`)).body.arsip).toBe(false);
  });

  it("§11: enforces the bulk limit, and a bad destination fails the whole action", async () => {
    const seed = await seedRooms();
    const [todo] = seed.smpBoard.kolom.map((k: { id: string }) => k.id);
    const tooMany = Array.from({ length: 101 }, () => randomUUID());
    expect((await call(KEPALA_SMP, "POST", "/massal", { tindakan: "arsipkan", kartu: tooMany })).body.error).toBe("terlalu_banyak");
    // A move to a column that does not exist is refused outright; the real card stays put.
    const real = await card(KEPALA_SMP, todo, { judul: "Tetap di tempat" });
    expect((await call(KEPALA_SMP, "POST", "/massal", { tindakan: "pindahkan", kartu: [real], kolom_id: randomUUID() })).status).toBe(404);
    expect((await call(KEPALA_SMP, "GET", `/kartu/${real}`)).body.kolom.id).toBe(todo);
  });
});

describe("KERJA-IMPL-002 cetakan (§6, §9, §12, §14)", () => {
  type Named = { id: string; judul: string };
  const paket = (kolom: string) => ({ nama: "Persiapan gelombang SPMB", jadwal: null, kartu: [{ kolom_id: kolom, judul: "Susun panitia" }] });
  const count = async (table: string) => Number((await pool.query<{ c: string }>(`SELECT count(*) AS c FROM ${table}`)).rows[0]!.c);

  it("§14 nomor 6: a paket tugas run by hand bears every card with its relative dates, people, labels and checklist", async () => {
    const seed = await seedRooms();
    const [todo, doing] = seed.smpBoard.kolom.map((k: { id: string }) => k.id);
    const withLabel = (await call(KEPALA_SMP, "POST", `/papan/${seed.smpBoard.id}/label`, { nama: "SPMB", warna: "biru" })).body;
    const labelId = withLabel.label[0].id as string;
    const created = await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/cetakan`, {
      nama: "Persiapan gelombang SPMB", jadwal: null,
      kartu: [
        {
          kolom_id: todo, judul: "Susun panitia", uraian: "<p>Per jenjang<script>alert(1)</script></p>", tenggat_offset_hari: 0, orang: [WAKASEK], label: [labelId],
          ceklis: [{ nama: "Berkas", butir: [{ nama: "SK panitia", offset_hari: -1 }, { nama: "Jadwal" }] }],
        },
        { kolom_id: doing, judul: "Cetak brosur", mulai_offset_hari: 2, tenggat_offset_hari: 7, orang: [TU_SMP] },
      ],
    });
    expect(created.status).toBe(201);
    const id = created.body.id as string;

    // Every role of the room reads the list; a paket tugas has no "berikutnya".
    const list = (await call(KABID, "GET", `/ruang/${seed.smp}/cetakan`)).body;
    expect(list.items).toEqual([expect.objectContaining({ id, nama: "Persiapan gelombang SPMB", jadwal: null, jumlahKartu: 2, aktif: true, berikutnya: null })]);
    expect(list.batas).toEqual({ kartu: 20, butir: 20 });
    expect(await count("kerja_kartu")).toBe(0);

    // §9: an anggota runs it. `now` is 10 Nov 10.00 WIB, so that is the tanggal jalan.
    const run = await call(WAKASEK, "POST", `/cetakan/${id}/jalankan`);
    expect(run.status).toBe(200);
    expect(run.body).toEqual({ kartuDibuat: 2 });
    const board = (await call(KEPALA_SMP, "GET", `/papan/${seed.smpBoard.id}`)).body;
    const first = board.kolom[0].kartu.find((k: Named) => k.judul === "Susun panitia");
    const second = board.kolom[1].kartu.find((k: Named) => k.judul === "Cetak brosur");
    // Due at 16.00 WIB of the offset day, starting at 08.00 WIB.
    expect(first.tenggatPada).toBe("2026-11-10T09:00:00.000Z");
    expect(first.label.map((l: { id: string }) => l.id)).toEqual([labelId]);
    expect(first.orang.map((o: { id: string }) => o.id)).toEqual([WAKASEK]);
    expect(first.ceklis).toEqual({ selesai: 0, total: 2 });
    expect(second.mulaiPada).toBe("2026-11-12T01:00:00.000Z");
    expect(second.tenggatPada).toBe("2026-11-17T09:00:00.000Z");

    const detail = (await call(KEPALA_SMP, "GET", `/kartu/${first.id}`)).body;
    expect(detail.uraian).toBe("<p>Per jenjang</p>");
    expect(detail.ceklis[0].butir.map((b: { nama: string; tenggatPada: string | null }) => [b.nama, b.tenggatPada]))
      .toEqual([["SK panitia", "2026-11-09T09:00:00.000Z"], ["Jadwal", null]]);
    expect(detail.riwayat.map((r: { aksi: string }) => r.aksi).reverse()).toEqual(["dibuat", "tambah_orang"]);
    expect(detail.dibuatOleh.id).toBe(WAKASEK);

    // The assignee is told; the person who pressed the button is not told about their own card.
    expect((await call(TU_SMP, "GET", "/notifikasi")).body.items).toEqual([expect.objectContaining({ jenis: "penugasan", kartuId: second.id })]);
    expect((await call(WAKASEK, "GET", "/notifikasi")).body.items).toEqual([]);

    const got = (await call(KEPALA_SMP, "GET", `/cetakan/${id}`)).body;
    expect(got.kartu.map((k: Named) => k.judul)).toEqual(["Susun panitia", "Cetak brosur"]);
    expect(got.jalan).toEqual([expect.objectContaining({ periode: null, kartuDibuat: 2, oleh: expect.objectContaining({ id: WAKASEK }) })]);
    expect(got.terakhirJalanPada).not.toBeNull();

    // A paket can be run again for the next wave.
    expect((await call(KEPALA_SMP, "POST", `/cetakan/${id}/jalankan`)).body).toEqual({ kartuDibuat: 2 });
    expect(await count("kerja_kartu")).toBe(4);
  });

  it("§9: only the pj authors a cetakan, a reviewer reads but cannot run, a non-member gets 404, and a switched-off paket does not run", async () => {
    const seed = await seedRooms();
    const todo = seed.smpBoard.kolom[0].id as string;
    expect((await call(WAKASEK, "POST", `/ruang/${seed.smp}/cetakan`, paket(todo))).status).toBe(403);
    const id = (await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/cetakan`, paket(todo))).body.id as string;
    expect((await call(WAKASEK, "PUT", `/cetakan/${id}`, paket(todo))).status).toBe(403);
    expect((await call(WAKASEK, "POST", `/cetakan/${id}/aktif`, { aktif: false })).status).toBe(403);
    expect((await call(KABID, "GET", `/cetakan/${id}`)).status).toBe(200);
    expect((await call(KABID, "POST", `/cetakan/${id}/jalankan`)).status).toBe(403);

    const outsider: Array<["GET" | "POST" | "PUT", string, unknown?]> = [
      ["GET", `/ruang/${seed.smp}/cetakan`], ["GET", `/cetakan/${id}`], ["POST", `/cetakan/${id}/jalankan`], ["PUT", `/cetakan/${id}`, paket(todo)],
      ["POST", `/cetakan/${id}/aktif`, { aktif: false }], ["POST", `/ruang/${seed.smp}/cetakan`, paket(todo)],
      ["POST", `/ruang/${seed.smp}/cetakan/dari-kartu`, { nama: "x", kartu: [randomUUID()] }],
    ];
    for (const [method, url, payload] of outsider) expect((await call(KEUANGAN, method, url, payload)).status, `${method} ${url}`).toBe(404);
    expect((await call(KEPALA_SMP, "GET", `/cetakan/${randomUUID()}`)).status).toBe(404);
    expect((await call(KEPALA_SMP, "GET", "/cetakan/bukan-uuid")).status).toBe(404);

    expect((await call(KEPALA_SMP, "POST", `/cetakan/${id}/aktif`, { aktif: false })).status).toBe(200);
    expect((await call(WAKASEK, "POST", `/cetakan/${id}/jalankan`)).body.error).toBe("cetakan_nonaktif");
    expect(await count("kerja_kartu")).toBe(0);
    expect(await count("kerja_cetakan_jalan")).toBe(0);
  });

  it("§6.2: checks the target column, labels, people and limits against the room", async () => {
    const seed = await seedRooms();
    const [todo, , done] = seed.smpBoard.kolom.map((k: { id: string }) => k.id);
    const pkbmLabel = (await call(KEPALA_PKBM, "POST", `/papan/${seed.pkbmBoard.id}/label`, { nama: "PKBM", warna: "hijau" })).body.label[0].id as string;
    const bad = async (kartu: unknown[]) => (await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/cetakan`, { nama: "x", jadwal: null, kartu })).body.error;
    expect(await bad([{ kolom_id: seed.pkbmBoard.kolom[0].id, judul: "x" }])).toBe("kolom_tidak_sah");
    expect(await bad([{ kolom_id: done, judul: "x" }])).toBe("kolom_selesai");
    expect(await bad([{ kolom_id: todo, judul: "x", orang: [KABID] }])).toBe("orang_bukan_anggota");
    expect(await bad([{ kolom_id: todo, judul: "x", label: [pkbmLabel] }])).toBe("label_tidak_sah");
    expect(await bad([{ kolom_id: todo, judul: "x", mulai_offset_hari: 3, tenggat_offset_hari: 1 }])).toBe("tanggal_tidak_sah");
    expect(await bad(Array.from({ length: 21 }, (_, i) => ({ kolom_id: todo, judul: `Kartu ${i}` })))).toBe("terlalu_banyak");
    const butir = (n: number) => Array.from({ length: n }, (_, i) => ({ nama: `Butir ${i}` }));
    expect(await bad([{ kolom_id: todo, judul: "x", ceklis: [{ nama: "A", butir: butir(11) }, { nama: "B", butir: butir(10) }] }])).toBe("butir_terlalu_banyak");
    expect(await bad([])).toBe("tidak_sah");
    expect(await count("kerja_cetakan")).toBe(0);
    // Exactly at the limits is accepted.
    const full = await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/cetakan`, {
      nama: "Penuh", jadwal: null, kartu: Array.from({ length: 20 }, (_, i) => ({ kolom_id: todo, judul: `Kartu ${i}`, ceklis: i === 0 ? [{ nama: "A", butir: butir(20) }] : [] })),
    });
    expect(full.status).toBe(201);
  });

  it("§14 nomor 5: a monthly tugas berulang is born H−n, exactly once per period, on the last day of a short month", async () => {
    const seed = await seedRooms();
    const todo = seed.smpBoard.kolom[0].id as string;
    // 10 Nov WIB. Tanggal 31, born five days ahead: October's period is dated before `sejak`, so saving bears nothing.
    const id = (await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/cetakan`, {
      nama: "Laporan bulanan", jadwal: { jenis: "bulanan", tanggal: 31 }, lahir_h_minus: 5,
      kartu: [{ kolom_id: todo, judul: "Laporan bulanan unit", tenggat_offset_hari: 0, orang: [TU_SMP] }],
    })).body.id as string;
    const cards = async () => (await pool.query<{ id: string; tenggat_pada: Date; dibuat_oleh: string }>("SELECT id, tenggat_pada, dibuat_oleh FROM kerja_kartu ORDER BY tenggat_pada")).rows;
    expect(await cards()).toEqual([]);
    expect((await call(KEPALA_SMP, "GET", `/cetakan/${id}`)).body.berikutnya).toEqual({ periode: "2026-11-30", lahirPada: "2026-11-25" });

    // 24 Nov WIB: one day too early.
    expect(await kerja.templates.runScheduled(new Date("2026-11-24T03:00:00Z"))).toMatchObject({ kartu: 0, gagal: 0 });
    // 25 Nov WIB is H−5 of 30 Nov (the 31st falls on the 30th). The daily job bears it.
    expect(await kerja.runDaily(new Date("2026-11-24T23:00:00Z"))).toMatchObject({ kartuCetakan: 1 });
    // The daily job again on the same date, and the days after, bear nothing more.
    expect(await kerja.runDaily(new Date("2026-11-24T23:30:00Z"))).toMatchObject({ kartuCetakan: 0 });
    expect(await kerja.templates.runScheduled(new Date("2026-11-27T03:00:00Z"))).toMatchObject({ kartu: 0, gagal: 0 });
    let rows = await cards();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.tenggat_pada.toISOString()).toBe("2026-11-30T09:00:00.000Z");
    expect(rows[0]!.dibuat_oleh).toBe("system:cetakan");
    const born = (await call(KEPALA_SMP, "GET", `/kartu/${rows[0]!.id}`)).body;
    expect(born.dibuatOleh.nama).toBe("Sistem");
    expect(born.orang.map((o: { id: string }) => o.id)).toEqual([TU_SMP]);
    expect((await call(TU_SMP, "GET", "/notifikasi")).body.items).toHaveLength(1);

    // December: November's card is still open, and the new period is born anyway (§6.3).
    expect(await kerja.templates.runScheduled(new Date("2026-12-26T03:00:00Z"))).toMatchObject({ kartu: 1, gagal: 0 });
    // February 2027: the 31st falls on the 28th, not in March.
    expect(await kerja.templates.runScheduled(new Date("2027-02-23T03:00:00Z"))).toMatchObject({ kartu: 1, gagal: 0 });
    rows = await cards();
    expect(rows.map((row) => row.tenggat_pada.toISOString().slice(0, 10))).toEqual(["2026-11-30", "2026-12-31", "2027-02-28"]);

    const got = (await call(KEPALA_SMP, "GET", `/cetakan/${id}`)).body;
    expect(got.jalan.map((j: { periode: string }) => j.periode)).toEqual(["2027-02-28", "2026-12-31", "2026-11-30"]);
    expect(got.jalan[0]).toMatchObject({ kartuDibuat: 1, oleh: { nama: "Sistem" } });
    // A tugas berulang is never run with the button.
    expect((await call(KEPALA_SMP, "POST", `/cetakan/${id}/jalankan`)).body.error).toBe("cetakan_berjadwal");
  });

  it("§6.3: skips an assignee who left without failing, restarts when switched back on, and never runs in an archived or ended room", async () => {
    const seed = await seedRooms();
    const todo = seed.smpBoard.kolom[0].id as string;
    const harian = { nama: "Cek kebersihan", jadwal: { jenis: "harian" }, kartu: [{ kolom_id: todo, judul: "Cek kebersihan kelas", tenggat_offset_hari: 0, orang: [TU_SMP] }] };
    // A daily cetakan saved today is due today: born at once, not at tomorrow's round.
    const id = (await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/cetakan`, harian)).body.id as string;
    const dates = async () => (await pool.query<{ d: string }>(
      "SELECT to_char(tenggat_pada AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD') AS d FROM kerja_kartu WHERE ruang_id = $1 ORDER BY tenggat_pada", [seed.smp],
    )).rows.map((row) => row.d);
    expect(await dates()).toEqual(["2026-11-10"]);
    // Saving it again does not bear the same period twice.
    expect((await call(KEPALA_SMP, "PUT", `/cetakan/${id}`, { ...harian, nama: "Cek kebersihan harian" })).status).toBe(200);
    expect(await dates()).toEqual(["2026-11-10"]);

    // The default assignee leaves the room: the next card is born without them, not refused (§6.2).
    expect((await call(KEPALA_SMP, "DELETE", `/ruang/${seed.smp}/anggota/${TU_SMP}`, { alasan: "Pindah" })).status).toBe(200);
    expect(await kerja.templates.runScheduled(new Date("2026-11-11T03:00:00Z"))).toMatchObject({ kartu: 1, gagal: 0 });
    const orphan = await pool.query(
      "SELECT 1 FROM kerja_kartu_orang o JOIN kerja_kartu k ON k.id = o.kartu_id WHERE k.tenggat_pada = '2026-11-11T09:00:00Z'",
    );
    expect(orphan.rowCount).toBe(0);
    expect((await call(KEPALA_SMP, "GET", `/cetakan/${id}`)).body.kartu[0].orang).toEqual([expect.objectContaining({ id: TU_SMP, anggota: false })]);

    // Switched off: nothing on the 12th. Switched on again on the 14th: the 14th is born, the 12th and 13th are not.
    expect((await call(KEPALA_SMP, "POST", `/cetakan/${id}/aktif`, { aktif: false })).status).toBe(200);
    expect(await kerja.templates.runScheduled(new Date("2026-11-12T03:00:00Z"))).toMatchObject({ kartu: 0, gagal: 0 });
    now = new Date("2026-11-14T03:00:00Z");
    expect((await call(KEPALA_SMP, "POST", `/cetakan/${id}/aktif`, { aktif: true })).status).toBe(200);
    expect(await dates()).toEqual(["2026-11-10", "2026-11-11", "2026-11-14"]);

    // A committee room that ends on the 15th bears on the 14th and 15th, and nothing after its end date.
    const panitia = await kerja.rooms.adminCreate("operator:test", { jenis: "panitia", nama: "Akreditasi", berakhir_pada: "2026-11-15", pj: KEPALA_SMP, alasan: "x" });
    const panitiaBoard = (await call(KEPALA_SMP, "GET", `/papan/${(await call(KEPALA_SMP, "GET", `/ruang/${panitia.id}`)).body.papan[0].id}`)).body;
    expect((await call(KEPALA_SMP, "POST", `/ruang/${panitia.id}/cetakan`, {
      nama: "Rekap harian", jadwal: { jenis: "harian" }, kartu: [{ kolom_id: panitiaBoard.kolom[0].id, judul: "Rekap berkas" }],
    })).status).toBe(201);
    const inPanitia = async () => Number((await pool.query<{ c: string }>("SELECT count(*) AS c FROM kerja_kartu WHERE ruang_id = $1", [panitia.id])).rows[0]!.c);
    expect(await inPanitia()).toBe(1);
    expect(await kerja.templates.runScheduled(new Date("2026-11-15T03:00:00Z"))).toMatchObject({ kartu: 2, gagal: 0 });
    expect(await kerja.templates.runScheduled(new Date("2026-11-16T03:00:00Z"))).toMatchObject({ kartu: 1, gagal: 0 });
    expect(await inPanitia()).toBe(2);

    // An archived room bears nothing at all.
    await pool.query("UPDATE kerja_ruang SET status = 'arsip' WHERE id = $1", [seed.smp]);
    expect(await kerja.templates.runScheduled(new Date("2026-11-17T03:00:00Z"))).toMatchObject({ kartu: 0, gagal: 0 });
    expect((await call(KEPALA_SMP, "GET", `/cetakan/${id}`)).body.berikutnya).toBeNull();
  });

  it("§14 nomor 7: makes a paket tugas from chosen cards, with offsets from the earliest deadline", async () => {
    const seed = await seedRooms();
    const [todo, , done] = seed.smpBoard.kolom.map((k: { id: string }) => k.id);
    const labelId = (await call(KEPALA_SMP, "POST", `/papan/${seed.smpBoard.id}/label`, { nama: "Ujian", warna: "merah" })).body.label[0].id as string;
    const a = await card(KEPALA_SMP, todo, { judul: "Rapat panitia", tenggat_pada: "2026-11-20T09:00:00+07:00", orang: [WAKASEK, TU_SMP] });
    // 23.30 WIB still belongs to the 23rd.
    const b = await card(KEPALA_SMP, todo, { judul: "Sebar undangan", mulai_pada: "2026-11-21T08:00:00+07:00", tenggat_pada: "2026-11-23T23:30:00+07:00" });
    const c = await card(KEPALA_SMP, todo, { judul: "Dokumentasi", mulai_pada: "2026-11-19T08:00:00+07:00" });
    const other = await card(KEPALA_PKBM, seed.pkbmBoard.kolom[0].id, { judul: "Milik PKBM", tenggat_pada: "2026-11-01T09:00:00+07:00" });
    expect((await call(KEPALA_SMP, "PUT", `/kartu/${a}/label`, { label: [labelId] })).status).toBe(200);
    const list = (await call(KEPALA_SMP, "POST", `/kartu/${a}/ceklis`, { nama: "Berkas" })).body.id as string;
    expect((await call(KEPALA_SMP, "POST", `/ceklis/${list}/butir`, { nama: "Undangan", tenggat_pada: "2026-11-19T10:00:00+07:00" })).status).toBe(201);
    expect((await call(KEPALA_SMP, "POST", `/ceklis/${list}/butir`, { nama: "Notulen" })).status).toBe(201);
    // The work is done and one assignee has left: the usual moment to turn it into a paket.
    expect((await call(KEPALA_SMP, "POST", `/kartu/${a}/pindah`, { kolom_id: done, indeks: 0 })).status).toBe(200);
    expect((await call(KEPALA_SMP, "DELETE", `/ruang/${seed.smp}/anggota/${TU_SMP}`, { alasan: "Pindah" })).status).toBe(200);

    // §9: authoring a cetakan is the pj's, also through this door.
    expect((await call(WAKASEK, "POST", `/ruang/${seed.smp}/cetakan/dari-kartu`, { nama: "Rapat", kartu: [a] })).status).toBe(403);
    const made = await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/cetakan/dari-kartu`, { nama: "Rapat panitia ujian", kartu: [c, b, a, other, a] });
    expect(made.status).toBe(201);
    // §10 nomor 2: the card of another room is skipped and only counted.
    expect(made.body).toMatchObject({ kartu: 3, dilewati: 1 });

    const got = (await call(KEPALA_SMP, "GET", `/cetakan/${made.body.id}`)).body;
    expect(got.jadwal).toBeNull();
    // The other room's earlier deadline does not move the base: offsets count from 20 Nov.
    expect(got.kartu.map((k: { judul: string; mulaiOffsetHari: number | null; tenggatOffsetHari: number | null }) => [k.judul, k.mulaiOffsetHari, k.tenggatOffsetHari]))
      .toEqual([["Rapat panitia", null, 0], ["Sebar undangan", 1, 3], ["Dokumentasi", null, null]]);
    // The finished card sat in "Selesai"; its copy is born in the first open column.
    expect(got.kartu[0].kolom).toMatchObject({ id: todo, tersedia: true });
    expect(got.kartu[0].orang.map((o: { id: string }) => o.id)).toEqual([WAKASEK]);
    expect(got.kartu[0].label.map((l: { id: string }) => l.id)).toEqual([labelId]);
    expect(got.kartu[0].ceklis).toEqual([{ nama: "Berkas", butir: [{ nama: "Undangan", offsetHari: -1 }, { nama: "Notulen", offsetHari: null }] }]);

    // The source cards are untouched, and running the paket bears three new open cards.
    expect((await call(KEPALA_SMP, "GET", `/kartu/${a}`)).body.selesai.jenis).toBe("tuntas");
    expect((await call(KEPALA_SMP, "POST", `/cetakan/${made.body.id}/jalankan`)).body).toEqual({ kartuDibuat: 3 });
    const board = (await call(KEPALA_SMP, "GET", `/papan/${seed.smpBoard.id}`)).body;
    expect(board.kolom[0].kartu.filter((k: Named & { selesaiJenis: string | null }) => k.judul === "Rapat panitia" && k.selesaiJenis === null)).toHaveLength(1);
    expect((await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/cetakan/dari-kartu`, { nama: "x", kartu: [other] })).body.error).toBe("tidak_ada_kartu");
  });

  it("replaces the content on edit, and bears into the first open column when the target column is gone", async () => {
    const seed = await seedRooms();
    const todo = seed.smpBoard.kolom[0].id as string;
    const withColumn = (await call(KEPALA_SMP, "POST", `/papan/${seed.smpBoard.id}/kolom`, { nama: "Menunggu tanda tangan", kategori: "dikerjakan" })).body;
    const extra = withColumn.kolom.find((k: { nama: string }) => k.nama === "Menunggu tanda tangan").id as string;
    const id = (await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/cetakan`, paket(todo))).body.id as string;
    expect((await call(KEPALA_SMP, "PUT", `/cetakan/${id}`, {
      nama: "Serah terima jabatan", jadwal: null,
      kartu: [{ kolom_id: extra, judul: "Berita acara", ceklis: [{ nama: "Lampiran", butir: [{ nama: "Daftar aset" }] }] }, { kolom_id: todo, judul: "Serah kunci" }],
    })).status).toBe(200);
    let got = (await call(KEPALA_SMP, "GET", `/cetakan/${id}`)).body;
    expect(got.nama).toBe("Serah terima jabatan");
    expect(got.kartu.map((k: Named) => k.judul)).toEqual(["Berita acara", "Serah kunci"]);
    expect(await count("kerja_cetakan_kartu")).toBe(2);
    expect(await count("kerja_cetakan_ceklis")).toBe(1);

    expect((await call(KEPALA_SMP, "DELETE", `/kolom/${extra}`)).status).toBe(200);
    got = (await call(KEPALA_SMP, "GET", `/cetakan/${id}`)).body;
    expect(got.kartu[0].kolom).toMatchObject({ id: extra, tersedia: false });
    expect((await call(KEPALA_SMP, "POST", `/cetakan/${id}/jalankan`)).body).toEqual({ kartuDibuat: 2 });
    const board = (await call(KEPALA_SMP, "GET", `/papan/${seed.smpBoard.id}`)).body;
    expect(board.kolom[0].kartu.map((k: Named) => k.judul)).toEqual(["Berita acara", "Serah kunci"]);
  });

  it("§6.3: caps how early a card is born below the schedule's interval", async () => {
    const seed = await seedRooms();
    const todo = seed.smpBoard.kolom[0].id as string;
    const body = (jadwal: unknown, n: number) => ({ nama: "Rutin", jadwal, lahir_h_minus: n, kartu: [{ kolom_id: todo, judul: "Rutin" }] });
    const save = (jadwal: unknown, n: number) => call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/cetakan`, body(jadwal, n));
    expect((await save({ jenis: "harian" }, 1)).body.error).toBe("lahir_terlalu_awal");
    expect((await save({ jenis: "mingguan", hari: 1 }, 7)).body.error).toBe("lahir_terlalu_awal");
    expect((await save({ jenis: "bulanan", tanggal: 15 }, 28)).body.error).toBe("lahir_terlalu_awal");
    expect(await count("kerja_cetakan")).toBe(0);
    // Exactly at the cap: 15 Nov is born at once (H−27 has passed), and only that period.
    const ok = await save({ jenis: "bulanan", tanggal: 15 }, 27);
    expect(ok.status).toBe(201);
    expect(await count("kerja_kartu")).toBe(1);
    expect((await call(KEPALA_SMP, "PUT", `/cetakan/${ok.body.id}`, body({ jenis: "harian" }, 3))).body.error).toBe("lahir_terlalu_awal");
    // A paket tugas has no schedule, so the number is ignored and stored as 0.
    expect((await save(null, 45)).status).toBe(201);
  });

  it("§6.3: a room that reopens does not bear the periods that passed while it was archived", async () => {
    const seed = await seedRooms();
    const todo = seed.smpBoard.kolom[0].id as string;
    const id = (await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/cetakan`, {
      nama: "Laporan tengah bulan", jadwal: { jenis: "bulanan", tanggal: 15 }, kartu: [{ kolom_id: todo, judul: "Laporan tengah bulan", tenggat_offset_hari: 0 }],
    })).body.id as string;
    await pool.query("UPDATE kerja_ruang SET status = 'arsip' WHERE id = $1", [seed.smp]);
    expect(await kerja.templates.runScheduled(new Date("2026-11-16T03:00:00Z"))).toMatchObject({ kartu: 0, gagal: 0 });

    // Reopened on 10 Dec: the 15 Nov period passed in the archive and stays unborn.
    now = new Date("2026-12-10T03:00:00Z");
    await kerja.rooms.adminUpdate("operator:test", seed.smp, { status: "aktif", alasan: "Dipakai lagi" });
    expect(await kerja.templates.runScheduled(now)).toMatchObject({ kartu: 0, gagal: 0 });
    expect((await call(KEPALA_SMP, "GET", `/cetakan/${id}`)).body.berikutnya).toEqual({ periode: "2026-12-15", lahirPada: "2026-12-15" });
    expect(await kerja.templates.runScheduled(new Date("2026-12-15T03:00:00Z"))).toMatchObject({ kartu: 1, gagal: 0 });
    const born = await pool.query<{ tenggat_pada: Date }>("SELECT tenggat_pada FROM kerja_kartu");
    expect(born.rows.map((row) => row.tenggat_pada.toISOString())).toEqual(["2026-12-15T09:00:00.000Z"]);
  });

  it("§6.3: a run that cannot place a card bears nothing and consumes no period; later rounds bear it once", async () => {
    const seed = await seedRooms();
    const todo = seed.smpBoard.kolom[0].id as string;
    const harian = (await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/cetakan`, {
      nama: "Cek harian", jadwal: { jenis: "harian" }, kartu: [{ kolom_id: todo, judul: "Cek harian", tenggat_offset_hari: 0 }],
    })).body.id as string;
    const manual = (await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/cetakan`, paket(todo))).body.id as string;
    expect(await count("kerja_kartu")).toBe(1);

    // The board loses every open column.
    await pool.query("UPDATE kerja_kolom SET dihapus = true WHERE papan_id = $1 AND kategori IN ('akan', 'dikerjakan')", [seed.smpBoard.id]);
    const tomorrow = new Date("2026-11-11T03:00:00Z");
    expect(await kerja.templates.runScheduled(tomorrow)).toEqual({ kartu: 0, gagal: 1, galat: [{ cetakanId: harian, kode: "kolom_selesai" }] });
    expect((await call(KEPALA_SMP, "POST", `/cetakan/${manual}/jalankan`)).body.error).toBe("kolom_selesai");
    expect(await count("kerja_kartu")).toBe(1);
    expect(await count("kerja_cetakan_jalan")).toBe(1);

    // An open column is back: two rounds at the same moment bear the missed period exactly once.
    await pool.query("UPDATE kerja_kolom SET dihapus = false WHERE id = $1", [todo]);
    const rounds = await Promise.all([kerja.templates.runScheduled(tomorrow), kerja.templates.runScheduled(tomorrow)]);
    expect(rounds.map((round) => round.kartu).sort()).toEqual([0, 1]);
    expect(rounds.every((round) => round.gagal === 0)).toBe(true);
    expect(await count("kerja_kartu")).toBe(2);
    expect(await count("kerja_cetakan_jalan")).toBe(2);
    // Nothing left to do: the next round stops at the cheap check.
    expect(await kerja.templates.runScheduled(tomorrow)).toEqual({ kartu: 0, gagal: 0, galat: [] });
  });
});

describe("KERJA-IMPL-005 paket tugas berperan (ADR-0016 D3, D4)", () => {
  type Born = { judul: string; tenggat: string | null; orang: string[] };
  const born = async (ruangId: string): Promise<Born[]> => (await pool.query<Born>(
    `SELECT k.judul, to_char(k.tenggat_pada AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI') AS tenggat,
            COALESCE((SELECT array_agg(o.person_id ORDER BY o.person_id) FROM kerja_kartu_orang o WHERE o.kartu_id = k.id), '{}') AS orang
     FROM kerja_kartu k WHERE k.ruang_id = $1 ORDER BY k.judul`,
    [ruangId],
  )).rows;
  const history = async (judul: string) => (await pool.query<{ aksi: string; baru: Record<string, unknown> }>(
    "SELECT r.aksi, r.baru FROM kerja_riwayat r JOIN kerja_kartu k ON k.id = r.kartu_id WHERE k.judul = $1 ORDER BY r.id",
    [judul],
  )).rows;

  it("resolves seats, the subject and the subject's manager, counts offsets from the chosen anchor, and gives an unresolvable card to the person who ran it", async () => {
    const seed = await seedRooms();
    const todo = seed.smpBoard.kolom[0].id as string;
    const created = await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/cetakan`, {
      nama: "Serah terima jabatan", jadwal: null,
      kartu: [
        { kolom_id: todo, judul: "A Siapkan berkas", tenggat_offset_hari: -3, penugasan: { jenis: "POSITION", ref: P_TU } },
        { kolom_id: todo, judul: "B Tanda tangan atasan", tenggat_offset_hari: 1, penugasan: { jenis: "SUBJECT_MANAGER" } },
        { kolom_id: todo, judul: "C Kas PKBM", tenggat_offset_hari: 7, penugasan: { jenis: "POSITION", ref: P_PKBM_KOSONG } },
        { kolom_id: todo, judul: "D Laporan ke bidang", penugasan: { jenis: "UNIT", ref: U_BIDANG } },
        { kolom_id: todo, judul: "E Isi formulir", tenggat_offset_hari: 0, penugasan: { jenis: "SUBJECT" } },
        { kolom_id: todo, judul: "F Tanpa siapa pun" },
      ],
    });
    expect(created.status).toBe(201);
    const id = created.body.id as string;

    const got = (await call(KABID, "GET", `/cetakan/${id}`)).body;
    expect(got.kartu.map((k: { penugasan: unknown }) => k.penugasan)).toEqual([
      expect.objectContaining({ jenis: "POSITION", ref: P_TU, nama: "Staf Tata Usaha SMPIT", tersedia: true }),
      expect.objectContaining({ jenis: "SUBJECT_MANAGER", nama: "Atasan langsung orang yang bersangkutan" }),
      expect.objectContaining({ jenis: "POSITION", nama: "Bendahara PKBM" }),
      expect.objectContaining({ jenis: "UNIT", nama: "Bidang Pendidikan" }),
      expect.objectContaining({ jenis: "SUBJECT" }),
      null,
    ]);

    // §4: the anggota runs it for an activity on 1 Dec, about TU SMPIT.
    const run = await call(WAKASEK, "POST", `/cetakan/${id}/jalankan`, { tanggal_acuan: "2026-12-01", subjek: TU_SMP });
    expect(run.status).toBe(200);
    expect(run.body).toEqual({ kartuDibuat: 6 });
    expect(await born(seed.smp)).toEqual([
      { judul: "A Siapkan berkas", tenggat: "2026-11-28 16:00", orang: [TU_SMP] },
      // TU's seat reports to the Kepala SMPIT seat.
      { judul: "B Tanda tangan atasan", tenggat: "2026-12-02 16:00", orang: [KEPALA_SMP] },
      // Vacant seat → the owner of the run.
      { judul: "C Kas PKBM", tenggat: "2026-12-08 16:00", orang: [WAKASEK] },
      // The Bidang's leader is only a reviewer of this room → not eligible → the owner.
      { judul: "D Laporan ke bidang", tenggat: null, orang: [WAKASEK] },
      { judul: "E Isi formulir", tenggat: "2026-12-01 16:00", orang: [TU_SMP] },
      // A card that named nobody stays unassigned, as authored.
      { judul: "F Tanpa siapa pun", tenggat: null, orang: [] },
    ]);
    expect((await history("C Kas PKBM")).find((row) => row.aksi === "tambah_orang")?.baru)
      .toEqual({ person_id: WAKASEK, pemilik: true, alasan: "POSITION_VACANT" });
    expect((await history("D Laporan ke bidang")).find((row) => row.aksi === "tambah_orang")?.baru)
      .toEqual({ person_id: WAKASEK, pemilik: true, alasan: "NOT_ELIGIBLE" });
    expect((await history("A Siapkan berkas")).find((row) => row.aksi === "tambah_orang")?.baru).toEqual({ person_id: TU_SMP, penugasan: "POSITION" });

    const after = (await call(KEPALA_SMP, "GET", `/cetakan/${id}`)).body;
    expect(after.jalan[0]).toEqual(expect.objectContaining({ tanggalAcuan: "2026-12-01", subjek: expect.objectContaining({ id: TU_SMP }) }));

    // Without a body the anchor is today, as before KERJA-IMPL-005, and subject rules fall back.
    await pool.query("TRUNCATE kerja_kartu, kerja_kartu_orang, kerja_riwayat, kerja_pengingat, kerja_notifikasi CASCADE");
    expect((await call(KEPALA_SMP, "POST", `/cetakan/${id}/jalankan`)).status).toBe(200);
    const plain = await born(seed.smp);
    expect(plain.find((row) => row.judul === "E Isi formulir")).toEqual({ judul: "E Isi formulir", tenggat: "2026-11-10 16:00", orang: [KEPALA_SMP] });
    expect((await history("E Isi formulir")).find((row) => row.aksi === "tambah_orang")?.baru)
      .toEqual({ person_id: KEPALA_SMP, pemilik: true, alasan: "NO_SUBJECT" });
  });

  it("refuses an anchor too far away, a subject outside the room, and a seat the Directory does not know; the picker is the pj's", async () => {
    const seed = await seedRooms();
    const todo = seed.smpBoard.kolom[0].id as string;
    const unknownSeat = await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/cetakan`, {
      nama: "Salah", jadwal: null, kartu: [{ kolom_id: todo, judul: "X", penugasan: { jenis: "POSITION", ref: seat(99) } }],
    });
    expect(unknownSeat.status).toBe(400);
    expect(unknownSeat.body.error).toBe("penugasan_tidak_sah");
    const badShape = await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/cetakan`, {
      nama: "Salah", jadwal: null, kartu: [{ kolom_id: todo, judul: "X", penugasan: { jenis: "SUBJECT", ref: P_TU } }],
    });
    expect(badShape.status).toBe(400);

    const id = (await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/cetakan`, {
      nama: "Rapat", jadwal: null, kartu: [{ kolom_id: todo, judul: "Undangan", penugasan: { jenis: "SUBJECT" } }],
    })).body.id as string;
    const far = await call(KEPALA_SMP, "POST", `/cetakan/${id}/jalankan`, { tanggal_acuan: "2028-01-01" });
    expect([far.status, far.body.error]).toEqual([400, "tanggal_acuan_tidak_sah"]);
    const notADay = await call(KEPALA_SMP, "POST", `/cetakan/${id}/jalankan`, { tanggal_acuan: "2026-02-30" });
    expect([notADay.status, notADay.body.error]).toEqual([400, "tanggal_acuan_tidak_sah"]);
    const outsider = await call(KEPALA_SMP, "POST", `/cetakan/${id}/jalankan`, { subjek: KEUANGAN });
    expect([outsider.status, outsider.body.error]).toEqual([400, "subjek_bukan_anggota"]);
    expect(Number((await pool.query<{ c: string }>("SELECT count(*) AS c FROM kerja_kartu")).rows[0]!.c)).toBe(0);

    const options = await call(KEPALA_SMP, "GET", `/ruang/${seed.smp}/peran-organisasi?q=smpit`);
    expect(options.status).toBe(200);
    expect(options.body.jabatan.map((item: { id: string }) => item.id)).toEqual([P_KEPALA_SMP, P_TU]);
    expect(options.body.unit).toEqual([{ id: U_SMPIT, nama: "SMPIT Tahfizh Sabilul Qur'an" }]);
    expect((await call(WAKASEK, "GET", `/ruang/${seed.smp}/peran-organisasi`)).status).toBe(403);
  });

  it("an unattended scheduled run has no owner: a card whose seat is empty is born without anyone and says why", async () => {
    const seed = await seedRooms();
    const todo = seed.smpBoard.kolom[0].id as string;
    const created = await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/cetakan`, {
      nama: "Laporan kas", jadwal: { jenis: "harian" }, kartu: [{ kolom_id: todo, judul: "Kas harian", tenggat_offset_hari: 0, penugasan: { jenis: "POSITION", ref: P_PKBM_KOSONG } }],
    });
    expect(created.status).toBe(201);
    expect(await born(seed.smp)).toEqual([{ judul: "Kas harian", tenggat: "2026-11-10 16:00", orang: [] }]);
    expect((await history("Kas harian"))[0]).toEqual({ aksi: "dibuat", baru: expect.objectContaining({ tanpa_penanggung_jawab: "POSITION_VACANT" }) });
    expect((await pool.query<{ tanggal_acuan: string }>("SELECT to_char(tanggal_acuan, 'YYYY-MM-DD') AS tanggal_acuan FROM kerja_cetakan_jalan")).rows)
      .toEqual([{ tanggal_acuan: "2026-11-10" }]);
    // §5: the pj finds it on the yatim list, with the reason.
    const yatim = await call(KEPALA_SMP, "GET", `/ruang/${seed.smp}/yatim`);
    expect(yatim.status).toBe(200);
    expect(yatim.body.items).toEqual([expect.objectContaining({ judul: "Kas harian", orang: null, alasan: "POSITION_VACANT" })]);
  });

  it("a tugas berulang refuses the subject rules: it is about no one", async () => {
    const seed = await seedRooms();
    const todo = seed.smpBoard.kolom[0].id as string;
    for (const jenis of ["SUBJECT", "SUBJECT_MANAGER"]) {
      const refused = await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/cetakan`, {
        nama: "Harian", jadwal: { jenis: "harian" }, kartu: [{ kolom_id: todo, judul: "X", penugasan: { jenis } }],
      });
      expect([refused.status, refused.body.error], jenis).toEqual([400, "penugasan_tidak_sah"]);
    }
    const id = (await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/cetakan`, {
      nama: "Pegawai baru", jadwal: null, kartu: [{ kolom_id: todo, judul: "Kenalan", penugasan: { jenis: "SUBJECT_MANAGER" } }],
    })).body.id as string;
    const toSchedule = await call(KEPALA_SMP, "PUT", `/cetakan/${id}`, {
      nama: "Pegawai baru", jadwal: { jenis: "harian" }, kartu: [{ kolom_id: todo, judul: "Kenalan", penugasan: { jenis: "SUBJECT_MANAGER" } }],
    });
    expect([toSchedule.status, toSchedule.body.error]).toEqual([400, "penugasan_tidak_sah"]);
    expect(Number((await pool.query<{ c: string }>("SELECT count(*) AS c FROM kerja_cetakan")).rows[0]!.c)).toBe(1);
  });

  it("fails closed without the Directory: a seat rule is not saved, run or picked (503), and a scheduled period is retried, not lost", async () => {
    const seed = await seedRooms();
    const todo = seed.smpBoard.kolom[0].id as string;
    const paket = (await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/cetakan`, {
      nama: "Serah terima", jadwal: null, kartu: [{ kolom_id: todo, judul: "Berkas", penugasan: { jenis: "POSITION", ref: P_TU } }],
    })).body.id as string;
    expect((await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/cetakan`, {
      nama: "Kas", jadwal: { jenis: "harian" }, kartu: [{ kolom_id: todo, judul: "Kas harian", tenggat_offset_hari: 0, penugasan: { jenis: "POSITION", ref: P_TU } }],
    })).status).toBe(201);
    const cards = async () => Number((await pool.query<{ c: string }>("SELECT count(*) AS c FROM kerja_kartu")).rows[0]!.c);
    expect(await cards()).toBe(1);

    directoryDown = true;
    now = new Date(now.getTime() + 60_000); // past the 30-second Directory cache
    const save = await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/cetakan`, {
      nama: "Lagi", jadwal: null, kartu: [{ kolom_id: todo, judul: "Y", penugasan: { jenis: "UNIT", ref: U_SMPIT } }],
    });
    expect([save.status, save.body.error]).toEqual([503, "directory_belum_tersedia"]);
    expect((await call(KEPALA_SMP, "POST", `/cetakan/${paket}/jalankan`, {})).status).toBe(503);
    expect((await call(KEPALA_SMP, "GET", `/ruang/${seed.smp}/peran-organisasi?q=tu`)).status).toBe(503);
    // The editor cannot open either, so no rule is dropped as if its seat were gone.
    expect((await call(KEPALA_SMP, "GET", `/cetakan/${paket}`)).status).toBe(503);
    expect(await kerja.templates.runScheduled(new Date("2026-11-11T03:00:00Z"))).toMatchObject({ kartu: 0, gagal: 1, galat: [expect.objectContaining({ kode: "directory_belum_tersedia" })] });
    expect(await cards()).toBe(1);

    directoryDown = false;
    expect(await kerja.templates.runScheduled(new Date("2026-11-11T03:00:00Z"))).toMatchObject({ kartu: 1, gagal: 0 });
    expect((await pool.query<{ p: string }>("SELECT to_char(tanggal_acuan, 'YYYY-MM-DD') AS p FROM kerja_cetakan_jalan ORDER BY tanggal_acuan")).rows.map((row) => row.p))
      .toEqual(["2026-11-10", "2026-11-11"]);
  });

  it("only pj and anggota run a paket, only the pj picks a seat, and named people who all left hand the card to the person who ran it", async () => {
    const seed = await seedRooms();
    const todo = seed.smpBoard.kolom[0].id as string;
    const id = (await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/cetakan`, {
      nama: "Rapat", jadwal: null, kartu: [{ kolom_id: todo, judul: "Notulen", orang: [TU_SMP] }],
    })).body.id as string;
    expect((await call(KABID, "POST", `/cetakan/${id}/jalankan`, {})).status).toBe(403);
    expect((await call(KEUANGAN, "POST", `/cetakan/${id}/jalankan`, {})).status).toBe(404);
    expect((await call(KEUANGAN, "GET", `/ruang/${seed.smp}/peran-organisasi`)).status).toBe(404);
    expect((await call(KABID, "GET", `/ruang/${seed.smp}/peran-organisasi`)).status).toBe(403);

    expect((await call(KEPALA_SMP, "DELETE", `/ruang/${seed.smp}/anggota/${TU_SMP}`, { alasan: "Mutasi" })).status).toBe(200);
    expect((await call(WAKASEK, "POST", `/cetakan/${id}/jalankan`, {})).status).toBe(200);
    expect(await born(seed.smp)).toEqual([{ judul: "Notulen", tenggat: null, orang: [WAKASEK] }]);
    expect((await history("Notulen")).find((row) => row.aksi === "tambah_orang")?.baru)
      .toEqual({ person_id: WAKASEK, pemilik: true, alasan: "NOT_ELIGIBLE" });
  });
});

describe("KERJA-IMPL-002 pengumuman dan penanda terbaca (§19, §9, §10, §14)", () => {
  type Item = { id: string; isi: string; dibaca: number; dibacaSaya: boolean; penulis: { id: string; nama: string } };
  const count = async (table: string) => Number((await pool.query<{ c: string }>(`SELECT count(*) AS c FROM ${table}`)).rows[0]!.c);
  const post = async (who: string, ruang: string, isi: string) => (await call(who, "POST", `/ruang/${ruang}/pengumuman`, { isi })).body.id as string;

  it("§14 nomor 13: only the pj writes, every role reads, a non-member gets 404, and pasted HTML is cleaned", async () => {
    const seed = await seedRooms();
    const dirty = `<p onclick="x()" style="color:red">Rapat <strong>Senin</strong><script>alert(1)</script></p><img src=x onerror=alert(1)><a href="javascript:alert(1)">tautan</a>`;
    expect((await call(WAKASEK, "POST", `/ruang/${seed.smp}/pengumuman`, { isi: dirty })).status).toBe(403);
    expect((await call(KABID, "POST", `/ruang/${seed.smp}/pengumuman`, { isi: dirty })).status).toBe(403);
    expect((await call(KEUANGAN, "POST", `/ruang/${seed.smp}/pengumuman`, { isi: dirty })).status).toBe(404);
    const created = await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/pengumuman`, { isi: dirty });
    expect(created.status).toBe(201);

    for (const reader of [KEPALA_SMP, WAKASEK, KABID]) {
      const list = (await call(reader, "GET", `/ruang/${seed.smp}/pengumuman`)).body;
      expect(list.items).toHaveLength(1);
      expect(list.items[0].isi).toBe("<p>Rapat <strong>Senin</strong></p>tautan");
      expect(list.items[0].penulis).toMatchObject({ id: KEPALA_SMP, nama: "Kepala SMPIT" });
      expect(list.anggota).toBe(4);
    }
    const stored = (await pool.query<{ isi: string; isi_teks: string; kirim_wa: boolean }>("SELECT isi, isi_teks, kirim_wa FROM kerja_pengumuman")).rows[0]!;
    expect(stored.isi).not.toMatch(/script|onclick|onerror|javascript/i);
    expect(stored.isi_teks).toContain("Rapat Senin");
    expect(stored.kirim_wa).toBe(false);

    expect((await call(KEUANGAN, "GET", `/ruang/${seed.smp}/pengumuman`)).status).toBe(404);
    expect((await call(KEUANGAN, "GET", `/pengumuman/${created.body.id}/terbaca`)).status).toBe(404);
    expect((await call(KEPALA_SMP, "GET", `/pengumuman/${randomUUID()}/terbaca`)).status).toBe(404);
    expect((await call(KEPALA_SMP, "GET", "/pengumuman/bukan-uuid/terbaca")).status).toBe(404);

    // Nothing but markup is not a pengumuman. `kirim_wa` was refused until §7 was built; now it is
    // the writer's switch, so the strictness that used to catch it is checked with a field we have
    // never had.
    expect((await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/pengumuman`, { isi: "<p> <br></p><script>x</script>" })).body.error).toBe("pengumuman_kosong");
    expect((await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/pengumuman`, { isi: "Halo", mendesak: true })).status).toBe(400);
    expect((await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/pengumuman`, { isi: "Halo", kirim_wa: "ya" })).status).toBe(400);
    expect((await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/pengumuman`, { isi: "Halo" }, { origin: "https://lain.example" })).status).toBe(403);
    expect(await count("kerja_pengumuman")).toBe(1);
  });

  it("§14 nomor 14: marks a pengumuman read once per reader, counts what is new, and lists who has and has not read", async () => {
    const seed = await seedRooms();
    const id = await post(KEPALA_SMP, seed.smp, "<p>Libur semester mulai 20 Desember</p>");
    const mine = async (who: string) => ((await call(who, "GET", "/ruang")).body.items as Array<{ id: string; pengumumanBaru: number }>).find((room) => room.id === seed.smp)!.pengumumanBaru;

    // The writer has read it; everyone else sees it as new, in the room list, the room and the board.
    expect(await mine(KEPALA_SMP)).toBe(0);
    expect(await mine(WAKASEK)).toBe(1);
    expect((await call(WAKASEK, "GET", `/ruang/${seed.smp}`)).body.pengumumanBaru).toBe(1);
    expect((await call(WAKASEK, "GET", `/papan/${seed.smpBoard.id}`)).body.ruang.pengumumanBaru).toBe(1);
    const before = ((await call(WAKASEK, "GET", `/ruang/${seed.smp}/pengumuman`)).body.items as Item[])[0]!;
    expect(before).toMatchObject({ dibaca: 1, dibacaSaya: false });
    // Reading the list is a GET and marks nothing.
    expect(await mine(WAKASEK)).toBe(1);

    expect((await call(WAKASEK, "POST", "/pengumuman/terbaca", { ids: [id] })).body).toEqual({ ditandai: 1 });
    const first = (await pool.query<{ pada: Date }>("SELECT pada FROM kerja_terbaca WHERE jenis_objek = 'pengumuman' AND person_id = $1", [WAKASEK])).rows[0]!.pada;
    expect((await call(WAKASEK, "POST", "/pengumuman/terbaca", { ids: [id, id] })).body).toEqual({ ditandai: 0 });
    expect((await pool.query<{ pada: Date }>("SELECT pada FROM kerja_terbaca WHERE jenis_objek = 'pengumuman' AND person_id = $1", [WAKASEK])).rows[0]!.pada).toEqual(first);
    expect(await mine(WAKASEK)).toBe(0);
    expect((await call(KABID, "POST", "/pengumuman/terbaca", { ids: [id] })).body).toEqual({ ditandai: 1 });

    const after = ((await call(TU_SMP, "GET", `/ruang/${seed.smp}/pengumuman`)).body.items as Item[])[0]!;
    expect(after).toMatchObject({ dibaca: 3, dibacaSaya: false });
    const readers = (await call(TU_SMP, "GET", `/pengumuman/${id}/terbaca`)).body;
    expect(readers.sudah.map((row: { id: string }) => row.id)).toEqual([KEPALA_SMP, WAKASEK, KABID]);
    expect(readers.sudah[2]).toMatchObject({ nama: "Kepala Bidang", peran: "peninjau" });
    expect(readers.belum.map((row: { id: string }) => row.id)).toEqual([TU_SMP]);

    // A reader who leaves the room is no longer listed or counted.
    expect((await call(KEPALA_SMP, "DELETE", `/ruang/${seed.smp}/anggota/${WAKASEK}`, { alasan: "Pindah tugas" })).status).toBe(200);
    const left = (await call(TU_SMP, "GET", `/ruang/${seed.smp}/pengumuman`)).body;
    expect(left.anggota).toBe(3);
    expect(left.items[0].dibaca).toBe(2);
    expect((await call(TU_SMP, "GET", `/pengumuman/${id}/terbaca`)).body.sudah.map((row: { id: string }) => row.id)).toEqual([KEPALA_SMP, KABID]);

    expect((await call(TU_SMP, "POST", "/pengumuman/terbaca", { ids: [] })).status).toBe(400);
    expect((await call(TU_SMP, "POST", "/pengumuman/terbaca", { ids: Array.from({ length: 51 }, () => randomUUID()) })).status).toBe(400);
  });

  it("§10: marking read never reaches another room, and an archived room is frozen", async () => {
    const seed = await seedRooms();
    const smp = await post(KEPALA_SMP, seed.smp, "Untuk SMPIT");
    const keu = await post(KEUANGAN, seed.keu, "Untuk Keuangan");
    // One of the ids is another room's and one is nothing: both are skipped without a word.
    expect((await call(WAKASEK, "POST", "/pengumuman/terbaca", { ids: [smp, keu, randomUUID()] })).body).toEqual({ ditandai: 1 });
    expect((await pool.query("SELECT 1 FROM kerja_terbaca WHERE objek_id = $1 AND person_id = $2", [keu, WAKASEK])).rowCount).toBe(0);
    expect((await call(KEUANGAN, "GET", `/pengumuman/${keu}/terbaca`)).body.sudah).toHaveLength(1);

    expect((await call(KEPALA_SMP, "PATCH", `/ruang/${seed.smp}`, { status: "arsip", alasan: "Tutup tahun" })).status).toBe(200);
    expect((await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/pengumuman`, { isi: "Terlambat" })).body.error).toBe("ruang_diarsipkan");
    expect((await call(TU_SMP, "GET", `/ruang/${seed.smp}/pengumuman`)).body.items).toHaveLength(1);
    expect((await call(TU_SMP, "POST", "/pengumuman/terbaca", { ids: [smp] })).body).toEqual({ ditandai: 0 });
    const rooms = (await call(TU_SMP, "GET", "/ruang")).body.items as Array<{ id: string; pengumumanBaru: number }>;
    expect(rooms.find((room) => room.id === seed.smp)!.pengumumanBaru).toBe(0);
    expect((await call(TU_SMP, "GET", `/ruang/${seed.smp}`)).body.pengumumanBaru).toBe(0);
  });

  it("§19.1: pages newest first by twenty, and counts as new only what the first page shows", async () => {
    const seed = await seedRooms();
    const start = Date.parse("2026-11-01T00:00:00Z");
    for (let n = 1; n <= 23; n += 1) {
      await pool.query(
        "INSERT INTO kerja_pengumuman (id, ruang_id, penulis, isi, isi_teks, dibuat_pada) VALUES ($1, $2, $3, $4, $4, $5)",
        [randomUUID(), seed.smp, KEPALA_SMP, `Pengumuman ${n}`, new Date(start + n * 60_000)],
      );
    }
    const other = await post(KEUANGAN, seed.keu, "Bukan ruang ini");
    const first = (await call(WAKASEK, "GET", `/ruang/${seed.smp}/pengumuman`)).body;
    expect(first.items.map((item: Item) => item.isi)).toEqual(Array.from({ length: 20 }, (_, index) => `Pengumuman ${23 - index}`));
    expect(first.berikutnya).toBe(first.items[19].id);
    const second = (await call(WAKASEK, "GET", `/ruang/${seed.smp}/pengumuman?sebelum=${first.berikutnya}`)).body;
    expect(second.items.map((item: Item) => item.isi)).toEqual(["Pengumuman 3", "Pengumuman 2", "Pengumuman 1"]);
    expect(second.berikutnya).toBeNull();
    // A cursor from another room returns nothing instead of that room's rows.
    expect((await call(WAKASEK, "GET", `/ruang/${seed.smp}/pengumuman?sebelum=${other}`)).body.items).toEqual([]);
    expect((await call(WAKASEK, "GET", `/ruang/${seed.smp}/pengumuman?sebelum=bukan-uuid`)).status).toBe(400);

    expect((await call(WAKASEK, "GET", `/ruang/${seed.smp}`)).body.pengumumanBaru).toBe(20);
    expect((await call(WAKASEK, "POST", "/pengumuman/terbaca", { ids: first.items.map((item: Item) => item.id) })).body).toEqual({ ditandai: 20 });
    expect((await call(WAKASEK, "GET", `/ruang/${seed.smp}`)).body.pengumumanBaru).toBe(0);
  });

  it("review: a removed member loses the pengumuman, and gets the old marker back on return", async () => {
    const seed = await seedRooms();
    const id = await post(KEPALA_SMP, seed.smp, "Rapat Senin");
    expect((await call(WAKASEK, "POST", "/pengumuman/terbaca", { ids: [id] })).body).toEqual({ ditandai: 1 });
    const first = (await call(KABID, "GET", `/pengumuman/${id}/terbaca`)).body.sudah.find((row: { id: string }) => row.id === WAKASEK).pada as string;
    const newer = await post(KEPALA_SMP, seed.smp, "Ralat: rapat Selasa");

    expect((await call(KEPALA_SMP, "DELETE", `/ruang/${seed.smp}/anggota/${WAKASEK}`, { alasan: "Pindah tugas" })).status).toBe(200);
    expect((await call(WAKASEK, "GET", `/ruang/${seed.smp}/pengumuman`)).status).toBe(404);
    expect((await call(WAKASEK, "GET", `/pengumuman/${id}/terbaca`)).status).toBe(404);
    expect((await call(WAKASEK, "POST", "/pengumuman/terbaca", { ids: [newer] })).body).toEqual({ ditandai: 0 });
    expect((await call(WAKASEK, "POST", `/ruang/${seed.smp}/pengumuman`, { isi: "x" })).status).toBe(404);

    expect((await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/anggota`, { person_id: WAKASEK, peran: "peninjau", alasan: "Kembali" })).status).toBe(201);
    const back = (await call(WAKASEK, "GET", `/pengumuman/${id}/terbaca`)).body;
    expect(back.sudah.find((row: { id: string }) => row.id === WAKASEK)).toMatchObject({ peran: "peninjau", pada: first });
    expect((await call(WAKASEK, "GET", `/ruang/${seed.smp}`)).body.pengumumanBaru).toBe(1);
  });

  it("review: refuses invisible, oversize and malformed input with a 4xx, never a server error", async () => {
    const seed = await seedRooms();
    const write = (isi: string) => call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/pengumuman`, { isi });
    expect((await write("<p>\u200b\u00a0\ufeff</p>")).body.error).toBe("pengumuman_kosong");
    expect((await write("\u0000")).body.error).toBe("pengumuman_kosong");
    // 4,000 quotes are 24,000 characters once escaped.
    expect((await write('"'.repeat(4000))).body.error).toBe("pengumuman_terlalu_panjang");
    expect((await write("x".repeat(20001))).status).toBe(400);
    expect(await count("kerja_pengumuman")).toBe(0);

    // NUL is dropped, not stored and not a 503; a mention of a member is kept, of an outsider is not.
    const kept = await write(`<p>Halo\u0000 <span data-sebut="${WAKASEK}">@Wakasek</span> dan <span data-sebut="${KEUANGAN}">@Keuangan</span></p>`);
    expect(kept.status).toBe(201);
    const isi = (await call(KABID, "GET", `/ruang/${seed.smp}/pengumuman`)).body.items[0].isi as string;
    expect(isi).toContain(`data-sebut="${WAKASEK}"`);
    expect(isi).not.toContain(KEUANGAN);
    expect(isi).not.toContain("\u0000");
    expect(await count("kerja_notifikasi")).toBe(0);

    expect((await call(KABID, "GET", `/pengumuman/${kept.body.id}/terbaca`)).status).toBe(200);
    expect((await call(KABID, "POST", "/pengumuman/terbaca", { ids: ["bukan-uuid"] })).status).toBe(400);
    expect((await call(KABID, "POST", "/pengumuman/terbaca", { ids: [kept.body.id] }, { origin: null })).status).toBe(403);
    expect(await count("kerja_terbaca")).toBe(1);
  });

  it("review: two pengumuman of the same instant page on the id, and an archived room shows no count on its board", async () => {
    const seed = await seedRooms();
    const at = new Date("2026-11-05T02:00:00Z");
    const ids = Array.from({ length: 21 }, () => randomUUID()).sort();
    for (const id of ids) {
      await pool.query("INSERT INTO kerja_pengumuman (id, ruang_id, penulis, isi, isi_teks, dibuat_pada) VALUES ($1, $2, $3, 'Serentak', 'Serentak', $4)", [id, seed.smp, KEPALA_SMP, at]);
    }
    const first = (await call(TU_SMP, "GET", `/ruang/${seed.smp}/pengumuman`)).body;
    const second = (await call(TU_SMP, "GET", `/ruang/${seed.smp}/pengumuman?sebelum=${first.berikutnya}`)).body;
    expect([...first.items, ...second.items].map((item: Item) => item.id)).toEqual([...ids].reverse());
    expect(second.berikutnya).toBeNull();

    expect((await call(TU_SMP, "GET", `/papan/${seed.smpBoard.id}`)).body.ruang.pengumumanBaru).toBe(20);
    expect((await call(KEPALA_SMP, "PATCH", `/ruang/${seed.smp}`, { status: "arsip", alasan: "Tutup tahun" })).status).toBe(200);
    expect((await call(TU_SMP, "GET", `/papan/${seed.smpBoard.id}`)).body.ruang.pengumumanBaru).toBe(0);
  });

  it("§14 nomor 14: opening a card records the reader once and answers with who has opened it", async () => {
    const seed = await seedRooms();
    const kartu = await card(KEPALA_SMP, seed.smpBoard.kolom[0].id, { judul: "Susun jadwal ujian" });
    // Reading the card detail is a GET and records nothing.
    expect((await call(WAKASEK, "GET", `/kartu/${kartu}`)).status).toBe(200);
    expect(await count("kerja_terbaca")).toBe(0);

    expect((await call(WAKASEK, "POST", `/kartu/${kartu}/terbaca`)).body.dibaca.map((row: { id: string }) => row.id)).toEqual([WAKASEK]);
    const again = (await call(WAKASEK, "POST", `/kartu/${kartu}/terbaca`)).body;
    expect(again.dibaca).toHaveLength(1);
    // A reviewer reads, so a reviewer is recorded too.
    const reviewer = (await call(KABID, "POST", `/kartu/${kartu}/terbaca`)).body;
    expect(reviewer.dibaca.map((row: { id: string; nama: string }) => row.nama)).toEqual(["Wakasek Bersama", "Kepala Bidang"]);
    expect(reviewer.dibaca[0].pada).toBe(again.dibaca[0].pada);
    expect(await count("kerja_terbaca")).toBe(2);

    expect((await call(KEUANGAN, "POST", `/kartu/${kartu}/terbaca`)).status).toBe(404);
    expect((await call(WAKASEK, "POST", `/kartu/${randomUUID()}/terbaca`)).status).toBe(404);
    expect((await call(WAKASEK, "POST", `/kartu/${kartu}/terbaca`, undefined, { origin: null })).status).toBe(403);

    // An archived card of an active room is still a card someone opened.
    expect((await call(KEPALA_SMP, "POST", `/kartu/${kartu}/arsip`)).status).toBe(200);
    expect((await call(KEPALA_SMP, "POST", `/kartu/${kartu}/terbaca`)).body.dibaca).toHaveLength(3);
    expect(await count("kerja_terbaca")).toBe(3);

    // Archived room: the readers are still shown, no one is added.
    expect((await call(KEPALA_SMP, "PATCH", `/ruang/${seed.smp}`, { status: "arsip", alasan: "Tutup tahun" })).status).toBe(200);
    expect((await call(TU_SMP, "POST", `/kartu/${kartu}/terbaca`)).body.dibaca).toHaveLength(3);
    expect(await count("kerja_terbaca")).toBe(3);
  });
});

describe("KERJA-IMPL-002 apresiasi (§20, §9, §10 nomor 6, §14 nomor 15)", () => {
  type Apresiasi = { jumlah: number; olehSaya: boolean; bisaSaya: boolean; pemberi: Array<{ id: string; nama: string }> };
  const rows = async () => (await pool.query<{ jenis_objek: string; objek_id: string; pemberi: string; penerima: string; jenis_fitur: string }>(
    "SELECT jenis_objek, objek_id, pemberi, penerima, jenis_fitur FROM kerja_apresiasi ORDER BY jenis_objek, pemberi, penerima",
  )).rows;
  const give = (who: string, jenis: string, id: string) => call(who, "PUT", `/apresiasi/${jenis}/${id}`);
  const take = (who: string, jenis: string, id: string) => call(who, "DELETE", `/apresiasi/${jenis}/${id}`);
  /** One card held by the Wakasek, with a comment and an attachment of the TU, and a pengumuman of the Kepala. */
  const objects = async () => {
    const seed = await seedRooms();
    const kartu = await card(KEPALA_SMP, seed.smpBoard.kolom[0].id, { judul: "Susun jadwal ujian", orang: [WAKASEK] });
    const komentar = (await call(TU_SMP, "POST", `/kartu/${kartu}/komentar`, { isi: "Jadwal sudah saya cetak" })).body.id as string;
    const lampiran = (await upload(TU_SMP, `/kartu/${kartu}/lampiran`, "jadwal.pdf", Buffer.from("%PDF-1.7\njadwal"))).body.id as string;
    const pengumuman = (await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/pengumuman`, { isi: "Ujian mulai Senin" })).body.id as string;
    return { seed, kartu, komentar, lampiran, pengumuman };
  };

  it("§14 nomor 15: gives on a card, a comment, an attachment and a pengumuman, and records who receives it", async () => {
    const { seed, kartu, komentar, lampiran, pengumuman } = await objects();
    const first = await give(KEPALA_SMP, "kartu", kartu);
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ jumlah: 1, olehSaya: true, bisaSaya: true });
    expect(first.body.pemberi).toEqual([{ id: KEPALA_SMP, nama: "Kepala SMPIT", aktif: true }]);
    expect((await give(WAKASEK, "komentar", komentar)).body.jumlah).toBe(1);
    expect((await give(WAKASEK, "lampiran", lampiran)).body.jumlah).toBe(1);
    expect((await give(WAKASEK, "pengumuman", pengumuman)).body.jumlah).toBe(1);
    expect((await give(TU_SMP, "pengumuman", pengumuman)).body).toMatchObject({ jumlah: 2, olehSaya: true });

    expect(await rows()).toEqual([
      { jenis_objek: "kartu", objek_id: kartu, pemberi: KEPALA_SMP, penerima: WAKASEK, jenis_fitur: "papan" },
      { jenis_objek: "komentar", objek_id: komentar, pemberi: WAKASEK, penerima: TU_SMP, jenis_fitur: "papan" },
      { jenis_objek: "lampiran", objek_id: lampiran, pemberi: WAKASEK, penerima: TU_SMP, jenis_fitur: "papan" },
      { jenis_objek: "pengumuman", objek_id: pengumuman, pemberi: TU_SMP, penerima: KEPALA_SMP, jenis_fitur: "pengumuman" },
      { jenis_objek: "pengumuman", objek_id: pengumuman, pemberi: WAKASEK, penerima: KEPALA_SMP, jenis_fitur: "pengumuman" },
    ].sort((a, b) => `${a.jenis_objek}${a.pemberi}`.localeCompare(`${b.jenis_objek}${b.pemberi}`)));

    // Giving again changes nothing; the card and the list carry what was given, for every role.
    expect((await give(KEPALA_SMP, "kartu", kartu)).body.jumlah).toBe(1);
    expect(await rows()).toHaveLength(5);
    const detail = (await call(KABID, "GET", `/kartu/${kartu}`)).body;
    expect(detail.apresiasi).toMatchObject({ jumlah: 1, olehSaya: false, bisaSaya: false });
    expect(detail.apresiasi.pemberi.map((orang: { nama: string }) => orang.nama)).toEqual(["Kepala SMPIT"]);
    expect(detail.komentar[0].apresiasi).toMatchObject({ jumlah: 1, olehSaya: false, bisaSaya: false });
    expect(detail.lampiran[0].apresiasi.jumlah).toBe(1);
    const list = (await call(WAKASEK, "GET", `/ruang/${seed.smp}/pengumuman`)).body.items[0];
    expect(list.apresiasi).toMatchObject({ jumlah: 2, olehSaya: true, bisaSaya: true });
    expect(list.apresiasi.pemberi.map((orang: { id: string }) => orang.id)).toEqual([WAKASEK, TU_SMP]);

    // Taking it back removes only the giver's own, and doing so twice is not an error.
    expect((await take(WAKASEK, "pengumuman", pengumuman)).body).toMatchObject({ jumlah: 1, olehSaya: false, bisaSaya: true });
    expect((await take(WAKASEK, "pengumuman", pengumuman)).status).toBe(200);
    expect(await rows()).toHaveLength(4);
  });

  it("§9, §10 nomor 6: a peninjau cannot give, and an object of another room is a 404 that writes nothing", async () => {
    const { seed, kartu, komentar, lampiran, pengumuman } = await objects();
    const all: Array<[string, string]> = [["kartu", kartu], ["komentar", komentar], ["lampiran", lampiran], ["pengumuman", pengumuman]];
    for (const [jenis, id] of all) {
      // Not a member of the room: the same answer as for an id that does not exist.
      expect((await give(KEUANGAN, jenis, id)).status).toBe(404);
      expect((await take(KEUANGAN, jenis, id)).status).toBe(404);
      expect((await give(KEPALA_SMP, jenis, randomUUID())).status).toBe(404);
      // A member who only reads.
      expect((await give(KABID, jenis, id)).status).toBe(403);
    }
    expect((await give(KEPALA_SMP, "ruang", seed.smp)).status).toBe(404);
    expect((await give(KEPALA_SMP, "kartu", "bukan-uuid")).status).toBe(404);
    expect((await call(KEPALA_SMP, "PUT", `/apresiasi/kartu/${kartu}`, undefined, { origin: null })).status).toBe(403);
    expect((await call(KEPALA_SMP, "PUT", `/apresiasi/kartu/${kartu}`, undefined, { origin: "https://lain.example" })).status).toBe(403);
    expect(await rows()).toEqual([]);

    // A comment that was deleted is gone for apresiasi too.
    expect((await call(TU_SMP, "DELETE", `/komentar/${komentar}`)).status).toBe(200);
    expect((await give(WAKASEK, "komentar", komentar)).status).toBe(404);
    expect((await call(WAKASEK, "GET", `/kartu/${kartu}`)).body.komentar[0].apresiasi).toEqual({ jumlah: 0, olehSaya: false, bisaSaya: false, pemberi: [] });
  });

  it("§20.2: the receivers are the people behind the object, never the giver, and stay as they were", async () => {
    const { seed, kartu, komentar, pengumuman } = await objects();
    // Your own work: nothing to give, and the card says so before the button is pressed.
    expect((await give(WAKASEK, "kartu", kartu)).body.error).toBe("apresiasi_diri_sendiri");
    expect((await give(TU_SMP, "komentar", komentar)).body.error).toBe("apresiasi_diri_sendiri");
    expect((await give(KEPALA_SMP, "pengumuman", pengumuman)).status).toBe(409);
    const own = (await call(WAKASEK, "GET", `/kartu/${kartu}`)).body;
    expect(own.apresiasi.bisaSaya).toBe(false);
    expect(own.komentar[0].apresiasi.bisaSaya).toBe(true);
    expect((await call(TU_SMP, "GET", `/kartu/${kartu}`)).body.komentar[0].apresiasi.bisaSaya).toBe(false);

    // Two penanggung jawab: one of them thanks the other; someone else thanks both.
    expect((await call(KEPALA_SMP, "PUT", `/kartu/${kartu}/orang`, { orang: [WAKASEK, TU_SMP] })).status).toBe(200);
    expect((await give(WAKASEK, "kartu", kartu)).body.jumlah).toBe(1);
    expect((await give(KEPALA_SMP, "kartu", kartu)).body.jumlah).toBe(2);
    const receivers = async (pemberi: string) => (await rows()).filter((row) => row.pemberi === pemberi).map((row) => row.penerima).sort();
    expect(await receivers(WAKASEK)).toEqual([TU_SMP]);
    expect(await receivers(KEPALA_SMP)).toEqual([WAKASEK, TU_SMP].sort());

    // The card changes hands: what was given stays with those it was given to, and giving again adds nothing.
    expect((await call(KEPALA_SMP, "PUT", `/kartu/${kartu}/orang`, { orang: [KEPALA_SMP] })).status).toBe(200);
    expect((await give(KEPALA_SMP, "kartu", kartu)).body).toMatchObject({ jumlah: 2, olehSaya: true, bisaSaya: true });
    expect(await receivers(KEPALA_SMP)).toEqual([WAKASEK, TU_SMP].sort());
    expect(await rows()).toHaveLength(3);

    // A card nobody holds goes to whoever made it; a pengumuman written by no person has no receiver.
    const bebas = await card(TU_SMP, seed.smpBoard.kolom[0].id, { judul: "Rapikan arsip" });
    expect((await give(TU_SMP, "kartu", bebas)).body.error).toBe("apresiasi_diri_sendiri");
    expect((await give(WAKASEK, "kartu", bebas)).status).toBe(200);
    expect((await rows()).find((row) => row.objek_id === bebas)).toMatchObject({ pemberi: WAKASEK, penerima: TU_SMP });
    const sistem = randomUUID();
    await pool.query("INSERT INTO kerja_pengumuman (id, ruang_id, penulis, isi, isi_teks) VALUES ($1, $2, 'cetakan:jadwal', 'Otomatis', 'Otomatis')", [sistem, seed.smp]);
    expect((await give(WAKASEK, "pengumuman", sistem)).body.error).toBe("apresiasi_tanpa_penerima");
    const otomatis = (await call(WAKASEK, "GET", `/ruang/${seed.smp}/pengumuman`)).body.items.find((item: { id: string }) => item.id === sistem);
    expect(otomatis.apresiasi.bisaSaya).toBe(false);
  });

  it("review: replies, checklist and room files carry apresiasi; an archived card still takes one; a deleted file does not", async () => {
    const { seed, kartu, komentar, lampiran } = await objects();
    const balasan = (await call(WAKASEK, "POST", `/kartu/${kartu}/komentar`, { isi: "Terima kasih", induk_id: komentar })).body.id as string;
    const ceklis = (await call(KEPALA_SMP, "POST", `/kartu/${kartu}/ceklis`, { nama: "Persiapan" })).body.id as string;
    const butir = (await call(KEPALA_SMP, "POST", `/ceklis/${ceklis}/butir`, { nama: "Cetak" })).body.id as string;
    const berkasButir = (await upload(TU_SMP, `/butir/${butir}/lampiran`, "cetak.txt", Buffer.from("cetak"))).body.id as string;
    const berkasRuang = (await upload(TU_SMP, `/ruang/${seed.smp}/lampiran`, "sk.txt", Buffer.from("sk"))).body.id as string;

    expect((await give(TU_SMP, "komentar", balasan)).body.jumlah).toBe(1);
    expect((await give(KEPALA_SMP, "lampiran", berkasButir)).body.jumlah).toBe(1);
    expect((await give(KEPALA_SMP, "lampiran", berkasRuang)).body.jumlah).toBe(1);
    // An upper-case id is the same object, and the answer still counts it.
    expect((await give(WAKASEK, "lampiran", berkasRuang.toUpperCase())).body).toMatchObject({ jumlah: 2, olehSaya: true });
    expect((await take(WAKASEK, "lampiran", berkasRuang.toUpperCase())).body).toMatchObject({ jumlah: 1, olehSaya: false });
    expect((await rows()).map((row) => `${row.jenis_objek}:${row.pemberi === TU_SMP ? "TU" : "Kepala"}>${row.penerima === WAKASEK ? "Wakasek" : "TU"}:${row.jenis_fitur}`).sort()).toEqual([
      "komentar:TU>Wakasek:papan", "lampiran:Kepala>TU:berkas", "lampiran:Kepala>TU:papan",
    ]);

    const detail = (await call(WAKASEK, "GET", `/kartu/${kartu}`)).body;
    expect(detail.komentar[0].balasan[0].apresiasi).toMatchObject({ jumlah: 1, olehSaya: false, bisaSaya: false });
    expect(detail.ceklis[0].butir[0].lampiran[0].apresiasi).toMatchObject({ jumlah: 1, bisaSaya: true });
    const berkas = (await call(KABID, "GET", `/ruang/${seed.smp}/berkas`)).body.items[0];
    expect(berkas.apresiasi).toMatchObject({ jumlah: 1, olehSaya: false, bisaSaya: false });
    expect(berkas.apresiasi.pemberi.map((orang: { id: string }) => orang.id)).toEqual([KEPALA_SMP]);

    // §20.3: an archived card of an active room is still a card someone finished.
    expect((await call(KEPALA_SMP, "POST", `/kartu/${kartu}/arsip`)).status).toBe(200);
    expect((await give(KEPALA_SMP, "kartu", kartu)).body).toMatchObject({ jumlah: 1, olehSaya: true });
    expect((await call(KEPALA_SMP, "POST", `/kartu/${kartu}/pulihkan`)).status).toBe(200);

    // A deleted attachment is gone for apresiasi, with the very answer an unknown id gets.
    expect((await give(KEPALA_SMP, "lampiran", lampiran)).status).toBe(200);
    expect((await call(TU_SMP, "DELETE", `/lampiran/${lampiran}`)).status).toBe(200);
    const gone = await give(WAKASEK, "lampiran", lampiran);
    const unknown = await give(WAKASEK, "lampiran", randomUUID());
    const foreign = await give(KEUANGAN, "kartu", kartu);
    expect(gone.status).toBe(404);
    expect(gone.body).toEqual(unknown.body);
    expect(foreign.body).toEqual(unknown.body);
    expect((await take(KEPALA_SMP, "lampiran", lampiran)).status).toBe(404);
  });

  it("review: taking back needs the role giving needs, and a write that changes nothing says why", async () => {
    const { seed, kartu, komentar } = await objects();
    expect((await give(TU_SMP, "kartu", kartu)).status).toBe(200);
    // A giver who became a peninjau reads; a peninjau has nothing to take back either.
    expect((await call(KEPALA_SMP, "PATCH", `/ruang/${seed.smp}/anggota/${TU_SMP}`, { peran: "peninjau", alasan: "Pindah tugas" })).status).toBe(200);
    expect((await take(TU_SMP, "kartu", kartu)).status).toBe(403);
    expect((await take(KABID, "kartu", kartu)).status).toBe(403);
    expect(await rows()).toHaveLength(1);

    // The same giver twice at once: one row per receiver, not two.
    const both = await Promise.all([give(WAKASEK, "komentar", komentar), give(WAKASEK, "komentar", komentar)]);
    expect(both.map((answer) => answer.status)).toEqual([200, 200]);
    expect((await rows()).filter((row) => row.pemberi === WAKASEK)).toHaveLength(1);

    // An archived room answers with its own error, for giving and for taking back.
    const pengumuman = (await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/pengumuman`, { isi: "Tutup buku" })).body.id as string;
    expect((await call(KEPALA_SMP, "PATCH", `/ruang/${seed.smp}`, { status: "arsip", alasan: "Tutup tahun" })).status).toBe(200);
    expect((await take(WAKASEK, "komentar", komentar)).body.error).toBe("ruang_diarsipkan");
    expect((await give(WAKASEK, "pengumuman", pengumuman)).body.error).toBe("ruang_diarsipkan");
  });

  it("§20.3: an archived room is frozen, and a member who left keeps what they gave", async () => {
    const { seed, kartu, pengumuman } = await objects();
    expect((await give(TU_SMP, "kartu", kartu)).status).toBe(200);
    expect((await give(WAKASEK, "pengumuman", pengumuman)).status).toBe(200);

    // The TU leaves the room: the apresiasi stays, with the name, as a comment of theirs would.
    expect((await call(KEPALA_SMP, "DELETE", `/ruang/${seed.smp}/anggota/${TU_SMP}`, { alasan: "Pindah tugas" })).status).toBe(200);
    expect((await take(TU_SMP, "kartu", kartu)).status).toBe(404);
    expect((await call(KEPALA_SMP, "GET", `/kartu/${kartu}`)).body.apresiasi.pemberi.map((orang: { id: string }) => orang.id)).toEqual([TU_SMP]);

    expect((await call(KEPALA_SMP, "PATCH", `/ruang/${seed.smp}`, { status: "arsip", alasan: "Tutup tahun" })).status).toBe(200);
    expect((await give(KEPALA_SMP, "kartu", kartu)).body.error).toBe("ruang_diarsipkan");
    expect((await take(WAKASEK, "pengumuman", pengumuman)).body.error).toBe("ruang_diarsipkan");
    expect(await rows()).toHaveLength(2);
    const frozen = (await call(WAKASEK, "GET", `/ruang/${seed.smp}/pengumuman`)).body.items[0].apresiasi as Apresiasi;
    expect(frozen).toMatchObject({ jumlah: 1, olehSaya: true, bisaSaya: false });
    expect((await call(KEPALA_SMP, "GET", `/kartu/${kartu}`)).body.apresiasi).toMatchObject({ jumlah: 1, bisaSaya: false });
  });
});

describe("KERJA-IMPL-002 tampilan tersimpan (§21, §9, §12, §14 nomor 17)", () => {
  type Tampilan = { id: string; nama: string; penyaring: Record<string, string>; tersedia: boolean };
  const rows = async () => (await pool.query<{ person_id: string; lingkup: string; ruang_id: string | null; nama: string; penyaring: unknown; urutan: number }>(
    "SELECT person_id, lingkup, ruang_id, nama, penyaring, urutan FROM kerja_tampilan ORDER BY person_id, lingkup, urutan",
  )).rows;
  const mine = async (who: string) => (await call(who, "GET", "/tampilan")).body.items as Tampilan[];
  const ofRoom = async (who: string, ruang: string) => (await call(who, "GET", `/ruang/${ruang}/tampilan`)).body.items as Tampilan[];
  const save = (who: string, nama: string, penyaring: unknown) => call(who, "POST", "/tampilan", { nama, penyaring });
  const saveInRoom = (who: string, ruang: string, nama: string, penyaring: unknown) => call(who, "POST", `/ruang/${ruang}/tampilan`, { nama, penyaring });
  const label = async (seed: Awaited<ReturnType<typeof seedRooms>>, nama = "Penting") => {
    const board = (await call(KEPALA_SMP, "POST", `/papan/${seed.smpBoard.id}/label`, { nama, warna: "merah" })).body;
    return (board.label as Array<{ id: string; nama: string }>).find((item) => item.nama === nama)!.id;
  };

  it("§14 nomor 17: keeps the filter, not the result, and gives the same filter back on another device", async () => {
    const seed = await seedRooms();
    const saved = await save(WAKASEK, "  SMPIT belum selesai  ", { ruang: seed.smp });
    expect(saved.status).toBe(201);
    expect(saved.body).toEqual({ id: expect.any(String), nama: "SMPIT belum selesai", penyaring: { ruang: seed.smp, status: "terbuka" }, tersedia: true });
    // Another device is another request of the same person: the server holds the filter.
    expect(await mine(WAKASEK)).toEqual([saved.body]);
    expect((await call(WAKASEK, "GET", "/tampilan")).body.batas).toBe(20);

    // Only the filter is stored: no card id, no card text.
    expect(await rows()).toEqual([
      { person_id: WAKASEK, lingkup: "tugas-saya", ruang_id: null, nama: "SMPIT belum selesai", penyaring: { ruang: seed.smp, status: "terbuka" }, urutan: 0 },
    ]);
    // A card assigned after saving shows when the stored filter is used again.
    const kartu = await card(KEPALA_SMP, seed.smpBoard.kolom[0].id, { judul: "Rapor tengah semester", orang: [WAKASEK] });
    await card(KEPALA_PKBM, seed.pkbmBoard.kolom[0].id, { judul: "Modul paket C", orang: [WAKASEK] });
    const stored = (await mine(WAKASEK))[0]!.penyaring;
    const tugas = (await call(WAKASEK, "GET", `/tugas-saya?${new URLSearchParams(stored).toString()}`)).body.items as Array<{ id: string }>;
    expect(tugas.map((item) => item.id)).toEqual([kartu]);

    // In a room, every role keeps its own (§9), the peninjau too.
    const penting = await label(seed);
    const room = await saveInRoom(KABID, seed.smp, "Tugas Wakasek yang penting", { papan: seed.smpBoard.id, label: penting, orang: WAKASEK });
    expect(room.status).toBe(201);
    expect(room.body).toMatchObject({ penyaring: { papan: seed.smpBoard.id, label: penting, orang: WAKASEK }, tersedia: true });
    expect(await ofRoom(KABID, seed.smp)).toEqual([room.body]);
    expect((await rows()).find((row) => row.person_id === KABID)).toMatchObject({ lingkup: "ruang", ruang_id: seed.smp, urutan: 0 });
    // Uppercase ids are stored lowercase, so the web can compare them with the ids it lists.
    const upper = await saveInRoom(KABID, seed.smp, "Papan saja", { papan: seed.smpBoard.id.toUpperCase() });
    expect(upper.body.penyaring).toEqual({ papan: seed.smpBoard.id });
  });

  it("§12: a tampilan is seen, changed, ordered and deleted only by its owner", async () => {
    const seed = await seedRooms();
    const own = (await save(WAKASEK, "Semua tugas", { status: "semua" })).body as Tampilan;
    const inRoom = (await saveInRoom(WAKASEK, seed.smp, "Papan utama", { papan: seed.smpBoard.id })).body as Tampilan;
    const before = await rows();

    // A colleague of the same room sees none of it and cannot reach it by id.
    expect(await mine(TU_SMP)).toEqual([]);
    expect(await ofRoom(TU_SMP, seed.smp)).toEqual([]);
    const unknown = await call(TU_SMP, "PATCH", `/tampilan/${randomUUID()}`, { nama: "x" });
    expect(unknown.status).toBe(404);
    for (const id of [own.id, inRoom.id]) {
      const patched = await call(TU_SMP, "PATCH", `/tampilan/${id}`, { nama: "Punya saya" });
      expect([patched.status, patched.body]).toEqual([404, unknown.body]);
      const removed = await call(TU_SMP, "DELETE", `/tampilan/${id}`);
      expect([removed.status, removed.body]).toEqual([404, unknown.body]);
    }
    expect((await call(TU_SMP, "DELETE", "/tampilan/bukan-uuid")).status).toBe(404);
    // Ordering someone else's id answers exactly like ordering an id that does not exist.
    const strangerOrder = await call(TU_SMP, "PUT", "/tampilan/urutan", { ids: [own.id] });
    expect(strangerOrder.status).toBe(409);
    expect(strangerOrder.body).toEqual((await call(TU_SMP, "PUT", "/tampilan/urutan", { ids: [randomUUID()] })).body);
    expect((await call(TU_SMP, "PUT", `/ruang/${seed.smp}/tampilan/urutan`, { ids: [inRoom.id] })).body.error).toBe("tampilan_berubah");

    // Someone outside the room learns nothing: the same 404 as a room that does not exist.
    const noRoom = await call(KEUANGAN, "GET", `/ruang/${randomUUID()}/tampilan`);
    expect(noRoom.status).toBe(404);
    for (const response of [
      await call(KEUANGAN, "GET", `/ruang/${seed.smp}/tampilan`),
      await saveInRoom(KEUANGAN, seed.smp, "Intip", { papan: seed.smpBoard.id }),
      await call(KEUANGAN, "PUT", `/ruang/${seed.smp}/tampilan/urutan`, { ids: [inRoom.id] }),
    ]) expect([response.status, response.body]).toEqual([404, noRoom.body]);

    // Writes come from the Kerja page, on every path.
    expect((await call(WAKASEK, "POST", "/tampilan", { nama: "Tanpa origin", penyaring: {} }, { origin: null })).body.error).toBe("origin_forbidden");
    expect((await call(WAKASEK, "DELETE", `/tampilan/${own.id}`, undefined, { origin: "https://lain.example" })).body.error).toBe("origin_forbidden");
    expect((await call(WAKASEK, "PATCH", `/tampilan/${own.id}`, { nama: "Tanpa origin" }, { origin: null })).body.error).toBe("origin_forbidden");
    expect((await call(WAKASEK, "POST", `/ruang/${seed.smp}/tampilan`, { nama: "Tanpa origin", penyaring: { papan: seed.smpBoard.id } }, { origin: null })).body.error).toBe("origin_forbidden");
    expect((await call(WAKASEK, "PUT", `/ruang/${seed.smp}/tampilan/urutan`, { ids: [inRoom.id] }, { origin: null })).body.error).toBe("origin_forbidden");
    expect((await call(WAKASEK, "PUT", "/tampilan/urutan", { ids: [own.id] }, { origin: null })).body.error).toBe("origin_forbidden");
    expect(await rows()).toEqual(before);
  });

  it("§21.2: refuses a filter the screen could not have produced", async () => {
    const seed = await seedRooms();
    const penting = await label(seed);
    const otherLabel = (await call(KEPALA_PKBM, "POST", `/papan/${seed.pkbmBoard.id}/label`, { nama: "Segera", warna: "biru" })).body.label[0].id as string;

    // Tugas Saya: a room I am not in is refused like a room that does not exist.
    const ghost = await save(WAKASEK, "Hantu", { ruang: randomUUID() });
    expect([ghost.status, ghost.body.error]).toEqual([400, "penyaring_tidak_tersedia"]);
    const foreign = await save(WAKASEK, "Keuangan", { ruang: seed.keu });
    expect([foreign.status, foreign.body]).toEqual([400, ghost.body]);
    for (const penyaring of [{ status: "lewat" }, { kartu: [randomUUID()] }, { label: penting }, { ruang: "bukan-uuid" }, "terbuka", null, ["terbuka"]]) {
      const response = await save(WAKASEK, "Aneh", penyaring);
      expect([response.status, response.body.error]).toEqual([400, "tidak_sah"]);
    }
    expect((await call(WAKASEK, "POST", "/tampilan", { nama: "Tanpa penyaring" })).status).toBe(400);
    expect((await save(WAKASEK, "   ", {})).status).toBe(400);
    expect((await save(WAKASEK, "n".repeat(61), {})).status).toBe(400);
    expect((await call(WAKASEK, "POST", "/tampilan", { nama: "Lebih", penyaring: {}, urutan: 0 })).status).toBe(400);

    // A room: the board is of this room, the label of that board, the person a member.
    for (const penyaring of [
      { papan: seed.pkbmBoard.id },
      { papan: randomUUID() },
      { papan: seed.smpBoard.id, label: otherLabel },
      { papan: seed.smpBoard.id, label: randomUUID() },
      { papan: seed.smpBoard.id, orang: KEUANGAN },
    ]) {
      const response = await saveInRoom(WAKASEK, seed.smp, "Lintas ruang", penyaring);
      expect([response.status, response.body]).toEqual([400, ghost.body]);
    }
    for (const penyaring of [{}, { label: penting }, { papan: seed.smpBoard.id, status: "terbuka" }, { papan: seed.smpBoard.id, orang: "orang lain" }]) {
      expect((await saveInRoom(WAKASEK, seed.smp, "Kurang", penyaring)).body.error).toBe("tidak_sah");
    }
    expect(await rows()).toEqual([]);
    expect((await saveInRoom(WAKASEK, seed.smp, "Penting untuk TU", { papan: seed.smpBoard.id, label: penting, orang: TU_SMP })).status).toBe(201);
  });

  it("§21.3: one name per place, at most twenty per place, also with two tabs at once", async () => {
    const seed = await seedRooms();
    expect((await save(WAKASEK, "Pekan ini", {})).status).toBe(201);
    const twice = await save(WAKASEK, "pekan INI", { status: "semua" });
    expect([twice.status, twice.body.error]).toEqual([409, "tampilan_nama_dipakai"]);
    // The same name is free in another place and for another person.
    expect((await saveInRoom(WAKASEK, seed.smp, "Pekan ini", { papan: seed.smpBoard.id })).status).toBe(201);
    expect((await saveInRoom(WAKASEK, seed.pkbm, "Pekan ini", { papan: seed.pkbmBoard.id })).status).toBe(201);
    expect((await save(TU_SMP, "Pekan ini", {})).status).toBe(201);

    for (let n = 2; n <= 19; n += 1) expect((await save(WAKASEK, `Tampilan ${n}`, {})).status).toBe(201);
    // A save and a reorder at the same moment: the order stays whole, whichever wins.
    const sekarang = (await mine(WAKASEK)).map((item) => item.id);
    const bersama = await Promise.all([save(WAKASEK, "Bersamaan", {}), call(WAKASEK, "PUT", "/tampilan/urutan", { ids: [...sekarang].reverse() })]);
    expect(bersama[0]!.status).toBe(201);
    expect([200, 409]).toContain(bersama[1]!.status);
    const sesudah = (await rows()).filter((row) => row.person_id === WAKASEK && row.lingkup === "tugas-saya");
    expect(sesudah).toHaveLength(sekarang.length + 1);
    expect(new Set(sesudah.map((row) => row.urutan)).size).toBe(sesudah.length);
    expect((await call(WAKASEK, "DELETE", `/tampilan/${(await mine(WAKASEK)).find((item) => item.nama === "Bersamaan")!.id}`)).status).toBe(200);

    const race = await Promise.all([save(WAKASEK, "Kedua puluh", {}), save(WAKASEK, "Kedua puluh satu", {})]);
    expect(race.map((response) => response.status).sort()).toEqual([201, 409]);
    expect(race.find((response) => response.status === 409)!.body.error).toBe("tampilan_penuh");
    const list = await mine(WAKASEK);
    expect(list).toHaveLength(20);
    expect((await rows()).filter((row) => row.person_id === WAKASEK && row.lingkup === "tugas-saya").map((row) => row.urutan)).toEqual([...Array(20).keys()]);
    // The cap is per place: the room still takes one, and deleting makes room again.
    expect((await saveInRoom(WAKASEK, seed.smp, "Masih muat", { papan: seed.smpBoard.id })).status).toBe(201);
    expect((await call(WAKASEK, "DELETE", `/tampilan/${list[0]!.id}`)).body).toEqual({ dihapus: true });
    expect((await save(WAKASEK, "Pengganti", {})).status).toBe(201);
    expect((await mine(WAKASEK)).at(-1)!.nama).toBe("Pengganti");
  });

  it("renames, replaces the filter and reorders", async () => {
    const seed = await seedRooms();
    const made: Tampilan[] = [];
    for (const nama of ["A", "B", "C"]) made.push((await save(WAKASEK, nama, {})).body as Tampilan);
    const [a, b, c] = made;
    const inRoom = (await saveInRoom(WAKASEK, seed.smp, "Papan utama", { papan: seed.smpBoard.id })).body as Tampilan;
    expect((await mine(WAKASEK)).map((item) => item.nama)).toEqual(["A", "B", "C"]);

    const ordered = await call(WAKASEK, "PUT", "/tampilan/urutan", { ids: [c!.id, a!.id, b!.id] });
    expect(ordered.status).toBe(200);
    expect((ordered.body.items as Tampilan[]).map((item) => item.nama)).toEqual(["C", "A", "B"]);
    expect((await mine(WAKASEK)).map((item) => item.nama)).toEqual(["C", "A", "B"]);
    // The whole list of the place, each once, and nothing from another place.
    expect((await call(WAKASEK, "PUT", "/tampilan/urutan", { ids: [a!.id, b!.id] })).body.error).toBe("tampilan_berubah");
    expect((await call(WAKASEK, "PUT", "/tampilan/urutan", { ids: [a!.id, b!.id, inRoom.id] })).body.error).toBe("tampilan_berubah");
    expect((await call(WAKASEK, "PUT", "/tampilan/urutan", { ids: [a!.id, b!.id, c!.id, inRoom.id] })).body.error).toBe("tampilan_berubah");
    expect((await call(WAKASEK, "PUT", "/tampilan/urutan", { ids: [a!.id, a!.id, b!.id] })).status).toBe(400);
    expect((await call(WAKASEK, "PUT", "/tampilan/urutan", { ids: [] })).status).toBe(400);
    expect((await mine(WAKASEK)).map((item) => item.nama)).toEqual(["C", "A", "B"]);
    expect((await call(WAKASEK, "PUT", `/ruang/${seed.smp}/tampilan/urutan`, { ids: [inRoom.id] })).status).toBe(200);

    const renamed = await call(WAKASEK, "PATCH", `/tampilan/${a!.id}`, { nama: "Sudah selesai" });
    expect(renamed.body).toMatchObject({ id: a!.id, nama: "Sudah selesai", penyaring: { status: "terbuka" } });
    const refiltered = await call(WAKASEK, "PATCH", `/tampilan/${a!.id}`, { penyaring: { status: "selesai", ruang: seed.pkbm } });
    expect(refiltered.body).toEqual({ id: a!.id, nama: "Sudah selesai", penyaring: { status: "selesai", ruang: seed.pkbm }, tersedia: true });
    expect((await call(WAKASEK, "PATCH", `/tampilan/${a!.id}`, {})).status).toBe(400);
    expect((await call(WAKASEK, "PATCH", `/tampilan/${a!.id}`, { nama: "b" })).body.error).toBe("tampilan_nama_dipakai");
    expect((await call(WAKASEK, "PATCH", `/tampilan/${a!.id}`, { penyaring: { ruang: seed.keu } })).body.error).toBe("penyaring_tidak_tersedia");
    // A room tampilan takes a room filter, not a Tugas Saya one, and keeps its own name rules.
    expect((await call(WAKASEK, "PATCH", `/tampilan/${inRoom.id}`, { penyaring: { status: "semua" } })).body.error).toBe("tidak_sah");
    expect((await call(WAKASEK, "PATCH", `/tampilan/${inRoom.id}`, { nama: "sudah selesai" })).status).toBe(200);
    expect((await mine(WAKASEK)).map((item) => item.nama)).toEqual(["C", "Sudah selesai", "B"]);
  });

  it("marks a tampilan whose filter no longer resolves, and lets its owner delete it after leaving the room", async () => {
    const seed = await seedRooms();
    const penting = await label(seed);
    const viaPkbm = (await save(WAKASEK, "PKBM", { ruang: seed.pkbm })).body as Tampilan;
    const byLabel = (await saveInRoom(WAKASEK, seed.smp, "Penting", { papan: seed.smpBoard.id, label: penting })).body as Tampilan;
    const byPerson = (await saveInRoom(WAKASEK, seed.smp, "Milik TU", { papan: seed.smpBoard.id, orang: TU_SMP })).body as Tampilan;
    const available = async () => Object.fromEntries([...(await mine(WAKASEK)), ...(await ofRoom(WAKASEK, seed.smp))].map((item) => [item.nama, item.tersedia]));
    expect(await available()).toEqual({ PKBM: true, Penting: true, "Milik TU": true });

    expect((await call(KEPALA_SMP, "DELETE", `/label/${penting}`)).status).toBe(200);
    expect((await call(KEPALA_SMP, "DELETE", `/ruang/${seed.smp}/anggota/${TU_SMP}`, { alasan: "Pindah" })).status).toBe(200);
    expect((await call(KEPALA_PKBM, "DELETE", `/ruang/${seed.pkbm}/anggota/${WAKASEK}`, { alasan: "Selesai" })).status).toBe(200);
    expect(await available()).toEqual({ PKBM: false, Penting: false, "Milik TU": false });
    // Still mine: a stale filter is repaired by saving it again.
    expect((await call(WAKASEK, "PATCH", `/tampilan/${byLabel.id}`, { penyaring: { papan: seed.smpBoard.id } })).body.tersedia).toBe(true);
    expect((await call(WAKASEK, "PATCH", `/tampilan/${viaPkbm.id}`, { nama: "PKBM lama" })).body).toMatchObject({ nama: "PKBM lama", tersedia: false });

    // Out of the room: its tampilan are out of reach like the room itself, but I can still delete mine.
    expect((await call(KEPALA_SMP, "DELETE", `/ruang/${seed.smp}/anggota/${WAKASEK}`, { alasan: "Mutasi" })).status).toBe(200);
    expect((await call(WAKASEK, "GET", `/ruang/${seed.smp}/tampilan`)).status).toBe(404);
    expect((await call(WAKASEK, "PATCH", `/tampilan/${byPerson.id}`, { nama: "Masih bisa?" })).status).toBe(404);
    expect((await call(WAKASEK, "PUT", `/ruang/${seed.smp}/tampilan/urutan`, { ids: [byLabel.id, byPerson.id] })).status).toBe(404);
    expect((await rows()).filter((row) => row.lingkup === "ruang")).toHaveLength(2);
    expect((await call(WAKASEK, "DELETE", `/tampilan/${byPerson.id}`)).status).toBe(200);
    expect((await call(WAKASEK, "DELETE", `/tampilan/${byPerson.id}`)).status).toBe(404);
    expect((await rows()).map((row) => row.nama).sort()).toEqual(["PKBM lama", "Penting"]);

    // §21.2: back in the room, what was kept there is back, in the order it had.
    expect((await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/anggota`, { person_id: WAKASEK, peran: "anggota", alasan: "Kembali" })).status).toBe(201);
    expect((await ofRoom(WAKASEK, seed.smp)).map((item) => item.nama)).toEqual(["Penting"]);
    expect((await rows()).find((row) => row.nama === "Penting")!.urutan).toBe(0);
  });

  it("§9: an archived room still takes its members' tampilan", async () => {
    const created = await kerja.rooms.adminCreate("operator:test", { jenis: "panitia", nama: "Akreditasi", berakhir_pada: "2026-11-10", pj: KEPALA_SMP, alasan: "x" });
    const room = (await call(KEPALA_SMP, "GET", `/ruang/${created.id}`)).body;
    now = new Date("2026-11-11T00:00:00Z");
    expect(await kerja.rooms.expireCommittees()).toBe(1);
    const saved = await saveInRoom(KEPALA_SMP, created.id, "Arsip akreditasi", { papan: room.papan[0].id });
    expect(saved.status).toBe(201);
    expect((await call(KEPALA_SMP, "PATCH", `/tampilan/${saved.body.id}`, { nama: "Akreditasi 2026" })).status).toBe(200);
    expect((await ofRoom(KEPALA_SMP, created.id)).map((item) => item.nama)).toEqual(["Akreditasi 2026"]);
  });
});

describe("KERJA-IMPL-001 daily jobs", () => {
  it("runs once per Jakarta day after the configured hour", async () => {
    await seedRooms();
    const result = await kerja.runDaily(new Date("2026-11-10T23:00:00Z"));
    expect(result).toMatchObject({ ruangBerakhir: 0, berkasDibuang: 0 });
    const stored = await pool.query<{ tanggal: string }>("SELECT nilai->>'tanggal' AS tanggal FROM kerja_status WHERE kunci = 'harian'");
    expect(stored.rows[0]!.tanggal).toBe("2026-11-11");
  });
});

describe("WhatsApp lewat Kirim SQ (KERJA-IMPL-002 §7)", () => {
  it("§8: Preferensi saya belongs to the person who asks, and both switches start on", async () => {
    await seedRooms();
    expect((await call(WAKASEK, "GET", "/preferensi")).body).toEqual({ waPengingat: true, waPenugasan: true });
    // One field at a time: the other keeps its value.
    expect((await call(WAKASEK, "PATCH", "/preferensi", { wa_pengingat: false })).body).toEqual({ waPengingat: false, waPenugasan: true });
    expect((await call(WAKASEK, "PATCH", "/preferensi", { wa_penugasan: false })).body).toEqual({ waPengingat: false, waPenugasan: false });
    expect((await call(WAKASEK, "GET", "/preferensi")).body).toEqual({ waPengingat: false, waPenugasan: false });
    // Nobody else's switches moved, and there is no route to them.
    expect((await call(KEPALA_SMP, "GET", "/preferensi")).body).toEqual({ waPengingat: true, waPenugasan: true });
    expect((await call(WAKASEK, "PATCH", "/preferensi", {})).status).toBe(400);
    expect((await call(WAKASEK, "PATCH", "/preferensi", { wa_pengingat: "ya" })).status).toBe(400);
  });

  it("§14 nomor 11: turning WhatsApp off leaves the in-app reminder untouched", async () => {
    const seed = await seedRooms();
    await call(TU_SMP, "PATCH", "/preferensi", { wa_pengingat: false, wa_penugasan: false });
    const kartu = await card(KEPALA_SMP, seed.smpBoard.kolom[0].id, { judul: "Kirim laporan", orang: [TU_SMP], tenggat_pada: "2026-11-11T02:00:00Z" });
    expect(await kerja.reminders.runOnce(new Date("2026-11-10T03:00:00Z"))).toBe(1);
    const kinds = await pool.query<{ jenis: string }>("SELECT jenis FROM kerja_notifikasi WHERE kartu_id = $1 AND person_id = $2", [kartu, TU_SMP]);
    expect(kinds.rows.map((r) => r.jenis).sort()).toEqual(["penugasan", "tenggat_h1hari"]);
  });

  it("§7.2: a pengumuman records whether it was sent, and the switch defaults to off", async () => {
    const seed = await seedRooms();
    const diam = await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/pengumuman`, { isi: "<p>Rapat Senin</p>" });
    expect(diam.status).toBe(201);
    const bersuara = await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/pengumuman`, { isi: "<p>Rapat Selasa</p>", kirim_wa: true });
    expect(bersuara.status).toBe(201);
    const rows = await pool.query<{ id: string; kirim_wa: boolean }>("SELECT id, kirim_wa FROM kerja_pengumuman WHERE ruang_id = $1", [seed.smp]);
    expect(new Map(rows.rows.map((r) => [r.id, r.kirim_wa]))).toEqual(new Map([[diam.body.id, false], [bersuara.body.id, true]]));
  });

  it("§7.1: nothing reaches Kirim SQ while no number source exists", async () => {
    const seed = await seedRooms();
    const kartu = await card(KEPALA_SMP, seed.smpBoard.kolom[0].id, { judul: "Kirim laporan", orang: [TU_SMP], tenggat_pada: "2026-11-11T02:00:00Z" });
    await kerja.reminders.runOnce(new Date("2026-11-10T03:00:00Z"));
    await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/pengumuman`, { isi: "<p>Rapat Rabu</p>", kirim_wa: true });
    // The whole path runs — assignment, reminder and pengumuman — and hands Kirim SQ nothing,
    // because there is no number to give (§7.1, DRAFT). The in-app side is intact.
    expect(waDikirim).toEqual([]);
    expect(Number((await pool.query<{ c: string }>("SELECT count(*) AS c FROM kerja_notifikasi WHERE kartu_id = $1", [kartu])).rows[0]!.c)).toBe(2);
  });

  it("§7.3: one message per person, and moving a tenggat sends again instead of being refused", async () => {
    waNomorAda = true;
    const seed = await seedRooms();
    const kartu = await card(KEPALA_SMP, seed.smpBoard.kolom[0].id, { judul: "Kirim laporan", orang: [TU_SMP, WAKASEK], tenggat_pada: "2026-11-11T02:00:00Z" });
    // Two assignees, so two messages: a key naming only the card would make the second a replay.
    expect(waDikirim).toHaveLength(2);
    expect(new Set(waDikirim.map((item) => item.to)).size).toBe(2);

    waDikirim = [];
    await kerja.reminders.runOnce(new Date("2026-11-10T03:00:00Z"));
    expect(waDikirim).toHaveLength(2);
    expect(new Set(waDikirim.map((item) => item.key)).size).toBe(2);
    for (const item of waDikirim) expect(item.text).toContain("Kirim laporan");

    // Moving the deadline re-arms the marker, and the next reminder is a new message.
    waDikirim = [];
    await call(KEPALA_SMP, "PATCH", `/kartu/${kartu}`, { tenggat_pada: "2026-11-12T02:00:00Z" });
    await kerja.reminders.runOnce(new Date("2026-11-11T03:00:00Z"));
    expect(waDikirim).toHaveLength(2);

    // Re-assigning the same person is a new notification, so a new message rather than a replay.
    waDikirim = [];
    await call(KEPALA_SMP, "PUT", `/kartu/${kartu}/orang`, { orang: [] });
    await call(KEPALA_SMP, "PUT", `/kartu/${kartu}/orang`, { orang: [TU_SMP] });
    expect(waDikirim).toHaveLength(1);
  });

  it("§7.3: WhatsApp cannot undo what is already written — a failing send leaves the card and the markers alone", async () => {
    waNomorAda = true;
    waGagal = "kirim_mati";
    const seed = await seedRooms();
    const kartu = await card(KEPALA_SMP, seed.smpBoard.kolom[0].id, { judul: "Tetap tersimpan", orang: [TU_SMP], tenggat_pada: "2026-11-11T02:00:00Z" });
    expect(kartu).toBeTruthy();
    expect((await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/pengumuman`, { isi: "<p>Tetap terbit</p>", kirim_wa: true })).status).toBe(201);
    // The reminder still counts as sent and its marker still closes: WhatsApp is the second way
    // out, not the first, so a dead Kirim SQ must not make the worker repeat itself forever.
    expect(await kerja.reminders.runOnce(new Date("2026-11-10T03:00:00Z"))).toBe(1);
    expect(await kerja.reminders.runOnce(new Date("2026-11-10T03:05:00Z"))).toBe(0);
    expect(waDikirim).toEqual([]);
    // Penugasan and the reminder both still land in the app, untouched by the dead Kirim SQ.
    expect(Number((await pool.query<{ c: string }>("SELECT count(*) AS c FROM kerja_notifikasi WHERE kartu_id = $1", [kartu])).rows[0]!.c)).toBe(2);
  });

  it("\u00a77.1: the Directory decides whether WhatsApp is on offer at all", async () => {
    // Nobody has a number yet: the screens must say so instead of offering a dead switch.
    expect((await call(KEPALA_SMP, "GET", "/context")).body).toMatchObject({ waTersedia: false });
    waNomorAda = true;
    kerja.directory.invalidate();
    expect((await call(KEPALA_SMP, "GET", "/context")).body).toMatchObject({ waTersedia: true });
    // A Directory that has never synchronized is the same answer, not an error.
    directoryDown = true;
    kerja.directory.invalidate();
    expect((await call(KEPALA_SMP, "GET", "/context")).body).toMatchObject({ waTersedia: false });
  });

  it("\u00a77.1: a number is for sending, never for reading \u2014 no response carries one", async () => {
    waNomorAda = true;
    const seed = await seedRooms();
    await pool.query("INSERT INTO kerja_admins (id, identity_issuer, identity_subject, granted_by, alasan) VALUES ($1, $2, $3, 'operator:test', 'Kepala HCM')", [randomUUID(), ISSUER, `sub-${HCM.slice(-4)}`]);
    const jawaban = [
      // The room itself, which carries its members.
      await call(KEPALA_SMP, "GET", `/ruang/${seed.smp}`),
      // "Staf Keuangan" is active and not a member of this room, so both searches find somebody.
      await call(KEPALA_SMP, "GET", `/ruang/${seed.smp}/calon?q=Staf`),
      await call(HCM, "GET", "/admin/kerja/orang?q=Staf"),
      await call(TU_SMP, "GET", "/context"),
    ];
    // Every number the Directory published in this test, not just one person's.
    const semuaNomor = [...NOMOR.values()];
    expect(semuaNomor.length).toBeGreaterThan(2);
    for (const response of jawaban) {
      // A route that answers 404 or 403 proves nothing, so the paths are checked, not assumed.
      expect(response.status).toBe(200);
      const teks = JSON.stringify(response.body);
      // And an answer with nobody in it proves nothing either.
      expect(teks).toContain("hcis:employee:");
      for (const nomor of semuaNomor) {
        expect(teks).not.toContain(nomor);
        // Not the number in any other shape either: no bare digits, no missing plus.
        expect(teks).not.toContain(nomor.slice(1));
      }
    }
  });

  it("\u00a77.1: a number HCIS sends in the wrong shape costs that person a message, not the snapshot", async () => {
    waNomorAda = true;
    nomorRusak = true;
    const seed = await seedRooms();
    // The Directory still loads \u2014 rooms work \u2014 and the unusable number is simply not used.
    expect((await call(KEPALA_SMP, "GET", `/ruang/${seed.smp}`)).status).toBe(200);
    await card(KEPALA_SMP, seed.smpBoard.kolom[0].id, { judul: "Kirim laporan", orang: [TU_SMP], tenggat_pada: "2026-11-11T02:00:00Z" });
    expect(waDikirim).toEqual([]);
    expect((await call(KEPALA_SMP, "GET", "/context")).body).toMatchObject({ waTersedia: false });
  });

  it("\u00a77.1: someone who leaves stops getting messages even while the number is still there", async () => {
    waNomorAda = true;
    const seed = await seedRooms();
    const kartu = await card(KEPALA_SMP, seed.smpBoard.kolom[0].id, { judul: "Kirim laporan", orang: [TU_SMP], tenggat_pada: "2026-11-11T02:00:00Z" });
    expect(waDikirim.map((item) => item.to)).toEqual([nomorUji(TU_SMP)]);

    waDikirim = [];
    directoryState.inactive.add(TU_SMP);
    kerja.directory.invalidate();
    await kerja.reminders.runOnce(new Date("2026-11-10T03:00:00Z"));
    expect(waDikirim).toEqual([]);
    // The in-app reminder is still written: leaving the Directory is not a reason to lose it.
    expect(Number((await pool.query<{ c: string }>("SELECT count(*) AS c FROM kerja_notifikasi WHERE kartu_id = $1", [kartu])).rows[0]!.c)).toBe(2);
  });
});

describe("KERJA-IMPL-006 program, kegiatan, baris anggaran (tahap A)", () => {
  const baris = (extra: Record<string, unknown> = {}) => ({ uraian: "Snack peserta", pos: "KONSUMSI", sumber_dana: "SPP", volume: 40, satuan: "kotak", harga_satuan: 15000, bulan: "2026-12", ...extra });

  async function program(seed: Awaited<ReturnType<typeof seedRooms>>, nama = "Pesantren kilat") {
    const created = await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/program`, { nama });
    expect(created.status).toBe(201);
    return created.body as { id: string; kode: string };
  }

  it("§3.2: numbers programs per year, takes the room's unit, and only in a permanent room by its pj", async () => {
    const seed = await seedRooms();
    const first = await program(seed);
    const second = await program(seed, "Wisuda tahfizh");
    expect(first.kode).toBe("PRG-2026-001");
    expect(second.kode).toBe("PRG-2026-002");
    const next = await call(KEPALA_PKBM, "POST", `/ruang/${seed.pkbm}/program`, { nama: "Paket C", tahun: 2027 });
    expect(next.body.kode).toBe("PRG-2027-001");
    const row = (await pool.query("SELECT unit_id, ruang_id FROM kerja_program WHERE id = $1", [first.id])).rows[0];
    expect(row).toEqual({ unit_id: U_SMPIT, ruang_id: seed.smp });

    expect((await call(WAKASEK, "POST", `/ruang/${seed.smp}/program`, { nama: "x" })).status).toBe(403);
    expect((await call(KABID, "POST", `/ruang/${seed.smp}/program`, { nama: "x" })).status).toBe(403);
    expect((await call(KEUANGAN, "POST", `/ruang/${seed.smp}/program`, { nama: "x" })).status).toBe(404);
    const panitia = await kerja.rooms.adminCreate("operator:test", { jenis: "panitia", nama: "Panitia", berakhir_pada: "2027-03-31", pj: KEPALA_SMP, alasan: "x" });
    const refused = await call(KEPALA_SMP, "POST", `/ruang/${panitia.id}/program`, { nama: "x" });
    expect(refused.status).toBe(409);
    expect(refused.body.error).toBe("program_hanya_ruang_tetap");

    await pool.query("UPDATE kerja_program_nomor SET terakhir = 999 WHERE tahun = 2026");
    const full = await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/program`, { nama: "Seribu" });
    expect(full.status).toBe(409);
    expect(full.body.error).toBe("nomor_program_habis");
  });

  it("§3.3: a program is the same 404 as its room; reviewers read, members work, only the pj manages", async () => {
    const seed = await seedRooms();
    const prg = await program(seed);
    for (const path of [`/program/${prg.id}`, `/program/${prg.id}/ekspor.csv`, `/ruang/${seed.smp}/program`, `/ruang/${seed.smp}/kegiatan`]) {
      expect((await call(KEUANGAN, "GET", path)).status, path).toBe(404);
      expect((await call(KABID, "GET", path)).status, path).toBe(200);
    }
    expect((await call(KEUANGAN, "POST", `/program/${prg.id}/kegiatan`, { nama: "x" })).status).toBe(404);
    expect((await call(KABID, "POST", `/program/${prg.id}/kegiatan`, { nama: "x" })).status).toBe(403);
    const kegiatan = await call(WAKASEK, "POST", `/program/${prg.id}/kegiatan`, { nama: "Persiapan" });
    expect(kegiatan.status).toBe(201);
    expect((await call(WAKASEK, "POST", `/kegiatan/${kegiatan.body.id}/anggaran`, baris())).status).toBe(201);
    expect((await call(KABID, "POST", `/kegiatan/${kegiatan.body.id}/anggaran`, baris())).status).toBe(403);
    expect((await call(WAKASEK, "PATCH", `/program/${prg.id}`, { nama: "x" })).status).toBe(403);
    expect((await call(KEPALA_SMP, "PATCH", `/program/${prg.id}`, { nama: "Pesantren kilat Ramadan" })).status).toBe(200);
    expect((await call(KEPALA_SMP, "GET", "/program/not-a-uuid")).status).toBe(404);
    const detail = (await call(WAKASEK, "GET", `/program/${prg.id}`)).body;
    expect(detail).toMatchObject({ dapatKelola: false, dapatKerja: true, unit: { id: U_SMPIT, nama: "SMPIT Tahfizh Sabilul Qur'an" }, katalog: "DIM-001 r0" });
    expect((await call(KABID, "GET", `/program/${prg.id}`)).body).toMatchObject({ dapatKelola: false, dapatKerja: false });
  });

  it("ADR-0017 D4: every line carries all four dimensions; Program and Unit cannot drift from the program", async () => {
    const seed = await seedRooms();
    const prg = await program(seed);
    const kegiatan = (await call(KEPALA_SMP, "POST", `/program/${prg.id}/kegiatan`, { nama: "Pelaksanaan" })).body.id as string;
    const line = await call(KEPALA_SMP, "POST", `/kegiatan/${kegiatan}/anggaran`, baris({ volume: 2.5, harga_satuan: 333 }));
    expect(line.status).toBe(201);
    expect(line.body.jumlah).toBe(833);
    const row = (await pool.query("SELECT program_kode, unit_id, pos, sumber_dana, jumlah::text AS jumlah, bulan::text AS bulan FROM kerja_anggaran_baris WHERE id = $1", [line.body.id])).rows[0];
    expect(row).toEqual({ program_kode: prg.kode, unit_id: U_SMPIT, pos: "KONSUMSI", sumber_dana: "SPP", jumlah: "833", bulan: "2026-12-01" });

    // `tetap`: the database refuses a line whose Program or Unit differs from its program.
    await expect(pool.query("UPDATE kerja_anggaran_baris SET unit_id = $2 WHERE id = $1", [line.body.id, U_PKBM])).rejects.toThrow(/foreign key/i);
    await expect(pool.query("UPDATE kerja_anggaran_baris SET program_kode = 'PRG-2026-999' WHERE id = $1", [line.body.id])).rejects.toThrow(/foreign key/i);
    await expect(pool.query("UPDATE kerja_anggaran_baris SET jumlah = 1 WHERE id = $1", [line.body.id])).rejects.toThrow(/DEFAULT|generated/i);

    for (const [payload, code] of [
      [baris({ pos: "TIDAK-ADA" }), "kode_tidak_dikenal"],
      [baris({ sumber_dana: "TIDAK-ADA" }), "kode_tidak_dikenal"],
      [baris({ bulan: "2027-01" }), "bulan_di_luar_tahun"],
    ] as const) {
      const refused = await call(KEPALA_SMP, "POST", `/kegiatan/${kegiatan}/anggaran`, payload);
      expect(refused.status, JSON.stringify(payload)).toBe(400);
      expect(refused.body.error).toBe(code);
    }
    for (const payload of [baris({ pos: undefined }), baris({ volume: 0 }), baris({ volume: 1.234 }), baris({ harga_satuan: 1.5 }), baris({ harga_satuan: -1 }), baris({ harga_satuan: 10_000_000_001 })]) {
      expect((await call(KEPALA_SMP, "POST", `/kegiatan/${kegiatan}/anggaran`, payload)).status, JSON.stringify(payload)).toBe(400);
    }

    // D3: an inactive code stays on the old line and is refused on new or changed ones.
    await pool.query("UPDATE kerja_pos SET aktif = false WHERE kode = 'KONSUMSI'");
    const inactive = await call(KEPALA_SMP, "POST", `/kegiatan/${kegiatan}/anggaran`, baris());
    expect(inactive.body.error).toBe("kode_nonaktif");
    expect((await call(KEPALA_SMP, "PATCH", `/anggaran/${line.body.id}`, { volume: 3 })).body.jumlah).toBe(999);
    expect((await call(KEPALA_SMP, "PATCH", `/anggaran/${line.body.id}`, { pos: "ATK" })).status).toBe(200);
    expect((await call(KEPALA_SMP, "PATCH", `/anggaran/${line.body.id}`, { pos: "KONSUMSI" })).body.error).toBe("kode_nonaktif");
    await pool.query("UPDATE kerja_pos SET aktif = true WHERE kode = 'KONSUMSI'");
  });

  it("§3.5: totals per Pos and Sumber Dana, progress from linked cards, and history for every change", async () => {
    const seed = await seedRooms();
    const prg = await program(seed);
    const persiapan = (await call(KEPALA_SMP, "POST", `/program/${prg.id}/kegiatan`, { nama: "Persiapan" })).body.id as string;
    const pelaksanaan = (await call(KEPALA_SMP, "POST", `/program/${prg.id}/kegiatan`, { nama: "Pelaksanaan" })).body.id as string;
    await call(KEPALA_SMP, "POST", `/kegiatan/${persiapan}/anggaran`, baris({ pos: "CETAK", volume: 1, harga_satuan: 250000 }));
    await call(KEPALA_SMP, "POST", `/kegiatan/${pelaksanaan}/anggaran`, baris());
    await call(KEPALA_SMP, "POST", `/kegiatan/${pelaksanaan}/anggaran`, baris({ sumber_dana: "BOS", volume: 2, harga_satuan: 100000 }));

    const a = await card(KEPALA_SMP, seed.smpBoard.kolom[0].id, { judul: "Cetak spanduk" });
    const b = await card(KEPALA_SMP, seed.smpBoard.kolom[0].id, { judul: "Pesan konsumsi" });
    expect((await call(WAKASEK, "PUT", `/kartu/${a}/kegiatan`, { kegiatan_id: persiapan })).status).toBe(200);
    expect((await call(WAKASEK, "PUT", `/kartu/${b}/kegiatan`, { kegiatan_id: persiapan })).status).toBe(200);
    await call(KEPALA_SMP, "POST", `/kartu/${a}/tutup`, { jenis: "tuntas" });

    const detail = (await call(KEPALA_SMP, "GET", `/program/${prg.id}`)).body;
    expect(detail.total).toBe(250000 + 600000 + 200000);
    expect(detail.kegiatan.map((k: { nama: string; total: number }) => [k.nama, k.total])).toEqual([["Persiapan", 250000], ["Pelaksanaan", 800000]]);
    expect(detail.kegiatan[0].kemajuan).toEqual({ terbuka: 1, tuntas: 1, batal: 0, ditunda: 0 });
    expect(detail.perPos).toEqual([
      { pos: "CETAK", nama: "Cetak dan publikasi", jenis: "belanja", rencana: 250000, realisasi: 0 },
      { pos: "KONSUMSI", nama: "Konsumsi", jenis: "belanja", rencana: 800000, realisasi: 0 },
    ]);
    expect(detail.perSumberDana.map((row: { kode: string; rencana: number }) => [row.kode, row.rencana])).toEqual([["BOS", 200000], ["SPP", 850000]]);
    expect(detail.realisasi).toEqual({ tersambung: false, total: 0 });
    const list = (await call(KABID, "GET", `/ruang/${seed.smp}/program`)).body;
    expect(list).toMatchObject({ dapatMembuat: false, tahun: [2026] });
    expect(list.items[0]).toMatchObject({ kode: prg.kode, rencana: 1050000, kegiatan: 2, kemajuan: { terbuka: 1, tuntas: 1 } });
    expect((await call(KEPALA_SMP, "GET", `/ruang/${seed.smp}/program`)).body.dapatMembuat).toBe(true);

    const aksi = (await pool.query<{ aksi: string }>("SELECT aksi FROM kerja_program_riwayat WHERE program_id = $1 ORDER BY id", [prg.id])).rows.map((row) => row.aksi);
    expect(aksi).toEqual(["dibuat", "kegiatan_dibuat", "kegiatan_dibuat", "anggaran_ditambah", "anggaran_ditambah", "anggaran_ditambah"]);
  });

  it("§3.4: a card links only to a kegiatan of its own room's active programs, with card history", async () => {
    const seed = await seedRooms();
    const prg = await program(seed);
    const kegiatan = (await call(KEPALA_SMP, "POST", `/program/${prg.id}/kegiatan`, { nama: "Persiapan" })).body.id as string;
    const other = (await call(KEPALA_PKBM, "POST", `/ruang/${seed.pkbm}/program`, { nama: "Paket C" })).body.id as string;
    const otherKegiatan = (await call(KEPALA_PKBM, "POST", `/program/${other}/kegiatan`, { nama: "Ujian" })).body.id as string;
    const kartu = await card(WAKASEK, seed.smpBoard.kolom[0].id, { judul: "Daftar peserta" });

    // WAKASEK is a member of both rooms, yet a PKBM kegiatan never attaches to an SMPIT card.
    const crossed = await call(WAKASEK, "PUT", `/kartu/${kartu}/kegiatan`, { kegiatan_id: otherKegiatan });
    expect(crossed.status).toBe(400);
    expect(crossed.body.error).toBe("kegiatan_tidak_tersedia");
    expect((await call(KABID, "PUT", `/kartu/${kartu}/kegiatan`, { kegiatan_id: kegiatan })).status).toBe(403);
    expect((await call(WAKASEK, "PUT", `/kartu/${kartu}/kegiatan`, { kegiatan_id: kegiatan })).body.kegiatan).toMatchObject({ id: kegiatan, program: { kode: prg.kode } });
    const detail = (await call(TU_SMP, "GET", `/kartu/${kartu}`)).body;
    expect(detail.kegiatan).toMatchObject({ nama: "Persiapan", program: { id: prg.id, kode: prg.kode } });
    expect(detail.riwayat[0]).toMatchObject({ aksi: "ubah_kegiatan", lama: { kegiatan: null }, baru: { kegiatan: "Persiapan" } });
    expect((await call(WAKASEK, "GET", `/ruang/${seed.smp}/kegiatan`)).body.items.map((k: { id: string }) => k.id)).toEqual([kegiatan]);

    // An inactive program locks its worksheet and disappears from the picker.
    expect((await call(KEPALA_SMP, "PATCH", `/program/${prg.id}`, { status: "selesai" })).status).toBe(200);
    expect((await call(WAKASEK, "GET", `/ruang/${seed.smp}/kegiatan`)).body.items).toEqual([]);
    const locked = await call(WAKASEK, "POST", `/program/${prg.id}/kegiatan`, { nama: "x" });
    expect(locked.status).toBe(409);
    expect(locked.body.error).toBe("program_tidak_aktif");
    // Repeating the current link is a no-op even then; unlinking is always allowed.
    expect((await call(WAKASEK, "PUT", `/kartu/${kartu}/kegiatan`, { kegiatan_id: kegiatan })).status).toBe(200);
    expect((await call(WAKASEK, "PUT", `/kartu/${kartu}/kegiatan`, { kegiatan_id: null })).body.kegiatan).toBeNull();
    expect((await call(WAKASEK, "PUT", `/kartu/${kartu}/kegiatan`, { kegiatan_id: kegiatan })).body.error).toBe("kegiatan_tidak_tersedia");
    expect((await call(KEPALA_SMP, "PATCH", `/program/${prg.id}`, { status: "aktif" })).status).toBe(200);
    const status = (await pool.query<{ aksi: string }>("SELECT aksi FROM kerja_program_riwayat WHERE program_id = $1 AND aksi = 'ubah_status'", [prg.id])).rows;
    expect(status).toHaveLength(2);
  });

  it("§3.3: a kegiatan with lines cannot go; an empty one releases its cards with history", async () => {
    const seed = await seedRooms();
    const prg = await program(seed);
    const kegiatan = (await call(KEPALA_SMP, "POST", `/program/${prg.id}/kegiatan`, { nama: "Persiapan" })).body.id as string;
    const line = (await call(KEPALA_SMP, "POST", `/kegiatan/${kegiatan}/anggaran`, baris())).body.id as string;
    const kartu = await card(KEPALA_SMP, seed.smpBoard.kolom[0].id, { judul: "Rapat" });
    await call(KEPALA_SMP, "PUT", `/kartu/${kartu}/kegiatan`, { kegiatan_id: kegiatan });
    const refused = await call(KEPALA_SMP, "DELETE", `/kegiatan/${kegiatan}`);
    expect(refused.status).toBe(409);
    expect(refused.body.error).toBe("kegiatan_punya_anggaran");
    expect((await call(KEPALA_SMP, "DELETE", `/anggaran/${line}`)).status).toBe(200);
    expect((await call(KEPALA_SMP, "DELETE", `/kegiatan/${kegiatan}`)).body).toEqual({ ok: true, kartuDilepas: 1 });
    const detail = (await call(KEPALA_SMP, "GET", `/kartu/${kartu}`)).body;
    expect(detail.kegiatan).toBeNull();
    expect(detail.riwayat[0]).toMatchObject({ aksi: "ubah_kegiatan", lama: { kegiatan: "Persiapan" }, baru: { kegiatan: null } });
  });

  it("§3.7: exports the worksheet as CSV with the catalog revision and neutralized formulas", async () => {
    const seed = await seedRooms();
    const prg = await program(seed);
    const kegiatan = (await call(KEPALA_SMP, "POST", `/program/${prg.id}/kegiatan`, { nama: "=Persiapan" })).body.id as string;
    await call(KEPALA_SMP, "POST", `/kegiatan/${kegiatan}/anggaran`, baris({ uraian: "Snack \"spesial\"" }));
    await pool.query("UPDATE kerja_pos SET akun_eksternal = '5-1100' WHERE kode = 'KONSUMSI'");
    const response = await call(KABID, "GET", `/program/${prg.id}/ekspor.csv`);
    await pool.query("UPDATE kerja_pos SET akun_eksternal = NULL WHERE kode = 'KONSUMSI'");
    expect(response.status).toBe(200);
    expect(response.raw.headers["content-type"]).toContain("text/csv");
    expect(response.raw.headers["content-disposition"]).toBe(`attachment; filename="anggaran-${prg.kode}.csv"`);
    const lines = (response.body as string).replace(/^\uFEFF/, "").trim().split("\r\n");
    expect(lines[0]).toContain("katalog=DIM-001 r0");
    expect(lines[1]).toBe("program;unit;kegiatan;uraian;pos;akunEksternal;sumberDana;volume;satuan;hargaSatuan;jumlah;bulan");
    expect(lines[2]).toBe(`"${prg.kode}";"${U_SMPIT}";"'=Persiapan";"Snack ""spesial""";"KONSUMSI";"5-1100";"SPP";"40.00";"kotak";"15000";"600000";"2026-12"`);
  });

  it("§7: every write path keeps the room's 404/403/409; kegiatan and lines cannot drift apart in SQL", async () => {
    const seed = await seedRooms();
    const prg = await program(seed);
    const kegiatan = (await call(WAKASEK, "POST", `/program/${prg.id}/kegiatan`, { nama: "Persiapan" })).body.id as string;
    const line = (await call(WAKASEK, "POST", `/kegiatan/${kegiatan}/anggaran`, baris())).body.id as string;
    const kartu = await card(WAKASEK, seed.smpBoard.kolom[0].id, { judul: "Undangan wali" });
    const writes: Array<["PATCH" | "DELETE" | "PUT" | "POST", string, Record<string, unknown> | undefined]> = [
      ["PATCH", `/kegiatan/${kegiatan}`, { nama: "x" }],
      ["DELETE", `/kegiatan/${kegiatan}`, undefined],
      ["PATCH", `/anggaran/${line}`, { volume: 3 }],
      ["DELETE", `/anggaran/${line}`, undefined],
      ["PUT", `/kartu/${kartu}/kegiatan`, { kegiatan_id: kegiatan }],
    ];
    for (const [method, path, body] of writes) {
      expect((await call(KEUANGAN, method, path, body)).status, `${method} ${path}`).toBe(404);
      expect((await call(KABID, method, path, body)).status, `${method} ${path}`).toBe(403);
    }
    expect((await call(KABID, "PATCH", `/program/${prg.id}`, { nama: "x" })).status).toBe(403);

    // Real calendar days and a volume that survives two decimals, or 400 (not a database error).
    expect((await call(KEPALA_SMP, "PATCH", `/kegiatan/${kegiatan}`, { mulai: "2026-02-30" })).status).toBe(400);
    expect((await call(WAKASEK, "PATCH", `/anggaran/${line}`, { volume: 0.001 })).status).toBe(400);

    // History keeps the old and new value of what changed, and nothing when nothing did.
    expect((await call(WAKASEK, "PATCH", `/kegiatan/${kegiatan}`, { mulai: "2026-12-01", uraian: "Rincian panjang" })).status).toBe(200);
    expect((await call(WAKASEK, "PATCH", `/kegiatan/${kegiatan}`, { mulai: "2026-12-01" })).status).toBe(200);
    const kegiatanHistory = (await pool.query("SELECT lama, baru FROM kerja_program_riwayat WHERE program_id = $1 AND aksi = 'kegiatan_diubah'", [prg.id])).rows;
    expect(kegiatanHistory).toEqual([{ lama: { kegiatan_id: kegiatan, mulai: null }, baru: { kegiatan_id: kegiatan, mulai: "2026-12-01", uraian_diubah: true } }]);
    expect((await call(WAKASEK, "PATCH", `/anggaran/${line}`, { volume: 2 })).status).toBe(200);
    const lineHistory = (await pool.query("SELECT lama, baru FROM kerja_program_riwayat WHERE program_id = $1 AND aksi = 'anggaran_diubah'", [prg.id])).rows[0];
    expect(lineHistory.lama).toMatchObject({ volume: 40, harga_satuan: 15000, satuan: "kotak", bulan: "2026-12", jumlah: 600000 });
    expect(lineHistory.baru).toMatchObject({ volume: 2, jumlah: 30000 });

    // ADR-0017 D4 in the database: a kegiatan with lines cannot move to another program.
    const other = await program(seed, "Wisuda");
    await expect(pool.query("UPDATE kerja_kegiatan SET program_id = $2 WHERE id = $1", [kegiatan, other.id])).rejects.toThrow(/foreign key/i);
    const otherKegiatan = (await call(KEPALA_SMP, "POST", `/program/${other.id}/kegiatan`, { nama: "Gladi" })).body.id as string;
    await expect(pool.query("UPDATE kerja_anggaran_baris SET kegiatan_id = $2 WHERE id = $1", [line, otherKegiatan])).rejects.toThrow(/foreign key/i);

    // An archived room refuses every write with 409, reads stay open.
    expect((await call(KEPALA_SMP, "PATCH", `/ruang/${seed.smp}`, { status: "arsip", alasan: "Tutup tahun" })).status).toBe(200);
    for (const [method, path, body] of [...writes, ["POST", `/program/${prg.id}/kegiatan`, { nama: "x" }], ["POST", `/kegiatan/${kegiatan}/anggaran`, baris()]] as typeof writes) {
      expect((await call(KEPALA_SMP, method, path, body)).status, `${method} ${path}`).toBe(409);
    }
    expect((await call(KEPALA_SMP, "PATCH", `/program/${prg.id}`, { nama: "x" })).status).toBe(409);
    expect((await call(KABID, "GET", `/program/${prg.id}`)).status).toBe(200);
  });
});

describe("KERJA-IMPL-006 versi anggaran (tahap B)", () => {
  async function siapkan() {
    const seed = await seedRooms();
    const prg = (await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/program`, { nama: "Pesantren kilat" })).body as { id: string; kode: string };
    const kegiatan = (await call(WAKASEK, "POST", `/program/${prg.id}/kegiatan`, { nama: "Persiapan" })).body.id as string;
    const baris = (extra: Record<string, unknown> = {}) => ({ uraian: "Snack peserta", pos: "KONSUMSI", sumber_dana: "SPP", volume: 40, satuan: "kotak", harga_satuan: 15000, ...extra });
    const line = (await call(WAKASEK, "POST", `/kegiatan/${kegiatan}/anggaran`, baris())).body.id as string;
    return { seed, prg, kegiatan, line, baris };
  }

  it("§4.2 A-01: approvers come from the nearest parent unit's room, else the room's own pj, never the submitter", async () => {
    const { seed, prg } = await siapkan();
    // No room for Bidang Pendidikan yet: the program room's own pj approves a member's submission.
    const first = await call(WAKASEK, "POST", `/program/${prg.id}/versi`, { catatan: "Usulan awal" });
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ nomor: 1, penyetuju: [{ id: KEPALA_SMP }] });
    expect((await pool.query("SELECT penyetuju_dasar, directory_versi FROM kerja_anggaran_versi WHERE id = $1", [first.body.id])).rows[0])
      .toEqual({ penyetuju_dasar: { aturan: "ruang_program", unit_id: U_SMPIT, ruang_id: seed.smp }, directory_versi: "sha256:" + "a".repeat(64) });
    expect((await call(WAKASEK, "POST", `/anggaran-versi/${first.body.id}/tarik`)).status).toBe(200);

    // The pj alone cannot be both submitter and approver.
    const refused = await call(KEPALA_SMP, "POST", `/program/${prg.id}/versi`, {});
    expect(refused.status).toBe(409);
    expect(refused.body.error).toBe("penyetuju_tidak_ada");

    // A permanent room for the parent unit: its pj approves, even without being a member here.
    await kerja.rooms.adminCreate("operator:test", { jenis: "tetap", unit_id: U_BIDANG, pj: HCM, alasan: "Bidang" });
    const second = await call(KEPALA_SMP, "POST", `/program/${prg.id}/versi`, {});
    expect(second.status).toBe(201);
    expect(second.body).toMatchObject({ nomor: 2, penyetuju: [{ id: HCM }] });
    expect((await pool.query("SELECT penyetuju_dasar->>'aturan' AS aturan FROM kerja_anggaran_versi WHERE id = $1", [second.body.id])).rows[0].aturan).toBe("unit_induk");
  });

  it("§4.3: who sees and decides a version; the snapshot wins over later changes", async () => {
    const { prg } = await siapkan();
    const bidang = await kerja.rooms.adminCreate("operator:test", { jenis: "tetap", unit_id: U_BIDANG, pj: HCM, alasan: "Bidang" });
    const versi = (await call(KEPALA_SMP, "POST", `/program/${prg.id}/versi`, {})).body.id as string;
    expect((await call(KEPALA_SMP, "POST", `/program/${prg.id}/versi`, {})).body.error).toBe("versi_masih_diajukan");

    // Members see it; the candidate sees the version and its queue but not the program itself.
    for (const who of [KEPALA_SMP, WAKASEK, KABID, HCM]) expect((await call(who, "GET", `/anggaran-versi/${versi}`)).status, who).toBe(200);
    expect((await call(HCM, "GET", `/program/${prg.id}`)).status).toBe(404);
    expect((await call(KEUANGAN, "GET", `/anggaran-versi/${versi}`)).status).toBe(404);
    expect((await call(KEUANGAN, "GET", `/anggaran-versi/${versi}/ekspor.csv`)).status).toBe(404);
    expect((await call(HCM, "GET", "/persetujuan")).body.menunggu).toMatchObject([{ id: versi, nomor: 1, program: { kode: prg.kode } }]);
    expect((await call(HCM, "GET", "/context")).body.persetujuanMenunggu).toBe(1);
    expect((await call(HCM, "GET", `/anggaran-versi/${versi}`)).body).toMatchObject({ dapatMemutus: true, dapatMenarik: false, ruang: { anggota: false } });

    // Nobody else decides: the submitter (403), other members (403), outsiders (404).
    expect((await call(KEPALA_SMP, "POST", `/anggaran-versi/${versi}/setujui`)).status).toBe(403);
    expect((await call(WAKASEK, "POST", `/anggaran-versi/${versi}/setujui`)).status).toBe(403);
    expect((await call(KEUANGAN, "POST", `/anggaran-versi/${versi}/setujui`)).status).toBe(404);
    expect((await call(KABID, "POST", `/anggaran-versi/${versi}/tarik`)).status).toBe(403);
    expect((await call(HCM, "POST", `/anggaran-versi/${versi}/tarik`)).status).toBe(404);

    // The structure changes after submission: a new pj of the parent room is not in the snapshot,
    // so for this version they are an outsider like anyone else.
    expect((await call(HCM, "POST", `/ruang/${bidang.id}/anggota`, { person_id: KEUANGAN, peran: "pj", alasan: "Tambah pj" })).status).toBe(201);
    expect((await call(KEUANGAN, "POST", `/anggaran-versi/${versi}/setujui`)).status).toBe(404);
    // A candidate who is no longer an active employee cannot decide.
    directoryState.inactive.add(HCM);
    kerja.directory.invalidate();
    expect((await call(HCM, "POST", `/anggaran-versi/${versi}/setujui`)).status).toBe(403);
    directoryState.inactive.delete(HCM);
    kerja.directory.invalidate();

    expect((await call(HCM, "POST", `/anggaran-versi/${versi}/tolak`, {})).status).toBe(400);
    const approved = await call(HCM, "POST", `/anggaran-versi/${versi}/setujui`);
    expect(approved.status).toBe(200);
    expect((await call(HCM, "POST", `/anggaran-versi/${versi}/setujui`)).body.error).toBe("versi_sudah_diputus");
    expect((await call(HCM, "GET", `/anggaran-versi/${versi}`)).status).toBe(200);
    const list = (await call(KABID, "GET", `/program/${prg.id}/versi`)).body;
    expect(list).toMatchObject({ berlaku: { id: versi, nomor: 1, total: 600000 }, dapatMengajukan: false, items: [{ status: "disetujui" }] });
    const aksi = (await pool.query<{ aksi: string }>("SELECT aksi FROM kerja_program_riwayat WHERE program_id = $1 AND aksi LIKE 'versi_%' ORDER BY id", [prg.id])).rows.map((row) => row.aksi);
    expect(aksi).toEqual(["versi_diajukan", "versi_disetujui"]);
  });

  it("§4.1: a version is frozen; revisions are new versions; the newest approved one applies", async () => {
    const { prg, kegiatan, line, baris } = await siapkan();
    await kerja.rooms.adminCreate("operator:test", { jenis: "tetap", unit_id: U_BIDANG, pj: HCM, alasan: "Bidang" });
    const v1 = (await call(WAKASEK, "POST", `/program/${prg.id}/versi`, {})).body.id as string;
    // The worksheet keeps changing; the version does not.
    expect((await call(WAKASEK, "PATCH", `/anggaran/${line}`, { volume: 50 })).status).toBe(200);
    expect((await call(WAKASEK, "POST", `/kegiatan/${kegiatan}/anggaran`, baris({ uraian: "Spanduk", pos: "CETAK", volume: 1, satuan: "lembar", harga_satuan: 250000 }))).status).toBe(201);
    const frozen = (await call(HCM, "GET", `/anggaran-versi/${v1}`)).body;
    expect(frozen).toMatchObject({ total: 600000, kegiatan: [{ nama: "Persiapan", total: 600000, baris: [{ uraian: "Snack peserta", volume: 40, jumlah: 600000 }] }] });

    // The database itself refuses changes to a version and its lines.
    await expect(pool.query("UPDATE kerja_anggaran_versi_baris SET volume = 1 WHERE versi_id = $1", [v1])).rejects.toThrow(/append-only/);
    await expect(pool.query("DELETE FROM kerja_anggaran_versi_baris WHERE versi_id = $1", [v1])).rejects.toThrow(/append-only/);
    await expect(pool.query("UPDATE kerja_anggaran_versi SET total = 1 WHERE id = $1", [v1])).rejects.toThrow(/decision or withdrawal/);
    await expect(pool.query("UPDATE kerja_anggaran_versi SET total = 1, status = 'ditarik', diputus_oleh = diajukan_oleh, diputus_pada = now() WHERE id = $1", [v1])).rejects.toThrow(/frozen/);
    await expect(pool.query("DELETE FROM kerja_anggaran_versi WHERE id = $1", [v1])).rejects.toThrow(/append-only/);
    const copy = (await pool.query("SELECT * FROM kerja_anggaran_versi_baris WHERE versi_id = $1 LIMIT 1", [v1])).rows[0];
    await expect(pool.query(
      `INSERT INTO kerja_anggaran_versi_baris (versi_id, program_kode, unit_id, baris_id, kegiatan_id, kegiatan_nama, kegiatan_urutan, uraian, pos, sumber_dana, volume, satuan, harga_satuan, jumlah, urutan)
       VALUES ($1, $2, $3, gen_random_uuid(), $4, 'x', 0, 'x', 'LAIN', 'UMUM', 1, 'x', 1, 1, 9)`,
      [v1, copy.program_kode, copy.unit_id, copy.kegiatan_id],
    )).rejects.toThrow(/frozen/);
    // Self-approval is refused by the database too, whatever the code does.
    await expect(pool.query("UPDATE kerja_anggaran_versi SET status = 'disetujui', diputus_oleh = diajukan_oleh, diputus_pada = now() WHERE id = $1", [v1])).rejects.toThrow(/check constraint/);

    expect((await call(HCM, "POST", `/anggaran-versi/${v1}/setujui`)).status).toBe(200);
    await expect(pool.query("UPDATE kerja_anggaran_versi SET status = 'ditolak', alasan = 'x' WHERE id = $1", [v1])).rejects.toThrow(/already decided/);

    // Revision: version 2 snapshots today's worksheet; rejected, then version 3 is approved.
    const v2 = (await call(WAKASEK, "POST", `/program/${prg.id}/versi`, {})).body;
    expect(v2.nomor).toBe(2);
    const rejected = await call(HCM, "POST", `/anggaran-versi/${v2.id}/tolak`, { alasan: "Spanduk dipinjam dari yayasan" });
    expect(rejected.body.status).toBe("ditolak");
    expect((await call(WAKASEK, "GET", `/program/${prg.id}/versi`)).body.berlaku).toMatchObject({ id: v1, nomor: 1 });
    const v3 = (await call(WAKASEK, "POST", `/program/${prg.id}/versi`, {})).body;
    expect((await call(HCM, "POST", `/anggaran-versi/${v3.id}/setujui`)).status).toBe(200);
    const list = (await call(WAKASEK, "GET", `/program/${prg.id}/versi`)).body;
    expect(list.berlaku).toMatchObject({ id: v3.id, nomor: 3, total: 1000000 });
    expect(list.items.map((item: { status: string }) => item.status)).toEqual(["disetujui", "ditolak", "disetujui"]);
    expect((await call(WAKASEK, "GET", `/anggaran-versi/${v1}`)).body.berlaku).toBe(false);

    const csv = await call(WAKASEK, "GET", `/anggaran-versi/${v3.id}/ekspor.csv`);
    expect(csv.status).toBe(200);
    expect(csv.raw.headers["content-disposition"]).toBe(`attachment; filename="anggaran-${prg.kode}-v3.csv"`);
    expect(csv.body).toContain("versi=3; status=disetujui");
    expect(csv.body).toContain(`"${prg.kode}";"${U_SMPIT}";"Persiapan";"Spanduk";"CETAK"`);
  });

  it("§4.1: only a non-empty worksheet of an active program in an active room is submitted", async () => {
    const seed = await seedRooms();
    const prg = (await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/program`, { nama: "Kosong" })).body.id as string;
    const empty = await call(WAKASEK, "POST", `/program/${prg}/versi`, {});
    expect(empty.status).toBe(409);
    expect(empty.body.error).toBe("anggaran_kosong");
    expect((await call(KABID, "POST", `/program/${prg}/versi`, {})).status).toBe(403);
    expect((await call(KEUANGAN, "POST", `/program/${prg}/versi`, {})).status).toBe(404);

    const { prg: other } = await siapkanLagi(seed);
    const versi = (await call(WAKASEK, "POST", `/program/${other}/versi`, {})).body.id as string;
    expect((await call(KEPALA_SMP, "PATCH", `/program/${other}`, { status: "selesai" })).status).toBe(200);
    expect((await call(KEPALA_SMP, "POST", `/anggaran-versi/${versi}/setujui`)).body.error).toBe("program_tidak_aktif");
    expect((await call(KEPALA_SMP, "POST", `/anggaran-versi/${versi}/tolak`, { alasan: "Program selesai" })).status).toBe(200);
    expect((await call(WAKASEK, "POST", `/program/${other}/versi`, {})).body.error).toBe("program_tidak_aktif");
  });

  it("review #285: only a decision moves a version, only a candidate decides, and approval needs a live room and access", async () => {
    const { seed, prg } = await siapkan();
    await kerja.rooms.adminCreate("operator:test", { jenis: "tetap", unit_id: U_BIDANG, pj: HCM, alasan: "Bidang" });
    const versi = (await call(WAKASEK, "POST", `/program/${prg.id}/versi`, {})).body.id as string;
    // A pending version cannot be edited in place, nor decided by someone outside the snapshot.
    await expect(pool.query("UPDATE kerja_anggaran_versi SET alasan = 'x' WHERE id = $1", [versi])).rejects.toThrow(/decision or withdrawal/);
    await expect(pool.query("UPDATE kerja_anggaran_versi SET status = 'disetujui', diputus_oleh = $2, diputus_pada = now() WHERE id = $1", [versi, KEUANGAN])).rejects.toThrow(/check constraint/);
    await expect(pool.query("UPDATE kerja_anggaran_versi SET status = 'ditarik', diputus_oleh = $2, diputus_pada = now(), alasan = 'x' WHERE id = $1", [versi, WAKASEK])).rejects.toThrow(/check constraint/);
    const row = (await pool.query("SELECT * FROM kerja_anggaran_versi WHERE id = $1", [versi])).rows[0];
    await expect(pool.query(
      `INSERT INTO kerja_anggaran_versi (id, program_id, program_kode, unit_id, nomor, status, total, diajukan_oleh, penyetuju, penyetuju_dasar, directory_versi, katalog, diputus_oleh, diputus_pada)
       VALUES (gen_random_uuid(), $1, $2, $3, 99, 'disetujui', 1, $4, $5, '{}', 'x', 'x', $6, now())`,
      [row.program_id, row.program_kode, row.unit_id, WAKASEK, [HCM], HCM],
    )).rejects.toThrow(/inserted as diajukan/);
    expect(row.katalog).toBe("DIM-001 r0");

    // A candidate whose Kerja access was revoked cannot decide.
    allowed.delete(`sub-${HCM.slice(-4)}`);
    expect((await call(HCM, "POST", `/anggaran-versi/${versi}/setujui`)).status).toBe(403);
    allowed.add(`sub-${HCM.slice(-4)}`);

    // An archived room's version can be rejected, not approved.
    expect((await call(KEPALA_SMP, "PATCH", `/ruang/${seed.smp}`, { status: "arsip", alasan: "Tutup tahun" })).status).toBe(200);
    expect((await call(HCM, "POST", `/anggaran-versi/${versi}/setujui`)).body.error).toBe("ruang_diarsipkan");
    expect((await call(HCM, "POST", `/anggaran-versi/${versi}/tolak`, { alasan: "Ruang ditutup" })).status).toBe(200);
    const history = (await pool.query("SELECT baru FROM kerja_program_riwayat WHERE program_id = $1 AND aksi = 'versi_ditolak'", [prg.id])).rows[0].baru;
    expect(history).toEqual({ versi_id: versi, nomor: 1, alasan_diisi: true });
    const queue = (await call(HCM, "GET", "/persetujuan")).body;
    expect(queue.menunggu).toEqual([]);
    expect(queue.diputus).toMatchObject([{ id: versi, status: "ditolak" }]);
  });

  async function siapkanLagi(seed: Awaited<ReturnType<typeof seedRooms>>) {
    const prg = (await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/program`, { nama: "Wisuda" })).body.id as string;
    const kegiatan = (await call(WAKASEK, "POST", `/program/${prg}/kegiatan`, { nama: "Gladi" })).body.id as string;
    await call(WAKASEK, "POST", `/kegiatan/${kegiatan}/anggaran`, { uraian: "Sewa tenda", pos: "SEWA", sumber_dana: "UMUM", volume: 1, satuan: "paket", harga_satuan: 2000000 });
    return { prg };
  }
});

describe("KERJA-IMPL-006 indikator (tahap C)", () => {
  async function siapkan() {
    const seed = await seedRooms();
    const prg = (await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/program`, { nama: "Tahfizh intensif" })).body as { id: string; kode: string };
    return { seed, prg };
  }

  it("§5.3: members define indicators and record values; reviewers read; outsiders get 404; closed programs read only", async () => {
    const { seed, prg } = await siapkan();
    const body = { nama: "Santri hafal 1 juz", satuan: "santri", periode_jenis: "semester", arah: "naik" };
    expect((await call(KEUANGAN, "POST", `/program/${prg.id}/indikator`, body)).status).toBe(404);
    expect((await call(KABID, "POST", `/program/${prg.id}/indikator`, body)).status).toBe(403);
    const created = await call(WAKASEK, "POST", `/program/${prg.id}/indikator`, body);
    expect(created.status).toBe(201);
    const id = created.body.id as string;
    for (const [method, path, payload] of [
      ["PATCH", `/indikator/${id}`, { nama: "x" }],
      ["POST", `/indikator/${id}/nilai`, { jenis: "target", periode: "2026-07-01", nilai: 20 }],
    ] as Array<["PATCH" | "POST", string, Record<string, unknown>]>) {
      expect((await call(KEUANGAN, method, path, payload)).status, path).toBe(404);
      expect((await call(KABID, method, path, payload)).status, path).toBe(403);
    }
    expect((await call(KEUANGAN, "GET", `/program/${prg.id}/indikator`)).status).toBe(404);
    expect((await call(KEUANGAN, "GET", `/indikator/${id}/nilai`)).status).toBe(404);
    expect((await call(KABID, "GET", `/program/${prg.id}/indikator`)).body).toMatchObject({ dapatKerja: false, items: [{ id, nama: "Santri hafal 1 juz" }] });
    expect((await call(WAKASEK, "POST", `/indikator/${id}/nilai`, { jenis: "target", periode: "2026-07-01", nilai: 20 })).status).toBe(201);

    expect((await call(KEPALA_SMP, "PATCH", `/program/${prg.id}`, { status: "selesai" })).status).toBe(200);
    expect((await call(WAKASEK, "POST", `/indikator/${id}/nilai`, { jenis: "aktual", periode: "2026-07-01", nilai: 22 })).body.error).toBe("program_tidak_aktif");
    expect((await call(WAKASEK, "POST", `/program/${prg.id}/indikator`, body)).body.error).toBe("program_tidak_aktif");
    expect((await call(KEPALA_SMP, "PATCH", `/ruang/${seed.smp}`, { status: "arsip", alasan: "Tutup tahun" })).status).toBe(200);
    expect((await call(WAKASEK, "PATCH", `/indikator/${id}`, { nama: "x" })).body.error).toBe("ruang_diarsipkan");
    expect((await call(KABID, "GET", `/program/${prg.id}/indikator`)).status).toBe(200);
  });

  it("§5.1: values are only added, periods start where their kind starts, and the kind is fixed once values exist", async () => {
    const { prg } = await siapkan();
    const id = (await call(WAKASEK, "POST", `/program/${prg.id}/indikator`, { nama: "Rata-rata nilai ujian", satuan: "nilai", periode_jenis: "triwulan", arah: "naik" })).body.id as string;
    for (const periode of ["2026-02-01", "2026-04-15"]) {
      const refused = await call(WAKASEK, "POST", `/indikator/${id}/nilai`, { jenis: "aktual", periode, nilai: 70 });
      expect(refused.status, periode).toBe(400);
    }
    // Review #288: an actual for a period that has not started (today is 10 Nov 2026) is refused.
    const future = await call(WAKASEK, "POST", `/indikator/${id}/nilai`, { jenis: "aktual", periode: "2027-01-01", nilai: 70 });
    expect([future.status, future.body.error]).toEqual([400, "periode_tidak_sah"]);
    expect((await call(WAKASEK, "POST", `/indikator/${id}/nilai`, { jenis: "aktual", periode: "2026-04-01", nilai: 70.25 })).status).toBe(201);
    expect((await call(WAKASEK, "POST", `/indikator/${id}/nilai`, { jenis: "aktual", periode: "2026-04-01", nilai: 71.5, catatan: "Koreksi rekap" })).status).toBe(201);

    const rows = (await pool.query("SELECT id FROM kerja_indikator_nilai WHERE indikator_id = $1 ORDER BY id", [id])).rows;
    expect(rows).toHaveLength(2);
    await expect(pool.query("UPDATE kerja_indikator_nilai SET nilai = 1 WHERE id = $1", [rows[0].id])).rejects.toThrow(/append-only/);
    await expect(pool.query("DELETE FROM kerja_indikator_nilai WHERE id = $1", [rows[0].id])).rejects.toThrow(/append-only/);
    await expect(pool.query("INSERT INTO kerja_indikator_nilai (indikator_id, jenis, periode, nilai, dicatat_oleh) VALUES ($1, 'aktual', '2026-05-01', 1, 'x')", [id])).rejects.toThrow(/not the start/);
    await expect(pool.query("UPDATE kerja_indikator SET periode_jenis = 'bulan' WHERE id = $1", [id])).rejects.toThrow(/period kind is fixed/);
    const fixed = await call(WAKASEK, "PATCH", `/indikator/${id}`, { periode_jenis: "bulan" });
    expect(fixed.status).toBe(409);
    expect(fixed.body.error).toBe("periode_tetap");

    const history = (await call(KABID, "GET", `/indikator/${id}/nilai`)).body;
    expect(history.items.map((item: { nilai: number; catatan: string }) => [item.nilai, item.catatan])).toEqual([[71.5, "Koreksi rekap"], [70.25, ""]]);
    expect(history.items[0].dicatatOleh).toMatchObject({ id: WAKASEK, nama: "Wakasek Bersama" });
    const aksi = (await pool.query<{ aksi: string }>("SELECT aksi FROM kerja_program_riwayat WHERE program_id = $1 ORDER BY id", [prg.id])).rows.map((row) => row.aksi);
    expect(aksi).toEqual(["dibuat", "indikator_dibuat", "nilai_dicatat", "nilai_dicatat"]);

    // An inactive indicator takes no new values but keeps its history.
    expect((await call(WAKASEK, "PATCH", `/indikator/${id}`, { aktif: false })).status).toBe(200);
    expect((await call(WAKASEK, "POST", `/indikator/${id}/nilai`, { jenis: "aktual", periode: "2026-07-01", nilai: 72 })).body.error).toBe("indikator_nonaktif");
  });

  it("§5.2: capaian for rising and falling indicators, the nearest target without actuals, and the count on the program list", async () => {
    const { seed, prg } = await siapkan();
    const naik = (await call(WAKASEK, "POST", `/program/${prg.id}/indikator`, { nama: "Santri hafal 1 juz", satuan: "santri", periode_jenis: "semester", arah: "naik" })).body.id as string;
    const turun = (await call(WAKASEK, "POST", `/program/${prg.id}/indikator`, { nama: "Santri absen", satuan: "%", periode_jenis: "semester", arah: "turun" })).body.id as string;
    const kosong = (await call(WAKASEK, "POST", `/program/${prg.id}/indikator`, { nama: "Wisudawan", satuan: "santri", periode_jenis: "tahun", arah: "naik" })).body.id as string;
    const catat = (id: string, jenis: string, periode: string, nilai: number) => call(WAKASEK, "POST", `/indikator/${id}/nilai`, { jenis, periode, nilai });
    await catat(naik, "baseline", "2026-01-01", 10);
    await catat(naik, "target", "2026-01-01", 20);
    await catat(naik, "target", "2026-07-01", 30);
    await catat(naik, "aktual", "2026-01-01", 25);
    await catat(turun, "baseline", "2026-01-01", 12);
    await catat(turun, "target", "2026-07-01", 4);
    await catat(turun, "aktual", "2026-07-01", 6);
    await catat(kosong, "target", "2026-01-01", 40);

    const list = (await call(KABID, "GET", `/program/${prg.id}/indikator`)).body.items as Array<Record<string, unknown>>;
    const byId = new Map(list.map((item) => [item.id, item]));
    // Rising: (25 − 10) ÷ (20 − 10) = 150%, reached.
    expect(byId.get(naik)).toMatchObject({ baseline: { periode: "2026-01-01", nilai: 10 }, target: { periode: "2026-01-01", nilai: 20 }, aktual: { periode: "2026-01-01", nilai: 25 }, capaian: 150, tercapai: true });
    // Falling: (6 − 12) ÷ (4 − 12) = 75%, not reached.
    expect(byId.get(turun)).toMatchObject({ capaian: 75, tercapai: false });
    // No actual yet: the nearest target, no capaian.
    expect(byId.get(kosong)).toMatchObject({ aktual: null, target: { periode: "2026-01-01", nilai: 40 }, capaian: null, tercapai: false });

    // A correction replaces the period's value in the summary.
    await catat(turun, "aktual", "2026-07-01", 3);
    expect(((await call(KABID, "GET", `/program/${prg.id}/indikator`)).body.items as Array<Record<string, unknown>>).find((item) => item.id === turun)).toMatchObject({ capaian: 112.5, tercapai: true });

    const program = (await call(KABID, "GET", `/ruang/${seed.smp}/program`)).body.items.find((item: { id: string }) => item.id === prg.id);
    expect(program.indikator).toEqual({ total: 3, tercapai: 2 });
  });
});

/**
 * KERJA-IMPL-003 (R2.1): request doors.
 *
 * Every other suite here checks what a member may do. This one checks what a NON-member may see,
 * which is the whole risk of the release: rights that attach to a card, held by someone the room
 * has not let in. Each test names the §10 clause it stands for.
 */
describe("KERJA-IMPL-003 — pintu permintaan", () => {
  /** Marketing stands in for SMPIT: the room with the door. KEUANGAN and HCM are outsiders. */
  async function seedPintu() {
    const seed = await seedRooms();
    const kolomMasuk = seed.smpBoard.kolom[0].id as string;
    const kolomJalan = seed.smpBoard.kolom[1].id as string;
    const pintu = (await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/pintu`, {
      nama: "Permintaan desain", uraian_baku: "<p>Tuliskan keperluannya.</p>",
      papan_id: seed.smpBoard.id, kolom_masuk_id: kolomMasuk,
    })).body.id as string;
    const isian = (await call(KEPALA_SMP, "POST", `/pintu/${pintu}/isian`, {
      nama: "Ukuran", jenis: "pilihan", wajib: true, pilihan: ["A3", "Banner"],
    })).body.id as string;
    expect((await call(KEPALA_SMP, "PATCH", `/pintu/${pintu}`, { aktif: true })).status).toBe(200);
    return { ...seed, pintu, isian, kolomMasuk, kolomJalan };
  }

  async function ajukan(who: string, pintu: string, isian: string, judul = "Poster SPP") {
    const response = await call(who, "POST", `/permintaan/pintu/${pintu}`, { judul, isian: { [isian]: ["A3"] } });
    expect(response.status).toBe(201);
    return response.body.id as string;
  }

  it("pengaju bukan anggota bisa mengajukan, dan kartunya lahir di kolom masuk pintu", async () => {
    const seed = await seedPintu();
    // Keuangan cannot see the room at all, before or after.
    expect((await call(KEUANGAN, "GET", `/ruang/${seed.smp}`)).status).toBe(404);
    const id = await ajukan(KEUANGAN, seed.pintu, seed.isian);
    const kartu = await pool.query<{ kolom_id: string; pengaju: string; masuk_kolom_id: string }>(
      "SELECT kolom_id, pengaju, masuk_kolom_id FROM kerja_kartu WHERE id = $1", [id],
    );
    expect(kartu.rows[0]).toMatchObject({ kolom_id: seed.kolomMasuk, pengaju: KEUANGAN, masuk_kolom_id: seed.kolomMasuk });
    expect((await call(KEUANGAN, "GET", `/ruang/${seed.smp}`)).status).toBe(404);
    expect((await call(KEUANGAN, "GET", `/kartu/${id}`)).status).toBe(404);
  });

  /** §10 nomor 1: the one query without a room filter, and the filter it has instead. */
  it("dua pengaju tidak saling melihat permintaan", async () => {
    const seed = await seedPintu();
    const punyaKeuangan = await ajukan(KEUANGAN, seed.pintu, seed.isian, "Poster Keuangan");
    const punyaHcm = await ajukan(HCM, seed.pintu, seed.isian, "Poster HCM");
    expect((await call(KEUANGAN, "GET", "/permintaan")).body.permintaan.map((row: { judul: string }) => row.judul)).toEqual(["Poster Keuangan"]);
    expect((await call(HCM, "GET", "/permintaan")).body.permintaan.map((row: { judul: string }) => row.judul)).toEqual(["Poster HCM"]);
    expect((await call(KEUANGAN, "GET", `/permintaan/${punyaHcm}`)).status).toBe(404);
    expect((await call(HCM, "GET", `/permintaan/${punyaKeuangan}`)).status).toBe(404);
  });

  /**
   * §10 nomor 2. The control D-1 rests on, and it has to be recursive: a top-level key comparison
   * would wave through `penanggungJawab: [{ nama, id, aktif }]` — the shape of personRef, the
   * obvious thing to reuse — and every other field hung inside an array.
   */
  it("respons pengaju persis sesuai daftar izin §6.1, di setiap tingkat", async () => {
    const seed = await seedPintu();
    const id = await ajukan(KEUANGAN, seed.pintu, seed.isian);
    await call(KEPALA_SMP, "POST", `/kartu/${id}/orang`, { orang: [WAKASEK] });
    await call(KEPALA_SMP, "POST", `/kartu/${id}/komentar`, { isi: "<p>untuk pengaju</p>", untuk_pengaju: true });
    const body = (await call(KEUANGAN, "GET", `/permintaan/${id}`)).body;

    expect(Object.keys(body).sort()).toEqual([
      "bolehBatal", "diarsipkan", "dimintaPada", "id", "isian", "judul", "komentar",
      "lampiran", "penanggungJawab", "pintu", "selesai", "status", "tenggatPada", "uraian",
    ]);
    expect(Object.keys(body.pintu).sort()).toEqual(["id", "nama", "ruangNama"]);
    for (const person of body.penanggungJawab) expect(Object.keys(person)).toEqual(["nama"]);
    for (const value of body.isian) expect(Object.keys(value).sort()).toEqual(["jenis", "nama", "nilai"]);
    for (const comment of body.komentar) {
      expect(Object.keys(comment).sort()).toEqual(["dibuatPada", "id", "indukId", "isi", "penulisNama"]);
    }
    // No person id anywhere in the tree, whatever shape it took.
    expect(JSON.stringify(body)).not.toContain("hcis:employee:");
  });

  /** §10 nomor 4 and 5: the two things a card carries that would give the room away. */
  it("komentar internal dan nama kolom tidak pernah sampai ke pengaju", async () => {
    const seed = await seedPintu();
    const id = await ajukan(KEUANGAN, seed.pintu, seed.isian);
    await call(KEPALA_SMP, "POST", `/kartu/${id}/komentar`, { isi: "<p>rahasiabatinunik</p>" });
    await call(KEPALA_SMP, "PATCH", `/kolom/${seed.kolomJalan}`, { nama: "kolomnamaunik" });
    await call(KEPALA_SMP, "POST", `/kartu/${id}/pindah`, { kolom_id: seed.kolomJalan, indeks: 0 });

    const body = JSON.stringify((await call(KEUANGAN, "GET", `/permintaan/${id}`)).body);
    expect(body).not.toContain("rahasiabatinunik");
    expect(body).not.toContain("kolomnamaunik");
    expect(JSON.parse(body).status).toBe("dikerjakan");
    expect(JSON.stringify((await call(KEUANGAN, "GET", "/permintaan/notifikasi")).body)).not.toContain("kolomnamaunik");
  });

  /**
   * D-10. `sanitizeForDisplay` keeps every well-formed mention on purpose, so one member comment
   * "@Wakasek, sudah saya kirim" on the requester lane would hand the requester a Directory
   * person id and proof of who belongs to a room they are denied.
   */
  it("sebutan diratakan: nama tinggal, person id tidak ikut", async () => {
    const seed = await seedPintu();
    const id = await ajukan(KEUANGAN, seed.pintu, seed.isian);
    await call(KEPALA_SMP, "POST", `/kartu/${id}/komentar`, {
      isi: `<p>Halo <span data-sebut="${WAKASEK}">Wakasek Bersama</span>, sudah saya kirim</p>`,
      untuk_pengaju: true,
    });
    const komentar = (await call(KEUANGAN, "GET", `/permintaan/${id}`)).body.komentar;
    expect(komentar).toHaveLength(1);
    expect(komentar[0].isi).toContain("Wakasek Bersama");
    expect(komentar[0].isi).not.toContain("data-sebut");
    expect(komentar[0].isi).not.toContain(WAKASEK);
  });

  /**
   * The other direction, and the worse one: a mention that survives only when its target is a
   * member turns the description into a membership oracle and a way to push notifications into a
   * closed room.
   */
  it("sebutan dari pengaju tidak tersimpan dan tidak memberi tahu siapa pun", async () => {
    const seed = await seedPintu();
    const response = await call(KEUANGAN, "POST", `/permintaan/pintu/${seed.pintu}`, {
      judul: "Poster", isian: { [seed.isian]: ["A3"] },
      uraian: `<p>Tolong <span data-sebut="${WAKASEK}">Wakasek</span> bantu</p>`,
    });
    expect(response.status).toBe(201);
    const stored = await pool.query<{ uraian: string }>("SELECT uraian FROM kerja_kartu WHERE id = $1", [response.body.id]);
    expect(stored.rows[0]!.uraian).not.toContain("data-sebut");
    const notif = await pool.query("SELECT 1 FROM kerja_notifikasi WHERE kartu_id = $1 AND jenis = 'sebutan'", [response.body.id]);
    expect(notif.rowCount).toBe(0);
  });

  /** §10 nomor 8: everything but the five fields is ignored, and ignored means ignored. */
  it("badan pengajuan yang berniat jahat tidak berpengaruh", async () => {
    const seed = await seedPintu();
    const response = await call(KEUANGAN, "POST", `/permintaan/pintu/${seed.pintu}`, {
      judul: "Poster", isian: { [seed.isian]: ["A3"] },
      kolom_id: seed.kolomJalan, kolomId: seed.kolomJalan, papan_id: seed.pkbmBoard.id,
      pengaju: KEPALA_SMP, tenggat_pada: "2026-12-31T00:00:00Z", tenggatPada: "2026-12-31T00:00:00Z",
      posisi: 1, arsip: true, selesai_jenis: "tuntas", orang: [KEPALA_SMP],
    });
    expect(response.status).toBe(201);
    const row = (await pool.query<{ kolom_id: string; pengaju: string; tenggat_pada: Date | null; arsip: boolean; selesai_jenis: string | null }>(
      "SELECT kolom_id, pengaju, tenggat_pada, arsip, selesai_jenis FROM kerja_kartu WHERE id = $1", [response.body.id],
    )).rows[0]!;
    expect(row).toMatchObject({ kolom_id: seed.kolomMasuk, pengaju: KEUANGAN, tenggat_pada: null, arsip: false, selesai_jenis: null });
    expect((await pool.query("SELECT 1 FROM kerja_kartu_orang WHERE kartu_id = $1", [response.body.id])).rowCount).toBe(0);
  });

  /** §10 nomor 9: a shut door, a deleted door and an archived room are one answer, not three. */
  it("pintu nonaktif, terhapus, dan ruang arsip menjawab 404", async () => {
    const seed = await seedPintu();
    expect((await call(KEUANGAN, "GET", "/permintaan/pintu")).body.pintu).toHaveLength(1);

    expect((await call(KEPALA_SMP, "PATCH", `/pintu/${seed.pintu}`, { aktif: false })).status).toBe(200);
    expect((await call(KEUANGAN, "GET", "/permintaan/pintu")).body.pintu).toHaveLength(0);
    expect((await call(KEUANGAN, "POST", `/permintaan/pintu/${seed.pintu}`, { judul: "x" })).status).toBe(404);

    expect((await call(KEPALA_SMP, "PATCH", `/pintu/${seed.pintu}`, { aktif: true })).status).toBe(200);
    await pool.query("UPDATE kerja_ruang SET status = 'arsip' WHERE id = $1", [seed.smp]);
    // The door is still active; the room is not. Listing it would publish the room's name on the
    // one screen every requester sees, for a door that answers 404.
    expect((await call(KEUANGAN, "GET", "/permintaan/pintu")).body.pintu).toHaveLength(0);
    expect((await call(KEUANGAN, "POST", `/permintaan/pintu/${seed.pintu}`, { judul: "x" })).status).toBe(404);

    await pool.query("UPDATE kerja_ruang SET status = 'aktif' WHERE id = $1", [seed.smp]);
    expect((await call(KEPALA_SMP, "DELETE", `/pintu/${seed.pintu}`)).status).toBe(200);
    expect((await call(KEUANGAN, "GET", "/permintaan/pintu")).body.pintu).toHaveLength(0);
    expect((await call(KEUANGAN, "POST", `/permintaan/pintu/${seed.pintu}`, { judul: "x" })).status).toBe(404);
  });

  it("isian wajib yang kosong ditolak, dan pilihan di luar daftar ditolak", async () => {
    const seed = await seedPintu();
    expect((await call(KEUANGAN, "POST", `/permintaan/pintu/${seed.pintu}`, { judul: "Tanpa ukuran" })).status).toBe(400);
    const salah = await call(KEUANGAN, "POST", `/permintaan/pintu/${seed.pintu}`, { judul: "x", isian: { [seed.isian]: ["A1"] } });
    expect(salah.status).toBe(400);
  });

  /** §10 nomor 10 / D-8. The limit is a policy number, so it is env, not a constant. */
  it("batas pengajuan harian ditegakkan", async () => {
    const seed = await seedPintu();
    activeConfig.pintuBatasHarian = 2;
    await ajukan(KEUANGAN, seed.pintu, seed.isian, "satu");
    await ajukan(KEUANGAN, seed.pintu, seed.isian, "dua");
    const ketiga = await call(KEUANGAN, "POST", `/permintaan/pintu/${seed.pintu}`, { judul: "tiga", isian: { [seed.isian]: ["A3"] } });
    expect(ketiga.status).toBe(429);
    expect(ketiga.body.error).toBe("batas_pengajuan");
    // Another requester still has their own allowance.
    await ajukan(HCM, seed.pintu, seed.isian, "punya hcm");
  });

  /** §5.4 and the CHECK in 0041: three ways to close, one rule. */
  it("menolak permintaan tanpa alasan ditolak lewat ketiga jalan", async () => {
    const seed = await seedPintu();
    const id = await ajukan(KEUANGAN, seed.pintu, seed.isian);
    const papan = (await call(KEPALA_SMP, "POST", `/papan/${seed.smpBoard.id}/kolom`, { nama: "Ditolak", kategori: "batal" })).body;
    const kolomBatal = papan.kolom.find((kolom: { nama: string }) => kolom.nama === "Ditolak").id as string;

    expect((await call(KEPALA_SMP, "POST", `/kartu/${id}/tutup`, { jenis: "batal" })).status).toBe(409);
    expect((await call(KEPALA_SMP, "POST", `/kartu/${id}/pindah`, { kolom_id: kolomBatal, indeks: 0 })).status).toBe(409);
    const massal = await call(KEPALA_SMP, "POST", "/massal", { kartu: [id], tindakan: "tutup", jenis: "batal" });
    expect(massal.status).toBe(200);
    expect(massal.body).toMatchObject({ diubah: 0, dilewati: 1 });
    expect((await pool.query<{ selesai_jenis: string | null }>("SELECT selesai_jenis FROM kerja_kartu WHERE id = $1", [id])).rows[0]!.selesai_jenis).toBeNull();

    // With a reason it goes through, and the requester reads the reason.
    expect((await call(KEPALA_SMP, "POST", `/kartu/${id}/tutup`, { jenis: "batal", alasan: "Tidak ada desainer bulan ini." })).status).toBe(200);
    const body = (await call(KEUANGAN, "GET", `/permintaan/${id}`)).body;
    expect(body.status).toBe("selesai");
    expect(body.selesai.alasan).toBe("Tidak ada desainer bulan ini.");
  });

  /** D-11: "never left", not "is in". Moving a card back to intake must not reopen the button. */
  it("pengaju hanya bisa membatalkan sebelum kartunya ditangani", async () => {
    const seed = await seedPintu();
    const id = await ajukan(KEUANGAN, seed.pintu, seed.isian);
    expect((await call(KEUANGAN, "GET", `/permintaan/${id}`)).body.bolehBatal).toBe(true);

    expect((await call(KEPALA_SMP, "POST", `/kartu/${id}/pindah`, { kolom_id: seed.kolomJalan, indeks: 0 })).status).toBe(200);
    expect((await call(KEPALA_SMP, "POST", `/kartu/${id}/pindah`, { kolom_id: seed.kolomMasuk, indeks: 0 })).status).toBe(200);

    expect((await call(KEUANGAN, "GET", `/permintaan/${id}`)).body.bolehBatal).toBe(false);
    expect((await call(KEUANGAN, "POST", `/permintaan/${id}/batal`)).status).toBe(409);
  });

  it("pembatalan menutup kartu dengan alasan, bukan menghapusnya", async () => {
    const seed = await seedPintu();
    const id = await ajukan(KEUANGAN, seed.pintu, seed.isian);
    expect((await call(KEUANGAN, "POST", `/permintaan/${id}/batal`)).status).toBe(200);
    const row = (await pool.query<{ selesai_jenis: string; selesai_alasan: string; arsip: boolean }>(
      "SELECT selesai_jenis, selesai_alasan, arsip FROM kerja_kartu WHERE id = $1", [id],
    )).rows[0]!;
    expect(row).toMatchObject({ selesai_jenis: "batal", arsip: false });
    expect(row.selesai_alasan).toContain("pengaju");
    expect((await call(KEPALA_SMP, "GET", `/kartu/${id}`)).status).toBe(200);
  });

  /** §6.4 / D-12, both directions. */
  it("pengaju menerima notifikasinya sendiri dan tidak pernah sebutan internal", async () => {
    const seed = await seedPintu();
    const id = await ajukan(KEUANGAN, seed.pintu, seed.isian);
    await pool.query("INSERT INTO kerja_notifikasi (id, person_id, jenis, kartu_id) VALUES (gen_random_uuid(), $1, 'pengaju_komentar', $2)", [KEUANGAN, id]);
    const notif = (await call(KEUANGAN, "GET", "/permintaan/notifikasi")).body;
    expect(notif.items).toHaveLength(1);
    expect(Object.keys(notif.items[0]).sort()).toEqual([
      "dibacaPada", "dibuatPada", "id", "jenis", "judul", "permintaanId", "pintuNama", "status",
    ]);
    // The database refuses an internal row addressed to the requester, so it cannot even exist.
    await expect(pool.query(
      "INSERT INTO kerja_notifikasi (id, person_id, jenis, kartu_id) VALUES (gen_random_uuid(), $1, 'sebutan', $2)", [KEUANGAN, id],
    )).rejects.toThrow();
  });

  it("kartu yang disalin tidak membawa pengaju", async () => {
    const seed = await seedPintu();
    const id = await ajukan(KEUANGAN, seed.pintu, seed.isian);
    const salinan = (await call(KEPALA_SMP, "POST", `/kartu/${id}/salin`, {})).body.id;
    const row = (await pool.query<{ pengaju: string | null; pintu_id: string | null }>(
      "SELECT pengaju, pintu_id FROM kerja_kartu WHERE id = $1", [salinan],
    )).rows[0]!;
    expect(row).toMatchObject({ pengaju: null, pintu_id: null });
    expect((await call(KEUANGAN, "GET", `/permintaan/${salinan}`)).status).toBe(404);
  });

  /** §10 nomor 11: the platform guard, unchanged by this release. */
  it("pengaju yang kehilangan akses aplikasi ditolak", async () => {
    const seed = await seedPintu();
    const id = await ajukan(KEUANGAN, seed.pintu, seed.isian);
    allowed.delete(`sub-${KEUANGAN.slice(-4)}`);
    expect((await call(KEUANGAN, "GET", `/permintaan/${id}`)).status).toBe(403);
    expect((await call(KEUANGAN, "GET", "/permintaan/pintu")).status).toBe(403);
  });

  /** D-7: off is the same 404 a stranger already gets, and R2 is untouched. */
  it("dengan sakelar mati seluruh jalur menjawab 404", async () => {
    const seed = await seedPintu();
    const id = await ajukan(KEUANGAN, seed.pintu, seed.isian);
    activeConfig.pintuAktif = false;
    for (const path of ["/permintaan/pintu", "/permintaan", "/permintaan/notifikasi", `/permintaan/${id}`, `/ruang/${seed.smp}/pintu`]) {
      expect((await call(KEUANGAN, "GET", path)).status).toBe(404);
    }
    expect((await call(KEUANGAN, "POST", `/permintaan/pintu/${seed.pintu}`, { judul: "x" })).status).toBe(404);
    expect((await call(KEUANGAN, "GET", `/permintaan/lampiran/${randomUUID()}`)).status).toBe(404);
    expect((await upload(KEUANGAN, `/permintaan/${id}/lampiran`, "x.txt", Buffer.from("x"))).status).toBe(404);
    // R2 keeps working exactly as before.
    expect((await call(KEPALA_SMP, "GET", `/ruang/${seed.smp}`)).status).toBe(200);
    expect((await call(KEPALA_SMP, "GET", `/kartu/${id}`)).status).toBe(200);
  });

  it("isian yang sudah dipakai tidak bisa berganti tipe, dan pilihannya hanya bisa ditambah", async () => {
    const seed = await seedPintu();
    await ajukan(KEUANGAN, seed.pintu, seed.isian);
    expect((await call(KEPALA_SMP, "PATCH", `/isian/${seed.isian}`, { jenis: "teks", pilihan: [] })).status).toBe(400);
    expect((await call(KEPALA_SMP, "PATCH", `/isian/${seed.isian}`, { pilihan: ["Banner"] })).status).toBe(409);
    expect((await call(KEPALA_SMP, "PATCH", `/isian/${seed.isian}`, { pilihan: ["A3", "Banner", "Feed IG"] })).status).toBe(200);
  });

  /** §7.3 and §7.4: a requester's own file, and a member's file only once it is marked. */
  it("lampiran pengaju: miliknya sendiri selalu terlihat, milik anggota hanya bila ditandai", async () => {
    const seed = await seedPintu();
    const id = await ajukan(KEUANGAN, seed.pintu, seed.isian);

    const punyaPengaju = await upload(KEUANGAN, `/permintaan/${id}/lampiran`, "brief.txt", Buffer.from("brief dari keuangan"));
    expect(punyaPengaju.status).toBe(201);
    const punyaAnggota = await upload(KEPALA_SMP, `/kartu/${id}/lampiran`, "draf-internal.txt", Buffer.from("draf internal"));
    expect(punyaAnggota.status).toBe(201);

    // Only the requester's own file so far: nobody marked the member's.
    let detail = (await call(KEUANGAN, "GET", `/permintaan/${id}`)).body;
    expect(detail.lampiran.map((file: { nama: string }) => file.nama)).toEqual(["brief.txt"]);
    expect(detail.lampiran[0].milikSaya).toBe(true);
    expect((await call(KEUANGAN, "GET", `/permintaan/lampiran/${punyaAnggota.body.id}`)).status).toBe(404);

    expect((await call(KEPALA_SMP, "POST", `/lampiran/${punyaAnggota.body.id}/untuk-pengaju`, { untukPengaju: true })).status).toBe(200);
    detail = (await call(KEUANGAN, "GET", `/permintaan/${id}`)).body;
    expect(detail.lampiran.map((file: { nama: string }) => file.nama).sort()).toEqual(["brief.txt", "draf-internal.txt"]);

    const unduh = await call(KEUANGAN, "GET", `/permintaan/lampiran/${punyaAnggota.body.id}`);
    expect(unduh.status).toBe(200);
    // The same headers the member path carries, because it is the same function.
    expect(unduh.raw.headers["content-security-policy"]).toContain("sandbox");
    expect(unduh.raw.headers["x-content-type-options"]).toBe("nosniff");
    expect(unduh.raw.headers["content-disposition"]).toContain("attachment");

    // Taking the mark back takes the file away again.
    expect((await call(KEPALA_SMP, "POST", `/lampiran/${punyaAnggota.body.id}/untuk-pengaju`, { untukPengaju: false })).status).toBe(200);
    expect((await call(KEUANGAN, "GET", `/permintaan/lampiran/${punyaAnggota.body.id}`)).status).toBe(404);
  });

  it("pengaju lain tidak bisa mengunduh lampiran yang ditandai di kartu bukan miliknya", async () => {
    const seed = await seedPintu();
    const punyaKeuangan = await ajukan(KEUANGAN, seed.pintu, seed.isian, "Poster Keuangan");
    await ajukan(HCM, seed.pintu, seed.isian, "Poster HCM");
    const file = await upload(KEPALA_SMP, `/kartu/${punyaKeuangan}/lampiran`, "hasil.txt", Buffer.from("hasil"));
    expect((await call(KEPALA_SMP, "POST", `/lampiran/${file.body.id}/untuk-pengaju`, { untukPengaju: true })).status).toBe(200);

    expect((await call(KEUANGAN, "GET", `/permintaan/lampiran/${file.body.id}`)).status).toBe(200);
    expect((await call(HCM, "GET", `/permintaan/lampiran/${file.body.id}`)).status).toBe(404);
    // And the member path is still closed to both of them.
    expect((await call(KEUANGAN, "GET", `/lampiran/${file.body.id}`)).status).toBe(404);
  });

  it("unggahan pengaju ditolak setelah permintaan ditutup, dan di luar batas", async () => {
    const seed = await seedPintu();
    const id = await ajukan(KEUANGAN, seed.pintu, seed.isian);
    activeConfig.pintuBatasLampiran = 1;
    expect((await upload(KEUANGAN, `/permintaan/${id}/lampiran`, "satu.txt", Buffer.from("satu"))).status).toBe(201);
    expect((await upload(KEUANGAN, `/permintaan/${id}/lampiran`, "dua.txt", Buffer.from("dua"))).status).toBe(409);

    activeConfig.pintuBatasLampiran = 10;
    expect((await call(KEPALA_SMP, "POST", `/kartu/${id}/tutup`, { jenis: "tuntas" })).status).toBe(200);
    expect((await upload(KEUANGAN, `/permintaan/${id}/lampiran`, "telat.txt", Buffer.from("telat"))).status).toBe(409);
    // Someone else's card is not theirs to upload to, closed or not.
    const punyaHcm = await ajukan(HCM, seed.pintu, seed.isian, "Poster HCM");
    expect((await upload(KEUANGAN, `/permintaan/${punyaHcm}/lampiran`, "nyelonong.txt", Buffer.from("x"))).status).toBe(404);
  });

  /**
   * §10 nomor 2 again, on a CLOSED card. The open-card check above never compares `selesai`,
   * because it is null there — so adding `selesai.oleh: actorRef(...)`, the shape `kartu.detail`
   * already uses and the likeliest copy-paste, would pass that test and ship a Directory person
   * id to the requester.
   */
  it("respons pengaju yang sudah ditutup juga persis sesuai daftar izin", async () => {
    const seed = await seedPintu();
    const id = await ajukan(KEUANGAN, seed.pintu, seed.isian);
    expect((await call(KEPALA_SMP, "POST", `/kartu/${id}/tutup`, { jenis: "batal", alasan: "Tidak ada desainer." })).status).toBe(200);
    const body = (await call(KEUANGAN, "GET", `/permintaan/${id}`)).body;
    expect(body.selesai).not.toBeNull();
    expect(Object.keys(body.selesai).sort()).toEqual(["alasan", "jenis", "pada"]);
    expect(JSON.stringify(body)).not.toContain("hcis:employee:");
  });

  /**
   * §10 nomor 10 / D-8. The sequential test above passes with the advisory lock deleted: under
   * READ COMMITTED two transactions both see the last slot free. This one does not.
   */
  it("dua pengajuan serentak pada batas terakhir: tepat satu lolos", async () => {
    const seed = await seedPintu();
    activeConfig.pintuBatasHarian = 1;
    const dua = await Promise.all([
      call(KEUANGAN, "POST", `/permintaan/pintu/${seed.pintu}`, { judul: "serentak A", isian: { [seed.isian]: ["A3"] } }),
      call(KEUANGAN, "POST", `/permintaan/pintu/${seed.pintu}`, { judul: "serentak B", isian: { [seed.isian]: ["A3"] } }),
    ]);
    expect(dua.filter((response) => response.status === 201)).toHaveLength(1);
    expect(dua.filter((response) => response.status === 429)).toHaveLength(1);
    expect((await pool.query("SELECT 1 FROM kerja_kartu WHERE pengaju = $1", [KEUANGAN])).rowCount).toBe(1);
  });

  it("komentar pengaju: hanya di kartunya, hanya selagi terbuka, dan tidak pernah membalas jalur internal", async () => {
    const seed = await seedPintu();
    const id = await ajukan(KEUANGAN, seed.pintu, seed.isian);
    const punyaHcm = await ajukan(HCM, seed.pintu, seed.isian, "Poster HCM");

    expect((await call(KEUANGAN, "POST", `/permintaan/${punyaHcm}/komentar`, { isi: "<p>bukan punya saya</p>" })).status).toBe(404);

    const internal = (await call(KEPALA_SMP, "POST", `/kartu/${id}/komentar`, { isi: "<p>catatan internal</p>" })).body.id;
    const untukPengaju = (await call(KEPALA_SMP, "POST", `/kartu/${id}/komentar`, { isi: "<p>sudah kami terima</p>", untuk_pengaju: true })).body.id;

    // Replying onto the internal thread is 404, not 403: that thread does not exist for them.
    expect((await call(KEUANGAN, "POST", `/permintaan/${id}/komentar`, { isi: "<p>x</p>", induk_id: internal })).status).toBe(404);
    expect((await call(KEUANGAN, "POST", `/permintaan/${id}/komentar`, { isi: "<p>baik</p>", induk_id: untukPengaju })).status).toBe(201);

    // Whatever the requester sends, the lane is the server's to set.
    const balasan = (await pool.query<{ untuk_pengaju: boolean }>("SELECT untuk_pengaju FROM kerja_komentar WHERE induk_id = $1", [untukPengaju])).rows[0]!;
    expect(balasan.untuk_pengaju).toBe(true);

    expect((await call(KEPALA_SMP, "POST", `/kartu/${id}/tutup`, { jenis: "tuntas" })).status).toBe(200);
    expect((await call(KEUANGAN, "POST", `/permintaan/${id}/komentar`, { isi: "<p>telat</p>" })).status).toBe(409);
  });

  /**
   * §11: a member who picks the wrong lane is a leak that cannot be taken back. The database
   * forces a reply onto its parent's lane, so the API must refuse a mismatch rather than let the
   * caller believe their choice was honoured.
   */
  it("balasan anggota tidak bisa berpindah jalur, dan jalurnya terlihat di kartu", async () => {
    const seed = await seedPintu();
    const id = await ajukan(KEUANGAN, seed.pintu, seed.isian);
    const untukPengaju = (await call(KEPALA_SMP, "POST", `/kartu/${id}/komentar`, { isi: "<p>halo</p>", untuk_pengaju: true })).body.id;
    const internal = (await call(KEPALA_SMP, "POST", `/kartu/${id}/komentar`, { isi: "<p>catatan</p>" })).body.id;

    const salah = await call(WAKASEK, "POST", `/kartu/${id}/komentar`, { isi: "<p>catatan internal</p>", induk_id: untukPengaju });
    expect(salah.status).toBe(400);
    expect(salah.body.error).toBe("jalur_balasan");
    expect((await call(WAKASEK, "POST", `/kartu/${id}/komentar`, { isi: "<p>x</p>", induk_id: internal, untuk_pengaju: true })).status).toBe(400);

    const kartu = (await call(KEPALA_SMP, "GET", `/kartu/${id}`)).body;
    const lanes = Object.fromEntries(kartu.komentar.map((row: { id: string; untukPengaju: boolean }) => [row.id, row.untukPengaju]));
    expect(lanes[untukPengaju]).toBe(true);
    expect(lanes[internal]).toBe(false);
  });

  /** §10 nomor 18: the widest-audience rich text in the system. */
  it("uraian baku pintu disucikan dan sebutannya diratakan", async () => {
    const seed = await seedPintu();
    expect((await call(KEPALA_SMP, "PATCH", `/pintu/${seed.pintu}`, {
      uraian_baku: `<p onclick="alert(1)">Tulis <span data-sebut="${WAKASEK}">Wakasek</span><script>alert(1)</script></p>`,
    })).status).toBe(200);
    const baku = (await call(KEUANGAN, "GET", "/permintaan/pintu")).body.pintu[0].uraianBaku;
    expect(baku).toContain("Wakasek");
    expect(baku).not.toContain("onclick");
    expect(baku).not.toContain("script");
    expect(baku).not.toContain(WAKASEK);
  });

  /** §8: the request's words are the requester's, and they would never see a rewrite. */
  it("keterangan permintaan tidak bisa ditulis ulang anggota", async () => {
    const seed = await seedPintu();
    const id = await ajukan(KEUANGAN, seed.pintu, seed.isian);
    const tolak = await call(KEPALA_SMP, "PATCH", `/kartu/${id}`, { uraian: "<p>ditulis ulang</p>" });
    expect(tolak.status).toBe(409);
    expect(tolak.body.error).toBe("uraian_pengaju_beku");
    // The title and the dates are the room's to manage; only the requester's words are frozen.
    expect((await call(KEPALA_SMP, "PATCH", `/kartu/${id}`, { judul: "Poster SPP (revisi)" })).status).toBe(200);
  });

  /** §6.4: the two kinds nothing wrote before. */
  it("pengaju diberi tahu saat status dan tanggal berubah", async () => {
    const seed = await seedPintu();
    const id = await ajukan(KEUANGAN, seed.pintu, seed.isian);
    expect((await call(KEPALA_SMP, "POST", `/kartu/${id}/pindah`, { kolom_id: seed.kolomJalan, indeks: 0 })).status).toBe(200);
    expect((await call(KEPALA_SMP, "PATCH", `/kartu/${id}`, { tenggat_pada: "2026-12-31T09:00:00.000Z" })).status).toBe(200);
    expect((await call(KEPALA_SMP, "POST", `/kartu/${id}/tutup`, { jenis: "tuntas" })).status).toBe(200);

    const jenis = (await call(KEUANGAN, "GET", "/permintaan/notifikasi")).body.items.map((row: { jenis: string }) => row.jenis);
    expect(jenis).toContain("pengaju_status");
    expect(jenis).toContain("pengaju_tenggat");
    // And the member route still shows the requester nothing, nor clears their unread count.
    expect((await call(KEUANGAN, "GET", "/notifikasi")).body.items).toHaveLength(0);
    expect((await call(KEUANGAN, "POST", "/notifikasi/dibaca")).status).toBe(200);
    expect((await call(KEUANGAN, "GET", "/permintaan/notifikasi")).body.belumDibaca).toBeGreaterThan(0);
  });

  /**
   * §11: the member's own card view. Without the requester's name and what they filled in, the
   * room is answering a form it cannot read; and the lane of every comment and file has to be
   * on the card, not only in the composer, because D-6 makes a lane permanent.
   */
  it("kartu anggota membawa panel pengaju, isiannya, dan jalur tiap komentar dan lampiran", async () => {
    const seed = await seedPintu();
    const id = await ajukan(KEUANGAN, seed.pintu, seed.isian);
    expect((await call(KEPALA_SMP, "POST", `/kartu/${id}/komentar`, { isi: "<p>internal</p>" })).status).toBe(201);
    expect((await call(KEPALA_SMP, "POST", `/kartu/${id}/komentar`, { isi: "<p>untuk pengaju</p>", untuk_pengaju: true })).status).toBe(201);

    const detail = (await call(KEPALA_SMP, "GET", `/kartu/${id}`)).body;
    expect(detail.pengaju.nama).toBe("Staf Keuangan");
    expect(detail.pengaju.pintuNama).toBe("Permintaan desain");
    expect(detail.pengaju.isian).toEqual([{ nama: "Ukuran", nilai: ["A3"] }]);
    // The panel names the requester; it must not carry their Directory id.
    expect(JSON.stringify(detail.pengaju)).not.toContain("hcis:employee:");
    expect(detail.komentar.map((row: { untukPengaju: boolean }) => row.untukPengaju)).toEqual([false, true]);
    expect(detail.lampiran.every((row: { untukPengaju: boolean }) => row.untukPengaju === false)).toBe(true);

    // An ordinary card has no panel at all, so the screen can test one field.
    const biasa = await card(KEPALA_SMP, seed.kolomMasuk, { judul: "Kartu biasa" });
    expect((await call(KEPALA_SMP, "GET", `/kartu/${biasa}`)).body.pengaju).toBeNull();
  });

  /** A request is a card; its assignees must get reminders like anyone else's. */
  it("kartu permintaan punya baris pengingat seperti kartu lain", async () => {
    const seed = await seedPintu();
    const id = await ajukan(KEUANGAN, seed.pintu, seed.isian);
    expect((await pool.query("SELECT 1 FROM kerja_pengingat WHERE kartu_id = $1", [id])).rowCount).toBe(1);
  });

  /**
   * The intake column is where a door's requests land. Deleting it would leave the door listed
   * and accepting requests into a column no board shows.
   */
  it("kolom masuk pintu tidak bisa dihapus, dan pintu tidak bisa menunjuk kolom penutup", async () => {
    const seed = await seedPintu();
    const hapus = await call(KEPALA_SMP, "DELETE", `/kolom/${seed.kolomMasuk}`);
    expect(hapus.status).toBe(409);
    expect(hapus.body.error).toBe("kolom_pintu_masuk");

    const selesai = seed.smpBoard.kolom.find((kolom: { kategori: string }) => kolom.kategori === "selesai");
    const tolak = await call(KEPALA_SMP, "PATCH", `/pintu/${seed.pintu}`, { kolom_masuk_id: selesai.id });
    expect(tolak.status).toBe(400);
    expect(tolak.body.error).toBe("kolom_masuk_menutup");

    // Pointing it elsewhere first frees the old column.
    expect((await call(KEPALA_SMP, "PATCH", `/pintu/${seed.pintu}`, { kolom_masuk_id: seed.kolomJalan })).status).toBe(200);
    expect((await call(KEPALA_SMP, "DELETE", `/kolom/${seed.kolomMasuk}`)).status).toBe(200);
    // And the door still answers: switching it off must not depend on a column that is gone.
    expect((await call(KEPALA_SMP, "PATCH", `/pintu/${seed.pintu}`, { aktif: false })).status).toBe(200);
  });

  it("pintu hanya bisa dibuat penanggung jawab, dan tidak boleh menunjuk papan ruang lain", async () => {
    const seed = await seedPintu();
    expect((await call(WAKASEK, "POST", `/ruang/${seed.smp}/pintu`, {
      nama: "Milik anggota", papan_id: seed.smpBoard.id, kolom_masuk_id: seed.kolomMasuk,
    })).status).toBe(403);
    // A board of another room is 404, not 403: its existence is not this room's business.
    expect((await call(KEPALA_SMP, "POST", `/ruang/${seed.smp}/pintu`, {
      nama: "Silang", papan_id: seed.pkbmBoard.id, kolom_masuk_id: seed.pkbmBoard.kolom[0].id,
    })).status).toBe(404);
    expect((await call(KEUANGAN, "GET", `/ruang/${seed.smp}/pintu`)).status).toBe(404);
  });
});
