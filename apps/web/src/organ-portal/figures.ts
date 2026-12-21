import { formatValue } from "@/governance/chartModel";
import { sampleSeries, seedOf, sparkPath, type SparkPath } from "@/organ-portal/panels";
import type { GovernanceMetric, GovernanceSummary, GovernanceUnit } from "@/types";

/**
 * ORGAN-IMPL-001 §3.2: turning what an application published into the shape the dashboard draws,
 * and nothing else. A figure that passes through here keeps its own value; this file never
 * invents one, and never decides whether a figure is real.
 */

/** A big number and the word after it, so "97" can be set large and "orang" small beside it. */
export function splitFigure(value: number | null, unit?: GovernanceUnit): { value: string; label: string } {
  if (value === null) return { value: "—", label: "belum tersedia" };
  switch (unit) {
    case "orang":
    case "unit":
    case "item":
    case "hari":
      return { value: formatValue(value), label: unit };
    default:
      return { value: formatValue(value, unit), label: "" };
  }
}

/** The one figure an application leads with: the metric it marked headline, else its first. */
export function headlineMetric(summary: GovernanceSummary): GovernanceMetric | undefined {
  return summary.metrics.find((metric) => metric.headline) ?? summary.metrics[0];
}

/**
 * The trend line beside a real figure, drawn only from the history the application itself
 * published. Where it publishes none there is no line — a real figure never borrows the shape of
 * an invented one (owner, 21 Dec 2026).
 */
export function realSpark(metric: GovernanceMetric): SparkPath | null {
  const values = (metric.trend?.points ?? []).map((point) => point.value).filter((value): value is number => value !== null);
  return values.length >= 2 ? sparkPath(values) : null;
}

/** The trend line beside an invented figure: invented too, and stable for a given example. */
export function sampleSpark(seed: string, end: number): SparkPath {
  return sparkPath(sampleSeries(seedOf(seed), end || 10));
}
