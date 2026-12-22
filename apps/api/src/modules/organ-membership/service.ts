import { z } from "zod";

import type { ApplicationAccessService } from "../application-access/service.js";
import type { ActorRef, ApplicationRecord, IdentityRef } from "../application-access/types.js";
import type { IdentityDirectory, StaffDirectoryEntry } from "../identity-directory/client.js";
import type { IdentityManagement, ManagedStaffIdentity } from "../identity-management/client.js";
import { normalizeWhatsapp, type LatestActivationLink, type StaffActivationStore } from "../staff-activation/store.js";
import { splitDisplayName, type StaffLifecycleService } from "../staff-lifecycle/service.js";
import type { OrganActivation, OrganActivationChannel } from "./activation.js";
import { whatsappHint } from "./activation.js";
import {
  OrganMembershipConflictError,
  OrganMembershipNotFoundError,
  type OrganMembershipRecord,
  type OrganMembershipStore,
  type OrganMembershipTerms,
} from "./repository.js";

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}, "invalid date");
const reasonSchema = z.string().trim().min(1).max(1000);
const subjectSchema = z.string().trim().min(1).max(512);
const applicationKeysSchema = z.array(z.string().trim().regex(/^[a-z0-9][a-z0-9-]{0,62}$/)).max(50).default([]);

const termsShape = {
  organ: z.enum(["pembina", "pengurus", "pengawas"]),
  positionLabel: z.string().trim().max(120).optional().transform((value) => value || null),
  termStart: dateSchema,
  termEnd: dateSchema.nullable().optional().transform((value) => value ?? null),
};

function refineTerm(value: { termStart: string; termEnd: string | null }, ctx: z.RefinementCtx) {
  if (value.termEnd !== null && value.termEnd <= value.termStart) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["termEnd"], message: "term end must be after term start" });
  }
}

const emailSchema = z.string().trim().toLowerCase().email().max(320);
/**
 * ORGAN-IMPL-002 §3.2: an Indonesian mobile number, stored and compared without +62/0. Anything
 * else is refused here rather than turned into a number that belongs to someone else.
 */
const whatsappSchema = z
  .string()
  .trim()
  .max(32)
  .transform((value) => (value === "" ? null : normalizeWhatsapp(value)))
  .refine((value) => value === null || /^8\d{7,11}$/.test(value), "invalid whatsapp")
  .nullable()
  .optional()
  .transform((value) => value ?? null);

export const lookupSchema = z.object({ email: emailSchema, whatsapp: whatsappSchema }).strict();

export const addMemberSchema = z
  .object({
    fullName: z.string().trim().min(1).max(255),
    email: emailSchema,
    whatsapp: whatsappSchema,
    ...termsShape,
    // K-1 (owner 22 Dec 2026): the end of the term is required for every new member.
    termEnd: dateSchema,
    reason: reasonSchema,
    applicationKeys: applicationKeysSchema,
    /** What the administrator saw and confirmed; the server looks again and must find the same. */
    expect: z
      .object({ kind: z.enum(["staff", "organ_account", "new"]), subject: subjectSchema.nullable() })
      .strict(),
  })
  .strict()
  .superRefine(refineTerm);

export const changeMembershipSchema = z
  .object({ ...termsShape, reason: reasonSchema })
  .strict()
  .superRefine(refineTerm);

export const endMembershipSchema = z.object({ reason: reasonSchema, confirm: z.literal(true) }).strict();
export const resendActivationSchema = z
  .object({ reason: reasonSchema, confirm: z.literal(true), channel: z.enum(["whatsapp", "email"]).default("whatsapp") })
  .strict();

export type OrganOperationStepStatus = "succeeded" | "noop" | "failed";

export interface OrganOperationStep {
  step: "totp_requirement" | "identity" | "activation_whatsapp" | "activation_email" | "organ_membership" | "application_access";
  target: string;
  status: OrganOperationStepStatus;
  message: string;
}

export type OrganMembershipErrorCode =
  | "ORGAN_SELF_MUTATION_FORBIDDEN"
  | "ORGAN_MEMBERSHIP_EXISTS"
  | "ORGAN_MEMBERSHIP_NOT_FOUND"
  | "ORGAN_MEMBERSHIP_ENDED"
  | "STAFF_NOT_FOUND"
  | "ORGAN_LOOKUP_CHANGED"
  | "ORGAN_PROVISIONING_UNAVAILABLE"
  | "NOT_GOVERNANCE_APPLICATION"
  | "ORGAN_PATH_B_ONLY";

export class OrganMembershipError extends Error {
  constructor(public readonly code: OrganMembershipErrorCode, public readonly statusCode: number) {
    super(code);
    this.name = "OrganMembershipError";
  }
}

/** ORGAN-IMPL-002 §3.3. */
export type OrganLookupBlock = "ALREADY_MEMBER" | "SELF" | "STAFF_DISABLED" | "AMBIGUOUS";

export type OrganLookupResult =
  | {
      kind: "staff";
      subject: string;
      person: { displayName: string; username: string; email: string | null; totpConfigured: boolean | null };
    }
  | {
      kind: "organ_account";
      subject: string;
      person: { displayName: string; username: string; enabled: boolean; activated: boolean };
    }
  | { kind: "new" }
  | { kind: "blocked"; reason: OrganLookupBlock; message: string; membershipId?: string };

/** ORGAN-IMPL-002 §2, in the words an administrator reads. */
export type OrganMemberState = "menunggu_aktivasi" | "tautan_kedaluwarsa" | "segera_habis" | "aktif" | "berakhir";

export const ENDING_SOON_DAYS = 30;

export interface OrganMembershipOptions {
  /** HUB-IMPL-027's link and contact store: the WhatsApp number, the lookup, and link status. */
  links?: Pick<
    StaffActivationStore,
    "contactsFor" | "contactsForMany" | "recordContact" | "identitiesWithContact" | "latestLinks" | "lastPasswordEmailAt"
  >;
  activation?: OrganActivation;
  /** ORGAN-IMPL-001 §1.2: the registry key of Portal Organ, always granted with a membership. */
  organApplicationKey?: string;
  /** Today in the Yayasan's calendar (WIB); injectable for tests. */
  today?: () => string;
  now?: () => Date;
}

export interface GovernanceApplicationView {
  key: string;
  name: string;
}

type AccessPort = Pick<ApplicationAccessService, "listApplications" | "getAccess" | "grant">;

export class OrganMembershipService {
  constructor(
    private readonly store: OrganMembershipStore,
    private readonly applicationAccess: AccessPort,
    private readonly directory: Pick<IdentityDirectory, "inspect" | "issuer">,
    private readonly identityManagement?: IdentityManagement,
    private readonly staffLifecycle?: Pick<StaffLifecycleService, "previewOffboarding" | "offboard">,
    private readonly observations?: {
      list(identity: IdentityRef): Promise<Array<{ applicationKey: string; outcome: string; observedAt: string }>>;
    },
    private readonly options: OrganMembershipOptions = {},
  ) {}

  private get organKey(): string {
    return this.options.organApplicationKey ?? "organ";
  }

  get provisioningAvailable(): boolean {
    return Boolean(this.identityManagement);
  }

  get pathBEndAvailable(): boolean {
    return Boolean(this.identityManagement && this.staffLifecycle);
  }

  getEffective(identity: IdentityRef): Promise<OrganMembershipRecord | null> {
    return this.store.getEffective(identity);
  }

  async governanceApplications(): Promise<GovernanceApplicationView[]> {
    return sortGovernance(await this.applicationAccess.listApplications())
      .map((application) => ({ key: application.applicationKey, name: application.name }));
  }

  /**
   * ORGAN-IMPL-002 §3.1: what the form offers. Portal Organ first and required (without it the
   * member cannot enter the portal), then every application that publishes a governance summary.
   */
  async formApplications(): Promise<Array<GovernanceApplicationView & { required: boolean }>> {
    const all = await this.applicationAccess.listApplications();
    const organ = all.find((application) => application.applicationKey === this.organKey && application.status === "active");
    return [
      ...(organ ? [{ key: organ.applicationKey, name: organ.name, required: true }] : []),
      ...sortGovernance(all)
        .filter((application) => application.applicationKey !== this.organKey)
        .map((application) => ({ key: application.applicationKey, name: application.name, required: false })),
    ];
  }

  async overview() {
    const [active, ended] = await Promise.all([this.store.listActive(), this.store.listRecentlyEnded(50)]);
    const records = [...active, ...ended];
    const context = await this.statusContext(records);
    return { members: await Promise.all(records.map((record) => this.memberView(record, context))) };
  }

  async detail(id: string) {
    const membership = await this.requireMembership(id);
    const context = await this.statusContext([membership]);
    const member = await this.memberView(membership, context);
    const governance = await this.governanceApplicationRecords();
    // Read-only: the last outcome Hub saw when this member opened Ringkasan Yayasan (never the summary).
    const observed = this.observations ? await this.observations.list(membership.identity).catch(() => []) : [];
    const access = await Promise.all(
      governance.map(async (application) => {
        const observation = observed.find((item) => item.applicationKey === application.applicationKey);
        return {
          key: application.applicationKey,
          name: application.name,
          access: (await this.applicationAccess.getAccess(membership.identity, application.applicationKey))?.status ?? "none",
          summary: observation ? { outcome: observation.outcome, observedAt: observation.observedAt } : null,
        };
      }),
    );
    const organAccess = (await this.applicationAccess.getAccess(membership.identity, this.organKey))?.status ?? "none";
    return {
      membership: member,
      security: { totpConfigured: context.people.get(membership.identity.subject)?.security.totpConfigured ?? null },
      organAccess,
      governanceApplications: access,
    };
  }

  private async statusContext(records: OrganMembershipRecord[]) {
    const identities = records.map((record) => record.identity);
    const links = this.options.links;
    const [latest, contacts] = links
      ? await Promise.all([
          links.latestLinks(identities).catch(() => new Map<string, LatestActivationLink>()),
          links.contactsForMany(identities).catch(() => new Map<string, Awaited<ReturnType<StaffActivationStore["contactsFor"]>>>()),
        ])
      : [new Map<string, LatestActivationLink>(), new Map<string, Awaited<ReturnType<StaffActivationStore["contactsFor"]>>>()];
    const people = new Map<string, StaffDirectoryEntry | null>();
    await Promise.all(
      [...new Set(records.map((record) => record.identity.subject))].map(async (subject) => {
        const record = records.find((item) => item.identity.subject === subject)!;
        people.set(subject, await this.safeInspect(record.identity));
      }),
    );
    return { latest, contacts, people, today: this.today(), now: this.now() };
  }

  /** ORGAN-IMPL-002 §2: one member, with the state an administrator reads. */
  private async memberView(
    record: OrganMembershipRecord,
    context: Awaited<ReturnType<OrganMembershipService["statusContext"]>>,
  ) {
    const key = `${record.identity.issuer}\n${record.identity.subject}`;
    const person = context.people.get(record.identity.subject) ?? null;
    const contacts = context.contacts.get(key) ?? [];
    const whatsapp = contacts.find((contact) => contact.channel === "whatsapp");
    const daysLeft = record.termEnd ? daysBetween(context.today, record.termEnd) : null;

    let activation: { pending: boolean; live: boolean; channel: OrganActivationChannel | null; expiresAt: string | null } | null = null;
    if (record.status === "active" && record.provisioningPath === "organ_identity") {
      const owes = await this.owesPassword(record.identity);
      if (owes) {
        const link = context.latest.get(key);
        const live = link && !link.consumedAt && !link.revokedAt && link.expiresAt.getTime() > context.now.getTime() ? link : null;
        let emailUntil: Date | null = null;
        if (!live && this.options.links) {
          const sent = await this.options.links.lastPasswordEmailAt(record.identity).catch(() => null);
          const until = sent ? new Date(sent.getTime() + ACTIVATION_TTL_MS) : null;
          if (until && until.getTime() > context.now.getTime()) emailUntil = until;
        }
        activation = {
          pending: true,
          live: Boolean(live || emailUntil),
          channel: live ? live.channel : emailUntil ? "email" : null,
          expiresAt: live ? live.expiresAt.toISOString() : emailUntil?.toISOString() ?? null,
        };
      }
    }

    const state: OrganMemberState = record.status === "ended"
      ? "berakhir"
      : activation?.pending
        ? activation.live ? "menunggu_aktivasi" : "tautan_kedaluwarsa"
        : daysLeft !== null && daysLeft <= ENDING_SOON_DAYS
          ? "segera_habis"
          : "aktif";

    return {
      ...toMembershipView(record, person),
      state,
      daysLeft,
      activation,
      whatsapp: whatsapp ? { hint: whatsappHint(whatsapp.value), verified: Boolean(whatsapp.verifiedAt) } : null,
    };
  }

  /** Only an identity Hub created for an organ can owe its password to this page. */
  private async owesPassword(identity: IdentityRef): Promise<boolean> {
    const management = this.identityManagement;
    if (!management || normalize(identity.issuer) !== normalize(management.issuer)) return false;
    try {
      const current = await management.inspect(identity.subject);
      return Boolean(current && !current.employeeId && current.requiredActions?.includes("UPDATE_PASSWORD"));
    } catch {
      return false;
    }
  }

  private today(): string {
    return this.options.today?.() ?? todayInJakarta(this.now());
  }

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }

  /**
   * ORGAN-IMPL-002 §3.2: find the person from the e-mail and WhatsApp number, so the administrator
   * never has to know whether they already have an Akun SQ. Read only: nothing is created here.
   */
  async lookup(input: unknown, session: IdentityRef): Promise<OrganLookupResult> {
    const parsed = lookupSchema.parse(input);
    return (await this.resolve(parsed.email, parsed.whatsapp, session)).view;
  }

  /** ORGAN-IMPL-002 §3: one form. The person found must be the person the administrator confirmed. */
  async add(input: unknown, actor: ActorRef, session: IdentityRef) {
    const parsed = addMemberSchema.parse(input);
    const resolved = await this.resolve(parsed.email, parsed.whatsapp, session);
    const found = resolved.view;
    const foundSubject = found.kind === "staff" || found.kind === "organ_account" ? found.subject : null;
    if (found.kind === "blocked" || found.kind !== parsed.expect.kind || foundSubject !== parsed.expect.subject) {
      throw new OrganMembershipError("ORGAN_LOOKUP_CHANGED", 409);
    }
    const applications = await this.selectedApplications(parsed.applicationKeys);
    const terms = termsOf(parsed);

    if (found.kind === "staff") {
      return this.addExistingStaff(resolved.identity!, terms, parsed.reason, applications, actor);
    }
    return this.addOrganIdentity({
      existing: resolved.identity,
      fullName: parsed.fullName,
      email: parsed.email,
      whatsapp: parsed.whatsapp,
      terms,
      reason: parsed.reason,
      applications,
      actor,
    });
  }

  private async resolve(email: string, whatsapp: string | null, session: IdentityRef): Promise<{
    view: OrganLookupResult;
    identity: ManagedStaffIdentity | null;
  }> {
    const management = this.identityManagement;
    if (!management) throw new OrganMembershipError("ORGAN_PROVISIONING_UNAVAILABLE", 503);
    const blocked = (reason: OrganLookupBlock, message: string, membershipId?: string) => ({
      view: { kind: "blocked" as const, reason, message, ...(membershipId ? { membershipId } : {}) },
      identity: null,
    });

    const byEmail = await management.findByUsernameOrEmail(email);
    const sameRealm = (identity: IdentityRef) => normalize(identity.issuer) === normalize(management.issuer);
    const links = this.options.links;
    const byWhatsapp = whatsapp && links
      ? (await links.identitiesWithContact("whatsapp", whatsapp)).filter(sameRealm)
      : [];
    // An employee who activated over WhatsApp may have no e-mail left in Keycloak (HUB-IMPL-027
    // revokes the e-mailed link by clearing it); Hub keeps the address in its contacts.
    const byEmailContact = links ? (await links.identitiesWithContact("email", email)).filter(sameRealm) : [];
    const subjects = new Set([
      ...byEmail.map((identity) => identity.subject),
      ...byEmailContact.map((identity) => identity.subject),
      ...byWhatsapp.map((identity) => identity.subject),
    ]);
    if (byEmail.length > 1 || subjects.size > 1) {
      return blocked(
        "AMBIGUOUS",
        byEmail.length > 1
          ? "Surel ini cocok dengan lebih dari satu Akun SQ. Minta Admin Platform memeriksanya di Akun SQ sebelum melanjutkan."
          : "Surel dan nomor WhatsApp ini menunjuk dua Akun SQ yang berbeda. Periksa lagi keduanya.",
      );
    }
    const [subject] = [...subjects];
    if (!subject) {
      return { view: { kind: "new" }, identity: null };
    }
    const identity = byEmail[0] ?? (await management.inspect(subject));
    if (!identity) return { view: { kind: "new" }, identity: null };

    const ref = toRef(identity);
    if (normalize(ref.issuer) === normalize(session.issuer) && ref.subject === session.subject) {
      return blocked("SELF", "Anda tidak bisa menambahkan diri sendiri sebagai anggota organ. Minta Admin Platform lain.");
    }
    const displayName = `${identity.firstName} ${identity.lastName}`.trim() || identity.username;
    const active = await this.store.getActive(ref);
    if (active) {
      return blocked(
        "ALREADY_MEMBER",
        `${displayName} sudah tercatat sebagai ${ORGAN_LABEL[active.organ]} sejak ${formatDateId(active.termStart)}. Ubah keanggotaan itu dari daftar, jangan menambah baru.`,
        active.id,
      );
    }
    if (await this.isOrganProvisionedIdentity(identity)) {
      return {
        view: {
          kind: "organ_account",
          subject: identity.subject,
          person: {
            displayName,
            username: identity.username,
            enabled: identity.enabled,
            activated: !identity.requiredActions?.includes("UPDATE_PASSWORD"),
          },
        },
        identity,
      };
    }
    if (!identity.enabled) {
      return blocked(
        "STAFF_DISABLED",
        `Surel ini milik Akun SQ ${displayName} yang sedang nonaktif (misalnya pegawai yang sudah keluar). Aktifkan dulu lewat Pegawai masuk & keluar, atau pakai surel lain.`,
      );
    }
    return {
      view: {
        kind: "staff",
        subject: identity.subject,
        person: {
          displayName,
          username: identity.username,
          email: identity.email || null,
          totpConfigured: identity.totp ?? null,
        },
      },
      identity,
    };
  }

  /** Path A: the person already has a staff Akun SQ, which stays under HUB-IMPL-013. */
  private async addExistingStaff(
    person: ManagedStaffIdentity,
    terms: OrganMembershipTerms,
    reason: string,
    applications: ApplicationRecord[],
    actor: ActorRef,
  ) {
    const identity = toRef(person);
    const steps: OrganOperationStep[] = [];
    // Two-step verification is mandatory for organ members (HUB-IMPL-021 §1, AC 3c). The
    // membership is created only once Keycloak will require TOTP at the next sign-in.
    const totp = await this.ensureTotp(person, actor, reason);
    steps.push(totp);
    if (totp.status === "failed") {
      return { outcome: "failed" as const, membership: null, steps, domainRoleReminders: [] };
    }
    return this.completeMembership({ identity, terms, reason, provisioningPath: "existing_staff", applications, actor, steps });
  }

  /** Path B: a staff-realm Akun SQ made by Hub for this membership, new or reused (§3.2). */
  private async addOrganIdentity(input: {
    existing: ManagedStaffIdentity | null;
    fullName: string;
    email: string;
    whatsapp: string | null;
    terms: OrganMembershipTerms;
    reason: string;
    applications: ApplicationRecord[];
    actor: ActorRef;
  }) {
    const management = this.identityManagement;
    if (!management) throw new OrganMembershipError("ORGAN_PROVISIONING_UNAVAILABLE", 503);
    const steps: OrganOperationStep[] = [];
    let identity: ManagedStaffIdentity;

    if (input.existing) {
      identity = input.existing;
      if (!identity.enabled) {
        try {
          identity = (await management.setEnabled(identity.subject, true)).identity;
        } catch {
          await this.store.audit({
            actor: input.actor, action: "organ_identity.reenable", identity: toRef(identity), outcome: "failed",
            payload: { reason: input.reason },
          });
          steps.push({ step: "identity", target: "akun-sq", status: "failed", message: "Akun SQ organ lama gagal diaktifkan kembali; belum ada yang dibuat. Aman untuk dicoba ulang." });
          return { outcome: "failed" as const, membership: null, steps, domainRoleReminders: [] };
        }
        await this.store.audit({
          actor: input.actor, action: "organ_identity.reenable", identity: toRef(identity), outcome: "succeeded",
          payload: { organ: input.terms.organ, reason: input.reason },
        });
        steps.push({ step: "identity", target: "akun-sq", status: "succeeded", message: "Akun SQ organ yang lama diaktifkan kembali." });
      } else {
        steps.push({ step: "identity", target: "akun-sq", status: "noop", message: "Akun SQ organ yang sudah ada dipakai lagi." });
      }
      // An identity reused from an earlier term may no longer owe TOTP; it is mandatory again.
      const totp = await this.ensureTotp(identity, input.actor, input.reason);
      if (identity.totp !== true) steps.push(totp);
      if (totp.status === "failed") return { outcome: "partial_failure" as const, membership: null, steps, domainRoleReminders: [] };
    } else {
      await this.store.audit({
        actor: input.actor, action: "organ_identity.provision.attempt", identity: null, targetHint: input.email,
        outcome: "succeeded", payload: { organ: input.terms.organ, reason: input.reason },
      });
      // One "Nama lengkap" field, split the way HCIS provisioning splits it (a one-word name fills both).
      const names = splitDisplayName(input.fullName);
      try {
        identity = await management.createOrganMember({ email: input.email, ...names });
      } catch (error) {
        await this.store.audit({
          actor: input.actor, action: "organ_identity.provision", identity: null, targetHint: input.email,
          outcome: "failed", payload: { reason: input.reason, stage: "identity_create" },
        });
        throw error;
      }
      await this.store.audit({
        actor: input.actor, action: "organ_identity.provision", identity: toRef(identity), outcome: "succeeded",
        payload: { organ: input.terms.organ, reason: input.reason, requiredActions: "VERIFY_EMAIL+UPDATE_PASSWORD+CONFIGURE_TOTP" },
      });
      steps.push({ step: "identity", target: "akun-sq", status: "succeeded", message: "Akun SQ baru dibuat dengan surel sebagai nama pengguna." });
    }

    await this.recordContacts(toRef(identity), { email: input.email, whatsapp: input.whatsapp });
    const completed = await this.completeMembership({
      identity: toRef(identity), terms: input.terms, reason: input.reason, provisioningPath: "organ_identity",
      applications: input.applications, actor: input.actor, steps,
    });
    if (!completed.membership) return completed;

    const activation = this.options.activation;
    if (activation) {
      steps.push(...(await activation.send({
        identity, fullName: input.fullName, organ: input.terms.organ, positionLabel: input.terms.positionLabel,
        channel: "whatsapp", actor: input.actor, reason: input.reason,
      })));
    }
    return { ...completed, outcome: activationOutcome(steps), steps };
  }

  private async ensureTotp(person: ManagedStaffIdentity, actor: ActorRef, reason: string): Promise<OrganOperationStep> {
    if (person.totp === true) {
      return { step: "totp_requirement", target: "akun-sq", status: "noop", message: "Verifikasi dua langkah sudah aktif." };
    }
    if (!this.identityManagement) throw new OrganMembershipError("ORGAN_PROVISIONING_UNAVAILABLE", 503);
    const identity = toRef(person);
    try {
      const result = await this.identityManagement.requireTotpSetup(person.subject);
      await this.store.audit({
        actor, action: "organ_identity.require_totp", identity,
        outcome: result === "set" ? "succeeded" : "noop", payload: { reason },
      });
      return {
        step: "totp_requirement", target: "akun-sq", status: result === "set" ? "succeeded" : "noop",
        message: "Verifikasi dua langkah diwajibkan pada masuk berikutnya.",
      };
    } catch {
      await this.store.audit({ actor, action: "organ_identity.require_totp", identity, outcome: "failed", payload: { reason } });
      return {
        step: "totp_requirement", target: "akun-sq", status: "failed",
        message: "Kewajiban verifikasi dua langkah gagal dipasang; keanggotaan belum dibuat. Aman untuk dicoba ulang.",
      };
    }
  }

  /** Recorded unverified; a value the person already proved is never downgraded by being re-entered. */
  private async recordContacts(identity: IdentityRef, contacts: { email: string; whatsapp: string | null }) {
    const links = this.options.links;
    if (!links) return;
    const known = await links.contactsFor(identity);
    const entries: Array<["email" | "whatsapp", string | null]> = [["email", contacts.email], ["whatsapp", contacts.whatsapp]];
    for (const [channel, value] of entries) {
      if (!value) continue;
      if (known.find((contact) => contact.channel === channel)?.value === value) continue;
      await links.recordContact({ identity, channel, value, verifiedAt: null, method: "organ_membership_form" });
    }
  }

  async change(id: string, input: unknown, actor: ActorRef, session: IdentityRef) {
    const parsed = changeMembershipSchema.parse(input);
    const membership = await this.requireMembership(id);
    assertNotSelf(membership.identity, session);
    if (membership.status !== "active") throw new OrganMembershipError("ORGAN_MEMBERSHIP_ENDED", 409);
    try {
      const updated = await this.store.change({ id, terms: termsOf(parsed), reason: parsed.reason, actor });
      return { membership: toMembershipView(updated, await this.safeInspect(updated.identity)) };
    } catch (error) {
      if (error instanceof OrganMembershipNotFoundError) throw new OrganMembershipError("ORGAN_MEMBERSHIP_ENDED", 409);
      throw error;
    }
  }

  async endPreview(id: string) {
    const membership = await this.requireMembership(id);
    const pathB = await this.isPathB(membership);
    const reminders = await this.domainRoleReminders(membership.identity);
    if (!pathB) {
      return { path: "existing_staff" as const, membership: toMembershipView(membership, await this.safeInspect(membership.identity)), domainRoleReminders: reminders, offboarding: null };
    }
    if (!this.staffLifecycle) throw new OrganMembershipError("ORGAN_PROVISIONING_UNAVAILABLE", 503);
    const preview = await this.staffLifecycle.previewOffboarding(membership.identity.subject);
    return {
      path: "organ_identity" as const,
      membership: toMembershipView(membership, await this.safeInspect(membership.identity)),
      domainRoleReminders: reminders,
      offboarding: {
        activeApplications: preview.activeApplications,
        platformAdministrator: preview.platformAdministrator,
        globalIdentityEnabled: preview.globalIdentityEnabled,
      },
    };
  }

  async end(id: string, input: unknown, actor: ActorRef, session: IdentityRef) {
    const parsed = endMembershipSchema.parse(input);
    const membership = await this.requireMembership(id);
    assertNotSelf(membership.identity, session);
    const reminders = await this.domainRoleReminders(membership.identity);

    if (!(await this.isPathB(membership))) {
      // Path A: the person stays staff; identity and Application Access are untouched.
      const result = await this.store.end({ id, reason: parsed.reason, actor });
      return {
        path: "existing_staff" as const,
        outcome: result.outcome,
        steps: [{
          step: "organ_membership" as const, target: "organ-membership", status: result.outcome,
          message: result.outcome === "succeeded" ? "Keanggotaan organ diakhiri." : "Keanggotaan organ sudah berakhir.",
        }],
        domainRoleReminders: reminders,
      };
    }

    // Path B: the same action revokes all Application Access and disables the identity, as one
    // durable HUB-IMPL-013 offboarding operation (which also ends the membership).
    if (!this.staffLifecycle) throw new OrganMembershipError("ORGAN_PROVISIONING_UNAVAILABLE", 503);
    const result = await this.staffLifecycle.offboard(
      { subject: membership.identity.subject, reason: parsed.reason, confirm: true },
      actor,
    );
    return {
      path: "organ_identity" as const,
      outcome: result.outcome,
      operationId: result.operationId,
      steps: result.steps,
      domainRoleReminders: reminders,
    };
  }

  async resendActivation(id: string, input: unknown, actor: ActorRef, session: IdentityRef) {
    const parsed = resendActivationSchema.parse(input);
    const membership = await this.requireMembership(id);
    assertNotSelf(membership.identity, session);
    const management = this.identityManagement;
    if (!management || !this.options.activation) throw new OrganMembershipError("ORGAN_PROVISIONING_UNAVAILABLE", 503);
    if (membership.status !== "active") throw new OrganMembershipError("ORGAN_MEMBERSHIP_ENDED", 409);
    if (membership.provisioningPath !== "organ_identity") throw new OrganMembershipError("ORGAN_PATH_B_ONLY", 409);
    if (membership.identity.issuer !== management.issuer) throw new OrganMembershipError("ORGAN_PATH_B_ONLY", 409);
    const identity = await management.inspect(membership.identity.subject);
    if (!identity) throw new OrganMembershipError("STAFF_NOT_FOUND", 404);
    // Never send account actions to an identity Hub did not create for Path B (e.g. a staff identity).
    if (!(await this.isOrganProvisionedIdentity(identity))) throw new OrganMembershipError("ORGAN_PATH_B_ONLY", 409);
    const steps = await this.options.activation.send({
      identity,
      fullName: `${identity.firstName} ${identity.lastName}`.trim() || identity.username,
      organ: membership.organ,
      positionLabel: membership.positionLabel,
      channel: parsed.channel,
      actor,
      reason: parsed.reason,
    });
    return { steps };
  }

  /** HUB-IMPL-013 offboarding amendment: end any active membership of the identity. */
  async endForOffboarding(identity: IdentityRef, actor: ActorRef, reason: string): Promise<"succeeded" | "noop"> {
    const active = await this.store.getActive(identity);
    if (!active) return "noop";
    return (await this.store.end({ id: active.id, reason, actor, source: "staff_offboarding" })).outcome;
  }

  async hasActiveMembership(identity: IdentityRef): Promise<boolean> {
    return Boolean(await this.store.getActive(identity));
  }

  /**
   * Hub created this identity for an Organ Yayasan membership (Path B) and it is not staff. Hub's
   * own record decides this, never a Keycloak attribute, so a staff identity is never treated as one.
   */
  async isOrganProvisionedIdentity(identity: IdentityRef & { employeeId?: string }): Promise<boolean> {
    if (!this.identityManagement || identity.issuer !== this.identityManagement.issuer) return false;
    if (identity.employeeId) return false;
    return this.store.isHubProvisionedOrganIdentity({ issuer: identity.issuer, subject: identity.subject });
  }

  /** HUB-IMPL-021 §1: a Path B member who becomes an Employee counts as Path A from then on. */
  markExistingStaff(identity: IdentityRef, actor: ActorRef, reason: string) {
    return this.store.markExistingStaff({ identity, actor, reason });
  }

  private async completeMembership(input: {
    identity: IdentityRef;
    terms: OrganMembershipTerms;
    reason: string;
    provisioningPath: "existing_staff" | "organ_identity";
    applications: ApplicationRecord[];
    actor: ActorRef;
    steps: OrganOperationStep[];
  }) {
    const { steps } = input;
    let membership: OrganMembershipRecord | null = await this.store.getActive(input.identity);
    if (membership) {
      steps.push({ step: "organ_membership", target: "organ-membership", status: "noop", message: "Keanggotaan organ aktif sudah ada." });
    } else {
      try {
        membership = await this.store.create({
          identity: input.identity, terms: input.terms, reason: input.reason,
          provisioningPath: input.provisioningPath, actor: input.actor,
        });
        steps.push({ step: "organ_membership", target: "organ-membership", status: "succeeded", message: "Keanggotaan organ dibuat." });
      } catch (error) {
        if (error instanceof OrganMembershipConflictError) throw new OrganMembershipError("ORGAN_MEMBERSHIP_EXISTS", 409);
        steps.push({
          step: "organ_membership", target: "organ-membership", status: "failed",
          message: "Keanggotaan organ gagal dibuat; aman untuk dicoba ulang.",
        });
        return { outcome: "partial_failure" as const, membership: null, steps, domainRoleReminders: [] };
      }
    }

    for (const application of input.applications) {
      try {
        const current = await this.applicationAccess.getAccess(input.identity, application.applicationKey);
        if (current?.status === "active") {
          steps.push({ step: "application_access", target: application.applicationKey, status: "noop", message: "Akses aplikasi sudah aktif." });
          continue;
        }
        await this.applicationAccess.grant({
          identity: input.identity, applicationKey: application.applicationKey, reason: input.reason, actor: input.actor,
        });
        steps.push({ step: "application_access", target: application.applicationKey, status: "succeeded", message: "Akses aplikasi diberikan." });
      } catch {
        steps.push({
          step: "application_access", target: application.applicationKey, status: "failed",
          message: "Akses aplikasi gagal diberikan; aman untuk dicoba ulang.",
        });
      }
    }

    const failed = steps.filter((step) => step.status === "failed").length;
    return {
      outcome: failed === 0 ? "succeeded" as const : "partial_failure" as const,
      membership: toMembershipView(membership, null),
      steps,
      // Hub never creates domain roles; it only reminds the administrator (HUB-IMPL-021 §1).
      domainRoleReminders: input.applications
        .filter((application) => application.applicationKey !== this.organKey)
        .map((application) => ({ key: application.applicationKey, name: application.name })),
    };
  }

  private async isPathB(membership: OrganMembershipRecord): Promise<boolean> {
    if (membership.provisioningPath !== "organ_identity") return false;
    if (!this.identityManagement) throw new OrganMembershipError("ORGAN_PROVISIONING_UNAVAILABLE", 503);
    // Only an identity of the staff realm Hub manages can be the one Hub created for Path B.
    if (membership.identity.issuer !== this.identityManagement.issuer) return false;
    const identity = await this.identityManagement.inspect(membership.identity.subject);
    if (!identity) throw new OrganMembershipError("STAFF_NOT_FOUND", 404);
    // A Path B member who later became an Employee is staff now and must not be disabled here.
    return !identity.employeeId;
  }

  private async domainRoleReminders(identity: IdentityRef) {
    const applications = await this.governanceApplicationRecords();
    const reminders: GovernanceApplicationView[] = [];
    for (const application of applications) {
      const access = await this.applicationAccess.getAccess(identity, application.applicationKey);
      if (access?.status === "active") reminders.push({ key: application.applicationKey, name: application.name });
    }
    return reminders;
  }

  private async governanceApplicationRecords(): Promise<ApplicationRecord[]> {
    return sortGovernance(await this.applicationAccess.listApplications());
  }

  /**
   * The applications granted with a membership: Portal Organ always (ORGAN-IMPL-001 §1.2 — the
   * portal admits only identities with access to it), plus the governance applications chosen.
   */
  private async selectedApplications(keys: string[]): Promise<ApplicationRecord[]> {
    const all = await this.applicationAccess.listApplications();
    const organ = all.find((application) => application.applicationKey === this.organKey && application.status === "active");
    const allowed = [...(organ ? [organ] : []), ...sortGovernance(all).filter((application) => application.applicationKey !== this.organKey)];
    const byKey = new Map(allowed.map((application) => [application.applicationKey, application]));
    const unique = [...new Set([...(organ ? [organ.applicationKey] : []), ...keys])];
    const selected = unique.map((key) => byKey.get(key));
    if (selected.some((application) => !application)) {
      throw new OrganMembershipError("NOT_GOVERNANCE_APPLICATION", 400);
    }
    return selected as ApplicationRecord[];
  }

  private async requireMembership(id: string): Promise<OrganMembershipRecord> {
    const safeId = z.guid().safeParse(id);
    if (!safeId.success) throw new OrganMembershipError("ORGAN_MEMBERSHIP_NOT_FOUND", 404);
    const membership = await this.store.getById(safeId.data);
    if (!membership) throw new OrganMembershipError("ORGAN_MEMBERSHIP_NOT_FOUND", 404);
    return membership;
  }

  private async safeInspect(identity: IdentityRef): Promise<StaffDirectoryEntry | null> {
    try {
      const entry = await this.directory.inspect(identity.subject);
      return entry && normalize(entry.identity.issuer) === normalize(identity.issuer) ? entry : null;
    } catch {
      return null;
    }
  }
}

function sortGovernance(applications: ApplicationRecord[]): ApplicationRecord[] {
  return applications
    .filter((application) => application.status === "active" && application.governanceSummaryPath && application.governanceAudience)
    .sort((a, b) => a.governanceOrder - b.governanceOrder || a.name.localeCompare(b.name));
}

function assertNotSelf(identity: IdentityRef, session: IdentityRef) {
  if (normalize(identity.issuer) === normalize(session.issuer) && identity.subject === session.subject) {
    throw new OrganMembershipError("ORGAN_SELF_MUTATION_FORBIDDEN", 409);
  }
}

function termsOf(value: OrganMembershipTerms): OrganMembershipTerms {
  return { organ: value.organ, positionLabel: value.positionLabel, termStart: value.termStart, termEnd: value.termEnd };
}

function toRef(identity: { issuer: string; subject: string }): IdentityRef {
  return { issuer: identity.issuer, subject: identity.subject };
}

function normalize(issuer: string): string {
  return issuer.replace(/\/+$/, "");
}

function toMembershipView(record: OrganMembershipRecord, person: StaffDirectoryEntry | null) {
  return {
    id: record.id,
    // The opaque subject is returned only as a mutation handle; the UI never displays it.
    subject: record.identity.subject,
    displayName: person?.displayName ?? null,
    username: person?.username ?? null,
    email: person?.email ?? null,
    enabled: person?.enabled ?? null,
    organ: record.organ,
    positionLabel: record.positionLabel,
    termStart: record.termStart,
    termEnd: record.termEnd,
    status: record.status,
    reason: record.reason,
    provisioningPath: record.provisioningPath,
    updatedAt: record.updatedAt,
    endedAt: record.endedAt,
  };
}

const ACTIVATION_TTL_MS = 12 * 60 * 60 * 1000;

/**
 * A WhatsApp that failed is not a failed operation when the e-mail fallback then went out: the
 * person did receive an activation. The failed step stays in the list, so the screen says why.
 */
function activationOutcome(steps: OrganOperationStep[]): "succeeded" | "partial_failure" {
  const emailSent = steps.some((step) => step.step === "activation_email" && step.status === "succeeded");
  const failed = steps.some((step) => step.status === "failed" && !(step.step === "activation_whatsapp" && emailSent));
  return failed ? "partial_failure" : "succeeded";
}

const ORGAN_LABEL = { pembina: "Pembina", pengurus: "Pengurus", pengawas: "Pengawas" } as const;

/** The Yayasan's calendar day: a term date changes at midnight WIB. */
export function todayInJakarta(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** Whole days from `from` to `to`, both calendar dates (YYYY-MM-DD). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

function formatDateId(value: string): string {
  return new Intl.DateTimeFormat("id-ID", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" })
    .format(new Date(`${value}T00:00:00Z`));
}
