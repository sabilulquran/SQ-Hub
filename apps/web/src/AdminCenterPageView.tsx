import {
  AppWindow,
  CheckCircle2,
  Plus,
  RefreshCw,
  Save,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShieldEllipsis,
  UserRound,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { InlineConfirm } from "@/admin-confirm";
import { useStaffDialog } from "@/admin-staff-dialog";
import { AppShell } from "@/components/AppShell";
import { DetailDialog } from "@/components/DetailDialog";
import type { HubNavKey } from "@/components/shellNavigation";
import { useDialogParam } from "@/components/useDialogParam";
import { useListQuery, type ListQueryOptions } from "@/components/useListQuery";
import { startHubSignIn } from "@/sign-in";
import type {
  AdminApplication,
  AdminAuditRecord,
  AdminStaff,
  AdminStaffAccess,
  WorkspaceSnapshot,
} from "@/types";

interface AdminCenterPageProps {
  workspace: WorkspaceSnapshot;
  onLogout?: () => void | Promise<void>;
  previewApplications?: AdminApplication[];
  onAuthorizationDenied?: (reason: "forbidden" | "reauth") => void;
}

type AdminState =
  | { status: "loading" }
  | { status: "ready"; applications: AdminApplication[] }
  | { status: "forbidden" }
  | { status: "reauth" }
  | { status: "error" };

type Section = "applications" | "access" | "audit";

// Each section has its own address so the admin sidebar can link to it.
const sectionByPath: Record<string, Section> = {
  "/admin/access": "access",
  "/admin/audit": "audit",
};
const sectionNav: Record<Section, { key: HubNavKey; label: string }> = {
  applications: { key: "admin-applications", label: "Registry aplikasi" },
  access: { key: "admin-access", label: "Akses aplikasi" },
  audit: { key: "admin-audit", label: "Audit platform" },
};

function sectionFromPath(pathname: string): Section {
  return sectionByPath[pathname.replace(/\/+$/, "")] ?? "applications";
}

/**
 * GET /api/admin/audit pages the trail newest first: `limit` (100 here, max 200) and `offset`, with
 * `page.hasMore` and `page.total`. The search runs in SQL over the whole trail, but only over the
 * fields the browser receives, so paging and `total` describe the matching records. Page and search
 * live in the URL (`?halaman=&cari=`).
 */
export const AUDIT_PAGE_SIZE = 100;
/** The server's deepest offset (AUDIT_OFFSET_MAX) and longest search text. */
const AUDIT_OFFSET_MAX = 1_000_000;
export const AUDIT_SEARCH_MAX = 120;
const AUDIT_DEFAULTS = { page: 1, cari: "" };
const AUDIT_QUERY: ListQueryOptions<typeof AUDIT_DEFAULTS> = {
  params: { page: "halaman" },
  maxPage: Math.floor(AUDIT_OFFSET_MAX / AUDIT_PAGE_SIZE) + 1,
};

export interface AuditPageInfo {
  offset: number;
  limit: number;
  /** Records on this page (matching records when a search is active). */
  count: number;
  hasMore: boolean;
  total: number | null;
}

/** "Catatan 101–200 dari 250", or "Hasil 1–25 dari 25" when a search is active. */
export function auditRangeText(info: AuditPageInfo, searching: boolean): string {
  if (info.count === 0) {
    if (info.offset > 0) return "Tidak ada catatan pada halaman ini";
    return searching ? "Tidak ada catatan yang cocok" : "Belum ada catatan";
  }
  const range = `${(info.offset + 1).toLocaleString("id-ID")}–${(info.offset + info.count).toLocaleString("id-ID")}`;
  const of = info.total === null ? "" : ` dari ${info.total.toLocaleString("id-ID")}`;
  return `${searching ? "Hasil" : "Catatan"} ${range}${of}`;
}

/** The page to show instead when `page` lies past the end of the trail, or null when it is fine. */
export function auditPageClamp(page: number, info: AuditPageInfo, pageSize = AUDIT_PAGE_SIZE): number | null {
  if (page <= 1 || info.count > 0) return null;
  if (info.total === null) return 1;
  const last = Math.max(1, Math.ceil(info.total / pageSize));
  return last < page ? last : null;
}

/** `?aplikasi=baru` opens the form for a new application; any other value is an application key. */
const NEW_APPLICATION = "baru";

const emptyApplication: AdminApplication = {
  key: "",
  name: "",
  canonicalUrl: "",
  status: "active",
  governanceSummaryPath: null,
  governanceAudience: null,
  governanceOrder: 0,
  decisionPath: null,
  decisionAudience: null,
  kind: "modul",
  whatsappCapable: false,
  machineClientId: null,
};

/** Migration 0013 `applications_machine_client_check`: a Keycloak client id. */
const MACHINE_CLIENT_ID = /^[A-Za-z0-9._:-]{1,255}$/;

const knownErrors: Record<string, string> = {
  INVALID_REQUEST: "Periksa kembali data yang diisi. Pastikan format setiap kolom sudah benar.",
  UNKNOWN_APPLICATION: "Aplikasi tidak ditemukan pada registry.",
  MACHINE_CLIENT_IN_USE: "Client ID Keycloak ini sudah dipakai aplikasi lain. Satu client hanya untuk satu aplikasi.",
  IDENTITY_DIRECTORY_UNAVAILABLE: "Direktori Staff sedang tidak tersedia. Coba lagi beberapa saat.",
  ADMIN_VERIFICATION_UNAVAILABLE: "Verifikasi administrasi sedang tidak tersedia. Coba lagi beberapa saat.",
};

function readableError(error: unknown, fallback: string) {
  if (!(error instanceof Error)) return fallback;
  return knownErrors[error.message] ?? fallback;
}

function validUrl(value: string) {
  try {
    const parsed = new URL(value);
    return Boolean(parsed.protocol && parsed.hostname);
  } catch {
    return false;
  }
}

export function AdminCenterPage({
  workspace,
  onLogout,
  previewApplications,
  onAuthorizationDenied,
}: AdminCenterPageProps) {
  const [state, setState] = useState<AdminState>(() =>
    previewApplications
      ? { status: "ready", applications: previewApplications }
      : { status: "loading" },
  );
  const section = sectionFromPath(window.location.pathname);
  const [applicationForm, setApplicationForm] = useState<AdminApplication>(emptyApplication);
  const [applicationSaving, setApplicationSaving] = useState(false);
  const [applicationMessage, setApplicationMessage] = useState<string | null>(null);
  const [applicationNotice, setApplicationNotice] = useState<string | null>(null);
  const [applicationParam, openApplication, closeApplication] = useDialogParam("aplikasi");
  const [applicationFormFor, setApplicationFormFor] = useState<string | null>(null);
  const [staffQuery, setStaffQuery] = useState("");
  const [staffSearching, setStaffSearching] = useState(false);
  const [staffResults, setStaffResults] = useState<AdminStaff[]>([]);
  const [selectedStaff, setSelectedStaff] = useState<AdminStaff | null>(null);
  const [staffAccess, setStaffAccess] = useState<AdminStaffAccess[]>([]);
  const [accessLoading, setAccessLoading] = useState(false);
  const [accessReason, setAccessReason] = useState("");
  const [accessMessage, setAccessMessage] = useState<string | null>(null);
  /** The application whose "Cabut" is waiting for the in-place confirmation. */
  const [confirmRevoke, setConfirmRevoke] = useState<string | null>(null);
  const [auditList, setAuditList] = useListQuery(AUDIT_DEFAULTS, AUDIT_QUERY);
  /** The search box draft; the committed search is `auditList.cari`. */
  const [auditQuery, setAuditQuery] = useState(auditList.cari);
  const [auditLoading, setAuditLoading] = useState(false);
  const [audit, setAudit] = useState<AdminAuditRecord[]>([]);
  const [auditPage, setAuditPage] = useState<AuditPageInfo | null>(null);
  const [auditError, setAuditError] = useState(false);
  const auditRequest = useRef(0);

  const applications = state.status === "ready" ? state.applications : [];
  // The pop-up's form is filled once per opened application (sq-core-app-shell.md "Detail views
  // open as a pop-up"), so a save that refreshes the list does not reset what is being typed.
  if (applicationParam && state.status === "ready" && applicationFormFor !== applicationParam) {
    const existing = applicationParam === NEW_APPLICATION ? undefined : applications.find((application) => application.key === applicationParam);
    setApplicationFormFor(applicationParam);
    setApplicationForm(existing ? { ...existing } : emptyApplication);
    setApplicationMessage(null);
    setApplicationNotice(null);
  }
  if (!applicationParam && applicationFormFor !== null) setApplicationFormFor(null);
  const applicationMissing =
    applicationParam !== null &&
    applicationParam !== NEW_APPLICATION &&
    !applications.some((application) => application.key === applicationParam);
  const editingExisting = applications.some((application) => application.key === applicationForm.key);

  const handleDenied = useCallback(
    (reason: "forbidden" | "reauth") => {
      onAuthorizationDenied?.(reason);
      setState({ status: reason });
    },
    [onAuthorizationDenied],
  );

  const adminFetch = useCallback(
    async <T,>(url: string, init?: RequestInit): Promise<T> => {
      const response = await fetch(url, {
        credentials: "same-origin",
        ...init,
        headers: {
          Accept: "application/json",
          ...(init?.body ? { "Content-Type": "application/json" } : {}),
          ...(init?.headers ?? {}),
        },
      });
      if (response.status === 401) {
        startHubSignIn();
        throw new Error("redirecting to login");
      }
      if (response.status === 403) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        const reason = body.error === "ADMIN_REAUTH_REQUIRED" ? "reauth" : "forbidden";
        handleDenied(reason);
        throw new Error(reason);
      }
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `request failed (${response.status})`);
      }
      return (await response.json()) as T;
    },
    [handleDenied],
  );

  const loadAdmin = useCallback(async () => {
    if (previewApplications) {
      setState({ status: "ready", applications: previewApplications });
      return;
    }
    setState({ status: "loading" });
    try {
      await adminFetch("/api/admin/context");
      const body = await adminFetch<{ applications: AdminApplication[] }>("/api/admin/applications");
      setState({ status: "ready", applications: body.applications });
    } catch (error) {
      if (
        !(error instanceof Error) ||
        !["forbidden", "reauth", "redirecting to login"].includes(error.message)
      ) {
        setState({ status: "error" });
      }
    }
  }, [adminFetch, previewApplications]);

  useEffect(() => {
    if (!previewApplications) void loadAdmin();
  }, [loadAdmin, previewApplications]);

  const saveApplication = async () => {
    const key = applicationForm.key.trim();
    const name = applicationForm.name.trim();
    const canonicalUrl = applicationForm.canonicalUrl.trim();
    if (!key || !name || !canonicalUrl) {
      setApplicationMessage("Kunci aplikasi, nama, dan URL kanonis wajib diisi.");
      return;
    }
    if (!validUrl(canonicalUrl)) {
      setApplicationMessage("URL kanonis harus berupa URL lengkap, misalnya https://app.sabilulquran.or.id.");
      return;
    }
    const governanceSummaryPath = applicationForm.governanceSummaryPath?.trim() || null;
    const governanceAudience = applicationForm.governanceAudience?.trim() || null;
    if (governanceSummaryPath && (!governanceSummaryPath.startsWith("/") || governanceSummaryPath.startsWith("//"))) {
      setApplicationMessage("Path ringkasan tata kelola harus diawali satu garis miring, misalnya /api/governance/summary. URL lengkap tidak diterima.");
      return;
    }
    if (Boolean(governanceSummaryPath) !== Boolean(governanceAudience)) {
      setApplicationMessage("Path ringkasan dan audiens token harus diisi bersama, atau dikosongkan bersama.");
      return;
    }
    // ORGAN-IMPL-001 §4.2: where the Portal Organ Yayasan sends a decision, under an audience
    // of its own. A read token must never be able to decide, so the two audiences cannot match.
    const decisionPath = applicationForm.decisionPath?.trim() || null;
    const decisionAudience = applicationForm.decisionAudience?.trim() || null;
    if (decisionPath && (!decisionPath.startsWith("/") || decisionPath.startsWith("//"))) {
      setApplicationMessage("Path keputusan harus diawali satu garis miring, misalnya /governance/decisions. URL lengkap tidak diterima.");
      return;
    }
    if (Boolean(decisionPath) !== Boolean(decisionAudience)) {
      setApplicationMessage("Path keputusan dan audiens keputusan harus diisi bersama, atau dikosongkan bersama.");
      return;
    }
    if (decisionAudience && decisionAudience === governanceAudience) {
      setApplicationMessage("Audiens keputusan harus berbeda dari audiens ringkasan, agar token baca tidak bisa memutuskan.");
      return;
    }
    // ADR-0011 amendment 2026-11-17: an outside application uses an API key from the Aplikasi luar card in Kirim.
    const luar = applicationForm.kind === "luar";
    const machineClientId = luar ? null : applicationForm.machineClientId?.trim() || null;
    const whatsappCapable = !luar && Boolean(applicationForm.whatsappCapable);
    if (machineClientId && !MACHINE_CLIENT_ID.test(machineClientId)) {
      setApplicationMessage("Client ID Keycloak hanya boleh berisi huruf, angka, titik, garis bawah, titik dua, dan tanda hubung.");
      return;
    }
    if (whatsappCapable && !machineClientId) {
      setApplicationMessage("Isi client ID Keycloak aplikasi ini bila WhatsApp lewat Kirim dipakai.");
      return;
    }
    setApplicationSaving(true);
    setApplicationMessage(null);
    try {
      const body = await adminFetch<{ application: AdminApplication }>(
        `/api/admin/applications/${encodeURIComponent(key)}`,
        {
          method: "PUT",
          body: JSON.stringify({
            name,
            canonicalUrl,
            status: applicationForm.status,
            governanceSummaryPath,
            governanceAudience,
            decisionPath,
            decisionAudience,
            governanceOrder: Number.isFinite(applicationForm.governanceOrder) ? Math.trunc(applicationForm.governanceOrder ?? 0) : 0,
            kind: applicationForm.kind ?? "modul",
            whatsappCapable,
            machineClientId,
          }),
        },
      );
      setState((current) => {
        if (current.status !== "ready") return current;
        const exists = current.applications.some((application) => application.key === body.application.key);
        return {
          status: "ready",
          applications: exists
            ? current.applications.map((application) =>
                application.key === body.application.key ? body.application : application,
              )
            : [...current.applications, body.application].sort((a, b) => a.name.localeCompare(b.name)),
        };
      });
      setApplicationForm({ ...body.application });
      setApplicationMessage(null);
      setApplicationNotice("Registry aplikasi berhasil diperbarui.");
      closeApplication();
    } catch (error) {
      setApplicationMessage(readableError(error, "Aplikasi gagal disimpan. Periksa data lalu coba lagi."));
    } finally {
      setApplicationSaving(false);
    }
  };

  const searchStaff = async () => {
    const query = staffQuery.trim();
    if (query.length < 2) {
      setAccessMessage("Masukkan minimal 2 karakter untuk mencari Staff.");
      return;
    }
    setStaffSearching(true);
    setAccessMessage(null);
    setSelectedStaff(null);
    setStaffAccess([]);
    try {
      const body = await adminFetch<{ staff: AdminStaff[] }>(
        `/api/admin/staff?q=${encodeURIComponent(query)}`,
      );
      setStaffResults(body.staff);
      if (body.staff.length === 0) setAccessMessage("Staff tidak ditemukan di Akun SQ.");
    } catch (error) {
      setAccessMessage(readableError(error, "Pencarian Staff gagal. Coba lagi beberapa saat."));
    } finally {
      setStaffSearching(false);
    }
  };

  // The picked person opens as a pop-up, `?orang=<username>` (sq-core-app-shell.md "Detail views
  // open as a pop-up"); a link or Back to that address opens the same person.
  const staffDialog = useStaffDialog({
    fetchJson: adminFetch,
    known: staffResults,
    enabled: state.status === "ready" && section === "access",
  });
  const dialogStaff = staffDialog.staff;

  const selectStaff = async (staff: AdminStaff) => {
    // An answer for a person whose pop-up is no longer open is dropped (answerStillWanted).
    if (!staffDialog.isOpenFor(staff.username)) return;
    setSelectedStaff(staff);
    setStaffAccess([]);
    setAccessLoading(true);
    setAccessMessage(null);
    try {
      const body = await adminFetch<{ staff: AdminStaff; access: AdminStaffAccess[] }>(
        `/api/admin/staff/${encodeURIComponent(staff.subject)}/access`,
      );
      if (!staffDialog.isOpenFor(staff.username)) return;
      setSelectedStaff(body.staff);
      setStaffAccess(body.access);
      setAccessLoading(false);
    } catch (error) {
      if (!staffDialog.isOpenFor(staff.username)) return;
      setAccessMessage(readableError(error, "Status akses Staff gagal dimuat."));
      setAccessLoading(false);
    }
  };

  // Each time the pop-up's person changes or it closes, nothing typed or loaded for the previous
  // person stays: the reason and the access list start empty.
  useEffect(() => {
    setAccessReason("");
    setConfirmRevoke(null);
    setStaffAccess([]);
    if (dialogStaff) void selectStaff(dialogStaff);
    else setSelectedStaff(null);
    // Once per person shown in the pop-up.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dialogStaff?.subject]);
  const shownStaff = dialogStaff && selectedStaff?.subject === dialogStaff.subject ? selectedStaff : null;

  const mutateAccess = async (applicationKey: string, action: "grant" | "revoke") => {
    const target = shownStaff;
    if (!target || !accessReason.trim()) {
      setAccessMessage("Alasan perubahan akses wajib diisi.");
      return;
    }
    // A revoke reaches here only from the in-place confirmation (InlineConfirm) on its row.
    setConfirmRevoke(null);
    setAccessLoading(true);
    setAccessMessage(null);
    try {
      await adminFetch(`/api/admin/application-access/${action}`, {
        method: "POST",
        body: JSON.stringify({
          subject: target.subject,
          applicationKey,
          reason: accessReason.trim(),
        }),
      });
      const done = action === "grant" ? "Akses aplikasi diberikan." : "Akses aplikasi dicabut.";
      if (staffDialog.isOpenFor(target.username)) {
        setAccessReason("");
        await selectStaff(target);
        if (staffDialog.isOpenFor(target.username)) setAccessMessage(done);
      } else if (staffDialog.mayReport(target.username)) {
        // The pop-up was closed meanwhile: the result shows on the page, never under another person.
        setAccessMessage(done);
        setAccessLoading(false);
      }
    } catch (error) {
      if (!staffDialog.mayReport(target.username)) return;
      setAccessMessage(readableError(error, "Perubahan akses gagal. Coba lagi."));
      setAccessLoading(false);
    }
  };

  const loadAudit = async (list: typeof AUDIT_DEFAULTS = auditList) => {
    const request = ++auditRequest.current;
    setAuditLoading(true);
    setAuditError(false);
    try {
      const offset = (list.page - 1) * AUDIT_PAGE_SIZE;
      const body = await adminFetch<{ audit: AdminAuditRecord[]; page?: AuditPageInfo }>(
        `/api/admin/audit?q=${encodeURIComponent(list.cari)}&limit=${AUDIT_PAGE_SIZE}&offset=${offset}`,
      );
      if (request !== auditRequest.current) return;
      const info = body.page ?? { offset, limit: AUDIT_PAGE_SIZE, count: body.audit.length, hasMore: false, total: null };
      // A page past the end (old link, trail shortened) moves to the last page that has records.
      const clamped = auditPageClamp(list.page, info);
      if (clamped !== null) {
        setAuditList({ ...list, page: clamped });
        return;
      }
      setAudit(body.audit);
      setAuditPage(info);
    } catch (error) {
      if (request !== auditRequest.current) return;
      setAudit([]);
      setAuditPage(null);
      // A load failure is not "no results": say so and offer a retry (redirect and denial are
      // already handled by adminFetch).
      if (!(error instanceof Error) || !["forbidden", "reauth", "redirecting to login"].includes(error.message)) {
        setAuditError(true);
      }
    } finally {
      if (request === auditRequest.current) setAuditLoading(false);
    }
  };

  /** Cari audit: a new search starts at the newest page; the same search again just reloads. */
  const searchAudit = () => {
    const next = { page: 1, cari: auditQuery.trim() };
    if (next.page === auditList.page && next.cari === auditList.cari) void loadAudit(next);
    else setAuditList(next);
  };

  // Back/Forward can bring another ?cari=: the box follows the URL.
  useEffect(() => {
    setAuditQuery(auditList.cari);
  }, [auditList.cari]);

  useEffect(() => {
    if (section === "audit" && state.status === "ready" && !previewApplications) void loadAudit(auditList);
    // loadAudit follows the section, the readiness of the page and the page/search in the URL.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section, state.status, auditList.page, auditList.cari]);

  return (
    <AppShell
      workspace={workspace}
      space="admin"
      active={sectionNav[section].key}
      breadcrumb={["Administrasi", sectionNav[section].label]}
      onLogout={onLogout}
    >
          <div className="mb-4">
            <h1 className="font-display text-2xl font-bold tracking-[-0.02em] text-brand-heading sm:text-3xl">Administrasi platform</h1>
            <p className="mt-1 max-w-3xl text-sm leading-6 text-muted-foreground">Kelola registry, pintu masuk aplikasi, dan jejak administrasi tanpa mengambil alih kewenangan bisnis aplikasi domain.</p>
          </div>

          {state.status === "loading" ? <LoadingCard label="Memeriksa kewenangan administrasi..." /> : null}
          {state.status === "forbidden" ? <AdminMessage title="Administrasi SQ tidak tersedia" body="Sesi Anda tidak memiliki kewenangan Platform Administrator untuk membuka area ini." /> : null}
          {state.status === "reauth" ? <AdminMessage title="Masuk ulang diperlukan" body="Kewenangan administrator diberikan setelah sesi ini dibuat. Keluar lalu masuk kembali melalui Akun SQ." action={onLogout ? { label: "Keluar dan masuk kembali", onClick: onLogout } : undefined} /> : null}
          {state.status === "error" ? <AdminMessage title="Administrasi SQ belum dapat dimuat" body="Verifikasi kewenangan platform sedang tidak tersedia. Tidak ada data administrasi yang ditampilkan." action={{ label: "Coba lagi", onClick: loadAdmin }} /> : null}

          {state.status === "ready" ? (
            <>
              {section === "applications" ? (
                <section className="mt-5">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                    <SectionHeading eyebrow="Application Registry" title="Aplikasi platform" description="Pilih aplikasi untuk mengubah metadata. Kunci aplikasi tetap stabil setelah dibuat." />
                    <button type="button" onClick={() => openApplication(NEW_APPLICATION)} className="inline-flex shrink-0 items-center justify-center gap-1.5 self-start rounded-xl border border-border px-3 py-2 text-xs font-bold text-brand-primary-deep sm:self-auto"><Plus className="h-3.5 w-3.5" /> Baru</button>
                  </div>
                  {applicationNotice && !applicationParam ? <InlineMessage>{applicationNotice}</InlineMessage> : null}
                  <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                    {applications.map((application) => (
                      <button key={application.key} type="button" onClick={() => openApplication(application.key)} className="rounded-2xl border border-border/70 bg-surface-raised p-4 text-left shadow-[var(--shadow-soft)] transition hover:border-brand-primary/35">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0"><h3 className="truncate font-display text-base font-bold text-brand-heading">{application.name}</h3><p className="mt-1 font-mono text-[10px] text-muted-foreground">{application.key}</p></div>
                          <StatusPill active={application.status === "active"} activeLabel="Aktif" inactiveLabel="Nonaktif" />
                        </div>
                        <p className="mt-3 truncate text-xs text-muted-foreground">{application.canonicalUrl}</p>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {application.kind === "luar" ? <span className="inline-flex rounded-full bg-muted px-2 py-0.5 text-[10px] font-bold text-muted-foreground">Aplikasi luar</span> : null}
                          {application.whatsappCapable ? <span className="inline-flex rounded-full bg-brand-primary-pale px-2 py-0.5 text-[10px] font-bold text-brand-primary-deep">WhatsApp lewat Kirim</span> : null}
                          {application.governanceSummaryPath ? <span className="inline-flex rounded-full bg-info-soft px-2 py-0.5 text-[10px] font-bold text-info-ink">Ringkasan tata kelola</span> : null}
                        </div>
                      </button>
                    ))}
                  </div>
                </section>
              ) : null}

              {section === "applications" && applicationParam ? (
                applicationMissing ? (
                  <DetailDialog title="Aplikasi tidak ditemukan" onClose={closeApplication}>
                    <EmptyState icon={AppWindow} title="Aplikasi tidak ditemukan pada registry." body="Tautan ini menunjuk kunci aplikasi yang tidak terdaftar. Tutup lalu pilih aplikasi dari daftar." />
                  </DetailDialog>
                ) : (
                  <DetailDialog title={editingExisting ? "Ubah aplikasi" : "Daftarkan aplikasi"} onClose={closeApplication}>
                    <div className="space-y-3.5">
                      <Field label="Kunci aplikasi" helper={editingExisting ? "Kunci tidak dapat diubah setelah aplikasi dibuat." : "Gunakan kunci pendek dan stabil, misalnya spmb."}>
                        <input value={applicationForm.key} disabled={editingExisting} onChange={(event) => setApplicationForm((current) => ({ ...current, key: event.target.value }))} placeholder="contoh: spmb" className="sq-admin-input" />
                      </Field>
                      <Field label="Nama"><input value={applicationForm.name} onChange={(event) => setApplicationForm((current) => ({ ...current, name: event.target.value }))} placeholder="Nama aplikasi" className="sq-admin-input" /></Field>
                      <Field label="URL kanonis" helper="Gunakan URL lengkap, termasuk https://"><input value={applicationForm.canonicalUrl} onChange={(event) => setApplicationForm((current) => ({ ...current, canonicalUrl: event.target.value }))} placeholder="https://app.sabilulquran.or.id" className="sq-admin-input" inputMode="url" /></Field>
                      <Field label="Status"><select value={applicationForm.status} onChange={(event) => setApplicationForm((current) => ({ ...current, status: event.target.value as "active" | "inactive" }))} className="sq-admin-input"><option value="active">Aktif</option><option value="inactive">Nonaktif</option></select></Field>
                      <Field label="Jenis aplikasi" helper="Aplikasi platform adalah bagian dari Sabilul Qur'an Suite. Aplikasi luar dibangun terpisah; untuk WhatsApp ia memakai kunci API nomor di kartu Aplikasi luar di Kirim, tanpa pendaftaran di sini."><select value={applicationForm.kind ?? "modul"} onChange={(event) => setApplicationForm((current) => ({ ...current, kind: event.target.value as "modul" | "luar" }))} className="sq-admin-input"><option value="modul">Aplikasi platform</option><option value="luar">Aplikasi luar</option></select></Field>
                      {applicationForm.kind === "luar" ? (
                        <p className="rounded-xl bg-info-soft px-3 py-2 text-sm text-info-ink">Aplikasi luar tidak perlu didaftarkan untuk WhatsApp: ia memakai kunci API dari nomor di kartu <strong>Aplikasi luar</strong> di Kirim, bukan client Keycloak. Tidak ada yang perlu diisi di sini.</p>
                      ) : (
                        <>
                        <label className="flex items-start gap-2.5 rounded-xl border border-border/70 bg-surface p-3">
                          <input type="checkbox" checked={Boolean(applicationForm.whatsappCapable)} onChange={(event) => setApplicationForm((current) => ({ ...current, whatsappCapable: event.target.checked }))} className="mt-0.5 h-4 w-4" />
                          <span><span className="block text-xs font-bold text-brand-heading">Pakai WhatsApp lewat Kirim</span><span className="sq-admin-helper block">Aplikasi mendapat kartu di Kirim dan mengirim WhatsApp dengan token client mesinnya. Nomor disambungkan dari kartunya di Kirim, bukan di sini.</span></span>
                        </label>
                        <Field label="Client ID Keycloak (client mesin)" helper="Client service account di Akun SQ yang dipakai aplikasi ini memanggil API. Wajib bila WhatsApp lewat Kirim dipakai; satu client untuk satu aplikasi."><input value={applicationForm.machineClientId ?? ""} onChange={(event) => setApplicationForm((current) => ({ ...current, machineClientId: event.target.value }))} placeholder="contoh: samijaya" className="sq-admin-input" autoCapitalize="off" spellCheck={false} /></Field>
                        </>
                      )}
                      <Field label="Path ringkasan tata kelola (opsional)" helper="Path pada origin URL kanonis, misalnya /api/governance/summary. Kosongkan bila aplikasi tidak menerbitkan ringkasan untuk Ringkasan Yayasan."><input value={applicationForm.governanceSummaryPath ?? ""} onChange={(event) => setApplicationForm((current) => ({ ...current, governanceSummaryPath: event.target.value }))} placeholder="/api/governance/summary" className="sq-admin-input" /></Field>
                      <Field label="Audiens token" helper="Client ID Keycloak aplikasi tersebut untuk token exchange. Wajib bila path diisi."><input value={applicationForm.governanceAudience ?? ""} onChange={(event) => setApplicationForm((current) => ({ ...current, governanceAudience: event.target.value }))} placeholder="contoh: hcis-governance" className="sq-admin-input" /></Field>
                      <Field label="Path keputusan (opsional)" helper="Path tempat aplikasi menerima keputusan dari Portal Organ Yayasan, misalnya /governance/decisions. Kosongkan bila aplikasi tidak menerima keputusan dari portal."><input value={applicationForm.decisionPath ?? ""} onChange={(event) => setApplicationForm((current) => ({ ...current, decisionPath: event.target.value }))} placeholder="/governance/decisions" className="sq-admin-input" /></Field>
                      <Field label="Audiens keputusan" helper="Client ID Keycloak khusus keputusan, berbeda dari audiens ringkasan. Wajib bila path keputusan diisi."><input value={applicationForm.decisionAudience ?? ""} onChange={(event) => setApplicationForm((current) => ({ ...current, decisionAudience: event.target.value }))} placeholder="contoh: hcis-organ-decision" className="sq-admin-input" /></Field>
                      <Field label="Urutan kartu" helper="Angka kecil tampil lebih dulu; urutan sama diurutkan menurut nama."><input type="number" value={applicationForm.governanceOrder ?? 0} onChange={(event) => setApplicationForm((current) => ({ ...current, governanceOrder: Number(event.target.value) }))} className="sq-admin-input" /></Field>
                    </div>
                    {applicationMessage ? <InlineMessage>{applicationMessage}</InlineMessage> : null}
                    <button type="button" disabled={applicationSaving || Boolean(previewApplications)} onClick={() => void saveApplication()} className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-brand-primary px-4 py-2.5 text-sm font-bold text-brand-foreground shadow-[var(--shadow-button)] disabled:cursor-not-allowed disabled:opacity-50"><Save className="h-4 w-4" />{applicationSaving ? "Menyimpan..." : "Simpan registry"}</button>
                  </DetailDialog>
                )
              ) : null}

              {section === "access" ? (
                <section className="mt-5">
                  <SectionHeading eyebrow="Application Access" title="Akses aplikasi Staff" description="Cari identitas di Akun SQ, lalu berikan atau cabut pintu masuk aplikasi. Role dan permission domain tidak berubah." />
                  <div className="mt-4 flex flex-col gap-2.5 sm:flex-row">
                    <input value={staffQuery} onChange={(event) => setStaffQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void searchStaff(); }} placeholder="Cari NIP, email, atau nama Staff" className="sq-admin-input flex-1" />
                    <button type="button" disabled={staffSearching || Boolean(previewApplications)} onClick={() => void searchStaff()} className="inline-flex items-center justify-center gap-2 rounded-xl bg-brand-primary px-4 py-2.5 text-sm font-bold text-brand-foreground disabled:opacity-50">{staffSearching ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}Cari Staff</button>
                  </div>
                  {accessMessage && !staffDialog.username ? <InlineMessage>{accessMessage}</InlineMessage> : null}

                  <div className="mt-4 grid gap-2.5 md:grid-cols-2 xl:grid-cols-3">{staffResults.map((staff) => <StaffResult key={staff.subject} staff={staff} selected={staffDialog.username === staff.username} onClick={() => staffDialog.open(staff)} />)}</div>
                  {staffResults.length === 0 && !accessMessage ? <div className="mt-4 rounded-2xl border border-border/70 bg-surface-raised p-4 shadow-[var(--shadow-soft)]"><EmptyState icon={UserRound} title="Pilih Staff" body="Hasil pencarian menampilkan identitas manusia tanpa menampilkan subject OIDC mentah. Memilih seseorang membuka akses aplikasinya di jendela pop-up." /></div> : null}
                </section>
              ) : null}

              {section === "access" && staffDialog.username ? (
                <DetailDialog
                  title={shownStaff?.displayName ?? "Akses aplikasi"}
                  description={shownStaff ? `${shownStaff.username}${shownStaff.email ? ` · ${shownStaff.email}` : ""}` : undefined}
                  onClose={staffDialog.close}
                >
                  {accessMessage ? <p className="sq-admin-message mb-3" role="status">{accessMessage}</p> : null}
                  {staffDialog.status === "loading" ? <LoadingCard label="Mencari orang di Akun SQ..." compact /> : null}
                  {staffDialog.status === "missing" ? <EmptyState icon={UserRound} title="Orang ini tidak ditemukan" body="Tidak ada Akun SQ dengan nama pengguna pada tautan ini. Tutup lalu cari ulang." /> : null}
                  {staffDialog.status === "error" ? <EmptyState icon={ShieldAlert} title="Data orang ini belum dapat dimuat" body="Direktori Staff sedang tidak tersedia. Tutup lalu coba lagi beberapa saat." /> : null}
                  {staffDialog.status === "ready" ? (
                    <>
                      {shownStaff ? <div className="flex flex-wrap gap-1.5"><SecurityPill ok={shownStaff.security.totpConfigured} label="TOTP" /><SecurityPill ok={shownStaff.security.recoveryCodesConfigured} label="Kode pemulihan" /></div> : null}
                      <div className="mt-4"><Field label="Alasan perubahan akses" helper="Wajib diisi untuk setiap grant atau revoke."><input value={accessReason} onChange={(event) => setAccessReason(event.target.value)} placeholder="Contoh: penugasan operasional" className="sq-admin-input" /></Field></div>
                      {accessLoading || !shownStaff ? <div className="mt-4"><LoadingCard label="Memuat status akses..." compact /></div> : (
                        <div className="mt-4 divide-y divide-border/60 rounded-xl border border-border/70">
                          {staffAccess.map((item) => (
                            <div key={item.application.key} className="flex flex-col gap-3 p-3.5 sm:flex-row sm:items-center sm:justify-between">
                              <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><p className="font-bold text-brand-heading">{item.application.name}</p><StatusPill active={item.status === "active"} activeLabel="Akses aktif" inactiveLabel={item.status === "revoked" ? "Dicabut" : "Belum diberi"} /></div><p className="mt-1 max-w-2xl text-xs text-muted-foreground">{item.reason ?? "Belum ada alasan perubahan akses."}</p></div>
                              {confirmRevoke === item.application.key && shownStaff ? (
                                <InlineConfirm
                                  question={`Cabut akses ${shownStaff.displayName} ke ${item.application.name}?`}
                                  confirmLabel="Ya, cabut"
                                  busy={accessLoading || !accessReason.trim()}
                                  onCancel={() => setConfirmRevoke(null)}
                                  onConfirm={() => void mutateAccess(item.application.key, "revoke")}
                                />
                              ) : (
                                <div className="flex shrink-0 gap-2"><button type="button" disabled={item.status === "active" || !accessReason.trim()} onClick={() => void mutateAccess(item.application.key, "grant")} className="rounded-xl bg-brand-primary px-3 py-2 text-xs font-bold text-brand-foreground disabled:opacity-40">Berikan</button><button type="button" disabled={item.status !== "active" || !accessReason.trim()} onClick={() => setConfirmRevoke(item.application.key)} className="rounded-xl border border-destructive/25 bg-destructive/5 px-3 py-2 text-xs font-bold text-destructive disabled:opacity-40">Cabut</button></div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </>
                  ) : null}
                </DetailDialog>
              ) : null}

              {section === "audit" ? (
                <section className="mt-5">
                  <SectionHeading eyebrow="Platform Audit" title="Jejak administrasi" description="Perubahan registry, Application Access, dan administrasi platform ditampilkan tanpa subject OIDC mentah atau material credential." />
                  <div className="mt-4 flex flex-col gap-2.5 sm:flex-row"><input value={auditQuery} onChange={(event) => setAuditQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") searchAudit(); }} aria-label="Cari di jejak administrasi" maxLength={AUDIT_SEARCH_MAX} placeholder="Cari action, aplikasi, alasan, outcome..." className="sq-admin-input flex-1" /><button type="button" disabled={auditLoading || Boolean(previewApplications)} onClick={searchAudit} className="inline-flex items-center justify-center gap-2 rounded-xl border border-border bg-surface-raised px-4 py-2.5 text-sm font-bold text-brand-primary-deep">{auditLoading ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}Cari audit</button></div>
                  <div className="mt-4 overflow-hidden rounded-2xl border border-border/70 bg-surface-raised shadow-[var(--shadow-soft)]">
                    <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-left text-sm"><thead className="bg-muted/45 text-[11px] uppercase tracking-wide text-muted-foreground"><tr><th className="px-3.5 py-2.5">Waktu</th><th className="px-3.5 py-2.5">Action</th><th className="px-3.5 py-2.5">Target</th><th className="px-3.5 py-2.5">Outcome</th><th className="px-3.5 py-2.5">Keterangan</th></tr></thead><tbody className="divide-y divide-border/60">{audit.map((record) => <tr key={record.id}><td className="whitespace-nowrap px-3.5 py-2.5 text-xs text-muted-foreground">{formatDate(record.occurredAt)}</td><td className="px-3.5 py-2.5 font-mono text-xs">{record.action}</td><td className="px-3.5 py-2.5 text-xs">{record.targetType}</td><td className="px-3.5 py-2.5"><StatusPill active={record.outcome === "succeeded"} activeLabel="Berhasil" inactiveLabel={record.outcome} /></td><td className="max-w-sm px-3.5 py-2.5 text-xs text-muted-foreground">{auditDescription(record)}</td></tr>)}</tbody></table></div>
                    {auditError && !auditLoading ? <div className="p-6 text-center"><EmptyState icon={ShieldAlert} title="Jejak administrasi belum dapat dimuat" body="Tidak ada data yang ditampilkan. Coba lagi beberapa saat." /><button type="button" onClick={() => void loadAudit()} className="mt-1 inline-flex items-center gap-2 rounded-xl border border-border px-4 py-2.5 text-sm font-bold text-brand-primary-deep"><RefreshCw className="h-4 w-4" />Coba lagi</button></div> : null}
                    {audit.length === 0 && !auditLoading && !auditError ? <div className="p-6"><EmptyState icon={ShieldCheck} title="Belum ada hasil" body={auditList.cari ? "Tidak ada catatan yang cocok dengan pencarian ini. Ubah kata kunci pencarian." : "Jejak administrasi terbaru akan muncul di sini."} /></div> : null}
                  </div>
                  {auditPage && !auditError && (auditPage.count > 0 || auditList.page > 1) ? (
                    <nav aria-label="Halaman jejak administrasi" className="mt-3 flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm text-muted-foreground" aria-live="polite">{auditRangeText(auditPage, Boolean(auditList.cari))}</p>
                      <div className="flex gap-2">
                        <button type="button" disabled={auditLoading || auditList.page <= 1} onClick={() => setAuditList({ ...auditList, page: auditList.page - 1 })} className="rounded-xl border border-border bg-surface-raised px-4 py-2.5 text-sm font-bold text-brand-primary-deep disabled:opacity-50">Lebih baru</button>
                        <button type="button" disabled={auditLoading || !auditPage.hasMore} onClick={() => setAuditList({ ...auditList, page: auditList.page + 1 })} className="rounded-xl border border-border bg-surface-raised px-4 py-2.5 text-sm font-bold text-brand-primary-deep disabled:opacity-50">Lebih lama</button>
                      </div>
                    </nav>
                  ) : null}
                  <p className="sq-admin-helper mt-2">Menampilkan {AUDIT_PAGE_SIZE} catatan per halaman, terbaru lebih dulu. Pencarian memeriksa seluruh jejak, bukan hanya halaman ini: action, target, outcome, waktu (format 2026-12-02), dan keterangan.</p>
                </section>
              ) : null}
            </>
          ) : null}
    </AppShell>
  );
}

function SectionHeading({ eyebrow, title, description }: { eyebrow: string; title: string; description: string }) {
  return <div><p className="text-[10px] font-bold uppercase tracking-[0.17em] text-brand-primary-deep">{eyebrow}</p><h2 className="mt-1 font-display text-xl font-bold tracking-[-0.02em] text-brand-heading sm:text-2xl">{title}</h2><p className="mt-1.5 max-w-3xl text-sm leading-6 text-muted-foreground">{description}</p></div>;
}

function StaffResult({ staff, selected, onClick }: { staff: AdminStaff; selected: boolean; onClick: () => void }) {
  return <button type="button" onClick={onClick} className={selected ? "w-full rounded-xl border border-brand-primary/40 bg-brand-primary-pale/55 p-3.5 text-left" : "w-full rounded-xl border border-border/70 bg-surface-raised p-3.5 text-left shadow-[var(--shadow-soft)]"}><div className="flex items-start gap-3"><div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-primary-pale text-brand-primary-deep"><UserRound className="h-4.5 w-4.5" /></div><div className="min-w-0"><p className="truncate font-bold text-brand-heading">{staff.displayName}</p><p className="mt-0.5 truncate text-xs text-muted-foreground">{staff.username}{staff.email ? ` · ${staff.email}` : ""}</p><div className="mt-2 flex gap-1.5"><SecurityPill ok={staff.security.totpConfigured} label="TOTP" /><SecurityPill ok={staff.security.recoveryCodesConfigured} label="Recovery" /></div></div></div></button>;
}

function SecurityPill({ ok, label }: { ok: boolean; label: string }) {
  return <span className={ok ? "inline-flex items-center gap-1 rounded-full bg-brand-primary-pale px-2 py-1 text-[10px] font-bold text-brand-primary-deep" : "inline-flex items-center gap-1 rounded-full bg-warning-soft px-2 py-1 text-[10px] font-bold text-warning-ink"}>{ok ? <CheckCircle2 className="h-3 w-3" /> : <ShieldAlert className="h-3 w-3" />}{label}</span>;
}

function StatusPill({ active, activeLabel, inactiveLabel }: { active: boolean; activeLabel: string; inactiveLabel: string }) {
  return <span className={active ? "inline-flex rounded-full bg-brand-primary-pale px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-brand-primary-deep" : "inline-flex rounded-full bg-muted px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-muted-foreground"}>{active ? activeLabel : inactiveLabel}</span>;
}

function Field({ label, helper, children }: { label: string; helper?: string; children: ReactNode }) {
  return <label className="block"><span className="mb-1.5 block text-xs font-bold text-brand-heading">{label}</span>{children}{helper ? <span className="sq-admin-helper block">{helper}</span> : null}</label>;
}

function InlineMessage({ children }: { children: ReactNode }) {
  return <p className="sq-admin-message mt-3">{children}</p>;
}

function LoadingCard({ label, compact = false }: { label: string; compact?: boolean }) {
  return <section className={compact ? "rounded-xl border border-border/70 bg-surface-raised p-4 text-center" : "mt-5 rounded-2xl border border-border/70 bg-surface-raised p-7 text-center shadow-[var(--shadow-soft)]"}><RefreshCw className="mx-auto h-5 w-5 animate-spin text-brand-primary-deep" /><p className="mt-2.5 text-sm font-semibold text-muted-foreground">{label}</p></section>;
}

function EmptyState({ icon: Icon, title, body }: { icon: typeof AppWindow; title: string; body: string }) {
  return <div className="py-5 text-center"><Icon className="mx-auto h-5 w-5 text-brand-primary-deep" /><p className="mt-2.5 font-bold text-brand-heading">{title}</p><p className="mx-auto mt-1 max-w-md text-xs leading-5 text-muted-foreground">{body}</p></div>;
}

function auditDescription(record: AdminAuditRecord) {
  const applicationKey = typeof record.payload.applicationKey === "string" ? record.payload.applicationKey : null;
  const reason = typeof record.payload.reason === "string" ? record.payload.reason : null;
  return [applicationKey, reason].filter(Boolean).join(" · ") || "Tidak ada payload sensitif yang ditampilkan.";
}

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function AdminMessage({ title, body, action }: { title: string; body: string; action?: { label: string; onClick: () => void | Promise<void> } }) {
  return <section className="mt-5 rounded-2xl border border-border/70 bg-surface-raised p-6 text-center shadow-[var(--shadow-soft)]"><ShieldEllipsis className="mx-auto h-6 w-6 text-brand-primary-deep" /><h2 className="mt-3 font-display text-xl font-bold text-brand-heading">{title}</h2><p className="mx-auto mt-2 max-w-xl text-sm leading-6 text-muted-foreground">{body}</p>{action ? <button type="button" onClick={() => void action.onClick()} className="mt-4 rounded-xl bg-brand-primary px-4 py-2.5 text-sm font-bold text-brand-foreground shadow-[var(--shadow-button)]">{action.label}</button> : <a href="/" className="mt-4 inline-flex rounded-xl border border-border px-4 py-2.5 text-sm font-bold text-brand-primary-deep">Kembali ke SQ Hub</a>}</section>;
}
