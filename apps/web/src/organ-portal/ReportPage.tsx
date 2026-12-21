import { ChevronLeft, ChevronRight, EyeOff } from "lucide-react";

import { reportChart, type SuiteApplication, type SuiteReport } from "@/organ-portal/catalog";
import { Panel, PanelChartView, SourceMark } from "@/organ-portal/PanelView";
import { detailHref } from "@/organ-portal/routes";

/**
 * ORGAN-IMPL-001 §3.2: one report, the third level of the Portal Organ. Every figure on this
 * page is invented — a report page exists only where the application does not publish the report
 * yet — so the page says so above the first figure and marks the chart and the table themselves.
 */
export function ReportPage({ application, report }: { application: SuiteApplication; report: SuiteReport }) {
  const chart = reportChart(report);
  return (
    <>
      <nav aria-label="Jejak halaman" className="flex flex-wrap items-center gap-1 text-sm">
        <a href="/" className="inline-flex h-8 items-center rounded-lg px-1 text-brand-primary-deep transition-colors hover:bg-brand-primary-pale">
          Ringkasan
        </a>
        <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" strokeWidth={2} aria-hidden="true" />
        <a href={detailHref(application.key)} className="inline-flex h-8 items-center rounded-lg px-1 text-brand-primary-deep transition-colors hover:bg-brand-primary-pale">
          {application.name}
        </a>
        <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" strokeWidth={2} aria-hidden="true" />
        <span className="px-1 font-semibold text-brand-heading">{report.title}</span>
      </nav>

      <header className="mt-3 flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h1 className="text-[28px] font-extrabold tracking-[-0.02em] text-brand-heading sm:text-[30px]">{report.title}</h1>
          <SourceMark source="contoh" />
        </div>
        <p className="max-w-3xl text-[15px] leading-relaxed text-muted-foreground">{report.desc}</p>
        <p className="max-w-3xl text-[13px] leading-relaxed text-warning-ink">
          Semua angka di halaman ini rekaan. Laporan ini belum diterbitkan {application.name}; yang ditampilkan adalah
          bentuknya, bukan data Yayasan.
        </p>
      </header>

      {chart ? (
        <div className="mt-5 grid grid-cols-1 lg:grid-cols-12">
          <Panel title={chart.title} sub="Diambil dari tabel di bawah." source="contoh" span={12}>
            <PanelChartView chart={chart.chart} />
          </Panel>
        </div>
      ) : null}

      <div className="mt-4 overflow-x-auto rounded-2xl border border-warning-ink/25 bg-warning-soft/20">
        <table className="w-full min-w-[520px] border-separate border-spacing-0 text-sm">
          <caption className="px-4 pt-4 text-left text-[13px] font-semibold text-warning-ink">
            {report.title} — contoh, angka rekaan
          </caption>
          <thead>
            <tr>
              {report.columns.map((column) => (
                <th
                  key={column}
                  scope="col"
                  className="border-b border-border bg-muted/50 px-3 py-2.5 text-left text-xs font-semibold text-muted-foreground"
                >
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {report.rows.map((row, index) => (
              <tr key={`${report.slug}-${index}`}>
                {row.map((cell, cellIndex) => (
                  <td
                    key={`${report.columns[cellIndex] ?? cellIndex}`}
                    className={[
                      "px-3 py-2.5 align-top text-brand-heading",
                      index === report.rows.length - 1 ? "" : "border-b border-border",
                    ].join(" ")}
                  >
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {report.next || report.hidden ? (
        <div className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(256px,1fr))] gap-4">
          {report.next ? (
            <div className="flex flex-col gap-1.5 rounded-2xl bg-brand-primary-pale p-[18px] text-brand-primary-deep">
              <span className="text-[13px] font-bold">Mengetuk satu baris akan membuka</span>
              <span className="text-[15px] leading-snug">{report.next.desc}</span>
              <code className="font-mono text-[13px] break-all opacity-80">{report.next.route}</code>
              <span className="text-xs opacity-80">Tingkat ketiga ini belum dibangun.</span>
            </div>
          ) : null}
          {report.hidden ? (
            <div className="flex flex-col gap-1.5 rounded-2xl border border-border bg-surface-raised p-[18px]">
              <span className="flex items-center gap-2 text-[13px] font-bold text-brand-heading">
                <EyeOff className="h-4 w-4 text-muted-foreground" strokeWidth={2} aria-hidden="true" />
                Tidak ditampilkan di portal
              </span>
              <span className="text-sm leading-snug text-muted-foreground">{report.hidden}</span>
            </div>
          ) : null}
        </div>
      ) : null}

      <a
        href={detailHref(application.key)}
        className="mt-5 inline-flex h-11 items-center gap-1 self-start rounded-full border border-border bg-surface-raised px-4 text-sm font-medium text-brand-heading transition-colors hover:bg-muted"
      >
        <ChevronLeft className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
        Kembali ke {application.name}
      </a>
    </>
  );
}
