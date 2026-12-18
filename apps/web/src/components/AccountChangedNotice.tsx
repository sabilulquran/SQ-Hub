import { useEffect, useState } from "react";

import { ACCOUNT_NOTICE_VISIBLE_MS, takeAccountNotice } from "@/gate";

interface AccountChangedNoticeProps {
  /** The application's cookie prefix, e.g. `sq_hub` or `sq_kerja` (HUB-IMPL-025 §3). */
  prefix: string;
  /** This application's name, as the person knows it. */
  aplikasi: string;
  /** Display name of the new session. Never a NIP, NIK, e-mail or username (§5). */
  nama: string;
}

/**
 * HUB-IMPL-025 §5: the one-time notice. The Akun SQ session in this browser changed and the
 * application followed it, so the person is told once, plainly, why the name at the top is
 * someone else's. It appears above the page's content, can be dismissed, and hides itself after
 * eight seconds.
 *
 * It is driven by `<prefix>_kabar_akun`, the one cookie of §3 that is not HttpOnly, and reading
 * it clears it: a reload never brings the notice back.
 */
export function AccountChangedNotice({ prefix, aplikasi, nama }: AccountChangedNoticeProps) {
  const [shown, setShown] = useState(false);

  useEffect(() => {
    if (!takeAccountNotice(prefix)) return;
    setShown(true);
    const timer = window.setTimeout(() => setShown(false), ACCOUNT_NOTICE_VISIBLE_MS);
    return () => window.clearTimeout(timer);
  }, [prefix]);

  if (!shown) return null;
  return <AccountChangedNoticeView aplikasi={aplikasi} nama={nama} onClose={() => setShown(false)} />;
}

/** The notice itself, without the cookie: what the person reads (§5). */
export function AccountChangedNoticeView({
  aplikasi,
  nama,
  onClose,
}: {
  aplikasi: string;
  nama: string;
  onClose?: () => void;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="kabar-akun"
      className="mx-auto mb-4 flex w-full max-w-6xl items-start gap-3 rounded-xl border border-border bg-surface-raised px-4 py-3 text-sm text-foreground"
    >
      <p className="min-w-0 flex-1">
        <strong className="font-semibold">Anda sekarang masuk sebagai {nama}.</strong>{" "}
        Akun SQ di peramban ini berganti, jadi {aplikasi} mengikutinya.
      </p>
      <button
        type="button"
        onClick={onClose}
        aria-label="Tutup pemberitahuan"
        className="shrink-0 rounded-lg px-2 py-1 text-xs font-semibold text-muted-foreground hover:bg-surface-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        Tutup
      </button>
    </div>
  );
}
