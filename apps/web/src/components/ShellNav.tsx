import { Ellipsis, type LucideIcon } from "lucide-react";
import { useCallback, useRef, useState } from "react";

import { useDismiss } from "@/components/useDismiss";

/**
 * The SQ Suite shell's navigation, as `docs/design/sq-core-app-shell.md` describes it: a sidebar
 * that is an icon rail from 768 px and labelled from 1024 px, and a floating bottom bar on phones
 * with at most five slots, the last one "Lainnya".
 *
 * It takes its destinations as props and knows nothing about any one application, because the
 * same two shapes were already hand-copied into SQ Hub, Kerja, Kirim and Sekretariat. Portal Organ
 * is the first caller; the other four should move onto it rather than keep their copies.
 */

export interface ShellNavItem {
  key: string;
  href: string;
  label: string;
  /** Shorter label for the bottom bar, where five tabs share 320 px. */
  shortLabel?: string;
  icon: LucideIcon;
}

export interface ShellNavGroup {
  label: string;
  items: ShellNavItem[];
}

/** The bar's slots. The fifth is "Lainnya" as soon as there is anything that does not fit. */
const SLOTS = 5;

export function ShellSidebar({
  groups,
  active,
  ariaLabel,
}: {
  groups: ShellNavGroup[];
  active: string | null;
  ariaLabel: string;
}) {
  return (
    <aside className="fixed bottom-0 left-0 top-16 z-30 hidden w-14 overflow-y-auto border-r border-border bg-sidebar px-2 py-4 md:block lg:w-[248px] lg:px-3">
      <nav aria-label={ariaLabel}>
        {groups
          .filter((group) => group.items.length > 0)
          .map((group) => (
            <div key={group.label} className="mb-5">
              <p className="mb-1.5 hidden px-3 text-[11px] font-bold uppercase tracking-[0.12em] text-muted-foreground lg:block">
                {group.label}
              </p>
              <ul className="space-y-0.5">
                {group.items.map((item) => (
                  <SidebarLink key={item.key} item={item} current={item.key === active} />
                ))}
              </ul>
            </div>
          ))}
      </nav>
    </aside>
  );
}

function SidebarLink({ item, current }: { item: ShellNavItem; current: boolean }) {
  const Icon = item.icon;
  return (
    <li>
      <a
        href={item.href}
        aria-current={current ? "page" : undefined}
        className={[
          "flex min-h-10 items-center justify-center gap-3 rounded-xl px-2.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:justify-start lg:px-3",
          current
            ? "bg-brand-primary-pale font-bold text-brand-primary-deep"
            : "font-semibold text-muted-foreground hover:bg-muted hover:text-foreground",
        ].join(" ")}
      >
        <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
        {/* On the icon rail the label has no room; it stays for screen readers and as a tooltip. */}
        <span className="sr-only lg:not-sr-only lg:min-w-0 lg:flex-1 lg:truncate" title={item.label}>
          {item.label}
        </span>
      </a>
    </li>
  );
}

/**
 * Phones. `items` is already in the order the bar should show them, because the order that reads
 * best in a sidebar is not the order that belongs in a thumb's reach: whatever the caller puts
 * first stays in the bar, and the rest fold into the sheet.
 */
export function ShellBottomNav({
  items,
  active,
  ariaLabel,
  previewOpen = false,
}: {
  items: ShellNavItem[];
  active: string | null;
  ariaLabel: string;
  /** Renders the sheet open, for tests and for looking at it. */
  previewOpen?: boolean;
}) {
  const [open, setOpen] = useState(previewOpen);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, rootRef, triggerRef);

  const needsMore = items.length > SLOTS;
  const direct = needsMore ? items.slice(0, SLOTS - 1) : items;
  const overflow = needsMore ? items.slice(SLOTS - 1) : [];
  const moreActive = overflow.some((item) => item.key === active);

  return (
    <div ref={rootRef} className="md:hidden">
      <nav
        aria-label={ariaLabel}
        className="fixed inset-x-3 z-40 flex rounded-2xl border border-border/80 bg-surface-raised p-1.5 shadow-[var(--shadow-raised)]"
        style={{ bottom: "max(0.75rem, env(safe-area-inset-bottom))" }}
      >
        {direct.map((item) => {
          const Icon = item.icon;
          const current = item.key === active;
          return (
            <a key={item.key} href={item.href} aria-current={current ? "page" : undefined} className={tabClass(current)}>
              <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
              <span className="truncate">{item.shortLabel ?? item.label}</span>
            </a>
          );
        })}
        {overflow.length > 0 ? (
          <button
            ref={triggerRef}
            type="button"
            aria-haspopup="dialog"
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
            className={tabClass(moreActive || open)}
          >
            <Ellipsis className="h-[18px] w-[18px]" aria-hidden="true" />
            <span className="truncate">Lainnya</span>
          </button>
        ) : null}
      </nav>

      {open ? (
        <>
          <button
            type="button"
            tabIndex={-1}
            aria-hidden="true"
            onClick={close}
            className="fixed inset-0 z-[60] cursor-default bg-black/35"
          />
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
                    <a
                      href={item.href}
                      aria-current={current ? "page" : undefined}
                      className={[
                        "flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm",
                        current ? "bg-brand-primary-pale font-bold text-brand-primary-deep" : "font-semibold text-foreground hover:bg-muted",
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
