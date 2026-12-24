import { describe, expect, it } from "vitest";

import type { LifecycleAuditWriter } from "../src/modules/staff-lifecycle/audit.js";
import {
  IdentityManagementError,
  type IdentityManagement,
  type ManagedStaffIdentity,
} from "../src/modules/identity-management/client.js";
import {
  StaffActivationError,
  EMAIL_VERIFICATION_MIN_INTERVAL_SECONDS,
  StaffActivationService,
} from "../src/modules/staff-activation/service.js";
import type {
  ActivationIdentity,
  ActivationLinkRow,
  ContactChannel,
  IssuedActivationLink,
  StaffActivationStore,
  StaffContact,
} from "../src/modules/staff-activation/store.js";
import { contactKey, hashActivationToken, newActivationToken } from "../src/modules/staff-activation/store.js";

const ISSUER = "https://login.sabilulquran.or.id/realms/sq-staff";
const SUBJECT = "11111111-2222-3333-4444-555555555555";
const NIP = "2019070101";
const REQUESTED_BY = { accountId: "7f1a2b3c-4d5e-4f60-8a9b-0c1d2e3f4a5b" };

interface StoredLink extends ActivationLinkRow {
  tokenHash: string;
}

/**
 * The same rules as the SQL: one live link **per channel** (ACT-PAR-001), a hash in place of the
 * token, and using one link revoking its pair.
 */
class MemoryStore implements StaffActivationStore {
  readonly links: StoredLink[] = [];
  readonly contacts = new Map<string, StaffContact[]>();
  /** When Keycloak was last asked to e-mail a password link; the default is "just now". */
  passwordEmailAt: Date | null = new Date();

  async lastPasswordEmailAt(): Promise<Date | null> {
    return this.passwordEmailAt;
  }

  async issueLink(input: {
    identity: ActivationIdentity;
    employeeNumber: string;
    channel?: "whatsapp" | "email";
    contactHint: string | null;
    issuedByRef: string;
    issuedByClient: string;
    ttlMinutes: number;
  }): Promise<IssuedActivationLink> {
    for (const link of this.links) {
      if (
        link.identityIssuer === input.identity.issuer &&
        link.identitySubject === input.identity.subject &&
        // ACT-PAR-001: hanya saluran yang sama. Pasangan di saluran lain harus tetap hidup.
        link.channel === (input.channel ?? "whatsapp") &&
        !link.consumedAt &&
        !link.revokedAt
      ) {
        link.revokedAt = new Date();
        link.revokedReason = "superseded";
      }
    }
    const token = newActivationToken();
    const expiresAt = new Date(Date.now() + input.ttlMinutes * 60_000);
    const id = `link-${this.links.length + 1}`;
    this.links.push({
      id,
      identityIssuer: input.identity.issuer,
      identitySubject: input.identity.subject,
      employeeNumber: input.employeeNumber,
      channel: input.channel ?? "whatsapp",
      expiresAt,
      consumedAt: null,
      revokedAt: null,
      revokedReason: null,
      issuedByClient: input.issuedByClient,
      tokenHash: hashActivationToken(token),
    });
    return { id, token, expiresAt };
  }

  async findLiveByToken(token: string): Promise<ActivationLinkRow | null> {
    const hash = hashActivationToken(token);
    return this.links.find((link) => link.tokenHash === hash) ?? null;
  }

  async consume(id: string): Promise<boolean> {
    const link = this.links.find((item) => item.id === id);
    if (!link || link.consumedAt || link.revokedAt || link.expiresAt.getTime() <= Date.now()) return false;
    link.consumedAt = new Date();
    // ACT-PAR-001: yang dipakai lebih dulu mematikan pasangannya.
    for (const other of this.links) {
      if (
        other.id !== link.id &&
        other.identityIssuer === link.identityIssuer &&
        other.identitySubject === link.identitySubject &&
        !other.consumedAt &&
        !other.revokedAt
      ) {
        other.revokedAt = new Date();
        other.revokedReason = "paired_link_used";
      }
    }
    return true;
  }

  async usedChannel(identity: ActivationIdentity): Promise<"whatsapp" | "email" | null> {
    const used = this.links
      .filter((link) =>
        link.identityIssuer === identity.issuer &&
        link.identitySubject === identity.subject &&
        link.consumedAt)
      .sort((a, b) => (b.consumedAt!.getTime() - a.consumedAt!.getTime()));
    return used[0]?.channel ?? null;
  }

  async reopen(id: string): Promise<void> {
    const link = this.links.find((item) => item.id === id);
    if (!link) return;
    link.consumedAt = null;
    // ACT-PAR-001: `reopen` adalah kebalikan `consume`, jadi ia memulihkan pasangan yang
    // dicabut `consume` -- dan hanya pasangan itu. Store tiruan harus menuruti aturan yang
    // sama, kalau tidak uji di sini akan lulus atas perilaku yang tidak ada di SQL.
    for (const other of this.links) {
      if (other.id === id) continue;
      if (other.identity.issuer !== link.identity.issuer) continue;
      if (other.identity.subject !== link.identity.subject) continue;
      if (other.revokedReason !== "paired_link_used") continue;
      if (other.consumedAt !== null) continue;
      other.revokedAt = null;
      other.revokedReason = null;
    }
  }

  async revokeLive(
    identity: ActivationIdentity,
    reason: string,
    linkId?: string,
    channel?: "whatsapp" | "email",
  ): Promise<number> {
    let count = 0;
    for (const link of this.links) {
      if (
        link.identityIssuer === identity.issuer &&
        link.identitySubject === identity.subject &&
        (linkId === undefined || link.id === linkId) &&
        (channel === undefined || link.channel === channel) &&
        !link.consumedAt &&
        !link.revokedAt
      ) {
        link.revokedAt = new Date();
        link.revokedReason = reason;
        count += 1;
      }
    }
    return count;
  }

  async recordContact(input: {
    identity: ActivationIdentity;
    channel: ContactChannel;
    value: string;
    verifiedAt: Date | null;
    method: string;
  }): Promise<void> {
    const key = contactKey(input.identity);
    const list = (this.contacts.get(key) ?? []).filter((item) => item.channel !== input.channel);
    list.push({ channel: input.channel, value: input.value, verifiedAt: input.verifiedAt });
    this.contacts.set(key, list);
  }

  async contactsFor(identity: ActivationIdentity): Promise<StaffContact[]> {
    return this.contacts.get(contactKey(identity)) ?? [];
  }

  async contactsForMany(identities: ActivationIdentity[]): Promise<Map<string, StaffContact[]>> {
    const out = new Map<string, StaffContact[]>();
    for (const identity of identities) {
      const key = contactKey(identity);
      const found = this.contacts.get(key);
      if (found) out.set(key, found);
    }
    return out;
  }

  async identitiesWithContact(): Promise<ActivationIdentity[]> {
    return [];
  }

  async latestLinks(): Promise<Map<string, never>> {
    return new Map();
  }
}

function identity(overrides: Partial<ManagedStaffIdentity> = {}): ManagedStaffIdentity {
  return {
    issuer: ISSUER,
    subject: SUBJECT,
    username: NIP,
    email: "pegawai@example.test",
    emailVerified: false,
    firstName: "Pegawai",
    lastName: "Contoh",
    enabled: true,
    requiredActions: ["VERIFY_EMAIL", "UPDATE_PASSWORD"],
    employeeId: "hcis:employee:1",
    ...overrides,
  };
}

/**
 * HUB-IMPL-028 §5 -- pencatat kiriman surel sekali pakai. `terakhir` adalah kiriman verifikasi
 * terakhir yang sudah ada sebelum uji berjalan, dipakai menguji jeda minimumnya.
 */
class MemoryMailLog {
  readonly tercatat: Array<{ kind?: string; email: string | null; accepted: boolean }> = [];
  gagalMenulis = false;
  constructor(private readonly terakhir: { occurredAt: string } | null = null) {}
  async recordKeycloakHandoff(input: { kind?: string; email: string | null; accepted: boolean }) {
    if (this.gagalMenulis) throw new Error("DB_DOWN");
    this.tercatat.push({ kind: input.kind, email: input.email, accepted: input.accepted });
  }
  async lastOfKind(_subject: string, kind: string) {
    return kind === "email_verification" ? this.terakhir : null;
  }
}

function fixture(options: {
  identity?: ManagedStaffIdentity | null;
  failSet?: IdentityManagementError;
  ownsActivationMail?: boolean;
  mailLog?: MemoryMailLog;
  /** ORGAN-IMPL-002: whether Hub's own record says it created this identity for an organ. */
  organ?: { provisioned: boolean; signInUrl: string | null };
} = {}) {
  const state = { current: options.identity === undefined ? identity() : options.identity };
  const passwords: string[] = [];
  const verifyEmails: string[] = [];
  const audits: Array<{ action: string; payload: Record<string, unknown> }> = [];

  const identityManagement: IdentityManagement = {
    issuer: ISSUER,
    findByUsername: async () => state.current,
    createStaff: async () => identity(),
    inspect: async (subject) => (state.current && state.current.subject === subject ? state.current : null),
    setEnabled: async () => ({ changed: false, identity: identity() }),
    sendPasswordInitialization: async () => undefined,
    findByUsernameOrEmail: async () => [],
    createOrganMember: async () => identity(),
    sendOrganActivation: async () => undefined,
    requireTotpSetup: async () => "set",
    linkEmployee: async () => identity(),
    setActivationPassword: async (subject, password, opts) => {
      if (options.failSet) throw options.failSet;
      const current = state.current;
      if (!current || current.subject !== subject) {
        throw new IdentityManagementError("STAFF_NOT_FOUND", "missing");
      }
      if (!(current.requiredActions ?? []).includes("UPDATE_PASSWORD")) {
        throw new IdentityManagementError("IDENTITY_ACTION_NOT_PENDING", "not pending");
      }
      // Like the real client: an identity without an HCIS link only with the organ vouch.
      if (!current.employeeId && opts.organIdentity !== true) {
        throw new IdentityManagementError("IDENTITY_ACTION_NOT_PENDING", "not an employee");
      }
      passwords.push(password);
      const cleared = opts.revokeEmailLink ? current.email || null : null;
      state.current = {
        ...current,
        email: opts.revokeEmailLink ? "" : current.email,
        // Seperti klien sungguhan: `emailVerified` mengikuti apa yang dibuktikan tautannya.
        emailVerified: opts.markEmailVerified === true,
        requiredActions: (current.requiredActions ?? []).filter(
          (action) => action !== "UPDATE_PASSWORD" && action !== "VERIFY_EMAIL",
        ),
      };
      return { clearedEmail: cleared };
    },
    restoreEmail: async (subject, email) => {
      const current = state.current;
      if (!current || current.subject !== subject) {
        throw new IdentityManagementError("STAFF_NOT_FOUND", "missing");
      }
      state.current = { ...current, email, emailVerified: false };
      return state.current;
    },
    sendEmailVerification: async (subject) => {
      verifyEmails.push(subject);
    },
  };

  const audit: LifecycleAuditWriter = {
    write: async (input) => {
      audits.push({ action: input.action, payload: input.payload });
    },
  };

  const store = new MemoryStore();
  const service = new StaffActivationService(
    identityManagement,
    store,
    audit,
    "https://hub.sabilulquran.or.id",
    options.ownsActivationMail ?? false,
    undefined,
    options.mailLog,
    options.organ
      ? { isOrganProvisionedIdentity: async () => options.organ!.provisioned, signInUrl: options.organ.signInUrl }
      : undefined,
  );
  return { service, store, state, passwords, verifyEmails, audits, mailLog: options.mailLog };
}

const issueBody = {
  employeeNumber: NIP,
  identitySubject: SUBJECT,
  whatsapp: "0812-3456-7890",
  requestedBy: REQUESTED_BY,
};

function tokenOf(url: string): string {
  return url.slice(url.indexOf("#t=") + 3);
}

describe("HUB-IMPL-027 issuing the WhatsApp activation link", () => {
  it("hands back an Akun SQ address with the token in the fragment", async () => {
    const { service } = fixture();
    const link = await service.issueLink(issueBody, "hcis-api");
    expect(link.url.startsWith("https://hub.sabilulquran.or.id/aktivasi#t=")).toBe(true);
    expect(link.expiresInHours).toBe(12);
    expect(new Date(link.expiresAt).getTime()).toBeGreaterThan(Date.now());
  });

  it("never writes the token or the number into the audit row", async () => {
    const { service, audits } = fixture();
    const link = await service.issueLink(issueBody, "hcis-api");
    const written = JSON.stringify(audits);
    expect(written).toContain("staff_identity.activation_link_issued");
    expect(written).not.toContain(tokenOf(link.url));
    expect(written).not.toContain("3456");
  });

  it("refuses when the account already has a password", async () => {
    const { service } = fixture({ identity: identity({ requiredActions: ["VERIFY_EMAIL"] }) });
    await expect(service.issueLink(issueBody, "hcis-api")).rejects.toMatchObject({
      code: "PASSWORD_ALREADY_SET",
    });
  });

  it("refuses when the subject is not this employee's identity", async () => {
    const { service } = fixture({ identity: identity({ username: "9999999999" }) });
    await expect(service.issueLink(issueBody, "hcis-api")).rejects.toMatchObject({
      code: "EMPLOYEE_IDENTITY_CONFLICT",
    });
  });

  it("refuses for a disabled account", async () => {
    const { service } = fixture({ identity: identity({ enabled: false }) });
    await expect(service.issueLink(issueBody, "hcis-api")).rejects.toMatchObject({
      code: "STAFF_NOT_FOUND",
    });
  });

  it("retires the previous link, so HC re-sending never leaves two doors open", async () => {
    const { service } = fixture();
    const first = await service.issueLink(issueBody, "hcis-api");
    await service.issueLink(issueBody, "hcis-api");
    await expect(service.preview({ token: tokenOf(first.url) })).rejects.toMatchObject({
      // Mati, tetapi bukan "tidak dikenali": sebabnya dicatat, dan kalimat untuk pegawainya ikut
      // dari sebab itu. Lihat uji "tautan yang digantikan tautan baru" di bawah.
      code: "ACTIVATION_LINK_SUPERSEDED",
    });
  });
});

describe("HUB-IMPL-027 one link used, the other expires", () => {
  it("e-mailed link used first: the WhatsApp link is refused and revoked", async () => {
    const { service, store, state } = fixture();
    const link = await service.issueLink(issueBody, "hcis-api");
    // What Keycloak looks like once the e-mailed link has set the password.
    state.current = identity({ requiredActions: [], emailVerified: true });

    await expect(service.preview({ token: tokenOf(link.url) })).rejects.toMatchObject({
      code: "ACTIVATION_ALREADY_DONE",
    });
    expect(store.links[0]?.revokedAt).not.toBeNull();
    // Dulu ini `ACTIVATION_LINK_INVALID`, yang di halaman aktivasi berbunyi "Pastikan tautan
    // disalin utuh". Tautannya disalin dengan benar; kata sandinya memang sudah dibuat lewat
    // tautan surel. Sebab matinya dicatat, jadi sekarang kalimatnya yang benar yang muncul.
    await expect(
      service.complete({ token: tokenOf(link.url), password: "kataSandiPanjang1" }),
    ).rejects.toMatchObject({ code: "ACTIVATION_ALREADY_DONE" });
  });

  it("tautan yang digantikan tautan baru tidak dijawab seolah tokennya asing", async () => {
    const { service, store } = fixture();
    // HC menekan tombolnya dua kali -- hal yang paling mungkin terjadi di depan orang banyak --
    // lalu mengirim pesan yang pertama. Tautan pertama mati, dan pegawainya memegang tautan yang
    // benar-benar pernah sah.
    const pertama = await service.issueLink(issueBody, "hcis-api");
    const kedua = await service.issueLink(issueBody, "hcis-api");
    expect(store.links[0]?.revokedReason).toBe("superseded");

    await expect(service.preview({ token: tokenOf(pertama.url) })).rejects.toMatchObject({
      code: "ACTIVATION_LINK_SUPERSEDED",
      statusCode: 410,
    });
    await expect(
      service.complete({ token: tokenOf(pertama.url), password: "kataSandiPanjang1" }),
    ).rejects.toMatchObject({ code: "ACTIVATION_LINK_SUPERSEDED" });

    // Dan tautan yang terakhir dikirim tetap bisa dipakai: pembedaan ini tidak menyentuhnya.
    await expect(service.preview({ token: tokenOf(kedua.url) })).resolves.toMatchObject({
      employeeNumber: issueBody.employeeNumber,
    });
  });

  it("token yang memang asing tetap dijawab tidak dikenali", async () => {
    const { service } = fixture();
    await expect(service.preview({ token: newActivationToken() })).rejects.toMatchObject({
      code: "ACTIVATION_LINK_INVALID",
      statusCode: 404,
    });
  });

  it("WhatsApp link used first: Keycloak's e-mail is cleared, which voids the e-mailed token", async () => {
    const { service, state } = fixture();
    const link = await service.issueLink(issueBody, "hcis-api");
    const emailOnTheToken = state.current!.email;

    await service.complete({ token: tokenOf(link.url), password: "kataSandiPanjang1" });

    // Keycloak 26.7.2 AbstractActionTokenHandler.verifyEmail: the token carries the address it was
    // issued for (`eml`) and the handler refuses with INVALID_EMAIL unless it still equals the
    // user's current address. Nothing else an admin can reach voids the token: LoginActionsService
    // .handleActionToken checks the realm, the user being enabled, the client and the redirect URI,
    // and never a notBefore value. So the cleared address is the revocation.
    expect(state.current!.email).toBe("");
    expect(keycloakWouldAcceptEmailToken(emailOnTheToken, state.current!.email)).toBe(false);
  });

  /**
   * HUB-IMPL-028 §2 — begitu SQ Hub yang mengirim surelnya, tidak ada token `execute-actions-email`
   * untuk dicabut: tautan surel adalah baris pada tabel yang sama, dan indeks parsialnya sudah
   * menggugurkannya. Mengosongkan alamat pegawai hanya akan mencabut jalur pemulihannya tanpa guna.
   */
  it("keeps the employee's address once SQ Hub sends the activation mail itself", async () => {
    const { service, state } = fixture({ ownsActivationMail: true });
    const before = state.current!.email;
    const link = await service.issueLink(issueBody, "hcis-api");

    await service.complete({ token: tokenOf(link.url), password: "kataSandiPanjang1" });

    expect(state.current!.email).toBe(before);
  });
});

/** Keycloak's own rule, stated once: `t.getEmail() == null || t.getEmail().equals(user.getEmail())`. */
function keycloakWouldAcceptEmailToken(tokenEmail: string | null, currentEmail: string): boolean {
  return tokenEmail === null || tokenEmail === currentEmail;
}

describe("HUB-IMPL-027 redeeming the link", () => {
  it("writes the password, clears both activation actions and marks WhatsApp verified", async () => {
    const { service, state, passwords, store } = fixture();
    const link = await service.issueLink(issueBody, "hcis-api");

    const done = await service.complete({ token: tokenOf(link.url), password: "kataSandiPanjang1" });

    expect(done.employeeNumber).toBe(NIP);
    expect(passwords).toEqual(["kataSandiPanjang1"]);
    expect(state.current!.requiredActions).toEqual([]);
    const contacts = await store.contactsFor({ issuer: ISSUER, subject: SUBJECT });
    expect(contacts.find((item) => item.channel === "whatsapp")?.verifiedAt).toBeInstanceOf(Date);
    // The number is kept in its national form, so a later change drops the verified mark.
    expect(contacts.find((item) => item.channel === "whatsapp")?.value).toBe("81234567890");
    const email = contacts.find((item) => item.channel === "email");
    expect(email?.value).toBe("pegawai@example.test");
    expect(email?.verifiedAt).toBeNull();
  });

  it("keeps the e-mail when no e-mailed link could still be live", async () => {
    // Clearing the address is the revocation, and it costs the employee their only self-service
    // password recovery. Past the 12 jam of Keycloak's own token there is nothing left to revoke,
    // so taking the address away would be pure loss.
    const { service, store } = fixture();
    store.passwordEmailAt = new Date(Date.now() - 13 * 60 * 60 * 1000);
    const link = await service.issueLink(issueBody, "hcis-api");
    await service.complete({ token: tokenOf(link.url), password: "kataSandiPanjang1" });
    const contacts = await store.contactsFor({ issuer: ISSUER, subject: SUBJECT });
    expect(contacts.find((item) => item.channel === "email")).toBeUndefined();
  });

  it("still clears the e-mail while the e-mailed link is young enough to work", async () => {
    const { service, store } = fixture();
    store.passwordEmailAt = new Date(Date.now() - 2 * 60 * 60 * 1000);
    const link = await service.issueLink(issueBody, "hcis-api");
    await service.complete({ token: tokenOf(link.url), password: "kataSandiPanjang1" });
    const contacts = await store.contactsFor({ issuer: ISSUER, subject: SUBJECT });
    expect(contacts.find((item) => item.channel === "email")?.verifiedAt).toBeNull();
  });

  it("sends the employee to a destination Akun SQ understands", async () => {
    // /auth/oidc/start knows only `account`; anything else lands on the home page instead.
    const { service } = fixture();
    const link = await service.issueLink(issueBody, "hcis-api");
    const done = await service.complete({ token: tokenOf(link.url), password: "kataSandiPanjang1" });
    expect(done.signInPath).toBe("/api/auth/oidc/start?returnTo=account");
  });

  it("is single use", async () => {
    const { service } = fixture();
    const link = await service.issueLink(issueBody, "hcis-api");
    await service.complete({ token: tokenOf(link.url), password: "kataSandiPanjang1" });
    await expect(
      service.complete({ token: tokenOf(link.url), password: "kataSandiPanjang2" }),
    ).rejects.toMatchObject({ code: "ACTIVATION_ALREADY_DONE" });
  });

  it("never records the password", async () => {
    const { service, audits } = fixture();
    const link = await service.issueLink(issueBody, "hcis-api");
    await service.complete({ token: tokenOf(link.url), password: "kataSandiPanjang1" });
    expect(JSON.stringify(audits)).not.toContain("kataSandiPanjang1");
  });

  it("says a weak password was refused, instead of blaming the service", async () => {
    // Keycloak answers 400 when its realm password policy refuses the value. Reported as an
    // outage, the employee would retype the same password forever.
    const { service, store } = fixture({
      failSet: new IdentityManagementError("PASSWORD_REJECTED", "policy"),
    });
    const link = await service.issueLink(issueBody, "hcis-api");
    await expect(
      service.complete({ token: tokenOf(link.url), password: "kataSandiPendek" }),
    ).rejects.toMatchObject({ code: "PASSWORD_REJECTED", statusCode: 422 });
    // The link stays usable: the password was refused, not the link.
    expect(store.links[0]?.consumedAt).toBeNull();
  });

  it("reopens the link when Keycloak could not be reached, so nobody is locked out", async () => {
    const { service, store } = fixture({
      failSet: new IdentityManagementError("IDENTITY_MANAGEMENT_UNAVAILABLE", "down"),
    });
    const link = await service.issueLink(issueBody, "hcis-api");
    await expect(
      service.complete({ token: tokenOf(link.url), password: "kataSandiPanjang1" }),
    ).rejects.toMatchObject({ code: "ACTIVATION_UNAVAILABLE" });
    expect(store.links[0]?.consumedAt).toBeNull();
  });

  it("refuses an unknown token", async () => {
    const { service } = fixture();
    await expect(service.preview({ token: "x".repeat(32) })).rejects.toBeInstanceOf(StaffActivationError);
  });

  it("refuses an expired link", async () => {
    const { service, store } = fixture();
    const link = await service.issueLink(issueBody, "hcis-api");
    store.links[0]!.expiresAt = new Date(Date.now() - 1000);
    await expect(service.preview({ token: tokenOf(link.url) })).rejects.toMatchObject({
      code: "ACTIVATION_LINK_EXPIRED",
    });
  });
});

describe("HUB-IMPL-027 contact status", () => {
  it("answers one row per subject, verified only where it was proved", async () => {
    const { service } = fixture();
    const link = await service.issueLink(issueBody, "hcis-api");
    const before = await service.contactStatus({ identitySubjects: [SUBJECT] });
    expect(before.contacts[0]).toMatchObject({ whatsappVerified: false, emailVerified: false });

    await service.complete({ token: tokenOf(link.url), password: "kataSandiPanjang1" });
    const after = await service.contactStatus({ identitySubjects: [SUBJECT, "tidak-dikenal"] });
    expect(after.contacts).toHaveLength(2);
    expect(after.contacts[0]).toMatchObject({ whatsappVerified: true, emailVerified: false, emailPresent: true });
    expect(after.contacts[1]).toMatchObject({ whatsappVerified: false, emailPresent: false });
  });

  it("picks up the e-mailed path from Keycloak when asked to refresh", async () => {
    const { service, state } = fixture();
    state.current = identity({ requiredActions: [], emailVerified: true });
    const status = await service.contactStatus({ identitySubjects: [SUBJECT], refresh: true });
    expect(status.contacts[0]).toMatchObject({ emailVerified: true, whatsappVerified: false });
  });

  it("refuses a refresh for more than one subject", async () => {
    const { service } = fixture();
    await expect(
      service.contactStatus({ identitySubjects: [SUBJECT, "lain"], refresh: true }),
    ).rejects.toMatchObject({ code: "REFRESH_NEEDS_ONE_SUBJECT" });
  });
});

describe("HUB-IMPL-027 verifying the e-mail from the account page", () => {
  it("puts the address back and asks Keycloak for VERIFY_EMAIL only", async () => {
    const { service, state, verifyEmails } = fixture();
    const link = await service.issueLink(issueBody, "hcis-api");
    await service.complete({ token: tokenOf(link.url), password: "kataSandiPanjang1" });
    expect(await service.accountContacts(SUBJECT)).toMatchObject({
      whatsappVerified: true,
      pendingEmail: "pegawai@example.test",
    });

    await service.verifyEmailFromAccount(SUBJECT, { email: "Pegawai@Example.test" });

    expect(state.current!.email).toBe("pegawai@example.test");
    expect(verifyEmails).toEqual([SUBJECT]);
  });

  it("refuses an address Akun SQ does not already hold for this person", async () => {
    // Naming any address would let an employee take a colleague's: with loginWithEmailAllowed the
    // colleague's own address would then reach this account at sign-in, and they could no longer
    // register it themselves.
    const { service, verifyEmails } = fixture();
    const link = await service.issueLink(issueBody, "hcis-api");
    await service.complete({ token: tokenOf(link.url), password: "kataSandiPanjang1" });
    await expect(
      service.verifyEmailFromAccount(SUBJECT, { email: "orang.lain@example.test" }),
    ).rejects.toMatchObject({ code: "CONTACT_EMAIL_NOT_ON_FILE", statusCode: 409 });
    expect(verifyEmails).toEqual([]);
  });

  it("refuses a malformed address", async () => {
    const { service } = fixture();
    await expect(service.verifyEmailFromAccount(SUBJECT, { email: "bukan-surel" })).rejects.toBeInstanceOf(Error);
  });

  it("mencatat permintaannya di daftar kiriman surel, sebagai verifikasi dan bukan aktivasi", async () => {
    // Tanpa ini riwayat satu orang terbelah: aktivasinya tercatat, verifikasinya tidak, padahal
    // justru verifikasilah yang gagal pada 21 Des 2026.
    const mailLog = new MemoryMailLog();
    const { service } = fixture({ mailLog });
    const link = await service.issueLink(issueBody, "hcis-api");
    await service.complete({ token: tokenOf(link.url), password: "kataSandiPanjang1" });

    await service.verifyEmailFromAccount(SUBJECT, { email: "pegawai@example.test" });

    expect(mailLog.tercatat).toEqual([
      { kind: "email_verification", email: "pegawai@example.test", accepted: true },
    ]);
  });

  it("tidak mencatat apa pun bila Keycloak menolak permintaannya", async () => {
    const mailLog = new MemoryMailLog();
    const { service } = fixture({ mailLog });
    const link = await service.issueLink(issueBody, "hcis-api");
    await service.complete({ token: tokenOf(link.url), password: "kataSandiPanjang1" });
    await expect(
      service.verifyEmailFromAccount(SUBJECT, { email: "orang.lain@example.test" }),
    ).rejects.toMatchObject({ code: "CONTACT_EMAIL_NOT_ON_FILE" });
    expect(mailLog.tercatat).toEqual([]);
  });

  it("menolak permintaan kedua dalam satu menit, dan tidak meminta Keycloak mengirim lagi", async () => {
    // 21 Des 2026, 08.24 WIB: tiga permintaan beruntun dalam satu menit dari satu pegawai.
    const mailLog = new MemoryMailLog({ occurredAt: new Date(Date.now() - 10_000).toISOString() });
    const { service, verifyEmails } = fixture({ mailLog });
    const link = await service.issueLink(issueBody, "hcis-api");
    await service.complete({ token: tokenOf(link.url), password: "kataSandiPanjang1" });

    await expect(
      service.verifyEmailFromAccount(SUBJECT, { email: "pegawai@example.test" }),
    ).rejects.toMatchObject({ code: "EMAIL_VERIFICATION_TOO_SOON", statusCode: 429 });
    expect(verifyEmails).toEqual([]);
    expect(mailLog.tercatat).toEqual([]);
  });

  it("mengizinkan permintaan berikutnya setelah jedanya lewat", async () => {
    const lewat = EMAIL_VERIFICATION_MIN_INTERVAL_SECONDS * 1000 + 1_000;
    const mailLog = new MemoryMailLog({ occurredAt: new Date(Date.now() - lewat).toISOString() });
    const { service, verifyEmails } = fixture({ mailLog });
    const link = await service.issueLink(issueBody, "hcis-api");
    await service.complete({ token: tokenOf(link.url), password: "kataSandiPanjang1" });

    await service.verifyEmailFromAccount(SUBJECT, { email: "pegawai@example.test" });
    expect(verifyEmails).toEqual([SUBJECT]);
  });

  it("tidak mengirim apa pun bila barisnya gagal ditulis, supaya kegagalan mencatat tidak menjadi kiriman berulang", async () => {
    // Urutan terbalik akan membuat setiap kegagalan menulis melepas jedanya sekaligus
    // menyembunyikan surel yang sudah terkirim: pegawai menekan lagi, dan surelnya berganda.
    const mailLog = new MemoryMailLog();
    mailLog.gagalMenulis = true;
    const { service, verifyEmails } = fixture({ mailLog });
    const link = await service.issueLink(issueBody, "hcis-api");
    await service.complete({ token: tokenOf(link.url), password: "kataSandiPanjang1" });

    await expect(
      service.verifyEmailFromAccount(SUBJECT, { email: "pegawai@example.test" }),
    ).rejects.toBeInstanceOf(Error);
    expect(verifyEmails).toEqual([]);
  });

  it("tetap berjalan tanpa pencatat kiriman, supaya jalurnya tidak bergantung padanya", async () => {
    const { service, verifyEmails } = fixture();
    const link = await service.issueLink(issueBody, "hcis-api");
    await service.complete({ token: tokenOf(link.url), password: "kataSandiPanjang1" });
    await service.verifyEmailFromAccount(SUBJECT, { email: "pegawai@example.test" });
    expect(verifyEmails).toEqual([SUBJECT]);
  });
});

/**
 * HUB-IMPL-028 §2 — membuka tautan surel membuktikan alamat yang tautannya dikirimi, dan hanya itu.
 */
describe("HUB-IMPL-028 what an e-mail link proves", () => {
  async function emailLink(fix: ReturnType<typeof fixture>, sentTo: string) {
    const identity = { issuer: fix.state.current!.issuer, subject: fix.state.current!.subject };
    await fix.store.recordContact({
      identity,
      channel: "email",
      value: sentTo,
      verifiedAt: null,
      method: "activation_link_issued",
    });
    return fix.store.issueLink({
      identity,
      employeeNumber: fix.state.current!.username,
      channel: "email",
      contactHint: null,
      issuedByRef: "account:1",
      issuedByClient: "sq-hub",
      ttlMinutes: 720,
    });
  }

  it("marks the address proved when it is still the address we wrote to", async () => {
    const fix = fixture({ ownsActivationMail: true });
    const link = await emailLink(fix, fix.state.current!.email.toLowerCase());

    await fix.service.complete({ token: link.token, password: "kataSandiPanjang1" });

    expect(fix.state.current!.emailVerified).toBe(true);
  });

  it("proves nothing when the address was changed after the link went out", async () => {
    const fix = fixture({ ownsActivationMail: true });
    const link = await emailLink(fix, "alamat.lama@contoh.test");

    await fix.service.complete({ token: link.token, password: "kataSandiPanjang1" });

    // Alamat yang sekarang tidak pernah dikirimi tautan apa pun, jadi tidak ada yang terbukti.
    expect(fix.state.current!.emailVerified).toBe(false);
  });
});

describe("ORGAN-IMPL-002 an Organ Yayasan account on the same activation page", () => {
  const organIdentity = () => identity({
    username: "pembina@example.test",
    email: "pembina@example.test",
    employeeId: undefined,
    requiredActions: ["VERIFY_EMAIL", "UPDATE_PASSWORD", "CONFIGURE_TOTP"],
  });

  async function organLink(store: MemoryStore, issuedByClient = "sq-hub-organ") {
    const link = await store.issueLink({
      identity: { issuer: ISSUER, subject: SUBJECT },
      employeeNumber: "pembina@example.test",
      channel: "whatsapp",
      contactHint: "7890",
      issuedByRef: "staff:admin",
      issuedByClient,
      ttlMinutes: 720,
    });
    await store.recordContact({
      identity: { issuer: ISSUER, subject: SUBJECT }, channel: "whatsapp", value: "81234567890", verifiedAt: null, method: "organ_membership_form",
    });
    return link;
  }

  it("names the account, sets the password, keeps the authenticator owed and sends the member to Portal Organ", async () => {
    const { service, store, state, passwords } = fixture({
      identity: organIdentity(),
      organ: { provisioned: true, signInUrl: "https://organ.example.test/api/auth/oidc/start" },
    });
    const link = await organLink(store);
    expect(await service.preview({ token: link.token })).toMatchObject({ account: "organ", employeeNumber: "pembina@example.test" });
    const done = await service.complete({ token: link.token, password: "kataSandiPanjang1" });
    expect(done.signInPath).toBe("https://organ.example.test/api/auth/oidc/start");
    expect(done.account).toBe("organ");
    expect(passwords).toHaveLength(1);
    expect(state.current?.requiredActions).toEqual(["CONFIGURE_TOTP"]);
    expect((await store.contactsFor({ issuer: ISSUER, subject: SUBJECT })).find((c) => c.channel === "whatsapp")?.verifiedAt).not.toBeNull();
  });

  /**
   * AKUN_MAIL_MODE=smtp moves only the employee's mail to SQ Hub. The organ fallback is still
   * Keycloak's execute-actions e-mail, so a WhatsApp link used within 12 hours of it must still
   * put that e-mailed link beyond use.
   */
  it("revokes the organ's Keycloak e-mail link even when SQ Hub sends the employee mail itself", async () => {
    const { service, store, state } = fixture({
      identity: organIdentity(),
      ownsActivationMail: true,
      organ: { provisioned: true, signInUrl: "https://organ.example.test/api/auth/oidc/start" },
    });
    const link = await organLink(store);
    await service.complete({ token: link.token, password: "kataSandiPanjang1" });
    expect(state.current!.email).toBe("");
    expect((await store.contactsFor({ issuer: ISSUER, subject: SUBJECT })).find((c) => c.channel === "email")?.value).toBe("pembina@example.test");
  });

  /** ORGAN-IMPL-002 §3.5 with HUB-IMPL-028: SQ Hub's own e-mail link for an organ member. */
  it("redeems an organ e-mail link from SQ Hub: proves the address and never clears it", async () => {
    const { service, store, state, passwords } = fixture({
      identity: organIdentity(),
      ownsActivationMail: true,
      organ: { provisioned: true, signInUrl: "https://organ.example.test/api/auth/oidc/start" },
    });
    await store.recordContact({
      identity: { issuer: ISSUER, subject: SUBJECT }, channel: "email", value: "pembina@example.test", verifiedAt: null, method: "activation_link_issued",
    });
    const link = await store.issueLink({
      identity: { issuer: ISSUER, subject: SUBJECT },
      employeeNumber: "pembina@example.test",
      channel: "email",
      contactHint: null,
      issuedByRef: "staff:admin",
      issuedByClient: "sq-hub-organ",
      ttlMinutes: 720,
    });
    expect(await service.preview({ token: link.token })).toMatchObject({ account: "organ" });
    const done = await service.complete({ token: link.token, password: "kataSandiPanjang1" });
    expect(done.account).toBe("organ");
    expect(passwords).toHaveLength(1);
    expect(state.current!.email).toBe("pembina@example.test");
    expect(state.current!.emailVerified).toBe(true);
    expect(state.current!.requiredActions).toEqual(["CONFIGURE_TOTP"]);
  });

  it.each(["hcis-api", "sq-hub"])("never lets a link issued by %s set an organ account's password", async (client) => {
    const { service, store, passwords } = fixture({
      identity: organIdentity(),
      organ: { provisioned: true, signInUrl: "https://organ.example.test/api/auth/oidc/start" },
    });
    const link = await organLink(store, client);
    expect((await service.preview({ token: link.token })).account).toBe("staff");
    await expect(service.complete({ token: link.token, password: "kataSandiPanjang1" })).rejects.toBeTruthy();
    expect(passwords).toEqual([]);
  });

  it("refuses a machine client asking for a link to an organ account, leaving its link and number alone", async () => {
    const { service, store } = fixture({
      identity: organIdentity(),
      organ: { provisioned: true, signInUrl: "https://organ.example.test/api/auth/oidc/start" },
    });
    const own = await organLink(store);
    await expect(service.issueLink({ ...issueBody, employeeNumber: "pembina@example.test", whatsapp: "081299990000" }, "hcis-api"))
      .rejects.toMatchObject({ code: "EMPLOYEE_IDENTITY_CONFLICT" });
    expect(store.links.find((item) => item.id === own.id)?.revokedAt).toBeNull();
    expect((await store.contactsFor({ issuer: ISSUER, subject: SUBJECT })).find((c) => c.channel === "whatsapp")?.value).toBe("81234567890");
  });

  it("still refuses an identity without an HCIS link that Hub did not create for an organ", async () => {
    const { service, store, passwords } = fixture({
      identity: organIdentity(),
      organ: { provisioned: false, signInUrl: "https://organ.example.test/api/auth/oidc/start" },
    });
    const link = await organLink(store);
    expect((await service.preview({ token: link.token })).account).toBe("staff");
    await expect(service.complete({ token: link.token, password: "kataSandiPanjang1" })).rejects.toBeTruthy();
    expect(passwords).toEqual([]);
  });
});
