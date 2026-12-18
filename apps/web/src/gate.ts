/**
 * HUB-IMPL-025 (SQ-GATE) §4.4 and §5, for every application this web bundle serves: SQ Hub,
 * Kerja SQ, Kirim SQ, Sekretariat SQ, Al-Qur'an and Portal Organ.
 *
 * One browser holds one Akun SQ session. When the browser's session no longer matches the gate,
 * the API answers 401 and the page goes straight back to the start route — it never shows a
 * "Masuk dengan Akun SQ" button on the ordinary path, because the person is already signed in to
 * Akun SQ and a button would only ask them to do what the browser can do by itself.
 */

/** The gate asked for a silent check: the session is still good, but unproven. */
export const GATE_RECHECK_CODE = "GERBANG_PERLU_DIPERIKSA";
/** The gate moved to another account: the session has already been ended. */
export const GATE_CHANGED_CODE = "GERBANG_BERUBAH";

/**
 * Where a 401 sends the browser. `GERBANG_PERLU_DIPERIKSA` asks for the silent check
 * (`prompt=none`), which costs no screen when Akun SQ still has a session. Every other 401 — an
 * ended session, a changed gate, an expired one — takes the ordinary start route.
 */
export function signInPathFor(code: string | null | undefined, returnTo?: "account"): string {
  const query = new URLSearchParams();
  if (returnTo) query.set("returnTo", returnTo);
  if (code === GATE_RECHECK_CODE) query.set("periksa", "1");
  const search = query.toString();
  return search ? `/api/auth/oidc/start?${search}` : "/api/auth/oidc/start";
}

/**
 * Leaves for the start route. `replace`, not `assign`: a refused page must not become a step in
 * the browser's history that Back can return to.
 */
export function goToSignIn(code?: string | null, returnTo?: "account"): void {
  window.location.replace(signInPathFor(code, returnTo));
}

/** Reads the code out of a 401 body, which may be anything or nothing at all. */
export async function refusalCode(response: Response): Promise<string | null> {
  try {
    const body = (await response.clone().json()) as { error?: unknown };
    return typeof body.error === "string" ? body.error : null;
  } catch {
    return null;
  }
}

/** §3: `<prefix>_kabar_akun`, the only one of the four cookies a page may read. */
export function accountNoticeCookieName(prefix: string): string {
  return `${prefix}_kabar_akun`;
}

/** How long the notice stays on screen before it hides itself (§5). */
export const ACCOUNT_NOTICE_VISIBLE_MS = 8_000;

/** The browser's cookie header as a tiny store; `document.cookie` may throw in a sandbox. */
export interface NoticeJar {
  read(): string;
  write(entry: string): void;
  secure: boolean;
}

export function documentNoticeJar(): NoticeJar | undefined {
  try {
    const page = window.document;
    return {
      read: () => page.cookie,
      write: (entry) => {
        page.cookie = entry;
      },
      secure: window.location.protocol === "https:",
    };
  } catch {
    return undefined;
  }
}

/**
 * True when the callback has just announced that the account in this browser changed. Reading it
 * clears it, so the notice is shown once and a reload does not bring it back.
 */
export function takeAccountNotice(prefix: string, jar = documentNoticeJar()): boolean {
  if (!jar) return false;
  const name = accountNoticeCookieName(prefix);
  try {
    const present = jar
      .read()
      .split(";")
      .map((part) => part.trim())
      .some((part) => part === `${name}=1`);
    if (!present) return false;
    // Cleared the way it was set: a host cookie on the whole site, with no Domain.
    jar.write(`${name}=; Path=/; Max-Age=0; SameSite=Lax${jar.secure ? "; Secure" : ""}`);
    return true;
  } catch {
    return false;
  }
}
