import { Loader2, UserRoundX } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import ysqMark from "@/assets/brand/ysq-mark.png";

/**
 * HUB-IMPL-025 §5: "Akun berbeda". An application was opened from another one for an account that
 * is not the one available here. Nothing has changed yet: the person chooses. The same page on
 * SQ Hub and on every application this web bundle serves; the API answers for its own host.
 */
export interface AccountMismatchView {
  aplikasi: string;
  jenis: "sso" | "sesi-lokal";
  namaTersedia: string;
  penggunaTersedia: string | null;
  batal: string | null;
}

type PageState =
  | { status: "loading" }
  | { status: "ready"; view: AccountMismatchView }
  | { status: "gone" }
  | { status: "error" };

type Choice = "pakai-yang-diminta" | "lanjut";

const API = "/api/auth/akun-beda";

/** Only a path on this host or an https address; anything else stays on this page. */
export function safeRedirect(value: unknown): string | null {
  if (typeof value !== "string") return null;
  if (value.startsWith("/") && !value.startsWith("//") && !value.startsWith("/\\")) return value;
  try {
    return new URL(value).protocol === "https:" ? value : null;
  } catch {
    return null;
  }
}

export function AccountMismatchPage({ navigate = (url: string) => window.location.assign(url) }: { navigate?: (url: string) => void }) {
  const [state, setState] = useState<PageState>({ status: "loading" });
  const [busy, setBusy] = useState<Choice | null>(null);
  const [choiceFailed, setChoiceFailed] = useState(false);

  const load = useCallback(async () => {
    setState({ status: "loading" });
    try {
      const response = await fetch(API, { credentials: "same-origin", headers: { Accept: "application/json" } });
      if (response.status === 404) return setState({ status: "gone" });
      if (!response.ok) return setState({ status: "error" });
      setState({ status: "ready", view: (await response.json()) as AccountMismatchView });
    } catch {
      setState({ status: "error" });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function choose(choice: Choice) {
    setBusy(choice);
    setChoiceFailed(false);
    try {
      const response = await fetch(`${API}/${choice}`, { method: "POST", credentials: "same-origin", headers: { Accept: "application/json" } });
      if (response.status === 404) {
        setBusy(null);
        return setState({ status: "gone" });
      }
      const redirect = response.ok ? safeRedirect(((await response.json()) as { redirect?: unknown }).redirect) : null;
      if (!redirect) throw new Error("no redirect");
      navigate(redirect);
    } catch {
      setBusy(null);
      setChoiceFailed(true);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-surface px-5 py-10">
      <div className="w-full max-w-md rounded-2xl border border-border/80 bg-surface-raised p-6 shadow-[var(--shadow-raised)] sm:p-8">
        <img src={ysqMark} alt="" className="h-10 w-10 object-contain" aria-hidden="true" />
        {state.status === "loading" ? (
          <p className="mt-6 flex items-center gap-2 text-sm text-muted-foreground" role="status">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            Memuat…
          </p>
        ) : state.status === "gone" ? (
          <>
            <h1 className="mt-5 text-xl font-bold text-brand-heading">Pilihan ini sudah tidak berlaku</h1>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              Buka lagi aplikasinya dari peluncur di aplikasi yang tadi Anda pakai.
            </p>
            <a href="/" className={secondaryButton + " mt-6 w-full"}>Ke beranda</a>
          </>
        ) : state.status === "error" ? (
          <>
            <h1 className="mt-5 text-xl font-bold text-brand-heading">Halaman ini belum bisa dimuat</h1>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">Periksa koneksi, lalu coba lagi.</p>
            <button type="button" onClick={() => void load()} className={primaryButton + " mt-6 w-full"}>Coba lagi</button>
          </>
        ) : (
          <MismatchCard view={state.view} busy={busy} failed={choiceFailed} onChoose={(choice) => void choose(choice)} />
        )}
      </div>
    </main>
  );
}

export function MismatchCard({
  view,
  busy,
  failed,
  onChoose,
}: {
  view: AccountMismatchView;
  busy: Choice | null;
  failed: boolean;
  onChoose: (choice: Choice) => void;
}) {
  const available = (
    <>
      <strong className="font-bold text-foreground">{view.namaTersedia}</strong>
      {view.penggunaTersedia ? ` (${view.penggunaTersedia})` : null}
    </>
  );
  return (
    <>
      <span className="mt-5 flex h-11 w-11 items-center justify-center rounded-xl bg-brand-primary-pale text-brand-primary-deep">
        <UserRoundX className="h-5 w-5" aria-hidden="true" />
      </span>
      <h1 className="mt-4 text-xl font-bold text-brand-heading">Akun berbeda</h1>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">
        Anda membuka {view.aplikasi} dari aplikasi lain dengan akun yang berbeda.{" "}
        {view.jenis === "sso" ? <>Akun SQ di peramban ini sedang masuk sebagai {available}.</> : <>Di {view.aplikasi}, Anda sedang masuk sebagai {available}.</>}
      </p>

      <button type="button" disabled={busy !== null} onClick={() => onChoose("pakai-yang-diminta")} className={primaryButton + " mt-6 w-full"}>
        {busy === "pakai-yang-diminta" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
        Masuk dengan akun yang tadi
      </button>
      {view.jenis === "sso" ? (
        <p className="mt-2 text-xs leading-5 text-muted-foreground">
          {view.namaTersedia} akan dikeluarkan dari Akun SQ dan dari aplikasi lain yang memakai akun itu di peramban ini. Anda akan diminta masuk lagi dengan akun yang tadi.
        </p>
      ) : null}

      <button type="button" disabled={busy !== null} onClick={() => onChoose("lanjut")} className={secondaryButton + " mt-4 w-full"}>
        {busy === "lanjut" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
        Lanjut sebagai {view.namaTersedia}
      </button>

      {failed ? (
        <p className="mt-3 text-sm text-danger-ink" role="alert">Pilihan belum terkirim. Coba lagi.</p>
      ) : null}

      {view.batal ? (
        <a href={view.batal} className="mt-5 flex min-h-11 items-center justify-center text-sm font-bold text-brand-primary-deep hover:underline">
          Batal
        </a>
      ) : null}
    </>
  );
}

const primaryButton =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-brand-primary px-4 py-2.5 text-sm font-bold text-brand-foreground shadow-[var(--shadow-button)] transition hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-60";

const secondaryButton =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-border bg-surface-raised px-4 py-2 text-sm font-bold text-brand-primary-deep transition hover:bg-brand-primary-pale focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-60";
