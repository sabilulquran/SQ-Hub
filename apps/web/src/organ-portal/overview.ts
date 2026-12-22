import { formatValue } from "@/governance/chartModel";
import { findApplication, OVERVIEW_ALERTS, OVERVIEW_PANELS } from "@/organ-portal/catalog";
import { sectionApplications, type SuiteSection } from "@/organ-portal/sections";
import { headlineMetric, realSpark, sampleSpark, splitFigure } from "@/organ-portal/figures";
import type { FigureSource } from "@/organ-portal/PanelView";
import { panelFromGovernanceChart, parseFigure, type PanelChart } from "@/organ-portal/panels";
import { detailHref, reportHref } from "@/organ-portal/routes";
import type { GovernanceSummary } from "@/types";

/**
 * ORGAN-IMPL-001 §3.2–§3.3: what goes on the Ringkasan and on each destination, and in what order. Kept apart from the markup
 * so the ordering rule can be tested on its own: wherever both exist, what an application really
 * published comes before any example, and nothing reaches the page without a source.
 */

/** One application's own report, as it published it. */
type ReadySummary = GovernanceSummary;

/** Widths that tile a twelve-column row exactly, repeated down the grid. */
export const SPANS = [7, 5, 7, 5, 4, 4, 4] as const;

interface HeroItem {
  key: string;
  name: string;
  value: string;
  label: string;
  note: string;
  source: FigureSource;
  spark: { line: string; area: string } | null;
}

/** The four figures in the band: everything real first, then examples to fill the row. */
export function heroItems(summaries: ReadySummary[]): HeroItem[] {
  const items: HeroItem[] = [];
  for (const summary of summaries) {
    const metric = headlineMetric(summary);
    if (!metric) continue;
    const figure = splitFigure(metric.value, metric.unit);
    const spark = realSpark(metric);
    items.push({
      key: summary.applicationKey,
      name: summary.title,
      value: figure.value,
      label: figure.label,
      note: metric.label,
      source: "nyata",
      spark: spark ? { line: spark.line, area: spark.area } : null,
    });
  }
  for (const key of ["kesiswaan-sq", "spmb-sq", "kerja-sq", "keuangan"]) {
    if (items.length >= 4) break;
    const application = findApplication(key);
    if (!application || summaries.some((summary) => summary.applicationKey === key)) continue;
    const spark = sampleSpark(application.key, parseFigure(application.head.value));
    items.push({
      key: application.key,
      name: application.name,
      value: application.head.value,
      label: application.head.label,
      note: application.delta ?? application.ket,
      source: "contoh",
      spark: { line: spark.line, area: spark.area },
    });
  }
  return items.slice(0, 4);
}

interface AlertItem {
  key: string;
  value: string;
  text: string;
  application: string;
  href: string;
  source: FigureSource;
}

/** Words that carry no meaning of their own when two labels are compared. */
const FILLER = new Set(["dalam", "yang", "di", "ke", "dari", "pada", "untuk", "sedang", "masih"]);

function meaningWords(label: string): Set<string> {
  return new Set(
    label
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .split(/\s+/)
      .filter((word) => word && !FILLER.has(word)),
  );
}

/**
 * Whether two labels say the same thing. An application may flag one condition twice — once as a
 * metric it toned for attention and once in its own `attention` list — and the organ should see
 * one lamp, not two. True when all the meaning of one label is contained in the other.
 */
export function sameCondition(first: string, second: string): boolean {
  const a = meaningWords(first);
  const b = meaningWords(second);
  if (a.size === 0 || b.size === 0) return false;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  return [...small].every((word) => large.has(word));
}

/** The warning lamps: what the applications themselves flagged, then examples. */
export function alertItems(summaries: ReadySummary[]): AlertItem[] {
  const items: AlertItem[] = [];
  for (const summary of summaries) {
    const own = summary.attention ?? [];
    for (const metric of summary.metrics) {
      if (metric.tone !== "attention" || metric.value === null) continue;
      // The application's own attention entry wins, because it carries a link into the detail.
      if (own.some((item) => sameCondition(item.label, metric.label))) continue;
      const figure = splitFigure(metric.value, metric.unit);
      items.push({
        key: `${summary.applicationKey}-${metric.key}`,
        value: `${figure.value}${figure.label ? ` ${figure.label}` : ""}`,
        text: metric.label.toLowerCase(),
        application: summary.title,
        href: detailHref(summary.applicationKey),
        source: "nyata",
      });
    }
    for (const [index, item] of own.entries()) {
      items.push({
        key: `${summary.applicationKey}-attention-${index}`,
        value: formatValue(item.count),
        text: item.label.toLowerCase(),
        application: summary.title,
        href: detailHref(summary.applicationKey),
        source: "nyata",
      });
    }
  }
  for (const alert of OVERVIEW_ALERTS) {
    if (items.length >= 6) break;
    const application = findApplication(alert.key);
    if (!application) continue;
    items.push({
      key: `contoh-${alert.key}-${alert.report ?? ""}`,
      value: alert.value,
      text: alert.text,
      application: application.name,
      href: alert.report ? reportHref(alert.key, alert.report) : detailHref(alert.key),
      source: "contoh",
    });
  }
  return items.slice(0, 6);
}

interface GridPanel {
  key: string;
  /** Which application the drawing belongs to, so a section can take only its own. */
  applicationKey: string;
  kicker: string;
  title: string;
  sub: string;
  href: string;
  source: FigureSource;
  chart: PanelChart;
}

/** The grid of drawings: every real chart first, then the chosen examples. */
export function gridPanels(summaries: ReadySummary[]): GridPanel[] {
  const panels: GridPanel[] = [];
  for (const summary of summaries) {
    for (const chart of summary.charts ?? []) {
      const drawn = panelFromGovernanceChart(chart);
      if (!drawn) continue;
      panels.push({
        key: `${summary.applicationKey}-${chart.key}`,
        applicationKey: summary.applicationKey,
        kicker: summary.title,
        title: chart.title,
        sub: "",
        href: detailHref(summary.applicationKey),
        source: "nyata",
        chart: drawn,
      });
    }
  }
  for (const choice of OVERVIEW_PANELS) {
    if (summaries.some((summary) => summary.applicationKey === choice.key)) continue;
    const application = findApplication(choice.key);
    const panel = application?.panels[choice.panel];
    if (!application || !panel) continue;
    panels.push({
      key: `${choice.key}-${choice.panel}`,
      applicationKey: application.key,
      kicker: application.name,
      title: panel.title,
      sub: panel.sub,
      href: detailHref(application.key),
      source: "contoh",
      chart: panel.chart,
    });
  }
  return panels;
}

/**
 * The drawings of one destination (§3.3). The Ringkasan shows one panel per application so it
 * stays short; a section page is about those applications, so it shows all of them — but the rule
 * is the same one: an application that published real figures contributes only those, and never
 * an invented panel beside them.
 */
export function sectionPanels(section: SuiteSection, summaries: ReadySummary[]): GridPanel[] {
  const panels: GridPanel[] = [];
  for (const application of sectionApplications(section)) {
    const summary = summaries.find((candidate) => candidate.applicationKey === application.key);
    if (summary) {
      for (const chart of summary.charts ?? []) {
        const drawn = panelFromGovernanceChart(chart);
        if (!drawn) continue;
        panels.push({
          key: `${application.key}-${chart.key}`,
          applicationKey: application.key,
          kicker: summary.title,
          title: chart.title,
          sub: "",
          href: detailHref(application.key),
          source: "nyata",
          chart: drawn,
        });
      }
      continue;
    }
    for (const [index, panel] of application.panels.entries()) {
      panels.push({
        key: `${application.key}-${index}`,
        applicationKey: application.key,
        kicker: application.name,
        title: panel.title,
        sub: panel.sub,
        href: detailHref(application.key),
        source: "contoh",
        chart: panel.chart,
      });
    }
  }
  return panels;
}

