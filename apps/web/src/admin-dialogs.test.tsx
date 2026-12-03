import { readFile } from "node:fs/promises";

import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { InlineConfirm } from "@/admin-confirm";
import { answerStillWanted, findStaffByUsername } from "@/admin-staff-dialog";
import { AdminCenterPage as AdminRouter } from "@/AdminCenterPage";
import { AdminCenterPage, auditPageClamp, auditRangeText } from "@/AdminCenterPageView";
import { organOverviewFixture } from "@/dev/organFixture";
import { workspaceFixture } from "@/dev/workspaceFixture";
import { HcisRolesPage, hcisRolesPageClamp } from "@/HcisRolesPage";
import { OrganMembershipPage } from "@/OrganMembershipPage";
import { PlatformAdministratorsPage } from "@/PlatformAdministratorsPage";
import { StaffLifecyclePage } from "@/StaffLifecyclePage";
import type { AdminApplication, AdminStaff } from "@/types";

// sq-core-app-shell.md "Detail views open as a pop-up": on each admin screen the list keeps the
// full width, and the item's detail or form exists only while its URL parameter is set.

const applications: AdminApplication[] = [
  { key: "hcis", name: "HCIS", canonicalUrl: "https://hcis.example", status: "active", governanceSummaryPath: null, governanceAudience: null, governanceOrder: 0, kind: "modul", whatsappCapable: true, machineClientId: "hcis-api" },
  { key: "samijaya", name: "Samijaya", canonicalUrl: "https://samijaya.example", status: "active", governanceSummaryPath: null, governanceAudience: null, governanceOrder: 0, kind: "luar", whatsappCapable: false, machineClientId: null },
];

function at(href: string) {
  const url = new URL(href, "https://hub.example");
  vi.stubGlobal("window", {
    location: { href: url.href, pathname: url.pathname, search: url.search, hostname: url.hostname, protocol: url.protocol },
    history: { state: null, pushState: vi.fn(), replaceState: vi.fn(), back: vi.fn() },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  });
}

afterEach(() => vi.unstubAllGlobals());

describe("Registry aplikasi /admin", () => {
  it("shows the cards across the full width and no form until an application is opened", () => {
    at("/admin");
    const html = renderToStaticMarkup(<AdminCenterPage workspace={workspaceFixture} previewApplications={applications} />);
    expect(html).toContain("Aplikasi platform");
    expect(html).toContain("Baru");
    expect(html).not.toContain("xl:grid-cols-[minmax(0,1.25fr)");
    expect(html).not.toContain('role="dialog"');
    expect(html).not.toContain("Simpan registry");
  });

  it("opens Ubah aplikasi for ?aplikasi=<key> with the application's values", () => {
    at("/admin?aplikasi=hcis");
    const html = renderToStaticMarkup(<AdminCenterPage workspace={workspaceFixture} previewApplications={applications} />);
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-label="Ubah aplikasi"');
    expect(html).toContain('value="https://hcis.example"');
    expect(html).toContain("Simpan registry");
  });

  it("opens Daftarkan aplikasi for ?aplikasi=baru and says so for an unknown key", () => {
    at("/admin?aplikasi=baru");
    expect(renderToStaticMarkup(<AdminCenterPage workspace={workspaceFixture} previewApplications={applications} />)).toContain('aria-label="Daftarkan aplikasi"');
    at("/admin?aplikasi=tidak-ada");
    expect(renderToStaticMarkup(<AdminCenterPage workspace={workspaceFixture} previewApplications={applications} />)).toContain("Aplikasi tidak ditemukan pada registry.");
  });
});

describe("Akses aplikasi /admin/access", () => {
  it("shows no access panel until a person is opened, then a pop-up for ?orang=<username>", () => {
    at("/admin/access");
    const closed = renderToStaticMarkup(<AdminCenterPage workspace={workspaceFixture} previewApplications={applications} />);
    expect(closed).toContain("Cari Staff");
    expect(closed).not.toContain('role="dialog"');
    expect(closed).not.toContain("Alasan perubahan akses");

    at("/admin/access?orang=19870001");
    const open = renderToStaticMarkup(<AdminCenterPage workspace={workspaceFixture} previewApplications={applications} />);
    expect(open).toContain('role="dialog"');
    expect(open).toContain("Mencari orang di Akun SQ...");
  });
});

describe("Peran HCIS /admin/hcis-roles", () => {
  it("opens no person while the HCIS role catalog is not loaded, even with ?orang=", () => {
    at("/admin/hcis-roles?orang=19870001");
    const html = renderToStaticMarkup(<HcisRolesPage workspace={workspaceFixture} />);
    expect(html).toContain("Memuat katalog peran dari HCIS");
    expect(html).not.toContain('role="dialog"');
  });
});

describe("Pegawai masuk & keluar /admin/lifecycle", () => {
  it("keeps the status and offboarding actions in a pop-up for ?orang=<username>", () => {
    at("/admin/lifecycle");
    const closed = renderToStaticMarkup(<StaffLifecyclePage workspace={workspaceFixture} />);
    expect(closed).toContain("Status &amp; Offboarding");
    expect(closed).not.toContain('role="dialog"');
    expect(closed).not.toContain("Jalankan atau ulangi offboarding");

    at("/admin/lifecycle?orang=19870001");
    const open = renderToStaticMarkup(<StaffLifecyclePage workspace={workspaceFixture} />);
    expect(open).toContain('aria-label="Status dan offboarding"');
    expect(open).toContain("Mencari orang di Akun SQ...");
  });
});

describe("Organ Yayasan /admin/organ", () => {
  it("lists members without a detail panel and opens a member as a pop-up for ?anggota=<id>", () => {
    at("/admin/organ");
    const closed = renderToStaticMarkup(<OrganMembershipPage workspace={workspaceFixture} previewOverview={organOverviewFixture} />);
    expect(closed).toContain("Anggota aktif");
    expect(closed).toContain("Kelola");
    expect(closed).not.toContain('role="dialog"');

    at("/admin/organ?anggota=00000000-0000-4000-8000-000000000001");
    const open = renderToStaticMarkup(<OrganMembershipPage workspace={workspaceFixture} previewOverview={organOverviewFixture} />);
    expect(open).toContain('role="dialog"');
    expect(open).toContain("md:max-w-[960px]");
    expect(open).toContain("Memuat keanggotaan...");
    // The add-member column stays on the page (out of scope for this change).
    expect(open).toContain("Tambah anggota");
  });
});

describe("Admin Platform /admin/platform-administrators", () => {
  it("asks for the proposal reason in a small pop-up for ?orang=<username>", () => {
    at("/admin/platform-administrators");
    expect(renderToStaticMarkup(<PlatformAdministratorsPage workspace={workspaceFixture} />)).not.toContain('role="dialog"');
    at("/admin/platform-administrators?orang=19870001");
    const open = renderToStaticMarkup(<PlatformAdministratorsPage workspace={workspaceFixture} />);
    expect(open).toContain('aria-label="Usulkan Admin Platform"');
  });
});

describe("findStaffByUsername", () => {
  const person = (username: string, subject: string): AdminStaff => ({
    subject, username, email: null, emailVerified: false, displayName: username, enabled: true,
    security: { totpConfigured: false, recoveryCodesConfigured: false },
  });

  it("takes the person from the results on screen without a request", async () => {
    const fetchJson = vi.fn();
    expect(await findStaffByUsername(fetchJson, "19870001", [person("19870001", "s-1")])).toMatchObject({ subject: "s-1" });
    expect(fetchJson).not.toHaveBeenCalled();
  });

  it("otherwise asks the existing directory search and keeps only an exact username match", async () => {
    const fetchJson = vi.fn().mockResolvedValue({ staff: [person("198700011", "s-2"), person("19870001", "s-3")] });
    expect(await findStaffByUsername(fetchJson, "19870001", [])).toMatchObject({ subject: "s-3" });
    expect(fetchJson).toHaveBeenCalledWith("/api/admin/staff?q=19870001");
    const none = vi.fn().mockResolvedValue({ staff: [person("198700011", "s-2")] });
    expect(await findStaffByUsername(none, "19870001", [])).toBeNull();
  });
});

describe("answerStillWanted", () => {
  it("lets an answer fill the pop-up only while the same person or record is open", () => {
    expect(answerStillWanted("19870001", "19870001")).toBe(true);
    // Usernames are case-insensitive in Akun SQ; a link may differ in case from the result.
    expect(answerStillWanted("Staf@Contoh.test", "staf@contoh.test")).toBe(true);
    expect(answerStillWanted("19870001", "19870002")).toBe(false);
    expect(answerStillWanted("19870001", null)).toBe(false);
  });

  it("drops a late answer for A once B is open, but may report it on the page when nothing is open", () => {
    expect(answerStillWanted("A", "B", true)).toBe(false);
    expect(answerStillWanted("A", null, true)).toBe(true);
    expect(answerStillWanted("A", "A", true)).toBe(true);
  });
});

// Audit 2026-12-02 (tahap 2): routing, wording, confirmations and the audit cap on Admin SQ.
describe("Admin SQ routing", () => {
  it("shows not-found for an unknown admin page instead of the registry", () => {
    at("/admin/tidak-ada");
    const html = renderToStaticMarkup(<AdminRouter workspace={workspaceFixture} previewApplications={applications} />);
    expect(html).toContain("Halaman tidak ditemukan");
    expect(html).not.toContain("Aplikasi platform");
  });

  it("opens Pegawai masuk & keluar with a trailing slash too", () => {
    at("/admin/lifecycle/");
    const html = renderToStaticMarkup(<AdminRouter workspace={workspaceFixture} previewApplications={applications} />);
    expect(html).toContain("Status &amp; Offboarding");
    expect(html).not.toContain("Aplikasi platform");
  });
});

describe("Admin SQ wording and states", () => {
  it("does not call production Akun SQ 'staging'", () => {
    at("/admin/access");
    const html = renderToStaticMarkup(<AdminCenterPage workspace={workspaceFixture} previewApplications={applications} />);
    expect(html).toContain("Cari identitas di Akun SQ, lalu");
    expect(html).not.toContain("staging");
  });

  it("states how the audit trail is paged and what the search covers", () => {
    at("/admin/audit");
    const html = renderToStaticMarkup(<AdminCenterPage workspace={workspaceFixture} previewApplications={applications} />);
    expect(html).toContain("Menampilkan 100 catatan per halaman, terbaru lebih dulu");
    expect(html).toContain("Pencarian memeriksa seluruh jejak, bukan hanya halaman ini");
    expect(html).not.toContain("Pencarian memeriksa catatan pada halaman yang tampil");
    expect(html).toMatch(/aria-label="Cari di jejak administrasi" maxlength="120"/i);
    expect(html).not.toContain("paling banyak 100");
    expect(html).toContain("Belum ada hasil");
    expect(html).not.toContain("Jejak administrasi belum dapat dimuat");
  });

  it("reads the audit search from ?cari= into the search box", () => {
    at("/admin/audit?halaman=3&cari=hcis");
    const html = renderToStaticMarkup(<AdminCenterPage workspace={workspaceFixture} previewApplications={applications} />);
    expect(html).toContain('aria-label="Cari di jejak administrasi"');
    expect(html).toContain('value="hcis"');
  });
});

describe("Audit pages (server offset/limit)", () => {
  const info = (offset: number, count: number, hasMore: boolean, total: number | null) => ({ offset, limit: 100, count, hasMore, total });

  it("names the range and total of the page", () => {
    expect(auditRangeText(info(0, 100, true, 250), false)).toBe("Catatan 1–100 dari 250");
    expect(auditRangeText(info(200, 50, false, 250), false)).toBe("Catatan 201–250 dari 250");
    expect(auditRangeText(info(100, 100, true, null), false)).toBe("Catatan 101–200");
    // With a search the server pages the matches, so the range and total are of matching records.
    expect(auditRangeText(info(100, 7, false, 107), true)).toBe("Hasil 101–107 dari 107");
    expect(auditRangeText(info(0, 0, false, 0), true)).toBe("Tidak ada catatan yang cocok");
    expect(auditRangeText(info(0, 0, false, 0), false)).toBe("Belum ada catatan");
  });

  it("moves a page past the end to the last page, and leaves real pages alone", () => {
    expect(auditPageClamp(9, info(800, 0, false, 250))).toBe(3);
    expect(auditPageClamp(9, info(800, 0, false, null))).toBe(1);
    expect(auditPageClamp(3, info(200, 50, false, 250))).toBeNull();
    expect(auditPageClamp(1, info(0, 0, false, 0))).toBeNull();
    // Trail emptied completely: page 2 goes back to page 1.
    expect(auditPageClamp(2, info(100, 0, false, 0))).toBe(1);
  });

  it("moves HCIS roles to the new last page when a revoke empties the page shown", () => {
    expect(hcisRolesPageClamp(3, 2, 0)).toBe(2);
    expect(hcisRolesPageClamp(2, 0, 0)).toBe(1);
    expect(hcisRolesPageClamp(2, 2, 5)).toBeNull();
    expect(hcisRolesPageClamp(1, 0, 0)).toBeNull();
  });
});

describe("Admin SQ routing (continued)", () => {

  it("says kata sandi, not password, on Pegawai masuk & keluar", async () => {
    const source = await readFile(new URL("./StaffLifecyclePage.tsx", import.meta.url), "utf8");
    expect(source).toContain("Instruksi kata sandi");
    expect(source).not.toContain("Instruksi password");
    expect(source).not.toContain("pembuatan password");
    expect(source).not.toContain("ulang password");
    expect(source).not.toContain("Provision Staff");
    expect(source).toContain("adminDangerButton");
  });
});

describe("Admin SQ asks in place, never with the browser's confirm or prompt", () => {
  it.each(["AdminCenterPageView.tsx", "PlatformAdministratorsPage.tsx", "StaffLifecyclePage.tsx", "HcisRolesPage.tsx", "OrganMembershipPage.tsx"])(
    "%s has no window.confirm or window.prompt",
    async (file) => {
      const source = await readFile(new URL(`./${file}`, import.meta.url), "utf8");
      expect(source).not.toMatch(/window\.(confirm|prompt)\s*\(/);
    },
  );

  it("renders the question with Batal and the confirming button", () => {
    const html = renderToStaticMarkup(<InlineConfirm question="Cabut akses Ahmad ke HCIS?" confirmLabel="Ya, cabut" onCancel={() => undefined} onConfirm={() => undefined} />);
    expect(html).toContain('role="group"');
    expect(html).toContain('aria-label="Cabut akses Ahmad ke HCIS?"');
    expect(html).toContain(">Batal</button>");
    expect(html).toContain(">Ya, cabut</button>");
    expect(html).toContain("bg-danger-soft");
  });

  it("keeps the confirming button disabled while busy, e.g. until a required reason is typed", () => {
    const html = renderToStaticMarkup(<InlineConfirm question="Cabut?" confirmLabel="Ya, cabut" busy onCancel={() => undefined} onConfirm={() => undefined}><span>Alasan</span></InlineConfirm>);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Ya, cabut<\/button>/);
    expect(html).toContain("Alasan");
  });
});

// ADR-0011 amendment 2026-11-17: a Suite application is registered with the WhatsApp switch and its
// Keycloak machine client; an outside application uses an API key from the Kirim gateway card instead.
describe("Registry aplikasi: jenis aplikasi dan WhatsApp lewat Kirim", () => {
  it("labels an outside application on the card and the WhatsApp use of a Suite application", () => {
    at("/admin");
    const html = renderToStaticMarkup(<AdminCenterPage workspace={workspaceFixture} previewApplications={applications} />);
    expect(html).toContain("Aplikasi luar");
    expect(html).toContain("WhatsApp lewat Kirim");
    expect(html.split("Aplikasi luar").length - 1).toBe(1);
  });

  it("offers the WhatsApp switch and the machine client for a Suite application", () => {
    at("/admin?aplikasi=hcis");
    const html = renderToStaticMarkup(<AdminCenterPage workspace={workspaceFixture} previewApplications={applications} />);
    expect(html).toContain("Jenis aplikasi");
    expect(html).toContain('<option value="modul" selected="">Aplikasi platform</option>');
    expect(html).toContain("Pakai WhatsApp lewat Kirim");
    expect(html).toMatch(/<input type="checkbox"[^>]*checked=""/);
    expect(html).toContain("Client ID Keycloak (client mesin)");
    expect(html).toContain('value="hcis-api"');
    expect(html).not.toContain("SQ Core");
  });

  it("tells an outside application to use a Kirim API key instead of the switch and client", () => {
    at("/admin?aplikasi=samijaya");
    const html = renderToStaticMarkup(<AdminCenterPage workspace={workspaceFixture} previewApplications={applications} />);
    expect(html).toContain('<option value="luar" selected="">Aplikasi luar</option>');
    expect(html).toContain("kunci API dari nomor di kartu");
    expect(html).not.toContain("Pakai WhatsApp lewat Kirim");
    expect(html).not.toContain("Client ID Keycloak (client mesin)");
  });

  it("starts a new application as a module without WhatsApp", () => {
    at("/admin?aplikasi=baru");
    const html = renderToStaticMarkup(<AdminCenterPage workspace={workspaceFixture} previewApplications={applications} />);
    expect(html).toContain('<option value="modul" selected="">Aplikasi platform</option>');
    expect(html).not.toMatch(/<input type="checkbox"[^>]*checked=""/);
  });
});
