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
  /**
   * HUB-IMPL-025 §4.2: the `sid` of the Akun SQ (SSO) session this application session was born
   * from. Null for rows written before SQ-GATE; §4.3 treats those as "needs checking".
   */
  oidcSid: string | null;
}

/**
 * ORGAN-IMPL-001 §1.2: a session is read only by the client that issued it. `acceptLegacy` lets
 * the SQ Hub configuration keep reading rows written before `client_id` existed.
 */
export interface HubSessionClient {
  clientId: string;
  acceptLegacy: boolean;
}

export interface HubAuthStore {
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
    /** HUB-IMPL-025 §4.2: the SSO session this login came from. */
    oidcSid?: string | null;
  }): Promise<HubSessionRecord>;
  getSession(tokenHash: string, idleSeconds: number, client?: HubSessionClient): Promise<HubSessionRecord | null>;
  /**
   * HUB-IMPL-025 §5: which account a browser's previous session belonged to, alive or not. The
   * gate check ends a session the moment the marker moves on, so by the time the silent check
   * comes back the row is already revoked — and the one-time notice still has to know whether
   * the account actually changed. Issuer and subject only: no name, no e-mail, no token.
   */
  peekSessionIdentity(tokenHash: string): Promise<{ issuer: string; subject: string } | null>;
  updateAccountRefreshToken(sessionId: string, ciphertext: string): Promise<void>;
  revokeSession(tokenHash: string, context: HubRequestContext, action?: string): Promise<void>;
  /**
   * HUB-IMPL-025 §4.6: ends **every** live session born from one SSO session, across all six
   * browser clients of this process — they all came from the same Akun SQ session, so one
   * back-channel logout ends all of them. Returns how many rows ended.
   */
  revokeSessionsOfOidcSid(sid: string): Promise<number>;
}

interface TransactionRow {
  state: string;
  codeVerifier: string;
  nonce: string;
  returnPath: "/" | "/account" | null;
  silent: boolean;
  replaceSessionTokenHash: string | null;
  expectedIssuer: string | null;
  expectedSubject: string | null;
  stepUpAcr: string | null;
  stepUpMaxAgeSeconds: number | null;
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
  oidcSid: string | null;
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
          silent,
          replace_session_token_hash,
          expected_identity_issuer,
          expected_identity_subject,
          step_up_acr,
          step_up_max_age_seconds,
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
        // HUB-IMPL-025 §4.1: without this column the silent flag would be lost across the
        // redirect and the callback could not tell a silent refusal from a failed sign-in.
        input.transaction.silent ?? false,
        input.transaction.replaceSessionTokenHash ?? null,
        input.transaction.expectedIssuer ?? null,
        input.transaction.expectedSubject ?? null,
        // ADR-0012 D4: the requirement has to survive the redirect, or the callback has nothing
        // to hold the realm's answer against.
        input.transaction.stepUp?.acr ?? null,
        input.transaction.stepUp?.maxAgeSeconds ?? null,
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
          silent,
          replace_session_token_hash AS "replaceSessionTokenHash",
          expected_identity_issuer AS "expectedIssuer",
          expected_identity_subject AS "expectedSubject",
          step_up_acr AS "stepUpAcr",
          step_up_max_age_seconds AS "stepUpMaxAgeSeconds",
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
        ...(row.silent ? { silent: true } : {}),
        ...(row.replaceSessionTokenHash
          ? { replaceSessionTokenHash: row.replaceSessionTokenHash }
          : {}),
        ...(row.expectedIssuer ? { expectedIssuer: row.expectedIssuer } : {}),
        ...(row.expectedSubject ? { expectedSubject: row.expectedSubject } : {}),
        ...(row.stepUpAcr !== null && row.stepUpMaxAgeSeconds !== null
          ? { stepUp: { acr: row.stepUpAcr, maxAgeSeconds: row.stepUpMaxAgeSeconds } }
          : {}),
      },
      expiresAt: row.expiresAt,
    };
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
    oidcSid?: string | null;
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
            stepped_up_at,
            oidc_sid
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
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
            stepped_up_at AS "steppedUpAt",
            oidc_sid AS "oidcSid"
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
          input.oidcSid ?? null,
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
        oidcSid: row.oidcSid ?? null,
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
          stepped_up_at AS "steppedUpAt",
          oidc_sid AS "oidcSid"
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
      oidcSid: row.oidcSid ?? null,
    };
  }

  async peekSessionIdentity(tokenHash: string): Promise<{ issuer: string; subject: string } | null> {
    const result = await this.pool.query<{ issuer: string; subject: string }>(
      `
        SELECT identity_issuer AS issuer, identity_subject AS subject
        FROM hub_sessions
        WHERE token_hash = $1
        LIMIT 1
      `,
      [tokenHash],
    );
    return result.rows[0] ?? null;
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

  /**
   * HUB-IMPL-025 §4.6: one SSO session, every application session born from it. The filter is on
   * `oidc_sid` alone and never on `client_id`: all six browser clients of this process share one
   * Akun SQ session, so a logout token for that session ends all of them at once.
   */
  async revokeSessionsOfOidcSid(sid: string): Promise<number> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query<{
        sessionId: string;
        identityIssuer: string;
        identitySubject: string;
        clientId: string | null;
      }>(
        `
          UPDATE hub_sessions
          SET revoked_at = now(),
              account_refresh_token_ciphertext = NULL
          WHERE oidc_sid = $1
            AND revoked_at IS NULL
          RETURNING
            id AS "sessionId",
            identity_issuer AS "identityIssuer",
            identity_subject AS "identitySubject",
            client_id AS "clientId"
        `,
        [sid],
      );

      for (const row of result.rows) {
        await client.query(
          `
            INSERT INTO platform_audit_events (
              id, actor_kind, actor_ref, action, target_type, target_ref, outcome, payload
            ) VALUES ($1, 'system', 'akun-sq', 'hub.auth.session.backchannel_logout', 'hub_session', $2, 'succeeded', $3::jsonb)
          `,
          [
            randomUUID(),
            row.sessionId,
            // The `sid` itself stays out of the audit payload: it is the SSO session identifier,
            // and the row it belongs to is already named by `target_ref`.
            JSON.stringify({ issuer: row.identityIssuer, clientId: row.clientId }),
          ],
        );
      }

      await client.query("COMMIT");
      return result.rowCount ?? 0;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async revokeSession(tokenHash: string, context: HubRequestContext, action = "hub.auth.logout"): Promise<void> {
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
            ) VALUES ($1, 'human', $2, $5, 'hub_session', $3, 'succeeded', $4::jsonb)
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
            action,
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
