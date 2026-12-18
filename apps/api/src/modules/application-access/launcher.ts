import { accountFingerprint, withAccountFingerprint } from "../hub-auth/account-fingerprint.js";
import type { HubWorkspaceApplicationSource } from "../hub-auth/workspace-repository.js";

/**
 * HUB-IMPL-022: the application list every SQ Core app shows in its header launcher.
 * Same rows as GET /api/workspace (active application + active grant, ordered by name),
 * minus SQ Hub itself, because each app renders the SQ Hub row on its own.
 */
export const HUB_APPLICATION_KEY = "sq-hub";

export interface LauncherApplication {
  key: string;
  name: string;
  canonicalUrl: string;
  /**
   * HUB-IMPL-025 §3: `canonicalUrl` with `akun=<fingerprint>` of the identity asked about, so the
   * application opened from the launcher knows which account was meant.
   */
  launchUrl: string;
}

export async function listLauncherApplications(
  source: HubWorkspaceApplicationSource,
  identity: { issuer: string; subject: string },
  hubOrigin?: string,
): Promise<LauncherApplication[]> {
  const rows = await source.listAuthorizedApplications(identity);
  const fingerprint = accountFingerprint(identity);
  return rows
    .filter((row) => row.applicationKey !== HUB_APPLICATION_KEY && !(hubOrigin && sameOrigin(row.canonicalUrl, hubOrigin)))
    .map((row) => ({
      key: row.applicationKey,
      name: row.name,
      canonicalUrl: row.canonicalUrl,
      launchUrl: withAccountFingerprint(row.canonicalUrl, fingerprint),
    }));
}

/**
 * HUB-IMPL-022 §3 answer with HUB-IMPL-025 §3 added: `hubUrl` is SQ Hub's address carrying the
 * same `akun`, for the SQ Hub row, "Lihat semua aplikasi" and the account link.
 */
export async function launcherAnswer(
  source: HubWorkspaceApplicationSource,
  identity: { issuer: string; subject: string },
  hubOrigin?: string,
): Promise<{ applications: LauncherApplication[]; hubUrl?: string }> {
  const applications = await listLauncherApplications(source, identity, hubOrigin);
  if (!hubOrigin) return { applications };
  return { applications, hubUrl: withAccountFingerprint(new URL("/", hubOrigin).href, accountFingerprint(identity)) };
}

function sameOrigin(url: string, origin: string): boolean {
  try {
    return new URL(url).origin === new URL(origin).origin;
  } catch {
    return false;
  }
}
