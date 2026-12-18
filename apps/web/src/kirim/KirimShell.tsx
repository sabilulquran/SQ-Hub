import { Activity, AlertTriangle, Ban, BookOpen, Ellipsis, ListOrdered, LoaderCircle, ShieldAlert, Smartphone, type LucideIcon } from "lucide-react";
import { useCallback, useRef, useState, type ReactNode } from "react";

import { AccountChangedNotice } from "@/components/AccountChangedNotice";
import { AccountMenu } from "@/components/AccountMenu";
import { AppLauncher } from "@/components/AppLauncher";
import { BrandLockup } from "@/components/BrandLockup";
import { initials } from "@/components/initials";
import { useDismiss } from "@/components/useDismiss";
import type { KirimRoute } from "@/kirim/routes";
import type { WorkspaceApplication } from "@/types";

/** Kirim SQ's own launcher tile when SQ Hub's list is unavailable or leaves it out (HUB-IMPL-022). */
const KIRIM_LAUNCHER_APPLICATION: WorkspaceApplication = { key: "kirim-sq", name: "Kirim SQ", canonicalUrl: "/" };
/** Kirim SQ lives on its own host, so Akun SQ is SQ Hub's page (sq-core-app-shell.md item 5). */
const HUB_ACCOUNT_URL = "https://hub.sabilulquran.or.id/account";
/** The shell's rule of five: at most four direct destinations on a phone, then "Lainnya". */
const MAX_DIRECT = 4;

type NavKey = Exclude<KirimRoute, "not-found" | "impor">;

interface NavItem {
  key: NavKey;
  label: string;
  href: string;
  icon: LucideIcon;
}

interface NavGroup {
  label: string;
  items: NavItem[];
}

/**
 * Two groups, as §8 has always had: what an operator works in every day, then the lists they
 * consult. The first group is also what the phone bar shows directly, so the bar keeps three
 * labels plus "Lainnya" instead of five that collide at 320 px.
 */
const NAV_GROUPS: NavGroup[] = [
  {
    label: "Pengiriman",
    items: [
      { key: "nomor", label: "Aplikasi", href: "/nomor", icon: Smartphone },
      { key: "antrean", label: "Antrean", href: "/antrean", icon: ListOrdered },
      { key: "aktivitas", label: "Aktivitas", href: "/aktivitas", icon: Activity },
    ],
  },
  {
    label: "Rujukan",
    items: [
      { key: "jangan-hubungi", label: "Jangan hubungi", href: "/jangan-hubungi", icon: Ban },
      { key: "dokumentasi-api", label: "Dokumentasi API", href: "/dokumentasi-api", icon: BookOpen },
    ],
  },
];

/** Impor riwayat is opened from a number's card, so Aplikasi stays highlighted there. */
function navKey(route: KirimRoute): NavKey | null {
  if (route === "impor") return "nomor";
  if (route === "not-found") return null;
  return route;
}

/**
 * Kirim SQ in the SQ Suite shell (docs/design/sq-core-app-shell.md, ACCEPTED 2026-10-16), the same
 * shell HCIS, SQ Hub, Sekretariat and Kerja SQ use: header with logo, launcher and the account
 * menu — the only place for account, theme and sign-out; a navigation-only sidebar of 248 px (an
 * icon rail from 768 to 1023 px); a bottom bar on phones. Kirim SQ has no notifications, so the
 * header's first slot stays empty. No behaviour, route or permission changes (KIRIM-IMPL-001 §8).
 */
export function KirimShell({
  active,
  displayName,
  accountRoleLabel,
  launcherApplications,
  launcherPreviewOpen = false,
  onLogout,
  children,
}: {
  active: KirimRoute;
  /** The signed-in account, from the Kirim SQ session; absent only when nobody is signed in. */
  displayName?: string;
  /** Shown under the name when the Kirim SQ role is not known yet, or will never be known. */
  accountRoleLabel?: string;
  /** HUB-IMPL-022: the user's applications from SQ Hub; null or absent shows Kirim SQ only. */
  launcherApplications?: WorkspaceApplication[] | null;
  launcherPreviewOpen?: boolean;
  onLogout?: () => void | Promise<void>;
  children: ReactNode;
}) {
  const current = navKey(active);
  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-50 border-b border-border bg-surface-raised">
        <div className="flex h-14 items-center gap-3 px-3 sm:px-4 md:h-16 lg:px-5">
          <a href="/" className="min-w-0 shrink-0 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:w-[13.5rem]">
            <span aria-label="Beranda Kirim SQ"><BrandLockup compact appName="Kirim SQ" /></span>
          </a>
          {/* sq-core-app-shell.md: Notifications → Launcher → Account, and nothing else here. */}
          <div className="ml-auto flex items-center gap-1">
            <AppLauncher
              applications={launcherApplications ?? []}
              current={launcherApplications?.find((application) => application.key === KIRIM_LAUNCHER_APPLICATION.key) ?? KIRIM_LAUNCHER_APPLICATION}
              previewOpen={launcherPreviewOpen}
            />
            {displayName ? (
              <AccountMenu
                user={{ displayName, initials: initials(displayName), contextLabel: "Pengiriman pesan Yayasan Sabilul Qur'an" }}
                /* A reader the API admits holds a `kirim_admins` row; the rest see the plain account. */
                roleLabel={accountRoleLabel ?? "Pengelola Kirim"}
                accountHref={HUB_ACCOUNT_URL}
                {...(onLogout ? { onLogout } : {})}
              />
            ) : null}
          </div>
        </div>
      </header>

      <Sidebar active={current} />

      <div className="md:pl-14 lg:pl-[248px]">
        <main className="mx-auto w-full max-w-6xl px-4 pb-32 pt-6 sm:px-6 sm:pt-8 md:pb-16 lg:px-8">
          {displayName ? <AccountChangedNotice prefix="sq_kirim" aplikasi="Kirim SQ" nama={displayName} /> : null}
          {children}
        </main>
      </div>

      <MobileNav active={current} />
    </div>
  );
}

function Sidebar({ active }: { active: NavKey | null }) {
  return (
    <aside className="fixed bottom-0 left-0 top-16 z-30 hidden w-14 overflow-y-auto border-r border-border bg-sidebar px-2 py-4 md:block lg:w-[248px] lg:px-3">
      <nav aria-label="Navigasi Kirim SQ">
        {NAV_GROUPS.map((group) => (
          <div key={group.label} className="mb-5">
            <p className="mb-1.5 hidden px-3 text-[11px] font-bold uppercase tracking-[0.12em] text-muted-foreground lg:block">{group.label}</p>
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const isCurrent = item.key === active;
                return (
                  <li key={item.key}>
                    <a
                      href={item.href}
                      aria-current={isCurrent ? "page" : undefined}
                      className={[
                        "flex min-h-10 items-center justify-center gap-3 rounded-xl px-2.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:justify-start lg:px-3",
                        isCurrent ? "bg-brand-primary-pale font-bold text-brand-primary-deep" : "font-semibold text-muted-foreground hover:bg-muted hover:text-foreground",
                      ].join(" ")}
                    >
                      <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
                      <span className="sr-only lg:not-sr-only lg:min-w-0 lg:flex-1 lg:truncate" title={item.label}>{item.label}</span>
                    </a>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
    </aside>
  );
}

/** Phones: the daily group goes straight into the bar, the rest folds into "Lainnya". */
function MobileNav({ active }: { active: NavKey | null }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, rootRef, triggerRef);

  const items = NAV_GROUPS.flatMap((group) => group.items);
  const direct = (NAV_GROUPS[0]?.items ?? []).slice(0, MAX_DIRECT);
  const directKeys = new Set(direct.map((item) => item.key));
  const overflow = items.filter((item) => !directKeys.has(item.key));
  const moreActive = overflow.some((item) => item.key === active);

  return (
    <div ref={rootRef} className="md:hidden">
      <nav
        aria-label="Navigasi Kirim SQ di ponsel"
        className="fixed inset-x-3 z-40 flex rounded-2xl border border-border/80 bg-surface-raised p-1.5 shadow-[var(--shadow-raised)]"
        style={{ bottom: "max(0.75rem, env(safe-area-inset-bottom))" }}
      >
        {direct.map((item) => {
          const Icon = item.icon;
          const isCurrent = item.key === active;
          return (
            <a key={item.key} href={item.href} aria-current={isCurrent ? "page" : undefined} className={tabClass(isCurrent)}>
              <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
              <span className="truncate">{item.label}</span>
            </a>
          );
        })}
        {overflow.length > 0 ? (
          <button ref={triggerRef} type="button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((value) => !value)} className={tabClass(moreActive || open)}>
            <Ellipsis className="h-[18px] w-[18px]" aria-hidden="true" />
            <span className="truncate">Lainnya</span>
          </button>
        ) : null}
      </nav>
      {open ? (
        <>
          <button type="button" tabIndex={-1} aria-hidden="true" onClick={close} className="fixed inset-0 z-[60] cursor-default bg-black/35" />
          <div
            role="dialog"
            aria-label="Lainnya"
            className="fixed inset-x-0 bottom-0 z-[60] max-h-[80vh] overflow-y-auto rounded-t-3xl border border-border/80 bg-surface-raised p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-[var(--shadow-raised)]"
          >
            <span className="mx-auto mb-3 block h-1 w-10 rounded-full bg-border" aria-hidden="true" />
            <ul className="space-y-0.5">
              {overflow.map((item) => {
                const Icon = item.icon;
                const isCurrent = item.key === active;
                return (
                  <li key={item.key}>
                    <a
                      href={item.href}
                      aria-current={isCurrent ? "page" : undefined}
                      className={[
                        "flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm",
                        isCurrent ? "bg-brand-primary-pale font-bold text-brand-primary-deep" : "font-semibold text-foreground hover:bg-muted",
                      ].join(" ")}
                    >
                      <Icon className="h-[18px] w-[18px] shrink-0 text-muted-foreground" aria-hidden="true" />
                      <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    </a>
                  </li>
                );
              })}
            </ul>
          </div>
        </>
      ) : null}
    </div>
  );
}

function tabClass(active: boolean) {
  return [
    "flex min-h-11 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 text-[10px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
    active ? "bg-brand-primary-pale text-brand-primary-deep" : "text-muted-foreground",
  ].join(" ");
}

export function Panel({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-2xl border border-border/70 bg-surface-raised p-4 shadow-[var(--shadow-soft)] sm:p-5 ${className}`}>{children}</section>;
}

export function Field({ label, helper, children }: { label: string; helper?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-xs font-bold text-brand-heading">{label}</span>
      {children}
      {helper ? <span className="sq-admin-helper block">{helper}</span> : null}
    </label>
  );
}

export const primaryButton = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-brand-primary px-4 py-2.5 text-sm font-bold text-brand-foreground shadow-[var(--shadow-button)] disabled:cursor-not-allowed disabled:opacity-50";
export const secondaryButton = "inline-flex min-h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-border bg-surface-raised px-3 py-2 text-sm font-bold text-brand-primary-deep disabled:cursor-not-allowed disabled:opacity-50";
export const dangerButton = "inline-flex min-h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-destructive/30 bg-danger-soft px-3 py-2 text-sm font-bold text-destructive disabled:cursor-not-allowed disabled:opacity-50";

/** Loading, empty, error and forbidden states share one card (§8: every screen checks them). */
export function StateCard({ kind, title, body, action }: { kind: "loading" | "empty" | "error" | "forbidden"; title: string; body?: string; action?: ReactNode }) {
  const Icon = kind === "loading" ? LoaderCircle : kind === "forbidden" ? ShieldAlert : AlertTriangle;
  return (
    <Panel className="text-center" >
      <div className={`mx-auto flex h-11 w-11 items-center justify-center rounded-xl ${kind === "error" || kind === "forbidden" ? "bg-warning-soft text-warning-ink" : "bg-brand-primary-pale text-brand-primary-deep"}`}>
        <Icon className={`h-5 w-5 ${kind === "loading" ? "animate-spin" : ""}`} aria-hidden="true" />
      </div>
      <h2 className="mt-3 font-display text-lg font-bold text-brand-heading" data-state={kind}>{title}</h2>
      {body ? <p className="mx-auto mt-1.5 max-w-md text-sm leading-6 text-muted-foreground">{body}</p> : null}
      {action ? <div className="mt-4 flex justify-center">{action}</div> : null}
    </Panel>
  );
}

/** Confirmation with a reason, for disconnect, pause/resume, deactivate, provider change and cancel (§8). */
export function ReasonDialog({
  title,
  body,
  confirmLabel,
  danger = false,
  busy,
  error,
  reasonRequired = true,
  confirmBlocked = false,
  onConfirm,
  onClose,
  children,
}: {
  title: string;
  body: string;
  confirmLabel: string;
  danger?: boolean;
  busy: boolean;
  error: string | null;
  reasonRequired?: boolean;
  /** Keeps the confirm button disabled, e.g. until an acknowledgement in `children` is ticked. */
  confirmBlocked?: boolean;
  onConfirm: (reason: string) => void;
  onClose: () => void;
  children?: ReactNode;
}) {
  const [reason, setReason] = useState("");
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label={title}>
      <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-t-2xl bg-surface-raised p-5 shadow-[var(--shadow-raised)] sm:rounded-2xl">
        <h2 className="font-display text-lg font-bold text-brand-heading">{title}</h2>
        <p className="mt-1.5 text-sm leading-6 text-muted-foreground">{body}</p>
        {children}
        <div className="mt-4">
          <Field label={reasonRequired ? "Alasan" : "Alasan (opsional)"}>
            <textarea className="sq-admin-input" rows={3} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} />
          </Field>
        </div>
        {error ? <p role="alert" className="mt-3 rounded-xl bg-danger-soft px-3 py-2 text-sm text-danger-ink">{error}</p> : null}
        <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" className={secondaryButton} onClick={onClose} disabled={busy}>Batal</button>
          <button
            type="button"
            className={danger ? dangerButton : primaryButton}
            disabled={busy || confirmBlocked || (reasonRequired && !reason.trim())}
            onClick={() => onConfirm(reason.trim())}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
