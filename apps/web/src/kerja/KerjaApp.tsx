import { useCallback, useEffect, useState } from "react";

import { AdminPage } from "@/kerja/AdminPage";
import { kerjaFetch, KerjaRequestError, loadKerjaLauncher, loadKerjaSesi, type KerjaContext, type SesiKerja } from "@/kerja/api";
import { CetakanPage } from "@/kerja/CetakanPage";
import { PengumumanPage } from "@/kerja/PengumumanPage";
import { KalenderPage } from "@/kerja/KalenderPage";
import { KartuRedirect } from "@/kerja/KartuRedirect";
import { KerjaShell } from "@/kerja/KerjaShell";
import { PapanPage, RuangRedirect } from "@/kerja/PapanPage";
import { AjukanPage, PermintaanListPage, PermintaanPage } from "@/kerja/PermintaanPages";
import { PreferensiPage } from "@/kerja/PreferensiPage";
import { PengaturanPage } from "@/kerja/PengaturanPage";
import { ProgramDetailPage, ProgramListPage } from "@/kerja/ProgramPage";
import { PersetujuanPage, VersiPage } from "@/kerja/VersiPage";
import { resolveKerjaRoute, type KerjaRoute } from "@/kerja/routes";
import { ArsipPage, BerkasPage, CariPage } from "@/kerja/RuangPages";
import { RuangListPage, TugasPage } from "@/kerja/TugasPage";
import { Link, secondaryButton, StateCard, ViewerContext, WaContext } from "@/kerja/ui";
import type { WorkspaceApplication } from "@/types";
import { goToSignIn } from "@/gate";

type AppState =
  | { status: "loading" }
  | { status: "ready"; context: KerjaContext }
  | { status: "forbidden"; code: string; message: string }
  | { status: "error"; message: string };

function startupError(): string | null {
  const category = new URLSearchParams(window.location.search).get("authError");
  if (category === "identity_unavailable") return "Akun Sabilul Qur'an belum dapat dihubungi. Coba lagi beberapa saat.";
  if (category === "oidc_failed") return "Proses masuk melalui Akun Sabilul Qur'an belum dapat diselesaikan. Silakan coba lagi.";
  return null;
}

/** Kerja on `kerja.sabilulquran.or.id`: Application Access `kerja-sq` and a Directory person (§7.2). */
export function KerjaApp() {
  const [state, setState] = useState<AppState>(() => {
    const error = startupError();
    return error ? { status: "error", message: error } : { status: "loading" };
  });
  const [route, setRoute] = useState<KerjaRoute>(() => resolveKerjaRoute(window.location.pathname));
  const [launcherApplications, setLauncherApplications] = useState<WorkspaceApplication[] | null>(null);
  // sq-core-app-shell.md: read apart from the access check, so the account menu and the refusal
  // screen can say whose session this is even when Kerja refuses it.
  const [sesi, setSesi] = useState<SesiKerja | null>(null);

  const load = useCallback(async () => {
    setState({ status: "loading" });
    try {
      setState({ status: "ready", context: await kerjaFetch<KerjaContext>("/context") });
    } catch (failure) {
      if (failure instanceof KerjaRequestError && failure.status === 401) {
        // HUB-IMPL-025 §4.4: the silent check for GERBANG_PERLU_DIPERIKSA, the ordinary start otherwise.
        goToSignIn(failure.code);
        return;
      }
      if (failure instanceof KerjaRequestError && failure.status === 403) {
        setState({ status: "forbidden", code: failure.code, message: failure.message });
        return;
      }
      setState({ status: "error", message: "Kerja belum dapat dibuka. Silakan coba lagi." });
    }
  }, []);

  useEffect(() => {
    document.title = "Kerja · Yayasan Sabilul Qur'an";
    let path = window.location.pathname;
    const sync = () => {
      if (window.location.pathname === path) return;
      path = window.location.pathname;
      setRoute(resolveKerjaRoute(path));
      window.scrollTo({ top: 0 });
    };
    window.addEventListener("popstate", sync);
    // Both stand apart from the access check and from a failed sign-in: even on the startup
    // error screen the reader should see the way back to SQ Hub and, if a session is still
    // there, which account it belongs to. Neither call throws; both answer null when there is
    // nothing to show.
    void loadKerjaLauncher().then(setLauncherApplications);
    void loadKerjaSesi().then(setSesi);
    if (!startupError()) void load();
    return () => window.removeEventListener("popstate", sync);
  }, [load]);

  const logout = useCallback(async () => {
    try {
      const response = await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin", headers: { Accept: "application/json" } });
      const body = response.ok ? ((await response.json()) as { logoutUrl?: string | null }) : {};
      window.location.assign(body.logoutUrl || "/");
    } catch {
      window.location.assign("/");
    }
  }, []);

  return <KerjaAppView state={state} route={route} sesi={sesi} launcherApplications={launcherApplications} onLogout={logout} onRetry={() => { window.history.replaceState({}, "", window.location.pathname); void load(); }} />;
}

export function KerjaAppView({
  state,
  route,
  sesi,
  launcherApplications,
  onLogout,
  onRetry,
}: {
  state: AppState;
  route: KerjaRoute;
  /** The signed-in account, read from the session alone (sq-core-app-shell.md). */
  sesi?: SesiKerja | null;
  launcherApplications?: WorkspaceApplication[] | null;
  onLogout?: () => void | Promise<void>;
  onRetry?: () => void;
}) {
  const ready = state.status === "ready" ? state.context : null;
  // Someone with access but no Directory person can sign out, but has no tasks or rooms.
  const usable = ready !== null && ready.orang !== null;
  // The account menu belongs on every screen, Memeriksa akses and the refusal included: without
  // it nobody can see which of their accounts Kerja is answering, or leave it. The name comes
  // from Kerja's own context when it has one, and from the session when it does not.
  const displayName = ready?.displayName ?? sesi?.displayName;
  return (
    <KerjaShell
      route={route}
      pengelola={ready?.pengelola ?? false}
      persetujuan={ready?.persetujuanMenunggu ?? 0}
      launcherApplications={launcherApplications ?? null}
      showNotifications={usable}
      {...(displayName ? { displayName } : {})}
      {...(!ready ? { accountRoleLabel: "Akun SQ" } : {})}
      {...(displayName && onLogout ? { onLogout } : {})}
    >
      {state.status === "loading" ? <StateCard kind="loading" title="Memeriksa akses Kerja" /> : null}
      {state.status === "forbidden" ? (
        <StateCard
          kind="forbidden"
          title={state.code === "kerja_access_denied" ? "Anda belum punya akses aplikasi Kerja" : "Akses Kerja ditolak"}
          body={`${akunKalimat(sesi)}${state.code === "kerja_access_denied" ? "Hubungi Kepala HCM bila Anda seharusnya memakai Kerja." : state.message}`}
        />
      ) : null}
      {state.status === "error" ? <StateCard kind="error" title="Kerja belum dapat dibuka" body={state.message} action={onRetry ? <button type="button" className={secondaryButton} onClick={onRetry}>Coba lagi</button> : undefined} /> : null}
      {ready && !usable && route.name !== "admin" ? (
        <StateCard kind="forbidden" title="Akun Anda belum tercatat di Organization Directory" body={ready.directoryTersedia ? "Kerja memakai data pegawai dari HCIS. Hubungi HCM agar akun Anda ditautkan ke data kepegawaian Anda." : "Organization Directory belum tersedia. Coba lagi beberapa saat."} />
      ) : null}
      {usable || (ready && route.name === "admin") ? <ViewerContext.Provider value={ready.orang?.id ?? null}><WaContext.Provider value={ready.waTersedia}><Page route={route} /></WaContext.Provider></ViewerContext.Provider> : null}
    </KerjaShell>
  );
}

/**
 * Which account was refused, and how to change it. Two accounts can live in one browser at once —
 * an SSO cookie for one, a Kerja session for another — and a refusal that never says whose it is
 * reads as a broken application rather than a correct answer. Display name and username only.
 */
function akunKalimat(sesi?: SesiKerja | null): string {
  if (!sesi) return "";
  const akun = sesi.username ? `${sesi.displayName} (${sesi.username})` : sesi.displayName;
  return `Anda masuk sebagai ${akun}. Bila akses Kerja Anda ada pada akun lain, keluar lewat menu akun di kanan atas, lalu masuk lagi dengan akun itu. `;
}

function Page({ route }: { route: KerjaRoute }) {
  switch (route.name) {
    case "tugas": return <TugasPage />;
    case "ruang-daftar": return <RuangListPage />;
    case "ruang": return <RuangRedirect key={route.ruangId} ruangId={route.ruangId} />;
    case "papan": return <PapanPage key={route.papanId} papanId={route.papanId} />;
    case "kalender": return <KalenderPage key={route.papanId} papanId={route.papanId} />;
    case "kartu": return <KartuRedirect key={route.kartuId} kartuId={route.kartuId} />;
    case "cari": return <CariPage key={route.ruangId} ruangId={route.ruangId} />;
    case "berkas": return <BerkasPage key={route.ruangId} ruangId={route.ruangId} />;
    case "arsip": return <ArsipPage key={route.ruangId} ruangId={route.ruangId} />;
    case "cetakan": return <CetakanPage key={route.ruangId} ruangId={route.ruangId} />;
    case "pengumuman": return <PengumumanPage key={route.ruangId} ruangId={route.ruangId} />;
    case "pengaturan": return <PengaturanPage key={route.ruangId} ruangId={route.ruangId} />;
    case "program-daftar": return <ProgramListPage key={route.ruangId} ruangId={route.ruangId} />;
    case "program": return <ProgramDetailPage key={route.programId} programId={route.programId} />;
    case "versi": return <VersiPage key={route.versiId} versiId={route.versiId} />;
    case "persetujuan": return <PersetujuanPage />;
    case "ajukan": return <AjukanPage />;
    case "permintaan-daftar": return <PermintaanListPage />;
    case "permintaan": return <PermintaanPage kartuId={route.kartuId} />;
    case "preferensi": return <PreferensiPage />;
    case "admin": return <AdminPage />;
    default: return <StateCard kind="empty" title="Halaman tidak ditemukan" action={<Link className={secondaryButton} href="/">Ke Tugas saya</Link>} />;
  }
}
