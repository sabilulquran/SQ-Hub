import { randomUUID } from "node:crypto";

import type { Pool } from "pg";

import type { HubOidcAuthorizationTransaction } from "./oidc-provider.js";

export interface HubRequestContext {
  ipAddress: string | null;
  userAgent: string | null;
}

export interface HubSessionIdentity {
  issuer: string;
  subject: string;
  displayName: string;
  username: string | null;
  email: string | null;
  emailVerified: boolean | null;
}

export interface HubSessionRecord extends HubSessionIdentity {
  sessionId: string;
  accountRefreshTokenCiphertext: string | null;
  createdAt: Date;
  expiresAt: Date;
  /**
   * ORGAN-IMPL-001 §4.2: when this session last proved TOTP as a Level of Authentication.
   * Null for every session that did not go through a step-up, which is all of them outside
   * the Portal Organ Yayasan.
   */
  steppedUpAt: Date | null;
}

/**
 * ORGAN-IMPL-001 §1.2: a session is read only by the client that issued it. `acceptLegacy` lets
 * the SQ Hub configuration keep reading rows written before `client_id` existed.
 */
export interface HubSessionClient {
  clientId: string;
  acceptLegacy: boolean;
}

/**
 * HUB-IMPL-025 §5.1: the note behind the "Akun berbeda" screen (`sso`, `sesi-lokal`) and the
 * continuation after signing the other account out of Akun SQ (`lanjut`). Never a token, never
 * the other account's `sub`, NIP or email.
 */
export interface HubAccountNote {
  kind: "sso" | "sesi-lokal" | "lanjut";
  requestedFingerprint: string;
  /** The account that was there instead: Keycloak's answer (`sso`) or the local session (`sesi-lokal`). */
  availableFingerprint: string | null;
  availableName: string | null;
  /** Masked (HUB-IMPL-025 §5.1), never the whole username. */
  availableUsernameMasked: string | null;
  returnPath: "/" | "/account";
  expiresAt: Date;
}

export interface HubAccountNoteStore {
  createAccountNote(input: { tokenHash: string; cookieName: string; note: HubAccountNote }): Promise<void>;
  /** Reads without consuming, for showing the screen. Expired notes are not returned. */
  readAccountNote(tokenHash: string, cookieName: string): Promise<HubAccountNote | null>;
  /** Single use: the note is gone after this, whatever the caller does next. */
  consumeAccountNote(tokenHash: string, cookieName: string): Promise<HubAccountNote | null>;
}

export interface HubAuthStore extends Partial<HubAccountNoteStore> {
  createTransaction(input: {
    tokenHash: string;
    transaction: HubOidcAuthorizationTransaction;
    expiresAt: Date;
  }): Promise<void>;
  consumeTransaction(tokenHash: string): Promise<{
    transaction: HubOidcAuthorizationTransaction;
    expiresAt: Date;
  } | null>;
  createSession(input: {
    tokenHash: string;
    identity: HubSessionIdentity;
    accountRefreshTokenCiphertext: string | null;
    replaceSessionTokenHash?: string | null;
    expiresAt: Date;
    context: HubRequestContext;
    /** ORGAN-IMPL-001 §1.2: the OIDC client that issued the session. */
    clientId?: string | null;
    /** ORGAN-IMPL-001 §4.2: set only when the login proved the step-up level. */
    steppedUpAt?: Date | null;
  }): Promise<HubSessionRecord>;
  getSession(tokenHash: string, idleSeconds: number, client?: HubSessionClient): Promise<HubSessionRecord | null>;
  updateAccountRefreshToken(sessionId: string, ciphertext: string): Promise<void>;
  revokeSession(tokenHash: string, context: HubRequestContext): Promise<void>;
}

interface TransactionRow {
  state: string;
  codeVerifier: string;
  nonce: string;
  returnPath: "/" | "/account" | null;
  replaceSessionTokenHash: string | null;
  expectedIssuer: string | null;
  expectedSubject: string | null;
  stepUpAcr: string | null;
  stepUpMaxAgeSeconds: number | null;
  expectedFingerprint: string | null;
  expiresAt: Date;
}

interface SessionRow {
  sessionId: string;
  identityIssuer: string;
  identitySubject: string;
  displayName: string;
  username: string | null;
  email: string | null;
  emailVerified: boolean | null;
  accountRefreshTokenCiphertext: string | null;
  createdAt: Date;
  expiresAt: Date;
  steppedUpAt: Date | null;
}

export class PgHubAuthRepository implements HubAuthStore {
  constructor(private readonly pool: Pool) {}

  async createTransaction(input: {
    tokenHash: string;
    transaction: HubOidcAuthorizationTransaction;
    expiresAt: Date;
  }): Promise<void> {
    await this.pool.query(
      `
        INSERT INTO hub_oidc_transactions (
          id,
          token_hash,
          state,
          code_verifier,
          nonce,
          return_path,
          replace_session_token_hash,
          expected_identity_issuer,
          expected_identity_subject,
          step_up_acr,
          step_up_max_age_seconds,
          expected_fingerprint,
          expires_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
      `,
      [
        randomUUID(),
        input.tokenHash,
        input.transaction.state,
        input.transaction.codeVerifier,
        input.transaction.nonce,
        input.transaction.returnPath ?? null,
        input.transaction.replaceSessionTokenHash ?? null,
        input.transaction.expectedIssuer ?? null,
        input.transaction.expectedSubject ?? null,
        // ADR-0012 D4: the requirement has to survive the redirect, or the callback has nothing
        // to hold the realm's answer against.
        input.transaction.stepUp?.acr ?? null,
        input.transaction.stepUp?.maxAgeSeconds ?? null,
        // HUB-IMPL-025 §4.2: like the step-up, it has to survive the redirect to be checked.
        input.transaction.expectedFingerprint ?? null,
        input.expiresAt,
      ],
    );
  }

  async consumeTransaction(tokenHash: string): Promise<{
    transaction: HubOidcAuthorizationTransaction;
    expiresAt: Date;
  } | null> {
    const result = await this.pool.query<TransactionRow>(
      `
        DELETE FROM hub_oidc_transactions
        WHERE token_hash = $1
        RETURNING
          state,
          code_verifier AS "codeVerifier",
          nonce,
          return_path AS "returnPath",
          replace_session_token_hash AS "replaceSessionTokenHash",
          expected_identity_issuer AS "expectedIssuer",
          expected_identity_subject AS "expectedSubject",
          step_up_acr AS "stepUpAcr",
          step_up_max_age_seconds AS "stepUpMaxAgeSeconds",
          expected_fingerprint AS "expectedFingerprint",
          expires_at AS "expiresAt"
      `,
      [tokenHash],
    );
    const row = result.rows[0];
    if (!row) return null;
    // Half a requirement is not "no requirement": reading it as one is the very fail-open this
    // pair of columns exists to close, so it stops here instead (CHECK in migration 0029).
    if ((row.stepUpAcr === null) !== (row.stepUpMaxAgeSeconds === null)) {
      throw new Error("OIDC transaction holds half a step-up requirement");
    }
    return {
      transaction: {
        state: row.state,
        codeVerifier: row.codeVerifier,
        nonce: row.nonce,
        ...(row.returnPath ? { returnPath: row.returnPath } : {}),
        ...(row.replaceSessionTokenHash
          ? { replaceSessionTokenHash: row.replaceSessionTokenHash }
          : {}),
        ...(row.expectedIssuer ? { expectedIssuer: row.expectedIssuer } : {}),
        ...(row.expectedSubject ? { expectedSubject: row.expectedSubject } : {}),
        ...(row.stepUpAcr !== null && row.stepUpMaxAgeSeconds !== null
          ? { stepUp: { acr: row.stepUpAcr, maxAgeSeconds: row.stepUpMaxAgeSeconds } }
          : {}),
        ...(row.expectedFingerprint ? { expectedFingerprint: row.expectedFingerprint } : {}),
      },
      expiresAt: row.expiresAt,
    };
  }

  async createAccountNote(input: { tokenHash: string; cookieName: string; note: HubAccountNote }): Promise<void> {
    await this.pool.query(`DELETE FROM hub_account_notes WHERE expires_at <= now()`);
    await this.pool.query(
      `
        INSERT INTO hub_account_notes (
          token_hash, cookie_name, kind, requested_fingerprint, available_fingerprint, available_name,
          available_username_masked, return_path, expires_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      `,
      [
        input.tokenHash,
        input.cookieName,
        input.note.kind,
        input.note.requestedFingerprint,
        input.note.availableFingerprint,
        input.note.availableName?.slice(0, 200) ?? null,
        input.note.availableUsernameMasked?.slice(0, 40) ?? null,
        input.note.returnPath,
        input.note.expiresAt,
      ],
    );
  }

  async readAccountNote(tokenHash: string, cookieName: string): Promise<HubAccountNote | null> {
    const result = await this.pool.query<AccountNoteRow>(
      `SELECT ${ACCOUNT_NOTE_COLUMNS} FROM hub_account_notes
        WHERE token_hash = $1 AND cookie_name = $2 AND expires_at > now()`,
      [tokenHash, cookieName],
    );
    return result.rows[0] ? accountNoteFromRow(result.rows[0]) : null;
  }

  async consumeAccountNote(tokenHash: string, cookieName: string): Promise<HubAccountNote | null> {
    const result = await this.pool.query<AccountNoteRow>(
      `DELETE FROM hub_account_notes WHERE token_hash = $1 AND cookie_name = $2
        RETURNING ${ACCOUNT_NOTE_COLUMNS}`,
      [tokenHash, cookieName],
    );
    const row = result.rows[0];
    if (!row || row.expiresAt.getTime() <= Date.now()) return null;
    return accountNoteFromRow(row);
  }

  async createSession(input: {
    tokenHash: string;
    identity: HubSessionIdentity;
    accountRefreshTokenCiphertext: string | null;
    replaceSessionTokenHash?: string | null;
    expiresAt: Date;
    context: HubRequestContext;
    clientId?: string | null;
    steppedUpAt?: Date | null;
  }): Promise<HubSessionRecord> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const sessionId = randomUUID();
      let replacedSession:
        | {
            sessionId: string;
            identityIssuer: string;
            identitySubject: string;
            expiresAt: Date;
          }
        | undefined;

      if (input.replaceSessionTokenHash) {
        const replacement = await client.query<{
          sessionId: string;
          identityIssuer: string;
          identitySubject: string;
          expiresAt: Date;
        }>(
          `
            UPDATE hub_sessions
            SET revoked_at = now(),
                account_refresh_token_ciphertext = NULL
            WHERE token_hash = $1
              AND identity_issuer = $2
              AND identity_subject = $3
              AND revoked_at IS NULL
              AND expires_at > now()
            RETURNING
              id AS "sessionId",
              identity_issuer AS "identityIssuer",
              identity_subject AS "identitySubject",
              expires_at AS "expiresAt"
          `,
          [
            input.replaceSessionTokenHash,
            input.identity.issuer,
            input.identity.subject,
          ],
        );
        replacedSession = replacement.rows[0];
        if (!replacedSession) {
          throw new Error("Hub session selected for replacement is no longer active or changed identity");
        }
      }

      const effectiveExpiresAt = replacedSession?.expiresAt ?? input.expiresAt;

      const result = await client.query<SessionRow>(
        `
          INSERT INTO hub_sessions (
            id,
            token_hash,
            identity_issuer,
            identity_subject,
            display_name,
            username,
            email,
            email_verified,
            account_refresh_token_ciphertext,
            expires_at,
            ip_address,
            user_agent,
            client_id,
            stepped_up_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
          RETURNING
            id AS "sessionId",
            identity_issuer AS "identityIssuer",
            identity_subject AS "identitySubject",
            display_name AS "displayName",
            username,
            email,
            email_verified AS "emailVerified",
            account_refresh_token_ciphertext AS "accountRefreshTokenCiphertext",
            created_at AS "createdAt",
            expires_at AS "expiresAt",
            stepped_up_at AS "steppedUpAt"
        `,
        [
          sessionId,
          input.tokenHash,
          input.identity.issuer,
          input.identity.subject,
          input.identity.displayName,
          input.identity.username,
          input.identity.email,
          input.identity.emailVerified,
          input.accountRefreshTokenCiphertext,
          effectiveExpiresAt,
          input.context.ipAddress,
          input.context.userAgent,
          input.clientId ?? null,
          input.steppedUpAt ?? null,
        ],
      );
      const row = result.rows[0];
      if (!row) throw new Error("hub session insert returned no row");

      await client.query(
        `
          INSERT INTO platform_audit_events (
            id, actor_kind, actor_ref, action, target_type, target_ref, outcome, payload
          ) VALUES ($1, 'human', $2, 'hub.auth.session.created', 'hub_session', $3, 'succeeded', $4::jsonb)
        `,
        [
          randomUUID(),
          input.identity.subject,
          sessionId,
          JSON.stringify({ issuer: input.identity.issuer }),
        ],
      );

      if (replacedSession) {
        await client.query(
          `
            INSERT INTO platform_audit_events (
              id, actor_kind, actor_ref, action, target_type, target_ref, outcome, payload
            ) VALUES ($1, 'human', $2, 'hub.auth.session.replaced', 'hub_session', $3, 'succeeded', $4::jsonb)
          `,
          [
            randomUUID(),
            replacedSession.identitySubject,
            replacedSession.sessionId,
            JSON.stringify({
              issuer: replacedSession.identityIssuer,
              replacementSessionId: sessionId,
            }),
          ],
        );
      }

      await client.query("COMMIT");

      return {
        sessionId: row.sessionId,
        issuer: row.identityIssuer,
        subject: row.identitySubject,
        displayName: row.displayName,
        username: row.username,
        email: row.email,
        emailVerified: row.emailVerified,
        accountRefreshTokenCiphertext: row.accountRefreshTokenCiphertext,
        createdAt: row.createdAt,
        expiresAt: row.expiresAt,
        steppedUpAt: row.steppedUpAt ?? null,
      };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async getSession(tokenHash: string, idleSeconds: number, client?: HubSessionClient): Promise<HubSessionRecord | null> {
    const result = await this.pool.query<SessionRow>(
      `
        SELECT
          id AS "sessionId",
          identity_issuer AS "identityIssuer",
          identity_subject AS "identitySubject",
          display_name AS "displayName",
          username,
          email,
          email_verified AS "emailVerified",
          account_refresh_token_ciphertext AS "accountRefreshTokenCiphertext",
          created_at AS "createdAt",
          expires_at AS "expiresAt",
          stepped_up_at AS "steppedUpAt"
        FROM hub_sessions
        WHERE token_hash = $1
          AND revoked_at IS NULL
          AND expires_at > now()
          AND last_seen_at > now() - ($2::double precision * interval '1 second')
          AND ($3::text IS NULL OR client_id = $3 OR ($4::boolean AND client_id IS NULL))
        LIMIT 1
      `,
      [tokenHash, idleSeconds, client?.clientId ?? null, client?.acceptLegacy ?? false],
    );
    const row = result.rows[0];
    if (!row) return null;

    await this.pool.query(
      `UPDATE hub_sessions SET last_seen_at = now() WHERE id = $1`,
      [row.sessionId],
    );

    return {
      sessionId: row.sessionId,
      issuer: row.identityIssuer,
      subject: row.identitySubject,
      displayName: row.displayName,
      username: row.username,
      email: row.email,
      emailVerified: row.emailVerified,
      accountRefreshTokenCiphertext: row.accountRefreshTokenCiphertext,
      createdAt: row.createdAt,
      expiresAt: row.expiresAt,
      steppedUpAt: row.steppedUpAt ?? null,
    };
  }

  async updateAccountRefreshToken(sessionId: string, ciphertext: string): Promise<void> {
    await this.pool.query(
      `
        UPDATE hub_sessions
        SET account_refresh_token_ciphertext = $2
        WHERE id = $1
          AND revoked_at IS NULL
      `,
      [sessionId, ciphertext],
    );
  }

  async revokeSession(tokenHash: string, context: HubRequestContext): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query<{
        sessionId: string;
        identityIssuer: string;
        identitySubject: string;
      }>(
        `
          UPDATE hub_sessions
          SET revoked_at = now(),
              account_refresh_token_ciphertext = NULL
          WHERE token_hash = $1
            AND revoked_at IS NULL
          RETURNING
            id AS "sessionId",
            identity_issuer AS "identityIssuer",
            identity_subject AS "identitySubject"
        `,
        [tokenHash],
      );
      const row = result.rows[0];
      if (row) {
        await client.query(
          `
            INSERT INTO platform_audit_events (
              id, actor_kind, actor_ref, action, target_type, target_ref, outcome, payload
            ) VALUES ($1, 'human', $2, 'hub.auth.logout', 'hub_session', $3, 'succeeded', $4::jsonb)
          `,
          [
            randomUUID(),
            row.identitySubject,
            row.sessionId,
            JSON.stringify({
              issuer: row.identityIssuer,
              ipAddress: context.ipAddress,
              userAgent: context.userAgent,
            }),
          ],
        );
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}

interface AccountNoteRow {
  kind: HubAccountNote["kind"];
  requestedFingerprint: string;
  availableFingerprint: string | null;
  availableName: string | null;
  availableUsernameMasked: string | null;
  returnPath: "/" | "/account";
  expiresAt: Date;
}

const ACCOUNT_NOTE_COLUMNS = `
  kind,
  requested_fingerprint AS "requestedFingerprint",
  available_fingerprint AS "availableFingerprint",
  available_name AS "availableName",
  available_username_masked AS "availableUsernameMasked",
  return_path AS "returnPath",
  expires_at AS "expiresAt"
`;

function accountNoteFromRow(row: AccountNoteRow): HubAccountNote {
  return {
    kind: row.kind,
    requestedFingerprint: row.requestedFingerprint,
    availableFingerprint: row.availableFingerprint,
    availableName: row.availableName,
    availableUsernameMasked: row.availableUsernameMasked,
    returnPath: row.returnPath,
    expiresAt: row.expiresAt,
  };
}
