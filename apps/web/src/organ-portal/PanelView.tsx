import { ChevronRight, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";

import {
  areaView,
  barRows,
  colViews,
  formatCount,
  funnelRows,
  heatRows,
  ringDash,
  segParts,
  type PanelChart,
} from "@/organ-portal/panels";

/**
 * ORGAN-IMPL-001 §3.3: the Portal Organ dashboard's drawing, from the design the owner approved
 * on 21 Dec 2026.
 *
 * One rule governs everything here. A figure is either something an application really published
 * or an invented example, and the reader must be able to tell which at a glance, without
 * hovering and without reading a note elsewhere on the page. So `source` is required on every
 * component that shows a figure: there is no way to draw an unmarked number.
 */

/** Where a figure came from. Required wherever one is drawn; absence is never the answer. */
export type FigureSource = "nyata" | "contoh";

/**
 * ORGAN-IMPL-003: why an application that does report shows no figure for this member, in plain
 * words. Its sample figures are never shown in its place.
 */
export function withheldText(name: string, reason: "no_access" | "refused"): string {
  return reason === "no_access"
    ? `Akun Anda belum diberi akses ke ${name}, jadi angkanya belum bisa ditampilkan. Minta admin SQ Hub memulihkan akses Anda di halaman Organ Yayasan.`
    : `${name} belum mengizinkan akun Anda membaca ringkasannya, jadi angkanya belum bisa ditampilkan. Pengelola ${name} perlu memeriksanya.`;
}

export const WITHHELD_SHORT: Record<"no_access" | "refused", string> = {
  no_access: "belum ada akses",
  refused: "ditolak aplikasinya",
};

const SOURCE_MARK: Record<FigureSource, { label: string; className: string }> = {
  nyata: { label: "nyata", className: "bg-success-soft text-success-ink" },
  contoh: { label: "contoh", className: "bg-warning-soft text-warning-ink" },
};

/**
 * The standing mark on a figure. Green says the application published it; amber says it was
 * invented to show the shape of a report that does not exist yet.
 */
export function SourceMark({ source, className = "" }: { source: FigureSource; className?: string }) {
  const mark = SOURCE_MARK[source];
  return (
    <span className={["rounded-full px-2 py-px text-[11px] font-bold whitespace-nowrap", mark.className, className].join(" ")}>
      {mark.label}
    </span>
  );
}

/**
 * The line that teaches the two marks, so neither has to be guessed at. It sets no colour of its
 * own: the caller owns the surface, and a default here would quietly win over what it passes.
 */
export function SourceLegend({ className = "" }: { className?: string }) {
  return (
    <p className={["flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]", className].join(" ")}>
      <SourceMark source="nyata" />
      <span>angka sungguhan dari aplikasinya.</span>
      <SourceMark source="contoh" className="ml-1" />
      <span>angka rekaan, untuk memperlihatkan bentuk laporannya. Bukan data Yayasan.</span>
    </p>
  );
}

/**
 * One panel of the dashboard. The tag sits in the header, above the drawing, so it is read
 * before the figures and not after them.
 */
export function Panel({
  kicker,
  title,
  sub,
  source,
  span = 12,
  href,
  children,
}: {
  kicker?: string | undefined;
  title: string;
  sub?: string | undefined;
  source: FigureSource;
  /** Width in a twelve-column grid on a wide screen; every panel is full width on a narrow one. */
  span?: 4 | 5 | 7 | 12;
  href?: string | undefined;
  children: ReactNode;
}) {
  const spans: Record<number, string> = { 4: "lg:col-span-4", 5: "lg:col-span-5", 7: "lg:col-span-7", 12: "lg:col-span-12" };
  return (
    <section
      data-source={source}
      className={[
        "flex min-w-0 flex-col gap-3.5 rounded-2xl border p-5",
        source === "contoh" ? "border-warning-ink/25 bg-warning-soft/20" : "border-border bg-surface-raised",
        spans[span],
      ].join(" ")}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {kicker ? <span className="text-xs font-bold text-muted-foreground">{kicker}</span> : null}
            <SourceMark source={source} />
          </div>
          <h3 className="mt-0.5 text-[17px] font-semibold tracking-[-0.01em] text-brand-heading">{title}</h3>
          {sub ? <p className="mt-0.5 text-[13px] leading-snug text-muted-foreground">{sub}</p> : null}
        </div>
        {href ? (
          <a
            href={href}
            className="inline-flex h-11 shrink-0 items-center gap-1 rounded-full bg-muted px-3 text-[13px] font-medium text-brand-heading transition-colors hover:bg-brand-primary-pale focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Buka
            <ChevronRight className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
          </a>
        ) : null}
      </div>
      {children}
    </section>
  );
}

/** The drawing itself, whichever of the nine shapes it is. */
export function PanelChartView({ chart }: { chart: PanelChart }) {
  switch (chart.kind) {
    case "area":
      return <AreaChart chart={chart} />;
    case "funnel":
      return <FunnelChart chart={chart} />;
    case "seg":
      return <SegChart chart={chart} />;
    case "bars":
      return <BarsChart chart={chart} />;
    case "cols":
      return <ColsChart chart={chart} />;
    case "heat":
      return <HeatChart chart={chart} />;
    case "ring":
      return <RingChart chart={chart} />;
    case "meters":
      return <MetersChart chart={chart} />;
  }
}

function AreaChart({ chart }: { chart: Extract<PanelChart, { kind: "area" }> }) {
  const view = areaView(chart);
  const first = view.series[0];
  return (
    <div className="flex flex-col gap-2" data-chart="area">
      {view.series.length > 1 ? (
        <div className="flex flex-wrap gap-x-[18px] gap-y-1">
          {view.series.map((series) => (
            <span key={series.label} className="inline-flex items-center gap-1.5 text-[13px] text-brand-heading">
              <span aria-hidden="true" className="h-[3px] w-3.5 rounded-sm" style={{ background: series.color }} />
              {series.label} <strong className="tabular-nums">{series.endValue}</strong>
            </span>
          ))}
        </div>
      ) : null}
      <div className="flex gap-2">
        <div className="relative h-[170px] w-12 shrink-0">
          {view.grid.map((rule) => (
            <span
              key={rule.top}
              className="absolute right-0 -translate-y-1/2 text-[11px] tabular-nums whitespace-nowrap text-muted-foreground"
              style={{ top: rule.top }}
            >
              {rule.label}
            </span>
          ))}
        </div>
        <div className="relative h-[170px] min-w-0 flex-1">
          {view.grid.map((rule) => (
            <span key={rule.top} className="absolute inset-x-0 border-t border-border" style={{ top: rule.top }} />
          ))}
          <svg
            aria-hidden="true"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="absolute inset-0 h-full w-full overflow-visible"
          >
            {view.filled && first ? <path d={first.path.area} fill={first.color} fillOpacity={0.12} /> : null}
            {[...view.series].reverse().map((series) => (
              <path
                key={series.label}
                d={series.path.line}
                fill="none"
                stroke={series.color}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            ))}
          </svg>
          {view.series.map((series) => (
            <span
              key={series.label}
              title={`${series.label}: ${series.endValue}`}
              className="absolute left-full -mt-1.5 -ml-1.5 h-2 w-2 rounded-full border-2 border-surface-raised"
              style={{ top: `${series.path.last.y.toFixed(1)}%`, background: series.color }}
            />
          ))}
          {view.series.length === 1 && first ? (
            <span
              className="absolute right-2.5 -translate-y-[135%] rounded-md bg-surface-raised px-1 text-[13px] font-bold tabular-nums text-brand-heading"
              style={{ top: `${first.path.last.y.toFixed(1)}%` }}
            >
              {first.endValue}
            </span>
          ) : null}
        </div>
      </div>
      <div className="relative ml-14 h-4">
        {view.ticks.map((tick) => (
          <span
            key={tick.label}
            className="absolute text-[11px] whitespace-nowrap text-muted-foreground"
            style={{ left: tick.left, transform: tick.anchor === "end" ? "translateX(-100%)" : "translateX(-50%)" }}
          >
            {tick.label}
          </span>
        ))}
      </div>
      <table className="sr-only">
        <caption>Angka di balik grafik</caption>
        <thead>
          <tr>
            <th scope="col">Periode</th>
            {chart.series.map((series) => <th key={series.label} scope="col">{series.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {chart.periods.map((period, index) => (
            <tr key={period}>
              <th scope="row">{period}</th>
              {chart.series.map((series) => <td key={series.label}>{formatCount(series.values[index] ?? 0)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function FunnelChart({ chart }: { chart: Extract<PanelChart, { kind: "funnel" }> }) {
  return (
    <div className="flex flex-col gap-2.5" data-chart="funnel">
      {funnelRows(chart).map((row) => (
        <div key={row.label} className="grid grid-cols-[minmax(92px,30%)_minmax(0,1fr)_52px] items-center gap-3">
          <span className="flex min-w-0 flex-col">
            <span className="text-sm font-medium text-brand-heading">{row.label}</span>
            <span className="text-xs text-muted-foreground">{row.sub}</span>
          </span>
          <span className="flex justify-center">
            <span className="block h-6 rounded" style={{ width: row.width, background: row.color }} />
          </span>
          <span className="text-right text-[15px] font-bold tabular-nums text-brand-heading">{row.value}</span>
        </div>
      ))}
    </div>
  );
}

function SegChart({ chart }: { chart: Extract<PanelChart, { kind: "seg" }> }) {
  const parts = segParts(chart);
  return (
    <div className="flex flex-col gap-3.5" data-chart="seg">
      <div className="flex h-7 gap-0.5">
        {parts.map((part) => (
          <span
            key={part.label}
            title={`${part.label}: ${part.value} (${part.share})`}
            className="flex min-w-[3px] items-center overflow-hidden rounded text-xs font-bold whitespace-nowrap"
            style={{ flex: `${part.flex} 1 0%`, background: part.color, color: part.onColor, padding: part.showShare ? "0 8px" : 0 }}
          >
            {part.showShare ? part.share : null}
          </span>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
        {parts.map((part) => (
          <span key={part.label} className="flex min-w-0 items-center gap-2 text-[13px] text-brand-heading">
            <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: part.color }} />
            <span className="min-w-0 truncate">{part.label}</span>
            <strong className="ml-auto tabular-nums whitespace-nowrap">{part.value}</strong>
          </span>
        ))}
      </div>
    </div>
  );
}

function BarsChart({ chart }: { chart: Extract<PanelChart, { kind: "bars" }> }) {
  return (
    <div className="flex flex-col gap-2.5" data-chart="bars">
      {barRows(chart).map((row) => (
        <div key={row.label} className="grid min-h-6 grid-cols-[minmax(88px,32%)_minmax(0,1fr)_auto] items-center gap-3">
          <span className="text-sm text-brand-heading">{row.label}</span>
          <span className="block">
            <span className="block h-3.5 rounded-r bg-brand-primary" style={{ width: row.width }} />
          </span>
          <span className="text-sm font-bold tabular-nums text-brand-heading">{row.value}</span>
        </div>
      ))}
    </div>
  );
}

function ColsChart({ chart }: { chart: Extract<PanelChart, { kind: "cols" }> }) {
  const cols = colViews(chart);
  return (
    <div data-chart="cols">
      <div className="flex h-[170px] items-end gap-1.5 border-b border-muted-foreground/40">
        {cols.map((col) => (
          <div key={col.label} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
            <span className="text-[13px] font-bold tabular-nums text-brand-heading">{col.value}</span>
            <span className="block w-6 max-w-[70%] rounded-t bg-brand-primary" style={{ height: col.height }} />
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-1.5">
        {cols.map((col) => (
          <span key={col.label} className="min-w-0 flex-1 truncate text-center text-xs text-muted-foreground">
            {col.label}
          </span>
        ))}
      </div>
    </div>
  );
}

function HeatChart({ chart }: { chart: Extract<PanelChart, { kind: "heat" }> }) {
  const grid = { gridTemplateColumns: `minmax(84px, 1.5fr) repeat(${chart.columns.length}, minmax(0, 1fr))` };
  return (
    <div className="flex flex-col gap-1 overflow-x-auto" data-chart="heat">
      <div className="grid min-w-[380px] items-center gap-1" style={grid}>
        <span />
        {chart.columns.map((column) => (
          <span key={column} className="text-center text-xs text-muted-foreground">{column}</span>
        ))}
      </div>
      {heatRows(chart).map((row) => (
        <div key={row.label} className="grid min-w-[380px] items-center gap-1" style={grid}>
          <span className="min-w-0 truncate text-[13px] text-brand-heading">{row.label}</span>
          {row.cells.map((cell, index) => (
            <span
              key={`${row.label}-${chart.columns[index] ?? index}`}
              title={cell.title}
              className="flex h-8 items-center justify-center rounded-md text-xs font-semibold tabular-nums"
              style={{ background: cell.background, color: cell.onBackground }}
            >
              {cell.text}
            </span>
          ))}
        </div>
      ))}
      <div className="mt-1.5 flex items-center gap-1.5 text-xs text-muted-foreground">
        lebih rendah
        <span aria-hidden="true" className="flex gap-0.5">
          {[18, 36, 56, 76, 100].map((share) => (
            <span
              key={share}
              className="h-2 w-[18px] rounded-sm"
              style={{ background: `color-mix(in oklab, var(--brand-primary-deep) ${share}%, var(--surface-raised))` }}
            />
          ))}
        </span>
        lebih tinggi
      </div>
    </div>
  );
}

function RingChart({ chart }: { chart: Extract<PanelChart, { kind: "ring" }> }) {
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-4" data-chart="ring">
      <div className="relative h-[136px] w-[136px] shrink-0">
        <svg aria-hidden="true" viewBox="0 0 100 100" className="block h-full w-full">
          <circle cx="50" cy="50" r="42" fill="none" stroke="var(--brand-primary-pale)" strokeWidth="10" />
          <circle
            cx="50"
            cy="50"
            r="42"
            fill="none"
            stroke="var(--brand-primary)"
            strokeWidth="10"
            strokeLinecap="round"
            strokeDasharray={ringDash(chart.percent)}
            transform="rotate(-90 50 50)"
          />
        </svg>
        <div className="absolute inset-0 flex items-center justify-center text-[30px] font-extrabold tracking-[-0.02em] tabular-nums text-brand-heading">
          {chart.percent}%
        </div>
      </div>
      <div className="flex min-w-0 flex-1 basis-44 flex-col gap-3">
        <span className="text-sm font-medium text-brand-heading">{chart.caption}</span>
        {chart.items.map((item) => (
          <div key={item.label} className="flex flex-col gap-1">
            <span className="flex items-baseline justify-between gap-2 text-[13px] text-brand-heading">
              <span className="min-w-0 truncate">{item.label}</span>
              <strong className="tabular-nums whitespace-nowrap">{item.percent}%</strong>
            </span>
            <span className="block h-2 rounded-full bg-brand-primary-pale">
              <span className="block h-2 rounded-full bg-brand-primary" style={{ width: `${item.percent}%` }} />
            </span>
            <span className="text-xs text-muted-foreground">{item.note}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function MetersChart({ chart }: { chart: Extract<PanelChart, { kind: "meters" }> }) {
  return (
    <div className="flex flex-col gap-3.5" data-chart="meters">
      {chart.items.map((item) => (
        <div key={item.label} className="flex flex-col gap-1.5">
          <span className="flex items-baseline justify-between gap-2">
            <span className="min-w-0 text-sm font-medium text-brand-heading">{item.label}</span>
            <span className="text-sm font-bold tabular-nums whitespace-nowrap text-brand-heading">{item.percent}%</span>
          </span>
          <span className="block h-2 rounded-full bg-brand-primary-pale">
            <span className="block h-2 rounded-full bg-brand-primary" style={{ width: `${Math.min(100, item.percent)}%` }} />
          </span>
          <span className="text-xs text-muted-foreground">{item.note}</span>
        </div>
      ))}
    </div>
  );
}

/**
 * One figure: the number, what it counts, and where it came from. A trend line is drawn only
 * where there is a history to draw — a real figure whose application publishes none goes without
 * one rather than borrowing an invented shape (owner, 21 Dec 2026).
 */
export function Figure({
  label,
  value,
  sub,
  source,
  attention = false,
  spark,
}: {
  label: string;
  value: string;
  sub?: string | undefined;
  source: FigureSource;
  attention?: boolean;
  spark?: { line: string; area: string } | undefined;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="text-[13px] text-muted-foreground">{label}</span>
      <span className="text-[32px] leading-[1.15] font-extrabold tracking-[-0.02em] tabular-nums text-brand-heading">{value}</span>
      <span className="flex flex-wrap items-center gap-1.5 text-[13px] text-muted-foreground">
        {sub}
        <SourceMark source={source} />
        {attention ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-warning-soft px-2 text-xs font-bold text-warning-ink">
            <TriangleAlert className="h-2.5 w-2.5" strokeWidth={2.6} aria-hidden="true" />
            perlu perhatian
          </span>
        ) : null}
      </span>
      {spark ? (
        <svg data-spark="true" aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none" className="mt-1.5 block h-9 w-full max-w-[220px]">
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
    </div>
  );
}

/** A row of figures, separated by space rather than boxed one by one. */
export function FigureRow({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-x-7 gap-y-5">{children}</div>;
}
