import { createHash } from "node:crypto";

import type { FastifyInstance } from "fastify";
import { z } from "zod";

import type { PgAksesDasarRepository } from "../akses-dasar/repository.js";
import type { PenyelarasAksesDasar } from "../akses-dasar/service.js";
import type { ModePenyelaras } from "../akses-dasar/types.js";

import {
  MachineClientInUseError,
  PenyelarasSedangBerjalanError,
  TarikTidakBerlakuError,
  UnknownApplicationError,
} from "../application-access/repository.js";
import {
  applicationKeySchema,
  machineClientIdSchema,
  type ApplicationAccessService,
} from "../application-access/service.js";
import type { ApplicationRecord, AuditRecord } from "../application-access/types.js";
import {
  hubRequestCookies,
  type HubCookieRequest,
  HubAuthError,
  type HubAuthRuntime,
} from "../hub-auth/service.js";
import {
  IdentityDirectoryError,
  type IdentityDirectory,
} from "../identity-directory/client.js";
import {
  PlatformAdminAuthorizationError,
  type PlatformAdminService,
} from "./service.js";

const applicationBodySchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    canonicalUrl: z.string().url().max(2048),
    status: z.enum(["active", "inactive"]),
    // HUB-IMPL-021 §2. Sent together; omitted fields keep the stored registration.
    governanceSummaryPath: z.string().trim().max(512).nullable().optional(),
    governanceAudience: z.string().trim().max(255).nullable().optional(),
    governanceOrder: z.number().int().optional(),
    // ORGAN-IMPL-001 §4.2. Sent together, like the summary pair above.
    decisionPath: z.string().trim().max(512).nullable().optional(),
    decisionAudience: z.string().trim().max(255).nullable().optional(),
    // ADR-0011 amendment 2026-11-16: `modul` or `luar`; omitted keeps the stored kind.
    kind: z.enum(["modul", "luar"]).optional(),
    // KIRIM-IMPL-003 K-2. Sent together; omitted fields keep the stored registration.
    whatsappCapable: z.boolean().optional(),
    machineClientId: machineClientIdSchema.nullable().optional(),
  })
  .strict()
  .refine((body) => !body.whatsappCapable || Boolean(body.machineClientId), {
    message: "machineClientId is required when whatsappCapable is true",
    path: ["machineClientId"],
  })
  // ADR-0011 amendment 2026-11-17: outside applications use API keys from the Kirim gateway card, not a Keycloak client.
  .refine((body) => !(body.kind === "luar" && body.whatsappCapable), {
    message: "an outside application uses a Kirim API key, not the WhatsApp switch",
    path: ["whatsappCapable"],
  });

const accessMutationSchema = z
  .object({
    subject: z.string().trim().min(1).max(512),
    applicationKey: applicationKeySchema,
    reason: z.string().trim().min(1).max(1000),
  })
  .strict();

// HUB-IMPL-030 §3.3: the two registry flags travel together, with a reason of their own.
const penandaDasarSchema = z
  .object({
    aksesDasar: z.boolean(),
    cabutSaatKeluar: z.boolean(),
    alasan: z.string().trim().min(1).max(1000),
    /** §3.5: also close the access the reconciler already handed out for this application. */
    tarikOtomatis: z.boolean().optional(),
  })
  .strict()
  .refine((value) => !(value.tarikOtomatis && value.aksesDasar), { path: ["tarikOtomatis"] });

const setelanDasarSchema = z
  .object({
    mode: z.enum(["mati", "laporan", "tulis"]).optional(),
    batasPencabutan: z.number().int().min(0).max(10000).optional(),
    alasan: z.string().trim().min(1).max(1000),
  })
  .strict()
  .refine((body) => body.mode !== undefined || body.batasPencabutan !== undefined, {
    message: "nothing to change",
  });

const staffQuerySchema = z.object({ q: z.string().trim().min(2).max(120) });
const auditQuerySchema = z.object({
  q: z.string().trim().max(120).optional().default(""),
  limit: z.coerce.number().int().min(1).max(200).optional().default(100),
});

/** DRAFT: how long a "continue" permission lasts before it lapses unused. */
export const LANJUTKAN_TTL_MS = 30 * 60 * 1000;

class AdminOriginError extends Error {
  readonly statusCode = 403;
  readonly code = "ADMIN_ORIGIN_FORBIDDEN";
}

/** The registry this instance was built with does not carry the capability the route needs. */
class FiturTidakTersediaError extends Error {}

export function registerPlatformAdminRoutes(
  app: FastifyInstance,
  input: {
    hubAuth: HubAuthRuntime;
    platformAdmin: Pick<PlatformAdminService, "authorize">;
    applicationRegistry: Pick<ApplicationAccessService, "listApplications" | "upsertApplication" | "setelPenandaDasar">
      & Partial<Pick<ApplicationAccessService, "hitungOtomatisAktif" | "tarikOtomatis">>;
    allowedOrigin?: string;
    applicationAccess?: Pick<
      ApplicationAccessService,
      "listApplications" | "getAccess" | "grant" | "revoke" | "listAudit"
    >;
    identityDirectory?: IdentityDirectory;
    /** HUB-IMPL-030: absent keeps the basic-access screens out of the Admin Center entirely. */
    aksesDasar?: {
      repository: Pick<
        PgAksesDasarRepository,
        "bacaSetelan" | "simpanSetelan" | "daftarPutaran" | "daftarPengingat"
      >;
      penyelaras: Pick<PenyelarasAksesDasar, "jalankan">;
    };
    capabilities?: { hcisRoleAdministration: boolean; platformAdministrators: boolean };
  },
) {
  app.get("/admin/context", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      const session = await authorizeSession(request, input);
      return reply.send({
        authorized: true,
        displayName: session.displayName,
        capabilities: {
          platformAdministration: true,
          applicationAccessAdministration: Boolean(input.applicationAccess && input.identityDirectory),
          hcisRoleAdministration: input.capabilities?.hcisRoleAdministration ?? false,
          platformAdministrators: input.capabilities?.platformAdministrators ?? false,
          aksesDasar: Boolean(input.aksesDasar),
        },
      });
    } catch (error) {
      return sendAdminError(reply, error);
    }
  });

  app.get("/admin/applications", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      await authorizeSession(request, input);
      const applications = await input.applicationRegistry.listApplications();
      return reply.send({ applications: applications.map(toBrowserApplication) });
    } catch (error) {
      return sendAdminError(reply, error);
    }
  });

  app.put("/admin/applications/:applicationKey", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      const session = await authorizeSession(request, input);
      requireSameOrigin(request.headers.origin, input.allowedOrigin);
      const params = z.object({ applicationKey: applicationKeySchema }).parse(request.params);
      const body = applicationBodySchema.parse(request.body);
      const governanceProvided =
        body.governanceSummaryPath !== undefined ||
        body.governanceAudience !== undefined ||
        body.governanceOrder !== undefined;
      const decisionProvided = body.decisionPath !== undefined || body.decisionAudience !== undefined;
      // Both fields travel together: the GUI always sends both, and a client id alone must not switch WhatsApp off.
      const whatsappProvided = body.whatsappCapable !== undefined;
      const application = await input.applicationRegistry.upsertApplication({
        applicationKey: params.applicationKey,
        name: body.name,
        canonicalUrl: body.canonicalUrl,
        status: body.status,
        ...(governanceProvided
          ? {
              governance: {
                summaryPath: body.governanceSummaryPath || null,
                audience: body.governanceAudience || null,
                order: body.governanceOrder ?? 0,
              },
            }
          : {}),
        ...(decisionProvided
          ? { decision: { path: body.decisionPath || null, audience: body.decisionAudience || null } }
          : {}),
        ...(body.kind ? { kind: body.kind } : {}),
        ...(whatsappProvided
          ? { whatsapp: { capable: body.whatsappCapable ?? false, machineClientId: body.machineClientId || null } }
          : {}),
        actor: actorForSession(session),
      });
      return reply.send({ application: toBrowserApplication(application) });
    } catch (error) {
      return sendAdminError(reply, error);
    }
  });

  // HUB-IMPL-030 §3.3: the basic-access flags of one application, with a reason, apart from the
  // ordinary registry save so an unrelated edit can never switch basic access on by accident.
  app.put("/admin/applications/:applicationKey/akses-dasar", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      const session = await authorizeSession(request, input);
      requireSameOrigin(request.headers.origin, input.allowedOrigin);
      const params = z.object({ applicationKey: applicationKeySchema }).parse(request.params);
      const body = penandaDasarSchema.parse(request.body);
      const registry = input.applicationRegistry;
      const actor = actorForSession(session);
      let application: ApplicationRecord;
      let ditarik: number | null = null;
      if (body.tarikOtomatis) {
        // §3.5: the flag goes off and the handed-out access comes back in one transaction, so a
        // failure here leaves both exactly as they were and the screen's "gagal" stays true.
        if (!registry.tarikOtomatis) throw new FiturTidakTersediaError();
        const hasil = await registry.tarikOtomatis({
          applicationKey: params.applicationKey,
          cabutSaatKeluar: body.cabutSaatKeluar,
          alasan: body.alasan,
          actor,
        });
        application = hasil.application;
        ditarik = hasil.ditarik;
      } else {
        application = await registry.setelPenandaDasar({
          applicationKey: params.applicationKey,
          aksesDasar: body.aksesDasar,
          cabutSaatKeluar: body.cabutSaatKeluar,
          alasan: body.alasan,
          actor,
        });
      }
      // The number is for the screen only; failing to read it must not turn a saved change into
      // an error the administrator would answer by saving again.
      let otomatisAktif: number | null = null;
      if (registry.hitungOtomatisAktif) {
        try {
          otomatisAktif = await registry.hitungOtomatisAktif(params.applicationKey);
        } catch {
          otomatisAktif = null;
        }
      }
      return reply.send({ application: toBrowserApplication(application), ditarik, otomatisAktif });
    } catch (error) {
      return sendAdminError(reply, error);
    }
  });

  // §3.5: how many people hold this application only because the reconciler gave it, so the
  // screen can say the number before the administrator decides to take it back.
  app.get("/admin/applications/:applicationKey/akses-dasar", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      await authorizeSession(request, input);
      const params = z.object({ applicationKey: applicationKeySchema }).parse(request.params);
      if (!input.applicationRegistry.hitungOtomatisAktif) throw new FiturTidakTersediaError();
      return reply.send({ otomatisAktif: await input.applicationRegistry.hitungOtomatisAktif(params.applicationKey) });
    } catch (error) {
      return sendAdminError(reply, error);
    }
  });

  // §6: the switch, the last rounds, and the people whose access the platform closed while their
  // Akun SQ is still open. Read-only; every mutation below needs the same origin as the screen.
  app.get("/admin/akses-dasar", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      await authorizeSession(request, input);
      const dasar = requireAksesDasar(input.aksesDasar);
      const [setelan, putaran, pengingat] = await Promise.all([
        dasar.repository.bacaSetelan(),
        dasar.repository.daftarPutaran(10),
        dasar.repository.daftarPengingat(50),
      ]);
      // Whether the login itself is still open is Keycloak's answer, not the database's. An
      // identity the directory no longer knows is left out rather than reported as still open.
      const directory = input.identityDirectory;
      const akunMasihHidup: Array<{ displayName: string; username: string; dicabutPada: string; aplikasi: string[] }> = [];
      const diperiksa = pengingat.slice(0, 25);
      let pengingatGagal = 0;
      if (directory) {
        for (const entry of diperiksa) {
          try {
            const staff = await directory.inspect(entry.identitas.subject);
            if (staff?.enabled) {
              akunMasihHidup.push({
                displayName: staff.displayName,
                username: staff.username,
                dicabutPada: entry.dicabutPada,
                aplikasi: entry.aplikasi,
              });
            }
          } catch {
            // One unreachable lookup must not empty the whole card — but a shortened list must
            // never read as "nobody left to close": the count goes to the screen.
            pengingatGagal += 1;
          }
        }
      }
      return reply.send({
        setelan,
        putaran,
        pengingat: akunMasihHidup,
        pengingatTersedia: Boolean(directory),
        pengingatGagal,
        // Orang yang aksesnya ditutup penyelaras dan belum tentu semuanya sempat diperiksa.
        pengingatTotal: pengingat.length,
      });
    } catch (error) {
      return sendAdminError(reply, error);
    }
  });

  app.post("/admin/akses-dasar/setelan", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      const session = await authorizeSession(request, input);
      requireSameOrigin(request.headers.origin, input.allowedOrigin);
      const dasar = requireAksesDasar(input.aksesDasar);
      const body = setelanDasarSchema.parse(request.body);
      const setelan = await dasar.repository.simpanSetelan({
        ...(body.mode ? { mode: body.mode as ModePenyelaras } : {}),
        ...(body.batasPencabutan !== undefined ? { batasPencabutan: body.batasPencabutan } : {}),
        actor: actorForSession(session),
        alasan: body.alasan,
      });
      return reply.send({ setelan });
    } catch (error) {
      return sendAdminError(reply, error);
    }
  });

  // The "continue" button of a held round: a permission that lasts half an hour and is spent by
  // the first round that needs it, never a standing exemption from the limit.
  app.post("/admin/akses-dasar/lanjutkan", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      const session = await authorizeSession(request, input);
      requireSameOrigin(request.headers.origin, input.allowedOrigin);
      const dasar = requireAksesDasar(input.aksesDasar);
      const alasan = z.object({ alasan: z.string().trim().min(1).max(1000) }).strict().parse(request.body).alasan;
      const setelan = await dasar.repository.simpanSetelan({
        lanjutkanSampai: new Date(Date.now() + LANJUTKAN_TTL_MS),
        actor: actorForSession(session),
        alasan: `lanjutkan — ${alasan}`,
      });
      const putaran = await dasar.penyelaras.jalankan({ dipicuOleh: `admin:${actorForSession(session).ref}` });
      return reply.send({ setelan, putaran });
    } catch (error) {
      return sendAdminError(reply, error);
    }
  });

  app.post("/admin/akses-dasar/jalankan", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      const session = await authorizeSession(request, input);
      requireSameOrigin(request.headers.origin, input.allowedOrigin);
      const dasar = requireAksesDasar(input.aksesDasar);
      const putaran = await dasar.penyelaras.jalankan({ dipicuOleh: `admin:${actorForSession(session).ref}` });
      return reply.send({ putaran });
    } catch (error) {
      return sendAdminError(reply, error);
    }
  });

  app.get("/admin/staff", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      await authorizeSession(request, input);
      const directory = requireDirectory(input.identityDirectory);
      const query = staffQuerySchema.parse(request.query);
      const staff = await directory.search(query.q, 10);
      return reply.send({
        staff: staff.map((entry) => ({
          subject: entry.identity.subject,
          username: entry.username,
          email: entry.email,
          emailVerified: entry.emailVerified,
          displayName: entry.displayName,
          enabled: entry.enabled,
          security: entry.security,
        })),
      });
    } catch (error) {
      return sendAdminError(reply, error);
    }
  });

  app.get("/admin/staff/:subject/access", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      await authorizeSession(request, input);
      const directory = requireDirectory(input.identityDirectory);
      const accessService = requireAccessService(input.applicationAccess);
      const params = z.object({ subject: z.string().trim().min(1).max(512) }).parse(request.params);
      const staff = await directory.inspect(params.subject);
      if (!staff) return reply.status(404).send({ error: "STAFF_NOT_FOUND" });

      const applications = await accessService.listApplications();
      const access = await Promise.all(
        applications.map(async (application) => {
          const record = await accessService.getAccess(staff.identity, application.applicationKey);
          return {
            application: toBrowserApplication(application),
            status: record?.status ?? "none",
            reason: record?.reason ?? null,
            // HUB-IMPL-030 §8: so the screen can say, in words, which rows the platform gave itself.
            sumber: record?.sumber ?? null,
            grantedAt: record?.grantedAt ?? null,
            revokedAt: record?.revokedAt ?? null,
            updatedAt: record?.updatedAt ?? null,
          };
        }),
      );
      return reply.send({
        staff: {
          subject: staff.identity.subject,
          username: staff.username,
          email: staff.email,
          emailVerified: staff.emailVerified,
          displayName: staff.displayName,
          enabled: staff.enabled,
          security: staff.security,
        },
        access,
      });
    } catch (error) {
      return sendAdminError(reply, error);
    }
  });

  app.post("/admin/application-access/grant", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      const session = await authorizeSession(request, input);
      requireSameOrigin(request.headers.origin, input.allowedOrigin);
      const directory = requireDirectory(input.identityDirectory);
      const accessService = requireAccessService(input.applicationAccess);
      const body = accessMutationSchema.parse(request.body);
      const staff = await directory.inspect(body.subject);
      if (!staff) return reply.status(404).send({ error: "STAFF_NOT_FOUND" });
      const record = await accessService.grant({
        identity: staff.identity,
        applicationKey: body.applicationKey,
        reason: body.reason,
        actor: actorForSession(session),
      });
      return reply.send({ access: toBrowserAccess(record) });
    } catch (error) {
      return sendAdminError(reply, error);
    }
  });

  app.post("/admin/application-access/revoke", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      const session = await authorizeSession(request, input);
      requireSameOrigin(request.headers.origin, input.allowedOrigin);
      const directory = requireDirectory(input.identityDirectory);
      const accessService = requireAccessService(input.applicationAccess);
      const body = accessMutationSchema.parse(request.body);
      const staff = await directory.inspect(body.subject);
      if (!staff) return reply.status(404).send({ error: "STAFF_NOT_FOUND" });
      const record = await accessService.revoke({
        identity: staff.identity,
        applicationKey: body.applicationKey,
        reason: body.reason,
        actor: actorForSession(session),
      });
      return reply.send({ access: toBrowserAccess(record) });
    } catch (error) {
      return sendAdminError(reply, error);
    }
  });

  app.get("/admin/audit", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      await authorizeSession(request, input);
      const accessService = requireAccessService(input.applicationAccess);
      const query = auditQuerySchema.parse(request.query);
      const records = await accessService.listAudit(undefined, query.limit);
      const safeRecords = records.map(toBrowserAudit);
      const needle = query.q.toLowerCase();
      const filtered = needle
        ? safeRecords.filter((record) => JSON.stringify(record).toLowerCase().includes(needle))
        : safeRecords;
      return reply.send({ audit: filtered });
    } catch (error) {
      return sendAdminError(reply, error);
    }
  });
}

async function authorizeSession(
  request: HubCookieRequest,
  input: { hubAuth: HubAuthRuntime; platformAdmin: Pick<PlatformAdminService, "authorize"> },
) {
  // HUB-IMPL-025 §4.3: the whole request, so a gate revocation is audited with its address.
  const session = await input.hubAuth.getSession(hubRequestCookies(request));
  await input.platformAdmin.authorize(session);
  return session;
}

function requireSameOrigin(origin: string | undefined, allowedOrigin: string | undefined) {
  if (!allowedOrigin || origin !== allowedOrigin) throw new AdminOriginError();
}

function actorForSession(session: { issuer: string; subject: string }) {
  const digest = createHash("sha256").update(`${session.issuer}\n${session.subject}`).digest("hex");
  return { kind: "human" as const, ref: `staff:${digest}` };
}

function requireAksesDasar<T>(dasar: T | undefined): T {
  if (!dasar) throw new Error("Basic access administration is unavailable");
  return dasar;
}

function requireDirectory(directory: IdentityDirectory | undefined): IdentityDirectory {
  if (!directory) throw new IdentityDirectoryError("Identity directory is unavailable");
  return directory;
}

function requireAccessService(
  service:
    | Pick<ApplicationAccessService, "listApplications" | "getAccess" | "grant" | "revoke" | "listAudit">
    | undefined,
) {
  if (!service) throw new Error("Application Access administration is unavailable");
  return service;
}

function toBrowserApplication(application: {
  applicationKey: string;
  name: string;
  canonicalUrl: string;
  status: "active" | "inactive";
  governanceSummaryPath?: string | null;
  governanceAudience?: string | null;
  governanceOrder?: number;
  decisionPath?: string | null;
  decisionAudience?: string | null;
  kind?: "modul" | "luar";
  whatsappCapable?: boolean;
  machineClientId?: string | null;
  aksesDasar?: boolean;
  cabutSaatKeluar?: boolean;
}) {
  return {
    key: application.applicationKey,
    name: application.name,
    canonicalUrl: application.canonicalUrl,
    status: application.status,
    governanceSummaryPath: application.governanceSummaryPath ?? null,
    governanceAudience: application.governanceAudience ?? null,
    decisionPath: application.decisionPath ?? null,
    decisionAudience: application.decisionAudience ?? null,
    governanceOrder: application.governanceOrder ?? 0,
    kind: application.kind ?? "modul",
    whatsappCapable: application.whatsappCapable ?? false,
    machineClientId: application.machineClientId ?? null,
    aksesDasar: application.aksesDasar ?? false,
    cabutSaatKeluar: application.cabutSaatKeluar ?? true,
  };
}

function toBrowserAccess(record: {
  applicationKey: string;
  status: "active" | "revoked";
  reason: string | null;
  grantedAt: string | null;
  revokedAt: string | null;
  updatedAt: string;
}) {
  return {
    applicationKey: record.applicationKey,
    status: record.status,
    reason: record.reason,
    grantedAt: record.grantedAt,
    revokedAt: record.revokedAt,
    updatedAt: record.updatedAt,
  };
}

function toBrowserAudit(record: AuditRecord) {
  const safePayload: Record<string, unknown> = {};
  for (const key of [
    "applicationKey",
    "reason",
    "status",
    "canonicalUrl",
    "governanceSummaryPath",
    "governanceAudience",
    "kind",
    "whatsappCapable",
    "machineClientId",
    // HUB-IMPL-030: registry flag changes and the reconciler's own grants and revocations.
    "aksesDasar",
    "cabutSaatKeluar",
    "aksesDasarSebelumnya",
    "cabutSaatKeluarSebelumnya",
    "sumber",
    // §3.5: berapa orang yang akses otomatisnya ditarik administrator.
    "ditarik",
    // Perubahan saklar penyelaras (akses_dasar.setelan).
    "mode",
    "modeSebelumnya",
    "batasPencabutan",
    "batasPencabutanSebelumnya",
    "lanjutkan",
    "lanjutkanSebelumnya",
    "alasan",
    "organ",
    "positionLabel",
    "termStart",
    "termEnd",
    "provisioningPath",
    // HUB-IMPL-023: HCIS role changes carried by the Hub. Ids only; never a token.
    "requestId",
    "roleId",
    "scopeType",
    "assignmentId",
    "accountId",
    "hcisCode",
  ]) {
    const value = record.payload[key];
    if (typeof value === "string" || value === null) safePayload[key] = value;
  }
  return {
    id: record.id,
    actor: record.actor,
    action: record.action,
    targetType: record.targetType,
    outcome: record.outcome,
    payload: safePayload,
    occurredAt: record.occurredAt,
  };
}

function sendAdminError(
  reply: { status(code: number): { send(payload: { error: string }): unknown } },
  error: unknown,
) {
  if (error instanceof HubAuthError) return reply.status(error.statusCode).send({ error: error.code });
  if (error instanceof PlatformAdminAuthorizationError) {
    return reply.status(error.statusCode).send({ error: error.code });
  }
  if (error instanceof AdminOriginError) return reply.status(error.statusCode).send({ error: error.code });
  if (error instanceof z.ZodError) return reply.status(400).send({ error: "INVALID_REQUEST" });
  if (error instanceof UnknownApplicationError) return reply.status(404).send({ error: "UNKNOWN_APPLICATION" });
  if (error instanceof PenyelarasSedangBerjalanError) return reply.status(409).send({ error: "AKSES_DASAR_SIBUK" });
  if (error instanceof TarikTidakBerlakuError) return reply.status(409).send({ error: "TARIK_TIDAK_BERLAKU" });
  if (error instanceof FiturTidakTersediaError) return reply.status(404).send({ error: "NOT_FOUND" });
  if (error instanceof MachineClientInUseError) return reply.status(error.statusCode).send({ error: error.code });
  if (error instanceof IdentityDirectoryError) {
    return reply.status(503).send({ error: "IDENTITY_DIRECTORY_UNAVAILABLE" });
  }
  return reply.status(503).send({ error: "ADMIN_VERIFICATION_UNAVAILABLE" });
}
