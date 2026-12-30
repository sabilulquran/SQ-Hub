import { describe, expect, it } from "vitest";

import { buildApp } from "../src/app.js";
import {
  MachineClientInUseError,
  PenyelarasSedangBerjalanError,
  TarikTidakBerlakuError,
} from "../src/modules/application-access/repository.js";
import type { ApplicationAccessService } from "../src/modules/application-access/service.js";
import { HubAuthError, type HubAuthRuntime } from "../src/modules/hub-auth/service.js";
import type { IdentityDirectory } from "../src/modules/identity-directory/client.js";
import { PlatformAdminAuthorizationError } from "../src/modules/platform-admin/service.js";

const hubOrigin = "https://hub-staging.example.test";
const session = {
  sessionId: "session-admin-routes-001",
  issuer: "https://login.example.test/realms/staff",
  subject: "opaque-platform-admin",
  displayName: "Synthetic Platform Admin",
  username: "19870099",
  email: "platform-admin@example.test",
  emailVerified: true,
  accountRefreshTokenCiphertext: null,
  createdAt: new Date("2026-08-31T01:00:00Z"),
  expiresAt: new Date("2026-08-31T12:00:00Z"),
};

const staffIdentity = {
  identity: {
    issuer: "https://login.example.test/realms/staff",
    subject: "opaque-staff-subject",
  },
  username: "19870001",
  email: "synthetic@example.test",
  emailVerified: true,
  displayName: "Synthetic Staff",
  enabled: true,
  security: { totpConfigured: true, recoveryCodesConfigured: null },
};

function fakeHub(overrides: Partial<HubAuthRuntime> = {}): HubAuthRuntime {
  return {
    beginLogin: async () => ({
      authorizationUrl: new URL("https://login.example.test/authorize"),
      setCookie: "sq_hub_oidc_tx=opaque",
    }),
    completeLogin: async () => ({ setCookies: [], returnPath: "/" }),
    getWorkspace: async () => ({
      user: { displayName: session.displayName, initials: "SP" },
      applications: [],
      capabilities: { platformAdministration: true },
    }),
    getSession: async () => session,
    getAccountAccess: async () => {
      throw new HubAuthError(428, "ACCOUNT_REAUTH_REQUIRED", "not needed in admin tests");
    },
    logout: async () => ({ clearCookie: "sq_hub_session=", logoutUrl: null }),
    clearTransactionCookie: () => "sq_hub_oidc_tx=",
    ...overrides,
  };
}

function fakeDirectory(): IdentityDirectory {
  return {
    issuer: staffIdentity.identity.issuer,
    search: async () => [staffIdentity],
    inspect: async (subject) => (subject === staffIdentity.identity.subject ? staffIdentity : null),
  };
}

const setelanDasar = {
  mode: "laporan" as const,
  batasPencabutan: 5,
  lanjutkanSampai: null,
  diperbaruiPada: "2026-12-30T00:00:00.000Z",
  diperbaruiOleh: "uji",
};

/** Mencatat setiap panggilan, supaya uji bisa membuktikan rute yang ditolak tidak menulis apa pun. */
function fakeAksesDasar() {
  const dipanggil: string[] = [];
  return {
    dipanggil,
    bagian: {
      repository: {
        bacaSetelan: async () => setelanDasar,
        daftarPutaran: async () => [],
        daftarPengingat: async () => [],
        simpanSetelan: async (payload: Record<string, unknown>) => {
          dipanggil.push(`simpanSetelan:${JSON.stringify(payload.mode ?? payload.batasPencabutan ?? "lanjutkan")}`);
          return setelanDasar;
        },
      },
      penyelaras: {
        jalankan: async () => {
          dipanggil.push("jalankan");
          return null;
        },
      },
    },
  };
}

function makeApp(input: {
  hubAuth?: HubAuthRuntime;
  authorize?: () => Promise<void>;
  upsertApplication?: ApplicationAccessService["upsertApplication"];
  aksesDasar?: ReturnType<typeof fakeAksesDasar>["bagian"];
  /** Extra registry methods for one test, e.g. the HUB-IMPL-030 §3.5 withdrawal. */
  registry?: Record<string, unknown>;
}) {
  const applications = [
    {
      id: "app-001",
      applicationKey: "hcis",
      name: "HCIS",
      canonicalUrl: "https://hcis-staging.example.test",
      status: "active" as const,
    },
  ];
  return buildApp({
    accessService: {
      checkAccess: async () => ({
        allowed: true,
        applicationKey: "hcis",
        decision: "active_grant",
      }),
    },
    verifyMachineToken: async () => ({ clientId: "hcis-api-staging" }),
    hubAuth: input.hubAuth ?? fakeHub(),
    hubRedirectUri: `${hubOrigin}/auth/callback`,
    hubAccountIssuer: session.issuer,
    adminAllowedOrigin: hubOrigin,
    platformAdmin: {
      authorize: input.authorize ?? (async () => undefined),
    },
    adminApplicationRegistry: {
      ...(input.registry ?? {}),
      listApplications: async () => applications,
      upsertApplication:
        input.upsertApplication ??
        (async (payload) => ({
          id: "app-created",
          applicationKey: payload.applicationKey,
          name: payload.name,
          canonicalUrl: payload.canonicalUrl,
          status: payload.status,
          governanceSummaryPath: null,
          governanceAudience: null,
          governanceOrder: 0,
          decisionPath: null,
          decisionAudience: null,
          kind: payload.kind ?? "modul",
          whatsappCapable: payload.whatsapp?.capable ?? false,
          machineClientId: payload.whatsapp?.machineClientId ?? null,
        })),
    },
    adminApplicationAccess: {
      listApplications: async () => applications,
      getAccess: async () => null,
      grant: async (payload) => ({
        id: "access-001",
        identity: payload.identity,
        applicationKey: payload.applicationKey,
        status: "active" as const,
        reason: payload.reason ?? null,
        actor: payload.actor,
        grantedAt: "2026-09-02T10:00:00.000Z",
        revokedAt: null,
        updatedAt: "2026-09-02T10:00:00.000Z",
      }),
      revoke: async (payload) => ({
        id: "access-001",
        identity: payload.identity,
        applicationKey: payload.applicationKey,
        status: "revoked" as const,
        reason: payload.reason ?? null,
        actor: payload.actor,
        grantedAt: null,
        revokedAt: "2026-09-02T10:05:00.000Z",
        updatedAt: "2026-09-02T10:05:00.000Z",
      }),
      listAudit: async () => [
        {
          id: "audit-001",
          actor: { kind: "human" as const, ref: "staff:safe-hash" },
          action: "application_access.grant",
          targetType: "application_access",
          targetRef: "https://login.example.test/realms/staff|opaque-staff-subject|hcis",
          outcome: "succeeded" as const,
          payload: { applicationKey: "hcis", reason: "UAT" },
          occurredAt: "2026-09-02T10:00:00.000Z",
        },
      ],
    },
    identityDirectory: fakeDirectory(),
    ...(input.aksesDasar ? { aksesDasar: input.aksesDasar as never } : {}),
  });
}

const mutationHeaders = {
  cookie: "sq_hub_session=opaque",
  "content-type": "application/json",
  origin: hubOrigin,
};

describe("SQ Admin Center routes", () => {
  it("requires an authenticated Hub session", async () => {
    const app = makeApp({
      hubAuth: fakeHub({
        getSession: async () => {
          throw new HubAuthError(401, "UNAUTHENTICATED", "missing");
        },
      }),
    });
    const response = await app.inject({ method: "GET", url: "/admin/context" });
    await app.close();

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ error: "UNAUTHENTICATED" });
  });

  it("denies ordinary and stale privileged sessions without admin data", async () => {
    for (const code of ["ADMIN_FORBIDDEN", "ADMIN_REAUTH_REQUIRED"] as const) {
      const app = makeApp({
        authorize: async () => {
          throw new PlatformAdminAuthorizationError(code);
        },
      });
      const response = await app.inject({
        method: "GET",
        url: "/admin/applications",
        headers: { cookie: "sq_hub_session=opaque" },
      });
      await app.close();

      expect(response.statusCode).toBe(403);
      expect(response.json()).toEqual({ error: code });
      expect(response.body).not.toContain("HCIS");
    }
  });

  it("returns browser-safe admin context and registry fields", async () => {
    const app = makeApp({});
    const context = await app.inject({
      method: "GET",
      url: "/admin/context",
      headers: { cookie: "sq_hub_session=opaque" },
    });
    const applications = await app.inject({
      method: "GET",
      url: "/admin/applications",
      headers: { cookie: "sq_hub_session=opaque" },
    });
    await app.close();

    expect(context.statusCode).toBe(200);
    expect(context.json()).toEqual({
      authorized: true,
      displayName: "Synthetic Platform Admin",
      capabilities: {
        platformAdministration: true,
        applicationAccessAdministration: true,
        hcisRoleAdministration: false,
        platformAdministrators: false,
        aksesDasar: false,
      },
    });
    expect(context.body).not.toContain("opaque-platform-admin");

    expect(applications.statusCode).toBe(200);
    expect(applications.json()).toEqual({
      applications: [
        {
          key: "hcis",
          name: "HCIS",
          canonicalUrl: "https://hcis-staging.example.test",
          status: "active",
          aksesDasar: false,
          cabutSaatKeluar: true,
          governanceSummaryPath: null,
          governanceAudience: null,
          governanceOrder: 0,
          decisionPath: null,
          decisionAudience: null,
          kind: "modul",
          whatsappCapable: false,
          machineClientId: null,
        },
      ],
    });
    expect(applications.body).not.toContain("app-001");
  });

  it("bounds staff lookup and returns only safe readiness metadata", async () => {
    const app = makeApp({});
    const response = await app.inject({
      method: "GET",
      url: "/admin/staff?q=synthetic",
      headers: { cookie: "sq_hub_session=opaque" },
    });
    await app.close();

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      staff: [
        {
          subject: "opaque-staff-subject",
          username: "19870001",
          email: "synthetic@example.test",
          emailVerified: true,
          displayName: "Synthetic Staff",
          enabled: true,
          security: { totpConfigured: true, recoveryCodesConfigured: null },
        },
      ],
    });
    expect(response.body).not.toContain("client_secret");
  });

  it("derives the mutation actor server-side and rejects browser actor/domain-role fields", async () => {
    const app = makeApp({});
    const rejected = await app.inject({
      method: "POST",
      url: "/admin/application-access/grant",
      headers: mutationHeaders,
      payload: {
        subject: "opaque-staff-subject",
        applicationKey: "hcis",
        reason: "Synthetic UAT",
        actor: { kind: "human", ref: "forged" },
        role: "SUPER_ADMIN",
      },
    });
    expect(rejected.statusCode).toBe(400);

    const accepted = await app.inject({
      method: "POST",
      url: "/admin/application-access/grant",
      headers: mutationHeaders,
      payload: {
        subject: "opaque-staff-subject",
        applicationKey: "hcis",
        reason: "Synthetic UAT",
      },
    });
    await app.close();

    expect(accepted.statusCode).toBe(200);
    expect(accepted.json().access.status).toBe("active");
    expect(accepted.body).not.toContain("opaque-platform-admin");
    expect(accepted.body).not.toContain("forged");
  });

  it("requires a reason for browser grant/revoke mutations", async () => {
    const app = makeApp({});
    const response = await app.inject({
      method: "POST",
      url: "/admin/application-access/revoke",
      headers: mutationHeaders,
      payload: { subject: "opaque-staff-subject", applicationKey: "hcis", reason: "" },
    });
    await app.close();

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "INVALID_REQUEST" });
  });

  it("rejects privileged mutations from a sibling or missing origin", async () => {
    const app = makeApp({});
    for (const origin of ["https://hcis-staging.example.test", undefined]) {
      const response = await app.inject({
        method: "POST",
        url: "/admin/application-access/grant",
        headers: {
          cookie: "sq_hub_session=opaque",
          "content-type": "application/json",
          ...(origin ? { origin } : {}),
        },
        payload: {
          subject: "opaque-staff-subject",
          applicationKey: "hcis",
          reason: "Synthetic UAT",
        },
      });
      expect(response.statusCode).toBe(403);
      expect(response.json()).toEqual({ error: "ADMIN_ORIGIN_FORBIDDEN" });
    }
    await app.close();
  });

  it("sanitizes raw access target references from audit responses", async () => {
    const app = makeApp({});
    const response = await app.inject({
      method: "GET",
      url: "/admin/audit?q=hcis",
      headers: { cookie: "sq_hub_session=opaque" },
    });
    await app.close();

    expect(response.statusCode).toBe(200);
    expect(response.body).not.toContain("opaque-staff-subject");
    expect(response.body).not.toContain("targetRef");
    expect(response.json().audit[0].payload).toEqual({ applicationKey: "hcis", reason: "UAT" });
  });
});

// ADR-0011 amendment 2026-11-16: an application outside SQ Core is registered from the GUI with its
// kind, the WhatsApp switch and the Keycloak machine client it sends with (KIRIM-IMPL-003 K-2).
describe("Registry: aplikasi luar and WhatsApp lewat Kirim", () => {
  it("passes kind and the WhatsApp registration to the registry and echoes them back", async () => {
    const calls: Array<Parameters<ApplicationAccessService["upsertApplication"]>[0]> = [];
    const app = makeApp({
      upsertApplication: async (payload) => {
        calls.push(payload);
        return {
          id: "app-samijaya",
          applicationKey: payload.applicationKey,
          name: payload.name,
          canonicalUrl: payload.canonicalUrl,
          status: payload.status,
          governanceSummaryPath: null,
          governanceAudience: null,
          governanceOrder: 0,
          decisionPath: null,
          decisionAudience: null,
          kind: payload.kind ?? "modul",
          whatsappCapable: payload.whatsapp?.capable ?? false,
          machineClientId: payload.whatsapp?.machineClientId ?? null,
        };
      },
    });
    const response = await app.inject({
      method: "PUT",
      url: "/admin/applications/samijaya",
      headers: mutationHeaders,
      payload: {
        name: "Samijaya",
        canonicalUrl: "https://samijaya.example.test",
        status: "active",
        kind: "modul",
        whatsappCapable: true,
        machineClientId: "samijaya",
      },
    });
    await app.close();

    expect(response.statusCode).toBe(200);
    expect(response.json().application).toMatchObject({ key: "samijaya", kind: "modul", whatsappCapable: true, machineClientId: "samijaya" });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ kind: "modul", whatsapp: { capable: true, machineClientId: "samijaya" } });
    expect(calls[0]?.actor.kind).toBe("human");
  });

  it("keeps the stored WhatsApp registration when the body leaves both fields out", async () => {
    const calls: Array<Parameters<ApplicationAccessService["upsertApplication"]>[0]> = [];
    const app = makeApp({
      upsertApplication: async (payload) => {
        calls.push(payload);
        return {
          id: "app-hcis", applicationKey: payload.applicationKey, name: payload.name, canonicalUrl: payload.canonicalUrl, status: payload.status,
          governanceSummaryPath: null, governanceAudience: null, governanceOrder: 0, kind: "modul", whatsappCapable: true, machineClientId: "hcis-api",
        };
      },
    });
    const response = await app.inject({
      method: "PUT",
      url: "/admin/applications/hcis",
      headers: mutationHeaders,
      payload: { name: "HCIS", canonicalUrl: "https://hcis-staging.example.test", status: "active" },
    });

    expect(response.statusCode).toBe(200);
    expect(calls[0]).not.toHaveProperty("whatsapp");
    expect(calls[0]).not.toHaveProperty("kind");

    // A client id alone never switches WhatsApp off: the switch travels with it.
    const alone = await app.inject({
      method: "PUT",
      url: "/admin/applications/hcis",
      headers: mutationHeaders,
      payload: { name: "HCIS", canonicalUrl: "https://hcis-staging.example.test", status: "active", machineClientId: "hcis-api-2" },
    });
    expect(alone.statusCode).toBe(200);
    expect(calls[1]).not.toHaveProperty("whatsapp");
    await app.close();
  });

  // ORGAN-IMPL-001 §4.2: the decision contract is its own group. Sending it must not clear the
  // summary registration, and sending the summary must not clear it.
  it("passes the decision contract on its own, without touching the governance registration", async () => {
    const calls: Array<Parameters<ApplicationAccessService["upsertApplication"]>[0]> = [];
    const app = makeApp({
      upsertApplication: async (payload) => {
        calls.push(payload);
        return {
          id: "app-hcis", applicationKey: payload.applicationKey, name: payload.name, canonicalUrl: payload.canonicalUrl, status: payload.status,
          governanceSummaryPath: null, governanceAudience: null, governanceOrder: 0,
          decisionPath: null, decisionAudience: null, kind: "modul", whatsappCapable: false, machineClientId: null,
        };
      },
    });
    const base = { name: "HCIS", canonicalUrl: "https://hcis-staging.example.test", status: "active" };

    const decisionOnly = await app.inject({
      method: "PUT", url: "/admin/applications/hcis", headers: mutationHeaders,
      payload: { ...base, decisionPath: "/governance/decisions", decisionAudience: "hcis-organ-decision" },
    });
    expect(decisionOnly.statusCode).toBe(200);
    // It reaches the registry even though no governance field came with it, and it does not drag
    // the governance group along, which would have cleared the stored summary registration.
    expect(calls[0]?.decision).toEqual({ path: "/governance/decisions", audience: "hcis-organ-decision" });
    expect(calls[0]).not.toHaveProperty("governance");

    const summaryOnly = await app.inject({
      method: "PUT", url: "/admin/applications/hcis", headers: mutationHeaders,
      payload: { ...base, governanceSummaryPath: "/governance/summary", governanceAudience: "hcis", governanceOrder: 1 },
    });
    expect(summaryOnly.statusCode).toBe(200);
    expect(calls[1]).not.toHaveProperty("decision");
    await app.close();
  });

  it("refuses WhatsApp without a machine client, a malformed client id, and an unknown kind", async () => {
    const app = makeApp({});
    const base = { name: "Samijaya", canonicalUrl: "https://samijaya.example.test", status: "active" };
    for (const extra of [
      { whatsappCapable: true },
      { whatsappCapable: true, machineClientId: "" },
      { whatsappCapable: true, machineClientId: "sami jaya" },
      { machineClientId: "a".repeat(256) },
      { kind: "eksternal" },
      // ADR-0011 amendment 2026-11-17: an outside application uses a Kirim API key, never the switch.
      { kind: "luar", whatsappCapable: true, machineClientId: "samijaya" },
    ]) {
      const response = await app.inject({ method: "PUT", url: "/admin/applications/samijaya", headers: mutationHeaders, payload: { ...base, ...extra } });
      expect(response.statusCode, JSON.stringify(extra)).toBe(400);
      expect(response.json()).toEqual({ error: "INVALID_REQUEST" });
    }
    await app.close();
  });

  it("answers 409 MACHINE_CLIENT_IN_USE when the client id belongs to another application", async () => {
    const app = makeApp({
      upsertApplication: async () => {
        throw new MachineClientInUseError("hcis-api");
      },
    });
    const response = await app.inject({
      method: "PUT",
      url: "/admin/applications/samijaya",
      headers: mutationHeaders,
      payload: { name: "Samijaya", canonicalUrl: "https://samijaya.example.test", status: "active", whatsappCapable: true, machineClientId: "hcis-api" },
    });
    await app.close();

    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({ error: "MACHINE_CLIENT_IN_USE" });
  });
});

// HUB-IMPL-030 §3.3/§5: rute baru yang mengubah izin masuk. Yang diuji di sini bukan kebenaran
// penyelarasnya (itu uji integrasi) melainkan pagarnya: sesi Platform Administrator dan origin
// yang sama dengan layarnya, dan bahwa penolakan tidak menulis apa pun.
describe("rute akses dasar (HUB-IMPL-030)", () => {
  const mutasi = [
    { url: "/admin/akses-dasar/setelan", payload: { mode: "tulis", alasan: "uji" } },
    { url: "/admin/akses-dasar/lanjutkan", payload: { alasan: "uji" } },
    { url: "/admin/akses-dasar/jalankan", payload: {} },
    { url: "/admin/applications/hcis/akses-dasar", payload: { aksesDasar: true, cabutSaatKeluar: true, alasan: "uji" }, method: "PUT" as const },
  ];

  for (const entry of mutasi) {
    it(`menolak ${entry.url} dari origin lain tanpa menulis apa pun`, async () => {
      const dasar = fakeAksesDasar();
      const app = makeApp({ aksesDasar: dasar.bagian });
      const response = await app.inject({
        method: entry.method ?? "POST",
        url: entry.url,
        headers: { ...mutationHeaders, origin: "https://penyerang.example.test" },
        payload: entry.payload,
      });
      await app.close();

      expect(response.statusCode).toBe(403);
      expect(response.json()).toEqual({ error: "ADMIN_ORIGIN_FORBIDDEN" });
      expect(dasar.dipanggil).toEqual([]);
    });

    it(`menolak ${entry.url} dari sesi yang bukan Platform Administrator`, async () => {
      const dasar = fakeAksesDasar();
      const app = makeApp({
        aksesDasar: dasar.bagian,
        authorize: async () => {
          throw new PlatformAdminAuthorizationError("not an administrator");
        },
      });
      const response = await app.inject({
        method: entry.method ?? "POST",
        url: entry.url,
        headers: mutationHeaders,
        payload: entry.payload,
      });
      await app.close();

      expect(response.statusCode).toBe(403);
      expect(dasar.dipanggil).toEqual([]);
    });
  }

  it("menolak membaca kartu tanpa sesi yang berwenang", async () => {
    const dasar = fakeAksesDasar();
    const app = makeApp({
      aksesDasar: dasar.bagian,
      authorize: async () => {
        throw new PlatformAdminAuthorizationError("not an administrator");
      },
    });
    const response = await app.inject({ method: "GET", url: "/admin/akses-dasar", headers: { cookie: "sq_hub_session=opaque" } });
    await app.close();

    expect(response.statusCode).toBe(403);
  });

  it("menolak mode yang tidak dikenal, sebelum menyentuh setelan", async () => {
    const dasar = fakeAksesDasar();
    const app = makeApp({ aksesDasar: dasar.bagian });
    const response = await app.inject({
      method: "POST",
      url: "/admin/akses-dasar/setelan",
      headers: mutationHeaders,
      payload: { mode: "nyala-terus", alasan: "uji" },
    });
    await app.close();

    expect(response.statusCode).toBe(400);
    expect(dasar.dipanggil).toEqual([]);
  });

  it("menolak perubahan saklar tanpa alasan", async () => {
    const dasar = fakeAksesDasar();
    const app = makeApp({ aksesDasar: dasar.bagian });
    const response = await app.inject({
      method: "POST",
      url: "/admin/akses-dasar/setelan",
      headers: mutationHeaders,
      payload: { mode: "tulis" },
    });
    await app.close();

    expect(response.statusCode).toBe(400);
    expect(dasar.dipanggil).toEqual([]);
  });

  it("menyalakan mode tulis hanya lewat sesi dan origin yang benar", async () => {
    const dasar = fakeAksesDasar();
    const app = makeApp({ aksesDasar: dasar.bagian });
    const response = await app.inject({
      method: "POST",
      url: "/admin/akses-dasar/setelan",
      headers: mutationHeaders,
      payload: { mode: "tulis", alasan: "rilis HUB-IMPL-030" },
    });
    await app.close();

    expect(response.statusCode).toBe(200);
    expect(dasar.dipanggil).toEqual(['simpanSetelan:"tulis"']);
  });
});

// HUB-IMPL-030 §3.5: menarik kembali akses yang sudah dibagikan penyelaras untuk satu aplikasi.
describe("menarik akses otomatis satu aplikasi (HUB-IMPL-030 §3.5)", () => {
  const aplikasi = {
    id: "app-001", applicationKey: "kerja-sq", name: "Kerja SQ", canonicalUrl: "https://kerja.example.test",
    status: "active" as const, governanceSummaryPath: null, governanceAudience: null, governanceOrder: 0,
    decisionPath: null, decisionAudience: null, kind: "modul" as const, whatsappCapable: false,
    machineClientId: null, aksesDasar: false, cabutSaatKeluar: true,
  };
  function fakeRegistry(ubah: Record<string, unknown> = {}) {
    const dipanggil: string[] = [];
    return {
      dipanggil,
      registry: {
        setelPenandaDasar: async (payload: { aksesDasar: boolean }) => {
          dipanggil.push(`penanda:${payload.aksesDasar}`);
          return { ...aplikasi, aksesDasar: payload.aksesDasar };
        },
        tarikOtomatis: async (payload: { applicationKey: string; cabutSaatKeluar: boolean; alasan: string; actor: { kind: string } }) => {
          dipanggil.push(`tarik:${payload.applicationKey}:${payload.cabutSaatKeluar}:${payload.alasan}:${payload.actor.kind}`);
          return { application: aplikasi, ditarik: 8 };
        },
        hitungOtomatisAktif: async () => {
          dipanggil.push("hitung");
          return 0;
        },
        ...ubah,
      },
    };
  }
  const url = "/admin/applications/kerja-sq/akses-dasar";
  const tarik = { aksesDasar: false, cabutSaatKeluar: true, alasan: "belum waktunya", tarikOtomatis: true };

  it("mematikan penanda dan menarik sebagai satu panggilan, lalu melaporkan jumlahnya", async () => {
    const fake = fakeRegistry();
    const app = makeApp({ registry: fake.registry });
    const response = await app.inject({ method: "PUT", url, headers: mutationHeaders, payload: tarik });
    await app.close();

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ ditarik: 8, otomatisAktif: 0, application: { key: "kerja-sq", aksesDasar: false } });
    // Tidak ada langkah "matikan dulu" yang terpisah: keadaan setengah jadi tidak mungkin.
    expect(fake.dipanggil).toEqual(["tarik:kerja-sq:true:belum waktunya:human", "hitung"]);
  });

  it("tanpa centang tarik, tidak ada akses yang ditarik", async () => {
    const fake = fakeRegistry();
    const app = makeApp({ registry: fake.registry });
    const response = await app.inject({
      method: "PUT", url, headers: mutationHeaders,
      payload: { aksesDasar: false, cabutSaatKeluar: true, alasan: "belum waktunya" },
    });
    await app.close();

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ ditarik: null });
    expect(fake.dipanggil).toEqual(["penanda:false", "hitung"]);
  });

  it("menolak menarik sambil menyalakan penanda, sebelum menulis apa pun", async () => {
    const fake = fakeRegistry();
    const app = makeApp({ registry: fake.registry });
    const response = await app.inject({
      method: "PUT", url, headers: mutationHeaders, payload: { ...tarik, aksesDasar: true },
    });
    await app.close();

    expect(response.statusCode).toBe(400);
    expect(fake.dipanggil).toEqual([]);
  });

  it("menolak menarik dari origin lain dan dari sesi yang bukan Platform Administrator", async () => {
    const asing = fakeRegistry();
    const appAsing = makeApp({ registry: asing.registry });
    const dariLuar = await appAsing.inject({
      method: "PUT", url, headers: { ...mutationHeaders, origin: "https://penyerang.example.test" }, payload: tarik,
    });
    await appAsing.close();
    expect(dariLuar.statusCode).toBe(403);
    expect(asing.dipanggil).toEqual([]);

    const bukanAdmin = fakeRegistry();
    const appBukan = makeApp({
      registry: bukanAdmin.registry,
      authorize: async () => {
        throw new PlatformAdminAuthorizationError("not an administrator");
      },
    });
    const ditolak = await appBukan.inject({ method: "PUT", url, headers: mutationHeaders, payload: tarik });
    const hitung = await appBukan.inject({ method: "GET", url, headers: { cookie: "sq_hub_session=opaque" } });
    await appBukan.close();
    expect(ditolak.statusCode).toBe(403);
    expect(hitung.statusCode).toBe(403);
    expect(bukanAdmin.dipanggil).toEqual([]);
  });

  it("menjawab 409 yang bisa dibaca layar bila penyelaras sedang berjalan atau aplikasinya dikecualikan", async () => {
    for (const [galat, kode] of [
      [new PenyelarasSedangBerjalanError(), "AKSES_DASAR_SIBUK"],
      [new TarikTidakBerlakuError("hcis"), "TARIK_TIDAK_BERLAKU"],
    ] as const) {
      const fake = fakeRegistry({
        tarikOtomatis: async () => {
          throw galat;
        },
      });
      const app = makeApp({ registry: fake.registry });
      const response = await app.inject({ method: "PUT", url, headers: mutationHeaders, payload: tarik });
      await app.close();

      expect(response.statusCode, kode).toBe(409);
      expect(response.json()).toEqual({ error: kode });
      // Penandanya tidak dimatikan lewat jalan lain sesudah penarikan ditolak.
      expect(fake.dipanggil).toEqual([]);
    }
  });

  it("tidak mematikan penanda bila penarikan yang diminta tidak tersedia di instans ini", async () => {
    const fake = fakeRegistry({ tarikOtomatis: undefined });
    const app = makeApp({ registry: fake.registry });
    const response = await app.inject({ method: "PUT", url, headers: mutationHeaders, payload: tarik });
    await app.close();

    expect(response.statusCode).toBe(404);
    expect(fake.dipanggil).toEqual([]);
  });

  it("perubahan yang sudah tersimpan tidak dilaporkan gagal hanya karena jumlahnya tidak terbaca", async () => {
    const fake = fakeRegistry({
      hitungOtomatisAktif: async () => {
        throw new Error("database sibuk");
      },
    });
    const app = makeApp({ registry: fake.registry });
    const response = await app.inject({ method: "PUT", url, headers: mutationHeaders, payload: tarik });
    await app.close();

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ ditarik: 8, otomatisAktif: null });
  });

  it("memberi tahu layar berapa orang memegang akses otomatis", async () => {
    const fake = fakeRegistry({ hitungOtomatisAktif: async () => 8 });
    const app = makeApp({ registry: fake.registry });
    const response = await app.inject({ method: "GET", url, headers: { cookie: "sq_hub_session=opaque" } });
    const takDikenal = await app.inject({ method: "GET", url: "/admin/applications/Kunci%20Salah/akses-dasar", headers: { cookie: "sq_hub_session=opaque" } });
    await app.close();

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ otomatisAktif: 8 });
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(takDikenal.statusCode).toBe(400);
  });
});
