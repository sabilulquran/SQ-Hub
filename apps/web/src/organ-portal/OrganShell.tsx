import { LogOut } from "lucide-react";
import { useState, type ReactNode } from "react";

import { AccountChangedNotice } from "@/components/AccountChangedNotice";
import { ShellBottomNav, ShellSidebar } from "@/components/ShellNav";
import ysqMark from "@/assets/brand/ysq-mark.png";
import type { OrganRoute } from "@/organ-portal/routes";
import { organNavGroups, organPhoneItems, sectionForApplication } from "@/organ-portal/sections";

/**
 * The portal frame, in the SQ Suite shell (`docs/design/sq-core-app-shell.md`): the Yayasan mark
 * and name, a sidebar on a laptop, a bottom bar on a phone, and the member with sign-out.
 *
 * Until 22 Dec 2026 this was two plain tabs in the header, the only part of SQ Hub that did not
 * follow the shell. The owner asked for the shell's navigation here too, so that the portal does
 * not read "kaya website biasa".
 */
export function OrganShell({
  route,
  displayName,
  onLogout,
  children,
}: {
  route: OrganRoute;
  displayName?: string | undefined;
  onLogout?: (() => void | Promise<void>) | undefined;
  children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const signedIn = Boolean(displayName);
  const active = activeKey(route);
  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-50 border-b border-border bg-surface-raised">
        <div className="flex h-16 items-center gap-4 px-4 sm:px-6">
          <a
            href="/"
            className="flex min-w-0 shrink-0 items-center gap-3 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:w-[13.5rem]"
            aria-label="Portal Organ Yayasan Sabilul Qur'an"
          >
            <img src={ysqMark} alt="" aria-hidden="true" className="h-8 w-8 shrink-0 object-contain" />
            <span className="min-w-0 leading-tight">
              <span className="block truncate text-[15px] font-semibold text-brand-heading">Portal Organ Yayasan</span>
              <span className="block truncate text-xs text-muted-foreground">Yayasan Sabilul Qur'an</span>
            </span>
          </a>
          <div className="ml-auto flex min-w-0 items-center gap-3">
            {displayName ? <span className="hidden max-w-[16rem] truncate text-sm text-muted-foreground lg:inline">{displayName}</span> : null}
            {onLogout ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setBusy(true);
                  void Promise.resolve(onLogout()).finally(() => setBusy(false));
                }}
                className="inline-flex h-9 items-center gap-2 rounded-lg border border-border px-3 text-sm text-brand-heading transition-colors hover:bg-muted disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <LogOut className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} aria-hidden="true" />
                Keluar
              </button>
            ) : null}
          </div>
        </div>
      </header>

      {signedIn ? <ShellSidebar groups={organNavGroups()} active={active} ariaLabel="Navigasi Portal Organ" /> : null}

      <div className={signedIn ? "md:pl-14 lg:pl-[248px]" : undefined}>
        {/*
          The bottom bar floats over the page on phones, so the last section needs room under it;
          from 768 px the bar is gone and the sidebar takes over.
        */}
        <main className={["mx-auto w-full max-w-[1200px] px-4 pt-8 sm:px-8 sm:pt-10", signedIn ? "pb-32 md:pb-16" : "pb-16"].join(" ")}>
          {displayName ? <AccountChangedNotice prefix="sq_organ" aplikasi="Portal Organ" nama={displayName} /> : null}
          {children}
        </main>
      </div>

      {signedIn ? <ShellBottomNav items={organPhoneItems()} active={active} ariaLabel="Navigasi Portal Organ di ponsel" /> : null}
    </div>
  );
}

/**
 * Which destination the sidebar and the bar should mark. An application page belongs to the
 * section its application belongs to, so opening HCIS from anywhere still shows where you are.
 */
function activeKey(route: OrganRoute): string | null {
  if (route.name === "ringkasan" || route.name === "keputusan") return route.name;
  if (route.name === "bagian") return route.sectionKey;
  if (route.name === "aplikasi" || route.name === "laporan") {
    return sectionForApplication(route.applicationKey)?.key ?? null;
  }
  return null;
}
