# HUB-IMPL-026 — Password set from HCIS's WhatsApp activation link

**Status:** ACCEPTED 2026-12-18 (owner: employees are not receiving the Akun SQ activation e-mail; HC needs a link it can send over WhatsApp instead).

**Related:** [HUB-IMPL-024](HUB-IMPL-024-hcis-staff-activation-invite.md), [HUB-IMPL-013](HUB-IMPL-013-go5c-staff-provisioning-offboarding.md), HCIS `docs/domain/account-activation.md` §AUTH-003-WA, ADR-0006 R-1.

## Purpose

HUB-IMPL-024 ends with Keycloak e-mailing the employee a link that sets their first password. When that e-mail does not arrive, the employee cannot sign in at all and HC has no way round it.

AUTH-003-WA gives HC a second route: HCIS issues its own single-use activation link, HC sends it over WhatsApp, and the employee sets a password on HCIS's `/activate` page. The password still belongs in Keycloak, and HCIS cannot put it there — ADR-0006 R-1 keeps `manage-users` on SQ Hub's identity-management client precisely so a leaked HCIS secret does not also open Akun SQ. This spec is the one call that bridges that gap.

## Contract

`POST /internal/v1/staff-activation/set-password`

- Caller: same machine-token rule as HUB-IMPL-024 — a client-credentials token whose client is listed in `STAFF_ACTIVATION_ALLOWED_CLIENTS`. A human token is refused.
- Body (strict):

```json
{
  "employeeNumber": "<exact NIP>",
  "identitySubject": "<Keycloak subject HCIS has mapped>",
  "password": "<12-128 characters>",
  "revokeEmailLink": true,
  "requestedBy": { "accountId": "<HCIS account uuid>" }
}
```

- Response `200`, `Cache-Control: no-store`: `{ "identity": { "issuer", "subject" }, "emailLinkRevoked": boolean }`.
- Refusals: `409 PASSWORD_ALREADY_SET`, `409 EMPLOYEE_IDENTITY_CONFLICT`, `404 STAFF_NOT_FOUND`, `503 IDENTITY_MANAGEMENT_UNAVAILABLE`, `400 INVALID_REQUEST`.

**Nothing from this body is logged** — not the body, not its field names, not zod issues. The invite route may log rejected-body issues; this one may not, because the body carries a password.

## Behaviour

1. **Match the identity.** The subject HCIS names must exist and its username must equal the NIP HCIS names. Without this check HCIS could name any subject and have a password set on it. SQ Hub does *not* call back into HCIS here: HCIS has already proved the person holds its own single-use token, and a second HCIS round trip would prove nothing further.
2. **Refuse unless a password is still pending.** `UPDATE_PASSWORD` must still be among the identity's required actions, the identity must be enabled, and it must carry an employee link. A missing `UPDATE_PASSWORD` means the e-mailed link was already used, and the answer `PASSWORD_ALREADY_SET` is how HCIS learns to retire its own link.
3. **Write the password** with `PUT users/{id}/reset-password`, `temporary: false`. Temporary would make Keycloak demand another password change at the next sign-in, which is the screen this link exists to avoid.
4. **Clear `UPDATE_PASSWORD` and `VERIFY_EMAIL`**, leaving every other required action alone, and set `emailVerified: false`. One `PUT`, so the identity is never left half-changed.
5. **If `revokeEmailLink`, clear the e-mail** in the same `PUT` (see below).
6. **Re-read and verify**; a Keycloak that did not apply the change is an error, not a success.
7. **Audit** `staff_identity.hcis_set_password` with the actor, the identity and whether the e-mailed link was revoked. Never the password.

## Why clearing the e-mail is the revocation

The owner's rule is that using one activation link must expire the other. For "e-mailed link used → HCIS link dead" that is a state check (step 2). The other direction has no equivalent in Keycloak 26.7.2, and the reason is worth recording so nobody looks for a tidier one:

- There is **no admin API that revokes an outstanding execute-actions token**.
- **Setting a password does not disarm it**, and neither does **removing the required actions**: `ExecuteActionsActionTokenHandler.handleToken` applies the action list carried *inside* the token (`rqac`) to the authentication session, without consulting the user's own required actions. A holder of a stale link could therefore still reach the password screen and set a new password.
- The one check that reads live user state is `AbstractActionTokenHandler.verifyEmail`, which compares the token's `eml` claim with the user's **current** e-mail, and `UserResource.executeActionsEmail` always stamps `eml` with the e-mail of the moment.

So changing the e-mail, and only that, makes an outstanding link fail with `INVALID_EMAIL`.

**It is asked for only when it is needed.** HCIS sets `revokeEmailLink` from its own record: true only while an invitation with `email_status = 'sent'` is younger than the Keycloak link's lifespan (12 hours). Past that the token has expired by itself and the identity keeps its e-mail.

## What a cleared e-mail costs, and who pays it back

The address always survives in HCIS (`employees.email`); only Keycloak's copy goes. While it is empty, for that one identity:

- e-mail sign-in and Keycloak's own password reset do not work (username — the NIP — still does). This is intended: an unverified contact should not be a credential-recovery channel.
- the Google account-recovery IdP, which matches by e-mail and is fail-closed, cannot match them.
- the duplicate-e-mail guard in `assertUnique` stops seeing them, so the address looks free to another identity until it is restored.

It is put back, unverified, by either route: the employee adds it from the Akun SQ account page, or "Kirim aktivasi" restores it — `provisionVerified` reads an **empty** e-mail as "restore", not as a conflicting one, so a re-invite after a WhatsApp activation no longer refuses with `EMPLOYEE_IDENTITY_CONFLICT`.

`toIdentity` was relaxed to allow a missing e-mail for the same reason. It is the one field that may legitimately be absent; a representation without a username or a name is still an answer SQ Hub refuses to understand.

## Operations

The `sq-staff` realm has `UPDATE_EMAIL` **disabled**, so the account page currently lets an employee change their e-mail with no verification step. Enabling `UPDATE_EMAIL` in the realm is what turns "add your e-mail from the account page" into a verified change. Until then, an e-mail added there is recorded as unverified and nothing treats it as proved.
