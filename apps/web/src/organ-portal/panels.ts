import { CHART_PALETTE } from "@/governance/chartModel";
import type { GovernanceChart } from "@/types";

/**
 * ORGAN-IMPL-001 §3.3: the drawing maths behind the Portal Organ dashboard, kept apart from the
 * markup so both can be read on their own and the numbers can be tested without a DOM.
 *
 * The nine shapes come from the design the owner approved on 21 Dec 2026
 * (`_rencana/dasbor-organ-grafis/Main.dc.html`). Every real figure the portal draws arrives
 * through the governance summary contract and is mapped onto these shapes by
 * `panelFromGovernanceChart`, so a real chart and an example chart are drawn by the same code and
 * differ only in the mark they carry. Nothing in this file decides whether a figure is real.
 */

/**
 * How a figure reads. "%" and "jt" have shapes of their own ("91%", "Rp 186 jt", "Rp 1,2 M");
 * any other unit is appended exactly as written, leading space included: " orang", " barang".
 */
export type PanelUnit = string;

export type PanelChart =
  | { kind: "area"; unit?: PanelUnit; periods: string[]; series: Array<{ label: string; values: number[] }> }
  | { kind: "funnel"; items: Array<{ label: string; value: number }> }
  | { kind: "seg"; unit?: PanelUnit; items: Array<{ label: string; value: number }> }
  | { kind: "bars"; unit?: PanelUnit; items: Array<{ label: string; value: number; display?: string }> }
  | { kind: "cols"; items: Array<{ label: string; value: number }> }
  | { kind: "heat"; columns: string[]; rows: Array<{ label: string; values: number[] }> }
  | { kind: "ring"; percent: number; caption: string; items: Array<{ label: string; percent: number; note: string }> }
  | { kind: "meters"; items: Array<{ label: string; percent: number; note: string }> };

const integer = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 });
const decimal = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 1 });

/** A plain count: "1.240", "4,2". */
export function formatCount(value: number): string {
  return decimal.format(Math.round(value * 10) / 10);
}

/** A figure with its unit, as the organ reads it. */
export function formatFigure(value: number, unit?: PanelUnit): string {
  if (unit === "%") return `${integer.format(Math.round(value))}%`;
  if (unit === "jt") {
    return value >= 1000 ? `Rp ${decimal.format(value / 1000)} M` : `Rp ${integer.format(Math.round(value))} jt`;
  }
  return formatCount(value) + (unit ?? "");
}

/**
 * Reads a figure back out of the text an application wrote, so a table column of "Rp 128 jt" or
 * "47%" can be drawn as a bar. Returns NaN when the text is not a figure, which is how the report
 * page decides whether a column can carry a chart at all.
 */
export function parseFigure(text: unknown): number {
  const match = /^[+−-]?(?:Rp )?(\d[\d.]*(?:,\d+)?)\s?(%|jt|M|hari|juz|murid|orang)?$/.exec(String(text).trim());
  if (!match) return Number.NaN;
  let value = Number.parseFloat(match[1]!.replace(/\./g, "").replace(",", "."));
  if (match[2] === "M") value *= 1000;
  return value;
}

// ---------------------------------------------------------------------------
// Sparklines
// ---------------------------------------------------------------------------

export interface SparkPath {
  line: string;
  area: string;
  /** Where the line ends, in the 0–100 drawing box, so a label can sit on it. */
  last: { x: number; y: number };
}

/**
 * A path across a 100×100 box. The drawing keeps 8 units of air at the top and bottom so a line
 * that touches its own minimum or maximum is not clipped by the edge of the box.
 */
export function pathOf(values: number[], low: number, high: number): SparkPath {
  const span = high - low || 1;
  const points = values.map((value, index) => ({
    x: values.length > 1 ? (index / (values.length - 1)) * 100 : 0,
    y: 92 - ((value - low) / span) * 84,
  }));
  const line = points.map((point, index) => `${index ? "L" : "M"}${point.x.toFixed(2)} ${point.y.toFixed(2)}`).join(" ");
  return { line, area: `${line} L100 100 L0 100 Z`, last: points[points.length - 1] ?? { x: 0, y: 92 } };
}

export function sparkPath(values: number[]): SparkPath {
  return pathOf(values, Math.min(...values), Math.max(...values));
}

/**
 * An INVENTED twelve-point history that lands on `end`. It exists so an example figure can show
 * the shape of a trend line; it is never drawn beside a real figure, because a real figure whose
 * application publishes no history has no trend to show (owner, 21 Dec 2026). Derived from the
 * seed alone, so the same example always draws the same line.
 */
export function sampleSeries(seed: number, end: number): number[] {
  const out: number[] = [];
  let state = seed;
  const next = () => {
    state = (state * 9301 + 49297) % 233280;
    return state / 233280;
  };
  const start = end * (0.68 + next() * 0.34);
  for (let index = 0; index < 12; index += 1) {
    out.push(index === 11 ? end : start + (end - start) * (index / 11) + (next() - 0.5) * end * 0.09);
  }
  return out;
}

/** A stable seed for one example, so its invented line never moves between renders. */
export function seedOf(text: string): number {
  let hash = 7;
  for (let index = 0; index < text.length; index += 1) hash = (hash * 31 + text.charCodeAt(index)) % 233280;
  return hash;
}

// ---------------------------------------------------------------------------
// Colour
// ---------------------------------------------------------------------------

/**
 * Five steps of the brand teal, mixed against the panel itself so the ramp follows the light or
 * dark theme without a second set of tokens.
 */
export const HEAT_RAMP = [18, 36, 56, 76, 100].map(
  (share) => `color-mix(in oklab, var(--brand-primary-deep) ${share}%, var(--surface-raised))`,
);

/** Six steps down the same teal, so a funnel reads as one falling quantity. */
export const FUNNEL_RAMP = [100, 88, 76, 64, 52, 40].map(
  (share) => `color-mix(in oklab, var(--brand-primary) ${share}%, var(--surface-raised))`,
);

/** The grey a "Lainnya" slice takes, so the named parts keep the colours. */
const REST_COLOR = "var(--muted-foreground)";

// ---------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------

export interface AreaView {
  /** One path per series, in the order given; the first is also drawn as a filled area. */
  series: Array<{ label: string; color: string; path: SparkPath; endValue: string }>;
  filled: boolean;
  /** Three horizontal rules, top to bottom, each with the figure it stands for. */
  grid: Array<{ top: string; label: string }>;
  /** Every other period, counted back from the last so the newest is always labelled. */
  ticks: Array<{ label: string; left: string; anchor: "middle" | "end" }>;
}

/**
 * A value axis that starts and ends on a round number, with the three rules evenly spaced. Walks
 * 1-2-5 step sizes upwards until two steps cover the whole range.
 */
export function areaBounds(values: number[]): { low: number; high: number } {
  const low = Math.min(...values);
  const high = Math.max(...values);
  const raw = (high - low) / 2 || 1;
  const firstExponent = Math.floor(Math.log10(raw));
  for (let exponent = firstExponent; exponent <= firstExponent + 3; exponent += 1) {
    for (const multiple of [1, 2, 5]) {
      const step = multiple * 10 ** exponent;
      if (step < raw) continue;
      const base = Math.floor(low / step) * step;
      if (base + 2 * step >= high) return { low: base, high: base + 2 * step };
    }
  }
  return { low, high };
}

export function areaView(chart: Extract<PanelChart, { kind: "area" }>): AreaView {
  const all = chart.series.flatMap((series) => series.values);
  const { low, high } = areaBounds(all);
  const colors = ["var(--cat-attendance)", "var(--cat-task)"];
  const series = chart.series.map((entry, index) => ({
    label: entry.label,
    color: colors[index % colors.length]!,
    path: pathOf(entry.values, low, high),
    endValue: formatFigure(entry.values[entry.values.length - 1] ?? 0, chart.unit),
  }));
  const count = chart.periods.length;
  const ticks: AreaView["ticks"] = [];
  chart.periods.forEach((label, index) => {
    if ((count - 1 - index) % 2 !== 0) return;
    ticks.push({
      label,
      left: `${(count > 1 ? (index / (count - 1)) * 100 : 0).toFixed(1)}%`,
      anchor: index === count - 1 ? "end" : "middle",
    });
  });
  return {
    series,
    filled: chart.series.length === 1,
    grid: [1, 0.5, 0].map((fraction) => ({
      top: `${92 - fraction * 84}%`,
      label: formatFigure(low + (high - low) * fraction, chart.unit),
    })),
    ticks,
  };
}

export interface FunnelRow {
  label: string;
  value: string;
  width: string;
  color: string;
  /** How much of the previous stage reached this one, which is the point of a funnel. */
  sub: string;
}

export function funnelRows(chart: Extract<PanelChart, { kind: "funnel" }>): FunnelRow[] {
  const top = chart.items[0]?.value ?? 0;
  return chart.items.map((item, index) => {
    const previous = chart.items[index - 1]?.value ?? 0;
    return {
      label: item.label,
      value: formatCount(item.value),
      width: `${Math.max(4, top ? (item.value / top) * 100 : 0).toFixed(1)}%`,
      color: FUNNEL_RAMP[Math.min(index, FUNNEL_RAMP.length - 1)]!,
      sub: index === 0 ? "titik awal" : previous ? `${Math.round((item.value / previous) * 100)}% dari tahap lalu` : "—",
    };
  });
}

export interface SegPart {
  label: string;
  value: string;
  share: string;
  /** Under a tenth of the bar there is no room for the share, so the slice is left plain. */
  showShare: boolean;
  flex: number;
  color: string;
  onColor: string;
}

export function segParts(chart: Extract<PanelChart, { kind: "seg" }>): SegPart[] {
  const total = chart.items.reduce((sum, item) => sum + item.value, 0);
  return chart.items.map((item, index) => {
    const share = total ? Math.round((item.value / total) * 100) : 0;
    const rest = item.label === "Lainnya";
    return {
      label: item.label,
      value: formatCount(item.value) + (chart.unit ?? ""),
      share: `${share}%`,
      showShare: share >= 9,
      flex: item.value,
      color: rest ? REST_COLOR : CHART_PALETTE[index % CHART_PALETTE.length]!,
      onColor: "var(--surface-raised)",
    };
  });
}

export interface BarRow {
  label: string;
  value: string;
  width: string;
}

export function barRows(chart: Extract<PanelChart, { kind: "bars" }>): BarRow[] {
  const max = Math.max(...chart.items.map((item) => item.value), 0);
  return chart.items.map((item) => ({
    label: item.label,
    value: item.display ?? formatFigure(item.value, chart.unit),
    width: `${Math.max(1.5, max ? (item.value / max) * 100 : 0).toFixed(1)}%`,
  }));
}

export interface ColView {
  label: string;
  value: string;
  /** Height in pixels against a 170px plot; a nil column is drawn as nothing at all. */
  height: string;
}

export function colViews(chart: Extract<PanelChart, { kind: "cols" }>): ColView[] {
  const max = Math.max(...chart.items.map((item) => item.value), 0);
  return chart.items.map((item) => ({
    label: item.label,
    value: formatCount(item.value),
    height: `${(item.value && max ? Math.max(2, (item.value / max) * 128) : 0).toFixed(0)}px`,
  }));
}

export interface HeatRow {
  label: string;
  cells: Array<{ text: string; background: string; onBackground: string; title: string }>;
}

export function heatRows(chart: Extract<PanelChart, { kind: "heat" }>): HeatRow[] {
  const all = chart.rows.flatMap((row) => row.values);
  const low = Math.min(...all);
  const high = Math.max(...all);
  return chart.rows.map((row) => ({
    label: row.label,
    cells: row.values.map((value, index) => {
      const step = Math.min(4, Math.floor(((value - low) / (high - low || 1)) * 5));
      return {
        text: formatCount(value),
        background: HEAT_RAMP[step]!,
        onBackground: step >= 2 ? "var(--brand-foreground)" : "var(--brand-primary-deep)",
        title: `${row.label}, ${chart.columns[index] ?? ""}: ${formatCount(value)}%`,
      };
    }),
  }));
}

/** The circumference of the r=42 ring the design draws, so a percentage becomes a dash length. */
const RING_CIRCUMFERENCE = 263.89;

export function ringDash(percent: number): string {
  return `${((Math.max(0, Math.min(100, percent)) / 100) * RING_CIRCUMFERENCE).toFixed(1)} ${RING_CIRCUMFERENCE}`;
}

// ---------------------------------------------------------------------------
// Real figures: the governance contract mapped onto these shapes
// ---------------------------------------------------------------------------

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];

function shortPeriod(period: string): string {
  const [year, month] = period.split("-");
  const name = MONTHS[Number(month) - 1];
  return name ? `${name} ${(year ?? "").slice(2)}` : period;
}

function unitSuffix(unit: GovernanceChart["unit"]): PanelUnit | undefined {
  switch (unit) {
    case "persen":
      return "%";
    case "orang":
      return " orang";
    case "unit":
      return " unit";
    case "item":
      return " item";
    case "hari":
      return " hari";
    case "rupiah":
      return undefined;
    default:
      return undefined;
  }
}

/**
 * A chart an application really published, drawn in the same nine shapes as the examples. A gap
 * in a published series (`null`) is carried as zero here only for the sake of the drawing; the
 * figures beside the chart come from the application's own metrics, never from this mapping.
 */
export function panelFromGovernanceChart(chart: GovernanceChart): PanelChart | null {
  const unit = unitSuffix(chart.unit);
  switch (chart.kind) {
    case "trend": {
      const series = chart.series.slice(0, 2).map((entry) => ({
        label: entry.label,
        values: entry.values.map((value) => value ?? 0),
      }));
      if (series.length === 0 || chart.periods.length < 2) return null;
      return { kind: "area", unit, periods: chart.periods.map(shortPeriod), series };
    }
    case "ranking":
      return chart.items.length ? { kind: "bars", unit, items: chart.items.map((item) => ({ ...item })) } : null;
    case "stages":
      return chart.items.length ? { kind: "funnel", items: chart.items.map((item) => ({ ...item })) } : null;
    case "composition": {
      const items = chart.parts.map((part, index) => ({
        label: part.label,
        value: chart.items.reduce((sum, row) => sum + (row.values[index] ?? 0), 0),
      }));
      return items.length ? { kind: "seg", unit, items } : null;
    }
    case "target": {
      const items = chart.items.map((item) => ({
        label: item.label,
        percent: item.target ? Math.round((item.actual / item.target) * 100) : 0,
        note: `${formatFigure(item.actual, unit)} dari ${formatFigure(item.target, unit)}`,
      }));
      return items.length ? { kind: "meters", items } : null;
    }
  }
}
