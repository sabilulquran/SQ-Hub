import { deliverySentence, deliveryTone, KIND, sentCopySentence, sentCopyTone, type MailDelivery } from "@/mail-delivery";

/** HUB-IMPL-028 §5 — tampilan catatan kiriman; kalimatnya ada di `mail-delivery.ts`. */

const TONE: Record<"ok" | "warn" | "bad", string> = {
  ok: "border-l-4 border-l-emerald-500",
  warn: "border-l-4 border-l-amber-500",
  bad: "border-l-4 border-l-rose-500",
};

function when(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" });
}

export function MailDeliveryList({ deliveries, mode }: { deliveries: MailDelivery[]; mode: string }) {
  return (
    <div className="mt-4">
      <h3 className="font-display text-sm font-bold">Riwayat kiriman surel</h3>
      {mode === "keycloak" ? (
        <p className="mt-1 text-xs leading-5 text-muted-foreground">
          Surel masih dikirim oleh Akun SQ, jadi yang tercatat hanya bahwa permintaannya diserahkan.
          Balasan server surat baru tersimpan setelah pengiriman dipindahkan ke SQ Hub.
        </p>
      ) : null}
      {deliveries.length === 0 ? (
        <p className="mt-2 text-xs text-muted-foreground">Belum ada surel yang dikirim untuk akun ini.</p>
      ) : (
        <ul className="mt-2 space-y-2">
          {deliveries.map((delivery) => (
            <li key={delivery.id} className={`rounded-lg bg-surface p-3 ${TONE[deliveryTone(delivery)]}`}>
              <p className="text-xs font-semibold">
                {KIND[delivery.kind]} ke {delivery.toMasked} · {when(delivery.occurredAt)}
              </p>
              <p className="mt-1 text-xs leading-5">{deliverySentence(delivery)}</p>
              {sentCopySentence(delivery.sentCopy) ? (
                <p
                  className={`mt-1 text-xs leading-5 ${
                    sentCopyTone(delivery.sentCopy) === "warn" ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground"
                  }`}
                >
                  {sentCopySentence(delivery.sentCopy)}
                </p>
              ) : null}
              {delivery.serverReply ? (
                <p className="mt-1 break-words font-mono text-[11px] leading-4 text-muted-foreground">
                  Balasan server: {delivery.serverReply}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
