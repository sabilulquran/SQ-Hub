import { Briefcase, GraduationCap, LayoutDashboard, Stamp, UsersRound, Wallet, type LucideIcon } from "lucide-react";

import type { ShellNavGroup, ShellNavItem } from "@/components/ShellNav";
import { SUITE_APPLICATIONS } from "@/organ-portal/catalog";

/**
 * ORGAN-IMPL-001 §3.3: the portal's destinations.
 *
 * The owner's complaint on 22 Dec 2026 was length, not content: "dasbornya panjang sampe ke bawah
 * ... bikin navigasinya, kalau desktop sidebar, kalau mobile bottom navigation". So nothing was
 * taken away; the one long Ringkasan was cut into destinations.
 *
 * They are grouped by the question an organ member arrives with, not by application, because a
 * member asking "how are our staff?" does not know or care that the answer is split between HCIS,
 * Karir SQ and Akun SQ. Every application belongs to exactly one section (`sections.test` holds
 * that), so no figure can go missing when an application is added to the catalogue.
 */

export type SectionKey = "pegawai" | "murid" | "uang" | "pekerjaan";

export interface SuiteSection {
  key: SectionKey;
  /** The path of this section, also its route. */
  href: string;
  label: string;
  shortLabel: string;
  icon: LucideIcon;
  /** The question the section answers, shown under its heading. */
  lead: string;
  applicationKeys: string[];
}

export const SUITE_SECTIONS: SuiteSection[] = [
  {
    key: "pegawai",
    href: "/pegawai",
    label: "Pegawai",
    shortLabel: "Pegawai",
    icon: UsersRound,
    lead: "Siapa yang bekerja di yayasan, siapa yang masuk dan keluar, dan siapa yang bisa membuka aplikasinya.",
    applicationKeys: ["hcis", "karir-sq", "akun-sq"],
  },
  {
    key: "murid",
    href: "/murid",
    label: "Murid",
    shortLabel: "Murid",
    icon: GraduationCap,
    lead: "Penerimaan murid baru, murid yang sedang belajar, keluarganya, dan program untuk mereka.",
    applicationKeys: ["spmb-sq", "kesiswaan-sq", "keluarga-sq", "al-quran", "sq-learning-center", "sosial-dakwah"],
  },
  {
    key: "uang",
    href: "/uang",
    label: "Uang & Aset",
    shortLabel: "Uang",
    icon: Wallet,
    lead: "Pemasukan dan pengeluaran yayasan, dan barang yang dimilikinya.",
    applicationKeys: ["keuangan", "aset-sq"],
  },
  {
    key: "pekerjaan",
    href: "/pekerjaan",
    label: "Pekerjaan",
    shortLabel: "Kerja",
    icon: Briefcase,
    lead: "Pekerjaan yang sedang berjalan, surat masuk dan keluar, rapat, dan pesan yang dikirim.",
    applicationKeys: ["kerja-sq", "sekretariat-sq", "kirim-sq", "rapat-sq"],
  },
];

export function findSection(key: string): SuiteSection | undefined {
  return SUITE_SECTIONS.find((section) => section.key === key);
}

/** Which destination an application's figures belong to, for marking the sidebar on its pages. */
export function sectionForApplication(applicationKey: string): SuiteSection | undefined {
  return SUITE_SECTIONS.find((section) => section.applicationKeys.includes(applicationKey));
}

/** The applications of one section, in catalogue order. */
export function sectionApplications(section: SuiteSection) {
  return SUITE_APPLICATIONS.filter((application) => section.applicationKeys.includes(application.key));
}

const RINGKASAN: ShellNavItem = { key: "ringkasan", href: "/", label: "Ringkasan", shortLabel: "Ringkasan", icon: LayoutDashboard };
const KEPUTUSAN: ShellNavItem = { key: "keputusan", href: "/keputusan", label: "Keputusan", shortLabel: "Keputusan", icon: Stamp };

function navItem(section: SuiteSection): ShellNavItem {
  return { key: section.key, href: section.href, label: section.label, shortLabel: section.shortLabel, icon: section.icon };
}

/** The sidebar, in the order that reads best standing still. */
export function organNavGroups(): ShellNavGroup[] {
  return [
    { label: "Portal", items: [RINGKASAN] },
    { label: "Laporan", items: SUITE_SECTIONS.map(navItem) },
    { label: "Tindakan", items: [KEPUTUSAN] },
  ];
}

/**
 * The bottom bar, in the order that belongs in a thumb's reach. Keputusan comes fourth, ahead of
 * two report sections, because it is the only destination that asks the member to do something;
 * the bar keeps four and folds the rest into "Lainnya".
 */
export function organPhoneItems(): ShellNavItem[] {
  const byKey = new Map(SUITE_SECTIONS.map((section) => [section.key, navItem(section)]));
  const order: ShellNavItem[] = [RINGKASAN, byKey.get("pegawai")!, byKey.get("murid")!, KEPUTUSAN];
  for (const section of SUITE_SECTIONS) {
    if (!order.some((item) => item.key === section.key)) order.push(byKey.get(section.key)!);
  }
  return order;
}
