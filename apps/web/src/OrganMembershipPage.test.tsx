import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { navigationItems } from "@/components/shellNavigation";
import { readWizardStep } from "@/components/useWizardStep";
import { organOverviewFixture } from "@/dev/organFixture";
import { workspaceFixture } from "@/dev/workspaceFixture";
import { OrganTermReminderView } from "@/AdminCenterPageView";
import { defaultTermEnd, deliveryLines, MembershipDetail, OrganMembershipPage, TermReminder } from "@/OrganMembershipPage";
import type { OrganMembershipDetail } from "@/types";

function render(overview = organOverviewFixture) {
  return renderToStaticMarkup(<OrganMembershipPage workspace={workspaceFixture} previewOverview={overview} />);
}

describe("Organ Yayasan admin section (ORGAN-IMPL-002)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("is reachable from the admin sidebar", () => {
    expect(navigationItems("admin").map((item) => item.href)).toContain("/admin/organ");
  });

  it("shows every member with a plain-language state and filters per organ and per status (§2)", () => {
    const html = render();
    expect(html).toContain("Daftar anggota");
    expect(html).toContain("Pembina Sintetis");
    expect(html).toContain("Menunggu aktivasi");
    expect(html).toContain("Masa jabatan segera habis · 12 hari lagi");
    expect(html).toContain("Tautan kedaluwarsa");
    expect(html).toContain("Kirim ulang");
    expect(html).toContain("Semua organ");
    expect(html).toContain("Semua status");
    // Raw OIDC subjects are mutation handles only and never rendered.
    expect(html).not.toContain("preview-subject-1");
  });

  it("asks for the person, never whether they already have an Akun SQ (§3.1)", () => {
    const html = render();
    expect(html).toContain("Langkah tambah anggota");
    expect(html).toContain("Nama lengkap");
    expect(html).toContain("Nomor WhatsApp");
    expect(html).toContain("Cari lalu lanjutkan");
    expect(html).not.toContain("Sudah punya Akun SQ");
    expect(html).not.toContain("Belum punya Akun SQ");
    expect(html).not.toContain("Apakah orang ini sudah memiliki Akun SQ");
    // UX-FLOW-001: the term and the review are later steps, not stacked under the person.
    expect(html).not.toContain("Mulai menjabat");
    expect(html).not.toContain("Simpan keanggotaan");
  });

  it("does not open a later step without its data (UX-FLOW-001 rule 7)", () => {
    vi.stubGlobal("window", {
      location: { href: "https://hub.example/admin/organ?langkah=periksa", pathname: "/admin/organ", search: "?langkah=periksa" },
      history: { state: null, pushState: vi.fn(), replaceState: vi.fn(), back: vi.fn() },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    });
    const html = render();
    expect(html).not.toContain("Simpan keanggotaan");
    expect(readWizardStep("?langkah=jabatan&anggota=x", ["orang", "jabatan", "periksa"] as const)).toBe("jabatan");
    expect(readWizardStep("?langkah=lain", ["orang", "jabatan", "periksa"] as const)).toBe("orang");
  });

  it("defaults the end of the term to five years less a day (§3.1, DRAFT)", () => {
    expect(defaultTermEnd("2026-01-01")).toBe("2030-12-31");
    expect(defaultTermEnd("2028-02-29")).toBe("2033-02-28");
    expect(defaultTermEnd("")).toBe("");
  });

  it("says when adding is not switched on in this server", () => {
    const html = render({ ...organOverviewFixture, capabilities: { addNewIdentity: false, endNewIdentity: false } });
    expect(html).toContain("Pembuatan Akun SQ baru belum dinyalakan di server ini.");
  });
});

describe("Organ Yayasan member detail, stage b (ORGAN-IMPL-002 §4–§6)", () => {
  const detailOf = (index: number, extra: Partial<OrganMembershipDetail>): OrganMembershipDetail => ({
    membership: organOverviewFixture.members[index]!,
    security: { totpConfigured: false },
    organAccess: "active",
    governanceApplications: [{ key: "hcis", name: "HCIS", access: "active", summary: null }],
    ...extra,
  });
  const render = (detail: OrganMembershipDetail) => renderToStaticMarkup(
    <MembershipDetail
      detail={detail}
      busy={false}
      run={async () => undefined}
      adminFetch={async () => { throw new Error("not in this test"); }}
      onChanged={async () => undefined}
      onMoved={() => undefined}
      onDeleted={() => undefined}
      canEndNewIdentity
    />,
  );

  it("offers e-mail and number to change for an organ account, and no application access (ORGAN-IMPL-003 rev. 2)", () => {
    const html = render(detailOf(0, { contactsEditable: true, deletion: { allowed: true, reason: null } }));
    expect(html).toContain("Nomor WhatsApp baru");
    expect(html).not.toContain("Akses aplikasi tata kelola");
    expect(html).not.toContain("Pulihkan akses");
    expect(html).toContain("Laporan ikut keanggotaan");
    expect(html).toContain("Hapus karena salah ketik atau batal");
  });

  it("keeps an employee's contacts out of the form and explains why a used membership cannot be deleted", () => {
    const html = render(detailOf(1, { contactsEditable: false, deletion: { allowed: false, reason: "USED" } }));
    expect(html).not.toContain("Nomor WhatsApp baru");
    expect(html).not.toContain("Hapus karena salah ketik atau batal");
    expect(html).toContain("sudah pernah membuka Portal Organ");
  });
});

describe("Organ Yayasan term reminders (ORGAN-IMPL-002 §7)", () => {
  it("warns about terms ending within 7 and 30 days, and says nothing otherwise", () => {
    const html = renderToStaticMarkup(<TermReminder members={[
      { status: "active", daysLeft: 3 }, { status: "active", daysLeft: 20 }, { status: "active", daysLeft: 400 }, { status: "ended", daysLeft: 1 },
    ]} />);
    expect(html).toContain("1 anggota masa jabatannya habis dalam 7 hari");
    expect(html).toContain("2 anggota masa jabatannya habis dalam 30 hari");
    expect(renderToStaticMarkup(<TermReminder members={[{ status: "active", daysLeft: 400 }]} />)).toBe("");
  });

  it("shows the admin dashboard card only when something is due", () => {
    expect(renderToStaticMarkup(<OrganTermReminderView counts={{ within30: 2, within7: 1 }} />)).toContain("1 habis dalam 7 hari");
    expect(renderToStaticMarkup(<OrganTermReminderView counts={{ within30: 0, within7: 0 }} />)).toBe("");
    expect(renderToStaticMarkup(<OrganTermReminderView counts={null} />)).toBe("");
  });
});

describe("Organ activation delivery as the administrator reads it (ORGAN-IMPL-002 §2)", () => {
  it("says a held WhatsApp has not left yet, and when the link dies", () => {
    const lines = deliveryLines({
      whatsapp: { state: "ditahan", reason: null, at: "2026-12-22T15:00:00.000Z", heldUntil: "2026-12-22T23:00:00.000Z" },
      email: null,
    }, "2026-12-23T03:00:00.000Z");
    expect(lines[0]).toContain("WhatsApp belum berangkat");
    expect(lines[0]).toContain("06.00–21.00 WIB");
    expect(lines[0]).toContain("kirim ulang lewat surel");
  });

  it("names a failure and its cause on both channels, and a read message as read", () => {
    expect(deliveryLines({
      whatsapp: { state: "gagal", reason: "expired", at: "2026-12-22T15:00:00.000Z", heldUntil: null },
      email: { status: "rejected", reason: "550", at: "2026-12-22T15:00:00.000Z", sentCopy: null },
    }, null)).toEqual([
      expect.stringContaining("tidak sempat berangkat"),
      expect.stringContaining("ditolak server surel"),
    ]);
    expect(deliveryLines({
      whatsapp: { state: "diganti", reason: "antre", at: "2026-12-22T15:00:00.000Z", heldUntil: null },
      email: { status: "failed", reason: "ETIMEDOUT", at: "2026-12-22T15:00:00.000Z", sentCopy: null },
    }, null)).toEqual([expect.stringContaining("sudah diganti"), expect.stringContaining("tidak menjawab")]);
    expect(deliveryLines({
      whatsapp: { state: "dibaca", reason: null, at: "2026-12-22T15:00:00.000Z", heldUntil: null },
      email: { status: "sent", reason: null, at: "2026-12-22T15:00:00.000Z", sentCopy: "saved" },
    }, null)).toEqual([expect.stringContaining("sudah dibaca"), expect.stringContaining("folder Sent")]);
    expect(deliveryLines(null, null)).toEqual([]);
  });
});
