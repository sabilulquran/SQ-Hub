import { KeyRound, RefreshCw, Search, UserMinus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { InlineConfirm } from "@/admin-confirm";
import { useStaffDialog } from "@/admin-staff-dialog";
import { AppShell } from "@/components/AppShell";
import { DetailDialog } from "@/components/DetailDialog";
import { startHubSignIn } from "@/sign-in";
import type { AdminStaff, HcisAccountLookup, HcisRoleCatalogEntry, WorkspaceSnapshot } from "@/types";

interface Props {
  workspace: WorkspaceSnapshot;
  onLogout?: () => void | Promise<void>;
  onAuthorizationDenied?: (reason: "forbidden" | "reauth") => void;
}

type CatalogState =
  | { status: "loading" }
  | { status: "ready"; roles: HcisRoleCatalogEntry[] }
  | { status: "inactive" }
  | { status: "not_configured" }
  | { status: "error"; message: string };

type PersonState =
  | { status: "idle" }
  | { status: "loading"; staff: AdminStaff }
  | { status: "ready"; staff: AdminStaff; lookup: HcisAccountLookup }
  | { status: "no_account"; staff: AdminStaff };

// HUB-IMPL-023 §2: HCIS answers, said in words an operator can act on.
const errors: Record<string, string> = {
  INVALID_REQUEST: "Periksa kembali isian.",
  STAFF_NOT_FOUND: "Orang ini tidak ditemukan di Akun SQ.",
  ROLE_ADMIN_SELF_FORBIDDEN: "Anda tidak dapat memberi atau mencabut peran untuk diri sendiri. Minta Admin Platform lain.",
  ROLE_ADMIN_ACCOUNT_NOT_FOUND: "SQ Hub tidak menemukan akun HCIS untuk orang ini.",
  // HCIS ORG-013-2 refusals for organ accounts.
  ROLE_TARGET_INVALID: "HCIS menolak: peran ini tidak untuk jenis akun orang ini.",
  ROLE_END_DATE_REQUIRED: "HCIS menolak: peran ini wajib punya tanggal berakhir, yaitu akhir masa jabatan.",
  ROLE_REASON_REQUIRED: "HCIS menolak: tulis dasar penugasannya, misalnya nomor SK.",
  ORGAN_ACCOUNT_EMAIL_REQUIRED: "HCIS menolak: akun Organ Yayasan ini belum punya email.",
  ORGAN_ACCOUNT_IS_EMPLOYEE: "HCIS menolak: email akun organ ini milik pegawai aktif. Pakai akun pegawainya.",
  ROLE_ADMIN_ASSIGNMENT_NOT_FOUND: "Penugasan ini sudah tidak ada pada orang tersebut. Muat ulang daftarnya.",
  ROLE_ADMIN_ASSIGNMENT_NOT_REVOCABLE: "Penugasan ini tidak dapat dicabut lewat SQ Hub.",
  ROLE_ADMIN_INVALID_REQUEST: "HCIS menolak isian ini. Periksa peran, cakupan, unit, dan tanggal.",
  ROLE_DELEGATION_FORBIDDEN: "HCIS menolak pemberian ini.",
  ROLE_IDENTITY_PERMISSION_FORBIDDEN: "Peran ini membawa kewenangan identitas dan tidak pernah dapat diberikan dari HCIS.",
  ROLE_GRANT_ACTOR_INVALID: "Anda tidak punya akun pegawai HCIS yang aktif, jadi HCIS tidak menerima Anda sebagai pemberi peran, juga untuk membaca. Ini disengaja (ADR-0006 D-3), bukan kerusakan.",
  ROLE_ADMIN_ACTOR_UNRESOLVED: "HCIS belum mengenali akun Anda. Ini masalah konfigurasi penautan Akun SQ, bukan kesalahan Anda.",
  HCIS_ACCESS_DENIED: "Akses aplikasi HCIS Anda sedang dicabut di SQ Hub.",
  ROLE_ADMIN_REQUEST_REPLAYED: "Permintaan ini sudah tercatat di HCIS sebelumnya, jadi tidak ada penugasan ganda. Daftar di bawah sudah dimuat ulang.",
  ROLE_ADMIN_ACTOR_ASSERTION_SPENT: "Bukti tindakan sudah terpakai. Kirim ulang untuk mencoba dengan bukti baru.",
  ROLE_ADMIN_ACTOR_ASSERTION_INVALID: "HCIS menolak bukti tindakan Anda, kemungkinan karena jam server tidak selaras. Coba lagi; bila terus berulang, hubungi pengelola teknis.",
  ROLE_ADMIN_ACTOR_EXCHANGE_FAILED: "Akun SQ tidak menerbitkan bukti tindakan Anda. Tidak ada yang dikirim ke HCIS.",
  ROLE_ADMIN_CHANNEL_DISABLED: "Kanal pemberian peran di HCIS belum diaktifkan.",
  ROLE_ADMIN_CHANNEL_NOT_CONFIGURED: "Kanal pemberian peran HCIS belum dipasang di SQ Hub.",
  APPLICATION_ACCESS_UNAVAILABLE: "HCIS tidak dapat memeriksa akses aplikasi ke SQ Hub. Coba lagi beberapa saat.",
  ROLE_ADMIN_CHANNEL_UNAVAILABLE: "HCIS tidak dapat dihubungi. Tidak ada perubahan yang terjadi.",
  ROLE_ADMIN_OUTCOME_UNKNOWN: "HCIS tidak menjawab tepat waktu, jadi hasilnya belum pasti. Tekan tombol yang sama sekali lagi: SQ Hub memakai nomor permintaan yang sama, jadi bila sudah tercatat HCIS menolaknya sebagai permintaan berulang, tanpa penugasan ganda.",
  ROLE_ADMIN_CHANNEL_ERROR: "HCIS menjawab di luar kontrak. Tidak ada perubahan yang dapat dipastikan; hubungi pengelola teknis.",
  IDENTITY_DIRECTORY_UNAVAILABLE: "Direktori Akun SQ sedang tidak tersedia.",
  ACCOUNT_REAUTH_REQUIRED: "Masuk ulang ke SQ Hub diperlukan sebelum memberi peran.",
};

const scopeLabels: Record<string, string> = { organization: "Seluruh organisasi", unit: "Satu unit", own: "Diri sendiri" };

class RequestError extends Error {
  constructor(public readonly code: string, public readonly detail?: string) {
    super(code);
  }
}

/**
 * The page to load instead when `page` came back empty past the last page (a revoke removed the
 * only role on it), or null. HCIS sends pageCount, so the target is the real last page.
 */
export function hcisRolesPageClamp(page: number, pageCount: number, items: number): number | null {
  const last = Math.max(1, pageCount);
  return items === 0 && page > last ? last : null;
}

export function HcisRolesPage({ workspace, onLogout, onAuthorizationDenied }: Props) {
  const [catalog, setCatalog] = useState<CatalogState>({ status: "loading" });
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<AdminStaff[]>([]);
  const [person, setPerson] = useState<PersonState>({ status: "idle" });
  const [roleId, setRoleId] = useState("");
  const [scopeType, setScopeType] = useState("organization");
  const [unitId, setUnitId] = useState("");
  const [reason, setReason] = useState("");
  const [startsOn, setStartsOn] = useState("");
  const [endsOn, setEndsOn] = useState("");
  // One requestId per action. It survives edits to the form and every resend, and is renewed only
  // when the action is known to be done (success, or HCIS reports it already recorded) or another
  // person is picked. So a resend after "outcome unknown" can never create a second assignment.
  const [grantRequestId, setGrantRequestId] = useState(() => crypto.randomUUID());
  const [revokeRequestIds, setRevokeRequestIds] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmGrant, setConfirmGrant] = useState(false);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);

  const adminFetch = useCallback(async <T,>(url: string, init?: RequestInit): Promise<T> => {
    const response = await fetch(url, {
      credentials: "same-origin",
      ...init,
      headers: init?.body ? { Accept: "application/json", "Content-Type": "application/json" } : { Accept: "application/json" },
    });
    const body = (response.status === 204 ? {} : await response.json().catch(() => ({}))) as T & { error?: string; message?: string };
    if (response.status === 401) {
      startHubSignIn();
      throw new RequestError("REDIRECTING");
    }
    if (response.status === 403 && (body.error === "ADMIN_FORBIDDEN" || body.error === "ADMIN_REAUTH_REQUIRED")) {
      onAuthorizationDenied?.(body.error === "ADMIN_REAUTH_REQUIRED" ? "reauth" : "forbidden");
    }
    if (!response.ok) throw new RequestError(body.error ?? `HTTP_${response.status}`, body.message);
    return body;
  }, [onAuthorizationDenied]);

  const loadCatalog = useCallback(async () => {
    setCatalog({ status: "loading" });
    try {
      const body = await adminFetch<{ roles: HcisRoleCatalogEntry[] }>("/api/admin/hcis-roles/catalog");
      setCatalog({ status: "ready", roles: body.roles });
    } catch (error) {
      const code = error instanceof RequestError ? error.code : "";
      if (code === "ROLE_ADMIN_CHANNEL_DISABLED") setCatalog({ status: "inactive" });
      else if (code === "ROLE_ADMIN_CHANNEL_NOT_CONFIGURED") setCatalog({ status: "not_configured" });
      else setCatalog({ status: "error", message: errors[code] ?? "Katalog peran HCIS gagal dimuat." });
    }
  }, [adminFetch]);

  useEffect(() => { void loadCatalog(); }, [loadCatalog]);

  // HCIS ORG-013-2: an organ account holds only the roles HCIS marks for it, and an employee none
  // of those. HCIS refuses the wrong pair anyway; filtering here keeps the form from offering it.
  const targetType = person.status === "ready" ? person.lookup.account.principalType ?? "EMPLOYEE" : "EMPLOYEE";
  const roles = catalog.status === "ready"
    ? catalog.roles.filter((entry) => (entry.targetPrincipalTypes ?? ["EMPLOYEE"]).includes(targetType))
    : [];
  const role = roles.find((entry) => entry.roleId === roleId) ?? null;
  const changeGrant = (apply: () => void) => { apply(); };

  // The picked person opens as a pop-up, `?orang=<username>` (sq-core-app-shell.md "Detail views
  // open as a pop-up"); a link or Back to that address opens the same person.
  const staffDialog = useStaffDialog({ fetchJson: adminFetch, known: results, enabled: catalog.status === "ready" });
  const dialogStaff = staffDialog.staff;

  const run = async (task: () => Promise<void>) => {
    setBusy(true); setMessage(null);
    try { await task(); } catch (error) {
      if (error instanceof RequestError) {
        if (error.code === "REDIRECTING") return;
        // HCIS's own refusals arrive with HCIS's fixed explanation; show it even for a code the Hub has no words for.
        setMessage([errors[error.code] ?? (error.detail ? "HCIS menolak:" : "Tindakan gagal dengan aman."), error.detail].filter(Boolean).join(" "));
      } else setMessage("Tindakan gagal dengan aman.");
    } finally { setBusy(false); }
  };

  const loadPerson = async (staff: AdminStaff, nextPage = 1) => {
    // An answer for a person whose pop-up is no longer open is dropped (answerStillWanted).
    if (!staffDialog.isOpenFor(staff.username)) return;
    // A requestId belongs to one action for one person; another person is another action. Closing
    // and reopening the same person keeps it, so a resend after "outcome unknown" stays one action.
    if (person.status === "idle" || person.staff.subject !== staff.subject) {
      setGrantRequestId(crypto.randomUUID());
      setRevokeRequestIds({});
    }
    setPerson({ status: "loading", staff });
    try {
      const lookup = await adminFetch<HcisAccountLookup>(`/api/admin/hcis-roles/staff/${encodeURIComponent(staff.subject)}?page=${nextPage}`);
      if (!staffDialog.isOpenFor(staff.username)) return;
      // After a revoke the last page can disappear: show the new last page, not an empty one.
      const clamped = hcisRolesPageClamp(nextPage, lookup.assignments.pagination.pageCount, lookup.assignments.items.length);
      if (clamped !== null) {
        await loadPerson(staff, clamped);
        return;
      }
      setPage(nextPage);
      setPerson({ status: "ready", staff, lookup });
    } catch (error) {
      if (!staffDialog.isOpenFor(staff.username)) return;
      if (error instanceof RequestError && error.code === "ROLE_ADMIN_ACCOUNT_NOT_FOUND") { setPerson({ status: "no_account", staff }); return; }
      setPerson({ status: "idle" });
      throw error;
    }
  };

  const search = () => run(async () => {
    const body = await adminFetch<{ staff: AdminStaff[] }>(`/api/admin/staff?q=${encodeURIComponent(query.trim())}`);
    setResults(body.staff);
    setPerson({ status: "idle" });
    if (body.staff.length === 0) setMessage("Staff tidak ditemukan di Akun SQ.");
  });

  /** The form's own checks; true when the grant may be asked for confirmation. */
  const grantReady = () => {
    if (person.status !== "ready" || !role) return false;
    if (role.mandateRequired && !reason.trim()) { setMessage("Peran ini menuntut mandat. Tulis dasar penugasannya, misalnya nomor SK."); return false; }
    if (role.endDateRequired && !endsOn) { setMessage("Peran ini menuntut tanggal berakhir, yaitu akhir masa jabatan."); return false; }
    return true;
  };

  const askGrant = () => {
    setMessage(null);
    if (grantReady()) setConfirmGrant(true);
  };

  // Reached only from the in-place confirmation (InlineConfirm) under "Berikan peran".
  const grant = () => run(async () => {
    setConfirmGrant(false);
    if (person.status !== "ready" || !role || !grantReady()) return;
    const target = person.staff;
    try {
      await adminFetch(`/api/admin/hcis-roles/staff/${encodeURIComponent(target.subject)}/assignments`, {
        method: "POST",
        body: JSON.stringify({
          requestId: grantRequestId,
          roleId: role.roleId,
          scopeType,
          organizationalUnitId: scopeType === "unit" ? unitId.trim() || null : null,
          reason: reason.trim() || null,
          startsOn: startsOn || null,
          endsOn: endsOn || null,
        }),
      });
    } catch (error) {
      await settleIfRecorded(error, () => setGrantRequestId(crypto.randomUUID()));
      // A refusal for a person whose pop-up was closed or replaced is not shown under someone else.
      if (!staffDialog.mayReport(target.username)) return;
      throw error;
    }
    setGrantRequestId(crypto.randomUUID());
    await loadPerson(target, page);
    if (staffDialog.mayReport(target.username)) setMessage(`Peran ${role.name} diberikan kepada ${target.displayName}. HCIS mencatatnya atas nama Anda.`);
  });

  // Reached only from the in-place confirmation (InlineConfirm) on the assignment's row.
  const revoke = (assignment: HcisAccountLookup["assignments"]["items"][number]) => run(async () => {
    setConfirmRevokeId(null);
    if (person.status !== "ready") return;
    const target = person.staff;
    // The same requestId for every resend of this one revocation (see grantRequestId).
    const requestId = revokeRequestIds[assignment.assignmentId] ?? crypto.randomUUID();
    setRevokeRequestIds((current) => ({ ...current, [assignment.assignmentId]: requestId }));
    const forget = () => setRevokeRequestIds((current) => {
      const next = { ...current };
      delete next[assignment.assignmentId];
      return next;
    });
    try {
      await adminFetch(`/api/admin/hcis-roles/staff/${encodeURIComponent(target.subject)}/assignments/${encodeURIComponent(assignment.assignmentId)}`, {
        method: "DELETE",
        body: JSON.stringify({ requestId }),
      });
    } catch (error) {
      await settleIfRecorded(error, forget);
      if (!staffDialog.mayReport(target.username)) return;
      throw error;
    }
    forget();
    await loadPerson(target, page);
    if (staffDialog.mayReport(target.username)) setMessage(`Peran ${assignment.roleName} dicabut dari ${target.displayName}.`);
  });

  /** HCIS saying the request was already recorded means the earlier attempt went through. */
  const settleIfRecorded = async (error: unknown, done: () => void) => {
    if (!(error instanceof RequestError) || error.code !== "ROLE_ADMIN_REQUEST_REPLAYED" || person.status !== "ready") return;
    done();
    await loadPerson(person.staff, page).catch(() => undefined);
  };

  // The form belongs to one person: an SK number or a term end must not follow the operator to
  // the next person (or to the same person reopened), and a role picked for one account type may
  // not exist for the next. Each time the pop-up's person changes or it closes, the form starts empty.
  useEffect(() => {
    setRoleId(""); setScopeType("organization"); setUnitId(""); setReason(""); setStartsOn(""); setEndsOn("");
    setConfirmGrant(false); setConfirmRevokeId(null);
    if (dialogStaff) void run(() => loadPerson(dialogStaff));
    // Once per person shown in the pop-up.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dialogStaff?.subject]);
  const shown = person.status !== "idle" && dialogStaff && person.staff.subject === dialogStaff.subject ? person : null;

  const account = person.status === "ready" ? person.lookup.account : null;
  const accountWarning = account && !account.grantable
    ? account.notGrantableReason === "employee_inactive"
      ? "HCIS akan menolak pemberian peran: orang ini bukan pegawai aktif."
      : "HCIS akan menolak pemberian peran: akun HCIS orang ini tidak aktif."
    : null;

  return <AppShell workspace={workspace} space="admin" active="admin-hcis-roles" breadcrumb={["Administrasi", "Peran HCIS"]} onLogout={onLogout}>
    <h1 className="font-display text-2xl font-bold tracking-[-0.02em] text-brand-heading sm:text-3xl">Peran HCIS</h1>
    <div className="mt-5 rounded-2xl border border-brand-primary/15 bg-brand-primary-pale/50 p-4 text-sm leading-6 text-brand-primary-deep">
      Anda memberi peran memakai akun pegawai Anda sendiri. Daftar peran, aturannya, dan catatan auditnya tetap milik HCIS; SQ Hub hanya menyampaikan perintah.
    </div>
    {message && !staffDialog.username ? <div className="mt-4 rounded-xl border border-border bg-surface-raised p-3 text-sm" role="status">{message}</div> : null}

    {catalog.status === "loading" ? <p className="mt-6 flex items-center gap-2 text-sm text-muted-foreground"><RefreshCw className="h-4 w-4 animate-spin" /> Memuat katalog peran dari HCIS...</p> : null}
    {catalog.status === "inactive" ? <Notice title="Belum aktif" body="Kanal pemberian peran di HCIS belum dinyalakan. Ini keadaan yang direncanakan, bukan kerusakan. Sampai dinyalakan, peran HCIS masih diberikan lewat jalur break-glass HCIS." /> : null}
    {catalog.status === "not_configured" ? <Notice title="Belum dipasang" body="SQ Hub belum memegang akun mesin kanal pemberian peran HCIS. Tidak ada permintaan yang dikirim ke HCIS." /> : null}
    {catalog.status === "error" ? <Notice title="Katalog belum dapat dimuat" body={catalog.message} action={{ label: "Coba lagi", onClick: loadCatalog }} /> : null}

    {catalog.status === "ready" ? <section className="mt-6 rounded-2xl border border-border bg-surface-raised p-5 shadow-sm">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold"><Search className="h-5 w-5" /> Pilih pegawai</h2>
      <div className="mt-4 flex gap-2"><input className={input} value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void search(); }} placeholder="Cari NIP, email, atau nama" /><button className={secondary} disabled={busy || query.trim().length < 2} onClick={() => void search()}><Search className="h-4 w-4" /> Cari</button></div>
      <div className="mt-3 grid gap-2 md:grid-cols-2 xl:grid-cols-3">{results.map((entry) => <button key={entry.subject} className={staffDialog.username === entry.username ? "w-full rounded-xl border border-brand-primary/40 bg-brand-primary-pale/55 p-3 text-left text-sm" : "w-full rounded-xl border border-border p-3 text-left text-sm"} onClick={() => { setMessage(null); staffDialog.open(entry); }}><strong>{entry.displayName}</strong><span className="block text-xs text-muted-foreground">{entry.username}{entry.email ? ` · ${entry.email}` : ""}</span></button>)}</div>
      {results.length === 0 ? <p className="mt-3 text-sm text-muted-foreground">Pilih pegawai untuk melihat peran HCIS-nya. Perannya terbuka di jendela pop-up.</p> : null}
    </section> : null}

    {catalog.status === "ready" && staffDialog.username ? <DetailDialog title={shown?.staff.displayName ?? "Peran HCIS"} description={shown ? shown.staff.username : undefined} onClose={staffDialog.close}>
      {message ? <div className="mb-4 rounded-xl border border-border bg-surface-raised p-3 text-sm" role="status">{message}</div> : null}
      {staffDialog.status === "loading" ? <p className="flex items-center gap-2 text-sm text-muted-foreground"><RefreshCw className="h-4 w-4 animate-spin" /> Mencari orang di Akun SQ...</p> : null}
      {staffDialog.status === "missing" ? <p className="text-sm text-muted-foreground">Tidak ada Akun SQ dengan nama pengguna pada tautan ini. Tutup lalu cari ulang.</p> : null}
      {staffDialog.status === "error" ? <p className="text-sm text-muted-foreground">Data orang ini belum dapat dimuat. Tutup lalu coba lagi beberapa saat.</p> : null}
      {staffDialog.status === "ready" && !shown && !message ? <p className="flex items-center gap-2 text-sm text-muted-foreground"><RefreshCw className="h-4 w-4 animate-spin" /> Membaca akun HCIS {dialogStaff?.displayName}...</p> : null}
      {shown?.status === "loading" ? <p className="flex items-center gap-2 text-sm text-muted-foreground"><RefreshCw className="h-4 w-4 animate-spin" /> Membaca akun HCIS {shown.staff.displayName}...</p> : null}
      {shown?.status === "no_account" ? <p className="text-sm">SQ Hub tidak menemukan akun HCIS untuk <strong>{shown.staff.displayName}</strong>, jadi peran HCIS tidak dapat diberikan dari sini.</p> : null}
      {shown?.status === "ready" ? <>
        {accountWarning ? <p className="rounded-xl bg-warning-soft p-3 text-xs text-warning-ink">{accountWarning}</p> : null}
        {account?.principalType === "FOUNDATION_BOARD" ? <p className="mt-2 rounded-xl bg-brand-primary-pale/50 p-3 text-xs text-brand-primary-deep">Akun Organ Yayasan. HCIS hanya mengizinkan peran yang ditandai untuk organ, dengan nomor SK dan tanggal akhir masa jabatan.</p> : null}
        <h3 className="mt-4 text-xs font-bold uppercase tracking-wide text-muted-foreground">Peran saat ini ({shown.lookup.assignments.pagination.total})</h3>
        {shown.lookup.assignments.items.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">Belum ada peran HCIS.</p> : <ul className="mt-2 divide-y divide-border/60 rounded-xl border border-border/70">
          {shown.lookup.assignments.items.map((assignment) => <li key={assignment.assignmentId} className="flex flex-col gap-2 p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
            <span><strong>{assignment.roleName}</strong><span className="block text-xs text-muted-foreground">{scopeLabels[assignment.scopeType] ?? assignment.scopeType}{assignment.organizationalUnitName ? ` · ${assignment.organizationalUnitName}` : ""}{assignment.endsOn ? ` · sampai ${assignment.endsOn}` : ""}</span></span>
            {assignment.revocableViaHub
              ? confirmRevokeId === assignment.assignmentId
                ? <InlineConfirm question={`Cabut peran ${assignment.roleName} dari ${shown.staff.displayName}?`} confirmLabel="Ya, cabut" busy={busy} onCancel={() => setConfirmRevokeId(null)} onConfirm={() => void revoke(assignment)} />
                : <button className={secondary} disabled={busy} onClick={() => { setMessage(null); setConfirmRevokeId(assignment.assignmentId); }}><UserMinus className="h-4 w-4" /> Cabut</button>
              : <span className="text-xs text-muted-foreground">Tidak dapat dicabut lewat SQ Hub</span>}
          </li>)}
        </ul>}
        {shown.lookup.assignments.pagination.pageCount > 1 ? <div className="mt-2 flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>Halaman {shown.lookup.assignments.pagination.page} dari {shown.lookup.assignments.pagination.pageCount} · {shown.lookup.assignments.pagination.total} peran</span>
          <span className="flex gap-2">
            <button className={secondary} disabled={busy || page <= 1} onClick={() => void run(() => loadPerson(shown.staff, page - 1))}>Sebelumnya</button>
            <button className={secondary} disabled={busy || page >= shown.lookup.assignments.pagination.pageCount} onClick={() => void run(() => loadPerson(shown.staff, page + 1))}>Berikutnya</button>
          </span>
        </div> : null}

        <h3 className="mt-6 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-muted-foreground"><KeyRound className="h-4 w-4" /> Beri peran</h3>
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          <label className="text-xs font-bold sm:col-span-2">Peran<select className={input} value={roleId} onChange={(e) => changeGrant(() => { setRoleId(e.target.value); const next = roles.find((entry) => entry.roleId === e.target.value); setScopeType(next?.allowedScopes[0] ?? "organization"); })}>
            <option value="">Pilih peran</option>
            {roles.map((entry) => <option key={entry.roleId} value={entry.roleId}>{entry.name}</option>)}
          </select></label>
          {roles.length === 0 ? <p className="text-xs text-muted-foreground sm:col-span-2">HCIS tidak menerbitkan peran untuk jenis akun ini.</p> : null}
          {role ? <p className="text-xs leading-5 text-muted-foreground sm:col-span-2">{role.description ?? "HCIS tidak menyertakan keterangan."} {role.permissions.length} izin.{role.mandateRequired ? " Menuntut mandat." : ""}</p> : null}
          <label className="text-xs font-bold">Cakupan<select className={input} value={scopeType} onChange={(e) => changeGrant(() => setScopeType(e.target.value))} disabled={!role}>
            {(role?.allowedScopes ?? ["organization"]).map((scope) => <option key={scope} value={scope}>{scopeLabels[scope] ?? scope}</option>)}
          </select></label>
          {scopeType === "unit" ? <label className="text-xs font-bold">ID unit organisasi<input className={input} value={unitId} onChange={(e) => changeGrant(() => setUnitId(e.target.value))} /></label> : null}
          <label className="text-xs font-bold">Mulai (opsional)<input type="date" className={input} value={startsOn} onChange={(e) => changeGrant(() => setStartsOn(e.target.value))} /></label>
          <label className="text-xs font-bold">{role?.endDateRequired ? "Berakhir (wajib, akhir masa jabatan)" : "Berakhir (opsional)"}<input type="date" className={input} value={endsOn} onChange={(e) => changeGrant(() => setEndsOn(e.target.value))} /></label>
          <label className="text-xs font-bold sm:col-span-2">Mandat / alasan<textarea className={input} value={reason} onChange={(e) => changeGrant(() => setReason(e.target.value))} placeholder="Contoh: SK Ketua Pengurus No. 12/2026" /></label>
        </div>
        {confirmGrant && role ? (
          <div className="mt-4">
            <InlineConfirm question={`Berikan peran ${role.name} kepada ${shown.staff.displayName}?`} confirmLabel="Ya, berikan" tone="neutral" busy={busy || !shown.lookup.account.grantable} onCancel={() => setConfirmGrant(false)} onConfirm={() => void grant()} />
          </div>
        ) : (
          <button className={primary} disabled={busy || !role || !shown.lookup.account.grantable} onClick={askGrant}><KeyRound className="h-4 w-4" /> Berikan peran</button>
        )}
      </> : null}
    </DetailDialog> : null}
  </AppShell>;
}

function Notice({ title, body, action }: { title: string; body: string; action?: { label: string; onClick: () => void | Promise<void> } }) {
  return <section className="mt-6 rounded-2xl border border-border bg-surface-raised p-5 text-sm shadow-sm">
    <h2 className="font-display text-lg font-bold text-brand-heading">{title}</h2>
    <p className="mt-2 leading-6 text-muted-foreground">{body}</p>
    {action ? <button className={`mt-3 ${secondary}`} onClick={() => void action.onClick()}><RefreshCw className="h-4 w-4" /> {action.label}</button> : null}
  </section>;
}

const input = "mt-1.5 w-full rounded-xl border border-border bg-surface-raised px-3 py-2.5 text-sm outline-none focus:border-brand-primary/50";
const primary = "mt-4 inline-flex items-center gap-2 rounded-xl bg-brand-primary px-4 py-2.5 text-sm font-bold text-brand-foreground disabled:opacity-50";
const secondary = "inline-flex items-center gap-2 rounded-xl border border-border bg-surface-raised px-3 py-2 text-xs font-bold disabled:opacity-50";
