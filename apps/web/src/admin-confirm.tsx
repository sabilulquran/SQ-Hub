import { useEffect, useRef, type ReactNode } from "react";

/**
 * Admin SQ confirmation in place of the browser's native `window.confirm`/`window.prompt`.
 *
 * UX-FLOW-001 ("konfirmasi kecil di tempat yang menggantikan tombolnya sendiri"): the action
 * button is replaced by a short question with `Batal` and the confirming button, the same pattern
 * Akun SQ uses for ending sessions (AccountPage.tsx). Focus moves to `Batal` when it appears, so a
 * keyboard user lands on the safe choice, and Escape cancels.
 */
export function InlineConfirm({
  question,
  confirmLabel,
  tone = "danger",
  busy = false,
  focusCancel = true,
  onCancel,
  onConfirm,
  children,
}: {
  question: string;
  confirmLabel: string;
  tone?: "danger" | "neutral";
  busy?: boolean;
  /** False when `children` holds a field that takes focus itself (for example a reason). */
  focusCancel?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  /** Extra content between the question and the buttons, for example a reason field. */
  children?: ReactNode;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (focusCancel) cancelRef.current?.focus();
    // Only when the confirmation appears.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const danger = tone === "danger";
  return (
    <div
      role="group"
      aria-label={question}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        // Escape answers "Batal" here and does not also close the pop-up behind.
        event.preventDefault();
        event.stopPropagation();
        onCancel();
      }}
      className={[
        "flex max-w-full flex-wrap items-center gap-2 rounded-xl border px-3 py-2",
        danger ? "border-danger-line bg-danger-soft" : "border-border bg-muted/50",
      ].join(" ")}
    >
      <span className={["text-xs font-semibold", danger ? "text-danger-ink" : "text-foreground"].join(" ")}>{question}</span>
      {children}
      <span className="flex flex-wrap gap-2">
        <button ref={cancelRef} type="button" onClick={onCancel} disabled={busy} className={confirmCancelButton}>
          Batal
        </button>
        <button type="button" onClick={onConfirm} disabled={busy} className={danger ? confirmDangerButton : confirmNeutralButton}>
          {confirmLabel}
        </button>
      </span>
    </div>
  );
}

const confirmCancelButton =
  "inline-flex min-h-10 items-center justify-center rounded-xl border border-border bg-surface-raised px-3 py-2 text-xs font-bold text-brand-primary-deep disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const confirmDangerButton =
  "inline-flex min-h-10 items-center justify-center rounded-xl border border-danger-line bg-surface-raised px-3 py-2 text-xs font-bold text-danger-ink hover:bg-danger-soft disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger-line";
const confirmNeutralButton =
  "inline-flex min-h-10 items-center justify-center rounded-xl bg-brand-primary px-3 py-2 text-xs font-bold text-brand-foreground disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Danger tone for an action button that removes access or disables an identity (Design C: danger). */
export const adminDangerButton =
  "inline-flex min-h-11 items-center gap-2 rounded-xl border border-danger-line bg-danger-soft px-4 py-2.5 text-sm font-bold text-danger-ink disabled:cursor-not-allowed disabled:opacity-50";
