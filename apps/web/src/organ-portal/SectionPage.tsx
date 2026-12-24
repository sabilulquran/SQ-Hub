import { ApplicationRow } from "@/organ-portal/ApplicationRow";
import { SPANS, sectionPanels } from "@/organ-portal/overview";
import { Panel, PanelChartView, SourceLegend } from "@/organ-portal/PanelView";
import { sectionApplications, type SuiteSection } from "@/organ-portal/sections";
import type { GovernanceSummary } from "@/types";

/**
 * ORGAN-IMPL-001 §3.3: one destination of the portal — the drawings of the applications that
 * answer one question, then those applications as rows.
 *
 * The marks carry over unchanged from the Ringkasan: every figure here says whether it is real or
 * an example, and an application that published real figures shows only those, never an invented
 * panel beside them.
 */

export function SectionPage({
  section,
  summaries,
  withheld = {},
}: {
  section: SuiteSection;
  summaries: GovernanceSummary[];
  /** ORGAN-IMPL-003: applications that report, but not to this member, and why. */
  withheld?: Record<string, "no_access" | "refused">;
}) {
  const panels = sectionPanels(section, summaries);
  const applications = sectionApplications(section);
  return (
    <>
      <header className="mt-6">
        <h1 className="text-[26px] font-extrabold tracking-[-0.02em] text-brand-heading sm:text-[28px]">{section.label}</h1>
        <p className="mt-1 max-w-[62ch] text-[15px] leading-relaxed text-muted-foreground">{section.lead}</p>
        <SourceLegend className="mt-3 text-muted-foreground" />
      </header>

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

      <section aria-label={`Aplikasi ${section.label}`} className="mt-5 rounded-2xl border border-border bg-surface-raised p-5">
        <h2 className="text-[17px] font-semibold text-brand-heading">Aplikasinya</h2>
        <p className="mt-0.5 text-[13px] text-muted-foreground">Ketuk salah satu untuk membuka laporannya.</p>
        <div className="mt-2 grid grid-cols-[repeat(auto-fit,minmax(288px,1fr))] gap-x-7">
          {applications.map((application) => (
            <ApplicationRow
              key={application.key}
              application={application}
              summary={summaries.find((summary) => summary.applicationKey === application.key)}
              withheld={withheld[application.key]}
            />
          ))}
        </div>
      </section>
    </>
  );
}
