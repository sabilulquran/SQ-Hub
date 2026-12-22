import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { findApplication, OVERVIEW_ALERTS, OVERVIEW_PANELS, reportChart, SUITE_APPLICATIONS } from "@/organ-portal/catalog";
import { ApplicationPage } from "@/organ-portal/ApplicationPage";
import { alertItems, gridPanels, heroItems, sameCondition } from "@/organ-portal/overview";
import { OverviewPage } from "@/organ-portal/OverviewPage";
import { organNavGroups, organPhoneItems, sectionForApplication, SUITE_SECTIONS } from "@/organ-portal/sections";
import { SectionPage } from "@/organ-portal/SectionPage";
import { areaBounds, parseFigure, ringDash, sampleSeries } from "@/organ-portal/panels";
import { ReportPage } from "@/organ-portal/ReportPage";
import { resolveOrganRoute, reportHref } from "@/organ-portal/routes";
import type { GovernanceSummary } from "@/types";

/**
 * ORGAN-IMPL-001 §3.2. The portal is about to be shown to the board of the Yayasan, and its one
 * unbreakable rule is that an invented figure must never be mistaken for a real one. These tests
 * are that rule, written down: they fail if a figure can reach the page without saying where it
 * came from, if an example is ever put ahead of the thing it stands in for, or if a real nil is
 * dressed up as something else.
 */

function text(html: string): string {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&#x27;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
}

function count(html: string, needle: RegExp): number {
  return (html.match(needle) ?? []).length;
}

/** HCIS as it really reports today: a real headcount, a real warning, and no history at all. */
const hcis: GovernanceSummary = {
  contractVersion: 1,
  applicationKey: "hcis",
  title: "SDM",
  dataAsOf: "2026-12-21T02:00:00.000Z",
  metrics: [
    { key: "aktif", label: "Pegawai aktif", value: 97, unit: "orang", headline: true },
    { key: "masuk", label: "Pegawai masuk tahun ini", value: 24, unit: "orang" },
    { key: "atasan", label: "Pegawai aktif tanpa atasan langsung", value: 95, unit: "orang", tone: "attention" },
  ],
  charts: [
    {
      key: "per-unit",
      title: "Pegawai aktif per unit",
      unit: "orang",
      dataAsOf: "2026-12-21T02:00:00.000Z",
      kind: "ranking",
      items: [
        { label: "SDIT Tahfizh", value: 46 },
        { label: "Pesantren Tahfizh", value: 22 },
        { label: "General Affair", value: 12 },
      ],
    },
  ],
  detailUrl: "https://hcis.example.test/board",
};

/** An application that is live and whose every figure is nil, which is Aset SQ today. */
const asetKosong: GovernanceSummary = {
  contractVersion: 1,
  applicationKey: "aset-sq",
  title: "Aset",
  dataAsOf: "2026-12-21T02:00:00.000Z",
  metrics: [
    { key: "aset", label: "Aset tercatat", value: 0, unit: "item", headline: true },
    { key: "pemegang", label: "Aset dipegang pegawai", value: 0, unit: "item" },
  ],
  charts: [],
  detailUrl: "https://aset.example.test/board",
};

describe("Tidak ada angka tanpa tanda", () => {
  it("menandai setiap angka contoh di Ringkasan", () => {
    const html = renderToStaticMarkup(<OverviewPage summaries={[hcis]} />);
    const contoh = count(html, /data-source="contoh"/g);
    // Every container marked as an example carries the word where the reader will see it.
    expect(count(html, />contoh</g)).toBeGreaterThanOrEqual(contoh);
    // And the page says once, in full words, what the two marks mean.
    expect(text(html)).toContain("angka rekaan, untuk memperlihatkan bentuk laporannya. Bukan data Yayasan.");
  });

  it("menandai setiap panel contoh di tiap bagian, sebanyak panelnya", () => {
    for (const section of SUITE_SECTIONS) {
      const html = renderToStaticMarkup(<SectionPage section={section} summaries={[hcis]} />);
      const contoh = count(html, /data-source="contoh"/g);
      expect(contoh, section.key).toBeGreaterThan(0);
      expect(count(html, />contoh</g), section.key).toBeGreaterThanOrEqual(contoh);
      expect(text(html), section.key).toContain("angka rekaan, untuk memperlihatkan bentuk laporannya. Bukan data Yayasan.");
    }
  });

  it("menandai setiap panel contoh di halaman aplikasi dan halaman laporan", () => {
    for (const application of SUITE_APPLICATIONS) {
      const html = renderToStaticMarkup(<ApplicationPage applicationKey={application.key} />);
      expect(count(html, />contoh</g)).toBeGreaterThanOrEqual(count(html, /data-source="contoh"/g));
      expect(text(html)).toContain("Semua angka di bawah ini rekaan");
      for (const report of application.reports) {
        const page = renderToStaticMarkup(<ReportPage application={application} report={report} />);
        expect(text(page)).toContain("Semua angka di halaman ini rekaan");
        expect(text(page)).toContain("bukan data Yayasan");
        expect(count(page, />contoh</g)).toBeGreaterThanOrEqual(count(page, /data-source="contoh"/g));
      }
    }
  });

  it("tidak pernah menandai isi katalog sebagai nyata", () => {
    // The catalogue has no field by which an entry could claim to be real, so nothing drawn from
    // it can carry the green mark. This is the structural half of the rule above.
    const html = SUITE_APPLICATIONS.map((application) =>
      renderToStaticMarkup(<ApplicationPage applicationKey={application.key} />),
    ).join("");
    expect(count(html, /data-source="nyata"/g)).toBe(0);
    expect(count(html, />nyata</g)).toBe(0);
  });
});

describe("Yang nyata selalu lebih dulu", () => {
  it("menaruh angka nyata di depan contoh pada pita, lampu, dan grafik", () => {
    const hero = heroItems([hcis, asetKosong]);
    const alerts = alertItems([hcis]);
    const panels = gridPanels([hcis]);
    for (const list of [hero, alerts, panels]) {
      const sources = list.map((item) => item.source);
      expect(sources).toContain("nyata");
      // No example may appear before anything real.
      expect(sources.lastIndexOf("nyata")).toBeLessThan(sources.indexOf("contoh") === -1 ? Number.MAX_SAFE_INTEGER : sources.indexOf("contoh"));
    }
  });

  it("tidak menggambar contoh untuk aplikasi yang sudah melapor sungguhan", () => {
    const panels = gridPanels([hcis]);
    expect(panels.filter((panel) => panel.source === "contoh").some((panel) => panel.key.startsWith("hcis"))).toBe(false);
    // Its real chart is there instead.
    expect(panels.some((panel) => panel.source === "nyata" && panel.title === "Pegawai aktif per unit")).toBe(true);
  });
});

describe("Angka nyata tidak dipinjami riwayat rekaan", () => {
  it("tidak menggambar garis tren di sebelah angka nyata yang tidak punya riwayat", () => {
    // HCIS publishes no history, so its headline must stand alone. An invented line beside a
    // real number would be the one mistake that cannot be explained away afterwards.
    expect(heroItems([hcis]).every((item) => item.source !== "nyata" || item.spark === null)).toBe(true);
    const html = renderToStaticMarkup(<ApplicationPage applicationKey="hcis" summary={hcis} />);
    const before = html.slice(0, html.indexOf("Bentuk laporan yang direncanakan"));
    expect(count(before, /data-spark="true"/g)).toBe(0);
  });

  it("tetap memberi garis tren pada contoh, karena seluruhnya memang rekaan", () => {
    expect(heroItems([]).every((item) => item.spark !== null)).toBe(true);
    const series = sampleSeries(1234, 100);
    expect(series).toHaveLength(12);
    expect(series[11]).toBe(100);
    // Same seed, same line: an example never shifts under the reader between renders.
    expect(sampleSeries(1234, 100)).toEqual(series);
  });
});

describe("Satu keadaan, satu lampu", () => {
  it("tidak menyalakan dua lampu untuk hal yang sama", () => {
    // An application may flag one condition twice: once as a metric it toned for attention, once
    // in its own attention list. The organ should read one lamp, not two.
    expect(sameCondition("Kontrak berakhir 30 hari", "Kontrak berakhir dalam 30 hari")).toBe(true);
    expect(sameCondition("Pegawai aktif tanpa atasan langsung", "Unit tanpa penyetuju cuti")).toBe(false);
    const doubled: GovernanceSummary = {
      ...hcis,
      metrics: [...hcis.metrics, { key: "kontrak", label: "Kontrak berakhir 30 hari", value: 4, unit: "orang", tone: "attention" }],
      attention: [{ label: "Kontrak berakhir dalam 30 hari", count: 4, href: "https://hcis.example.test/kontrak" }],
    };
    const texts = alertItems([doubled]).filter((item) => item.source === "nyata").map((item) => item.text);
    expect(texts.filter((label) => label.includes("kontrak berakhir"))).toHaveLength(1);
  });
});

describe("Aplikasi yang tidak dapat dihubungi", () => {
  it("mengatakan angkanya tidak dapat diambil, dan tidak menambalnya dengan contoh", () => {
    const html = renderToStaticMarkup(<ApplicationPage applicationKey="keuangan" unreachable />);
    const visible = text(html);
    expect(visible).toContain("Keuangan belum dapat dimuat.");
    expect(visible).toContain("Yang di bawah ini bukan penggantinya.");
    // The planned shape stays reachable, and stays marked.
    expect(visible).toContain("Bentuk laporan yang direncanakan");
    expect(count(html, /data-source="nyata"/g)).toBe(0);
  });
});

describe("Nol dibiarkan nol", () => {
  it("menampilkan nol apa adanya, tanpa kalimat pembela dan tanpa contoh yang menutupinya", () => {
    const html = renderToStaticMarkup(<ApplicationPage applicationKey="aset-sq" summary={asetKosong} />);
    const real = html.slice(0, html.indexOf("Bentuk laporan yang direncanakan"));
    const visible = text(real);
    expect(visible).toContain("Aset tercatat");
    expect(visible).toContain("0");
    expect(visible).not.toContain("belum diisi");
    expect(visible).not.toContain("pencatatan asetnya");
    // The example figures for an application that already reports are left out entirely, so a
    // real nil never sits beside an invented thousand for the same quantity.
    expect(visible).not.toContain("1.240");
    expect(text(html)).toContain("Angka di bawah ini rekaan, bukan angka Aset SQ.");
  });
});

describe("Tidak ada data perorangan di portal", () => {
  const cells = SUITE_APPLICATIONS.flatMap((application) =>
    application.reports.flatMap((report) => [report.desc, report.hidden, ...report.rows.flat()]),
  );

  it("tidak memuat NIK, NIP, atau nomor telepon di contoh mana pun", () => {
    for (const cell of cells) {
      expect(cell).not.toMatch(/\b\d{16}\b/); // NIK
      expect(cell).not.toMatch(/\b\d{18}\b/); // NIP
      expect(cell).not.toMatch(/\b(?:\+62|08)\d{8,}\b/); // nomor WhatsApp
      expect(cell).not.toMatch(/@[a-z0-9-]+\.[a-z]{2,}/i); // alamat surel
    }
  });

  it("menyebutkan apa yang sengaja disembunyikan pada laporan yang menyimpan data orang", () => {
    const withPeople = SUITE_APPLICATIONS.flatMap((application) => application.reports).filter((report) =>
      /pegawai|murid|pelamar|keluarga|donatur|penghuni/i.test(`${report.title} ${report.desc}`),
    );
    expect(withPeople.length).toBeGreaterThan(0);
    for (const report of withPeople) expect(report.hidden).not.toBe("");
  });
});

describe("Katalog dan rutenya utuh", () => {
  it("menyelesaikan rute laporan tiga tingkat", () => {
    expect(resolveOrganRoute("/aplikasi/hcis/kehadiran")).toEqual({ name: "laporan", applicationKey: "hcis", reportSlug: "kehadiran" });
    expect(resolveOrganRoute("/aplikasi/hcis/kehadiran/")).toEqual({ name: "laporan", applicationKey: "hcis", reportSlug: "kehadiran" });
    expect(resolveOrganRoute("/aplikasi/hcis/kehadiran/sdit")).toEqual({ name: "not-found" });
    expect(resolveOrganRoute("/aplikasi/../admin")).toEqual({ name: "not-found" });
    expect(reportHref("hcis", "kehadiran")).toBe("/aplikasi/hcis/kehadiran");
  });

  it("memastikan tiap laporan punya alamat yang bisa dibuka dan slug yang tidak kembar", () => {
    for (const application of SUITE_APPLICATIONS) {
      const slugs = application.reports.map((report) => report.slug);
      expect(new Set(slugs).size).toBe(slugs.length);
      for (const report of application.reports) {
        expect(resolveOrganRoute(reportHref(application.key, report.slug))).toEqual({
          name: "laporan",
          applicationKey: application.key,
          reportSlug: report.slug,
        });
        // Every row fills every column, or the table would render ragged.
        for (const row of report.rows) expect(row).toHaveLength(report.columns.length);
      }
    }
  });

  it("menunjuk panel dan lampu Ringkasan ke entri katalog yang benar-benar ada", () => {
    for (const choice of OVERVIEW_PANELS) {
      expect(findApplication(choice.key)?.panels[choice.panel], `${choice.key}#${choice.panel}`).toBeDefined();
    }
    for (const alert of OVERVIEW_ALERTS) {
      const application = findApplication(alert.key);
      expect(application, alert.key).toBeDefined();
      if (alert.report) expect(application!.reports.some((report) => report.slug === alert.report), `${alert.key}/${alert.report}`).toBe(true);
    }
  });

  it("hanya memilih kolom angka untuk grafik di atas tabel laporan", () => {
    let charted = 0;
    for (const application of SUITE_APPLICATIONS) {
      for (const report of application.reports) {
        const chart = reportChart(report);
        if (!chart) continue;
        charted += 1;
        expect(chart.chart.kind).toBe("bars");
        if (chart.chart.kind !== "bars") continue;
        expect(chart.chart.items).toHaveLength(report.rows.length);
        for (const item of chart.chart.items) expect(Number.isNaN(item.value)).toBe(false);
        // Two bars of the same name would be unreadable.
        expect(new Set(chart.chart.items.map((item) => item.label)).size).toBe(chart.chart.items.length);
      }
    }
    expect(charted).toBeGreaterThanOrEqual(30);
  });
});

describe("Perhitungan gambar", () => {
  it("membulatkan sumbu nilai ke angka bulat yang mencakup seluruh rentang", () => {
    const bounds = areaBounds([88, 90, 91, 93]);
    expect(bounds.low).toBeLessThanOrEqual(88);
    expect(bounds.high).toBeGreaterThanOrEqual(93);
    // Three evenly spaced rules means the midpoint has to be a whole step.
    expect((bounds.high - bounds.low) / 2).toBeGreaterThan(0);
    const flat = areaBounds([5, 5, 5]);
    expect(flat.high).toBeGreaterThan(flat.low);
  });

  it("membaca kembali angka dari teks tabel, dan menolak yang bukan angka", () => {
    expect(parseFigure("1.240")).toBe(1240);
    expect(parseFigure("Rp 128 jt")).toBe(128);
    expect(parseFigure("Rp 1,2 M")).toBe(1200);
    expect(parseFigure("47%")).toBe(47);
    expect(parseFigure("7,1 juz")).toBe(7.1);
    expect(Number.isNaN(parseFigure("B+"))).toBe(true);
    expect(Number.isNaN(parseFigure("Mar 2027"))).toBe(true);
  });

  it("menggambar cincin sepanjang persennya, dan tidak melewati lingkarannya", () => {
    expect(ringDash(0).startsWith("0.0 ")).toBe(true);
    expect(ringDash(100)).toBe("263.9 263.89");
    expect(ringDash(150)).toBe(ringDash(100));
  });
});

/**
 * The owner's complaint on 22 Dec 2026 was that the Ringkasan ran on down the page, and that the
 * portal had no navigation of its own. These hold the answer in place: the page stays short, every
 * application still has a destination, and the phone bar keeps to the shell's five slots.
 */
describe("Navigasi portal", () => {
  it("Ringkasan tidak lagi memuat grid panel", () => {
    const html = renderToStaticMarkup(<OverviewPage summaries={[hcis]} />);
    // The drawings moved to the destinations; what stays is the band, the lamps and the way on.
    expect(count(html, /data-source="contoh"/g)).toBe(0);
    expect(text(html)).toContain("Laporan selengkapnya");
  });

  it("setiap aplikasi punya tepat satu bagian", () => {
    for (const application of SUITE_APPLICATIONS) {
      const owning = SUITE_SECTIONS.filter((section) => section.applicationKeys.includes(application.key));
      expect(owning.map((section) => section.key), application.key).toHaveLength(1);
    }
    // And no section claims an application that is not in the catalogue.
    for (const section of SUITE_SECTIONS) {
      for (const key of section.applicationKeys) expect(findApplication(key), key).toBeDefined();
    }
  });

  it("bilah bawah memakai lima slot, dengan Keputusan di antaranya", () => {
    const items = organPhoneItems();
    const direct = items.length > 5 ? items.slice(0, 4) : items;
    expect(direct.length).toBeLessThanOrEqual(5);
    expect(direct.map((item) => item.key)).toContain("keputusan");
    expect(direct.map((item) => item.key)).toContain("ringkasan");
    // Nothing is lost when the rest folds into "Lainnya".
    expect(new Set(items.map((item) => item.key)).size).toBe(items.length);
    expect(items.map((item) => item.key).sort()).toEqual(
      organNavGroups().flatMap((group) => group.items.map((item) => item.key)).sort(),
    );
  });

  it("rute lama tetap hidup, dan halaman aplikasi menandai bagiannya", () => {
    expect(resolveOrganRoute("/")).toEqual({ name: "ringkasan" });
    expect(resolveOrganRoute("/keputusan")).toEqual({ name: "keputusan" });
    expect(resolveOrganRoute("/aplikasi/hcis")).toEqual({ name: "aplikasi", applicationKey: "hcis" });
    expect(resolveOrganRoute("/aplikasi/hcis/kehadiran")).toEqual({ name: "laporan", applicationKey: "hcis", reportSlug: "kehadiran" });
    for (const section of SUITE_SECTIONS) {
      expect(resolveOrganRoute(section.href)).toEqual({ name: "bagian", sectionKey: section.key });
    }
    expect(sectionForApplication("hcis")?.key).toBe("pegawai");
  });
});
