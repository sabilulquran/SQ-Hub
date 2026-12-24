export interface ManagedStaffIdentity {
  issuer: string;
  subject: string;
  username: string;
  email: string;
  emailVerified: boolean;
  firstName: string;
  lastName: string;
  enabled: boolean;
  requiredActions?: string[];
  employeeId?: string;
  /** Keycloak `totp` flag: an OTP credential is configured. */
  totp?: boolean;
}

export interface CreateOrganMemberInput {
  email: string;
  firstName: string;
  lastName: string;
}

export interface CreateManagedStaffInput {
  username: string;
  email: string;
  employeeId: string;
  firstName: string;
  lastName: string;
  enabled: boolean;
}

export interface IdentityManagement {
  readonly issuer: string;
  findByUsername(username: string): Promise<ManagedStaffIdentity | null>;
  createStaff(input: CreateManagedStaffInput): Promise<ManagedStaffIdentity>;
  inspect(subject: string): Promise<ManagedStaffIdentity | null>;
  setEnabled(subject: string, enabled: boolean): Promise<{ changed: boolean; identity: ManagedStaffIdentity }>;
  sendPasswordInitialization(subject: string): Promise<void>;
  /** Every identity whose username or e-mail equals the given e-mail (exact, case-insensitive). */
  findByUsernameOrEmail(email: string): Promise<ManagedStaffIdentity[]>;
  createOrganMember(input: CreateOrganMemberInput): Promise<ManagedStaffIdentity>;
  sendOrganActivation(subject: string): Promise<void>;
  requireTotpSetup(subject: string): Promise<"set" | "already_required">;
  linkEmployee(subject: string, employeeId: string): Promise<ManagedStaffIdentity>;
  setActivationPassword(
    subject: string,
    password: string,
    options: { revokeEmailLink: boolean; markEmailVerified?: boolean; organIdentity?: boolean },
  ): Promise<SetActivationPasswordResult>;
  restoreEmail(subject: string, email: string): Promise<ManagedStaffIdentity>;
  /** HUB-IMPL-027: VERIFY_EMAIL alone, for an account that already has its password. */
  sendEmailVerification(subject: string): Promise<void>;
  /**
   * ORGAN-IMPL-002 §4: a Path B account's username is its e-mail, so both change together,
   * unverified, with VERIFY_EMAIL owed. The caller first confirms from Hub's record that Hub created it.
   */
  changeOrganEmail(subject: string, email: string): Promise<ManagedStaffIdentity>;
  /** ORGAN-IMPL-002 §6: only for a Path B account that never set its password. Absent counts as done. */
  deleteOrganMember(subject: string): Promise<"deleted" | "absent">;
}

export interface SetActivationPasswordResult {
  /** The e-mail this call cleared to revoke an outstanding e-mailed link, or null if it kept it. */
  clearedEmail: string | null;
}

interface KeycloakUserRepresentation {
  id?: string;
  username?: string;
  email?: string;
  emailVerified?: boolean;
  firstName?: string;
  lastName?: string;
  enabled?: boolean;
  requiredActions?: string[];
  attributes?: Record<string, string[]>;
  totp?: boolean;
}

interface TokenResponse {
  access_token?: string;
  expires_in?: number;
}

export type IdentityManagementErrorCode =
  | "DUPLICATE_USERNAME"
  | "DUPLICATE_EMAIL"
  | "STAFF_NOT_FOUND"
  | "IDENTITY_ACTION_NOT_PENDING"
  | "PASSWORD_REJECTED"
  | "IDENTITY_MANAGEMENT_UNAVAILABLE";

export class IdentityManagementError extends Error {
  constructor(
    public readonly code: IdentityManagementErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "IdentityManagementError";
  }
}

export class KeycloakIdentityManagement implements IdentityManagement {
  readonly issuer: string;
  private token: { value: string; expiresAt: number } | null = null;

  constructor(
    private readonly config: {
      baseUrl: string;
      realm: string;
      issuer: string;
      clientId: string;
      clientSecret: string;
      requestTimeoutMs?: number;
    },
  ) {
    this.issuer = config.issuer.replace(/\/$/, "");
  }

  async createStaff(input: CreateManagedStaffInput): Promise<ManagedStaffIdentity> {
    await this.assertUnique(input.username, input.email);
    const response = await this.adminFetch("users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: input.username,
        email: input.email,
        emailVerified: false,
        firstName: input.firstName,
        lastName: input.lastName,
        enabled: input.enabled,
        // Credential values are never accepted by this integration. Keycloak owns
        // password initialization through the required-action flow below.
        //
        // ACT-PAR-001: VERIFY_EMAIL sengaja tidak dipasang saat pembuatan. Aktivasi dikirim lewat
        // WhatsApp dan surel sekaligus; pegawai yang mengaktifkan lewat WhatsApp -- justru karena
        // surelnya tidak sampai -- tidak boleh dikurung oleh tuntutan memverifikasi surel itu pada
        // login pertama. Surelnya diverifikasi belakangan dari halaman pengaturan akun, atau
        // terbukti sendiri bila yang dipakai adalah tautan surel.
        requiredActions: ["UPDATE_PASSWORD"],
        attributes: { hcisEmployeeId: [input.employeeId] },
      }),
    });
    if (response.status === 409) {
      throw new IdentityManagementError("DUPLICATE_USERNAME", "Username or email already exists");
    }
    if (!response.ok) this.unavailable("create", response.status);

    const location = response.headers.get("location");
    const subject = location?.split("/").filter(Boolean).at(-1);
    if (!subject) this.unavailable("create-location", response.status);
    const identity = await this.inspect(subject);
    if (!identity) this.unavailable("create-inspect", 502);
    // The realm's user profile silently drops attributes it does not declare: Keycloak answers
    // 201 and keeps everything except hcisEmployeeId. An identity without it cannot be sent a
    // password e-mail (sendPasswordInitialization below refuses it), so the account would exist
    // with nobody able to sign in to it and nothing saying why. linkEmployee has always verified
    // this; creation did not, which is the only reason the gap could stay invisible.
    if (identity.employeeId !== input.employeeId) this.unavailable("create-employee-link", 502);
    // sendPasswordInitialization demands both the employee link and this action, so verifying one
    // and assuming the other leaves the same gap half open. A missing UPDATE_PASSWORD does not
    // even fail loudly on its own: provisioning reads it as "already_complete", reports success,
    // sends no e-mail and writes no failure anywhere.
    if (!identity.requiredActions?.includes("UPDATE_PASSWORD")) this.unavailable("create-password-action", 502);
    return identity;
  }

  async findByUsername(username: string): Promise<ManagedStaffIdentity | null> {
    const matches = await this.queryUsers({ username, exact: "true", max: "2" });
    const exact = matches.filter((user) => user.username?.toLowerCase() === username.toLowerCase());
    if (exact.length > 1) this.unavailable("ambiguous-username", 409);
    if (!exact[0]?.id) return null;
    return this.inspect(exact[0].id);
  }

  async inspect(subject: string): Promise<ManagedStaffIdentity | null> {
    const safeSubject = subject.trim();
    if (!safeSubject) return null;
    const response = await this.adminFetch(`users/${encodeURIComponent(safeSubject)}`);
    if (response.status === 404) return null;
    if (!response.ok) this.unavailable("inspect", response.status);
    return this.toIdentity((await response.json()) as KeycloakUserRepresentation);
  }

  async setEnabled(subject: string, enabled: boolean): Promise<{ changed: boolean; identity: ManagedStaffIdentity }> {
    const current = await this.inspect(subject);
    if (!current) throw new IdentityManagementError("STAFF_NOT_FOUND", "Staff identity was not found");
    if (current.enabled === enabled) return { changed: false, identity: current };

    const response = await this.adminFetch(`users/${encodeURIComponent(subject)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled }),
    });
    if (response.status === 404) throw new IdentityManagementError("STAFF_NOT_FOUND", "Staff identity was not found");
    if (!response.ok) this.unavailable("set-enabled", response.status);
    const verified = await this.inspect(subject);
    if (!verified || verified.enabled !== enabled) this.unavailable("set-enabled-verify", 502);
    return { changed: true, identity: verified };
  }

  async sendPasswordInitialization(subject: string): Promise<void> {
    const current = await this.inspect(subject);
    if (!current) throw new IdentityManagementError("STAFF_NOT_FOUND", "Staff identity was not found");
    if (!current.employeeId || !current.requiredActions?.includes("UPDATE_PASSWORD")) {
      throw new IdentityManagementError("IDENTITY_ACTION_NOT_PENDING", "Password initialization is not pending");
    }
    const response = await this.adminFetch(
      `users/${encodeURIComponent(subject)}/execute-actions-email?lifespan=43200`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(["VERIFY_EMAIL", "UPDATE_PASSWORD"]),
      },
    );
    if (!response.ok) this.unavailable("required-action", response.status);
  }

  /**
   * HUB-IMPL-027: the employee asks, from their own account page, to prove the address they just
   * put back. Only VERIFY_EMAIL goes out: the password is already set, and adding UPDATE_PASSWORD
   * here would hand an e-mail reader the power to change it.
   */
  async sendEmailVerification(subject: string): Promise<void> {
    const current = await this.inspect(subject);
    if (!current) throw new IdentityManagementError("STAFF_NOT_FOUND", "Staff identity was not found");
    if (!current.email) {
      throw new IdentityManagementError("IDENTITY_ACTION_NOT_PENDING", "No e-mail to verify");
    }
    const response = await this.adminFetch(
      `users/${encodeURIComponent(subject)}/execute-actions-email?lifespan=43200`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(["VERIFY_EMAIL"]),
      },
    );
    if (!response.ok) this.unavailable("verify-email", response.status);
  }

  async findByUsernameOrEmail(email: string): Promise<ManagedStaffIdentity[]> {
    const needle = email.trim().toLowerCase();
    const [byUsername, byEmail] = await Promise.all([
      this.queryUsers({ username: needle, exact: "true", max: "2" }),
      this.queryUsers({ email: needle, exact: "true", max: "2" }),
    ]);
    const ids = new Set<string>();
    for (const user of [...byUsername, ...byEmail]) {
      if (!user.id) continue;
      if (user.username?.toLowerCase() === needle || user.email?.toLowerCase() === needle) ids.add(user.id);
    }
    const identities: ManagedStaffIdentity[] = [];
    for (const id of ids) {
      const identity = await this.inspect(id);
      if (identity) identities.push(identity);
    }
    return identities;
  }

  async createOrganMember(input: CreateOrganMemberInput): Promise<ManagedStaffIdentity> {
    const email = input.email.trim().toLowerCase();
    await this.assertUnique(email, email);
    const response = await this.adminFetch("users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        // ADR-0005: staff without NIP use their e-mail as username. Hub never invents a staff number.
        username: email,
        email,
        emailVerified: false,
        firstName: input.firstName,
        lastName: input.lastName,
        enabled: true,
        // No credential value is ever sent. Two-step verification is mandatory for organ members.
        // Hub's own provisioning record, not a Keycloak attribute, marks the identity as Path B:
        // the staff realm's declarative user profile drops unmanaged attributes.
        //
        // ACT-PAR-001: VERIFY_EMAIL sengaja tidak ada di sini. Aktivasi dikirim lewat WhatsApp dan
        // surel sekaligus, dan anggota yang mengaktifkan lewat WhatsApp belum tentu bisa membuka
        // surelnya; memaksanya memverifikasi surel pada login pertama akan mengurungnya di luar
        // akunnya sendiri -- persis keadaan yang membuat jalur WhatsApp dibuat. Surel yang belum
        // terbukti diverifikasi belakangan dari halaman pengaturan akun, dan aktivasi lewat tautan
        // surel membuktikannya sendiri (lihat `provesEmail` di staff-activation/service.ts).
        requiredActions: ["UPDATE_PASSWORD", "CONFIGURE_TOTP"],
      }),
    });
    if (response.status === 409) {
      throw new IdentityManagementError("DUPLICATE_USERNAME", "Username or email already exists");
    }
    if (!response.ok) this.unavailable("create-organ-member", response.status);
    const location = response.headers.get("location");
    const subject = location?.split("/").filter(Boolean).at(-1);
    if (!subject) this.unavailable("create-organ-member-location", response.status);
    const identity = await this.inspect(subject);
    if (!identity) this.unavailable("create-organ-member-inspect", 502);
    return identity;
  }

  /** The caller must first confirm from Hub's own record that Hub created this identity for Path B. */
  async sendOrganActivation(subject: string): Promise<void> {
    const current = await this.inspect(subject);
    if (!current) throw new IdentityManagementError("STAFF_NOT_FOUND", "Staff identity was not found");
    if (current.employeeId || !current.requiredActions?.includes("UPDATE_PASSWORD")) {
      throw new IdentityManagementError("IDENTITY_ACTION_NOT_PENDING", "Organ activation is not pending");
    }
    const response = await this.adminFetch(
      `users/${encodeURIComponent(subject)}/execute-actions-email?lifespan=43200`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(["VERIFY_EMAIL", "UPDATE_PASSWORD"]),
      },
    );
    if (!response.ok) this.unavailable("organ-activation", response.status);
  }

  async requireTotpSetup(subject: string): Promise<"set" | "already_required"> {
    const user = await this.rawUser(subject);
    const actions = user.requiredActions ?? [];
    if (actions.includes("CONFIGURE_TOTP")) return "already_required";
    const response = await this.adminFetch(`users/${encodeURIComponent(subject)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requiredActions: [...actions, "CONFIGURE_TOTP"] }),
    });
    if (response.status === 404) throw new IdentityManagementError("STAFF_NOT_FOUND", "Staff identity was not found");
    if (!response.ok) this.unavailable("require-totp", response.status);
    const verified = await this.rawUser(subject);
    if (!verified.requiredActions?.includes("CONFIGURE_TOTP")) this.unavailable("require-totp-verify", 502);
    return "set";
  }

  /**
   * HUB-IMPL-027: set a staff password on behalf of HCIS's WhatsApp activation link, instead of
   * Keycloak e-mailing the password link. The caller must already have proved the person holds a
   * single-use HCIS activation token for this identity.
   *
   * Refuses unless UPDATE_PASSWORD is still pending, so an identity whose password was already set
   * through the e-mailed link cannot be re-set here: that is how HCIS learns the e-mailed link won.
   *
   * `revokeEmailLink` clears the e-mail, and that is not housekeeping, it is the revocation.
   * Keycloak 26.7.2 has no admin API that revokes an outstanding execute-actions token, and neither
   * setting a password nor removing required actions touches it: the token carries its own action
   * list ("rqac"), so redeeming it would still let its holder set a new password. The one check
   * that reads live user state is AbstractActionTokenHandler.verifyEmail, comparing the token's
   * "eml" claim with the user's current e-mail, and UserResource.executeActionsEmail always stamps
   * "eml" with the e-mail of the moment. So changing the e-mail, and only that, makes an
   * outstanding link fail with INVALID_EMAIL.
   *
   * The caller asks for it only while an e-mailed link could still be live. Past its lifespan there
   * is nothing to revoke, and the identity keeps its e-mail. The address always lives on in HCIS,
   * and the employee puts it back, verified, from the Akun SQ account page.
   */
  async setActivationPassword(
    subject: string,
    password: string,
    options: { revokeEmailLink: boolean; markEmailVerified?: boolean; organIdentity?: boolean },
  ): Promise<SetActivationPasswordResult> {
    const current = await this.inspect(subject);
    if (!current) throw new IdentityManagementError("STAFF_NOT_FOUND", "Staff identity was not found");
    // ORGAN-IMPL-002 §3.4: `organIdentity` is passed only after Hub's own record proved that Hub
    // created this identity for an Organ Yayasan membership. Any other identity without an HCIS
    // employee link stays refused.
    if (!current.employeeId && options.organIdentity !== true) {
      throw new IdentityManagementError("IDENTITY_ACTION_NOT_PENDING", "Identity is not an employee identity");
    }
    if (!current.enabled) {
      throw new IdentityManagementError("IDENTITY_ACTION_NOT_PENDING", "Identity is disabled");
    }
    if (!current.requiredActions?.includes("UPDATE_PASSWORD")) {
      throw new IdentityManagementError("IDENTITY_ACTION_NOT_PENDING", "Password initialization is not pending");
    }

    const reset = await this.adminFetch(`users/${encodeURIComponent(subject)}/reset-password`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "password", value: password, temporary: false }),
    });
    if (reset.status === 404) throw new IdentityManagementError("STAFF_NOT_FOUND", "Staff identity was not found");
    // Keycloak answers 400 when its own password policy rejects the value. That is the person's
    // to fix, not an outage: reporting it as "unavailable" would send them back to the same page
    // to retype the same password forever.
    if (reset.status === 400) {
      throw new IdentityManagementError("PASSWORD_REJECTED", "The realm password policy refused this password");
    }
    if (!reset.ok) this.unavailable("set-activation-password", reset.status);

    // One PUT, so the e-mail is never cleared while the required actions still stand, or the
    // reverse, if the process dies between two calls.
    const remaining = (current.requiredActions ?? []).filter(
      (action) => action !== "UPDATE_PASSWORD" && action !== "VERIFY_EMAIL",
    );
    const update = await this.adminFetch(`users/${encodeURIComponent(subject)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...(options.revokeEmailLink ? { email: null } : {}),
        // HUB-IMPL-028 §2: membuka tautan yang dikirim ke alamat itu membuktikan alamat itu, sama
        // seperti VERIFY_EMAIL milik Keycloak membuktikannya pada jalur lama.
        emailVerified: options.markEmailVerified === true,
        requiredActions: remaining,
      }),
    });
    if (update.status === 404) throw new IdentityManagementError("STAFF_NOT_FOUND", "Staff identity was not found");
    if (!update.ok) this.unavailable("set-activation-password-finish", update.status);

    // Both writes have been accepted, so the password IS set. A read that fails here proves
    // nothing about them, and reporting it as an outage would tell the employee their password
    // was not saved when it was -- and nothing would let them in afterwards, since the link is
    // spent and Akun SQ now refuses a new one. So only an answer that actually contradicts the
    // writes is a failure; an unreachable Keycloak is not.
    let verified: ManagedStaffIdentity | null;
    try {
      verified = await this.inspect(subject);
    } catch {
      return { clearedEmail: options.revokeEmailLink ? current.email : null };
    }
    if (
      verified
      && (verified.emailVerified !== (options.markEmailVerified === true)
        || verified.requiredActions?.includes("UPDATE_PASSWORD")
        || verified.requiredActions?.includes("VERIFY_EMAIL")
        || (options.revokeEmailLink && verified.email !== ""))
    ) {
      this.unavailable("set-activation-password-verify", 502);
    }
    return { clearedEmail: options.revokeEmailLink ? current.email : null };
  }

  /**
   * HUB-IMPL-027: put back an e-mail that an activation cleared. Unverified, because nothing has
   * proved the address since; the employee verifies it from the account page.
   */
  async restoreEmail(subject: string, email: string): Promise<ManagedStaffIdentity> {
    const normalized = email.trim().toLowerCase();
    const response = await this.adminFetch(`users/${encodeURIComponent(subject)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: normalized, emailVerified: false }),
    });
    if (response.status === 404) throw new IdentityManagementError("STAFF_NOT_FOUND", "Staff identity was not found");
    if (response.status === 409) throw new IdentityManagementError("DUPLICATE_EMAIL", "Email already exists");
    if (!response.ok) this.unavailable("restore-email", response.status);
    const verified = await this.inspect(subject);
    if (!verified || verified.email.toLowerCase() !== normalized) this.unavailable("restore-email-verify", 502);
    return verified;
  }

  async changeOrganEmail(subject: string, email: string): Promise<ManagedStaffIdentity> {
    const normalized = email.trim().toLowerCase();
    const user = await this.rawUser(subject);
    if (user.attributes?.hcisEmployeeId?.[0]) {
      throw new IdentityManagementError("IDENTITY_ACTION_NOT_PENDING", "An employee's e-mail belongs to HCIS");
    }
    await this.assertUnique(normalized, normalized);
    const actions = [...new Set([...(user.requiredActions ?? []), "VERIFY_EMAIL"])];
    const response = await this.adminFetch(`users/${encodeURIComponent(subject)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: normalized, email: normalized, emailVerified: false, requiredActions: actions }),
    });
    if (response.status === 404) throw new IdentityManagementError("STAFF_NOT_FOUND", "Staff identity was not found");
    if (response.status === 409) throw new IdentityManagementError("DUPLICATE_EMAIL", "Email already exists");
    if (!response.ok) this.unavailable("change-organ-email", response.status);
    const verified = await this.inspect(subject);
    if (verified && verified.username.toLowerCase() === normalized && verified.email.toLowerCase() === normalized) return verified;
    // A realm that refuses username edits may keep the old username yet take the new e-mail: put
    // the account back as it was rather than leave its sign-in name and address apart.
    await this.adminFetch(`users/${encodeURIComponent(subject)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: user.username, email: user.email ?? "", emailVerified: user.emailVerified ?? false,
        requiredActions: user.requiredActions ?? [],
      }),
    }).catch(() => undefined);
    this.unavailable("change-organ-email-verify", 502);
  }

  async deleteOrganMember(subject: string): Promise<"deleted" | "absent"> {
    // Read again right before deleting: never an employee, never an account whose password is set.
    const check = await this.adminFetch(`users/${encodeURIComponent(subject)}`);
    if (check.status === 404) return "absent";
    if (!check.ok) this.unavailable("delete-organ-member-inspect", check.status);
    const user = (await check.json()) as KeycloakUserRepresentation;
    if (user.attributes?.hcisEmployeeId?.[0] || !user.requiredActions?.includes("UPDATE_PASSWORD")) {
      throw new IdentityManagementError("IDENTITY_ACTION_NOT_PENDING", "Only an organ account never activated can be deleted");
    }
    const response = await this.adminFetch(`users/${encodeURIComponent(subject)}`, { method: "DELETE" });
    if (response.status === 404) return "absent";
    if (!response.ok) this.unavailable("delete-organ-member", response.status);
    return "deleted";
  }

  async linkEmployee(subject: string, employeeId: string): Promise<ManagedStaffIdentity> {
    const user = await this.rawUser(subject);
    const response = await this.adminFetch(`users/${encodeURIComponent(subject)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      // Keycloak replaces the whole attribute map, so keep every existing attribute.
      body: JSON.stringify({ attributes: { ...(user.attributes ?? {}), hcisEmployeeId: [employeeId] } }),
    });
    if (response.status === 404) throw new IdentityManagementError("STAFF_NOT_FOUND", "Staff identity was not found");
    if (!response.ok) this.unavailable("link-employee", response.status);
    const verified = await this.inspect(subject);
    if (!verified || verified.employeeId !== employeeId) this.unavailable("link-employee-verify", 502);
    return verified;
  }

  private async rawUser(subject: string): Promise<KeycloakUserRepresentation> {
    const response = await this.adminFetch(`users/${encodeURIComponent(subject.trim())}`);
    if (response.status === 404) throw new IdentityManagementError("STAFF_NOT_FOUND", "Staff identity was not found");
    if (!response.ok) this.unavailable("inspect", response.status);
    return (await response.json()) as KeycloakUserRepresentation;
  }

  private async assertUnique(username: string, email: string): Promise<void> {
    const usernameMatches = await this.queryUsers({ username, exact: "true", max: "2" });
    if (usernameMatches.some((user) => user.username?.toLowerCase() === username.toLowerCase())) {
      throw new IdentityManagementError("DUPLICATE_USERNAME", "Username already exists");
    }
    const emailMatches = await this.queryUsers({ email, exact: "true", max: "2" });
    if (emailMatches.some((user) => user.email?.toLowerCase() === email.toLowerCase())) {
      throw new IdentityManagementError("DUPLICATE_EMAIL", "Email already exists");
    }
  }

  private async queryUsers(params: Record<string, string>): Promise<KeycloakUserRepresentation[]> {
    const response = await this.adminFetch(`users?${new URLSearchParams(params).toString()}`);
    if (!response.ok) this.unavailable("query", response.status);
    return (await response.json()) as KeycloakUserRepresentation[];
  }

  private toIdentity(user: KeycloakUserRepresentation): ManagedStaffIdentity {
    // HUB-IMPL-027: e-mail is the one field that may legitimately be absent. An activation through
    // HCIS's WhatsApp link clears it to revoke the e-mailed password link, and it stays empty until
    // the employee puts it back, verified, from the account page. Everything else is still required:
    // an identity without a username or a name is a Keycloak answer we do not understand.
    if (!user.id || !user.username || !user.firstName || !user.lastName || typeof user.enabled !== "boolean") {
      this.unavailable("incomplete-profile", 502);
    }
    return {
      issuer: this.issuer,
      subject: user.id,
      username: user.username,
      email: user.email ?? "",
      emailVerified: user.emailVerified === true,
      firstName: user.firstName,
      lastName: user.lastName,
      enabled: user.enabled,
      requiredActions: user.requiredActions ?? [],
      ...(user.attributes?.hcisEmployeeId?.[0] ? { employeeId: user.attributes.hcisEmployeeId[0] } : {}),
      ...(typeof user.totp === "boolean" ? { totp: user.totp } : {}),
    };
  }

  private async adminFetch(path: string, init: RequestInit = {}): Promise<Response> {
    const token = await this.getToken();
    return fetch(
      `${this.config.baseUrl.replace(/\/$/, "")}/admin/realms/${encodeURIComponent(this.config.realm)}/${path}`,
      {
        ...init,
        redirect: "error",
        signal: init.signal ?? AbortSignal.timeout(this.config.requestTimeoutMs ?? 10_000),
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
          ...(init.headers ?? {}),
        },
      },
    );
  }

  private async getToken(): Promise<string> {
    const now = Date.now();
    if (this.token && this.token.expiresAt > now + 10_000) return this.token.value;
    const form = new URLSearchParams({
      client_id: this.config.clientId,
      client_secret: this.config.clientSecret,
      grant_type: "client_credentials",
    });
    const response = await fetch(
      `${this.config.baseUrl.replace(/\/$/, "")}/realms/${encodeURIComponent(this.config.realm)}/protocol/openid-connect/token`,
      {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(this.config.requestTimeoutMs ?? 10_000),
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: form,
      },
    );
    if (!response.ok) this.unavailable("authentication", response.status);
    const body = (await response.json()) as TokenResponse;
    if (!body.access_token) this.unavailable("authentication-token", 502);
    const lifetime = typeof body.expires_in === "number" && body.expires_in > 0
      ? body.expires_in
      : 60;
    this.token = { value: body.access_token, expiresAt: now + lifetime * 1000 };
    return body.access_token;
  }

  private unavailable(operation: string, status: number): never {
    throw new IdentityManagementError(
      "IDENTITY_MANAGEMENT_UNAVAILABLE",
      `Identity management ${operation} failed (${status})`,
    );
  }
}
