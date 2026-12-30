import { CheckCircle2, Eye, EyeOff, LoaderCircle, ShieldAlert } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useState } from "react";

import { BrandLockup } from "@/components/BrandLockup";
import { readActivationToken, refusalMessage } from "@/activation-link";

/**
 * HUB-IMPL-027 — the page an employee opens from the activation link HC sent over WhatsApp.
 *
 * The password belongs to Akun SQ, so it is typed here and written here. The token travels in the
 * URL fragment, which browsers never send to a server and never put in a Referer header; the page
 * reads it once and clears it from the address bar before anything else happens.
 */

const MIN_PASSWORD = 12;


/** ORGAN-IMPL-002 §3.4: an Organ Yayasan member uses the same page, signed in by e-mail, not NIP. */
type Account = "staff" | "organ";

type Stage =
  | { name: "checking" }
  | { name: "refused"; code: string }
  | { name: "form"; employeeNumber: string; expiresAt: string; account: Account }
  | { name: "saving"; employeeNumber: string; expiresAt: string; account: Account }
  | { name: "done"; signInPath: string; account: Account };

function accountOf(value: unknown): Account {
  return value === "organ" ? "organ" : "staff";
}

function expiryText(expiresAt: string): string {
  const at = new Date(expiresAt);
  if (Number.isNaN(at.getTime())) return "";
  return at.toLocaleString("id-ID", { dateStyle: "long", timeStyle: "short" });
}

async function refusalCode(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: unknown };
    return typeof body.error === "string" ? body.error : "ACTIVATION_LINK_INVALID";
  } catch {
    return "ACTIVATION_LINK_INVALID";
  }
}

export function ActivationPage() {
  const [token, setToken] = useState<string | null>(null);
  const [stage, setStage] = useState<Stage>({ name: "checking" });
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    const found = readActivationToken(window.location.hash);
    // The token stays in the address bar until the password is set. Reloading is what people do
    // on a phone when a form seems stuck, and Akun SQ can refuse for reasons that pass -- a slow
    // Keycloak, a password the policy turns down. Taking the token away first turns every one of
    // those into "mintalah tautan baru kepada bagian SDM". It is in their WhatsApp thread anyway.
    if (!found) {
      setStage({ name: "refused", code: "ACTIVATION_LINK_INVALID" });
      return;
    }
    setToken(found);
    void (async () => {
      try {
        const response = await fetch("/api/activation/preview", {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ token: found }),
        });
        if (!response.ok) {
          setStage({ name: "refused", code: await refusalCode(response) });
          return;
        }
        const body = (await response.json()) as { employeeNumber: string; expiresAt: string; account?: string };
        setStage({ name: "form", employeeNumber: body.employeeNumber, expiresAt: body.expiresAt, account: accountOf(body.account) });
      } catch {
        setStage({ name: "refused", code: "ACTIVATION_UNAVAILABLE" });
      }
    })();
  }, []);

  const submit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (stage.name !== "form" || !token) return;
      if (password.length < MIN_PASSWORD) {
        setFormError(`Kata sandi minimal ${MIN_PASSWORD} karakter.`);
        return;
      }
      if (password !== confirm) {
        setFormError("Kedua isian kata sandi belum sama.");
        return;
      }
      setFormError(null);
      setStage({ ...stage, name: "saving" });
      try {
        const response = await fetch("/api/activation/complete", {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ token, password }),
        });
        if (!response.ok) {
          const code = await refusalCode(response);
          // A refused password is the one refusal the employee can act on without a new link.
          if (code === "PASSWORD_REJECTED") {
            setFormError(refusalMessage(code));
            setStage({ ...stage, name: "form" });
            return;
          }
          setStage({ name: "refused", code });
          return;
        }
        const body = (await response.json()) as { signInPath: string; account?: string };
        setPassword("");
        setConfirm("");
        // Done: now it may go. A spent token is no longer a credential, but there is no reason
        // for it to stay on the screen, in the history, or in a shared tab.
        window.history.replaceState(null, "", window.location.pathname);
        setStage({ name: "done", signInPath: body.signInPath, account: accountOf(body.account ?? stage.account) });
      } catch {
        setFormError("Kata sandi belum tersimpan. Periksa sambungan, lalu coba lagi.");
        setStage({ ...stage, name: "form" });
      }
    },
    [confirm, password, stage, token],
  );

  return (
    <main className="flex min-h-screen items-start justify-center bg-surface px-5 py-10 sm:py-16">
      <div className="w-full max-w-md">
        <div className="mb-6 flex justify-center">
          <BrandLockup appName="Akun SQ" />
        </div>
        <section className="rounded-2xl border border-border/80 bg-surface-raised p-6 shadow-[var(--shadow-soft)] sm:p-8">
          {stage.name === "checking" ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
              <LoaderCircle className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
              Memeriksa tautan…
            </div>
          ) : null}

          {stage.name === "refused" ? (
            <div>
              <div className="flex items-center gap-3 text-brand-heading">
                <ShieldAlert className="h-5 w-5" aria-hidden="true" />
                <h1 className="font-display text-xl font-bold">Tautan belum bisa dipakai</h1>
              </div>
              <p className="mt-3 text-sm leading-6 text-muted-foreground">{refusalMessage(stage.code)}</p>
            </div>
          ) : null}

          {stage.name === "done" ? <ActivationDone stage={stage} /> : null}

          {stage.name === "form" || stage.name === "saving" ? (
            <form onSubmit={submit}>
              <h1 className="font-display text-xl font-bold text-brand-heading">Buat kata sandi Akun SQ</h1>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">
                {stage.account === "organ" ? "Untuk akun " : "Untuk NIP "}
                <span className="font-semibold text-brand-heading">{stage.employeeNumber}</span>. Tautan ini
                berlaku sampai {expiryText(stage.expiresAt)} dan hanya dapat dipakai satu kali.
              </p>
              {stage.account === "organ" ? (
                <p className="mt-2 text-sm leading-6 text-muted-foreground">
                  Saat masuk pertama kali, Akun SQ meminta Anda memasang aplikasi autentikator di HP (misalnya Google
                  Authenticator) untuk verifikasi dua langkah. Siapkan HP Anda.
                </p>
              ) : null}

              <label className="mt-5 block text-sm font-semibold text-brand-heading" htmlFor="activation-password">
                Kata sandi baru
              </label>
              <PasswordInput
                id="activation-password"
                minLength={MIN_PASSWORD}
                value={password}
                onChange={setPassword}
                disabled={stage.name === "saving"}
              />
              <p className="mt-1.5 text-xs text-muted-foreground">Minimal {MIN_PASSWORD} karakter.</p>

              <label className="mt-4 block text-sm font-semibold text-brand-heading" htmlFor="activation-confirm">
                Ulangi kata sandi
              </label>
              <PasswordInput
                id="activation-confirm"
                value={confirm}
                onChange={setConfirm}
                disabled={stage.name === "saving"}
              />

              {formError ? (
                <p className="mt-3 text-sm font-semibold text-danger-ink" role="alert">
                  {formError}
                </p>
              ) : null}

              <button
                className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-brand-primary px-4 py-2.5 text-sm font-bold text-brand-foreground shadow-[var(--shadow-button)] disabled:opacity-60"
                type="submit"
                disabled={stage.name === "saving"}
              >
                {stage.name === "saving" ? (
                  <LoaderCircle className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                ) : null}
                Simpan kata sandi
              </button>
            </form>
          ) : null}
        </section>
      </div>
    </main>
  );
}

/**
 * A password field with its own show/hide control. Exported for the page test.
 *
 * The control is the page's, not the browser's: Edge draws a reveal button of its own on password
 * inputs, Safari on iOS draws none, so a page that relies on the browser has an eye on a laptop and
 * nothing on an iPhone. Edge's is switched off here so there is never two. The text is 16px on a
 * phone, upright or turned sideways, because iOS zooms the page when a smaller input takes focus.
 */
export function PasswordInput({
  id,
  value,
  onChange,
  disabled,
  minLength,
  defaultShown = false,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  minLength?: number;
  /** Starts revealed. The page never passes it; the test does, having no way to press the button. */
  defaultShown?: boolean;
}) {
  const [wanted, setWanted] = useState(defaultShown);
  // Sending the form masks the field and forgets the choice: a password is not left readable on a
  // screen that is waiting, and when Akun SQ turns it down the field comes back masked rather than
  // opening by itself. Whoever wants to look again presses the eye again.
  if (disabled && wanted) setWanted(false);
  const shown = wanted && !disabled;
  const Icon = shown ? EyeOff : Eye;
  return (
    <div className="relative mt-1.5">
      <input
        id={id}
        className="w-full rounded-xl border border-border/80 bg-surface py-2.5 pl-3 pr-12 text-base lg:text-sm [&::-ms-clear]:hidden [&::-ms-reveal]:hidden"
        type={shown ? "text" : "password"}
        autoComplete="new-password"
        // Shown as plain text, a phone keyboard would otherwise capitalise and "correct" the password.
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        minLength={minLength}
        required
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
      />
      <button
        type="button"
        className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-xl text-muted-foreground hover:text-brand-heading focus-visible:text-brand-heading focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-primary disabled:opacity-60"
        // The label says what a press does and changes with it. No aria-pressed beside it: the two
        // together read out as "Sembunyikan kata sandi, dipilih" while the password is in plain sight.
        aria-label={shown ? "Sembunyikan kata sandi" : "Tampilkan kata sandi"}
        aria-controls={id}
        // Keeps the focus, and so the phone keyboard, on the field while the eye is pressed.
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => setWanted((current) => !current)}
        disabled={disabled}
      >
        <Icon className="h-5 w-5" aria-hidden="true" />
      </button>
    </div>
  );
}

/** The last screen. Exported for the page test, which renders it without a token. */
export function ActivationDone({ stage }: { stage: { signInPath: string; account: Account } }) {
  const organ = stage.account === "organ";
  const toPortal = organ && /^https:\/\//.test(stage.signInPath);
  return (
    <div>
      <div className="flex items-center gap-3 text-brand-heading">
        <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
        <h1 className="font-display text-xl font-bold">Kata sandi sudah dibuat</h1>
      </div>
      {organ ? (
        <p className="mt-3 text-sm leading-6 text-muted-foreground">
          Masuk dengan alamat surel Anda dan kata sandi yang baru saja dibuat. Saat masuk pertama, Akun SQ meminta Anda
          memasang aplikasi autentikator di HP; ikuti petunjuknya sampai selesai.
        </p>
      ) : (
        <p className="mt-3 text-sm leading-6 text-muted-foreground">
          Nomor WhatsApp Anda ikut tercatat terverifikasi karena tautan ini hanya sampai ke nomor itu.
          Alamat surel belum terverifikasi; Anda bisa mengurusnya kapan saja dari halaman Akun.
        </p>
      )}
      <a
        className="mt-5 inline-flex items-center justify-center rounded-xl bg-brand-primary px-4 py-2.5 text-sm font-bold text-brand-foreground shadow-[var(--shadow-button)]"
        href={stage.signInPath}
      >
        {toPortal ? "Masuk ke Portal Organ" : "Masuk ke Akun SQ"}
      </a>
    </div>
  );
}
