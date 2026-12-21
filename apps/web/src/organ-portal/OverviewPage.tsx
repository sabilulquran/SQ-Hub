import { ChevronRight, TriangleAlert } from "lucide-react";

import { CATALOG_CHECKED_ON, STATUS_LABEL, SUITE_APPLICATIONS, suiteCounts, type SuiteApplication } from "@/organ-portal/catalog";
import { headlineMetric, realSpark, sampleSpark, splitFigure } from "@/organ-portal/figures";
import { formatDay } from "@/organ-portal/format";
import { alertItems, gridPanels, heroItems, SPANS } from "@/organ-portal/overview";
import { Panel, PanelChartView, SourceLegend, SourceMark } from "@/organ-portal/PanelView";
import { parseFigure } from "@/organ-portal/panels";
import { detailHref } from "@/organ-portal/routes";
import type { GovernanceSummary } from "@/types";

/**
 * ORGAN-IMPL-001 §3.2: the Ringkasan of the Portal Organ, from the design the owner approved on
 * 21 Dec 2026. What goes on it, and in what order, is decided in `overview.ts`.
 */

export function OverviewPage({ summaries }: { summaries: GovernanceSummary[] }) {
  const live = new Set(summaries.map((summary) => summary.applicationKey));
  const hero = heroItems(summaries);
  const alerts = alertItems(summaries);
  const panels = gridPanels(summaries);
  const counts = suiteCounts(live);
  return (
    <>
      {hero.length > 0 ? (
        <section
          aria-label="Keadaan yayasan hari ini"
          className="mt-6 flex flex-col gap-5 rounded-3xl bg-brand-primary p-6 text-brand-foreground"
        >
          <div className="flex flex-col gap-1">
            <h2 className="text-[26px] font-extrabold tracking-[-0.02em] sm:text-[28px]">Keadaan yayasan hari ini</h2>
            <p className="text-[15px] leading-relaxed text-brand-foreground/85">
              Ketuk salah satu angka untuk membuka rinciannya.
            </p>
          </div>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-x-7 gap-y-5">
            {hero.map((item) => (
              <a
                key={item.key}
                href={detailHref(item.key)}
                className="flex flex-col gap-0.5 border-t border-brand-foreground/25 pt-3.5 text-brand-foreground transition-colors hover:border-brand-foreground/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-foreground"
              >
                <span className="flex flex-wrap items-center gap-2 text-[13px] text-brand-foreground/85">
                  {item.name}
                  <SourceMark source={item.source} />
                </span>
                <span className="flex flex-wrap items-baseline gap-2">
                  <span className="text-[42px] leading-[1.1] font-extrabold tracking-[-0.03em] tabular-nums">{item.value}</span>
                  {item.label ? <span className="text-sm">{item.label}</span> : null}
                </span>
                <span className="text-[13px] text-brand-foreground/85">{item.note}</span>
                {item.spark ? (
                  <svg data-spark="true" aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none" className="mt-2 block h-[52px] w-full">
                    <path d={item.spark.area} fill="currentColor" fillOpacity={0.14} />
                    <path
                      d={item.spark.line}
                      fill="none"
                      stroke="currentColor"
                      strokeOpacity={0.7}
                      strokeWidth={2}
                      strokeLinejoin="round"
                      strokeLinecap="round"
                      vectorEffect="non-scaling-stroke"
                    />
                  </svg>
                ) : null}
              </a>
            ))}
          </div>
          <SourceLegend className="border-t border-brand-foreground/25 pt-4 text-brand-foreground/85" />
        </section>
      ) : null}

      {alerts.length > 0 ? (
        <section aria-label="Perlu perhatian" className="mt-5 rounded-2xl border border-border bg-surface-raised p-5">
          <h2 className="text-[17px] font-semibold text-brand-heading">Perlu perhatian</h2>
          <p className="mt-0.5 text-[13px] text-muted-foreground">
            Hal yang menyimpang dari yang seharusnya. Ketuk untuk membuka laporannya.
          </p>
          <div className="mt-2 grid grid-cols-[repeat(auto-fit,minmax(272px,1fr))] gap-x-7">
            {alerts.map((alert) => (
              <a
                key={alert.key}
                href={alert.href}
                className="grid min-h-[60px] grid-cols-[36px_minmax(0,1fr)_16px] items-center gap-3 border-t border-border py-3 transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <span aria-hidden="true" className="flex h-9 w-9 items-center justify-center rounded-full bg-warning-soft text-warning-ink">
                  <TriangleAlert className="h-[18px] w-[18px]" strokeWidth={2.4} />
                </span>
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-[15px] leading-snug text-brand-heading">
                    <strong className="font-semibold">{alert.value}</strong> {alert.text}
                  </span>
                  <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    {alert.application}
                    <SourceMark source={alert.source} />
                  </span>
                </span>
                <ChevronRight className="h-4 w-4 text-muted-foreground" strokeWidth={2} aria-hidden="true" />
              </a>
            ))}
          </div>
        </section>
      ) : null}

      {panels.length > 0 ? (
        <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-12">
          {panels.map((panel, index) => (
            <Panel
              key={panel.key}
              kicker={panel.kicker}
              title={panel.title}
              sub={panel.sub || undefined}
              source={panel.source}
              span={SPANS[index % SPANS.length]}
              href={panel.href}
            >
              <PanelChartView chart={panel.chart} />
            </Panel>
          ))}
        </div>
      ) : null}

      <section aria-label="Semua aplikasi" className="mt-5 rounded-2xl border border-border bg-surface-raised p-5">
        <h2 className="text-[17px] font-semibold text-brand-heading">Semua aplikasi</h2>
        <p className="mt-0.5 text-[13px] leading-relaxed text-muted-foreground">
          {SUITE_APPLICATIONS.length} aplikasi SQ Suite: {counts.diProduction} sudah di production,{" "}
          {counts.laporanNyata} melaporkan angka nyata ke portal ini, {counts.belumDibangun} belum dibangun. Yang belum
          melapor menampilkan contoh bentuk laporannya — {counts.contohLaporan} contoh laporan seluruhnya. Status
          aplikasi diperiksa ke production pada {formatDay(CATALOG_CHECKED_ON)}.
        </p>
        <div className="mt-2 grid grid-cols-[repeat(auto-fit,minmax(288px,1fr))] gap-x-7">
          {SUITE_APPLICATIONS.map((application) => (
            <ApplicationRow
              key={application.key}
              application={application}
              summary={summaries.find((summary) => summary.applicationKey === application.key)}
            />
          ))}
        </div>
      </section>
    </>
  );
}

const STATUS_DOT: Record<SuiteApplication["status"], string> = {
  jalan: "bg-success-ink",
  terpasang: "bg-brand-primary",
  rancangan: "bg-muted-foreground/50",
};

function ApplicationRow({ application, summary }: { application: SuiteApplication; summary?: GovernanceSummary | undefined }) {
  const metric = summary ? headlineMetric(summary) : undefined;
  const real = summary !== undefined && metric !== undefined;
  const figure = metric ? splitFigure(metric.value, metric.unit) : { value: application.head.value, label: application.head.label };
  const spark = real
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
          {metric ? metric.label.toLowerCase() : figure.label}
          <SourceMark source={real ? "nyata" : "contoh"} />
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
