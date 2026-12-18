import { z } from "zod";

const booleanString = z
  .enum(["true", "false"])
  .transform((value) => value === "true");
const optionalNonempty = <T extends z.ZodTypeAny>(schema: T) => z.preprocess(
  (value) => value === "" ? undefined : value,
  schema.optional(),
);

const foundationConfigSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3100),
  HOST: z.union([z.ipv4(), z.ipv6()]).default("0.0.0.0"),
  DATABASE_URL: z.string().min(1),
  HCIS_CANONICAL_URL: z.string().url(),
  KEYCLOAK_ISSUER: z.string().url(),
  MACHINE_TOKEN_AUDIENCE: z.string().min(1),
  ALLOWED_MACHINE_CLIENTS: z.string().min(1),
});

const serverConfigSchema = foundationConfigSchema.extend({
  SQ_HUB_OIDC_CLIENT_ID: z.string().trim().min(1),
  SQ_HUB_OIDC_CLIENT_SECRET: z.string().min(1),
  SQ_HUB_OIDC_REDIRECT_URI: z.string().url(),
  SQ_HUB_OIDC_POST_LOGOUT_REDIRECT_URI: z.string().url(),
  HUB_SESSION_IDLE_HOURS: z.coerce.number().positive().max(8).default(8),
  HUB_SESSION_MAX_HOURS: z.coerce.number().positive().max(12).default(12),
  HUB_OIDC_TRANSACTION_TTL_MINUTES: z.coerce.number().positive().max(15).default(10),
  HUB_COOKIE_SECURE: booleanString.prefault("true"),
  /**
   * HUB-IMPL-025 §3: the SQ-GATE marker cookie. Every application of one environment must use
   * the same name; two environments sharing a parent domain must not, or a browser with both
   * open would have each one's gate revoke the other's sessions without end.
   */
  HUB_GATE_COOKIE_NAME: z.string().trim().regex(/^[A-Za-z0-9_-]+$/).default("sq_gerbang"),
  KEYCLOAK_DIRECTORY_BASE_URL: z.string().url(),
  KEYCLOAK_DIRECTORY_REALM: z.string().trim().min(1).default("sq-staff-staging"),
  KEYCLOAK_DIRECTORY_CLIENT_ID: z.string().trim().min(1).default("sq-hub-directory-staging"),
  KEYCLOAK_DIRECTORY_CLIENT_SECRET: z.string().min(1),
  // Identity lifecycle uses a separate service principal. Leaving both values
  // unset keeps the routes disabled until the operational gates are met.
  KEYCLOAK_IDENTITY_MANAGEMENT_CLIENT_ID: optionalNonempty(z.string().trim().min(1)),
  KEYCLOAK_IDENTITY_MANAGEMENT_CLIENT_SECRET: optionalNonempty(z.string().min(1)),
  HCIS_STAFF_VERIFY_BASE_URL: optionalNonempty(z.string().url()),
  HCIS_STAFF_VERIFY_CLIENT_ID: optionalNonempty(z.string().trim().min(1)),
  HCIS_STAFF_VERIFY_CLIENT_SECRET: optionalNonempty(z.string().min(1)),
  // HUB-IMPL-023: machine client of the HCIS role-administration channel. Unset keeps the
  // Admin Center screen in its "not configured" state; H-0 still guards every route.
  // HCIS API base including any reverse-proxy prefix (e.g. https://hcis.example/api/).
  HCIS_ROLE_ADMIN_BASE_URL: optionalNonempty(z.string().url()),
  HCIS_ROLE_ADMIN_CLIENT_ID: optionalNonempty(z.string().trim().min(1)),
  HCIS_ROLE_ADMIN_CLIENT_SECRET: optionalNonempty(z.string().min(1)),
  // HUB-IMPL-024: machine clients that may ask for a staff activation invite (HCIS only). Kept apart
  // from ALLOWED_MACHINE_CLIENTS so a client that only reads access decisions cannot create identities.
  STAFF_ACTIVATION_ALLOWED_CLIENTS: optionalNonempty(z.string().trim().min(1)),
});

export interface FoundationConfig {
  port: number;
  host: string;
  databaseUrl: string;
  hcisCanonicalUrl: string;
  keycloakIssuer: string;
  machineTokenAudience: string;
  allowedMachineClients: ReadonlySet<string>;
}

export interface AppConfig extends FoundationConfig {
  hubOidcClientId: string;
  hubOidcClientSecret: string;
  hubOidcRedirectUri: string;
  hubOidcPostLogoutRedirectUri: string;
  hubSessionIdleHours: number;
  hubSessionMaxHours: number;
  hubOidcTransactionTtlMinutes: number;
  hubCookieSecure: boolean;
  /** HUB-IMPL-025 §3: the SQ-GATE marker cookie's name, one per environment. */
  hubGateCookieName: string;
  keycloakDirectoryBaseUrl: string;
  keycloakDirectoryRealm: string;
  keycloakDirectoryClientId: string;
  keycloakDirectoryClientSecret: string;
  keycloakIdentityManagementClientId?: string;
  keycloakIdentityManagementClientSecret?: string;
  hcisStaffVerifyBaseUrl?: string;
  hcisStaffVerifyClientId?: string;
  hcisStaffVerifyClientSecret?: string;
  hcisRoleAdminBaseUrl?: string;
  hcisRoleAdminClientId?: string;
  hcisRoleAdminClientSecret?: string;
  /** HUB-IMPL-024: empty means the invite route is not registered. */
  staffActivationAllowedClients: ReadonlySet<string>;
}

function foundationConfig(parsed: z.infer<typeof foundationConfigSchema>): FoundationConfig {
  const allowedMachineClients = new Set(
    parsed.ALLOWED_MACHINE_CLIENTS.split(",")
      .map((value) => value.trim())
      .filter(Boolean),
  );
  if (allowedMachineClients.size === 0) {
    throw new Error("ALLOWED_MACHINE_CLIENTS must contain at least one client id");
  }

  return {
    port: parsed.PORT,
    host: parsed.HOST,
    databaseUrl: parsed.DATABASE_URL,
    hcisCanonicalUrl: parsed.HCIS_CANONICAL_URL,
    keycloakIssuer: parsed.KEYCLOAK_ISSUER.replace(/\/$/, ""),
    machineTokenAudience: parsed.MACHINE_TOKEN_AUDIENCE,
    allowedMachineClients,
  };
}

export function loadFoundationConfig(env: NodeJS.ProcessEnv = process.env): FoundationConfig {
  return foundationConfig(foundationConfigSchema.parse(env));
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = serverConfigSchema.parse(env);
  if (parsed.HUB_SESSION_IDLE_HOURS > parsed.HUB_SESSION_MAX_HOURS) {
    throw new Error("HUB_SESSION_IDLE_HOURS cannot exceed HUB_SESSION_MAX_HOURS");
  }
  const managementConfigured = Boolean(
    parsed.KEYCLOAK_IDENTITY_MANAGEMENT_CLIENT_ID && parsed.KEYCLOAK_IDENTITY_MANAGEMENT_CLIENT_SECRET,
  );
  if (Boolean(parsed.KEYCLOAK_IDENTITY_MANAGEMENT_CLIENT_ID) !== Boolean(parsed.KEYCLOAK_IDENTITY_MANAGEMENT_CLIENT_SECRET)) {
    throw new Error("KEYCLOAK_IDENTITY_MANAGEMENT_CLIENT_ID and secret must be configured together");
  }
  if (
    managementConfigured &&
    parsed.KEYCLOAK_IDENTITY_MANAGEMENT_CLIENT_ID === parsed.KEYCLOAK_DIRECTORY_CLIENT_ID
  ) {
    throw new Error("Go 5C identity management must use a service principal distinct from the read-only directory client");
  }
  if (managementConfigured && (!parsed.HCIS_STAFF_VERIFY_BASE_URL || !parsed.HCIS_STAFF_VERIFY_CLIENT_ID || !parsed.HCIS_STAFF_VERIFY_CLIENT_SECRET)) {
    throw new Error("HCIS staff verification contract must be configured with identity management");
  }
  if (managementConfigured && parsed.HCIS_STAFF_VERIFY_CLIENT_ID === parsed.KEYCLOAK_IDENTITY_MANAGEMENT_CLIENT_ID) {
    throw new Error("HCIS verifier must use a distinct service identity");
  }

  const roleAdminSet = [parsed.HCIS_ROLE_ADMIN_BASE_URL, parsed.HCIS_ROLE_ADMIN_CLIENT_ID, parsed.HCIS_ROLE_ADMIN_CLIENT_SECRET];
  if (roleAdminSet.some(Boolean) && !roleAdminSet.every(Boolean)) {
    throw new Error("HCIS_ROLE_ADMIN_BASE_URL, CLIENT_ID and CLIENT_SECRET must be configured together");
  }
  if (
    parsed.HCIS_ROLE_ADMIN_CLIENT_ID &&
    [
      parsed.SQ_HUB_OIDC_CLIENT_ID,
      parsed.KEYCLOAK_DIRECTORY_CLIENT_ID,
      parsed.KEYCLOAK_IDENTITY_MANAGEMENT_CLIENT_ID,
      parsed.HCIS_STAFF_VERIFY_CLIENT_ID,
    ].includes(parsed.HCIS_ROLE_ADMIN_CLIENT_ID)
  ) {
    // HUB-IMPL-023 §1: the machine proof must come from its own client, never the one that
    // issues user sessions or one that can manage users.
    throw new Error("HCIS role administration must use its own machine client");
  }

  const staffActivationAllowedClients = new Set(
    (parsed.STAFF_ACTIVATION_ALLOWED_CLIENTS ?? "").split(",").map((value) => value.trim()).filter(Boolean),
  );
  if (staffActivationAllowedClients.size > 0) {
    // HUB-IMPL-024: exactly the HCIS machine client; a list would invite misconfiguration.
    if (staffActivationAllowedClients.size !== 1) {
      throw new Error("STAFF_ACTIVATION_ALLOWED_CLIENTS must name exactly one client (the HCIS machine client)");
    }
    if (!managementConfigured) {
      throw new Error("STAFF_ACTIVATION_ALLOWED_CLIENTS requires the identity management and HCIS verification configuration");
    }
    // HUB-IMPL-024: the invite caller is the HCIS machine client, never a client Hub itself uses.
    const reserved = [
      parsed.SQ_HUB_OIDC_CLIENT_ID,
      parsed.KEYCLOAK_DIRECTORY_CLIENT_ID,
      parsed.KEYCLOAK_IDENTITY_MANAGEMENT_CLIENT_ID,
      parsed.HCIS_STAFF_VERIFY_CLIENT_ID,
      parsed.HCIS_ROLE_ADMIN_CLIENT_ID,
    ].filter((value): value is string => Boolean(value));
    if (reserved.some((clientId) => staffActivationAllowedClients.has(clientId))) {
      throw new Error("STAFF_ACTIVATION_ALLOWED_CLIENTS must not name a client SQ Hub itself uses");
    }
  }

  return {
    ...foundationConfig(parsed),
    staffActivationAllowedClients,
    hubOidcClientId: parsed.SQ_HUB_OIDC_CLIENT_ID,
    hubOidcClientSecret: parsed.SQ_HUB_OIDC_CLIENT_SECRET,
    hubOidcRedirectUri: parsed.SQ_HUB_OIDC_REDIRECT_URI,
    hubOidcPostLogoutRedirectUri: parsed.SQ_HUB_OIDC_POST_LOGOUT_REDIRECT_URI,
    hubSessionIdleHours: parsed.HUB_SESSION_IDLE_HOURS,
    hubSessionMaxHours: parsed.HUB_SESSION_MAX_HOURS,
    hubOidcTransactionTtlMinutes: parsed.HUB_OIDC_TRANSACTION_TTL_MINUTES,
    hubCookieSecure: parsed.HUB_COOKIE_SECURE,
    hubGateCookieName: parsed.HUB_GATE_COOKIE_NAME,
    keycloakDirectoryBaseUrl: parsed.KEYCLOAK_DIRECTORY_BASE_URL.replace(/\/$/, ""),
    keycloakDirectoryRealm: parsed.KEYCLOAK_DIRECTORY_REALM,
    keycloakDirectoryClientId: parsed.KEYCLOAK_DIRECTORY_CLIENT_ID,
    keycloakDirectoryClientSecret: parsed.KEYCLOAK_DIRECTORY_CLIENT_SECRET,
    ...(managementConfigured ? {
      hcisStaffVerifyBaseUrl: parsed.HCIS_STAFF_VERIFY_BASE_URL!,
      hcisStaffVerifyClientId: parsed.HCIS_STAFF_VERIFY_CLIENT_ID!,
      hcisStaffVerifyClientSecret: parsed.HCIS_STAFF_VERIFY_CLIENT_SECRET!,
    } : {}),
    ...(parsed.HCIS_ROLE_ADMIN_BASE_URL && parsed.HCIS_ROLE_ADMIN_CLIENT_ID && parsed.HCIS_ROLE_ADMIN_CLIENT_SECRET
      ? {
          hcisRoleAdminBaseUrl: parsed.HCIS_ROLE_ADMIN_BASE_URL,
          hcisRoleAdminClientId: parsed.HCIS_ROLE_ADMIN_CLIENT_ID,
          hcisRoleAdminClientSecret: parsed.HCIS_ROLE_ADMIN_CLIENT_SECRET,
        }
      : {}),
    ...(managementConfigured
      ? {
          keycloakIdentityManagementClientId: parsed.KEYCLOAK_IDENTITY_MANAGEMENT_CLIENT_ID!,
          keycloakIdentityManagementClientSecret: parsed.KEYCLOAK_IDENTITY_MANAGEMENT_CLIENT_SECRET!,
        }
      : {}),
  };
}
