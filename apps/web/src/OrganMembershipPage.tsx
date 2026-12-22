import { ArrowLeft, ArrowRight, Landmark, RefreshCw, Send, Trash2, UserMinus, UserPlus } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { answerStillWanted } from "@/admin-staff-dialog";
import { AppShell } from "@/components/AppShell";
import { DetailDialog } from "@/components/DetailDialog";
import { useDialogParam } from "@/components/useDialogParam";
import { useWizardStep } from "@/components/useWizardStep";
import { WizardSteps } from "@/components/WizardSteps";
import { organLabel } from "@/organ";
import type {
  OrganActivationDelivery,
  OrganLookupResult,
  OrganMemberState,
  OrganMemberView,
  OrganMembershipDetail,
  OrganMembershipEndPreview,
  OrganMembershipOverview,
  OrganOperationResult,
  OrganOperationStep,
  Organ,
  WorkspaceSnapshot,
} from "@/types";
import { goToSignIn } from "@/gate";

interface Props {
  workspace: WorkspaceSnapshot;
  onLogout?: () => void | Promise<void>;
  onAuthorizationDenied?: (reason: "forbidden" | "reauth") => void;
  previewOverview?: OrganMembershipOverview;
}

const errors: Record<string, string> = {
  INVALID_REQUEST: "Periksa kembali isian. Surel harus benar, nomor WhatsApp ditulis seperti 0812…, alasan wajib diisi, dan akhir masa jabatan harus setelah mulainya.",
  ORGAN_SELF_MUTATION_FORBIDDEN: "Administrator tidak dapat memberi atau mengakhiri keanggotaan organnya sendiri.",
  ORGAN_MEMBERSHIP_EXISTS: "Orang ini sudah memiliki keanggotaan organ aktif.",
  ORGAN_MEMBERSHIP_NOT_FOUND: "Keanggotaan organ tidak ditemukan.",
  ORGAN_MEMBERSHIP_ENDED: "Keanggotaan ini sudah berakhir dan tidak dapat diubah.",
  ORGAN_LOOKUP_CHANGED: "Data orang ini berubah sejak dicari. Cari lagi, lalu periksa siapa yang ditemukan.",
  STAFF_NOT_FOUND: "Akun SQ tidak ditemukan.",
  ORGAN_PROVISIONING_UNAVAILABLE: "Pembuatan Akun SQ baru belum dinyalakan di server ini. Tidak ada perubahan.",
  NOT_GOVERNANCE_APPLICATION: "Aplikasi yang dipilih tidak bisa diberikan lewat halaman ini.",
  ORGAN_PATH_B_ONLY: "Kirim ulang aktivasi, surel, dan nomor WhatsApp hanya bisa diubah di sini untuk Akun SQ khusus organ. Data pegawai diubah di HCIS.",
  ORGAN_EMAIL_TAKEN: "Surel itu sudah dipakai Akun SQ lain. Tidak ada yang diubah.",
  ORGAN_TERM_END_PAST: "Akhir masa jabatan tidak boleh sebelum hari ini. Untuk mengakhiri keanggotaan, pakai tombol Akhiri.",
  ORGAN_DELETE_NOT_ALLOWED: "Keanggotaan ini sudah pernah dipakai, jadi hanya bisa diakhiri. Riwayatnya tetap tersimpan.",
  IDENTITY_DIRECTORY_UNAVAILABLE: "Direktori Akun SQ sedang tidak tersedia. Coba lagi beberapa saat.",
  IDENTITY_MANAGEMENT_UNAVAILABLE: "Akun SQ sedang tidak dapat diubah. Tidak ada perubahan; coba lagi.",
  LIFECYCLE_OPERATION_BUSY: "Operasi untuk orang ini sedang berjalan. Coba lagi setelah selesai.",
};

/**
 * UX-FLOW-001: "Tambah anggota" shows one step at a time, kept in `?langkah=`. ORGAN-IMPL-002 §3:
 * there is no "sudah punya Akun SQ?" question; the person is looked up from the e-mail and
 * WhatsApp number and shown before anything is saved.
 */
const ADD_STEPS = ["orang", "jabatan", "periksa", "selesai"] as const;
const ADD_STEP_LABELS = ["Orang", "Jabatan", "Periksa"] as const;

const POSITIONS = ["Ketua", "Sekretaris", "Bendahara", "Anggota"] as const;
const OTHER_POSITION = "lainnya";

const STATE_LABELS: Record<OrganMemberState, string> = {
  menunggu_aktivasi: "Menunggu aktivasi",
  tautan_kedaluwarsa: "Tautan kedaluwarsa",
  segera_habis: "Masa jabatan segera habis",
  aktif: "Aktif",
  berakhir: "Berakhir",
};

const STATE_TONES: Record<OrganMemberState, string> = {
  menunggu_aktivasi: "bg-info-soft text-info-ink",
  tautan_kedaluwarsa: "bg-danger-soft text-danger-ink",
  segera_habis: "bg-warning-soft text-warning-ink",
  aktif: "bg-success-soft text-success-ink",
  berakhir: "bg-muted text-muted-foreground",
};

interface PersonForm {
  fullName: string;
  email: string;
  whatsapp: string;
}

interface TermForm {
  organ: Organ;
  position: string;
  positionOther: string;
  termStart: string;
  termEnd: string;
  /** The administrator chose the end date; a new start no longer moves it. */
  termEndTouched: boolean;
  reason: string;
}

const emptyPerson: PersonForm = { fullName: "", email: "", whatsapp: "" };
const emptyTerms: TermForm = { organ: "pengurus", position: "Anggota", positionOther: "", termStart: "", termEnd: "", termEndTouched: false, reason: "" };

export function OrganMembershipPage({ workspace, onLogout, onAuthorizationDenied, previewOverview }: Props) {
  const [overview, setOverview] = useState<OrganMembershipOverview | null>(previewOverview ?? null);
  const [loadError, setLoadError] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [person, setPerson] = useState<PersonForm>(emptyPerson);
  const [found, setFound] = useState<OrganLookupResult | null>(null);
  const [terms, setTerms] = useState<TermForm>(emptyTerms);
  const [selectedApps, setSelectedApps] = useState<string[] | null>(null);
  const [result, setResult] = useState<OrganOperationResult | null>(null);
  const [detail, setDetail] = useState<OrganMembershipDetail | null>(null);
  const [organFilter, setOrganFilter] = useState<Organ | "semua">("semua");
  const [stateFilter, setStateFilter] = useState<OrganMemberState | "semua">("semua");
  const addFlowRef = useRef<HTMLDivElement>(null);
  const { step: addStep, index: addIndex, goTo: goToAdd } = useWizardStep(ADD_STEPS, addFlowRef);
  // A member's detail opens as a pop-up, `?anggota=<membership id>` (sq-core-app-shell.md "Detail
  // views open as a pop-up"); a link or Back to that address opens the same member.
  const [memberParam, openMember, closeMember] = useDialogParam("anggota");
  // The member open right now, read by answers that arrive later (see answerStillWanted).
  const openMemberRef = useRef(memberParam);
  openMemberRef.current = memberParam;

  const adminFetch = useCallback(async <T,>(url: string, init?: RequestInit): Promise<T> => {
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
  }, [onAuthorizationDenied]);

  const load = useCallback(async () => {
    if (previewOverview) return;
    setLoadError(false);
    try {
      setOverview(await adminFetch<OrganMembershipOverview>("/api/admin/organ-memberships"));
    } catch {
      setLoadError(true);
    }
  }, [adminFetch, previewOverview]);

  useEffect(() => {
    void load();
  }, [load]);

  const applications = overview?.applications ?? [];
  const requiredApps = applications.filter((app) => app.required).map((app) => app.key);
  const appsToGrant = [...new Set([...requiredApps, ...(selectedApps ?? applications.map((app) => app.key))])];

  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    setMessage(null);
    try {
      await task();
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      setMessage(errors[code] ?? "Tindakan gagal dengan aman. Tidak ada perubahan yang dianggap selesai.");
    } finally {
      setBusy(false);
    }
  };

  const positionLabel = terms.position === OTHER_POSITION ? terms.positionOther.trim() : terms.position;
  const personReady = Boolean(person.fullName.trim() && person.email.trim());
  const foundUsable = found !== null && found.kind !== "blocked";
  const reviewReady = personReady && foundUsable && Boolean(terms.termStart && terms.termEnd && terms.reason.trim() && positionLabel);

  // UX-FLOW-001 rule 7: a later step opened without its data goes back to the first relevant step.
  useEffect(() => {
    if (addStep === "jabatan" && !foundUsable) goToAdd("orang", { replace: true });
    if (addStep === "periksa" && !reviewReady) goToAdd(foundUsable ? "jabatan" : "orang", { replace: true });
    if (addStep === "selesai" && !result) goToAdd("orang", { replace: true });
  }, [addStep, foundUsable, reviewReady, result, goToAdd]);

  const editPerson = (next: PersonForm) => {
    setPerson(next);
    // A different e-mail or number may be a different person: look again before going on.
    if (next.email !== person.email || next.whatsapp !== person.whatsapp) setFound(null);
  };

  const lookup = () => run(async () => {
    if (!personReady) throw new Error("INVALID_REQUEST");
    const answer = await adminFetch<OrganLookupResult>("/api/admin/organ-memberships/lookup", {
      method: "POST",
      body: JSON.stringify({ email: person.email.trim().toLowerCase(), whatsapp: person.whatsapp.trim() }),
    });
    setFound(answer);
    if (answer.kind !== "blocked") goToAdd("jabatan");
  });

  const toReview = () => {
    setMessage(null);
    if (!reviewReady) {
      setMessage(errors.INVALID_REQUEST ?? null);
      return;
    }
    goToAdd("periksa");
  };

  const startOver = () => {
    setPerson(emptyPerson);
    setFound(null);
    setTerms(emptyTerms);
    setSelectedApps(null);
    setResult(null);
    setMessage(null);
    goToAdd("orang");
  };

  const submit = () => run(async () => {
    if (!reviewReady || !found) throw new Error("INVALID_REQUEST");
    try {
      const response = await adminFetch<OrganOperationResult>("/api/admin/organ-memberships", {
        method: "POST",
        body: JSON.stringify({
          fullName: person.fullName.trim(),
          email: person.email.trim().toLowerCase(),
          whatsapp: person.whatsapp.trim(),
          organ: terms.organ,
          positionLabel,
          termStart: terms.termStart,
          termEnd: terms.termEnd,
          reason: terms.reason.trim(),
          applicationKeys: appsToGrant,
          expect: { kind: found.kind, subject: found.kind === "new" ? null : found.subject },
        }),
      });
      setResult(response);
      if (response.outcome === "succeeded") {
        // A saved person is cleared; a failed or partial save keeps the entries for "Periksa lalu simpan lagi".
        setPerson(emptyPerson);
        setFound(null);
        setTerms(emptyTerms);
        setSelectedApps(null);
      }
      // UX-FLOW-001 rule 6: the result replaces the review step, so Back never reopens a summary
      // that could be saved twice. ORGAN-IMPL-002 §3.4: it shows as a centred dialog.
      goToAdd("selesai", { replace: true });
      await load();
    } catch (error) {
      if (error instanceof Error && error.message === "ORGAN_LOOKUP_CHANGED") {
        setFound(null);
        goToAdd("orang");
      }
      throw error;
    }
  });

  const openDetail = (membership: OrganMemberView) => {
    setDetail(null);
    setMessage(null);
    openMember(membership.id);
  };

  /**
   * An action for one member: its answer and its refusal are dropped once another member's pop-up
   * is open, so they never show under someone else. With the pop-up closed a refusal still shows on
   * the page.
   */
  const runForMember = (membershipId: string) => (task: () => Promise<void>) => run(async () => {
    try { await task(); } catch (error) {
      if (answerStillWanted(membershipId, openMemberRef.current, true)) throw error;
    }
  });

  const overviewReady = overview !== null;
  useEffect(() => {
    if (!memberParam || !overviewReady || detail?.membership.id === memberParam) return;
    const requested = memberParam;
    setDetail(null);
    void runForMember(requested)(async () => {
      const next = await adminFetch<OrganMembershipDetail>(`/api/admin/organ-memberships/${encodeURIComponent(requested)}`);
      if (answerStillWanted(next.membership.id, openMemberRef.current)) setDetail(next);
    });
    // Load once each time a member's pop-up opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memberParam, overviewReady]);
  const shownDetail = memberParam && detail?.membership.id === memberParam ? detail : null;

  const members = useMemo(
    () => (overview?.members ?? []).filter((member) =>
      (organFilter === "semua" || member.organ === organFilter) && (stateFilter === "semua" || member.state === stateFilter)),
    [overview, organFilter, stateFilter],
  );

  return (
    <AppShell workspace={workspace} space="admin" active="admin-organ" breadcrumb={["Administrasi", "Organ Yayasan"]} onLogout={onLogout}>
      <h1 className="font-display text-2xl font-bold tracking-[-0.02em] text-brand-heading sm:text-3xl">Organ Yayasan</h1>
      <p className="mt-1 max-w-3xl text-sm leading-6 text-muted-foreground">
        Satu tempat untuk mencatat Pembina, Pengurus, dan Pengawas beserta masa jabatannya. Aplikasi lain mengikuti catatan di sini; peran tata kelola tetap diberikan oleh masing-masing aplikasi.
      </p>
      {loadError ? (
        <Panel className="mt-5 text-center">
          <p className="text-sm text-muted-foreground">Daftar Organ Yayasan belum dapat dimuat.</p>
          <button type="button" className={secondary} onClick={() => void load()}><RefreshCw className="h-4 w-4" /> Coba lagi</button>
        </Panel>
      ) : null}

      {overview ? (
        <>
          <TermReminder members={overview.members} />
          <div className="mt-5 grid gap-5 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
            <Panel>
              <h2 className="flex items-center gap-2 font-display text-lg font-bold text-brand-heading"><Landmark className="h-5 w-5" /> Daftar anggota</h2>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                <Field label="Organ">
                  <select className="sq-admin-input" value={organFilter} onChange={(event) => setOrganFilter(event.target.value as Organ | "semua")}>
                    <option value="semua">Semua organ</option>
                    <option value="pembina">Pembina</option>
                    <option value="pengurus">Pengurus</option>
                    <option value="pengawas">Pengawas</option>
                  </select>
                </Field>
                <Field label="Status">
                  <select className="sq-admin-input" value={stateFilter} onChange={(event) => setStateFilter(event.target.value as OrganMemberState | "semua")}>
                    <option value="semua">Semua status</option>
                    {(Object.keys(STATE_LABELS) as OrganMemberState[]).map((state) => <option key={state} value={state}>{STATE_LABELS[state]}</option>)}
                  </select>
                </Field>
              </div>
              {members.length === 0 ? (
                <p className="mt-3 text-sm text-muted-foreground">
                  {overview.members.length === 0 ? "Belum ada anggota organ yang tercatat." : "Tidak ada anggota dengan saringan ini."}
                </p>
              ) : (
                <ul className="mt-3 divide-y divide-border/70">
                  {members.map((member) => (
                    <li key={member.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <p className="truncate font-bold text-brand-heading">{member.displayName ?? "Akun SQ tidak dapat dimuat"}</p>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {organLabel(member.organ)}{member.positionLabel ? ` · ${member.positionLabel}` : ""} · {formatTerm(member)}
                        </p>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          <StateBadge member={member} />
                          <PathBadge path={member.provisioningPath} />
                        </div>
                      </div>
                      <button type="button" className={secondary} onClick={() => openDetail(member)}>
                        {member.state === "tautan_kedaluwarsa" ? <><Send className="h-4 w-4" /> Kirim ulang</> : "Kelola"}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>

            <Panel>
              <div ref={addFlowRef} className="scroll-mt-4">
                <h2 className="flex items-center gap-2 font-display text-lg font-bold text-brand-heading"><UserPlus className="h-5 w-5" /> Tambah anggota</h2>
                <WizardSteps steps={ADD_STEP_LABELS} current={Math.min(addIndex, ADD_STEP_LABELS.length - 1)} label="Langkah tambah anggota" />
              </div>
              {message && !memberParam ? <p className="sq-admin-message mt-4" role="status">{message}</p> : null}

              {addStep === "orang" || addStep === "selesai" ? (
                <>
                  <div className="mt-4 grid gap-3">
                    <Field label="Nama lengkap"><input className="sq-admin-input" value={person.fullName} onChange={(event) => editPerson({ ...person, fullName: event.target.value })} /></Field>
                    <Field label="Surel" helper="SQ Hub mencari sendiri apakah orang ini sudah punya Akun SQ. Bila belum, surel ini menjadi nama pengguna Akun SQ barunya.">
                      <input className="sq-admin-input" type="email" value={person.email} onChange={(event) => editPerson({ ...person, email: event.target.value })} />
                    </Field>
                    <Field label="Nomor WhatsApp" helper="Tautan aktivasi dikirim ke nomor ini. Kosongkan bila tidak ada; tautan lalu dikirim lewat surel.">
                      <input className="sq-admin-input" type="tel" inputMode="tel" value={person.whatsapp} onChange={(event) => editPerson({ ...person, whatsapp: event.target.value })} placeholder="0812…" />
                    </Field>
                  </div>
                  {found?.kind === "blocked" ? (
                    <div className="mt-4 rounded-xl border border-warning-ink/25 bg-warning-soft/60 p-3 text-sm leading-6 text-warning-ink" role="status">
                      <p>{found.message}</p>
                      {found.membershipId ? (
                        <button type="button" className={`${secondary} mt-2`} onClick={() => openMember(found.membershipId!)}>Buka keanggotaan itu</button>
                      ) : null}
                    </div>
                  ) : null}
                  <button type="button" className={primary} disabled={busy || !personReady || !overview.capabilities.addNewIdentity} onClick={() => void lookup()}>
                    Cari lalu lanjutkan <ArrowRight className="h-4 w-4" />
                  </button>
                  {!overview.capabilities.addNewIdentity ? <p className="sq-admin-helper">Pembuatan Akun SQ baru belum dinyalakan di server ini.</p> : null}
                </>
              ) : null}

              {addStep === "jabatan" && foundUsable && found ? (
                <>
                  <FoundPerson found={found} person={person} />
                  <TermFields terms={terms} onChange={setTerms} requireEnd />
                  {applications.length > 0 ? (
                    <fieldset className="mt-4">
                      <legend className="text-xs font-bold text-brand-heading">Akses aplikasi yang diberikan sekaligus</legend>
                      <div className="mt-2 space-y-1.5">
                        {applications.map((app) => (
                          <label key={app.key} className="flex min-h-11 items-center gap-2.5 rounded-xl border border-border px-3 text-sm">
                            <input
                              type="checkbox"
                              checked={appsToGrant.includes(app.key)}
                              disabled={app.required}
                              onChange={(event) => setSelectedApps(event.target.checked ? [...appsToGrant, app.key] : appsToGrant.filter((key) => key !== app.key))}
                            />
                            {app.name}{app.required ? <span className="text-xs text-muted-foreground">(wajib, pintu masuk anggota organ)</span> : null}
                          </label>
                        ))}
                      </div>
                      <p className="sq-admin-helper">Akses aplikasi hanya pintu masuk. Peran tata kelola tetap diberikan oleh aplikasi itu sendiri.</p>
                    </fieldset>
                  ) : null}
                  <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center">
                    <button type="button" className={`${primary} mt-0 justify-center`} disabled={busy} onClick={toReview}>
                      Lanjutkan <ArrowRight className="h-4 w-4" />
                    </button>
                    <button type="button" className={`${secondary} justify-center`} disabled={busy} onClick={() => goToAdd("orang")}>
                      <ArrowLeft className="h-4 w-4" /> Ganti orang
                    </button>
                  </div>
                </>
              ) : null}

              {addStep === "periksa" && reviewReady && found ? (
                <>
                  <dl className="mt-4 divide-y divide-border/70 rounded-xl border border-border text-sm">
                    <ReviewRow label="Orang" value={found.kind === "new" ? `${person.fullName.trim()} · ${person.email.trim().toLowerCase()}` : `${found.person.displayName} · ${found.person.username}`} />
                    <ReviewRow label="Akun SQ" value={accountPlan(found)} />
                    <ReviewRow label="WhatsApp" value={person.whatsapp.trim() ? `berakhiran ${digits(person.whatsapp).slice(-4)}` : "Tidak ada; tautan dikirim lewat surel"} />
                    <ReviewRow label="Organ" value={`${organLabel(terms.organ)} · ${positionLabel}`} />
                    <ReviewRow label="Masa jabatan" value={formatTerm({ termStart: terms.termStart, termEnd: terms.termEnd })} />
                    <ReviewRow label="Alasan" value={terms.reason.trim()} />
                    <ReviewRow label="Akses aplikasi" value={applications.filter((app) => appsToGrant.includes(app.key)).map((app) => app.name).join(", ") || "Tidak ada"} />
                  </dl>
                  <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center">
                    <button type="button" className={`${primary} mt-0 justify-center`} disabled={busy} onClick={() => void submit()}>
                      <UserPlus className="h-4 w-4" /> Simpan keanggotaan
                    </button>
                    <button type="button" className={`${secondary} justify-center`} disabled={busy} onClick={() => goToAdd("jabatan")}>
                      <ArrowLeft className="h-4 w-4" /> Ubah data
                    </button>
                  </div>
                </>
              ) : null}
            </Panel>
          </div>

          {addStep === "selesai" && result ? (
            <DetailDialog title={resultTitle(result)} onClose={startOver}>
              <OperationResult result={result} />
              <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center">
                {result.membership ? (
                  <button type="button" className={`${secondary} justify-center`} onClick={() => { const id = result.membership!.id; startOver(); openMember(id); }}>
                    Buka detail anggota
                  </button>
                ) : null}
                {result.outcome !== "succeeded" && !result.membership && reviewReady ? (
                  <button type="button" className={`${secondary} justify-center`} onClick={() => { setResult(null); goToAdd("periksa"); }}>
                    <ArrowLeft className="h-4 w-4" /> Periksa lalu simpan lagi
                  </button>
                ) : null}
                <button type="button" className={`${secondary} justify-center`} onClick={startOver}>
                  <UserPlus className="h-4 w-4" /> Tambah anggota lain
                </button>
              </div>
            </DetailDialog>
          ) : null}

          {memberParam ? (
            <DetailDialog title={shownDetail?.membership.displayName ?? "Keanggotaan organ"} wide onClose={closeMember}>
              {message ? <p className="sq-admin-message mb-4" role="status">{message}</p> : null}
              {shownDetail ? (
                <MembershipDetail
                  key={shownDetail.membership.id}
                  detail={shownDetail}
                  busy={busy}
                  run={runForMember(shownDetail.membership.id)}
                  adminFetch={adminFetch}
                  onChanged={async (next) => {
                    if (answerStillWanted(next.membership.id, openMemberRef.current)) setDetail(next);
                    await load();
                  }}
                  onMoved={(id, steps) => {
                    // Moving to another organ is a new membership (ORGAN-IMPL-002 §4): show that one.
                    openMember(id);
                    void load();
                    const failed = steps.filter((step) => step.status === "failed");
                    if (failed.length > 0) setMessage(`Pindah organ tersimpan, tetapi ada yang gagal: ${failed.map((step) => step.message).join(" ")}`);
                  }}
                  onDeleted={() => {
                    closeMember();
                    void load();
                    setMessage("Keanggotaan dihapus. Satu catatan audit tetap tersimpan.");
                  }}
                  canEndNewIdentity={overview.capabilities.endNewIdentity}
                />
              ) : !message ? (
                <p className="flex items-center gap-2 text-sm text-muted-foreground"><RefreshCw className="h-4 w-4 animate-spin" /> Memuat keanggotaan...</p>
              ) : null}
            </DetailDialog>
          ) : null}
        </>
      ) : null}
    </AppShell>
  );
}

/** ORGAN-IMPL-002 §3.2: who was found, before anything is saved. */
function FoundPerson({ found, person }: { found: OrganLookupResult; person: PersonForm }) {
  if (found.kind === "blocked") return null;
  return (
    <div className="mt-4 rounded-xl border border-brand-primary/30 bg-brand-primary-pale/45 p-3 text-sm leading-6">
      {found.kind === "staff" ? (
        <>
          <p className="font-bold text-brand-heading">Sudah punya Akun SQ sebagai pegawai</p>
          <p>{found.person.displayName} · {found.person.username}{found.person.email ? ` · ${found.person.email}` : ""}</p>
          <p className="text-xs text-muted-foreground">
            Tidak ada akun baru. {found.person.totpConfigured ? "Verifikasi dua langkahnya sudah aktif." : "Verifikasi dua langkah akan diwajibkan saat ia masuk berikutnya."}
          </p>
        </>
      ) : found.kind === "organ_account" ? (
        <>
          <p className="font-bold text-brand-heading">Akun SQ organ yang dulu sudah ada</p>
          <p>{found.person.displayName} · {found.person.username}</p>
          <p className="text-xs text-muted-foreground">
            Akun yang sama dipakai lagi{found.person.enabled ? "" : " dan diaktifkan kembali"}. {found.person.activated ? "Kata sandinya sudah ada, jadi tidak ada tautan aktivasi." : "Tautan aktivasi dikirim lagi."}
          </p>
        </>
      ) : (
        <>
          <p className="font-bold text-brand-heading">Belum punya Akun SQ</p>
          <p>{person.fullName.trim()} · {person.email.trim().toLowerCase()}</p>
          <p className="text-xs text-muted-foreground">
            Akun SQ baru dibuat dengan surel ini sebagai nama pengguna. Tautan aktivasi dikirim {person.whatsapp.trim() ? "lewat WhatsApp; bila WhatsApp gagal, lewat surel" : "lewat surel"}. Verifikasi dua langkah wajib saat masuk pertama.
          </p>
        </>
      )}
    </div>
  );
}

function accountPlan(found: Exclude<OrganLookupResult, { kind: "blocked" }>): string {
  if (found.kind === "staff") return "Akun SQ pegawai yang sudah ada";
  if (found.kind === "organ_account") return found.person.enabled ? "Akun SQ organ yang sudah ada" : "Akun SQ organ yang sudah ada, diaktifkan kembali";
  return "Akun SQ baru, aktivasi lewat WhatsApp atau surel";
}

export function MembershipDetail({
  detail,
  busy,
  run,
  adminFetch,
  onChanged,
  onMoved,
  onDeleted,
  canEndNewIdentity,
}: {
  detail: OrganMembershipDetail;
  busy: boolean;
  run: (task: () => Promise<void>) => Promise<void>;
  adminFetch: <T>(url: string, init?: RequestInit) => Promise<T>;
  onChanged: (next: OrganMembershipDetail) => Promise<void>;
  onMoved: (membershipId: string, steps: OrganOperationStep[]) => void;
  onDeleted: () => void;
  canEndNewIdentity: boolean;
}) {
  const membership = detail.membership;
  const presetPosition = POSITIONS.find((position) => position === membership.positionLabel);
  const [terms, setTerms] = useState<TermForm>({
    organ: membership.organ,
    position: presetPosition ?? (membership.positionLabel ? OTHER_POSITION : "Anggota"),
    positionOther: presetPosition ? "" : membership.positionLabel ?? "",
    termStart: membership.termStart,
    termEnd: membership.termEnd ?? "",
    termEndTouched: true,
    reason: "",
  });
  const [preview, setPreview] = useState<OrganMembershipEndPreview | null>(null);
  const [endReason, setEndReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [resendChannel, setResendChannel] = useState<"whatsapp" | "email">(membership.whatsapp ? "whatsapp" : "email");
  const [resendReason, setResendReason] = useState("");
  const [steps, setSteps] = useState<OrganOperationStep[]>([]);
  const [email, setEmail] = useState(membership.email ?? "");
  const [whatsapp, setWhatsapp] = useState("");
  const [removeWhatsapp, setRemoveWhatsapp] = useState(false);
  const initialApps = detail.governanceApplications.filter((app) => app.access === "active").map((app) => app.key);
  const [apps, setApps] = useState<string[]>(initialApps);
  const [deleteReason, setDeleteReason] = useState("");
  const [deleteConfirmed, setDeleteConfirmed] = useState(false);
  // UX-FLOW-001 inside a dialog: ending or deleting the membership is its own step that replaces
  // the detail and the edit form, kept in the dialog's state and reset when the dialog closes.
  const [view, setView] = useState<"detail" | "akhiri" | "hapus">("detail");
  const topRef = useRef<HTMLDivElement>(null);
  const showView = (next: "detail" | "akhiri" | "hapus") => {
    setView(next);
    topRef.current?.scrollIntoView({ block: "start" });
  };
  const active = membership.status === "active";
  const refresh = async () => onChanged(await adminFetch<OrganMembershipDetail>(`/api/admin/organ-memberships/${membership.id}`));
  const positionLabel = terms.position === OTHER_POSITION ? terms.positionOther.trim() : terms.position;

  const appsChanged = apps.length !== initialApps.length || apps.some((key) => !initialApps.includes(key));
  const change = () => run(async () => {
    if (!terms.reason.trim()) throw new Error("INVALID_REQUEST");
    const emailChanged = detail.contactsEditable && email.trim().toLowerCase() !== (membership.email ?? "").toLowerCase();
    const outcome = await adminFetch<{ membership: { id: string }; steps: OrganOperationStep[] }>(`/api/admin/organ-memberships/${membership.id}/change`, {
      method: "POST",
      body: JSON.stringify({
        organ: terms.organ,
        ...(positionLabel ? { positionLabel } : {}),
        termStart: terms.termStart,
        termEnd: terms.termEnd || null,
        reason: terms.reason.trim(),
        ...(emailChanged ? { email: email.trim() } : {}),
        ...(detail.contactsEditable && (whatsapp.trim() || removeWhatsapp) ? { whatsapp: removeWhatsapp ? "" : whatsapp.trim() } : {}),
        ...(appsChanged ? { applicationKeys: apps } : {}),
      }),
    });
    if (outcome.membership.id !== membership.id) {
      onMoved(outcome.membership.id, outcome.steps);
      return;
    }
    setSteps(outcome.steps);
    setWhatsapp("");
    setRemoveWhatsapp(false);
    await refresh();
  });

  const remove = () => run(async () => {
    if (!deleteReason.trim() || !deleteConfirmed) throw new Error("INVALID_REQUEST");
    await adminFetch(`/api/admin/organ-memberships/${membership.id}`, {
      method: "DELETE",
      body: JSON.stringify({ reason: deleteReason.trim(), confirm: true }),
    });
    onDeleted();
  });

  const loadPreview = () => run(async () => {
    setPreview(await adminFetch<OrganMembershipEndPreview>(`/api/admin/organ-memberships/${membership.id}/end-preview`));
    setEndReason("");
    setConfirmed(false);
    showView("akhiri");
  });

  const end = () => run(async () => {
    if (!endReason.trim() || !confirmed) throw new Error("INVALID_REQUEST");
    const outcome = await adminFetch<{ steps: OrganOperationStep[] }>(`/api/admin/organ-memberships/${membership.id}/end`, {
      method: "POST",
      body: JSON.stringify({ reason: endReason.trim(), confirm: true }),
    });
    setSteps(outcome.steps);
    await refresh();
    showView("detail");
  });

  const resend = () => run(async () => {
    if (!resendReason.trim()) throw new Error("INVALID_REQUEST");
    const outcome = await adminFetch<{ steps: OrganOperationStep[] }>(`/api/admin/organ-memberships/${membership.id}/resend-activation`, {
      method: "POST",
      body: JSON.stringify({ reason: resendReason.trim(), confirm: true, channel: resendChannel }),
    });
    setSteps(outcome.steps);
    setResendReason("");
    await refresh();
  });

  if (view === "akhiri" && preview && active) {
    const blocked = preview.path === "organ_identity" && !canEndNewIdentity;
    return (
      <div ref={topRef} className="scroll-mt-4">
        <h3 className="flex items-center gap-2 text-sm font-bold text-brand-heading"><UserMinus className="h-4 w-4" /> Akhiri keanggotaan</h3>
        <p className="mt-1 text-sm">{organLabel(membership.organ)}{membership.positionLabel ? ` · ${membership.positionLabel}` : ""} · {formatTerm(membership)}</p>
        <EndPreview preview={preview} disabled={blocked} />
        <Field label="Alasan"><textarea className="sq-admin-input mt-3" value={endReason} onChange={(event) => setEndReason(event.target.value)} /></Field>
        <label className="mt-2 flex items-center gap-2 text-sm"><input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} /> Saya sudah memeriksa langkah di atas.</label>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
          <button type="button" className={`${danger} mt-0 justify-center`} disabled={busy || !confirmed || !endReason.trim() || blocked} onClick={() => void end()}>Akhiri keanggotaan</button>
          <button type="button" className={`${secondary} justify-center`} disabled={busy} onClick={() => showView("detail")}><ArrowLeft className="h-4 w-4" /> Kembali</button>
        </div>
      </div>
    );
  }

  // The path the server decided, never the stored one: a Path B member may have become an employee.
  const deletePath = detail.deletion?.path ?? "existing_staff";
  if (view === "hapus" && detail.deletion?.allowed) {
    return (
      <div ref={topRef} className="scroll-mt-4">
        <h3 className="flex items-center gap-2 text-sm font-bold text-brand-heading"><Trash2 className="h-4 w-4" /> Hapus keanggotaan</h3>
        <p className="mt-1 text-sm">{organLabel(membership.organ)}{membership.positionLabel ? ` · ${membership.positionLabel}` : ""} · {formatTerm(membership)}</p>
        <div className="mt-3 rounded-xl border border-border bg-muted/40 p-3 text-sm leading-6">
          <p>Keanggotaan ini belum pernah dipakai, jadi boleh dihapus, misalnya karena salah ketik atau batal diundang.</p>
          <ol className="mt-1 list-decimal pl-5">
            <li>{deletePath === "organ_identity" ? "Cabut semua akses aplikasinya." : "Cabut akses Portal Organ. Akun SQ pegawai dan akses aplikasi lainnya tetap."}</li>
            {deletePath === "organ_identity" ? <li>Hapus Akun SQ yang dibuat untuknya, beserta tautan aktivasi dan nomornya.</li> : null}
            <li>Hapus keanggotaan. Hanya satu catatan audit yang tersisa, tanpa nama, surel, atau nomor.</li>
          </ol>
        </div>
        <Field label="Alasan"><textarea className="sq-admin-input mt-3" value={deleteReason} onChange={(event) => setDeleteReason(event.target.value)} placeholder="Contoh: salah ketik surel" /></Field>
        <label className="mt-2 flex items-center gap-2 text-sm"><input type="checkbox" checked={deleteConfirmed} onChange={(event) => setDeleteConfirmed(event.target.checked)} /> Saya paham penghapusan tidak bisa dibatalkan.</label>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
          <button type="button" className={`${danger} mt-0 justify-center`} disabled={busy || !deleteConfirmed || !deleteReason.trim()} onClick={() => void remove()}>Hapus keanggotaan</button>
          <button type="button" className={`${secondary} justify-center`} disabled={busy} onClick={() => showView("detail")}><ArrowLeft className="h-4 w-4" /> Kembali</button>
        </div>
      </div>
    );
  }

  return (
    <div ref={topRef} className="scroll-mt-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <p className="text-xs text-muted-foreground">{membership.username ?? ""}{membership.email ? ` · ${membership.email}` : ""}</p>
          <p className="mt-1 text-sm">{organLabel(membership.organ)}{membership.positionLabel ? ` · ${membership.positionLabel}` : ""} · {formatTerm(membership)}</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            <StateBadge member={membership} />
            <PathBadge path={membership.provisioningPath} />
          </div>
          {membership.whatsapp ? (
            <p className="mt-1 text-xs text-muted-foreground">WhatsApp berakhiran {membership.whatsapp.hint} · {membership.whatsapp.verified ? "terverifikasi" : "belum terverifikasi"}</p>
          ) : null}
        </div>
        <span className={detail.security.totpConfigured ? "rounded-full bg-success-soft px-2.5 py-1 text-[11px] font-bold text-success-ink" : "rounded-full bg-warning-soft px-2.5 py-1 text-[11px] font-bold text-warning-ink"}>
          {detail.security.totpConfigured ? "Verifikasi dua langkah aktif" : "Verifikasi dua langkah belum aktif"}
        </span>
      </div>

      {active && membership.activation?.pending ? (
        <section className="mt-5 rounded-xl border border-border p-3">
          <h3 className="text-sm font-bold text-brand-heading">Aktivasi Akun SQ</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            {membership.activation.live && membership.activation.expiresAt
              ? `Tautan ${membership.activation.channel === "whatsapp" ? "WhatsApp" : "surel"} masih berlaku sampai ${formatDateTime(membership.activation.expiresAt)}. Mengirim ulang mematikan tautan itu.`
              : "Belum ada tautan yang masih berlaku. Kirim ulang agar orang ini bisa membuat kata sandi."}
          </p>
          <DeliveryLines delivery={membership.activation.delivery ?? null} expiresAt={membership.activation.live ? membership.activation.expiresAt : null} />
          <fieldset className="mt-3">
            <legend className="text-xs font-bold text-brand-heading">Kirim lewat</legend>
            <div className="mt-1.5 flex flex-wrap gap-3 text-sm">
              <label className="flex items-center gap-2"><input type="radio" name="resend-channel" checked={resendChannel === "whatsapp"} disabled={!membership.whatsapp} onChange={() => setResendChannel("whatsapp")} /> WhatsApp{membership.whatsapp ? ` (…${membership.whatsapp.hint})` : " (nomor belum ada)"}</label>
              <label className="flex items-center gap-2"><input type="radio" name="resend-channel" checked={resendChannel === "email"} onChange={() => setResendChannel("email")} /> Surel</label>
            </div>
          </fieldset>
          <Field label="Alasan"><input className="sq-admin-input" value={resendReason} onChange={(event) => setResendReason(event.target.value)} placeholder="Contoh: tautan pertama kedaluwarsa" /></Field>
          <button type="button" className={`${secondary} mt-3`} disabled={busy || !resendReason.trim()} onClick={() => void resend()}><Send className="h-4 w-4" /> Kirim ulang tautan aktivasi</button>
        </section>
      ) : null}

      <h3 className="mt-5 text-sm font-bold text-brand-heading">Akses aplikasi</h3>
      <ul className="mt-2 divide-y divide-border/70 rounded-xl border border-border">
        <li className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
          <span className="font-semibold">Portal Organ Yayasan</span>
          <span className="text-xs text-muted-foreground">Akses aplikasi: {accessLabel(detail.organAccess)}</span>
        </li>
        {detail.governanceApplications.map((app) => (
          <li key={app.key} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
            <span className="font-semibold">{app.name}</span>
            <span className="text-xs text-muted-foreground">
              Akses aplikasi: {accessLabel(app.access)}
              {app.summary ? ` · Ringkasan terakhir: ${summaryLabel(app.summary.outcome)}` : " · Ringkasan: belum pernah dibuka"}
            </span>
          </li>
        ))}
      </ul>
      <p className="sq-admin-helper">Kartu sebuah aplikasi baru tampil setelah aplikasi itu memberi peran tata kelola, misalnya peran Yayasan di HCIS. SQ Hub tidak membuat atau mengubah peran tersebut.</p>

      {active ? (
        <div className="mt-5 grid gap-5 lg:grid-cols-2">
          <div>
            <h3 className="text-sm font-bold text-brand-heading">Ubah keanggotaan</h3>
            <p className="sq-admin-helper">Pindah organ mengakhiri keanggotaan lama dan membuat yang baru, supaya riwayatnya tetap utuh.</p>
            {detail.contactsEditable ? (
              <>
                <Field label="Surel" helper="Juga nama pengguna Akun SQ-nya. Surel baru perlu diverifikasi saat masuk berikutnya.">
                  <input className="sq-admin-input" type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
                </Field>
                <Field label="Nomor WhatsApp baru" helper={membership.whatsapp ? `Sekarang berakhiran ${membership.whatsapp.hint}. Kosongkan bila tidak berubah.` : "Kosongkan bila tidak ada."}>
                  <input className="sq-admin-input" type="tel" value={whatsapp} placeholder="0812…" disabled={removeWhatsapp} onChange={(event) => setWhatsapp(event.target.value)} />
                </Field>
                {membership.whatsapp ? (
                  <label className="mt-1.5 flex items-center gap-2 text-sm"><input type="checkbox" checked={removeWhatsapp} onChange={(event) => setRemoveWhatsapp(event.target.checked)} /> Hapus nomor WhatsApp</label>
                ) : null}
              </>
            ) : null}
            <TermFields terms={terms} onChange={setTerms} />
            {detail.governanceApplications.length > 0 ? (
              <fieldset className="mt-3">
                <legend className="text-xs font-bold text-brand-heading">Akses aplikasi tata kelola</legend>
                <div className="mt-1.5 space-y-1.5 text-sm">
                  {detail.governanceApplications.map((app) => (
                    <label key={app.key} className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={apps.includes(app.key)}
                        onChange={(event) => setApps(event.target.checked ? [...apps, app.key] : apps.filter((key) => key !== app.key))}
                      /> {app.name}
                    </label>
                  ))}
                </div>
              </fieldset>
            ) : null}
            <button type="button" className={primary} disabled={busy} onClick={() => void change()}>Simpan perubahan</button>
          </div>
          <div>
            <h3 className="flex items-center gap-2 text-sm font-bold text-brand-heading"><UserMinus className="h-4 w-4" /> Akhiri keanggotaan</h3>
            <button type="button" className={`${secondary} mt-3`} disabled={busy} onClick={() => void loadPreview()}>Lihat langkah yang akan dijalankan</button>
            <h3 className="mt-5 flex items-center gap-2 text-sm font-bold text-brand-heading"><Trash2 className="h-4 w-4" /> Hapus keanggotaan</h3>
            {detail.deletion?.allowed ? (
              <button type="button" className={`${secondary} mt-3`} disabled={busy} onClick={() => { setDeleteReason(""); setDeleteConfirmed(false); showView("hapus"); }}>Hapus karena salah ketik atau batal</button>
            ) : (
              <p className="sq-admin-helper">{deleteBlockedText(detail.deletion?.reason ?? "UNKNOWN")}</p>
            )}
          </div>
        </div>
      ) : (
        <p className="mt-4 text-sm text-muted-foreground">Keanggotaan ini sudah berakhir{membership.endedAt ? ` pada ${formatDate(membership.endedAt.slice(0, 10))}` : ""}.</p>
      )}
      {steps.length > 0 ? <StepList steps={steps} /> : null}
    </div>
  );
}

function EndPreview({ preview, disabled }: { preview: OrganMembershipEndPreview; disabled: boolean }) {
  return (
    <div className="mt-3 rounded-xl border border-border bg-muted/40 p-3 text-sm leading-6">
      {preview.path === "existing_staff" ? (
        <p>Keanggotaan organ diakhiri dan akses Portal Organ dicabut. Akun SQ dan akses aplikasi lainnya tetap, karena orang ini masih pegawai.</p>
      ) : (
        <ol className="list-decimal pl-5">
          <li>Akhiri keanggotaan organ.</li>
          <li>Cabut akses aplikasi: {preview.offboarding?.activeApplications.map((app) => app.name).join(", ") || "tidak ada yang aktif"}.</li>
          {preview.offboarding?.platformAdministrator ? <li>Cabut keanggotaan Platform Administrator.</li> : null}
          <li>Nonaktifkan Akun SQ{preview.offboarding?.globalIdentityEnabled === false ? " (sudah nonaktif)" : ""}.</li>
        </ol>
      )}
      {preview.domainRoleReminders.length > 0 ? (
        <p className="mt-2 text-warning-ink">Minta aplikasi berikut mencabut peran tata kelolanya: {preview.domainRoleReminders.map((app) => app.name).join(", ")}.</p>
      ) : null}
      {disabled ? <p className="mt-2 text-warning-ink">Penonaktifan Akun SQ belum diaktifkan di lingkungan ini.</p> : null}
    </div>
  );
}

/** ORGAN-IMPL-002 §7: the 30- and 7-day reminders, from the list already on the page. */
export function TermReminder({ members }: { members: Array<{ status: string; daysLeft: number | null }> }) {
  const active = members.filter((member) => member.status === "active" && member.daysLeft !== null && member.daysLeft >= 0);
  const within30 = active.filter((member) => member.daysLeft! <= 30).length;
  const within7 = active.filter((member) => member.daysLeft! <= 7).length;
  if (within30 === 0) return null;
  return (
    <p className="sq-admin-message mt-5" role="status">
      {within7 > 0 ? `${within7} anggota masa jabatannya habis dalam 7 hari. ` : ""}
      {within30} anggota masa jabatannya habis dalam 30 hari. Perpanjang lewat Kelola bila SK baru sudah terbit. Bila tidak, sesudah hari terakhirnya keanggotaan diakhiri otomatis seperti tombol Akhiri: akses Portal Organ dicabut, dan akun yang dibuat khusus untuk organ ikut dinonaktifkan.
    </p>
  );
}

function deleteBlockedText(reason: "ACTIVATED" | "USED" | "HISTORY" | "UNKNOWN" | null): string {
  if (reason === "HISTORY") return "Tidak bisa dihapus: keanggotaan ini punya riwayat (sudah berakhir atau pindah organ). Akhiri saja; riwayatnya tetap tersimpan.";
  if (reason === "ACTIVATED") return "Tidak bisa dihapus: Akun SQ-nya sudah diaktifkan. Akhiri saja; riwayatnya tetap tersimpan.";
  if (reason === "USED") return "Tidak bisa dihapus: orang ini sudah pernah membuka Portal Organ. Akhiri saja; riwayatnya tetap tersimpan.";
  return "Tidak bisa dihapus karena pemakaiannya belum bisa dipastikan. Akhiri saja.";
}

function resultTitle(result: OrganOperationResult): string {
  if (result.outcome === "succeeded") return "Anggota organ ditambahkan";
  if (result.outcome === "failed") return "Belum ada yang dibuat";
  return "Sebagian langkah gagal";
}

function OperationResult({ result }: { result: OrganOperationResult }) {
  return (
    <div>
      {result.outcome === "partial_failure" ? (
        <p className="text-sm text-muted-foreground">
          {result.membership
            ? "Keanggotaan sudah tercatat. Langkah yang gagal tidak diulang dari formulir ini: kirim ulang aktivasi dari detail anggota, dan beri akses aplikasi yang gagal lewat Akses aplikasi di Admin SQ."
            : "Periksa lalu simpan lagi; langkah yang sudah selesai tidak diulang."}
        </p>
      ) : null}
      <StepList steps={result.steps} />
      {result.domainRoleReminders.length > 0 ? (
        <p className="sq-admin-message mt-3">
          Orang ini masih perlu peran tata kelola di: {result.domainRoleReminders.map((app) => app.name).join(", ")}. Kartu aplikasi tersebut baru tampil setelah peran diberikan di aplikasinya.
        </p>
      ) : null}
    </div>
  );
}

function StepList({ steps }: { steps: OrganOperationStep[] }) {
  return (
    <ul className="mt-2 space-y-1.5">
      {steps.map((step, index) => (
        <li key={`${step.step}-${step.target}-${index}`} className="flex items-start gap-2 text-sm">
          <span className={step.status === "failed" ? "mt-0.5 rounded-full bg-danger-soft px-2 py-0.5 text-[10px] font-bold text-danger-ink" : step.status === "succeeded" ? "mt-0.5 rounded-full bg-success-soft px-2 py-0.5 text-[10px] font-bold text-success-ink" : "mt-0.5 rounded-full bg-muted px-2 py-0.5 text-[10px] font-bold text-muted-foreground"}>
            {step.status === "failed" ? "Gagal" : step.status === "succeeded" ? "Berhasil" : "Tetap"}
          </span>
          <span>{step.message}{step.step === "application_access" ? ` (${step.target})` : ""}</span>
        </li>
      ))}
    </ul>
  );
}

function TermFields({ terms, onChange, requireEnd = false }: { terms: TermForm; onChange: (next: TermForm) => void; requireEnd?: boolean }) {
  return (
    <div className="mt-4 grid gap-3 sm:grid-cols-2">
      <Field label="Organ">
        <select className="sq-admin-input" value={terms.organ} onChange={(event) => onChange({ ...terms, organ: event.target.value as Organ })}>
          <option value="pembina">Pembina</option>
          <option value="pengurus">Pengurus</option>
          <option value="pengawas">Pengawas</option>
        </select>
      </Field>
      <Field label="Jabatan">
        <select className="sq-admin-input" value={terms.position} onChange={(event) => onChange({ ...terms, position: event.target.value })}>
          {POSITIONS.map((position) => <option key={position} value={position}>{position}</option>)}
          <option value={OTHER_POSITION}>Lainnya…</option>
        </select>
      </Field>
      {terms.position === OTHER_POSITION ? (
        <div className="sm:col-span-2">
          <Field label="Nama jabatan"><input className="sq-admin-input" value={terms.positionOther} onChange={(event) => onChange({ ...terms, positionOther: event.target.value })} placeholder="Contoh: Wakil Ketua" /></Field>
        </div>
      ) : null}
      <Field label="Mulai menjabat">
        <input
          className="sq-admin-input"
          type="date"
          value={terms.termStart}
          onChange={(event) => {
            const termStart = event.target.value;
            onChange({ ...terms, termStart, termEnd: terms.termEndTouched ? terms.termEnd : defaultTermEnd(termStart) });
          }}
        />
      </Field>
      <Field
        label={requireEnd ? "Akhir masa jabatan" : "Akhir masa jabatan (kosongkan bila tidak ditentukan)"}
        helper={requireEnd
          ? "Hari terakhir menjabat. Terisi 5 tahun dari tanggal mulai; ubah bila SK menyebut lain. Sesudah hari itu keanggotaan diakhiri otomatis, sama seperti tombol Akhiri."
          : "Hari terakhir menjabat. Sesudah hari itu keanggotaan diakhiri otomatis, sama seperti tombol Akhiri."}
      >
        <input className="sq-admin-input" type="date" value={terms.termEnd} onChange={(event) => onChange({ ...terms, termEnd: event.target.value, termEndTouched: true })} />
      </Field>
      <div className="sm:col-span-2">
        <Field label="Alasan" helper="Wajib diisi, misalnya nomor SK. Tercatat di audit platform."><textarea className="sq-admin-input" value={terms.reason} onChange={(event) => onChange({ ...terms, reason: event.target.value })} /></Field>
      </div>
    </div>
  );
}

/** ORGAN-IMPL-002 §3.1 (DRAFT): five years, the day before the same date. */
export function defaultTermEnd(termStart: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(termStart);
  if (!match) return "";
  const date = new Date(Date.UTC(Number(match[1]) + 5, Number(match[2]) - 1, Number(match[3])));
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

function ReviewRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid gap-0.5 p-3 sm:grid-cols-[9rem_minmax(0,1fr)] sm:gap-3">
      <dt className="text-xs font-bold text-muted-foreground">{label}</dt>
      <dd className="break-words text-foreground">{value}</dd>
    </div>
  );
}

function StateBadge({ member }: { member: OrganMemberView }) {
  const suffix = member.state === "segera_habis" && member.daysLeft !== null
    ? member.daysLeft <= 0 ? " · hari ini" : ` · ${member.daysLeft} hari lagi`
    : "";
  return (
    <span className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold ${STATE_TONES[member.state]}`}>
      {STATE_LABELS[member.state]}{suffix}
    </span>
  );
}

function PathBadge({ path }: { path: OrganMemberView["provisioningPath"] }) {
  return (
    <span className="inline-flex rounded-full bg-muted px-2 py-0.5 text-[10px] font-bold text-muted-foreground">
      {path === "existing_staff" ? "Pegawai dengan Akun SQ" : "Akun SQ khusus organ"}
    </span>
  );
}

function Panel({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-2xl border border-border/70 bg-surface-raised p-4 shadow-[var(--shadow-soft)] sm:p-5 ${className}`}>{children}</section>;
}

function Field({ label, helper, children }: { label: string; helper?: string; children: ReactNode }) {
  return <label className="block"><span className="mb-1.5 block text-xs font-bold text-brand-heading">{label}</span>{children}{helper ? <span className="sq-admin-helper block">{helper}</span> : null}</label>;
}

const SUMMARY_LABELS = {
  ready: "tampil",
  forbidden: "ditolak aplikasi (peran tata kelola belum ada)",
  not_found: "endpoint belum dipasang",
  dropped: "ditolak SQ Hub (tidak sesuai kontrak)",
  failed: "gagal dimuat",
} as const;

function summaryLabel(outcome: keyof typeof SUMMARY_LABELS) {
  return SUMMARY_LABELS[outcome];
}

function accessLabel(access: "active" | "revoked" | "none") {
  return access === "active" ? "aktif" : access === "revoked" ? "dicabut" : "belum diberi";
}

function digits(value: string) {
  return value.replace(/\D/g, "");
}

function formatTerm(membership: { termStart: string; termEnd: string | null }) {
  return membership.termEnd ? `${formatDate(membership.termStart)} – ${formatDate(membership.termEnd)}` : `sejak ${formatDate(membership.termStart)}`;
}

function formatDate(value: string | null) {
  if (!value) return "";
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat("id-ID", { dateStyle: "medium" }).format(date);
}

/** Kirim SQ's error codes, in the words an administrator reads. */
const WHATSAPP_REASON: Record<string, string> = {
  expired: "tidak sempat berangkat sebelum tautannya habis",
  not_handed_over: "Kirim SQ tidak menerimanya",
};

/**
 * ORGAN-IMPL-002 §2: the real outcome of the last activation message on each channel, so an
 * administrator never reads "terkirim" for a message still waiting for 06.00 or refused.
 */
export function deliveryLines(delivery: OrganActivationDelivery | null, expiresAt: string | null): string[] {
  const lines: string[] = [];
  const wa = delivery?.whatsapp;
  if (wa) {
    const when = formatDateTime(wa.at);
    if (wa.state === "ditahan" && wa.heldUntil) {
      lines.push(`WhatsApp belum berangkat: ditahan sampai ${formatDateTime(wa.heldUntil)} karena di luar jam kirim (06.00–21.00 WIB).${expiresAt ? ` Tautannya habis ${formatDateTime(expiresAt)}; bila perlu lebih cepat, kirim ulang lewat surel.` : ""}`);
    } else if (wa.state === "antre") lines.push("WhatsApp masih dalam antrean Kirim SQ, belum berangkat.");
    else if (wa.state === "diserahkan") lines.push(`WhatsApp sudah diserahkan ke WhatsApp (${when}); belum ada tanda sampai.`);
    else if (wa.state === "terkirim") lines.push(`WhatsApp sampai di HP penerima (${when}); belum dibaca.`);
    else if (wa.state === "dibaca") lines.push(`WhatsApp sudah dibaca (${when}).`);
    else if (wa.state === "diganti") lines.push("Tautan di pesan WhatsApp terakhir sudah diganti tautan yang lebih baru; bila pesan itu masih menyusul, tautannya tidak berlaku lagi.");
    else if (wa.state === "gagal") lines.push(`WhatsApp gagal: ${WHATSAPP_REASON[wa.reason ?? ""] ?? wa.reason ?? "sebab tidak tercatat"} (${when}). Kirim ulang lewat surel.`);
    else lines.push(`WhatsApp dibatalkan (${when}).`);
  }
  const mail = delivery?.email;
  if (mail) {
    const when = formatDateTime(mail.at);
    if (mail.status === "sent") lines.push(`Surel diterima server surel (${when})${mail.sentCopy === "saved" ? "; salinannya ada di folder Sent" : ""}. Sampai di kotak masuk atau tidak, tidak terlihat dari sini.`);
    else if (mail.status === "handed_to_keycloak") lines.push(`Surel diserahkan ke Akun SQ (${when}); jawaban server surel tidak terlihat dari sini.`);
    else if (mail.status === "rejected") lines.push(`Surel ditolak server surel (${when})${mail.reason ? `: ${mail.reason}` : ""}. Periksa alamatnya, lalu kirim ulang.`);
    else lines.push(`Surel gagal dikirim (${when})${mail.reason ? `: ${mail.reason}` : ""}; server surel tidak menjawab atau sambungannya putus. Kirim ulang beberapa saat lagi.`);
  }
  return lines;
}

function DeliveryLines({ delivery, expiresAt }: { delivery: OrganActivationDelivery | null; expiresAt: string | null }) {
  const lines = deliveryLines(delivery, expiresAt);
  if (lines.length === 0) return null;
  return (
    <ul className="mt-2 space-y-1 text-sm text-muted-foreground" aria-label="Hasil kiriman">
      {lines.map((line) => <li key={line}>{line}</li>)}
    </ul>
  );
}

function formatDateTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" }).format(date);
}

const primary = "mt-4 inline-flex min-h-11 items-center gap-2 rounded-xl bg-brand-primary px-4 py-2.5 text-sm font-bold text-brand-foreground shadow-[var(--shadow-button)] disabled:cursor-not-allowed disabled:opacity-50";
const secondary = "inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl border border-border bg-surface-raised px-3 py-2 text-sm font-bold text-brand-primary-deep disabled:opacity-50";
const danger = "mt-3 inline-flex min-h-11 items-center gap-2 rounded-xl border border-destructive/30 bg-danger-soft px-4 py-2.5 text-sm font-bold text-destructive disabled:cursor-not-allowed disabled:opacity-50";
