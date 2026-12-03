import type { ReactNode } from "react";

import { BrandLockup } from "@/components/BrandLockup";

/** Centred card used by the Hub's full-page states (loading, not found, re-sign-in, unavailable). */
export function NeutralPage({ children }: { children: ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center px-5 py-10">
      <div className="w-full max-w-lg rounded-2xl border border-border/75 bg-surface-raised p-6 text-center shadow-[var(--shadow-raised)] sm:p-8">
        <div className="flex justify-center">
          <BrandLockup />
        </div>
        {children}
      </div>
    </main>
  );
}

/**
 * The generic 404. A non-administrator opening `/admin...` and anyone opening an unknown
 * `/admin/...` page see this same page, so it never discloses Admin SQ content.
 */
export function NotFoundPage() {
  return (
    <NeutralPage>
      <p className="mt-7 text-sm font-bold uppercase tracking-[0.16em] text-muted-foreground">404</p>
      <h1 className="mt-2 font-display text-2xl font-bold tracking-[-0.025em] text-brand-heading">Halaman tidak ditemukan</h1>
      <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-muted-foreground">Halaman yang Anda cari tidak tersedia.</p>
      <a href="/" className="mt-5 inline-flex rounded-xl bg-brand-primary px-4 py-2.5 text-sm font-bold text-brand-foreground shadow-[var(--shadow-button)]">Kembali ke SQ Hub</a>
    </NeutralPage>
  );
}
