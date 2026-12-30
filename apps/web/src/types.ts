export interface WorkspaceUser {
  displayName: string;
  initials: string;
  contextLabel?: string;
  /** HUB-IMPL-021: organ of an effective Organ Yayasan membership. */
  organ?: Organ;
}

export interface WorkspaceApplication {
  key: string;
  name: string;
  description?: string;
  canonicalUrl: string;
}

export interface WorkspaceCapabilities {
  platformAdministration: boolean;
  /** HUB-IMPL-021: show Ringkasan Yayasan (effective Organ Yayasan membership). */
  governanceView?: boolean;
  /** ORGAN-IMPL-001 §1.3: the Portal Organ Yayasan, for members while it is live. */
  organPortalUrl?: string;
}

export interface WorkspaceSnapshot {
  user: WorkspaceUser;
  applications: WorkspaceApplication[];
  capabilities: WorkspaceCapabilities;
}

export interface AccountProfileField {
  name: string;
  label: string;
  required: boolean;
  readOnly: boolean;
  multivalued: boolean;
  values: string[];
  requiredAction: "UPDATE_EMAIL" | null;
}

export interface AccountCredential {
  id: string;
  label: string | null;
  createdAt: number | null;
}

export interface AccountCredentialType {
  type: string;
  category: string;
  label: string;
  helpText: string;
  canCreate: boolean;
  canUpdate: boolean;
  removeable: boolean;
  credentials: AccountCredential[];
}

export interface AccountSession {
  id: string;
  ipAddress: string | null;
  browser: string | null;
  startedAt: number | null;
  lastAccessAt: number | null;
  expiresAt: number | null;
  current: boolean;
  clients: string[];
}

export interface AccountDevice {
  id: string;
  device: string | null;
  os: string | null;
  osVersion: string | null;
  browser: string | null;
  ipAddress: string | null;
  lastAccessAt: number | null;
  current: boolean;
  mobile: boolean;
  sessions: AccountSession[];
}

export interface AccountIdentityApplication {
  clientId: string;
  name: string;
  description: string | null;
  effectiveUrl: string | null;
  inUse: boolean;
  userConsentRequired: boolean;
  offlineAccess: boolean;
  consent: null | {
    createdAt: number | null;
    lastUpdatedAt: number | null;
    scopes: Array<{ id: string; name: string; label: string }>;
  };
}

export interface AccountLinkedIdentity {
  connected: boolean;
  providerAlias: string;
  providerName: string;
  displayName: string;
  linkedUsername: string | null;
  social: boolean;
}

export interface AccountGroup {
  name: string;
  path: string;
}

export interface AccountSnapshot {
  profile: {
    displayName: string;
    username: string | null;
    email: string | null;
    emailVerified: boolean | null;
    fields: AccountProfileField[];
    supportedLocales: string[];
  };
  security: {
    totpConfigured: boolean | null;
    recoveryCodesConfigured: boolean | null;
  };
  /**
   * HUB-IMPL-027: WhatsApp and e-mail are verified separately. Null when SQ Hub cannot answer;
   * `pendingEmail` is the address an activation through WhatsApp set aside, waiting to be proved.
   */
  contacts?: { whatsappVerified: boolean; pendingEmail: string | null } | null;
  applications: WorkspaceApplication[];
  management: {
    available: boolean;
    reauthRequired: boolean;
    credentials: AccountCredentialType[];
    devices: AccountDevice[];
    applications: AccountIdentityApplication[];
    linkedAccounts: AccountLinkedIdentity[];
    availableAccountLinks: AccountLinkedIdentity[];
    groups: AccountGroup[];
  };
}

export interface AdminApplication {
  key: string;
  name: string;
  canonicalUrl: string;
  status: "active" | "inactive";
  /** HUB-IMPL-021 §2: path on the canonical origin; null when the app publishes no governance summary. */
  governanceSummaryPath?: string | null;
  governanceAudience?: string | null;
  governanceOrder?: number;
  /** ORGAN-IMPL-001 §4.2: where the portal sends a decision, under an audience of its own. */
  decisionPath?: string | null;
  decisionAudience?: string | null;
  /** ADR-0011 amendment 2026-11-16: `modul` (SQ Core module) or `luar` (application outside SQ Core); a label only. */
  kind?: "modul" | "luar";
  /** KIRIM-IMPL-003 K-2: the application gets a card in Kirim SQ and sends WhatsApp through it. */
  whatsappCapable?: boolean;
  /** Keycloak machine client (service account) the application calls SQ Hub with; required with WhatsApp. */
  machineClientId?: string | null;
  /** HUB-IMPL-030: diberikan otomatis kepada setiap pegawai aktif yang punya Akun SQ. */
  aksesDasar?: boolean;
  /** HUB-IMPL-030: dicabut otomatis saat status kepegawaian berakhir. */
  cabutSaatKeluar?: boolean;
}

export interface AdminStaff {
  subject: string;
  username: string;
  email: string | null;
  emailVerified: boolean;
  displayName: string;
  enabled: boolean;
  security: {
    // The browser treats anything other than a positively verified true as caution/not verified.
    // The server-side directory model retains the nullable/unknown distinction.
    totpConfigured: boolean;
    recoveryCodesConfigured: boolean;
  };
}

export interface AdminStaffAccess {
  application: AdminApplication;
  status: "active" | "revoked" | "none";
  reason: string | null;
  /** HUB-IMPL-030: `otomatis` berarti baris ini dibuat penyelaras akses dasar, bukan seseorang. */
  sumber?: "manual" | "otomatis" | null;
  grantedAt: string | null;
  revokedAt: string | null;
  updatedAt: string | null;
}

export interface AdminAuditRecord {
  id: string;
  actor: { kind: "human" | "service" | "system"; ref: string };
  action: string;
  targetType: string;
  outcome: "succeeded" | "failed" | "noop";
  payload: Record<string, unknown>;
  occurredAt: string;
}

/** HUB-IMPL-030 §6: saklar penyelaras akses dasar dan hasil putaran terakhirnya. */
export interface AksesDasarSetelan {
  mode: "mati" | "laporan" | "tulis";
  batasPencabutan: number;
  lanjutkanSampai: string | null;
  diperbaruiPada: string;
  diperbaruiOleh: string;
}

export interface AksesDasarPutaran {
  id: string;
  selesaiPada: string;
  mode: "mati" | "laporan" | "tulis";
  hasil: "selesai" | "tertahan" | "dilewati" | "gagal";
  sebab: string | null;
  diberi: number;
  dicabut: number;
  dilewati: number;
  akanDicabut: number;
  pegawaiAktif: number;
  rincian: Record<string, unknown>;
}

export interface AksesDasarPengingat {
  displayName: string;
  username: string;
  dicabutPada: string;
  aplikasi: string[];
}

export interface AksesDasarRingkasan {
  setelan: AksesDasarSetelan;
  putaran: AksesDasarPutaran[];
  pengingat: AksesDasarPengingat[];
  pengingatTersedia: boolean;
  /** Berapa akun gagal diperiksa di Keycloak; daftar pengingat belum tentu lengkap. */
  pengingatGagal?: number;
  pengingatTotal?: number;
}

export type Organ = "pembina" | "pengurus" | "pengawas";

export interface OrganMembershipView {
  id: string;
  /** Opaque mutation handle only; never displayed. */
  subject: string;
  displayName: string | null;
  username: string | null;
  email: string | null;
  enabled: boolean | null;
  organ: Organ;
  positionLabel: string | null;
  termStart: string;
  termEnd: string | null;
  status: "active" | "ended";
  reason: string;
  provisioningPath: "existing_staff" | "organ_identity";
  updatedAt: string;
  endedAt: string | null;
}

/** ORGAN-IMPL-002 §2: the state an administrator reads. */
export type OrganMemberState = "menunggu_aktivasi" | "tautan_kedaluwarsa" | "segera_habis" | "aktif" | "berakhir";

export interface OrganMemberView extends OrganMembershipView {
  state: OrganMemberState;
  daysLeft: number | null;
  activation: {
    pending: boolean;
    live: boolean;
    channel: "whatsapp" | "email" | null;
    expiresAt: string | null;
    /** ORGAN-IMPL-002 §2: what became of the last message on each channel. */
    delivery?: OrganActivationDelivery | null;
  } | null;
  /** The last four digits only; the number itself never reaches the page. */
  whatsapp: { hint: string; verified: boolean } | null;
}

export interface OrganMembershipOverview {
  members: OrganMemberView[];
  /** Portal Organ first and required, then the applications that publish a governance summary. */
  applications: Array<{ key: string; name: string; required: boolean }>;
  capabilities: { addNewIdentity: boolean; endNewIdentity: boolean };
}

/** ORGAN-IMPL-002 §3.2: who the e-mail and WhatsApp number belong to. */
export type OrganLookupResult =
  | { kind: "staff"; subject: string; person: { displayName: string; username: string; email: string | null; totpConfigured: boolean | null } }
  | { kind: "organ_account"; subject: string; person: { displayName: string; username: string; enabled: boolean; activated: boolean } }
  | { kind: "new" }
  | { kind: "blocked"; reason: "ALREADY_MEMBER" | "SELF" | "STAFF_DISABLED" | "AMBIGUOUS"; message: string; membershipId?: string };

export interface OrganOperationStep {
  step: string;
  target: string;
  status: "succeeded" | "noop" | "failed";
  message: string;
}

export interface OrganOperationResult {
  outcome: "succeeded" | "partial_failure" | "failed";
  membership: OrganMembershipView | null;
  steps: OrganOperationStep[];
  domainRoleReminders: Array<{ key: string; name: string }>;
}

export interface OrganMembershipDetail {
  membership: OrganMemberView;
  security: { totpConfigured: boolean | null };
  organAccess: "active" | "revoked" | "none";
  /** ORGAN-IMPL-002 §4: e-mail and WhatsApp may be changed (Path B, active). */
  contactsEditable?: boolean;
  /** ORGAN-IMPL-002 §6: deletion only for a membership never used. */
  deletion?: { allowed: boolean; reason: "ACTIVATED" | "USED" | "HISTORY" | "UNKNOWN" | null; path?: "existing_staff" | "organ_identity" };
  governanceApplications: Array<{
    key: string;
    name: string;
    access: "active" | "revoked" | "none";
    /** Last result Hub observed when this member opened Ringkasan Yayasan (status only, never the summary). */
    summary?: { outcome: "ready" | "forbidden" | "not_found" | "dropped" | "failed"; observedAt: string } | null;
  }>;
}

export interface OrganMembershipEndPreview {
  path: "existing_staff" | "organ_identity";
  membership: OrganMembershipView;
  domainRoleReminders: Array<{ key: string; name: string }>;
  offboarding: null | {
    activeApplications: Array<{ key: string; name: string }>;
    platformAdministrator: boolean;
    globalIdentityEnabled: boolean;
  };
}

// HUB-IMPL-021 §3 governance summary contract v1, as validated and forwarded by the Hub API.
export type GovernanceUnit = "orang" | "unit" | "item" | "persen" | "rupiah" | "hari";

export interface GovernanceTrend {
  points: Array<{ period: string; value: number | null }>;
  change?: { value: number; unit: GovernanceUnit | "poin"; direction: "up" | "down" | "flat"; good?: "up" | "down" };
}

export interface GovernanceMetric {
  key: string;
  label: string;
  value: number | null;
  unit?: GovernanceUnit;
  tone?: "normal" | "attention";
  headline?: boolean;
  trend?: GovernanceTrend;
}

interface GovernanceChartBase {
  key: string;
  title: string;
  unit: GovernanceUnit;
  dataAsOf: string;
}

export type GovernanceChart = GovernanceChartBase & (
  | { kind: "trend"; periods: string[]; series: Array<{ key: string; label: string; mark: "line" | "bar"; values: Array<number | null> }> }
  | { kind: "ranking"; items: Array<{ label: string; value: number }> }
  | { kind: "composition"; parts: Array<{ key: string; label: string }>; items: Array<{ label: string; values: number[] }> }
  | { kind: "stages"; items: Array<{ label: string; value: number }> }
  | { kind: "target"; items: Array<{ label: string; target: number; actual: number }> }
);

export interface GovernanceSummary {
  contractVersion: 1;
  applicationKey: string;
  title: string;
  dataAsOf: string;
  metrics: GovernanceMetric[];
  charts?: GovernanceChart[];
  attention?: Array<{ label: string; count: number; href: string }>;
  /** ORGAN-IMPL-001 §2 (v1.1): the viewer's own pending decisions. */
  decisions?: GovernanceDecision[];
  detailUrl: string;
}

export interface GovernanceDecision {
  label: string;
  count: number;
  oldestAgeDays: number;
  href: string;
}

export type GovernanceCard =
  | { applicationKey: string; state: "ready"; summary: GovernanceSummary }
  | { applicationKey: string; state: "failed"; name: string }
  /** ORGAN-IMPL-003: the application said no to this member (`refused`). */
  | { applicationKey: string; state: "withheld"; name: string; reason: "refused" };

export interface GovernanceSnapshot {
  membership: { organ: Organ; positionLabel?: string };
  cards: GovernanceCard[];
  generatedAt: string;
}

/** HUB-IMPL-023 H-1: one role as HCIS publishes it in its catalog; the Hub never keeps its own list. */
export interface HcisRoleCatalogEntry {
  roleId: string;
  roleKey: string;
  name: string;
  description: string | null;
  permissions: string[];
  allowedScopes: string[];
  mandateRequired: boolean;
  /** HCIS ORG-013-2. Absent from older HCIS releases, which only grant to employee accounts. */
  targetPrincipalTypes?: string[];
  endDateRequired?: boolean;
}

/** HUB-IMPL-023 H-1b: one person's HCIS account and role assignments, with no identity data from HCIS. */
export interface HcisAccountLookup {
  staff: { subject: string; displayName: string; username: string };
  account: {
    accountId: string;
    /** HCIS ORG-013-2: an organ account can hold only roles whose targetPrincipalTypes name it. */
    principalType?: "EMPLOYEE" | "FOUNDATION_BOARD";
    grantable: boolean;
    notGrantableReason: "account_inactive" | "employee_inactive" | null;
  };
  assignments: {
    pagination: { page: number; pageSize: number; total: number; pageCount: number };
    items: Array<{
      assignmentId: string;
      roleId: string;
      roleKey: string;
      roleName: string;
      scopeType: string;
      organizationalUnitId: string | null;
      organizationalUnitName: string | null;
      startsOn: string | null;
      endsOn: string | null;
      createdAt: string;
      revocableViaHub: boolean;
    }>;
  };
}

export interface PlatformAdministratorPerson {
  subject: string;
  displayName: string | null;
  username: string | null;
}

export interface PlatformAdministratorOverview {
  viewer: { subject: string };
  administrators: Array<{
    person: PlatformAdministratorPerson;
    status: "active" | "revoked";
    reason: string | null;
    grantedAt: string | null;
    revokedAt: string | null;
  }>;
  proposals: Array<{
    id: string;
    person: PlatformAdministratorPerson;
    proposedBy: PlatformAdministratorPerson;
    decidedBy: PlatformAdministratorPerson | null;
    reason: string;
    status: "pending" | "confirmed" | "cancelled" | "expired";
    createdAt: string;
    expiresAt: string;
    decidedAt: string | null;
  }>;
}

export interface PlatformAdministratorAuditEntry {
  id: string;
  action: string;
  outcome: "succeeded" | "failed" | "noop";
  occurredAt: string;
  reason: string | null;
  actor: PlatformAdministratorPerson | { ref: string };
  target: PlatformAdministratorPerson | null;
  proposedBy: PlatformAdministratorPerson | null;
}

export interface OrganActivationDelivery {
  whatsapp: {
    state: "antre" | "ditahan" | "diserahkan" | "terkirim" | "dibaca" | "gagal" | "dibatalkan" | "diganti";
    reason: string | null;
    at: string;
    heldUntil: string | null;
  } | null;
  email: {
    status: "sent" | "rejected" | "failed" | "handed_to_keycloak";
    reason: string | null;
    at: string;
    sentCopy: string | null;
  } | null;
}
