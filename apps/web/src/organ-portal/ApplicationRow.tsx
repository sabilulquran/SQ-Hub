import { ChevronRight } from "lucide-react";

import { STATUS_LABEL, type SuiteApplication } from "@/organ-portal/catalog";
import { headlineMetric, realSpark, sampleSpark, splitFigure } from "@/organ-portal/figures";
import { parseFigure } from "@/organ-portal/panels";
import { SourceMark, WITHHELD_SHORT } from "@/organ-portal/PanelView";
import { detailHref } from "@/organ-portal/routes";
import type { GovernanceSummary } from "@/types";

/**
 * One application as a row: status dot, name, its headline figure with the mark saying where that
 * figure came from, its trend if it has a real one, and a chevron into its page. Used by the
 * Ringkasan and by every destination (ORGAN-IMPL-001 §3.3).
 */

const STATUS_DOT: Record<SuiteApplication["status"], string> = {
  jalan: "bg-success-ink",
  terpasang: "bg-brand-primary",
  rancangan: "bg-muted-foreground/50",
};

export function ApplicationRow({
  application,
  summary,
  withheld,
}: {
  application: SuiteApplication;
  summary?: GovernanceSummary | undefined;
  /** ORGAN-IMPL-003: it reports, but not to this member; no sample figure stands in for it. */
  withheld?: "no_access" | "refused" | undefined;
}) {
  const metric = summary ? headlineMetric(summary) : undefined;
  const real = summary !== undefined && metric !== undefined;
  const figure = withheld
    ? { value: "—", label: WITHHELD_SHORT[withheld] }
    : metric ? splitFigure(metric.value, metric.unit) : { value: application.head.value, label: application.head.label };
  const spark = withheld
    ? null
    : real
      ? (metric ? realSpark(metric) : null)
      : sampleSpark(application.key, parseFigure(application.head.value));
  return (
    <a
      href={detailHref(application.key)}
      className="grid min-h-16 grid-cols-[minmax(0,1fr)_84px_16px] items-center gap-3 border-t border-border py-3 transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
          <span aria-hidden="true" className={["h-2 w-2 rounded-full", STATUS_DOT[application.status]].join(" ")} />
          <span className="text-[15px] font-semibold text-brand-heading">{application.name}</span>
          <span className="text-xs text-muted-foreground">{STATUS_LABEL[application.status]}</span>
        </span>
        <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[13px] text-muted-foreground">
          <strong className="font-semibold text-brand-heading">{figure.value}</strong>
          {metric && !withheld ? metric.label.toLowerCase() : figure.label}
          {withheld ? null : <SourceMark source={real ? "nyata" : "contoh"} />}
        </span>
      </span>
      <span className="block h-[30px] w-[84px]">
        {spark ? (
          <svg data-spark="true" aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none" className="block h-[30px] w-[84px]">
            <path d={spark.area} fill="var(--brand-primary)" fillOpacity={0.1} />
            <path
              d={spark.line}
              fill="none"
              stroke="var(--brand-primary)"
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
        ) : null}
      </span>
      <ChevronRight className="h-4 w-4 text-muted-foreground" strokeWidth={2} aria-hidden="true" />
    </a>
  );
}
