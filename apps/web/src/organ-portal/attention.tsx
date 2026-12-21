import { formatValue } from "@/governance/chartModel";
import { formatStamp } from "@/organ-portal/format";
import { sameCondition } from "@/organ-portal/overview";
import type { GovernanceSummary } from "@/types";

/** ORGAN-IMPL-001 §3: what an application says needs a look, and when its figures were taken. */

/** What needs a look: metrics marked attention plus the application's own attention items. */
export function attentionRows(summary: GovernanceSummary) {
  const own = summary.attention ?? [];
  return [
    ...summary.metrics
      // An application may flag one condition both ways; its own entry carries the link, so it wins.
      .filter((metric) => metric.tone === "attention" && !own.some((item) => sameCondition(item.label, metric.label)))
      .map((metric) => ({ key: `metric-${metric.key}`, label: metric.label, value: formatValue(metric.value, metric.unit), href: null as string | null })),
    ...own.map((item, index) => ({ key: `item-${index}`, label: item.label, value: formatValue(item.count), href: item.href })),
  ];
}

export function SectionStamp({ value }: { value: string }) {
  return <span className="font-mono text-xs tabular-nums text-muted-foreground">Data per {formatStamp(value)}</span>;
}

export function AttentionList({ summary, emptyText = "Tidak ada yang perlu perhatian" }: { summary: GovernanceSummary; emptyText?: string }) {
  const rows = attentionRows(summary);
  return (
    <div className="rounded-xl border border-border bg-surface-raised p-5">
      <h3 className="text-sm font-medium text-brand-heading">Perlu perhatian</h3>
      {rows.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">{emptyText}</p>
      ) : (
        <ul className="mt-2 divide-y divide-border">
          {rows.map((row) => (
            <li key={row.key} className="flex items-start justify-between gap-4 py-3 text-sm">
              <span className="flex min-w-0 items-start gap-2.5">
                <span aria-hidden="true" className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-accent-orange" />
                <span className="text-foreground">{row.label}</span>
              </span>
              <span className="shrink-0 tabular-nums font-medium text-brand-heading">{row.value}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
