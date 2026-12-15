import { z } from "zod";

/**
 * QURAN-IMPL-001 §14. The OIDC client secret lives only in `shared/final.env` on Mi8.
 *
 * Slice Q1 configures the door only. The content variables of §14 (`QURAN_CONTENT_ROOT`,
 * `QURAN_SOURCE`, `QURAN_QF_CLIENT_ID`, `QURAN_QF_CLIENT_SECRET`, `QURAN_SYNC_INTERVAL_HOURS`,
 * `QURAN_SYNC_STALE_HOURS`) arrive with the pipeline in Q2 and the content routes in Q3; adding
 * them here before anything reads them would only invite setting them early.
 */
export interface QuranConfig {
  oidc: { clientId: string; clientSecret: string };
  publicOrigin: string;
}

const booleanString = z.enum(["true", "false"]).transform((value) => value === "true");
const optionalNonempty = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((value) => (value === "" ? undefined : value), schema.optional());

const envSchema = z.object({
  QURAN_ENABLED: booleanString.prefault("false"),
  QURAN_OIDC_CLIENT_ID: optionalNonempty(z.string().trim().min(1)),
  QURAN_OIDC_CLIENT_SECRET: optionalNonempty(z.string().min(1)),
  QURAN_PUBLIC_ORIGIN: optionalNonempty(z.string().url()),
});

/** Returns null when QURAN_ENABLED is not true: no route, no timer, no launcher tile. */
export function loadQuranConfig(env: NodeJS.ProcessEnv = process.env): QuranConfig | null {
  const parsed = envSchema.parse(env);
  if (!parsed.QURAN_ENABLED) return null;
  if (!parsed.QURAN_OIDC_CLIENT_ID || !parsed.QURAN_OIDC_CLIENT_SECRET || !parsed.QURAN_PUBLIC_ORIGIN) {
    throw new Error(
      "QURAN_OIDC_CLIENT_ID, QURAN_OIDC_CLIENT_SECRET and QURAN_PUBLIC_ORIGIN are required when QURAN_ENABLED=true",
    );
  }
  return {
    oidc: { clientId: parsed.QURAN_OIDC_CLIENT_ID, clientSecret: parsed.QURAN_OIDC_CLIENT_SECRET },
    publicOrigin: parsed.QURAN_PUBLIC_ORIGIN.replace(/\/$/, ""),
  };
}
