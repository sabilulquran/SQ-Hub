import pg from "pg";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { PgApplicationAccessRepository } from "../src/modules/application-access/repository.js";
import { ApplicationAccessService } from "../src/modules/application-access/service.js";
import { PgOrganMembershipRepository } from "../src/modules/organ-membership/repository.js";
import { StaffMailSendError } from "../src/modules/staff-mail/service.js";
import { PgOrganDeliveryReader } from "../src/modules/organ-membership/deliveries.js";
import { lifecycleTargetRef } from "../src/modules/staff-lifecycle/audit.js";
import { OrganMembershipService } from "../src/modules/organ-membership/service.js";
import { PgPlatformAdminRepository } from "../src/modules/platform-admin/repository.js";
import { PlatformAdminService } from "../src/modules/platform-admin/service.js";
import { PgLifecycleAuditWriter } from "../src/modules/staff-lifecycle/audit.js";
import { PgLifecycleOperationStore } from "../src/modules/staff-lifecycle/operation-store.js";
import { StaffLifecycleService } from "../src/modules/staff-lifecycle/service.js";
import { OrganActivation, type OrganWhatsAppSender } from "../src/modules/organ-membership/activation.js";
import { PgStaffActivationStore } from "../src/modules/staff-activation/store.js";
import { PgOrganPortalUsage } from "../src/modules/organ-membership/usage.js";
import { FakeStaffRealm, issuer } from "./organ-membership.fixture.js";

const { Pool } = pg;
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required for integration tests");

const pool = new Pool({ connectionString: databaseUrl });
const access = new ApplicationAccessService(new PgApplicationAccessRepository(pool));
const store = new PgOrganMembershipRepository(pool);
const platformAdmin = new PlatformAdminService(new PgPlatformAdminRepository(pool));
const actor = { kind: "human" as const, ref: "staff:synthetic-admin-hash" };
const admin = { issuer, subject: "platform-admin-subject" };
const terms = { organ: "pengurus", positionLabel: "Bendahara Pengurus", termStart: "2026-01-01", termEnd: "2030-12-31" };
const links = new PgStaffActivationStore(pool);

/** Kirim SQ as seen from the organ flow: it records what it was handed, or refuses. */
class FakeWhatsApp implements OrganWhatsAppSender {
  readonly sent: Array<{ to: string; text: string; ref: string }> = [];
  refuse: "WHATSAPP_NOT_CONNECTED" | "WHATSAPP_REJECTED" | null = null;
  async send(input: { to: string; text: string; ref: string }) {
    if (this.refuse) return { ok: false as const, code: this.refuse };
    this.sent.push({ to: input.to, text: input.text, ref: input.ref });
    return { ok: true as const };
  }
}
let whatsapp: FakeWhatsApp;
let today = "2026-10-17";

let realm: FakeStaffRealm;
let service: OrganMembershipService;
let lifecycle: StaffLifecycleService;

function build() {
  realm = new FakeStaffRealm();
  const management = realm.management();
  lifecycle = new StaffLifecycleService(
    management,
    access,
    platformAdmin,
    new PgLifecycleAuditWriter(pool),
    async (employeeNumber) => ({
      employeeId: "hcis:employee:00000000-0000-4000-8000-000000000021",
      employeeNumber,
      displayName: "Synthetic Pengurus",
      email: "pembina.sintetis@example.test",
      status: "active",
      verifiedAt: "2026-10-17T00:00:00.000Z",
    }),
    new PgLifecycleOperationStore(pool),
  );
  whatsapp = new FakeWhatsApp();
  service = new OrganMembershipService(store, access, realm.directory(), management, lifecycle, undefined, {
    links,
    activation: new OrganActivation({
      links, management, audit: (entry) => store.audit(entry), whatsapp, linkOrigin: "https://hub.example.test", ttlHours: 12,
    }),
    usage: new PgOrganPortalUsage(pool, { clientId: "sq-organ", digestKey: "synthetic-digest-key" }),
    today: () => today,
  });
  lifecycle.attachOrganMemberships(service);
}

async function auditActions(): Promise<string[]> {
  const result = await pool.query<{ action: string; outcome: string }>(
    "SELECT action, outcome FROM platform_audit_events ORDER BY occurred_at, action",
  );
  return result.rows.map((row) => `${row.action}:${row.outcome}`);
}

beforeEach(async () => {
  await pool.query(
    "TRUNCATE organ_memberships, hub_sessions, organ_decision_events, staff_lifecycle_operations, platform_administrators, platform_audit_events, application_access, applications, staff_activation_links, staff_contacts CASCADE",
  );
  await access.upsertApplication({
    applicationKey: "hcis", name: "HCIS", canonicalUrl: "https://hcis.example.test", status: "active",
    governance: { summaryPath: "/api/governance/summary", audience: "hcis-governance", order: 1 }, actor,
  });
  await access.upsertApplication({
    applicationKey: "aset", name: "Aset SQ", canonicalUrl: "https://aset.example.test", status: "active",
    governance: { summaryPath: "/api/governance/summary", audience: "aset-governance", order: 2 }, actor,
  });
  await access.upsertApplication({
    applicationKey: "organ", name: "Portal Organ Yayasan", canonicalUrl: "https://organ.example.test", status: "active", actor,
  });
  await access.upsertApplication({
    applicationKey: "karir", name: "Karir SQ", canonicalUrl: "https://karir.example.test", status: "active", actor,
  });
  await pool.query("TRUNCATE platform_audit_events");
  today = "2026-10-17";
  build();
});

afterAll(async () => {
  await pool.end();
});

describe("Organ Yayasan membership store", () => {
  it("is effective only while active and inside its term (AC 2)", async () => {
    const identity = { issuer, subject: "member-1" };
    const created = await store.create({
      identity, terms: { organ: "pembina", positionLabel: null, termStart: "2026-02-01", termEnd: "2026-11-01" },
      reason: "SK Pembina", provisioningPath: "existing_staff", actor,
    });
    expect(await store.getEffective(identity, "2026-01-31")).toBeNull();
    expect((await store.getEffective(identity, "2026-02-01"))?.id).toBe(created.id);
    expect((await store.getEffective(identity, "2026-10-31"))?.id).toBe(created.id);
    // ORGAN-IMPL-002 §7: termEnd is the last day in office, inclusive.
    expect((await store.getEffective(identity, "2026-11-01"))?.id).toBe(created.id);
    expect(await store.getEffective(identity, "2026-11-02")).toBeNull();
    await store.end({ id: created.id, reason: "Masa jabatan selesai", actor });
    expect(await store.getEffective(identity, "2026-06-01")).toBeNull();
  });

  it("keeps at most one active membership per identity and lists terms ending within 30 days", async () => {
    const identity = { issuer, subject: "member-2" };
    await store.create({ identity, terms: { organ: "pengawas", positionLabel: null, termStart: "2025-01-01", termEnd: "2026-11-10" }, reason: "SK", provisioningPath: "existing_staff", actor });
    await expect(store.create({ identity, terms: { organ: "pembina", positionLabel: null, termStart: "2025-01-01", termEnd: null }, reason: "SK", provisioningPath: "existing_staff", actor }))
      .rejects.toMatchObject({ name: "OrganMembershipConflictError" });
    await store.create({ identity: { issuer, subject: "member-3" }, terms: { organ: "pembina", positionLabel: null, termStart: "2025-01-01", termEnd: null }, reason: "SK", provisioningPath: "existing_staff", actor });
    const ending = await store.listEndingWithin(30, "2026-10-17");
    expect(ending.map((record) => record.identity.subject)).toEqual(["member-2"]);
    expect(await store.listEndingWithin(30, "2026-09-01")).toEqual([]);
  });
});

const form = (overrides: Record<string, unknown> = {}) => ({
  fullName: "Pembina Sintetis",
  email: "pembina.sintetis@example.test",
  whatsapp: "0812-3456-7890",
  ...terms,
  organ: "pembina",
  reason: "SK Pembina 2026",
  applicationKeys: ["hcis"],
  ...overrides,
});

/** What the page does: look the person up, show them, then save with what was shown. */
async function addConfirmed(body: Record<string, unknown>) {
  const found = await service.lookup({ email: body.email, whatsapp: body.whatsapp }, admin);
  if (found.kind === "blocked") throw new Error(`blocked: ${found.reason}`);
  const expected = found.kind === "new" ? { kind: "new", subject: null } : { kind: found.kind, subject: found.subject };
  return service.add({ ...body, expect: expected }, actor, admin);
}

async function addStaff(subject: string, options: { workingHcis?: boolean } = {}) {
  const user = realm.users.get(subject) ?? realm.add({ subject, username: `nip-${subject}`, totp: true });
  // An employee normally holds HCIS for the job already; that access is theirs, not the membership's.
  if (options.workingHcis ?? true) {
    const identity = { issuer, subject };
    if ((await access.getAccess(identity, "hcis"))?.status !== "active") {
      await access.grant({ identity, applicationKey: "hcis", reason: "Pegawai", actor });
    }
  }
  return addConfirmed(form({ email: user.email, whatsapp: null, organ: "pengurus" }));
}

const stepsOf = (result: { steps: Array<{ step: string; target: string; status: string }> }) =>
  result.steps.map((step) => `${step.step}:${step.target}:${step.status}`);

describe("ORGAN-IMPL-002 §3.2 lookup", () => {
  it("finds a staff Akun SQ from the e-mail and shows who it is before anything is saved", async () => {
    realm.add({ subject: "staff-1", username: "19870021", email: "pengurus.staf@example.test", firstName: "Pengurus", lastName: "Staf", totp: false });
    const found = await service.lookup({ email: "Pengurus.Staf@example.test" }, admin);
    expect(found).toEqual({
      kind: "staff",
      subject: "staff-1",
      person: { displayName: "Pengurus Staf", username: "19870021", email: "pengurus.staf@example.test", totpConfigured: false },
    });
    expect(await auditActions()).toEqual([]);
  });

  it("finds the account from the WhatsApp number when the e-mail is unknown", async () => {
    realm.add({ subject: "staff-wa", username: "19870031" });
    await links.recordContact({ identity: { issuer, subject: "staff-wa" }, channel: "whatsapp", value: "81234567890", verifiedAt: new Date(), method: "activation_link_whatsapp" });
    const found = await service.lookup({ email: "alamat.lain@example.test", whatsapp: "+62 812-3456-7890" }, admin);
    expect(found).toMatchObject({ kind: "staff", subject: "staff-wa" });
  });

  it("finds an employee whose e-mail Keycloak no longer holds, from Hub's own contacts", async () => {
    realm.add({ subject: "staff-wa-only", username: "19870071", email: "", firstName: "Pegawai", lastName: "Aktif" });
    await links.recordContact({
      identity: { issuer, subject: "staff-wa-only" }, channel: "email", value: "Pegawai.Aktif@example.test", verifiedAt: null,
      method: "revoked_for_whatsapp_activation",
    });
    const found = await service.lookup({ email: "pegawai.aktif@example.test", whatsapp: "" }, admin);
    expect(found).toMatchObject({ kind: "staff", subject: "staff-wa-only" });
  });

  it("answers new for a person nobody knows", async () => {
    expect(await service.lookup({ email: "orang.baru@example.test", whatsapp: "081299998888" }, admin)).toEqual({ kind: "new" });
  });

  it("refuses with a sentence when the e-mail and the number point at two accounts", async () => {
    realm.add({ subject: "staff-a", username: "19870041", email: "satu@example.test" });
    realm.add({ subject: "staff-b", username: "19870042" });
    await links.recordContact({ identity: { issuer, subject: "staff-b" }, channel: "whatsapp", value: "81234567890", verifiedAt: null, method: "x" });
    const found = await service.lookup({ email: "satu@example.test", whatsapp: "081234567890" }, admin);
    expect(found).toMatchObject({ kind: "blocked", reason: "AMBIGUOUS" });
    expect(found.kind === "blocked" && found.message).toMatch(/dua Akun SQ yang berbeda/);
  });

  it("refuses a disabled staff account, an existing member and the administrator themself", async () => {
    realm.add({ subject: "staff-off", username: "19870051", email: "keluar@example.test", enabled: false, firstName: "Mantan", lastName: "Pegawai" });
    expect(await service.lookup({ email: "keluar@example.test" }, admin)).toMatchObject({ kind: "blocked", reason: "STAFF_DISABLED" });

    realm.add({ subject: "staff-m", username: "19870052", totp: true, firstName: "Anggota", lastName: "Lama" });
    const added = await addStaff("staff-m");
    const again = await service.lookup({ email: realm.users.get("staff-m")!.email }, admin);
    expect(again).toMatchObject({ kind: "blocked", reason: "ALREADY_MEMBER", membershipId: added.membership!.id });
    expect(again.kind === "blocked" && again.message).toMatch(/Anggota Lama sudah tercatat sebagai Pengurus sejak 1 Januari 2026/);

    realm.add({ subject: admin.subject, username: "19870001", email: "admin@example.test" });
    expect(await service.lookup({ email: "admin@example.test" }, admin)).toMatchObject({ kind: "blocked", reason: "SELF" });
  });

  it("rejects a number that is not an Indonesian mobile number", async () => {
    await expect(service.lookup({ email: "a@example.test", whatsapp: "+1 202 555 0101" }, admin)).rejects.toBeTruthy();
  });
});

describe("ORGAN-IMPL-002 §3 add, Path A (staff)", () => {
  it("creates the membership, requires TOTP, and grants Portal Organ plus the chosen applications", async () => {
    realm.add({ subject: "staff-1", username: "19870021", totp: false });
    const result = await addConfirmed(form({ email: "19870021@example.test", whatsapp: null, organ: "pengurus", applicationKeys: ["hcis", "aset"] }));
    expect(result.outcome).toBe("succeeded");
    expect(stepsOf(result)).toEqual([
      "totp_requirement:akun-sq:succeeded",
      "organ_membership:organ-membership:succeeded",
      "application_access:organ:succeeded",
      "application_access:hcis:succeeded",
      "application_access:aset:succeeded",
    ]);
    expect(realm.users.get("staff-1")?.requiredActions).toContain("CONFIGURE_TOTP");
    // Portal Organ is a door, not a domain role: no reminder for it.
    expect(result.domainRoleReminders.map((item) => item.key)).toEqual(["hcis", "aset"]);
    expect(realm.calls.filter((call) => call.startsWith("activation:"))).toEqual([]);
    expect(whatsapp.sent).toEqual([]);
    expect(await store.getEffective({ issuer, subject: "staff-1" }, "2026-10-17")).not.toBeNull();
  });

  it("refuses to save a person other than the one the administrator confirmed", async () => {
    const body = form({ email: "nanti.dipakai@example.test" });
    // The administrator saw "new"; meanwhile the address became a staff account.
    realm.add({ subject: "staff-late", username: "19870061", email: "nanti.dipakai@example.test" });
    await expect(service.add({ ...body, expect: { kind: "new", subject: null } }, actor, admin))
      .rejects.toMatchObject({ code: "ORGAN_LOOKUP_CHANGED" });
    expect(realm.calls).not.toContain("createOrganMember");
    expect(await store.listActive()).toEqual([]);
  });

  it("requires the end of the term for a new member (K-1) and refuses applications outside the list", async () => {
    realm.add({ subject: "staff-2", username: "19870022", totp: true });
    const expect2 = { kind: "staff", subject: "staff-2" };
    await expect(service.add({ ...form({ email: "19870022@example.test", whatsapp: null, termEnd: undefined }), expect: expect2 }, actor, admin))
      .rejects.toBeTruthy();
    await expect(service.add({ ...form({ email: "19870022@example.test", whatsapp: null, termEnd: null }), expect: expect2 }, actor, admin))
      .rejects.toBeTruthy();
    await expect(service.add({ ...form({ email: "19870022@example.test", whatsapp: null, applicationKeys: ["karir"] }), expect: expect2 }, actor, admin))
      .rejects.toMatchObject({ code: "NOT_GOVERNANCE_APPLICATION" });
    expect(await store.listActive()).toEqual([]);
    expect(await auditActions()).toEqual([]);
  });

  it("does not create the membership when the TOTP requirement cannot be set, and a retry is safe", async () => {
    realm.add({ subject: "staff-3", username: "19870023", totp: false });
    realm.failTotpRequirement = true;
    const body = form({ email: "19870023@example.test", whatsapp: null });
    const failed = await addConfirmed(body);
    expect(failed.outcome).toBe("failed");
    expect(await store.getActive({ issuer, subject: "staff-3" })).toBeNull();
    realm.failTotpRequirement = false;
    expect((await addConfirmed(body)).outcome).toBe("succeeded");
    expect((await auditActions()).filter((action) => action === "organ_membership.grant:succeeded")).toHaveLength(1);
  });

  it("treats an account Hub never created as staff even without a NIP, and sends it no account action", async () => {
    realm.add({ subject: "staff-9", username: "staf.tanpa.nip@example.test", email: "staf.tanpa.nip@example.test", totp: true });
    const result = await addConfirmed(form({ email: "staf.tanpa.nip@example.test" }));
    expect(result.membership?.provisioningPath).toBe("existing_staff");
    expect(realm.calls.filter((call) => call.startsWith("activation:") || call === "createOrganMember")).toEqual([]);
    expect(whatsapp.sent).toEqual([]);
  });

  it("changes terms with reason and audit, and ending never disables the identity (AC 3b)", async () => {
    realm.add({ subject: "staff-4", username: "19870024", totp: true });
    const added = await addStaff("staff-4");
    const id = added.membership!.id;
    const changed = await service.change(id, { ...terms, positionLabel: "Ketua Pengurus", reason: "Perubahan SK" }, actor, admin);
    expect(changed.membership.positionLabel).toBe("Ketua Pengurus");
    expect(changed.membership.id).toBe(id);
    expect((await service.endPreview(id)).path).toBe("existing_staff");
    const ended = await service.end(id, { reason: "Masa jabatan selesai", confirm: true }, actor, admin);
    expect(ended.outcome).toBe("succeeded");
    expect(realm.users.get("staff-4")?.enabled).toBe(true);
    expect(realm.calls.filter((call) => call.startsWith("setEnabled"))).toEqual([]);
  });
});

describe("ORGAN-IMPL-002 §3.4 add, Path B (new Akun SQ) and its activation", () => {
  it("creates the account, hands the activation to Kirim SQ, and never shows the link", async () => {
    const result = await addConfirmed(form());
    expect(result.outcome).toBe("succeeded");
    expect(stepsOf(result)).toEqual([
      "identity:akun-sq:succeeded",
      "organ_membership:organ-membership:succeeded",
      "application_access:organ:succeeded",
      "application_access:hcis:succeeded",
      // ORGAN-IMPL-003: every governance application comes with the membership, whatever was ticked.
      "application_access:aset:succeeded",
      "activation_whatsapp:akun-sq:succeeded",
      // ACT-PAR-001: surelnya tidak lagi menunggu WhatsApp gagal.
      "activation_email:akun-sq:succeeded",
    ]);
    const [created] = [...realm.users.values()];
    expect(created!.username).toBe("pembina.sintetis@example.test");
    // ACT-PAR-001: memaksa verifikasi surel pada login pertama akan mengurung orang yang
    // mengaktifkan lewat WhatsApp justru karena surelnya tidak sampai.
    expect(created!.requiredActions).toEqual(["UPDATE_PASSWORD", "CONFIGURE_TOTP"]);
    expect(created!.requiredActions).not.toContain("VERIFY_EMAIL");
    // The link is a credential: in the message, never in the answer to the screen.
    expect(JSON.stringify(result)).not.toContain("/aktivasi");
    expect(whatsapp.sent).toHaveLength(1);
    expect(whatsapp.sent[0]!.to).toBe("+6281234567890");
    expect(whatsapp.sent[0]!.text).toContain("https://hub.example.test/aktivasi#t=");
    expect(whatsapp.sent[0]!.text).toContain("Pembina Yayasan Sabilul Qur'an");
    expect(whatsapp.sent[0]!.ref).not.toMatch(/pembina|8123/);
    // ACT-PAR-001: justru ada kiriman kedua. Di sini SQ Hub belum memegang surelnya sendiri,
    // jadi yang berangkat adalah execute-actions Keycloak -- satu kali, untuk identitas ini.
    expect(realm.calls.filter((call) => call.startsWith("activation:"))).toHaveLength(1);
    const contacts = await links.contactsFor({ issuer, subject: created!.subject });
    expect(contacts.map((contact) => [contact.channel, contact.value, contact.verifiedAt]).sort()).toEqual([
      ["email", "pembina.sintetis@example.test", null],
      ["whatsapp", "81234567890", null],
    ]);
    const audit = await pool.query<{ payload: unknown }>("SELECT payload FROM platform_audit_events WHERE action = 'organ_identity.activation_link_issued'");
    expect(audit.rows).toHaveLength(1);
    expect(JSON.stringify(audit.rows)).not.toMatch(/aktivasi#t=|8123|pembina\./);
  });

  it("falls back to e-mail when Kirim SQ refuses, and kills the link nobody received", async () => {
    whatsapp.refuse = "WHATSAPP_REJECTED";
    const result = await addConfirmed(form());
    const subject = [...realm.users.keys()][0]!;
    expect(stepsOf(result).slice(-2)).toEqual(["activation_whatsapp:akun-sq:failed", "activation_email:akun-sq:succeeded"]);
    expect(result.steps.find((step) => step.step === "activation_whatsapp")?.message).toMatch(/Kirim SQ menolak/);
    // The activation did go out, through the fallback.
    expect(result.outcome).toBe("succeeded");
    expect(realm.calls).toContain(`activation:${subject}`);
    const link = await pool.query<{ revoked_reason: string | null }>("SELECT revoked_reason FROM staff_activation_links");
    expect(link.rows.map((row) => row.revoked_reason)).toEqual(["send_failed"]);
  });

  it("uses e-mail straight away when there is no WhatsApp number", async () => {
    const result = await addConfirmed(form({ whatsapp: "" }));
    expect(stepsOf(result).slice(-2)).toEqual(["activation_whatsapp:akun-sq:noop", "activation_email:akun-sq:succeeded"]);
    expect(whatsapp.sent).toEqual([]);
  });

  it("re-appoints a former organ member on the same Akun SQ instead of creating a second one", async () => {
    const first = await addConfirmed(form());
    const subject = [...realm.users.keys()][0]!;
    await service.end(first.membership!.id, { reason: "Masa jabatan selesai", confirm: true }, actor, admin);
    expect(realm.users.get(subject)?.enabled).toBe(false);

    const found = await service.lookup({ email: "pembina.sintetis@example.test", whatsapp: "081234567890" }, admin);
    expect(found).toMatchObject({ kind: "organ_account", subject, person: { enabled: false, activated: false } });
    const again = await addConfirmed(form({ organ: "pengawas", termStart: "2031-01-01", termEnd: "2035-12-31" }));
    expect(again.steps[0]).toMatchObject({ step: "identity", status: "succeeded" });
    expect(realm.users.get(subject)?.enabled).toBe(true);
    expect(realm.calls.filter((call) => call === "createOrganMember")).toHaveLength(1);
    expect((await store.getActive({ issuer, subject }))?.organ).toBe("pengawas");
  });

  it("resends over the chosen channel; a new WhatsApp link supersedes the old one", async () => {
    const added = await addConfirmed(form());
    const id = added.membership!.id;
    const resend = { reason: "Pesan pertama terhapus", confirm: true };
    const viaWhatsApp = await service.resendActivation(id, { ...resend, channel: "whatsapp" }, actor, admin);
    expect(viaWhatsApp.steps.map((step) => `${step.step}:${step.status}`)).toEqual(["activation_whatsapp:succeeded"]);
    // ACT-PAR-001: penambahan tadi menerbitkan dua tautan, satu per saluran. Kirim ulang lewat
    // WhatsApp menggantikan tautan WhatsApp-nya saja; tautan surel yang mungkin sudah sampai
    // dengan benar tidak ikut dibunuh hanya karena nomornya yang dibetulkan.
    const rows = await pool.query<{ channel: string; revoked_reason: string | null }>(
      "SELECT channel, revoked_reason FROM staff_activation_links ORDER BY created_at",
    );
    // Di blok ini pasangan surelnya adalah token Keycloak, bukan baris di tabel ini, jadi yang
    // tercatat hanya saluran WhatsApp: yang lama tergantikan, yang baru hidup.
    expect(rows.rows.map((row) => `${row.channel}:${row.revoked_reason ?? "hidup"}`)).toEqual([
      "whatsapp:superseded", "whatsapp:hidup",
    ]);
    const viaEmail = await service.resendActivation(id, { ...resend, channel: "email" }, actor, admin);
    expect(viaEmail.steps.map((step) => `${step.step}:${step.status}`)).toEqual(["activation_email:succeeded"]);
    // ACT-PAR-001: kirim ulang di satu saluran tidak lagi membunuh saluran yang lain. Yang
    // tercabut hanya tautan lama **di saluran yang sama**.
    const after = await pool.query<{ channel: string; revoked_reason: string | null }>(
      "SELECT channel, revoked_reason FROM staff_activation_links ORDER BY created_at",
    );
    const hidup = after.rows.filter((row) => row.revoked_reason === null);
    expect(hidup.map((row) => row.channel)).toEqual(["whatsapp"]);
  });

  it("reports a failed activation step instead of failing a save that already created the membership", async () => {
    const broken = new OrganActivation({
      links: Object.assign(Object.create(links) as PgStaffActivationStore, {
        issueLink: async () => { throw new Error("synthetic database failure"); },
      }),
      management: realm.management(), audit: (entry) => store.audit(entry), whatsapp, linkOrigin: "https://hub.example.test", ttlHours: 12,
    });
    service = new OrganMembershipService(store, access, realm.directory(), realm.management(), lifecycle, undefined, {
      links, activation: broken, today: () => today,
    });
    const added = await addConfirmed(form());
    expect(added.membership).not.toBeNull();
    // ACT-PAR-001: dua langkah sekarang, dan **keduanya** gagal karena yang rusak adalah
    // penerbitan tautannya. Yang dijaga tetap sama: keanggotaannya tersimpan, kegagalannya
    // dilaporkan sebagai langkah, bukan sebagai penyimpanan yang gagal.
    const aktivasi = added.steps.filter((step) => step.step.startsWith("activation_"));
    // Yang rusak hanya penerbitan tautan, jadi WhatsApp gagal sementara surel lewat Keycloak
    // tetap berangkat -- dan itulah gunanya pengiriman paralel: satu jalan rusak, satu tetap ada.
    expect(aktivasi.map((step) => `${step.step}:${step.status}`)).toEqual([
      "activation_whatsapp:failed", "activation_email:succeeded",
    ]);
    // ACT-PAR-001: satu saluran yang gagal di samping satu yang berangkat bukan penyimpanan yang
    // gagal -- orangnya tetap punya jalan masuk, dan kegagalannya tetap terbaca sebagai langkah.
    expect(added.outcome).toBe("succeeded");
  });

  it("never sends account actions to a staff identity or a Path A membership", async () => {
    const resend = { reason: "Kirim ulang", confirm: true, channel: "email" };
    const pending = ["VERIFY_EMAIL", "UPDATE_PASSWORD", "CONFIGURE_TOTP"];
    realm.add({ subject: "staff-7", username: "19870027", employeeId: "hcis:employee:7", requiredActions: pending });
    const staffRecord = await store.create({
      identity: { issuer, subject: "staff-7" }, terms: { organ: "pengawas", positionLabel: null, termStart: "2026-01-01", termEnd: null },
      reason: "SK", provisioningPath: "organ_identity", actor,
    });
    await expect(service.resendActivation(staffRecord.id, resend, actor, admin)).rejects.toMatchObject({ code: "ORGAN_PATH_B_ONLY" });
    realm.add({ subject: "staff-8", username: "19870028", requiredActions: pending });
    const pathA = await store.create({
      identity: { issuer, subject: "staff-8" }, terms: { organ: "pembina", positionLabel: null, termStart: "2026-01-01", termEnd: null },
      reason: "SK", provisioningPath: "existing_staff", actor,
    });
    await expect(service.resendActivation(pathA.id, resend, actor, admin)).rejects.toMatchObject({ code: "ORGAN_PATH_B_ONLY" });
    expect(realm.calls.filter((call) => call.startsWith("activation:"))).toEqual([]);
    expect(whatsapp.sent).toEqual([]);
  });

  it("ending revokes Application Access and disables the identity through offboarding (AC 3b)", async () => {
    const added = await addConfirmed(form());
    const subject = [...realm.users.keys()][0]!;
    const preview = await service.endPreview(added.membership!.id);
    expect(preview.path).toBe("organ_identity");
    const ended = await service.end(added.membership!.id, { reason: "Masa jabatan selesai", confirm: true }, actor, admin);
    expect(ended.outcome).toBe("succeeded");
    expect(realm.users.get(subject)?.enabled).toBe(false);
    expect((await access.getAccess({ issuer, subject }, "hcis"))?.status).toBe("revoked");
    expect((await access.getAccess({ issuer, subject }, "organ"))?.status).toBe("revoked");
  });

  it("a Path B member who becomes an Employee keeps the same identity and counts as Path A", async () => {
    const added = await addConfirmed(form());
    const subject = [...realm.users.keys()][0]!;
    const provisioned = await lifecycle.provision({
      staffType: "employee", employeeNumber: "19870099", username: "19870099", firstName: "Pembina", lastName: "Sintetis",
      email: "pembina.sintetis@example.test", enabled: true, reason: "Diangkat sebagai pegawai",
    }, actor);
    expect(provisioned.identity.subject).toBe(subject);
    expect((await store.getActive({ issuer, subject }))?.provisioningPath).toBe("existing_staff");
    const ended = await service.end(added.membership!.id, { reason: "Masa jabatan selesai", confirm: true }, actor, admin);
    expect(ended.path).toBe("existing_staff");
    expect(realm.users.get(subject)?.enabled).toBe(true);
  });
});

describe("ORGAN-IMPL-002 §2 states", () => {
  const stateOf = async (id: string) => (await service.overview()).members.find((member) => member.id === id)!;

  it("reads waiting, expired link, active, ending soon and ended in plain words", async () => {
    const added = await addConfirmed(form({ termEnd: "2030-12-31" }));
    const id = added.membership!.id;
    const subject = [...realm.users.keys()][0]!;
    expect(await stateOf(id)).toMatchObject({
      state: "menunggu_aktivasi",
      activation: { pending: true, live: true, channel: "whatsapp" },
      whatsapp: { hint: "7890", verified: false },
    });

    // ACT-PAR-001: sejak surel ikut berangkat, token surel Keycloak masih hidup 12 jam meski
    // baris tautannya sudah lewat -- dan itu memang bukan "tautan kedaluwarsa". Supaya yang diuji
    // tetap keadaan "semua jalan sudah mati", keduanya ditarik mundur.
    await pool.query("UPDATE staff_activation_links SET expires_at = now() - interval '1 minute'");
    await pool.query("UPDATE platform_audit_events SET occurred_at = now() - interval '13 hours'");
    expect((await stateOf(id)).state).toBe("tautan_kedaluwarsa");

    const user = realm.users.get(subject)!;
    realm.users.set(subject, { ...user, requiredActions: ["CONFIGURE_TOTP"] });
    expect((await stateOf(id)).state).toBe("aktif");

    today = "2030-12-01";
    expect(await stateOf(id)).toMatchObject({ state: "segera_habis", daysLeft: 30 });

    await service.end(id, { reason: "Selesai", confirm: true }, actor, admin);
    expect((await stateOf(id)).state).toBe("berakhir");
  });

  it("counts a fallback e-mail younger than its 12 hours as a live link", async () => {
    whatsapp.refuse = "WHATSAPP_NOT_CONNECTED";
    const added = await addConfirmed(form());
    expect(await stateOf(added.membership!.id)).toMatchObject({ state: "menunggu_aktivasi", activation: { channel: "email" } });
    await pool.query("UPDATE platform_audit_events SET occurred_at = now() - interval '13 hours' WHERE action = 'organ_identity.activation_email'");
    expect((await stateOf(added.membership!.id)).state).toBe("tautan_kedaluwarsa");
  });
});

describe("HUB-IMPL-013 offboarding amendment", () => {
  it("offboarding ends any active organ membership as an additional verified step", async () => {
    realm.add({ subject: "staff-6", username: "19870026", totp: true, firstName: "Staf", lastName: "Sintetis" });
    await addStaff("staff-6");
    const preview = await lifecycle.previewOffboarding("staff-6");
    expect(preview.organMembership).toBe(true);
    const result = await lifecycle.offboard({ subject: "staff-6", reason: "Resign", confirm: true }, actor);
    expect(result.outcome).toBe("succeeded");
    expect(result.steps.find((step) => step.step === "organ_membership")?.status).toBe("succeeded");
    expect(await store.getActive({ issuer, subject: "staff-6" })).toBeNull();
  });
});

describe("ORGAN-IMPL-002 §4 change (stage b)", () => {
  it("moving to another organ ends the old membership and creates the new one, keeping both", async () => {
    realm.add({ subject: "staff-20", username: "19870120", totp: true });
    const added = await addStaff("staff-20");
    const id = added.membership!.id;
    const moved = await service.change(id, { ...terms, organ: "pembina", positionLabel: "", reason: "SK Pembina baru" }, actor, admin);
    expect(moved.membership.organ).toBe("pembina");
    expect(moved.membership.id).not.toBe(id);
    const rows = await pool.query<{ organ: string; status: string }>(
      "SELECT organ, status FROM organ_memberships WHERE identity_subject = 'staff-20' ORDER BY created_at",
    );
    expect(rows.rows).toEqual([{ organ: "pengurus", status: "ended" }, { organ: "pembina", status: "active" }]);
    expect((await access.getAccess({ issuer, subject: "staff-20" }, "organ"))?.status).toBe("active");
  });

  it("changes a Path B member's e-mail and number, and never a staff member's", async () => {
    const added = await addConfirmed(form());
    const subject = [...realm.users.keys()][0]!;
    const changed = await service.change(added.membership!.id, {
      ...terms, organ: "pembina", reason: "Salah ketik", email: "Pembina.Baru@example.test", whatsapp: "0813-1111-2222",
    }, actor, admin);
    expect(changed.outcome).toBe("succeeded");
    expect(realm.users.get(subject)).toMatchObject({ username: "pembina.baru@example.test", email: "pembina.baru@example.test", emailVerified: false });
    const contacts = await links.contactsFor({ issuer, subject });
    expect(contacts.find((contact) => contact.channel === "whatsapp")?.value).toBe("81311112222");
    // The link sent to the old number dies with it.
    const live = await pool.query("SELECT 1 FROM staff_activation_links WHERE revoked_at IS NULL AND consumed_at IS NULL");
    expect(live.rowCount).toBe(0);

    realm.add({ subject: "staff-21", username: "19870121", totp: true });
    const staff = await addStaff("staff-21");
    await expect(service.change(staff.membership!.id, { ...terms, reason: "x", whatsapp: "081300000000" }, actor, admin))
      .rejects.toMatchObject({ code: "ORGAN_PATH_B_ONLY" });
  });

  it("refuses an e-mail another account holds, before changing anything", async () => {
    realm.add({ subject: "staff-22", username: "19870122", email: "terpakai@example.test" });
    const added = await addConfirmed(form());
    await expect(service.change(added.membership!.id, {
      ...terms, organ: "pengawas", reason: "Ganti", email: "terpakai@example.test",
    }, actor, admin)).rejects.toMatchObject({ code: "ORGAN_EMAIL_TAKEN" });
    expect((await store.getById(added.membership!.id))?.organ).toBe("pembina");
  });

  it("restores missing governance applications and never takes one away while the membership runs (ORGAN-IMPL-003)", async () => {
    realm.add({ subject: "staff-23", username: "19870123", totp: true });
    const added = await addStaff("staff-23");
    const identity = { issuer, subject: "staff-23" };
    expect((await access.getAccess(identity, "aset"))?.status).toBe("active");
    await access.revoke({ identity, applicationKey: "aset", reason: "Sintetis", actor });
    const changed = await service.change(added.membership!.id, { ...terms, reason: "Pulihkan", applicationKeys: [] }, actor, admin);
    expect(changed.steps.filter((step) => step.step === "application_access").map((step) => `${step.target}:${step.message}`))
      .toEqual(["aset:Akses aplikasi diberikan."]);
    expect((await access.getAccess(identity, "organ"))?.status).toBe("active");
    expect((await access.getAccess(identity, "aset"))?.status).toBe("active");
    expect((await access.getAccess(identity, "hcis"))?.status).toBe("active");

    const organ = await addConfirmed(form());
    const subject = [...realm.users.keys()].find((key) => !key.startsWith("staff-"))!;
    // A stale form naming one application no longer takes the others away.
    await service.change(organ.membership!.id, { ...terms, organ: "pembina", reason: "Akses baru", applicationKeys: ["aset"] }, actor, admin);
    expect((await access.getAccess({ issuer, subject }, "hcis"))?.status).toBe("active");
    expect((await access.getAccess({ issuer, subject }, "aset"))?.status).toBe("active");
    expect((await access.getAccess({ issuer, subject }, "organ"))?.status).toBe("active");
  });

  it("ending or deleting an employee's membership takes back only what came with it (ORGAN-IMPL-003)", async () => {
    for (const finish of ["end", "delete"] as const) {
      const subject = `staff-3${finish === "end" ? "0" : "1"}`;
      realm.add({ subject, username: `1987013${finish === "end" ? "0" : "1"}`, totp: true });
      const identity = { issuer, subject };
      // HCIS is this employee's working access, granted for the job before any membership.
      await access.grant({ identity, applicationKey: "hcis", reason: "Pegawai", actor });
      const added = await addStaff(subject);
      expect((await access.getAccess(identity, "aset"))?.reason).toContain("[ikut keanggotaan organ]");
      expect((await access.getAccess(identity, "hcis"))?.reason).toBe("Pegawai");
      if (finish === "end") {
        await service.end(added.membership!.id, { reason: "Selesai", confirm: true }, actor, admin);
      } else {
        await service.remove(added.membership!.id, { reason: "Salah orang", confirm: true }, actor, admin);
      }
      expect((await access.getAccess(identity, "aset"))?.status).toBe("revoked");
      expect((await access.getAccess(identity, "organ"))?.status).toBe("revoked");
      expect((await access.getAccess(identity, "hcis"))?.status).toBe("active");
    }
  });

  it("still refuses an application that publishes no governance summary", async () => {
    const added = await addConfirmed(form());
    await expect(service.change(added.membership!.id, { ...terms, organ: "pembina", reason: "x", applicationKeys: ["tidak-ada"] }, actor, admin))
      .rejects.toMatchObject({ code: "NOT_GOVERNANCE_APPLICATION" });
  });

  it("an e-mail change kills the activation link that went to the old address, and only that one", async () => {
    const added = await addConfirmed(form());
    const hidup = async () => (await pool.query<{ channel: string }>(
      "SELECT channel FROM staff_activation_links WHERE revoked_at IS NULL AND consumed_at IS NULL ORDER BY channel",
    )).rows.map((row) => row.channel);
    // Di blok ini SQ Hub belum memegang surelnya sendiri, jadi pasangan surelnya adalah token
    // Keycloak, bukan baris di tabel ini. Yang tercatat tetap satu.
    expect(await hidup()).toEqual(["whatsapp"]);
    await service.change(added.membership!.id, { ...terms, organ: "pembina", reason: "Salah ketik", email: "betul@example.test" }, actor, admin);
    // ACT-PAR-001: membetulkan satu salah ketik alamat tidak boleh ikut membunuh tautan WhatsApp
    // yang menit lalu sampai dengan benar -- anggota yang menekannya akan dijawab "sudah ada
    // tautan yang lebih baru", padahal tidak ada. Justru keadaan inilah yang hendak ditolong.
    expect(await hidup()).toEqual(["whatsapp"]);
  });
});

describe("ORGAN-IMPL-002 §5 end, Path A (stage b)", () => {
  it("revokes Portal Organ and leaves the employee's other applications", async () => {
    realm.add({ subject: "staff-24", username: "19870124", totp: true });
    const added = await addStaff("staff-24");
    const ended = await service.end(added.membership!.id, { reason: "Selesai", confirm: true }, actor, admin);
    expect(ended.steps.map((step) => `${step.step}:${step.target}:${step.status}`))
      .toEqual([
        "organ_membership:organ-membership:succeeded",
        // ORGAN-IMPL-003: what came with the membership goes with it, Portal Organ last.
        "application_access:aset:succeeded",
        "application_access:organ:succeeded",
      ]);
    const identity = { issuer, subject: "staff-24" };
    expect((await access.getAccess(identity, "organ"))?.status).toBe("revoked");
    expect((await access.getAccess(identity, "aset"))?.status).toBe("revoked");
    expect((await access.getAccess(identity, "hcis"))?.status).toBe("active");
    expect(realm.users.get("staff-24")?.enabled).toBe(true);
  });
});

describe("ORGAN-IMPL-002 §6 delete (stage b)", () => {
  it("deletes a Path B membership never activated, with its account, access and contacts", async () => {
    const added = await addConfirmed(form());
    const id = added.membership!.id;
    const subject = [...realm.users.keys()][0]!;
    expect((await service.detail(id)).deletion).toMatchObject({ allowed: true, reason: null });
    await pool.query("TRUNCATE platform_audit_events");
    const removed = await service.remove(id, { reason: "Salah undang", confirm: true }, actor, admin);
    expect(removed.outcome).toBe("succeeded");
    expect(realm.users.has(subject)).toBe(false);
    expect(await store.getById(id)).toBeNull();
    expect((await access.getAccess({ issuer, subject }, "organ"))?.status).toBe("revoked");
    expect(await links.contactsFor({ issuer, subject })).toEqual([]);
    const audit = await pool.query<{ payload: Record<string, unknown> }>(
      "SELECT payload FROM platform_audit_events WHERE action = 'organ_membership.delete'",
    );
    expect(audit.rows).toHaveLength(1);
    const text = JSON.stringify(audit.rows[0]!.payload);
    expect(text).not.toMatch(/Pembina Sintetis|example\.test|81234567890/);
    expect(audit.rows[0]!.payload).toMatchObject({ organ: "pembina", reason: "Salah undang", provisioningPath: "organ_identity" });
  });

  it("refuses to delete an activated account or anyone who opened Portal Organ, changing nothing", async () => {
    const added = await addConfirmed(form());
    const subject = [...realm.users.keys()][0]!;
    realm.users.set(subject, { ...realm.users.get(subject)!, requiredActions: ["CONFIGURE_TOTP"] });
    expect((await service.detail(added.membership!.id)).deletion).toMatchObject({ allowed: false, reason: "ACTIVATED" });
    await expect(service.remove(added.membership!.id, { reason: "x", confirm: true }, actor, admin))
      .rejects.toMatchObject({ code: "ORGAN_DELETE_NOT_ALLOWED" });
    expect(realm.users.has(subject)).toBe(true);

    realm.add({ subject: "staff-25", username: "19870125", totp: true });
    const staff = await addStaff("staff-25");
    await pool.query(
      `INSERT INTO hub_sessions (id, token_hash, identity_issuer, identity_subject, display_name, expires_at, client_id)
       VALUES (gen_random_uuid(), 'synthetic-hash-25', $1, 'staff-25', 'Synthetic', now() - interval '1 day', 'sq-organ')`,
      [issuer],
    );
    expect((await service.detail(staff.membership!.id)).deletion).toMatchObject({ allowed: false, reason: "USED" });
    await expect(service.remove(staff.membership!.id, { reason: "x", confirm: true }, actor, admin))
      .rejects.toMatchObject({ code: "ORGAN_DELETE_NOT_ALLOWED" });
    expect(await store.getById(staff.membership!.id)).not.toBeNull();
  });

  it("touches nothing but the link when the person activates just before the account is deleted", async () => {
    const added = await addConfirmed(form());
    const subject = [...realm.users.keys()][0]!;
    const management = realm.management();
    const racing = new OrganMembershipService(store, access, realm.directory(), {
      ...management,
      deleteOrganMember: async (target: string) => {
        realm.users.set(target, { ...realm.users.get(target)!, requiredActions: ["CONFIGURE_TOTP"] });
        return management.deleteOrganMember(target);
      },
    }, lifecycle, undefined, { links, usage: new PgOrganPortalUsage(pool, { clientId: "sq-organ", digestKey: "k" }), today: () => today });
    await expect(racing.remove(added.membership!.id, { reason: "x", confirm: true }, actor, admin)).rejects.toBeTruthy();
    expect(realm.users.has(subject)).toBe(true);
    expect((await access.getAccess({ issuer, subject }, "organ"))?.status).toBe("active");
    expect((await links.contactsFor({ issuer, subject })).length).toBeGreaterThan(0);
    expect(await store.getById(added.membership!.id)).not.toBeNull();
  });

  it("refuses both rows of a person who moved organ, keeping the account the new one uses", async () => {
    const added = await addConfirmed(form());
    const subject = [...realm.users.keys()][0]!;
    const moved = await service.change(added.membership!.id, { ...terms, organ: "pengawas", reason: "Pindah" }, actor, admin);
    for (const id of [added.membership!.id, moved.membership.id]) {
      expect((await service.detail(id)).deletion).toMatchObject({ allowed: false, reason: "HISTORY" });
      await expect(service.remove(id, { reason: "x", confirm: true }, actor, admin)).rejects.toMatchObject({ code: "ORGAN_DELETE_NOT_ALLOWED" });
    }
    expect(realm.users.has(subject)).toBe(true);
  });

  it("fails closed when Keycloak or the usage record cannot be read", async () => {
    const added = await addConfirmed(form());
    const subject = [...realm.users.keys()][0]!;
    realm.failInspect = true;
    expect(await service.deletePreview(added.membership!.id)).toMatchObject({ deletable: false, reason: "UNKNOWN", path: "organ_identity" });
    await expect(service.remove(added.membership!.id, { reason: "x", confirm: true }, actor, admin)).rejects.toMatchObject({ code: "ORGAN_DELETE_NOT_ALLOWED" });
    realm.failInspect = false;
    expect((await access.getAccess({ issuer, subject }, "organ"))?.status).toBe("active");

    const blind = new OrganMembershipService(store, access, realm.directory(), realm.management(), lifecycle, undefined, {
      links, usage: new PgOrganPortalUsage(pool, null), today: () => today,
    });
    expect(await blind.deletePreview(added.membership!.id)).toMatchObject({ deletable: false, reason: "UNKNOWN" });
  });

  it("deletes an unused Path A membership without touching the employee's account or other access", async () => {
    realm.add({ subject: "staff-26", username: "19870126", totp: true });
    const staff = await addStaff("staff-26");
    const removed = await service.remove(staff.membership!.id, { reason: "Batal", confirm: true }, actor, admin);
    expect(removed.path).toBe("existing_staff");
    expect(realm.users.has("staff-26")).toBe(true);
    const identity = { issuer, subject: "staff-26" };
    expect((await access.getAccess(identity, "organ"))?.status).toBe("revoked");
    expect((await access.getAccess(identity, "hcis"))?.status).toBe("active");
    expect(realm.calls.filter((call) => call.startsWith("delete"))).toEqual([]);
  });
});

describe("ORGAN-IMPL-002 §7 term end (stage c)", () => {
  it("ends every membership past its last day through §5, as the system, once", async () => {
    realm.add({ subject: "staff-31", username: "19870131", totp: true });
    const staff = await addStaff("staff-31");
    const organ = await addConfirmed(form());
    const organSubject = [...realm.users.keys()].find((key) => !key.startsWith("staff-"))!;
    realm.add({ subject: "staff-32", username: "19870132", totp: true });
    const lastDayToday = await addStaff("staff-32");
    await pool.query("UPDATE organ_memberships SET term_end = '2026-10-16' WHERE id = ANY($1::uuid[])", [[staff.membership!.id, organ.membership!.id]]);
    await pool.query("UPDATE organ_memberships SET term_end = '2026-10-17' WHERE id = $1", [lastDayToday.membership!.id]);

    expect(await service.expireTerms()).toEqual({ ended: 2, failed: 0, retried: 0 });
    expect((await store.getById(staff.membership!.id))?.status).toBe("ended");
    expect((await access.getAccess({ issuer, subject: "staff-31" }, "organ"))?.status).toBe("revoked");
    expect((await access.getAccess({ issuer, subject: "staff-31" }, "hcis"))?.status).toBe("active");
    expect((await store.getById(organ.membership!.id))?.status).toBe("ended");
    expect(realm.users.get(organSubject)?.enabled).toBe(false);
    // Today is the last day of the third: still in office.
    expect((await store.getById(lastDayToday.membership!.id))?.status).toBe("active");
    const actors = await pool.query<{ actor_ref: string }>(
      "SELECT DISTINCT actor_ref FROM platform_audit_events WHERE action = 'organ_membership.end'",
    );
    expect(actors.rows.map((row) => row.actor_ref)).toEqual(["system:organ-term-expiry"]);
    expect(await service.expireTerms()).toEqual({ ended: 0, failed: 0, retried: 0 });
  });

  it("counts terms ending within 30 and 7 days for the reminders", async () => {
    for (const [subject, end] of [["staff-33", "2026-10-17"], ["staff-34", "2026-10-24"], ["staff-35", "2026-11-10"], ["staff-36", "2027-01-01"]] as const) {
      realm.add({ subject, username: `nip-${subject}`, totp: true });
      const added = await addStaff(subject);
      await pool.query("UPDATE organ_memberships SET term_end = $2 WHERE id = $1", [added.membership!.id, end]);
    }
    expect(await service.termReminders()).toEqual({ within30: 3, within7: 2 });
  });

  it("goes on past one person's failure and finishes that person on a later round", async () => {
    const organ = await addConfirmed(form());
    const organSubject = [...realm.users.keys()].find((key) => !key.startsWith("staff-"))!;
    realm.add({ subject: "staff-37", username: "19870137", totp: true });
    const staff = await addStaff("staff-37");
    await pool.query("UPDATE organ_memberships SET term_end = '2026-10-16' WHERE id = ANY($1::uuid[])", [[organ.membership!.id, staff.membership!.id]]);
    realm.failSetEnabledFor.add(organSubject);

    expect(await service.expireTerms()).toEqual({ ended: 1, failed: 1, retried: 0 });
    expect((await store.getById(staff.membership!.id))?.status).toBe("ended");
    expect(realm.users.get(organSubject)?.enabled).toBe(true);

    // Not while the operation may still be running; once it has settled, the round finishes it.
    realm.failSetEnabledFor.clear();
    expect(await service.expireTerms()).toEqual({ ended: 0, failed: 0, retried: 0 });
    await pool.query("UPDATE staff_lifecycle_operations SET updated_at = now() - interval '10 minutes'");
    expect(await service.expireTerms()).toEqual({ ended: 0, failed: 0, retried: 1 });
    expect(realm.users.get(organSubject)?.enabled).toBe(false);
    await pool.query("UPDATE staff_lifecycle_operations SET updated_at = now() - interval '10 minutes'");
    expect(await service.expireTerms()).toEqual({ ended: 0, failed: 0, retried: 0 });
  });

  it("keeps retrying until what came with the membership is gone (ORGAN-IMPL-003)", async () => {
    realm.add({ subject: "staff-39", username: "19870139", totp: true });
    const staff = await addStaff("staff-39");
    const identity = { issuer, subject: "staff-39" };
    await pool.query("UPDATE organ_memberships SET term_end = '2026-10-16' WHERE id = $1", [staff.membership!.id]);
    const revoke = vi.spyOn(access, "revoke").mockRejectedValueOnce(new Error("synthetic outage"));
    expect(await service.expireTerms()).toEqual({ ended: 0, failed: 1, retried: 0 });
    expect((await access.getAccess(identity, "aset"))?.status).toBe("active");
    // Portal Organ stays granted so the retry finds the membership; the portal refuses anyway.
    expect((await access.getAccess(identity, "organ"))?.status).toBe("active");
    revoke.mockRestore();
    expect(await service.expireTerms()).toEqual({ ended: 0, failed: 0, retried: 1 });
    expect((await access.getAccess(identity, "aset"))?.status).toBe("revoked");
    expect((await access.getAccess(identity, "organ"))?.status).toBe("revoked");
    expect((await access.getAccess(identity, "hcis"))?.status).toBe("active");
  });

  it("revokes Portal Organ again for an employee when the first revoke failed", async () => {
    realm.add({ subject: "staff-38", username: "19870138", totp: true });
    const staff = await addStaff("staff-38");
    await pool.query("UPDATE organ_memberships SET term_end = '2026-10-16' WHERE id = $1", [staff.membership!.id]);
    const revoke = vi.spyOn(access, "revoke").mockRejectedValueOnce(new Error("synthetic outage"));
    expect(await service.expireTerms()).toEqual({ ended: 0, failed: 1, retried: 0 });
    expect((await store.getById(staff.membership!.id))?.status).toBe("ended");
    expect((await access.getAccess({ issuer, subject: "staff-38" }, "organ"))?.status).toBe("active");
    revoke.mockRestore();
    expect(await service.expireTerms()).toEqual({ ended: 0, failed: 0, retried: 1 });
    expect((await access.getAccess({ issuer, subject: "staff-38" }, "organ"))?.status).toBe("revoked");
    expect((await access.getAccess({ issuer, subject: "staff-38" }, "hcis"))?.status).toBe("active");
  });

  it("leaves a membership alone when it was extended after the round listed it", async () => {
    realm.add({ subject: "staff-39", username: "19870139", totp: true });
    const staff = await addStaff("staff-39");
    await pool.query("UPDATE organ_memberships SET term_end = '2026-10-16' WHERE id = $1", [staff.membership!.id]);
    const listed = await store.listExpired("2026-10-17");
    await pool.query("UPDATE organ_memberships SET term_end = '2031-10-16' WHERE id = $1", [staff.membership!.id]);
    vi.spyOn(store, "listExpired").mockResolvedValueOnce(listed);
    expect(await service.expireTerms()).toEqual({ ended: 0, failed: 0, retried: 0 });
    expect((await store.getById(staff.membership!.id))?.status).toBe("active");
    expect((await access.getAccess({ issuer, subject: "staff-39" }, "organ"))?.status).toBe("active");
  });

  it("refuses a last day already past on add and change, but keeps an unchanged one", async () => {
    realm.add({ subject: "staff-40", username: "19870140", totp: true });
    const user = realm.users.get("staff-40")!;
    await expect(addConfirmed(form({ email: user.email, whatsapp: null, termStart: "2026-01-01", termEnd: "2026-10-16" })))
      .rejects.toMatchObject({ code: "ORGAN_TERM_END_PAST" });
    const added = await addStaff("staff-40");
    const id = added.membership!.id;
    await expect(service.change(id, { ...terms, termEnd: "2026-10-16", reason: "Salah ketik" }, actor, admin))
      .rejects.toMatchObject({ code: "ORGAN_TERM_END_PAST" });
    await pool.query("UPDATE organ_memberships SET term_start = '2021-10-17', term_end = '2026-10-16' WHERE id = $1", [id]);
    const changed = await service.change(id, { ...terms, termStart: "2021-10-17", termEnd: "2026-10-16", positionLabel: "Bendahara", reason: "Perubahan SK" }, actor, admin);
    expect(changed.membership?.positionLabel).toBe("Bendahara");
  });

  it("stops retrying once an administrator has acted on the person since the end", async () => {
    const organ = await addConfirmed(form());
    const organSubject = [...realm.users.keys()].find((key) => !key.startsWith("staff-"))!;
    await pool.query("UPDATE organ_memberships SET term_end = '2026-10-16' WHERE id = $1", [organ.membership!.id]);
    realm.failSetEnabledFor.add(organSubject);
    expect(await service.expireTerms()).toEqual({ ended: 0, failed: 1, retried: 0 });
    realm.failSetEnabledFor.clear();
    await pool.query("UPDATE staff_lifecycle_operations SET updated_at = now() - interval '10 minutes'");
    // An administrator deliberately kept the account (e.g. enabled it again) after the end.
    await pool.query(
      `INSERT INTO platform_audit_events (id, actor_kind, actor_ref, action, target_type, target_ref, outcome)
       VALUES (gen_random_uuid(), 'human', 'staff:synthetic-admin', 'staff_identity.enable', 'staff_identity',
               $1, 'succeeded')`,
      [lifecycleTargetRef({ issuer, subject: organSubject })],
    );
    expect(await service.expireTerms()).toEqual({ ended: 0, failed: 0, retried: 0 });
    expect(realm.users.get(organSubject)?.enabled).toBe(true);
  });

  it("never retries for a person given a membership again after the list was read", async () => {
    realm.add({ subject: "staff-41", username: "19870141", totp: true });
    const staff = await addStaff("staff-41");
    await pool.query("UPDATE organ_memberships SET term_end = '2026-10-16' WHERE id = $1", [staff.membership!.id]);
    const revoke = vi.spyOn(access, "revoke").mockRejectedValueOnce(new Error("synthetic outage"));
    expect(await service.expireTerms()).toMatchObject({ failed: 1 });
    revoke.mockRestore();
    const listed = await store.listExpiryRetries("system:organ-term-expiry", "organ");
    expect(listed).toHaveLength(1);
    await addStaff("staff-41");
    vi.spyOn(store, "listExpiryRetries").mockResolvedValueOnce(listed);
    expect(await service.expireTerms()).toEqual({ ended: 0, failed: 0, retried: 0 });
    expect((await access.getAccess({ issuer, subject: "staff-41" }, "organ"))?.status).toBe("active");
  });
});

/** HUB-IMPL-028 from the organ flow's side: SQ Hub's own mailer, which records or refuses. */
class FakeMail {
  readonly ownsActivationMail = true;
  readonly sent: Array<{ email: string; linkUrl: string; organ?: { username: string } }> = [];
  refuse = false;
  async sendActivationLink(request: { email: string; linkUrl: string; organ?: { username: string } }) {
    if (this.refuse) throw new StaffMailSendError("550");
    this.sent.push({ email: request.email, linkUrl: request.linkUrl, ...(request.organ ? { organ: request.organ } : {}) });
    return true;
  }
}

describe("ORGAN-IMPL-002 §3.5 activation e-mail through SQ Hub (HUB-IMPL-028)", () => {
  let mail: FakeMail;
  beforeEach(() => {
    mail = new FakeMail();
    service = new OrganMembershipService(store, access, realm.directory(), realm.management(), lifecycle, undefined, {
      links,
      activation: new OrganActivation({
        links, management: realm.management(), audit: (entry) => store.audit(entry), whatsapp, mail,
        linkOrigin: "https://hub.example.test", ttlHours: 12,
      }),
      today: () => today,
    });
  });

  const liveLinks = async () => (await pool.query<{ channel: string; client: string }>(
    `SELECT channel, issued_by_client AS client FROM staff_activation_links WHERE consumed_at IS NULL AND revoked_at IS NULL`,
  )).rows;

  it("sends the fallback e-mail itself, with an organ link, and never asks Keycloak", async () => {
    whatsapp.refuse = "WHATSAPP_NOT_CONNECTED";
    const result = await addConfirmed(form());
    expect(stepsOf(result).filter((step) => step.startsWith("activation_"))).toEqual([
      "activation_whatsapp:akun-sq:failed",
      "activation_email:akun-sq:succeeded",
    ]);
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0]).toMatchObject({ email: "pembina.sintetis@example.test", organ: { username: "pembina.sintetis@example.test" } });
    expect(mail.sent[0]!.linkUrl).toMatch(/^https:\/\/hub\.example\.test\/aktivasi#t=/);
    expect(realm.calls.filter((call) => call.startsWith("activation:"))).toEqual([]);
    expect(await liveLinks()).toEqual([{ channel: "email", client: "sq-hub-organ" }]);
    const actions = await auditActions();
    expect(actions).toContain("organ_identity.activation_link_issued:succeeded");
    // That action would make redeeming a WhatsApp link clear the address to kill a Keycloak token.
    expect(actions).not.toContain("organ_identity.activation_email:succeeded");
    expect(JSON.stringify(result)).not.toContain("/aktivasi");
  });

  it("revokes the e-mail link when the mail server refuses it, and says so", async () => {
    whatsapp.refuse = "WHATSAPP_NOT_CONNECTED";
    mail.refuse = true;
    const result = await addConfirmed(form());
    expect(stepsOf(result)).toContain("activation_email:akun-sq:failed");
    expect(await liveLinks()).toEqual([]);
    expect(await auditActions()).toContain("organ_identity.activation_email:failed");
  });

  it("ACT-PAR-001: mengirim keduanya, dan membiarkan kedua tautannya hidup", async () => {
    // Dulu uji ini menjaga kebalikannya ("no e-mail while WhatsApp was handed over"). Itulah
    // cacat yang dibatalkan keputusan owner 24 Des 2026: anggota yang nomornya salah ketik tidak
    // punya jalan kedua sama sekali, padahal alamat surelnya ada dan benar.
    await addConfirmed(form());
    expect(whatsapp.sent).toHaveLength(1);
    expect(mail.sent).toHaveLength(1);
    expect((await liveLinks()).map((link) => link.channel).sort()).toEqual(["email", "whatsapp"]);
  });

  it("ACT-PAR-001: tautan yang dipakai mematikan pasangannya, dan hanya pasangannya", async () => {
    await addConfirmed(form());
    const rows = await pool.query<{ id: string; channel: string; identity_subject: string }>(
      "SELECT id, channel, identity_subject FROM staff_activation_links WHERE revoked_at IS NULL AND consumed_at IS NULL",
    );
    const wa = rows.rows.find((row) => row.channel === "whatsapp")!;
    expect(await links.consume(wa.id)).toBe(true);

    const sesudah = await pool.query<{ channel: string; revoked_reason: string | null; consumed_at: Date | null }>(
      "SELECT channel, revoked_reason, consumed_at FROM staff_activation_links ORDER BY channel",
    );
    const surel = sesudah.rows.find((row) => row.channel === "email")!;
    const whatsappRow = sesudah.rows.find((row) => row.channel === "whatsapp")!;
    expect(surel.revoked_reason).toBe("paired_link_used");
    expect(whatsappRow.revoked_reason).toBeNull();
    expect(whatsappRow.consumed_at).not.toBeNull();
    expect(await links.usedChannel({ issuer, subject: wa.identity_subject })).toBe("whatsapp");
  });
});

describe("ORGAN-IMPL-002 §3.6 delivery reader against the real tables", () => {
  it("reads the newest WhatsApp link, without an outbox row too, and the activation e-mail", async () => {
    const reader = new PgOrganDeliveryReader(pool);
    const ident = { issuer, subject: "reader-subject" };
    const first = await links.issueLink({ identity: ident, employeeNumber: "r@example.test", channel: "whatsapp", contactHint: "1234", issuedByRef: "staff:a", issuedByClient: "sq-hub-organ", ttlMinutes: 720 });
    await pool.query("DELETE FROM kirim_outbox WHERE ref LIKE 'organ-aktivasi:%'");
    await pool.query(
      `INSERT INTO kirim_consumers (id, client_id, nama) VALUES ('00000000-0000-4000-8000-0000000000c1', 'sq-organ-reader', 'organ-reader')
       ON CONFLICT DO NOTHING`,
    );
    await pool.query(
      `INSERT INTO kirim_devices (id, kode, label, pemilik_consumer_id) VALUES ('00000000-0000-4000-8000-0000000000e1', 'organ-reader', 'Reader', '00000000-0000-4000-8000-0000000000c1')
       ON CONFLICT DO NOTHING`,
    );
    await pool.query(
      `INSERT INTO kirim_conversations (id, device_id, kontak_hmac, kontak_enc, kontak_jenis)
       VALUES ('00000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000e1', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'synthetic', 'pn')
       ON CONFLICT DO NOTHING`,
    );
    await pool.query(
      `WITH message AS (
         INSERT INTO kirim_messages (id, conversation_id, device_id, arah, asal, jenis, tipe, provider, status)
         VALUES (gen_random_uuid(), '00000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000e1', 'keluar', 'otomatis', 'notifikasi', 'teks', 'log', 'dibaca')
         RETURNING id)
       INSERT INTO kirim_outbox (id, consumer_id, device_id, idempotency_key, request_hash, jenis, prioritas, to_hmac, ref, message_id, status, expires_at)
       SELECT gen_random_uuid(), '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000e1', gen_random_uuid()::text, repeat('b', 64), 'notifikasi', 'tinggi', repeat('c', 64), $1, message.id, 'dibaca', now() + interval '1 hour'
         FROM message`,
      [`organ-aktivasi:${first.id}`],
    );
    expect((await reader.forSubjects(issuer, ["reader-subject"])).get("reader-subject")?.whatsapp?.state).toBe("dibaca");
    // A newer link Kirim SQ refused: its failure, not the older "dibaca", is what the screen shows.
    const second = await links.issueLink({ identity: ident, employeeNumber: "r@example.test", channel: "whatsapp", contactHint: "1234", issuedByRef: "staff:a", issuedByClient: "sq-hub-organ", ttlMinutes: 720 });
    await links.revokeLive(ident, "send_failed", second.id);
    const map = await reader.forSubjects(issuer, ["reader-subject", "someone-else"]);
    expect(map.get("reader-subject")?.whatsapp).toMatchObject({ state: "gagal", reason: "not_handed_over" });
    expect(map.has("someone-else")).toBe(false);
  });

  it("revokes only the named link when a send fails", async () => {
    const ident = { issuer, subject: "revoke-subject" };
    const older = await links.issueLink({ identity: ident, employeeNumber: "r@example.test", channel: "email", contactHint: null, issuedByRef: "staff:a", issuedByClient: "sq-hub-organ", ttlMinutes: 720 });
    const newer = await links.issueLink({ identity: ident, employeeNumber: "r@example.test", channel: "whatsapp", contactHint: "1234", issuedByRef: "staff:b", issuedByClient: "sq-hub-organ", ttlMinutes: 720 });
    // ACT-PAR-001: `older` (surel) kini tetap hidup ketika `newer` (WhatsApp) terbit, jadi
    // mencabutnya benar-benar mencabut satu baris -- dulu 0, karena sudah tercabut sendiri.
    expect(await links.revokeLive(ident, "send_failed", older.id)).toBe(1);
    const live = await pool.query("SELECT id FROM staff_activation_links WHERE identity_subject = $1 AND revoked_at IS NULL", ["revoke-subject"]);
    expect(live.rows.map((row) => row.id)).toEqual([newer.id]);
  });
});
