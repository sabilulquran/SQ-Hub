import { CircleDashed, CircleDot, Hammer, PencilRuler } from "lucide-react";

import { GovernanceChartView } from "@/governance/GovernanceChartView";
import { formatValue } from "@/governance/chartModel";
import {
  CATALOG_CHECKED_ON,
  plannedReports,
  REPORT_STATE_LABEL,
  STATUS_LABEL,
  SUITE_APPLICATIONS,
  suiteCounts,
  type AppStatus,
  type ReportState,
  type SuiteApplication,
} from "@/organ-portal/catalog";
import { formatDay } from "@/organ-portal/format";
import type { GovernanceMetric } from "@/types";

const STATUS_ICON: Record<AppStatus, typeof CircleDot> = {
  jalan: CircleDot,
  terpasang: Hammer,
  dibangun: Hammer,
  rancangan: PencilRuler,
};

const REPORT_TONE: Record<ReportState, string> = {
  aktif: "bg-success-soft text-success-ink",
  disiapkan: "bg-warning-soft text-warning-ink",
  rencana: "bg-muted text-muted-foreground",
  "tidak-perlu": "bg-muted text-muted-foreground",
};

/**
 * The standing mark on everything invented. It is a block of text, not a hover title or a colour
 * alone, so it survives a screenshot, a projector and a phone screen (owner, 2026-12-21).
 */
export function SampleBadge({ className = "" }: { className?: string }) {
  return (
    <span
      className={[
        "inline-flex items-center gap-1.5 rounded-lg border border-warning-ink/40 bg-warning-soft px-2.5 py-1 text-xs font-semibold text-warning-ink",
        className,
      ].join(" ")}
    >
      <CircleDashed className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
      Contoh tampilan — angka rekaan
    </span>
  );
}

const SAMPLE_COLUMNS = ["sm:grid-cols-1", "sm:grid-cols-1", "sm:grid-cols-2", "sm:grid-cols-3", "sm:grid-cols-4"] as const;

/** The figure band of a sample: the same shape as the real one, in a plainly different dress. */
function SampleFigures({ metrics }: { metrics: GovernanceMetric[] }) {
  const count = Math.min(metrics.length, 4);
  return (
    <dl
      className={[
        "grid overflow-hidden rounded-xl border border-dashed border-warning-ink/40 bg-warning-soft/40",
        count === 1 ? "grid-cols-1" : "grid-cols-2",
        SAMPLE_COLUMNS[count] ?? "sm:grid-cols-4",
      ].join(" ")}
    >
      {metrics.map((metric, index) => (
        <div
          key={metric.key}
          className={[
            "min-w-0 px-4 py-4",
            index % 2 === 1 ? "border-l border-dashed border-warning-ink/30" : "",
            index >= 2 ? "border-t border-dashed border-warning-ink/30 sm:border-t-0" : "",
            index % count !== 0 ? "sm:border-l" : "sm:border-l-0",
          ].join(" ")}
        >
          <dt className="text-[13px] leading-snug text-muted-foreground">{metric.label}</dt>
          <dd className="mt-1.5 text-[24px] font-semibold leading-none tabular-nums tracking-[-0.01em] text-muted-foreground">
            {formatValue(metric.value, metric.unit)}
          </dd>
          <p className="mt-1.5 text-[11px] font-semibold uppercase tracking-wide text-warning-ink">Contoh</p>
        </div>
      ))}
    </dl>
  );
}

/** One planned report, shown as an example and never as data. */
export function SampleSection({ application }: { application: SuiteApplication & { sample: NonNullable<SuiteApplication["sample"]> } }) {
  return (
    <section
      aria-labelledby={`rencana-${application.key}`}
      data-sample="true"
      className="mt-6 rounded-2xl border-2 border-dashed border-warning-ink/40 bg-warning-soft/20 p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
        <div className="min-w-0">
          <h3 id={`rencana-${application.key}`} className="text-lg font-semibold text-brand-heading">
            {application.name}
          </h3>
          <p className="mt-0.5 text-sm text-muted-foreground">{application.isiLaporan}</p>
        </div>
        <SampleBadge />
      </div>

      <div className="mt-4">
        <SampleFigures metrics={application.sample.metrics} />
      </div>
      <div className="mt-3">
        <GovernanceChartView chart={application.sample.chart} sample />
      </div>

      <p className="mt-3 rounded-xl bg-surface-raised px-4 py-3 text-sm text-foreground">
        <span className="font-semibold text-brand-heading">Keadaan sebenarnya hari ini: </span>
        {application.keadaan}
      </p>
    </section>
  );
}

/** Everything the organ will get, with each application's real standing beside it. */
export function SuiteMap({ liveKeys }: { liveKeys: ReadonlySet<string> }) {
  const counts = suiteCounts(liveKeys);
  return (
    <section className="mt-12" aria-labelledby="peta-sq-suite">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
        <h2 id="peta-sq-suite" className="text-xl font-semibold text-brand-heading">
          Peta SQ Suite
        </h2>
        <span className="font-mono text-xs tabular-nums text-muted-foreground">Keadaan per {formatDay(CATALOG_CHECKED_ON)}</span>
      </div>
      <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
        Setiap aplikasi yang memegang data yayasan akan melaporkan ringkasannya ke portal ini. Daftar di bawah menunjukkan mana yang
        sudah melapor, mana yang sedang disiapkan, dan mana yang aplikasinya sendiri belum dibangun.
      </p>

      <dl className="mt-4 grid grid-cols-2 overflow-hidden rounded-xl border border-border bg-surface-raised lg:grid-cols-4">
        {[
          { key: "produksi", label: "Aplikasi sudah di production", value: counts.diProduction },
          { key: "aktif", label: "Laporan aktif di portal ini", value: counts.laporanAktif },
          { key: "disiapkan", label: "Laporan sedang disiapkan", value: counts.laporanDisiapkan },
          { key: "rencana", label: "Aplikasi belum dibangun", value: counts.belumDibangun },
        ].map((item, index) => (
          <div
            key={item.key}
            className={[
              "min-w-0 px-5 py-5",
              index % 2 === 1 ? "border-l border-border" : "",
              index >= 2 ? "border-t border-border lg:border-t-0" : "",
              index % 4 !== 0 ? "lg:border-l" : "lg:border-l-0",
            ].join(" ")}
          >
            <dt className="text-[13px] text-muted-foreground">{item.label}</dt>
            <dd className="mt-2 text-[28px] font-semibold leading-none tabular-nums tracking-[-0.01em] text-brand-heading">{item.value}</dd>
          </div>
        ))}
      </dl>

      <ul className="mt-4 divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface-raised">
        {SUITE_APPLICATIONS.map((application) => {
          const Icon = STATUS_ICON[application.status];
          const live = liveKeys.has(application.key);
          const reportState: ReportState = live ? "aktif" : application.reportState === "aktif" ? "disiapkan" : application.reportState;
          return (
            <li key={application.key} className="flex flex-wrap items-start gap-x-4 gap-y-2 px-5 py-3.5">
              <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.5} aria-hidden="true" />
              <span className="min-w-0 flex-1 basis-56">
                <span className="block text-sm font-medium text-brand-heading">{application.name}</span>
                <span className="mt-0.5 block text-[13px] text-muted-foreground">{application.bidang}</span>
              </span>
              <span className="text-[13px] text-muted-foreground">{STATUS_LABEL[application.status]}</span>
              <span className={["shrink-0 rounded-lg px-2 py-0.5 text-xs font-medium", REPORT_TONE[reportState]].join(" ")}>
                {REPORT_STATE_LABEL[reportState]}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The whole "what is coming" half of the overview: one heading, then one sample per application. */
export function SuitePlans() {
  const planned = plannedReports();
  if (planned.length === 0) return null;
  return (
    <section className="mt-12" aria-labelledby="rencana-laporan">
      <div className="rounded-2xl border-2 border-dashed border-warning-ink/40 bg-warning-soft/40 px-5 py-5">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
          <h2 id="rencana-laporan" className="text-xl font-semibold text-brand-heading">
            Rencana laporan — belum berjalan
          </h2>
          <SampleBadge />
        </div>
        <p className="mt-2 max-w-3xl text-sm text-foreground">
          Semua yang ada di bawah ini <strong className="font-semibold">bukan data Yayasan Sabilul Qur&apos;an</strong>. Angkanya direka
          untuk memperlihatkan bentuk laporan yang akan muncul di halaman ini setelah aplikasinya berjalan dan datanya terisi. Angka yang
          sungguhan hanya ada pada bagian di atas, yang selalu bertanda &quot;Data per&quot; dengan tanggalnya.
        </p>
      </div>
      {planned.map((application) => (
        <SampleSection key={application.key} application={application} />
      ))}
    </section>
  );
}
