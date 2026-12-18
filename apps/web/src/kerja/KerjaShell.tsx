import { Bell, CheckCheck, Ellipsis, FolderKanban, Inbox, ListChecks, Settings2, SlidersHorizontal, Stamp, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { AccountChangedNotice } from "@/components/AccountChangedNotice";
import { AccountMenu } from "@/components/AccountMenu";
import { AppLauncher } from "@/components/AppLauncher";
import { BrandLockup } from "@/components/BrandLockup";
import { useDismiss } from "@/components/useDismiss";
import { kerjaFetch, type Notifikasi } from "@/kerja/api";
import { formatTanggal, NOTIFIKASI } from "@/kerja/format";
import type { KerjaRoute } from "@/kerja/routes";
import { initials, Link } from "@/kerja/ui";
import type { WorkspaceApplication } from "@/types";

/** Kerja's own launcher tile when SQ Hub's list is unavailable or leaves it out (HUB-IMPL-022). */
const KERJA_LAUNCHER_APPLICATION: WorkspaceApplication = { key: "kerja-sq", name: "Kerja", canonicalUrl: "/" };
/** Kerja lives on its own host, so Akun SQ is SQ Hub's page (sq-core-app-shell.md item 5). */
const HUB_ACCOUNT_URL = "https://hub.sabilulquran.or.id/account";
/** The shell's rule of five: at most four direct destinations, then "Lainnya". */
const MAX_DIRECT = 3;

type NavKey = "tugas" | "ruang" | "permintaan" | "persetujuan" | "preferensi" | "admin";

interface NavItem {
  key: NavKey;
  label: string;
  /** Shorter label for the phone bottom bar, where five tabs share 320 px. */
  shortLabel?: string;
  href: string;
  icon: LucideIcon;
  count?: number;
}

interface NavGroup {
  label: string;
  items: NavItem[];
}

function navKey(route: KerjaRoute): NavKey | null {
  if (route.name === "tugas") return "tugas";
  if (route.name === "preferensi") return "preferensi";
  if (route.name === "persetujuan") return "persetujuan";
  // KERJA-IMPL-003 §8: the requester's own screens. Not "ruang" — someone who only submits
  // requests may belong to no room at all, and highlighting Ruang would point them nowhere.
  if (route.name === "ajukan" || route.name === "permintaan-daftar" || route.name === "permintaan") return "permintaan";
  if (route.name === "admin") return "admin";
  if (route.name === "not-found") return null;
  return "ruang";
}

function buildGroups(pengelola: boolean, persetujuan: number, active: NavKey | null): NavGroup[] {
  const pekerjaan: NavItem[] = [
    { key: "tugas", label: "Tugas saya", shortLabel: "Tugas", href: "/", icon: ListChecks },
    { key: "ruang", label: "Ruang", href: "/ruang", icon: FolderKanban },
    { key: "permintaan", label: "Permintaan saya", shortLabel: "Permintaan", href: "/permintaan", icon: Inbox },
  ];
  // KERJA-IMPL-006 §4: versions waiting for my decision; the entry shows only when there are some.
  if (persetujuan > 0 || active === "persetujuan") {
    pekerjaan.push({ key: "persetujuan", label: "Persetujuan", href: "/persetujuan", icon: Stamp, ...(persetujuan > 0 ? { count: persetujuan } : {}) });
  }
  const pengaturan: NavItem[] = [{ key: "preferensi", label: "Preferensi", href: "/preferensi", icon: SlidersHorizontal }];
  if (pengelola) pengaturan.push({ key: "admin", label: "Pengelola", href: "/pengelola", icon: Settings2 });
  return [{ label: "Pekerjaan", items: pekerjaan }, { label: "Pengaturan", items: pengaturan }];
}

/**
 * Kerja SQ in the SQ Suite shell (docs/design/sq-core-app-shell.md, ACCEPTED 2026-10-16), the same
 * shell HCIS, SQ Hub and Sekretariat use: header with logo, notifications, launcher and the account
 * menu — the only place for account, theme and sign-out; a navigation-only sidebar of 248 px (an
 * icon rail from 768 to 1023 px); a bottom bar on phones. No behaviour, route or permission changes.
 */
export function KerjaShell({
  route,
  displayName,
  accountRoleLabel,
  pengelola = false,
  persetujuan = 0,
  launcherApplications,
  onLogout,
  showNotifications = false,
  children,
}: {
  route: KerjaRoute;
  /** The signed-in account, from the Kerja session; absent only when nobody is signed in. */
  displayName?: string;
  /** Shown under the name when Kerja's own role is not known yet, or will never be known. */
  accountRoleLabel?: string;
  pengelola?: boolean;
  /** KERJA-IMPL-006 §4: versions waiting for my decision; the entry shows only when there are some. */
  persetujuan?: number;
  launcherApplications?: WorkspaceApplication[] | null;
  onLogout?: () => void | Promise<void>;
  showNotifications?: boolean;
  children: ReactNode;
}) {
  const active = navKey(route);
  const groups = buildGroups(pengelola, persetujuan, active);

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-50 border-b border-border bg-surface-raised">
        <div className="flex h-14 items-center gap-3 px-3 sm:px-4 md:h-16 lg:px-5">
          <Link href="/" className="min-w-0 shrink-0 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:w-[13.5rem]">
            <span aria-label="Beranda Kerja"><BrandLockup compact appName="Kerja" /></span>
          </Link>
          {/* sq-core-app-shell.md: Notifications → Launcher → Account, and nothing else here. */}
          <div className="ml-auto flex items-center gap-1">
            {showNotifications ? <NotificationBell /> : null}
            <AppLauncher
              applications={launcherApplications ?? []}
              current={launcherApplications?.find((application) => application.key === KERJA_LAUNCHER_APPLICATION.key) ?? KERJA_LAUNCHER_APPLICATION}
            />
            {displayName ? (
              <AccountMenu
                user={{ displayName, initials: initials(displayName), contextLabel: "Ruang kerja Yayasan Sabilul Qur'an" }}
                roleLabel={accountRoleLabel ?? (pengelola ? "Pengelola Kerja" : "Pegawai")}
                accountHref={HUB_ACCOUNT_URL}
                {...(onLogout ? { onLogout } : {})}
              />
            ) : null}
          </div>
        </div>
      </header>

      <Sidebar groups={groups} active={active} />

      <div className="md:pl-14 lg:pl-[248px]">
        <main className="mx-auto w-full max-w-7xl px-4 pb-32 pt-6 sm:px-6 sm:pt-8 md:pb-12 lg:px-8">
          {displayName ? <AccountChangedNotice prefix="sq_kerja" aplikasi="Kerja SQ" nama={displayName} /> : null}
          {children}
        </main>
      </div>

      <MobileNav groups={groups} active={active} />
    </div>
  );
}

function Sidebar({ groups, active }: { groups: NavGroup[]; active: NavKey | null }) {
  return (
    <aside className="fixed bottom-0 left-0 top-16 z-30 hidden w-14 overflow-y-auto border-r border-border bg-sidebar px-2 py-4 md:block lg:w-[248px] lg:px-3">
      <nav aria-label="Navigasi Kerja">
        {groups.filter((group) => group.items.length > 0).map((group) => (
          <div key={group.label} className="mb-5">
            <p className="mb-1.5 hidden px-3 text-[11px] font-bold uppercase tracking-[0.12em] text-muted-foreground lg:block">{group.label}</p>
            <ul className="space-y-0.5">
              {group.items.map((item) => <SidebarLink key={item.key} item={item} current={item.key === active} />)}
            </ul>
          </div>
        ))}
      </nav>
    </aside>
  );
}

function SidebarLink({ item, current }: { item: NavItem; current: boolean }) {
  const Icon = item.icon;
  const waiting = (item.count ?? 0) > 0;
  return (
    <li>
      <Link
        href={item.href}
        ariaCurrent={current}
        className={[
          "flex min-h-10 items-center justify-center gap-3 rounded-xl px-2.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:justify-start lg:px-3",
          current
            ? "bg-brand-primary-pale font-bold text-brand-primary-deep"
            : waiting
              ? "font-bold text-foreground hover:bg-muted"
              : "font-semibold text-muted-foreground hover:bg-muted hover:text-foreground",
        ].join(" ")}
      >
        <span className="relative shrink-0">
          <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
          {/* On the icon rail the count has no room, so a dot says "something is waiting" instead. */}
          {waiting ? <span className="absolute -right-1 -top-1 h-2 w-2 rounded-full bg-brand-primary lg:hidden" aria-hidden="true" /> : null}
        </span>
        <span className="sr-only lg:not-sr-only lg:min-w-0 lg:flex-1 lg:truncate" title={item.label}>{item.label}</span>
        {waiting ? <span className="hidden text-xs font-bold tabular-nums lg:inline">{item.count}</span> : null}
        {waiting ? <span className="sr-only">{`, ${item.count} menunggu`}</span> : null}
      </Link>
    </li>
  );
}

/** Phones: at most four direct destinations plus "Lainnya", the shell's rule of five. */
function MobileNav({ groups, active }: { groups: NavGroup[]; active: NavKey | null }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, rootRef, triggerRef);

  // Four slots is the most that fits at 320 px: measured there, "Permintaan" and "Persetujuan"
  // side by side run into each other. So three destinations go straight into the bar and the
  // rest fold into "Lainnya", which carries their unread dot so nothing waiting is hidden.
  const items = groups.flatMap((group) => group.items);
  const direct = (groups[0]?.items ?? []).slice(0, MAX_DIRECT);
  const directKeys = new Set(direct.map((item) => item.key));
  const overflow = items.filter((item) => !directKeys.has(item.key));
  const moreActive = overflow.some((item) => item.key === active);
  const moreCount = overflow.some((item) => (item.count ?? 0) > 0);

  return (
    <div ref={rootRef} className="md:hidden">
      <nav
        aria-label="Navigasi Kerja di ponsel"
        className="fixed inset-x-3 z-40 flex rounded-2xl border border-border/80 bg-surface-raised p-1.5 shadow-[var(--shadow-raised)]"
        style={{ bottom: "max(0.75rem, env(safe-area-inset-bottom))" }}
      >
        {direct.map((item) => {
          const Icon = item.icon;
          const current = item.key === active;
          return (
            <Link key={item.key} href={item.href} ariaCurrent={current} className={tabClass(current)}>
              <span className="relative">
                <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
                {(item.count ?? 0) > 0 ? <span className="absolute -right-1 -top-1 h-2 w-2 rounded-full bg-brand-primary" aria-hidden="true" /> : null}
              </span>
              <span className="truncate">{item.shortLabel ?? item.label}</span>
            </Link>
          );
        })}
        {overflow.length > 0 ? (
          <button ref={triggerRef} type="button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((value) => !value)} className={tabClass(moreActive || open)}>
            <span className="relative">
              <Ellipsis className="h-[18px] w-[18px]" aria-hidden="true" />
              {moreCount ? <span className="absolute -right-1 -top-1 h-2 w-2 rounded-full bg-brand-primary" aria-hidden="true" /> : null}
            </span>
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
                const current = item.key === active;
                return (
                  <li key={item.key}>
                    <Link
                      href={item.href}
                      ariaCurrent={current}
                      onNavigate={close}
                      className={[
                        "flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm",
                        current ? "bg-brand-primary-pale font-bold text-brand-primary-deep" : "font-semibold text-foreground hover:bg-muted",
                      ].join(" ")}
                    >
                      <Icon className="h-[18px] w-[18px] shrink-0 text-muted-foreground" aria-hidden="true" />
                      <span className="min-w-0 flex-1 truncate">{item.label}</span>
                      {(item.count ?? 0) > 0 ? <span className="text-xs font-bold tabular-nums">{item.count}</span> : null}
                    </Link>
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

/** §6.4: in-app reminders and assignments. Polled every two minutes while the page is open. */
function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<{ belumDibaca: number; items: Notifikasi[] } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, ref, triggerRef);

  useEffect(() => {
    let alive = true;
    const load = () => kerjaFetch<{ belumDibaca: number; items: Notifikasi[] }>("/notifikasi").then((body) => alive && setData(body)).catch(() => undefined);
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 120_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);

  const unread = data?.belumDibaca ?? 0;
  return (
    <div className="relative" ref={ref}>
      <button
        ref={triggerRef}
        type="button"
        aria-label={unread > 0 ? `Pemberitahuan, ${unread} belum dibaca` : "Pemberitahuan"}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="relative inline-flex h-10 w-10 items-center justify-center rounded-xl text-muted-foreground transition hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Bell className="h-[18px] w-[18px]" aria-hidden="true" />
        {unread > 0 ? <span className="absolute -right-0.5 -top-0.5 min-w-5 rounded-full bg-brand-orange px-1 text-[10px] font-bold leading-5 text-white">{unread > 9 ? "9+" : unread}</span> : null}
      </button>
      {open ? (
        <div className="fixed inset-x-3 top-16 z-50 max-h-[70vh] overflow-y-auto rounded-2xl border border-border bg-surface-raised p-2 shadow-[var(--shadow-raised)] sm:absolute sm:inset-x-auto sm:right-0 sm:top-12 sm:w-96">
          <div className="flex items-center justify-between px-2 py-1.5">
            <p className="text-sm font-bold text-brand-heading">Pemberitahuan</p>
            {unread > 0 ? (
              <button type="button" className="inline-flex items-center gap-1 text-xs font-bold text-brand-primary-deep" onClick={() => void kerjaFetch<typeof data>("/notifikasi/dibaca", { method: "POST" }).then(setData)}>
                <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" /> Tandai semua dibaca
              </button>
            ) : null}
          </div>
          {data && data.items.length === 0 ? <p className="px-2 py-6 text-center text-sm text-muted-foreground">Belum ada pemberitahuan. Pengingat tenggat dan penugasan muncul di sini.</p> : null}
          <ul className="space-y-1">
            {data?.items.map((item) => (
              <li key={item.id}>
                <Link
                  href={`/kartu/${item.kartuId}`}
                  onNavigate={() => {
                    setOpen(false);
                    if (!item.dibaca) void kerjaFetch<typeof data>(`/notifikasi/${item.id}/dibaca`, { method: "POST" }).then(setData);
                  }}
                  className={`block rounded-xl px-3 py-2 hover:bg-muted ${item.dibaca ? "" : "bg-brand-primary-pale/50"}`}
                >
                  <span className="block text-xs font-bold text-brand-primary-deep">{NOTIFIKASI[item.jenis]}</span>
                  <span className="block truncate text-sm font-semibold text-foreground">{item.judul}</span>
                  <span className="block text-xs text-muted-foreground">{item.ruang} · {formatTanggal(item.dibuatPada)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
