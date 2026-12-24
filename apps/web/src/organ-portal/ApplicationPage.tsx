import { BarChart3, ChevronLeft, ChevronRight } from "lucide-react";
import type { ReactNode } from "react";

import { AttentionList, SectionStamp } from "@/organ-portal/attention";
import { findApplication, STATUS_LABEL, type SuiteApplication } from "@/organ-portal/catalog";
import { realSpark, splitFigure } from "@/organ-portal/figures";
import { Figure, FigureRow, Panel, PanelChartView, SourceMark, withheldText } from "@/organ-portal/PanelView";
import { panelFromGovernanceChart } from "@/organ-portal/panels";
import { reportHref } from "@/organ-portal/routes";
import type { GovernanceSummary } from "@/types";

/**
 * ORGAN-IMPL-001 §3.2: one application's page. What the application really published comes
 * first and is marked `nyata`; the planned reports follow under a heading that says in words
 * that their figures are invented, so the two blocks can never be read as one.
 */

const STATUS_CHIP: Record<SuiteApplication["status"], string> = {
  jalan: "bg-success-soft text-success-ink",
  terpasang: "bg-brand-primary-pale text-brand-primary-deep",
  rancangan: "bg-muted text-muted-foreground",
};

export function ApplicationPage({
  applicationKey,
  summary,
  unreachable = false,
  withheld,
  detail,
}: {
  applicationKey: string;
  /** The application's own report, where it published one for this member. */
  summary?: GovernanceSummary | undefined;
  /**
   * The application was asked for its report and did not answer. Said plainly, in place of the
   * real figures — never filled in from the examples below, which measure nothing.
   */
  unreachable?: boolean;
  /** ORGAN-IMPL-003: it reports, but not to this member. Said plainly, never filled with examples. */
  withheld?: "no_access" | "refused" | undefined;
  detail?: ((applicationKey: string) => ReactNode) | undefined;
}) {
  const catalog = findApplication(applicationKey);
  const name = summary?.title ?? catalog?.name ?? applicationKey;
  const charts = (summary?.charts ?? []).map((chart) => ({ key: chart.key, title: chart.title, chart: panelFromGovernanceChart(chart) }));
  const figures = summary ? summary.metrics.filter((metric) => metric.tone !== "attention") : [];
  return (
    <>
      <a href="/" className="inline-flex h-8 items-center gap-1 rounded-lg pr-2 text-sm text-muted-foreground transition-colors hover:text-brand-heading">
        <ChevronLeft className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" /> Ringkasan
      </a>

      <header className="mt-3 flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h1 className="text-[28px] font-extrabold tracking-[-0.02em] text-brand-heading sm:text-[30px]">{name}</h1>
          {catalog ? (
            <span className={["rounded-full px-2.5 py-0.5 text-xs font-semibold", STATUS_CHIP[catalog.status]].join(" ")}>
              {STATUS_LABEL[catalog.status]}
            </span>
          ) : null}
          {summary ? <SectionStamp value={summary.dataAsOf} /> : null}
        </div>
        {catalog ? <p className="max-w-3xl text-[15px] leading-relaxed text-muted-foreground">{catalog.ket}</p> : null}
      </header>

      {withheld ? (
        <p className="mt-6 rounded-2xl border border-warning-ink/25 bg-warning-soft/20 px-5 py-4 text-sm text-brand-heading">
          {withheldText(name, withheld)} Yang di bawah ini hanya contoh bentuk laporannya, bukan angka sungguhan.
        </p>
      ) : null}

      {unreachable ? (
        <p className="mt-6 rounded-2xl border border-border bg-surface-raised px-5 py-4 text-sm text-muted-foreground">
          <span className="font-medium text-brand-heading">{name} belum dapat dimuat.</span> Angka sungguhannya tidak
          dapat diambil saat ini. Yang di bawah ini bukan penggantinya.
        </p>
      ) : null}

      {summary ? (
        <section aria-label={`Angka ${name}`} className="mt-6 flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[17px] font-semibold text-brand-heading">Yang dilaporkan {name} hari ini</h2>
            <SourceMark source="nyata" />
          </div>
          {figures.length > 0 ? (
            <FigureRow>
              {figures.map((metric) => {
                const figure = splitFigure(metric.value, metric.unit);
                const spark = realSpark(metric);
                return (
                  <Figure
                    key={metric.key}
                    label={metric.label}
                    value={figure.value}
                    sub={figure.label}
                    source="nyata"
                    spark={spark ? { line: spark.line, area: spark.area } : undefined}
                  />
                );
              })}
            </FigureRow>
          ) : null}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {charts.map((entry, index) =>
              entry.chart ? (
                <Panel key={entry.key} title={entry.title} source="nyata" span={index % 2 === 0 ? 7 : 5}>
                  <PanelChartView chart={entry.chart} />
                </Panel>
              ) : null,
            )}
            <div className="lg:col-span-5"><AttentionList summary={summary} /></div>
          </div>
        </section>
      ) : null}

      {catalog ? <PlannedSection application={catalog} reporting={summary !== undefined} /> : null}

      {summary ? detail?.(summary.applicationKey) : null}
    </>
  );
}

/**
 * The shape of the reports this application will publish. Everything in here is invented, which
 * the heading says in words before the first figure is reached, and every panel repeats with its
 * own mark.
 */
function PlannedSection({ application, reporting }: { application: SuiteApplication; reporting: boolean }) {
  const unbuilt = application.status === "rancangan";
  return (
    <section aria-label={`Bentuk laporan ${application.name}`} className="mt-10 flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-[17px] font-semibold text-brand-heading">Bentuk laporan yang direncanakan</h2>
          <SourceMark source="contoh" />
        </div>
        <p className="max-w-3xl text-[13px] leading-relaxed text-muted-foreground">
          {unbuilt
            ? `${application.name} belum dibangun. Semua angka di bawah ini rekaan, dibuat untuk memperlihatkan bentuk laporannya kelak.`
            : reporting
              ? `Angka di bawah ini rekaan, bukan angka ${application.name}. Yang sungguhan ada di bagian atas halaman ini.`
              : `${application.name} belum menerbitkan laporan ke portal ini. Semua angka di bawah ini rekaan.`}
        </p>
      </div>

      {!reporting && application.kpis.length > 0 ? (
        <div className="rounded-2xl border border-warning-ink/25 bg-warning-soft/20 p-5">
          <FigureRow>
            {application.kpis.map((kpi) => (
              <Figure
                key={kpi.label}
                label={kpi.label}
                value={kpi.value}
                sub={kpi.sub}
                source="contoh"
                attention={kpi.attention ?? false}
              />
            ))}
          </FigureRow>
        </div>
      ) : null}

      {application.panels.length > 0 ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {application.panels.map((panel, index) => (
            <Panel key={panel.title} title={panel.title} sub={panel.sub} source="contoh" span={panel.span ?? (index % 2 === 0 ? 7 : 5)}>
              <PanelChartView chart={panel.chart} />
            </Panel>
          ))}
        </div>
      ) : null}

      <div className="rounded-2xl border border-border bg-surface-raised p-5">
        <h3 className="text-[17px] font-semibold text-brand-heading">Laporan yang bisa dibuka</h3>
        <p className="mt-0.5 text-[13px] text-muted-foreground">
          Tiap baris satu halaman laporan, dengan grafik dan tabelnya.
        </p>
        <div className="mt-2 grid grid-cols-[repeat(auto-fit,minmax(304px,1fr))] gap-x-7">
          {application.reports.map((report) => (
            <a
              key={report.slug}
              href={reportHref(application.key, report.slug)}
              className="grid min-h-16 grid-cols-[36px_minmax(0,1fr)_16px] items-center gap-3 border-t border-border py-3 transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <span aria-hidden="true" className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-brand-primary-pale text-brand-primary-deep">
                <BarChart3 className="h-[18px] w-[18px]" strokeWidth={2.2} />
              </span>
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-[15px] font-semibold text-brand-heading">{report.title}</span>
                  <SourceMark source="contoh" />
                </span>
                <span className="text-[13px] leading-snug text-muted-foreground">{report.desc}</span>
              </span>
              <ChevronRight className="h-4 w-4 text-muted-foreground" strokeWidth={2} aria-hidden="true" />
            </a>
          ))}
        </div>
      </div>
    </section>
  );
}
