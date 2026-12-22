import { ChevronRight, TriangleAlert } from "lucide-react";

import { CATALOG_CHECKED_ON, SUITE_APPLICATIONS, suiteCounts } from "@/organ-portal/catalog";
import { formatDay } from "@/organ-portal/format";
import { alertItems, heroItems } from "@/organ-portal/overview";
import { SourceLegend, SourceMark } from "@/organ-portal/PanelView";
import { detailHref } from "@/organ-portal/routes";
import { sectionApplications, SUITE_SECTIONS } from "@/organ-portal/sections";
import type { GovernanceSummary } from "@/types";

/**
 * ORGAN-IMPL-001 §3.2–§3.3: the Ringkasan of the Portal Organ.
 *
 * It holds only what should be read in five seconds — the band of headline figures and the lamps.
 * The owner's complaint on 22 Dec 2026 was that the page ran on down the screen, so the drawings
 * and the application lists moved to the destinations in `sections.ts`, reached from the sidebar
 * on a laptop and the bottom bar on a phone. Nothing was taken out of the portal.
 */

export function OverviewPage({ summaries }: { summaries: GovernanceSummary[] }) {
  const live = new Set(summaries.map((summary) => summary.applicationKey));
  const hero = heroItems(summaries);
  const alerts = alertItems(summaries);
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

      <section aria-label="Laporan selengkapnya" className="mt-5 rounded-2xl border border-border bg-surface-raised p-5">
        <h2 className="text-[17px] font-semibold text-brand-heading">Laporan selengkapnya</h2>
        <p className="mt-0.5 text-[13px] leading-relaxed text-muted-foreground">
          {SUITE_APPLICATIONS.length} aplikasi SQ Suite: {counts.diProduction} sudah di production,{" "}
          {counts.laporanNyata} melaporkan angka nyata ke portal ini, {counts.belumDibangun} belum dibangun. Yang belum
          melapor menampilkan contoh bentuk laporannya — {counts.contohLaporan} contoh laporan seluruhnya. Status
          aplikasi diperiksa ke production pada {formatDay(CATALOG_CHECKED_ON)}.
        </p>
        <div className="mt-2 grid grid-cols-[repeat(auto-fit,minmax(288px,1fr))] gap-x-7">
          {SUITE_SECTIONS.map((section) => {
            const Icon = section.icon;
            return (
              <a
                key={section.key}
                href={section.href}
                className="grid min-h-16 grid-cols-[36px_minmax(0,1fr)_16px] items-center gap-3 border-t border-border py-3 transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <span aria-hidden="true" className="flex h-9 w-9 items-center justify-center rounded-full bg-brand-primary-pale text-brand-primary-deep">
                  <Icon className="h-[18px] w-[18px]" strokeWidth={2} />
                </span>
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-[15px] font-semibold text-brand-heading">{section.label}</span>
                  <span className="truncate text-[13px] text-muted-foreground">
                    {sectionApplications(section).map((application) => application.name).join(" \u00b7 ")}
                  </span>
                </span>
                <ChevronRight className="h-4 w-4 text-muted-foreground" strokeWidth={2} aria-hidden="true" />
              </a>
            );
          })}
        </div>
      </section>

    </>
  );
}
