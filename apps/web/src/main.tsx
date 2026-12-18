import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { AccountMismatchPage } from "@/AccountMismatchPage";
import { AccountPage } from "@/AccountPage";
import { ACCOUNT_MISMATCH_PATHNAME, accountEntry, readDocumentCookie } from "@/account-entry";
import { claimOidcRetryStart, cookieRetryStorage } from "@/auth-retry";
import { SignInHandOff } from "@/SignInHandOff";
import { AdminCenterPage } from "@/AdminCenterPage";
import { NotFoundPage, WorkspaceApp } from "@/WorkspaceApp";
import { WorkspaceShell } from "@/WorkspaceShell";
import {
  accountFixture,
  emptyWorkspaceFixture,
  ordinaryWorkspaceFixture,
  workspaceFixture,
} from "@/dev/workspaceFixture";
import { emptyGovernanceFixture, governanceFixture, governanceWorkspaceFixture } from "@/dev/governanceFixture";
import { organOverviewFixture } from "@/dev/organFixture";
import { GovernancePageView } from "@/governance/GovernancePage";
import { kirimAntreanFixture, kirimNomorFixture } from "@/dev/kirimFixture";
import { KirimApp, KirimAppView } from "@/kirim/KirimApp";
import { isKirimHost, resolveKirimRoute } from "@/kirim/routes";
import { KerjaApp } from "@/kerja/KerjaApp";
import { isKerjaHost } from "@/kerja/routes";
import { KesiswaanBeranda } from "@/kesiswaan/KesiswaanBeranda";
import { isKesiswaanHost } from "@/kesiswaan/routes";
import { QuranApp } from "@/quran/QuranApp";
import { isQuranHost } from "@/quran/routes";
import { SekretariatApp } from "@/sekretariat/SekretariatApp";
import { isSekretariatHost } from "@/sekretariat/routes";
import { OrganApp } from "@/organ-portal/OrganApp";
import { isOrganHost } from "@/organ-portal/routes";
import { installKerjaPreview } from "@/dev/kerjaFixture";
import { installOrganPreview } from "@/dev/organPortalFixture";
import { resolveHubRoute } from "@/routes";
import { initThemePreference } from "@/theme";
import "@/styles.css";

initThemePreference();

const previewEnabled = import.meta.env.DEV || import.meta.env.VITE_SQ_HUB_PREVIEW === "1";
const route = resolveHubRoute(window.location.pathname);
const params = new URLSearchParams(window.location.search);
const previewMode =
  params.get("preview") === "launcher"
    ? "launcher"
    : params.get("preview") === "account-menu"
      ? "account-menu"
      : params.get("preview") === "more"
        ? "more"
        : undefined;
const fixture =
  params.get("state") === "empty"
    ? emptyWorkspaceFixture
    : params.get("state") === "ordinary"
      ? ordinaryWorkspaceFixture
      : workspaceFixture;

const previewApplications = [
  {
    key: "hcis",
    name: "HCIS",
    canonicalUrl: "https://hcis.example",
    status: "active" as const,
  },
];

// HUB-IMPL-022 preview: `?launcher=unavailable` shows the Kirim SQ-only fallback.
const kirimLauncherPreview =
  params.get("launcher") === "unavailable"
    ? null
    : [
        { key: "aset-sq", name: "Aset SQ", canonicalUrl: "https://aset.example" },
        { key: "hcis", name: "HCIS", canonicalUrl: "https://hcis.example" },
        { key: "kirim-sq", name: "Kirim SQ", canonicalUrl: "/kirim" },
      ];

function renderKirimPreview() {
  const state = params.get("state");
  const route = resolveKirimRoute(window.location.pathname.replace(/^\/kirim/, "") || "/");
  if (state === "forbidden") return <KirimAppView state={{ status: "forbidden", code: "kirim_admin_required" }} route={route} launcherApplications={kirimLauncherPreview} />;
  const pageState = state === "loading" ? { status: "loading" as const } : state === "error" ? { status: "error" as const } : null;
  const nomor = pageState ?? (state === "empty" ? { ...kirimNomorFixture, list: { modules: [], devices: [], peringatan: { terputus: [], webhook_habis: 0 } } } as typeof kirimNomorFixture : kirimNomorFixture);
  const antrean = pageState ?? (state === "empty" && kirimAntreanFixture.status === "ready" ? { ...kirimAntreanFixture, queue: { ...kirimAntreanFixture.queue, items: [] } } : kirimAntreanFixture);
  return (
    <KirimAppView
      state={{ status: "ready", context: { displayName: "Kepala HCM (pratinjau)" } }}
      route={route}
      launcherApplications={kirimLauncherPreview}
      onLogout={() => undefined}
      preview={{ nomor, antrean }}
    />
  );
}

function renderPreviewApp() {
  if (window.location.pathname === "/kirim" || window.location.pathname.startsWith("/kirim/")) return renderKirimPreview();
  if (route === "admin") {
    return <AdminCenterPage workspace={fixture} previewApplications={previewApplications} previewOrganOverview={organOverviewFixture} />;
  }
  if (route === "account") {
    return <AccountPage workspace={fixture} previewAccount={accountFixture} />;
  }
  if (route === "yayasan") {
    const state = params.get("state");
    return (
      <GovernancePageView
        workspace={governanceWorkspaceFixture}
        previewMode={previewMode}
        state={
          state === "loading"
            ? { status: "loading" }
            : state === "error"
              ? { status: "error" }
              : { status: "ready", snapshot: state === "empty" ? emptyGovernanceFixture : governanceFixture }
        }
      />
    );
  }
  if (route === "home" || route === "apps") {
    return (
      <WorkspaceShell
        workspace={fixture}
        route={route}
        previewMode={previewMode}
        onLogout={() => undefined}
      />
    );
  }
  return <NotFoundPage />;
}

// Development preview of the Portal Organ with synthetic data: `?preview=organ` on any portal path.
const organPreview = previewEnabled && params.get("preview") === "organ";
if (organPreview) installOrganPreview();

// Development preview of Kerja with in-memory data: `?preview=kerja` on any path Kerja knows.
const kerjaPreview = previewEnabled && params.get("preview") === "kerja";
if (kerjaPreview) installKerjaPreview();

// HUB-IMPL-025 §4.1: opened from another application with `?akun=`, or back from signing the other
// account out of Akun SQ. The start route decides on the server, before this session is used.
const entry = previewEnabled ? { cleanUrl: null, start: null } : accountEntry(window.location, readDocumentCookie());
if (entry.cleanUrl !== null) window.history.replaceState(window.history.state, "", entry.cleanUrl);
if (entry.start) window.location.replace(entry.start);

// HUB-IMPL-005 Rev 2: after `authError=oidc_failed`, start the Akun SQ sign-in once more before
// any application renders its error. Decided here, outside React, so it happens exactly once.
const retryStart = entry.start
  ? entry.start
  : previewEnabled
    ? null
    : claimOidcRetryStart(window.location.pathname, window.location.search, cookieRetryStorage(), Date.now());
if (retryStart && !entry.start) window.location.replace(retryStart);
const accountMismatch = window.location.pathname === ACCOUNT_MISMATCH_PATHNAME;

createRoot(document.getElementById("root")!).render(
  <StrictMode>{retryStart ? <SignInHandOff /> : accountMismatch ? <AccountMismatchPage /> : isOrganHost(window.location.hostname) || organPreview ? <OrganApp /> : isKirimHost(window.location.hostname) ? <KirimApp /> : isKesiswaanHost(window.location.hostname) ? <KesiswaanBeranda /> : isQuranHost(window.location.hostname) ? <QuranApp /> : isSekretariatHost(window.location.hostname) ? <SekretariatApp /> : isKerjaHost(window.location.hostname) || kerjaPreview ? <KerjaApp /> : previewEnabled ? renderPreviewApp() : <WorkspaceApp />}</StrictMode>,
);

if (previewEnabled) {
  window.setTimeout(() => {
    document.body.dataset.previewHorizontalOverflow = String(
      document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    );

    if (params.get("exercise") !== "escape") return;

    const selector =
      previewMode === "launcher"
        ? '[aria-label="Buka peluncur aplikasi"]'
        : previewMode === "account-menu"
          ? '[aria-label^="Menu akun "]'
          : null;
    const trigger = selector ? document.querySelector<HTMLButtonElement>(selector) : null;
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));

    window.setTimeout(() => {
      document.body.dataset.previewEscapeRestored = String(
        Boolean(trigger) &&
          trigger?.getAttribute("aria-expanded") === "false" &&
          document.activeElement === trigger,
      );
    }, 50);
  }, 200);
}
