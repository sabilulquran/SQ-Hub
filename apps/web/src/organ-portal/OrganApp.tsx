import { ArrowUpRight, LoaderCircle, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";

import { organBadge } from "@/organ";
import { ApplicationPage } from "@/organ-portal/ApplicationPage";
import { findApplication, findReport } from "@/organ-portal/catalog";
import { collectDecisions, type DecisionRow } from "@/organ-portal/decisions";
import { DecisionsInbox } from "@/organ-portal/DecisionsInbox";
import { EmployeeList } from "@/organ-portal/EmployeeList";
import { formatToday } from "@/organ-portal/format";
import { OrganShell } from "@/organ-portal/OrganShell";
import { OverviewPage } from "@/organ-portal/OverviewPage";
import { withheldText } from "@/organ-portal/PanelView";
import { ReportPage } from "@/organ-portal/ReportPage";
import { resolveOrganRoute, type OrganRoute } from "@/organ-portal/routes";
import { findSection } from "@/organ-portal/sections";
import { SectionPage } from "@/organ-portal/SectionPage";
import type { GovernanceCard, GovernanceSnapshot, Organ } from "@/types";
import { goToSignIn, refusalCode, signInPath, stepUpPath } from "@/gate";

interface OrganSession {
  user: { displayName: string };
  membership: { organ: Organ; positionLabel?: string };
  /** R2: present once the portal can take the decision itself (ORGAN-IMPL-001 §4.2). */
  capabilities?: { decisions?: boolean };
}

export type OrganViewState =
  | { status: "loading" }
  | { status: "refused"; code: string }
  | { status: "error" }
  | { status: "ready"; session: OrganSession; snapshot: GovernanceSnapshot | null };

type ReadyCard = Extract<GovernanceCard, { state: "ready" }>;
type FailedCard = Extract<GovernanceCard, { state: "failed" }>;
type WithheldCard = Extract<GovernanceCard, { state: "withheld" }>;

/** ORGAN-IMPL-003: application key → why it reports nothing to this member. */
function withheldMap(cards: GovernanceCard[]): Record<string, "no_access" | "refused"> {
  return Object.fromEntries(
    cards.filter((card): card is WithheldCard => card.state === "withheld").map((card) => [card.applicationKey, card.reason]),
  );
}

function startupRefusal(): string | null {
  return new URLSearchParams(window.location.search).get("authError");
}

/** Portal Organ Yayasan on `organ.sabilulquran.or.id` (ORGAN-IMPL-001). */
export function OrganApp() {
  const route = resolveOrganRoute(window.location.pathname);
  const [state, setState] = useState<OrganViewState>(() => {
    const refusal = startupRefusal();
    return refusal ? { status: "refused", code: refusal } : { status: "loading" };
  });
  const [retrying, setRetrying] = useState<string[]>([]);

  const load = useCallback(async () => {
    setState({ status: "loading" });
    try {
      const response = await fetch("/api/organ/session", { credentials: "same-origin", headers: { Accept: "application/json" } });
      if (response.status === 401) {
        // HUB-IMPL-025 §4.4: the silent check for GERBANG_PERLU_DIPERIKSA, the ordinary start otherwise.
        goToSignIn(await refusalCode(response));
        return;
      }
      if (response.status === 403) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        setState({ status: "refused", code: body.error ?? "organ_access_denied" });
        return;
      }
      if (!response.ok) throw new Error(String(response.status));
      const session = (await response.json()) as OrganSession;
      setState({ status: "ready", session, snapshot: null });
      const summaries = await fetch("/api/organ/summaries", { credentials: "same-origin", headers: { Accept: "application/json" } });
      if (summaries.status === 401 || summaries.status === 428) {
        // HUB-IMPL-025 §4.4: the silent check for GERBANG_PERLU_DIPERIKSA, the ordinary start otherwise.
        goToSignIn(summaries.status === 401 ? await refusalCode(summaries) : null);
        return;
      }
      if (summaries.status === 403) {
        const body = (await summaries.json().catch(() => ({}))) as { error?: string };
        setState({ status: "refused", code: body.error ?? "organ_access_denied" });
        return;
      }
      if (!summaries.ok) throw new Error(String(summaries.status));
      setState({ status: "ready", session, snapshot: (await summaries.json()) as GovernanceSnapshot });
    } catch {
      setState({ status: "error" });
    }
  }, []);

  useEffect(() => {
    document.title = "Portal Organ Yayasan · Sabilul Qur'an";
    if (state.status === "loading") void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const retryCard = useCallback(async (applicationKey: string) => {
    setRetrying((current) => [...current, applicationKey]);
    try {
      const response = await fetch(`/api/organ/summaries/${encodeURIComponent(applicationKey)}`, {
        credentials: "same-origin",
        headers: { Accept: "application/json" },
      });
      if (!response.ok) return;
      const body = (await response.json()) as { card: GovernanceCard | null };
      setState((current) => {
        if (current.status !== "ready" || !current.snapshot) return current;
        const cards = body.card
          ? current.snapshot.cards.map((card) => (card.applicationKey === applicationKey ? body.card! : card))
          : current.snapshot.cards.filter((card) => card.applicationKey !== applicationKey);
        return { ...current, snapshot: { ...current.snapshot, cards } };
      });
    } finally {
      setRetrying((current) => current.filter((key) => key !== applicationKey));
    }
  }, []);

  const logout = useCallback(async () => {
    const response = await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin", headers: { Accept: "application/json" } });
    const body = (await response.json().catch(() => ({}))) as { logoutUrl?: string | null };
    window.location.assign(body.logoutUrl ?? "/");
  }, []);

  return (
    <OrganAppView
      route={route}
      state={state}
      retrying={retrying}
      onRetryCard={retryCard}
      onReload={load}
      onLogout={logout}
      detail={(applicationKey) => <EmployeeList applicationKey={applicationKey} />}
    />
  );
}

export function OrganAppView({
  route,
  state,
  retrying = [],
  onRetryCard,
  onReload,
  onLogout,
  detail,
  now,
}: {
  route: OrganRoute;
  state: OrganViewState;
  retrying?: string[];
  onRetryCard?: (applicationKey: string) => void;
  onReload?: () => void;
  onLogout?: () => void | Promise<void>;
  /** Extra content under an application's Rincian, such as the HCIS employee list. */
  detail?: (applicationKey: string) => ReactNode;
  now?: Date;
}) {
  const ready = state.status === "ready" ? state : null;
  return (
    <OrganShell route={route} displayName={ready?.session.user.displayName} onLogout={ready ? onLogout : undefined}>
      {state.status === "loading" || (ready && !ready.snapshot) ? <Pending text="Memuat ringkasan dari setiap aplikasi" /> : null}
      {state.status === "error" ? (
        <Notice title="Portal belum dapat dimuat" body="Coba lagi beberapa saat" action={onReload ? { label: "Coba lagi", onClick: onReload } : undefined} />
      ) : null}
      {state.status === "refused" ? <Refusal code={state.code} /> : null}
      {ready?.snapshot && route.name === "ringkasan" ? (
        <Overview session={ready.session} snapshot={ready.snapshot} retrying={retrying} onRetryCard={onRetryCard} now={now} />
      ) : null}
      {ready?.snapshot && route.name === "keputusan" ? (
        <DecisionsPage
          rows={collectDecisions(ready.snapshot.cards)}
          deciding={ready.session.capabilities?.decisions === true}
        />
      ) : null}
      {ready?.snapshot && route.name === "bagian" ? (
        <SectionRoute sectionKey={route.sectionKey} snapshot={ready.snapshot} />
      ) : null}
      {ready?.snapshot && route.name === "aplikasi" ? (
        <ApplicationRoute card={ready.snapshot.cards.find((card) => card.applicationKey === route.applicationKey)} applicationKey={route.applicationKey} detail={detail} />
      ) : null}
      {ready?.snapshot && route.name === "laporan" ? (
        <ReportRoute applicationKey={route.applicationKey} reportSlug={route.reportSlug} />
      ) : null}
      {route.name === "not-found" && state.status !== "refused" ? (
        <Notice title="Halaman tidak ditemukan" body="Alamat ini tidak ada di Portal Organ" action={{ label: "Ke Ringkasan", onClick: () => window.location.assign("/") }} />
      ) : null}
    </OrganShell>
  );
}

function Overview({
  session,
  snapshot,
  retrying,
  onRetryCard,
  now,
}: {
  session: OrganSession;
  snapshot: GovernanceSnapshot;
  retrying: string[];
  onRetryCard?: ((applicationKey: string) => void) | undefined;
  now?: Date | undefined;
}) {
  const ready = snapshot.cards.filter((card): card is ReadyCard => card.state === "ready");
  const failed = snapshot.cards.filter((card): card is FailedCard => card.state === "failed");
  const withheld = snapshot.cards.filter((card): card is WithheldCard => card.state === "withheld");
  const decisions = collectDecisions(snapshot.cards);
  const role = `${organBadge(session.membership.organ)}${session.membership.positionLabel ? `, ${session.membership.positionLabel}` : ""}`;
  return (
    <>
      <header>
        <p className="text-sm text-muted-foreground">Assalamu&apos;alaikum, {session.user.displayName} · {role}</p>
        <h1 className="mt-2 text-[28px] font-semibold leading-tight tracking-[-0.01em] text-brand-heading sm:text-[32px]">Ringkasan Yayasan</h1>
        <p className="mt-1 text-sm text-muted-foreground">{formatToday(now)}</p>
      </header>

      {decisions.length > 0 ? <DecisionsPanel rows={decisions} /> : null}

      {failed.length > 0 ? (
        <ul className="mt-6 space-y-2">
          {failed.map((card) => (
            <li key={card.applicationKey} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface-raised px-5 py-3 text-sm">
              <span className="text-muted-foreground"><span className="font-medium text-brand-heading">{card.name}</span> belum dapat dimuat</span>
              <button
                type="button"
                disabled={!onRetryCard || retrying.includes(card.applicationKey)}
                onClick={() => onRetryCard?.(card.applicationKey)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-brand-primary-deep transition-colors hover:bg-brand-primary-pale disabled:opacity-50"
              >
                <RefreshCw className={["h-4 w-4", retrying.includes(card.applicationKey) ? "animate-spin" : ""].join(" ")} strokeWidth={1.5} aria-hidden="true" />
                Coba lagi
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {withheld.length > 0 ? (
        <ul className="mt-6 space-y-2" aria-label="Aplikasi yang angkanya belum tampil">
          {withheld.map((card) => (
            <li key={card.applicationKey} className="rounded-xl border border-warning-ink/25 bg-warning-soft/20 px-5 py-3 text-sm text-brand-heading">
              {withheldText(card.name, card.reason)}
            </li>
          ))}
        </ul>
      ) : null}

      <OverviewPage summaries={ready.map((card) => card.summary)} />
    </>
  );
}

/** One destination of the portal: the drawings of its applications, then those applications. */
function SectionRoute({ sectionKey, snapshot }: { sectionKey: string; snapshot: GovernanceSnapshot }) {
  const section = findSection(sectionKey);
  if (!section) {
    return (
      <Notice
        title="Halaman tidak ditemukan"
        body="Alamat ini tidak ada di Portal Organ"
        action={{ label: "Ke Ringkasan", onClick: () => window.location.assign("/") }}
      />
    );
  }
  const ready = snapshot.cards.filter((card): card is ReadyCard => card.state === "ready");
  return <SectionPage section={section} summaries={ready.map((card) => card.summary)} withheld={withheldMap(snapshot.cards)} />;
}

/**
 * One application. Its own report where it published one; otherwise the planned shape alone,
 * which is the only thing the portal can honestly show for an application that reports nothing.
 */
function ApplicationRoute({
  card,
  applicationKey,
  detail,
}: {
  card: GovernanceCard | undefined;
  applicationKey: string;
  detail?: ((applicationKey: string) => ReactNode) | undefined;
}) {
  const catalog = findApplication(applicationKey);
  if (card?.state === "failed" && !catalog) {
    return (
      <Notice
        title={`${card.name} belum dapat dimuat`}
        body="Coba lagi beberapa saat"
        action={{ label: "Ke Ringkasan", onClick: () => window.location.assign("/") }}
      />
    );
  }
  if (!card && !catalog) {
    return (
      <Notice
        title="Rincian tidak ditemukan"
        body="Aplikasi ini tidak menerbitkan ringkasan untuk akun Anda"
        action={{ label: "Ke Ringkasan", onClick: () => window.location.assign("/") }}
      />
    );
  }
  return (
    <ApplicationPage
      applicationKey={applicationKey}
      summary={card?.state === "ready" ? card.summary : undefined}
      unreachable={card?.state === "failed"}
      withheld={card?.state === "withheld" ? card.reason : undefined}
      detail={detail}
    />
  );
}

function ReportRoute({ applicationKey, reportSlug }: { applicationKey: string; reportSlug: string }) {
  const application = findApplication(applicationKey);
  const report = application ? findReport(application, reportSlug) : undefined;
  if (!application || !report) {
    return (
      <Notice
        title="Laporan tidak ditemukan"
        body="Alamat ini tidak ada di Portal Organ"
        action={{ label: "Ke Ringkasan", onClick: () => window.location.assign("/") }}
      />
    );
  }
  return <ReportPage application={application} report={report} />;
}

function DecisionsPage({ rows, deciding }: { rows: DecisionRow[]; deciding: boolean }) {
  return (
    <>
      <header>
        <h1 className="text-[28px] font-semibold leading-tight tracking-[-0.01em] text-brand-heading sm:text-[32px]">Keputusan</h1>
        <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
          {deciding
            ? "Pengajuan yang menunggu keputusan Anda. Aturan, riwayat, dan catatannya tetap berada di aplikasi asalnya."
            : "Pengajuan yang menunggu keputusan Anda. Keputusan diambil di aplikasi asalnya, yang mencatat aturan dan riwayatnya."}
        </p>
      </header>
      {deciding ? <DecisionsInbox /> : <DecisionsPanel rows={rows} />}
    </>
  );
}

function DecisionsPanel({ rows }: { rows: DecisionRow[] }) {
  return (
    <section aria-label="Menunggu keputusan Anda" className="mt-8 rounded-xl border border-border bg-surface-raised">
      <h2 className="border-b border-border px-5 py-3 text-sm font-medium text-brand-heading">Menunggu keputusan Anda</h2>
      {rows.length === 0 ? (
        <p className="px-5 py-6 text-sm text-muted-foreground">Tidak ada pengajuan yang menunggu keputusan Anda.</p>
      ) : (
        <ul className="divide-y divide-border">
          {rows.map((row, index) => (
            <li key={`${row.href}-${index}`}>
              <a href={row.href} className="flex min-h-14 items-center justify-between gap-4 px-5 py-3 text-sm transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                <span className="min-w-0">
                  <span className="block font-medium text-brand-heading">{row.label}</span>
                  <span className="mt-0.5 block text-[13px] text-muted-foreground">
                    {row.application} · {row.oldestAgeDays === 0 ? "diajukan hari ini" : `tertua ${row.oldestAgeDays} hari`}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-3">
                  <span className="text-[20px] font-semibold tabular-nums text-brand-heading">{row.count}</span>
                  <ArrowUpRight className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} aria-hidden="true" />
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Pending({ text }: { text: string }) {
  return (
    <p className="flex items-center gap-2 py-12 text-sm text-muted-foreground">
      <LoaderCircle className="h-4 w-4 animate-spin" strokeWidth={1.5} aria-hidden="true" /> {text}
    </p>
  );
}

function Notice({ title, body, action }: { title: string; body: string; action?: { label: string; onClick: () => void } | undefined }) {
  return (
    <div className="mt-6 rounded-xl border border-border bg-surface-raised px-6 py-10 text-center">
      <h1 className="text-lg font-semibold text-brand-heading">{title}</h1>
      <p className="mx-auto mt-1.5 max-w-md text-sm text-muted-foreground">{body}</p>
      {action ? (
        <button type="button" onClick={action.onClick} className="mt-4 inline-flex h-9 items-center rounded-lg bg-brand-primary px-4 text-sm font-medium text-brand-foreground transition-colors hover:bg-brand-primary-deep">
          {action.label}
        </button>
      ) : null}
    </div>
  );
}

const REFUSALS: Record<string, { title: string; body: string }> = {
  organ_membership_required: {
    title: "Portal ini khusus Organ Yayasan",
    body: "Akun Anda tidak tercatat sebagai Pembina, Pengurus, atau Pengawas yang sedang menjabat. Bila ini keliru, hubungi Admin Platform.",
  },
  organ_access_denied: {
    title: "Akses portal belum diberikan",
    body: "Keanggotaan Organ Yayasan Anda belum disertai akses ke portal. Hubungi Admin Platform.",
  },
  identity_unavailable: { title: "Akun Sabilul Qur'an belum dapat dihubungi", body: "Coba lagi beberapa saat." },
  oidc_failed: { title: "Proses masuk belum selesai", body: "Proses masuk melalui Akun Sabilul Qur'an belum dapat diselesaikan. Silakan coba lagi." },
  organ_step_up_failed: {
    title: "Verifikasi dua langkah belum berhasil",
    body: "Mengambil keputusan memerlukan verifikasi dua langkah yang baru melalui Akun Sabilul Qur'an. Silakan coba lagi.",
  },
};

function Refusal({ code }: { code: string }) {
  const text = REFUSALS[code] ?? REFUSALS.organ_access_denied!;
  const retryable = code === "identity_unavailable" || code === "oidc_failed" || code === "organ_step_up_failed";
  const retryHref = code === "organ_step_up_failed" ? stepUpPath() : signInPath();
  return (
    <div className="mt-6 rounded-xl border border-border bg-surface-raised px-6 py-10 text-center">
      <h1 className="text-xl font-semibold text-brand-heading">{text.title}</h1>
      <p className="mx-auto mt-1.5 max-w-md text-sm text-muted-foreground">{text.body}</p>
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        {retryable ? (
          <a href={retryHref} className="inline-flex h-9 items-center rounded-lg bg-brand-primary px-4 text-sm font-medium text-brand-foreground">{code === "organ_step_up_failed" ? "Coba lagi" : "Masuk lagi"}</a>
        ) : null}
        <a href="https://hub.sabilulquran.or.id/" className="inline-flex h-9 items-center rounded-lg border border-border px-4 text-sm text-brand-heading">Ke SQ Hub</a>
      </div>
    </div>
  );
}
