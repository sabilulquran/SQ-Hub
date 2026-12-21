import { KeyRound, Search, UserMinus, UserPlus } from "lucide-react";
import { useEffect, useState } from "react";

import { useStaffDialog } from "@/admin-staff-dialog";
import { MailDeliveryList } from "@/MailDeliveryList";
import { MailTestCard } from "@/MailTestCard";
import type { MailTestResult } from "@/mail-test";
import type { MailDelivery } from "@/mail-delivery";
import { AppShell } from "@/components/AppShell";
import { DetailDialog } from "@/components/DetailDialog";
import type { AdminStaff, WorkspaceSnapshot } from "@/types";
import { goToSignIn } from "@/gate";

interface Props {
  workspace: WorkspaceSnapshot;
  onLogout?: () => void | Promise<void>;
  onAuthorizationDenied?: (reason: "forbidden" | "reauth") => void;
}

type ProvisionForm = {
  staffType: "employee";
  employeeNumber: string;
  username: string;
  firstName: string;
  lastName: string;
  email: string;
  reason: string;
};

const emptyForm: ProvisionForm = {
  staffType: "employee", employeeNumber: "", username: "", firstName: "", lastName: "", email: "", reason: "",
};

const errors: Record<string, string> = {
  INVALID_REQUEST: "Data belum memenuhi kebijakan provisioning Staff.",
  DUPLICATE_USERNAME: "Username sudah digunakan.",
  DUPLICATE_EMAIL: "Email sudah digunakan.",
  STAFF_NOT_FOUND: "Identitas Staff tidak ditemukan.",
  ADMIN_SELF_OFFBOARD_FORBIDDEN: "Administrator tidak boleh menonaktifkan atau offboard identitasnya sendiri dari sesi ini.",
  IDENTITY_MANAGEMENT_UNAVAILABLE: "Integrasi lifecycle Akun SQ belum tersedia; tidak ada perubahan yang dijalankan.",
  HCIS_EMPLOYEE_NOT_FOUND: "NIP tidak ditemukan di HCIS.",
  HCIS_EMPLOYEE_NOT_ACTIVE: "Pegawai tidak aktif di HCIS.",
  HCIS_EMPLOYEE_INVALID_CONTACT: "Email kontak perlu diperbaiki di HCIS.",
  HCIS_VERIFY_UNAVAILABLE: "Verifikasi HCIS tidak tersedia; akun tidak dibuat.",
  LIFECYCLE_OPERATION_BUSY: "Operasi sedang berjalan. Coba lagi setelah selesai.",
  EMPLOYEE_IDENTITY_CONFLICT: "Akun yang ada tidak cocok dengan referensi pegawai HCIS. Eskalasi untuk penelusuran identitas.",
  IDENTITY_ACTION_NOT_PENDING: "Akun ini tidak menunggu tindakan pembuatan password.",
  MAIL_SEND_FAILED: "Server surat menolak atau tidak bisa dihubungi; surel tidak berangkat. Alasannya ada di Riwayat kiriman surel.",
  MAIL_SENDER_UNAVAILABLE: "Pengirim surel SQ Hub belum aktif; surel masih dikirim oleh Akun SQ.",
  PLATFORM_ADMIN_CREDENTIAL_FORBIDDEN: "Akun ini milik Admin Platform. Kata sandinya hanya dapat diurus lewat konsol Keycloak, bukan lewat SQ Hub.",
};

export function StaffLifecyclePage({ workspace, onLogout, onAuthorizationDenied }: Props) {
  const [form, setForm] = useState(emptyForm);
  const [query, setQuery] = useState("");
  const [staff, setStaff] = useState<AdminStaff[]>([]);
  const [selected, setSelected] = useState<AdminStaff | null>(null);
  const [reason, setReason] = useState("");
  const [steps, setSteps] = useState<Array<{ step: string; target: string; status: string; message: string }>>([]);
  const [preview, setPreview] = useState<{ activeApplications: Array<{ key: string; name: string }>; platformAdministrator: boolean; organMembership?: boolean; globalIdentityEnabled: boolean; hcisEmployeeStatus: string } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // HUB-IMPL-028: catatan kiriman surel orang yang pop-upnya sedang terbuka.
  const [mail, setMail] = useState<{ mode: string; deliveries: MailDelivery[] } | null>(null);

  const adminFetch = async <T,>(url: string, init?: RequestInit): Promise<T> => {
    const response = await fetch(url, {
      credentials: "same-origin",
      ...init,
      headers: init?.body ? { Accept: "application/json", "Content-Type": "application/json" } : { Accept: "application/json" },
    });
    const body = (await response.json().catch(() => ({}))) as T & { error?: string };
    if (response.status === 401) {
      // HUB-IMPL-025 §4.4: the silent check for GERBANG_PERLU_DIPERIKSA, the ordinary start otherwise.
      goToSignIn(body.error);
      throw new Error("redirecting");
    }
    if (response.status === 403) onAuthorizationDenied?.(body.error === "ADMIN_REAUTH_REQUIRED" ? "reauth" : "forbidden");
    if (!response.ok) throw new Error(body.error ?? `HTTP_${response.status}`);
    return body;
  };

  const run = async (task: () => Promise<void>) => {
    setBusy(true); setMessage(null);
    try { await task(); } catch (error) { setMessage(error instanceof Error ? errors[error.message] ?? "Tindakan gagal dengan aman." : "Tindakan gagal dengan aman."); }
    finally { setBusy(false); }
  };

  // The picked person opens as a pop-up, `?orang=<username>` (sq-core-app-shell.md "Detail views
  // open as a pop-up"); a link or Back to that address opens the same person.
  const staffDialog = useStaffDialog({ fetchJson: adminFetch, known: staff });
  const dialogStaff = staffDialog.staff;

  /** An action for one person: its refusal is not shown once another person's pop-up is open. */
  const runFor = (target: AdminStaff, task: () => Promise<void>) => run(async () => {
    try { await task(); } catch (error) {
      if (staffDialog.mayReport(target.username)) throw error;
    }
  });

  const loadPreview = async (entry: AdminStaff) => {
    // An answer for a person whose pop-up is no longer open is dropped (answerStillWanted).
    if (!staffDialog.isOpenFor(entry.username)) return;
    setSelected(entry);
    setPreview(null);
    setMail(null);
    try {
      const log = await adminFetch<{ mode: string; deliveries: MailDelivery[] }>(
        `/api/admin/staff-lifecycle/${encodeURIComponent(entry.subject)}/mail-deliveries`,
      );
      if (staffDialog.isOpenFor(entry.username)) setMail(log);
    } catch {
      // Catatan kiriman tidak boleh menghalangi layar offboarding; diamkan dan lanjutkan.
    }
    try {
      const result = await adminFetch<{ preview: NonNullable<typeof preview> }>(`/api/admin/staff-lifecycle/${encodeURIComponent(entry.subject)}/offboarding-preview`);
      if (staffDialog.isOpenFor(entry.username)) setPreview(result.preview);
    } catch (error) {
      if (staffDialog.isOpenFor(entry.username)) throw error;
    }
  };

  const provision = () => run(async () => {
    const payload = {
      staffType: form.staffType,
      ...(form.staffType === "employee" ? { employeeNumber: form.employeeNumber.trim() } : {}),
      username: form.username.trim(), firstName: form.firstName.trim(), lastName: form.lastName.trim(),
      email: form.email.trim().toLowerCase(), enabled: true, reason: form.reason.trim(),
    };
    const result = await adminFetch<{ credentialInitialization: "sent" | "required_action_pending" | "already_complete" }>("/api/admin/staff-lifecycle/provision", { method: "POST", body: JSON.stringify(payload) });
    setMessage(result.credentialInitialization === "sent" ? "Akun SQ mengirim instruksi verifikasi email dan pembuatan password; tautan berlaku 12 jam." : result.credentialInitialization === "already_complete" ? "Akun pegawai sudah ada dan tindakan awal selesai." : "Akun dibuat; email gagal dikirim. Tindakan tetap pending dan Admin dapat mengirim ulang.");
    setForm(emptyForm);
  });

  const search = () => run(async () => {
    const result = await adminFetch<{ staff: AdminStaff[] }>(`/api/admin/staff?q=${encodeURIComponent(query.trim())}`);
    setStaff(result.staff); setSelected(null); setPreview(null);
  });

  const setEnabled = (enabled: boolean) => {
    const target = selected;
    if (!target || !reason.trim()) return run(async () => { throw new Error("INVALID_REQUEST"); });
    return runFor(target, async () => {
      if (!window.confirm(`${enabled ? "Aktifkan" : "Nonaktifkan"} identitas global ${target.displayName}?`)) return;
      await adminFetch("/api/admin/staff-lifecycle/status", { method: "POST", body: JSON.stringify({ subject: target.subject, enabled, reason: reason.trim(), confirm: true }) });
      const next = { ...target, enabled };
      if (staffDialog.isOpenFor(target.username)) { setSelected(next); await loadPreview(next); }
      if (staffDialog.mayReport(target.username)) setMessage(enabled ? "Identitas global diaktifkan." : "Identitas global dinonaktifkan.");
    });
  };

  const initializePassword = () => {
    const target = selected;
    if (!target || !reason.trim()) return run(async () => { throw new Error("INVALID_REQUEST"); });
    return runFor(target, async () => {
      if (!window.confirm(`Kirim instruksi membuat ulang password kepada ${target.displayName}?`)) return;
      await adminFetch("/api/admin/staff-lifecycle/password-initialization", { method: "POST", body: JSON.stringify({ subject: target.subject, reason: reason.trim(), confirm: true }) });
      if (staffDialog.mayReport(target.username)) setMessage("Akun SQ mengirim instruksi verifikasi email dan pembuatan password. Tautan berlaku 12 jam.");
    });
  };

  const offboard = () => {
    const target = selected;
    if (!target || !reason.trim()) return run(async () => { throw new Error("INVALID_REQUEST"); });
    return runFor(target, async () => {
      if (!window.confirm(`Jalankan atau ulangi offboarding ${target.displayName}? Status pegawai HCIS tidak akan diubah.`)) return;
      const result = await adminFetch<{ outcome: "succeeded" | "partial_failure" | "failed"; steps: typeof steps }>("/api/admin/staff-lifecycle/offboard", { method: "POST", body: JSON.stringify({ subject: target.subject, reason: reason.trim(), confirm: true }) });
      // The steps and the outcome belong to this person: shown in their pop-up, or on the page once
      // it closed, never under another person.
      if (!staffDialog.mayReport(target.username)) return;
      setSteps(result.steps);
      setMessage(result.outcome === "succeeded" ? "Offboarding terverifikasi selesai; HCIS tidak diubah." : "Offboarding belum selesai. Periksa hasil tiap langkah dan ulangi. Eskalasi kasus yang belum terselesaikan kepada Kepala HCM.");
      await loadPreview(target);
    });
  };

  // Each time the pop-up's person changes or it closes, nothing typed or loaded for the previous
  // person stays: the reason and the offboarding summary start empty, and opening a person (also
  // from a link or Back) clears the previous result and its steps.
  useEffect(() => {
    setReason("");
    setPreview(null);
    if (dialogStaff) {
      setSteps([]);
      void run(() => loadPreview(dialogStaff));
    }
    // Once per person shown in the pop-up.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dialogStaff?.subject]);
  const shown = dialogStaff && selected?.subject === dialogStaff.subject ? selected : null;
  const dialogOpen = Boolean(staffDialog.username);

  return <AppShell workspace={workspace} space="admin" active="admin-lifecycle" breadcrumb={["Administrasi", "Pegawai masuk & keluar"]} onLogout={onLogout}>
      <h1 className="font-display text-2xl font-bold tracking-[-0.02em] text-brand-heading sm:text-3xl">Pegawai masuk dan keluar</h1>
      <div className="mt-5 rounded-2xl border border-brand-primary/15 bg-brand-primary-pale/50 p-4 text-sm leading-6 text-brand-primary-deep">Pegawai diverifikasi ke HCIS saat akun dibuat. Perubahan unit atau posisi tidak mengubah akses aplikasi. Offboarding tidak mengubah data atau izin HCIS.</div>
      {message && !dialogOpen ? <div className="mt-4 rounded-xl border border-border bg-surface-raised p-3 text-sm">{message}</div> : null}
      {steps.length && !dialogOpen ? <StepList steps={steps} /> : null}
      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <section className="rounded-2xl border border-border bg-surface-raised p-5 shadow-sm"><h2 className="flex items-center gap-2 font-display text-lg font-bold"><UserPlus className="h-5 w-5" /> Provision Staff</h2><div className="mt-4 grid gap-3 sm:grid-cols-2">
          <p className="text-xs font-bold">Pegawai HCIS dengan NIP</p>
          {form.staffType === "employee" ? <label className="text-xs font-bold">NIP / employee number<input className={input} value={form.employeeNumber} onChange={(e) => setForm({ ...form, employeeNumber: e.target.value, username: e.target.value })} /></label> : null}
          <label className="text-xs font-bold">Username<input className={input} value={form.username} readOnly={form.staffType === "employee"} onChange={(e) => setForm({ ...form, username: e.target.value })} /></label>
          <label className="text-xs font-bold">Email kontak di HCIS<input className={input} type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
          <label className="text-xs font-bold">Nama depan<input className={input} value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} /></label><label className="text-xs font-bold">Nama belakang<input className={input} value={form.lastName} onChange={(e) => setForm({ ...form, lastName: e.target.value })} /></label>
          <label className="text-xs font-bold sm:col-span-2">Alasan<textarea className={input} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></label>
        </div><button disabled={busy} className={primary} onClick={provision}><UserPlus className="h-4 w-4" /> Buat identitas Staff</button><p className="mt-3 text-xs leading-5 text-muted-foreground">NIK bukan username. Browser tidak menerima password, hash, TOTP seed, recovery code, token, atau client secret.</p></section>
        <section className="rounded-2xl border border-border bg-surface-raised p-5 shadow-sm"><h2 className="flex items-center gap-2 font-display text-lg font-bold"><UserMinus className="h-5 w-5" /> Status & Offboarding</h2><div className="mt-4 flex gap-2"><input className={input} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Cari username, email, atau nama" /><button className={secondary} disabled={busy} onClick={search}><Search className="h-4 w-4" /> Cari</button></div>
          <div className="mt-3 space-y-2">{staff.map((entry) => <button key={entry.subject} className={staffDialog.username === entry.username ? "w-full rounded-xl border border-brand-primary/40 bg-brand-primary-pale/55 p-3 text-left text-sm" : "w-full rounded-xl border border-border p-3 text-left text-sm"} onClick={() => { setMessage(null); setSteps([]); staffDialog.open(entry); }}><strong>{entry.displayName}</strong><span className="block text-xs text-muted-foreground">{entry.username} · {entry.enabled ? "aktif" : "nonaktif"}</span></button>)}</div>
          {staff.length === 0 ? <p className="mt-3 text-xs leading-5 text-muted-foreground">Pilih orang dari hasil pencarian. Status dan offboarding-nya terbuka di jendela pop-up.</p> : null}
        </section>
        <MailTestCard
          kelasTombol={secondary}
          kirim={() =>
            adminFetch<MailTestResult>("/api/admin/staff-lifecycle/mail-test", {
              method: "POST",
              body: JSON.stringify({}),
            }).catch((error: unknown) => {
              const kode = error instanceof Error ? error.message : "";
              throw new Error(errors[kode] ?? "Surel uji gagal dengan aman.");
            })
          }
        />
      </div>

      {staffDialog.username ? <DetailDialog title={shown?.displayName ?? "Status dan offboarding"} description={shown ? `${shown.username} · ${shown.enabled ? "aktif" : "nonaktif"}` : undefined} onClose={staffDialog.close}>
        {message ? <div className="mb-3 rounded-xl border border-border bg-surface-raised p-3 text-sm" role="status">{message}</div> : null}
        {steps.length ? <div className="mb-3"><StepList steps={steps} /></div> : null}
        {staffDialog.status === "loading" ? <p className="text-sm text-muted-foreground">Mencari orang di Akun SQ...</p> : null}
        {staffDialog.status === "missing" ? <p className="text-sm text-muted-foreground">Tidak ada Akun SQ dengan nama pengguna pada tautan ini. Tutup lalu cari ulang.</p> : null}
        {staffDialog.status === "error" ? <p className="text-sm text-muted-foreground">Data orang ini belum dapat dimuat. Tutup lalu coba lagi beberapa saat.</p> : null}
        {shown ? <div>{preview ? <p className="text-xs leading-5 text-muted-foreground">Application Access aktif: {preview.activeApplications.length} · Platform Administrator: {preview.platformAdministrator ? "aktif" : "tidak aktif"} · Organ Yayasan: {preview.organMembership ? "aktif" : "tidak aktif"} · Status HCIS tidak menentukan offboarding otomatis.</p> : busy ? <p className="text-xs text-muted-foreground">Memuat ringkasan akses...</p> : null}<textarea className={input} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Alasan tindakan (wajib)" /><div className="mt-3 flex flex-wrap gap-2">{!shown.enabled ? <button className={secondary} onClick={() => setEnabled(true)}>Aktifkan global</button> : null}<button className={secondary} onClick={initializePassword}><KeyRound className="h-4 w-4" /> Instruksi password</button></div>{mail ? <MailDeliveryList deliveries={mail.deliveries} mode={mail.mode} /> : null}<p className="mt-3 text-xs">Offboarding mencabut semua Application Access dan hak Admin SQ, mengakhiri keanggotaan Organ Yayasan, lalu menonaktifkan Akun SQ.</p><button className={primary} onClick={offboard}><UserMinus className="h-4 w-4" /> Jalankan atau ulangi offboarding</button></div> : null}
      </DetailDialog> : null}
  </AppShell>;
}

function StepList({ steps }: { steps: Array<{ step: string; target: string; status: string; message: string }> }) {
  return <ul className="mt-3 rounded-xl border border-border bg-surface-raised p-3 text-sm">{steps.map((step) => <li key={step.step + step.target}>{step.target}: {step.status} — {step.message}</li>)}</ul>;
}

const input = "mt-1.5 w-full rounded-xl border border-border bg-surface-raised px-3 py-2.5 text-sm outline-none focus:border-brand-primary/50";
const primary = "mt-4 inline-flex items-center gap-2 rounded-xl bg-brand-primary px-4 py-2.5 text-sm font-bold text-brand-foreground disabled:opacity-50";
const secondary = "inline-flex items-center gap-2 rounded-xl border border-border bg-surface-raised px-3 py-2.5 text-sm font-bold disabled:opacity-50";
