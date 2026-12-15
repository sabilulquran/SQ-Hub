import { z } from "zod";

/**
 * QURAN-IMPL-001 §14. The OIDC client secret lives only in `shared/final.env` on Mi8.
 *
 * `QURAN_CONTENT_ROOT` is optional on purpose: the door of Q1 works without an edition, and the
 * content routes of Q3 simply are not registered when there is nowhere to read one from. The
 * sync credentials (`QURAN_QF_*`) belong to the pipeline, which runs outside this process, and
 * are deliberately not read here — Hub serves what is on disk and never calls Quran Foundation.
 */
export interface QuranConfig {
  oidc: { clientId: string; clientSecret: string };
  publicOrigin: string;
  content: { root: string; staleHours: number } | null;
}

const booleanString = z.enum(["true", "false"]).transform((value) => value === "true");
const optionalNonempty = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((value) => (value === "" ? undefined : value), schema.optional());

const envSchema = z.object({
  QURAN_ENABLED: booleanString.prefault("false"),
  QURAN_OIDC_CLIENT_ID: optionalNonempty(z.string().trim().min(1)),
  QURAN_OIDC_CLIENT_SECRET: optionalNonempty(z.string().min(1)),
  QURAN_PUBLIC_ORIGIN: optionalNonempty(z.string().url()),
  QURAN_CONTENT_ROOT: optionalNonempty(z.string().trim().min(1)),
  QURAN_SYNC_STALE_HOURS: z.coerce.number().int().min(1).prefault(336),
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
    content: parsed.QURAN_CONTENT_ROOT
      ? { root: parsed.QURAN_CONTENT_ROOT, staleHours: parsed.QURAN_SYNC_STALE_HOURS }
      : null,
  };
}
