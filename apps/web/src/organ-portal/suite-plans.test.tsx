import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { governanceFixture } from "@/dev/governanceFixture";
import { plannedReports, SUITE_APPLICATIONS, suiteCounts } from "@/organ-portal/catalog";
import { OrganAppView } from "@/organ-portal/OrganApp";
import { SuiteMap, SuitePlans } from "@/organ-portal/SuitePlans";
import type { GovernanceSnapshot, GovernanceSummary } from "@/types";

const session = { user: { displayName: "Anggota Sintetis" }, membership: { organ: "pengurus" as const, positionLabel: "Ketua Pengurus" } };

function text(html: string) {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&#x27;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
}

/**
 * The one rule the organ dashboard cannot bend (owner, 2026-12-21): a figure that is not real is
 * marked as not real, in words, where the reader is already looking. These tests fail if a sample
 * ever loses its mark or a real section ever gains one.
 */
describe("Rencana laporan: invented figures are always marked", () => {
  it("marks every sample section, its figures and its chart", () => {
    const html = renderToStaticMarkup(<SuitePlans />);
    const visible = text(html);

    expect(visible).toContain("Rencana laporan — belum berjalan");
    expect(visible).toContain("bukan data Yayasan Sabilul Qur'an");

    const planned = plannedReports();
    expect(planned.length).toBeGreaterThan(0);
    // One standing badge per section, plus the one on the heading of the whole half.
    expect(html.match(/Contoh tampilan — angka rekaan/g)).toHaveLength(planned.length + 1);
    // Every sample chart carries the caption and the watermark, not colour alone.
    expect(html.match(/Contoh tampilan · angka rekaan/g)).toHaveLength(planned.length);
    expect(html.match(/data-sample="true"/g)).toHaveLength(planned.length * 2);

    for (const application of planned) {
      expect(visible).toContain(application.name);
      // The real standing sits beside the example, so the two are never read as one.
      expect(visible).toContain(application.keadaan);
      for (const metric of application.sample.metrics) expect(visible).toContain(metric.label);
    }
  });

  it("never prints a sample figure without the word Contoh under it", () => {
    const html = renderToStaticMarkup(<SuitePlans />);
    const planned = plannedReports();
    const figures = planned.reduce((total, application) => total + application.sample.metrics.length, 0);
    // One under each figure, plus the watermark laid over each chart.
    expect(html.match(/>Contoh</g)).toHaveLength(figures + planned.length);
  });

  it("keeps samples out of the real sections", () => {
    const html = renderToStaticMarkup(
      <OrganAppView route={{ name: "ringkasan" }} state={{ status: "ready", session, snapshot: governanceFixture }} />,
    );
    const plansAt = html.indexOf("Rencana laporan");
    expect(plansAt).toBeGreaterThan(0);
    // Every real card, and the "Data per" stamp that marks it, comes before the samples begin.
    for (const card of governanceFixture.cards) {
      if (card.state !== "ready") continue;
      expect(html.indexOf(card.summary.title)).toBeLessThan(plansAt);
    }
    // Past that point every chart is a sample; none may render as an ordinary one.
    const after = html.slice(plansAt);
    expect(after.match(/data-chart-kind=/g) ?? []).toHaveLength((after.match(/data-chart-kind="[^"]*" data-sample="true"/g) ?? []).length);
  });
});

describe("Peta SQ Suite", () => {
  it("counts the live reports from the snapshot, not from the catalogue", () => {
    const empty = suiteCounts(new Set());
    expect(empty.laporanAktif).toBe(0);
    expect(suiteCounts(new Set(["hcis"])).laporanAktif).toBe(1);
    expect(empty.diProduction).toBeGreaterThan(0);
  });

  it("downgrades an application whose card did not arrive", () => {
    const visible = text(renderToStaticMarkup(<SuiteMap liveKeys={new Set(["hcis"])} />));
    expect(visible).toContain("HCIS");
    expect(visible).toContain("Laporan aktif");
    // Aset SQ is catalogued as reporting, but nothing arrived for this member in this snapshot.
    expect(visible).toContain("Laporan disiapkan");
  });

  it("lists every application in the catalogue with its field", () => {
    const visible = text(renderToStaticMarkup(<SuiteMap liveKeys={new Set()} />));
    for (const application of SUITE_APPLICATIONS) {
      expect(visible).toContain(application.name);
      expect(visible).toContain(application.bidang);
    }
  });
});

/**
 * Owner, 2026-12-21: "kalau memang aplikasinya sudah hidup tapi masih nol biarkan nol." A real
 * card that happens to be empty shows its zeros plainly — no excuse under it, and none of the
 * marks that belong to an example.
 */
describe("A real application with no data yet is left at zero", () => {
  const nil: GovernanceSummary = {
    contractVersion: 1,
    applicationKey: "aset-sq",
    title: "Aset",
    dataAsOf: "2026-12-21T07:00:00+07:00",
    detailUrl: "https://aset.example/board",
    metrics: [
      { key: "total", label: "Aset tercatat", value: 0, unit: "unit", headline: true },
      { key: "rusak", label: "Menunggu perbaikan", value: 0, unit: "unit", tone: "attention" },
    ],
  };

  it("shows the zeros without explaining them away", () => {
    const snapshot: GovernanceSnapshot = {
      membership: { organ: "pengurus" },
      generatedAt: "2026-12-21T07:00:00+07:00",
      cards: [{ applicationKey: "aset-sq", state: "ready", summary: nil }],
    };
    const html = renderToStaticMarkup(<OrganAppView route={{ name: "ringkasan" }} state={{ status: "ready", session, snapshot }} />);
    const card = html.slice(html.indexOf('id="aplikasi-aset-sq"'), html.indexOf("Peta SQ Suite"));
    const visible = text(card);
    expect(visible).toContain("Aset tercatat");
    expect(visible).toContain("0 unit");
    expect(visible).not.toContain("datanya belum diisi");
    expect(visible).not.toContain("belum diisi");
    // And nothing on a real card may wear a sample's marks.
    expect(card).not.toContain("data-sample");
    expect(visible).not.toContain("Contoh");
  });
});
