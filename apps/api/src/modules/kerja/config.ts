import { z } from "zod";

/** KERJA-IMPL-001 §11. The OIDC client secret lives only in the production env. */
export interface KerjaConfig {
  oidc: { clientId: string; clientSecret: string };
  publicOrigin: string;
  mediaRoot: string;
  maxUploadBytes: number;
  roomQuotaBytes: number;
  reminderIntervalMs: number;
  /** Hour (0–23, Asia/Jakarta) when the daily Directory comparison and committee expiry run. */
  directorySyncHour: number;
  minFreeDiskBytes: number;
  /** KERJA-IMPL-002 §11 (D-15): most cards one bulk action may touch at once. */
  massalMaxKartu: number;
  /** KERJA-IMPL-002 §11 (D-14): most baku cards one cetakan may carry. */
  cetakanMaxKartu: number;
  /** KERJA-IMPL-002 §7: off sends nothing; the `log` adapter stands in for Kirim SQ. */
  waAktif: boolean;
  /** The client id of Kerja SQ's own Kirim SQ application card (KIRIM-IMPL-003 §5). */
  waConsumer: string;
  /** KERJA-IMPL-002 §11 and §13: cross-room search, off until the Mi8 gate passes. */
  cariLintasAktif: boolean;
  /** KERJA-IMPL-003 D-7: request doors. Off means every §3 route answers 404. */
  pintuAktif: boolean;
  /** KERJA-IMPL-003 §4.5, owner decision 14 December 2026. */
  pintuBatasHarian: number;
  pintuBatasLampiran: number;
  pintuBatasBita: number;
  pintuBatasIsian: number;
}

const booleanString = z.enum(["true", "false"]).transform((value) => value === "true");
const optionalNonempty = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((value) => (value === "" ? undefined : value), schema.optional());

const envSchema = z.object({
  KERJA_ENABLED: booleanString.prefault("false"),
  KERJA_OIDC_CLIENT_ID: optionalNonempty(z.string().trim().min(1)),
  KERJA_OIDC_CLIENT_SECRET: optionalNonempty(z.string().min(1)),
  KERJA_PUBLIC_ORIGIN: optionalNonempty(z.string().url()),
  KERJA_MEDIA_ROOT: optionalNonempty(z.string().min(1)),
  KERJA_MAX_UPLOAD_BYTES: z.coerce.number().int().min(1024).max(100 * 1024 * 1024).default(25 * 1024 * 1024),
  KERJA_ROOM_QUOTA_BYTES: z.coerce.number().int().min(1024 * 1024).max(100 * 1024 * 1024 * 1024).default(1024 * 1024 * 1024),
  KERJA_REMINDER_INTERVAL_MS: z.coerce.number().int().min(5_000).max(3_600_000).default(60_000),
  KERJA_DIRECTORY_SYNC_HOUR: z.coerce.number().int().min(0).max(23).default(5),
  KERJA_MIN_FREE_DISK_BYTES: z.coerce.number().int().min(0).default(10 * 1024 * 1024 * 1024),
  KERJA_MASSAL_MAX_KARTU: z.coerce.number().int().min(1).max(1000).default(100),
  KERJA_CETAKAN_MAX_KARTU: z.coerce.number().int().min(1).max(100).default(20),
  KERJA_WA_ENABLED: booleanString.prefault("false"),
  KERJA_WA_CONSUMER: z.string().trim().regex(/^[a-z][a-z0-9-]{1,40}$/).default("kerja"),
  KERJA_CARI_LINTAS_ENABLED: booleanString.prefault("false"),
  KERJA_PINTU_ENABLED: booleanString.prefault("false"),
  // The four limits are policy, not constants: changing one must not need a code release (§13).
  KERJA_PINTU_BATAS_HARIAN: z.coerce.number().int().min(1).max(100).default(5),
  KERJA_PINTU_BATAS_LAMPIRAN: z.coerce.number().int().min(1).max(100).default(10),
  KERJA_PINTU_BATAS_BITA: z.coerce.number().int().min(1024 * 1024).max(10 * 1024 * 1024 * 1024).default(50 * 1024 * 1024),
  KERJA_PINTU_BATAS_ISIAN: z.coerce.number().int().min(1).max(60).default(20),
});

/** Returns null when KERJA_ENABLED is not true: no route, no timer, no launcher tile. */
export function loadKerjaConfig(env: NodeJS.ProcessEnv = process.env): KerjaConfig | null {
  const parsed = envSchema.parse(env);
  if (!parsed.KERJA_ENABLED) return null;
  if (!parsed.KERJA_OIDC_CLIENT_ID || !parsed.KERJA_OIDC_CLIENT_SECRET || !parsed.KERJA_PUBLIC_ORIGIN || !parsed.KERJA_MEDIA_ROOT) {
    throw new Error("KERJA_OIDC_CLIENT_ID, KERJA_OIDC_CLIENT_SECRET, KERJA_PUBLIC_ORIGIN and KERJA_MEDIA_ROOT are required when KERJA_ENABLED=true");
  }
  return {
    oidc: { clientId: parsed.KERJA_OIDC_CLIENT_ID, clientSecret: parsed.KERJA_OIDC_CLIENT_SECRET },
    publicOrigin: parsed.KERJA_PUBLIC_ORIGIN.replace(/\/$/, ""),
    mediaRoot: parsed.KERJA_MEDIA_ROOT,
    maxUploadBytes: parsed.KERJA_MAX_UPLOAD_BYTES,
    roomQuotaBytes: parsed.KERJA_ROOM_QUOTA_BYTES,
    reminderIntervalMs: parsed.KERJA_REMINDER_INTERVAL_MS,
    directorySyncHour: parsed.KERJA_DIRECTORY_SYNC_HOUR,
    minFreeDiskBytes: parsed.KERJA_MIN_FREE_DISK_BYTES,
    massalMaxKartu: parsed.KERJA_MASSAL_MAX_KARTU,
    cetakanMaxKartu: parsed.KERJA_CETAKAN_MAX_KARTU,
    waAktif: parsed.KERJA_WA_ENABLED,
    waConsumer: parsed.KERJA_WA_CONSUMER,
    cariLintasAktif: parsed.KERJA_CARI_LINTAS_ENABLED,
    pintuAktif: parsed.KERJA_PINTU_ENABLED,
    pintuBatasHarian: parsed.KERJA_PINTU_BATAS_HARIAN,
    pintuBatasLampiran: parsed.KERJA_PINTU_BATAS_LAMPIRAN,
    pintuBatasBita: parsed.KERJA_PINTU_BATAS_BITA,
    pintuBatasIsian: parsed.KERJA_PINTU_BATAS_ISIAN,
  };
}
