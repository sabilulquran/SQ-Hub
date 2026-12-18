import { useCallback, useEffect, useState } from "react";

import { AktivitasPage, type AktivitasState } from "@/kirim/AktivitasPage";
import { DokumentasiApiPage } from "@/kirim/DokumentasiApiPage";
import { AntreanPage, type AntreanState } from "@/kirim/AntreanPage";
import { ImporPage, type ImporState } from "@/kirim/ImporPage";
import { JanganHubungiPage, type JanganHubungiState } from "@/kirim/JanganHubungiPage";
import { kirimFetch, KirimRequestError, loadKirimLauncher, loadKirimSesi, type KirimContext, type SesiKirim } from "@/kirim/api";
import { KirimShell, secondaryButton, StateCard } from "@/kirim/KirimShell";
import { resolveKirimRoute } from "@/kirim/routes";
import { NomorPage, type NomorState } from "@/kirim/NomorPage";
import type { WorkspaceApplication } from "@/types";
import { goToSignIn } from "@/gate";

type AppState =
  | { status: "loading" }
  | { status: "ready"; context: KirimContext }
  | { status: "forbidden"; code: string }
  | { status: "error"; message: string };

const FORBIDDEN_TEXT: Record<string, string> = {
  kirim_admin_required: "Anda belum ditetapkan sebagai pengelola Kirim SQ",
  kirim_access_denied: "Anda belum punya akses aplikasi Kirim SQ",
};

function startupError(): string | null {
  const category = new URLSearchParams(window.location.search).get("authError");
  if (category === "identity_unavailable") return "Akun SQ belum dapat dihubungi. Coba lagi beberapa saat.";
  if (category === "oidc_failed") return "Proses masuk melalui Akun SQ belum dapat diselesaikan. Silakan coba lagi.";
  return null;
}

/** Kirim SQ on `kirim.sabilulquran.or.id`: Application Access `kirim-sq` plus `kirim_admin` (§7.2). */
export function KirimApp() {
  const [state, setState] = useState<AppState>(() => {
    const error = startupError();
    return error ? { status: "error", message: error } : { status: "loading" };
  });
  const route = resolveKirimRoute(window.location.pathname);
  const [launcherApplications, setLauncherApplications] = useState<WorkspaceApplication[] | null>(null);
  // sq-core-app-shell.md: read apart from the access check, so the account menu and the refusal
  // screen can say whose session this is even when Kirim SQ refuses it.
  const [sesi, setSesi] = useState<SesiKirim | null>(null);

  const load = useCallback(async () => {
    setState({ status: "loading" });
    try {
      setState({ status: "ready", context: await kirimFetch<KirimContext>("/context") });
    } catch (failure) {
      if (failure instanceof KirimRequestError && failure.status === 401) {
        // HUB-IMPL-025 §4.4: the silent check for GERBANG_PERLU_DIPERIKSA, the ordinary start otherwise.
        goToSignIn(failure.code);
        return;
      }
      if (failure instanceof KirimRequestError && failure.status === 403) {
        setState({ status: "forbidden", code: failure.code });
        return;
      }
      setState({ status: "error", message: "Kirim SQ belum dapat dibuka. Silakan coba lagi." });
    }
  }, []);

  useEffect(() => {
    document.title = route === "dokumentasi-api" ? "Dokumentasi API Kirim · Yayasan Sabilul Qur'an" : "Kirim SQ · Yayasan Sabilul Qur'an";
    // The API guide is public: no session check, no redirect to sign-in.
    if (route === "dokumentasi-api") return;
    // HUB-IMPL-022: independent of the access check, and of a failed sign-in, so the way back to
    // SQ Hub and the account menu show on every screen.
    void loadKirimLauncher().then(setLauncherApplications);
    void loadKirimSesi().then(setSesi);
    if (startupError()) return;
    void load();
  }, [load, route]);

  const logout = useCallback(async () => {
    try {
      const response = await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin", headers: { Accept: "application/json" } });
      const body = response.ok ? ((await response.json()) as { logoutUrl?: string | null }) : {};
      window.location.assign(body.logoutUrl || "/");
    } catch {
      window.location.assign("/");
    }
  }, []);

  return (
    <KirimAppView
      state={state}
      route={route}
      sesi={sesi}
      launcherApplications={launcherApplications}
      onLogout={logout}
      onRetry={() => {
        window.history.replaceState({}, "", window.location.pathname);
        void load();
      }}
    />
  );
}

/**
 * Which account was refused, and how to change it. Two accounts can live in one browser at once —
 * an SSO cookie for one, an application session for another — and a refusal that never says whose
 * it is reads as a broken application rather than a correct answer. Name and username only.
 */
function akunKalimat(sesi: { displayName: string; username: string | null } | null | undefined): string {
  if (!sesi) return "";
  const akun = sesi.username ? `${sesi.displayName} (${sesi.username})` : sesi.displayName;
  return `Anda masuk sebagai ${akun}. Bila akses Anda ada pada akun lain, keluar lewat menu akun di kanan atas, lalu masuk lagi dengan akun itu. `;
}

export function KirimAppView({
  state,
  route,
  sesi,
  launcherApplications,
  onLogout,
  onRetry,
  preview,
}: {
  state: AppState;
  route: ReturnType<typeof resolveKirimRoute>;
  /** The signed-in account, read from the session alone (sq-core-app-shell.md). */
  sesi?: SesiKirim | null;
  launcherApplications?: WorkspaceApplication[] | null;
  onLogout?: () => void | Promise<void>;
  onRetry?: () => void;
  preview?: { nomor?: NomorState; antrean?: AntreanState; janganHubungi?: JanganHubungiState; aktivitas?: AktivitasState; impor?: ImporState };
}) {
  // The account menu belongs on every screen, the refusal included: without it nobody can see
  // which of their accounts Kirim SQ is answering, or leave it.
  const displayName = state.status === "ready" ? state.context.displayName : sesi?.displayName;
  const akun = {
    ...(displayName ? { displayName } : {}),
    ...(state.status === "ready" ? {} : { accountRoleLabel: "Akun SQ" }),
    ...(displayName && onLogout ? { onLogout } : {}),
  };
  if (route === "dokumentasi-api") {
    return (
      <KirimShell active={route} launcherApplications={launcherApplications ?? null} {...akun}>
        <DokumentasiApiPage />
      </KirimShell>
    );
  }
  return (
    <KirimShell active={route} launcherApplications={launcherApplications ?? null} {...akun}>
      {state.status === "loading" ? <StateCard kind="loading" title="Memeriksa akses Kirim SQ" /> : null}
      {state.status === "forbidden" ? (
        <StateCard kind="forbidden" title={FORBIDDEN_TEXT[state.code] ?? "Akses Kirim SQ ditolak"} body={`${akunKalimat(sesi)}Hubungi Kepala HCM bila Anda perlu mengelola nomor WhatsApp yayasan.`} />
      ) : null}
      {state.status === "error" ? (
        <StateCard kind="error" title="Kirim SQ belum dapat dibuka" body={state.message} action={onRetry ? <button type="button" className={secondaryButton} onClick={onRetry}>Coba lagi</button> : undefined} />
      ) : null}
      {state.status === "ready" && route === "nomor" ? <NomorPage {...(preview?.nomor ? { preview: preview.nomor } : {})} /> : null}
      {state.status === "ready" && route === "antrean" ? <AntreanPage {...(preview?.antrean ? { preview: preview.antrean } : {})} /> : null}
      {state.status === "ready" && route === "jangan-hubungi" ? <JanganHubungiPage {...(preview?.janganHubungi ? { preview: preview.janganHubungi } : {})} /> : null}
      {state.status === "ready" && route === "aktivitas" ? <AktivitasPage {...(preview?.aktivitas ? { preview: preview.aktivitas } : {})} /> : null}
      {state.status === "ready" && route === "impor" ? <ImporPage {...(preview?.impor ? { preview: preview.impor } : {})} /> : null}
      {state.status === "ready" && route === "not-found" ? <StateCard kind="empty" title="Halaman tidak ditemukan" action={<a className={secondaryButton} href="/nomor">Ke Aplikasi</a>} /> : null}
    </KirimShell>
  );
}
