# HUB-IMPL-012 — Akun SQ trusted device for TOTP

**Status:** ACCEPTED
**Product:** Akun SQ
**Area:** Staff MFA UX / Keycloak authenticator
**Depends on:** ADR-0003, `HUB-IMPL-010`, `HUB-IMPL-011`, `docs/security/staff-authentication-policy.md`, `docs/security/security-baseline.md`

## Outcome

Allow a user who has successfully completed local TOTP to trust that browser for at most 30 days. Normal first-factor and Keycloak session behavior remains authoritative. This capability changes neither who is required to enroll TOTP nor any application/domain authorization.

## Behavior

- The OTP page offers **Percayai perangkat ini selama 30 hari**.
- Unchecked or invalid OTP never creates trusted state.
- Checked state is persisted only after valid TOTP.
- A valid proof skips only the TOTP execution on the same browser and user.
- Missing, expired, tampered, replayed, wrong-user, wrong-realm, or credential-stale proof requires TOTP. A proof replaced by rotation counts as replayed once its grace window (below) has passed.
- Password or TOTP credential replacement changes the credential fingerprint and invalidates every prior proof.
- Disabled/deleted users cannot pass the authenticator through trusted state.
- The provider is used in the bound browser flow and, when present, the Google post-broker flow so Google remains a first factor rather than an MFA bypass.

## Security model

- Cookie name: `SQ_TRUSTED_DEVICE`.
- Cookie scope: exact realm path; no wildcard domain.
- Attributes: `HttpOnly`, `Secure`, `SameSite=Lax`, maximum age 2,592,000 seconds.
- Payload contains version, expiry, random nonce, opaque user/realm digest, and password+OTP credential fingerprint. It contains no password, OTP secret/value, Keycloak access/refresh/ID token, or Google token.
- The payload is authenticated with HMAC-SHA-256 using a runtime-only random key of at least 256 bits.
- The server retains only a SHA-256 nonce digest plus expiry, credential fingerprint, and the moment the record stops being accepted, in an internal multi-valued user attribute. A proof is rotated after every accepted use. The replaced copy keeps working for a rotation grace of 120 seconds and fails closed after that. A request accepted through that window issues nothing: no further cookie and no further record, so repeated stale copies cannot grow the device list. The grace exists because one sign-in can reach the authenticator more than once - a reload, a retried step, or two applications authenticating at the same moment - and without the grace that second request would silently end a 30-day trust. A record inside its grace window is not a device: it is not counted against the device limit and it is never dropped to make room for one. Its window is cut short of the proof's own expiry, so a proof rotated in its last two minutes still leaves a grace behind - except in its final second, where there is no room left for a window and the copy would be expired anyway, so a full account normally keeps the same grace as any other - only a burst of more than ten rotations inside one window can push a grace record out. The record stops being accepted when the window closes and is removed the next time the account authenticates, not by a timer.
- At most ten trusted devices are retained per user; expired/stale records are pruned during use. When the limit is passed, the record dropped is the one whose expiry is nearest. A rotation refreshes expiry, so that is the device least recently used, not the one trusted longest ago: a device trusted 29 days ago and used daily keeps its place, one trusted three days ago and never seen since goes first. Position in the list carries no meaning: the records come from a multi-valued Keycloak user attribute, whose order the server does not define. Records inside their rotation grace are not counted against that limit, and a separate ceiling of ten grace records bounds the stored attribute so a burst of rotations cannot grow it without end. An account therefore holds at most twenty records.
- The signing key is never committed. Missing/invalid runtime key makes the provider require TOTP and never issue trust.

## Deployment boundary

The repository builds an internally maintained provider into the pinned Keycloak image and includes an idempotent flow reconciliation. Provider image deployment, secret injection, realm-flow mutation, and production acceptance are separate owner-authorized operations. This task performs no production mutation.

## Acceptance

Automated tests prove unchecked/invalid OTP cannot issue, valid checked OTP can issue, same user/browser proof validates and rotates, a second request inside the rotation grace keeps the trust while a copy replayed after the grace fails, records written before the grace window still validate, a full account drops its least recently used device when Keycloak returns the records in an order that is not the order they were issued in, still keeps the rotation grace of the device signing in - including a proof rotated in its last minutes - and stops at the grace ceiling under a burst of rotations in one window, another browser does not, expiration/tampering/replay fail, credential replacement invalidates, and user/realm mismatch fails. Image build must compile/test the provider and Keycloak must discover its factory. Flow reconciliation must replace the built-in OTP execution in a copied non-built-in browser flow and in the Google post-broker flow when configured.

## Revisions

### Rev 2 - 13 November 2026: rotation grace

Production evidence: between 17 October and 13 November 2026 the `sq.internal.trusted-device.v1` attribute of three
staff accounts accumulated 15 records in total (8 on one account, 3 of them on 13 November alone). A proof that is
used and rotated leaves the record count unchanged, so each extra record marks a trust that was granted and then
lost without the person removing it. Diagnostic logging added the same day confirmed the mechanism itself works: a
presented proof validated with `decision=TRUSTED` and skipped the code step.

The remaining loss path in the design is single use. Any second request carrying the pre-rotation copy - a reload, a
retried step, two applications authenticating at once - was refused, the cookie was deleted, and the person had to
tick the box again. Rev 2 keeps rotation and keeps replay failing closed, but gives the replaced copy a 120-second
grace. The window is bound to the same user, realm, and credential fingerprint as the proof it replaces, so it
widens nothing else. `DRAFT` assumption: 120 seconds, chosen to cover a redirect chain and a retry without leaving a
usable copy around; it needs no owner decision and can be shortened if a shorter window proves enough.

### Rev 3 - 11 December 2026: a full account lost trust it should have kept

Production evidence: on 9 December at 14:16:33 the authenticator logged
`proof=present records=10 decision=NO_SERVER_RECORD` - a proof that passed signature, expiry,
subject and credential checks, whose server record had been removed. On 11 December the owner's
account still held exactly ten records, the limit, and reading them straight from `user_attribute`
showed the stored order is not the order they were issued in (11-18, 12-03, 12-04, 12-03, 12-09,
11-13, 12-11, 12-03, 12-09, 12-03). That reading is from two days after the refusal and includes
records issued since, so it establishes the order is arbitrary and the account sits at the limit;
it is not a record of the exact ten present on 9 December.

Two faults in `cap` can each produce that refusal at ten records, and both are fixed here.

1. `cap` took `records.get(0)` once no record was inside its rotation grace, which Rev 2 described
   as "the oldest record goes". It is not: a multi-valued Keycloak user attribute has no defined
   order, so the element at the front is arbitrary and can belong to the device that is about to
   sign in. Rev 3 picks the record with the nearest expiry instead, which is the oldest because
   every record expires a fixed thirty days after it was issued.
2. Rev 2's grace never existed on a full account. Validating a proof there prunes to ten, removes
   the consumed record, adds the grace record, and issues the new one - eleven records - and the
   old rule dropped a grace record first, which at that moment is the one just created. Rev 3 stops
   counting grace records as devices, so the limit of ten applies to devices only. A separate
   ceiling of ten grace records keeps the stored attribute bounded, and the device the cap drops
   is now ranked by its expiry while a grace record is ranked by the end of its window, which are
   the two different things "soonest" means for the two kinds.

The limit on trusted devices is still ten.

Both faults were reproduced as unit tests that fail against the previous `cap` and pass against
this one. This revision is a provider change only. It needs the jar rebuilt into the pinned Keycloak image
and deployed, which stays the separate owner-authorized operation described under Deployment
boundary.

Still open, not changed here: an account reaches the limit because every re-grant on a browser
that silently lost its trust adds a record while the browser's previous record lingers until it
expires. The provider cannot tell two browsers apart, so making a re-grant replace the same
browser's earlier record needs a stable device identifier and its own decision (`DRAFT`).

## Non-goals

- changing the set of privileged roles or MFA enrollment policy;
- remembered password, permanent login, IP-only trust, or browser local/session storage;
- custom OAuth/OIDC, Google brokerage, recovery, Application Access, HCIS role mapping, or Platform Administrator behavior;
- arbitrary third-party Keycloak plugins.
