import { Activity, AlertTriangle, Ban, BookOpen, ListOrdered, LoaderCircle, LogOut, ShieldAlert, Smartphone } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { AppLauncher } from "@/components/AppLauncher";
import { BrandLockup } from "@/components/BrandLockup";
import { ThemeToggle } from "@/components/ThemeToggle";
import type { KirimRoute } from "@/kirim/routes";
import type { WorkspaceApplication } from "@/types";

/** Kirim SQ's own launcher tile when SQ Hub's list is unavailable or leaves it out (HUB-IMPL-022). */
const KIRIM_LAUNCHER_APPLICATION: WorkspaceApplication = { key: "kirim-sq", name: "Kirim SQ", canonicalUrl: "/" };


const navItems: Array<{ key: Exclude<KirimRoute, "not-found" | "impor">; label: string; href: string; icon: typeof Smartphone }> = [
  { key: "nomor", label: "Aplikasi", href: "/nomor", icon: Smartphone },
  { key: "antrean", label: "Antrean", href: "/antrean", icon: ListOrdered },
  { key: "jangan-hubungi", label: "Jangan hubungi", href: "/jangan-hubungi", icon: Ban },
  { key: "aktivitas", label: "Aktivitas", href: "/aktivitas", icon: Activity },
  { key: "dokumentasi-api", label: "Dokumentasi API", href: "/dokumentasi-api", icon: BookOpen },
];

/** Impor riwayat is opened from a number's card, so Aplikasi stays the current section. */
function currentNavKey(active: KirimRoute): string | null {
  if (active === "impor") return "nomor";
  return navItems.some((item) => item.key === active) ? active : null;
}

/**
 * SQ Core shell for Kirim SQ (KIRIM-IMPL-001 §8): "Kirim SQ" lockup, the same design tokens and
 * light/dark theme as Hub. Tabs from 640 px; below that a section picker lists every destination.
 */
export function KirimShell({
  active,
  displayName,
  launcherApplications,
  launcherPreviewOpen = false,
  onLogout,
  children,
}: {
  active: KirimRoute;
  displayName?: string;
  /** HUB-IMPL-022: the user's applications from SQ Hub; null or absent shows Kirim SQ only. */
  launcherApplications?: WorkspaceApplication[] | null;
  launcherPreviewOpen?: boolean;
  onLogout?: () => void | Promise<void>;
  children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const currentKey = currentNavKey(active);
  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-40 border-b border-border bg-surface-raised">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center gap-3 px-4 md:h-16 sm:px-6 lg:px-8">
          <a href="/" aria-label="Beranda Kirim SQ" className="min-w-0 shrink-0 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <BrandLockup compact appName="Kirim SQ" />
          </a>
          <div className="ml-auto flex min-w-0 items-center gap-2">
            <div className="hidden sm:block">
              <ThemeToggle />
            </div>
            {/* sq-core-app-shell.md: Notifications → Launcher → Account. Kirim SQ has no notifications. */}
            <AppLauncher
              applications={launcherApplications ?? []}
              current={launcherApplications?.find((application) => application.key === KIRIM_LAUNCHER_APPLICATION.key) ?? KIRIM_LAUNCHER_APPLICATION}
              previewOpen={launcherPreviewOpen}
            />
            {displayName ? <span className="hidden max-w-[12rem] truncate text-sm font-semibold text-muted-foreground md:inline">{displayName}</span> : null}
            {onLogout ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setBusy(true);
                  void Promise.resolve(onLogout()).finally(() => setBusy(false));
                }}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-border px-3 text-sm font-bold text-brand-primary-deep disabled:opacity-50"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                Keluar
              </button>
            ) : null}
          </div>
        </div>
        <nav aria-label="Navigasi Kirim SQ" className="mx-auto w-full max-w-6xl px-4 pb-2 sm:px-6 lg:px-8">
          {/*
            Phones: one section picker with every destination (Desain C "Cek antarmuka"). Five tabs in
            one row cannot shrink below their longest word ("Dokumentasi"), which pushed the page
            40 px wider than a 320 px screen on every Kirim route.
          */}
          <label className="flex items-center gap-2 sm:hidden">
            <span className="shrink-0 text-xs font-bold text-brand-heading">Bagian</span>
            <select
              className="sq-admin-input min-w-0 flex-1"
              value={navItems.find((item) => item.key === currentKey)?.href ?? ""}
              onChange={(event) => window.location.assign(event.target.value)}
            >
              {currentKey ? null : <option value="" disabled>Pilih bagian</option>}
              {navItems.map((item) => <option key={item.key} value={item.href}>{item.label}</option>)}
            </select>
          </label>
          <div className="hidden gap-1 sm:flex">
            {navItems.map((item) => {
              const Icon = item.icon;
              const current = item.key === currentKey;
              return (
                <a
                  key={item.key}
                  href={item.href}
                  aria-current={current ? "page" : undefined}
                  className={[
                    "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl px-3 text-center text-sm leading-tight",
                    current ? "bg-brand-primary-pale font-bold text-brand-primary-deep" : "font-semibold text-muted-foreground hover:bg-muted",
                  ].join(" ")}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {item.label}
                </a>
              );
            })}
          </div>
        </nav>
      </header>
      <main className="mx-auto w-full max-w-6xl px-4 pb-16 pt-6 sm:px-6 lg:px-8">{children}</main>
    </div>
  );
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

// max-w-full + text-center: a long label ("Putuskan dari Aplikasi Audit") wraps inside the card on a phone instead of widening it; the icon keeps its size.
export const primaryButton = "inline-flex min-h-11 max-w-full items-center justify-center gap-2 rounded-xl bg-brand-primary px-4 py-2.5 text-center text-sm font-bold text-brand-foreground shadow-[var(--shadow-button)] disabled:cursor-not-allowed disabled:opacity-50 [&>svg]:shrink-0";
export const secondaryButton = "inline-flex min-h-10 max-w-full shrink-0 items-center justify-center gap-1.5 rounded-xl border border-border bg-surface-raised px-3 py-2 text-center text-sm font-bold text-brand-primary-deep disabled:cursor-not-allowed disabled:opacity-50 [&>svg]:shrink-0";
export const dangerButton = "inline-flex min-h-10 max-w-full shrink-0 items-center justify-center gap-1.5 rounded-xl border border-destructive/30 bg-danger-soft px-3 py-2 text-center text-sm font-bold text-destructive disabled:cursor-not-allowed disabled:opacity-50 [&>svg]:shrink-0";

/**
 * Loading, empty, error and forbidden states share one card (§8: every screen checks them).
 * `level={1}` when the card is the whole page (access check, sign-in error, page not found), so
 * the screen still has its one h1.
 */
export function StateCard({ kind, title, body, action, level = 2 }: { kind: "loading" | "empty" | "error" | "forbidden"; title: string; body?: string; action?: ReactNode; level?: 1 | 2 }) {
  const Icon = kind === "loading" ? LoaderCircle : kind === "forbidden" ? ShieldAlert : AlertTriangle;
  const Heading = level === 1 ? "h1" : "h2";
  return (
    <Panel className="text-center" >
      <div className={`mx-auto flex h-11 w-11 items-center justify-center rounded-xl ${kind === "error" || kind === "forbidden" ? "bg-warning-soft text-warning-ink" : "bg-brand-primary-pale text-brand-primary-deep"}`}>
        <Icon className={`h-5 w-5 ${kind === "loading" ? "animate-spin" : ""}`} aria-hidden="true" />
      </div>
      <Heading className="mt-3 font-display text-lg font-bold text-brand-heading" data-state={kind}>{title}</Heading>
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
    <ModalFrame label={title} onClose={onClose} busy={busy} className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-t-2xl bg-surface-raised p-5 shadow-[var(--shadow-raised)] outline-none sm:rounded-2xl">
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
    </ModalFrame>
  );
}

/**
 * The bottom-sheet frame of Kirim's own dialogs (also reused by Kerja and Sekretariat through
 * ReasonDialog) with the pop-up behaviour of docs/design/sq-core-app-shell.md: focus moves into
 * the dialog on open and back to the element that opened it on close; the page behind does not
 * scroll; Escape and a click on the backdrop close it, but not while a request is running
 * (`busy`), like the Batal button. Only the top-most dialog answers Escape, so a confirmation
 * stacked on a DetailDialog closes alone.
 */
export function ModalFrame({ label, onClose, busy = false, className, children }: { label: string; onClose: () => void; busy?: boolean; className: string; children: ReactNode }) {
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const busyRef = useRef(busy);
  busyRef.current = busy;

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panelRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || busyRef.current) return;
      const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
      if (dialogs[dialogs.length - 1] !== panelRef.current) return;
      event.preventDefault();
      closeRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget && !busyRef.current) closeRef.current();
      }}
    >
      <div ref={panelRef} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} className={className}>
        {children}
      </div>
    </div>
  );
}
