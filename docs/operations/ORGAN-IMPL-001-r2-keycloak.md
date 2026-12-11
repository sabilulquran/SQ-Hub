# ORGAN-IMPL-001 R2 — Keycloak and configuration for deciding in the Portal Organ Yayasan

**Status:** §2 APPLIED to the realm on 2026-11-18 and still in place. **§1 as applied on 2026-11-18 was wrong. Its sub-flow has been taken out of the browser flow, but `acr.loa.map` is still on `sq-organ`, so the rollback is not finished** - see §1. §3 to §6 not started: both flags are off, so nothing has changed for anyone. Each step follows the SQ Core release rules (dry run first, report afterwards, never at 19 UTC).

**Scope:** realm `sq-staff`, the existing client `sq-organ`, a new audience-only client for decisions, and the realm's Level of Authentication. R1 (`ORGAN-IMPL-001-keycloak.md`) is a prerequisite and is already live.

**Specification:** ORGAN-IMPL-001 §4.2, ADR-0012 D4; HCIS ORG-015 (`docs/domain/organ-decision-route.md`).

## 0. What has to be true before anything is switched on

| Condition | Why |
| --- | --- |
| The realm issues `acr = "2"` for TOTP, and that value survives token exchange | The whole separation rests on it (D4). The probe in §4 is what proves it; until it passes, R2 stays off |
| HCIS runs a release with ORG-015 | Without it the decision routes answer 404 and the portal has nothing to call |
| The leave workflow rollout is `STRUCTURE` | While it is `LEGACY` no approval step falls to an organ account, so the list is empty by construction (ORG-013) |

The third is not a blocker for switching R2 on: an empty list is correct and harmless. It is a blocker for seeing anything happen.

## 1. Level of Authentication in the realm — WRONG AS APPLIED, SUB-FLOW REMOVED, ROLLBACK UNFINISHED

`organ-r2-keycloak.sh stepup` in `sq-core-ops` does this, and `stepup-off` undoes it. Since
sq-core-ops#122, `stepup` refuses to run against a flow that has no Level of Authentication below
level 2 - which is exactly the state that made the 18 November application wrong. Read **What was
wrong** below before running it again.

What the realm looked like before it ran told us the original plan would not work. The bound browser
flow is `akun-sq-browser-trusted-device`, and its conditional 2FA sub-flow holds `OTP Form`, `WebAuthn`
and `Recovery Authentication Code Form` all **DISABLED**; the only enabled second factor is
`sq-trusted-device-otp` (HUB-IMPL-012). So there was no OTP step to give a Level of Authentication to,
and the one step that existed is precisely the one that must never reach level 2 — a remembered device
is not a fresh proof. `acr.loa.map` was unset on both the realm and `sq-organ`.

What was put in place on 18 November was a conditional sub-flow of its own, **inside** the flow's `forms` sub-flow. It is the wrong shape, it is no longer in the realm, and it is written out here only because the rest of this section explains why:

```
akun-sq-browser-trusted-device forms
  Username Password Form                  REQUIRED      priority 0
  … Browser - Conditional 2FA             CONDITIONAL   priority 10   (unchanged)
  organ-stepup-loa2                       CONDITIONAL   priority 1000 (new)
    Condition - Level of Authentication   REQUIRED      level 2, max age 900s
    OTP Form                              REQUIRED
```

Inside `forms`, never beside the top level's alternatives. Keycloak throws away every ALTERNATIVE on a
level that also holds a REQUIRED or an enabled CONDITIONAL — `DefaultAuthenticationFlow` in
`keycloak-services-26.7.2.jar` carries the literal *"REQUIRED and ALTERNATIVE elements at same level!
Those alternative executions will be ignored"* followed by a `clear()`. A conditional at the top level
would therefore, the moment it fired, drop Cookie, the identity-provider redirector and `forms` itself,
and the step-up would reach an OTP form with nobody signed in. The `forms` level holds no alternative.

Two details that cost a run each, and are worth keeping:

- The `forms` sub-flow's alias carries the bound flow's name and so contains spaces. kcadm does not
  encode the path (`Illegal character in path at index 95`), so the script encodes it itself.
- A new execution is created with priority 0, tying with the username-password form, and two executions
  tied at 0 order arbitrarily. `lower-priority` then swaps 0 with 0 and does nothing. The requirement
  and an explicit priority go in one `PUT …/executions`.

900 seconds matches `STEP_UP_MAX_AGE_SECONDS` in `organ-decisions/service.ts`: the realm and the portal
have to agree on how long a proof stays fresh.

`acr.loa.map` was set to `{"1":1,"2":2}` on the client `sq-organ` **only**, not on the realm, so no
other application's `acr` claim changed. `sq-hub` has neither the map nor the decision scope. That
attribute is **still there today**: see Where the realm stands.

A trusted device (HUB-IMPL-012) and a recovery code must **not** reach level 2 (`DRAFT`, T-3). That
structure made it so by construction — the step-up sub-flow contained `auth-otp-form` and nothing
else — but it is still to be confirmed with a real sign-in, in §4.

### What was wrong

That structure asked everyone who signs in with a password to any application for a TOTP code, not
only members of the Portal Organ. `ConditionalLoaAuthenticator.matchCondition()` returns `true` outright while
the authentication in progress has no level yet:

```java
int currentAuthenticationLoa = acrStore.getLevelOfAuthenticationFromCurrentAuthentication();
...
if (currentAuthenticationLoa < Constants.MINIMUM_LOA) { return true; }
```

`NO_LOA` is `-1` and `MINIMUM_LOA` is `0`, so a fresh sign-in from `hcis`, `kirim-sq`, `kerja-sq`,
`sekretariat-sq` — none of which sends `acr_values` — satisfies the level 2 condition and runs its
`auth-otp-form`. That is a different execution from `sq-trusted-device-otp`, so a remembered device
cannot skip it: the person is asked for a code on every sign-in, which is the complaint the owner
raised about trusted devices not lasting. Keycloak's own step-up example wraps the username and
password form in a level 1 condition first; this flow had only the level 2 one.

The checks in the table below could not see it. The authorization endpoint returns the password
form either way; the step-up only appears after the password is submitted, which no check did.

Production evidence, and what remains of it. A session created on 2026-12-11 at 07:50:45 WIB from
client `hcis` carried the user-session note `loa-map={"2":1796950245}`, and 1796950245 is that same
second. The user-session note is written in one place in Keycloak 26.7.2,
`ConditionalLoaAuthenticator.onTopFlowSuccess`, which copies the authentication-session map that
`AcrStore.setLevelAuthenticated` built when the level 2 sub-flow succeeded. `CookieAuthenticator`
sets the level for the request alone and copies any map it finds with its timestamps unchanged, so
a copied map could not carry that second. A level 2 condition therefore
ran and succeeded in an ordinary `hcis` sign-in.

That reading cannot be taken again: the condition is gone, the owner has signed in since, and this
deployment keeps sessions where a re-read is no longer possible. No artefact of it was kept. What
is left is this paragraph.

The second strand comes from Keycloak's own `runtime.log` on the host, not from the realm's event
store — `sq-staff` has events off and its event store holds one row in its whole history. In that
log, OTP form failures (`LOGIN_ERROR` with `invalid_user_credentials` and a
`selected_credential_id`) ran at 2 before 18 November and 9 on or after, on `sekretariat-sq`,
`hcis`, `kerja-sq` and `kirim-sq`. With events off there is no second source for it.

### Where the realm stands

Checked on 2026-12-11, first through kcadm at 08:44 WIB and then straight against the Keycloak
database: `sq-staff` has **no** `conditional-level-of-authentication` execution in any flow, and no
`organ-stepup-loa2` sub-flow. The bound browser flow is still `akun-sq-browser-trusted-device`, its
built-in `OTP Form`, `WebAuthn` and recovery code form are still DISABLED, and
`sq-trusted-device-otp` is still the only enabled second factor. Ordinary sign-ins no longer carry
the extra code step, and the owner confirms no code is asked for after signing in again.

**The rollback is not finished.** `client_attributes` still holds `acr.loa.map = {"1":1,"2":2}` on
`sq-organ`. `stepup-off` removes that attribute together with the sub-flow, so whatever took §1 out
was not `stepup-off`; the sub-flow was unpicked another way. Until the attribute goes, a remnant of
the wrong change is in production. It is inert while R2's flags are off — `sq-organ` is the only
client carrying it and nothing downstream reads `acr` yet — but it must be cleared before anything
in R2 is switched on. Running `organ-r2-keycloak.sh stepup-off` again does it, and is safe with the
sub-flow already gone.

The sub-flow went some time between 07:50:45 and 08:44 that morning. Nothing records by whom: realm
events are off for `sq-staff` (`eventsEnabled=false`, admin events too), `stepup-off` writes no
backup of its own — only `stepup` does — and the newest file in `/data/local/mi8vps/backups/` is
from 18 November. That gap is a reason to turn realm events on for `sq-staff`, as the other realms
already have them.

### Who it reached

Counted in the realm database on 11 December: `sq-staff` holds 18 enabled users, 14 of them service
accounts. Three accounts hold a password credential, and the same three hold an OTP credential. All three OTP credentials were created before the fault began - on 7
September, 18 October and 30 October - and no account is sitting on a pending `CONFIGURE_TOTP`
action, so nobody was pushed into enrolling and nobody was shut out. The fault was real and ran for three weeks, but at most three people met it.

### The structure R2 needs before §1 is applied again

The first factor has to carry a level, so that the level 2 condition has something to compare
against:

```
akun-sq-browser-trusted-device forms
  organ-loa1                              CONDITIONAL
    Condition - Level of Authentication   REQUIRED      level 1, max age = SSO session max
    Username Password Form                REQUIRED
  … Browser - Conditional 2FA             CONDITIONAL                 (unchanged)
  organ-stepup-loa2                       CONDITIONAL
    Condition - Level of Authentication   REQUIRED      level 2, max age 900s
    OTP Form                              REQUIRED
```

Two things still have to be settled before that is applied (`DRAFT`): which level
`sq-trusted-device-otp` reaches - it must stay 1, never 2, or a remembered device becomes a way
past the step-up - and that `acr.loa.map` stays on `sq-organ` alone. Neither can be confirmed from
configuration; both need a real sign-in, which is why §4's probes come first.

### What was checked after it was applied

| Check | Result |
| --- | --- |
| `sq-organ` authorization endpoint with PKCE, no `acr_values` | `200`, the ordinary username and password form |
| the same with `acr_values=2` | `200`, the ordinary username and password form (the OTP step comes after it) |
| Keycloak `runtime.log` | no "REQUIRED and ALTERNATIVE elements at same level" warning |
| `stepup` run twice more | no change, and the sub-flow stays the last step of `forms` |

None of these reaches the step that was wrong. A check that would have: sign in to an application
that is not `sq-organ` and confirm no code is asked for on a device that is already trusted.

Rollback of the 18 November shape is `organ-r2-keycloak.sh stepup-off`, which removes both the
sub-flow and `acr.loa.map`. The backup each `stepup` run writes to
`/data/local/mi8vps/backups/organ-r2-flow-<stamp>.json` is the flow as it was; `stepup-off` writes
none.

For the corrected structure the rollback is **not** complete: no script creates or removes the
level 1 sub-flow, and `stepup-off` will leave it behind. A stranded level 1 condition is not inert
— it sets level 1 and writes a `loa-map` note on every sign-in from every client. Whoever builds
it has to be ready to take it out by hand, or it needs a script first.

## 2. The decision audience client — APPLIED 2026-11-18

Create an OpenID Connect client `hcis-organ-decision`:

- Client authentication On, but **no flow enabled**: Standard flow Off, Direct access grants Off, Implicit Off, Service accounts Off. It exists only so there is an audience to name, and must never be a way in.
- No redirect URI, no web origin.

Then, in the realm's client scopes, create an **optional** scope `sq-organ-decision-hcis`:

- Protocol mapper of type Audience, included client audience `hcis-organ-decision`, add to access token On.
- Assign it to `sq-organ` as **Optional**, never Default.

The scope must not be assigned to `sq-hub`. SQ Hub never decides (ADR-0012 D4).

`organ-r2-keycloak.sh audience` does this. After it ran, `hcis-organ-decision` reports
`standardFlowEnabled`, `serviceAccountsEnabled` and `directAccessGrantsEnabled` all false with no
redirect URI, and `sq-organ`'s optional scopes are `sq-governance-aset-sq`, `sq-governance-hcis`,
`sq-governance-karir-sq`, `sq-organ-decision-hcis`. `sq-hub` does not have the decision scope.

## 3. Configuration

HCIS production env (ORG-015-1):

```text
GOVERNANCE_DECISIONS_ENABLED=true
GOVERNANCE_DECISION_AUDIENCE=hcis-organ-decision
GOVERNANCE_DECISION_ALLOWED_CLIENTS=sq-organ
```

SQ Hub production env:

```text
PORTAL_ORGAN_DECISIONS_ENABLED=true
```

Registry, in Admin Center (or the registry SQL used for the Karir card): set application `hcis` `decision_path` to `/governance/decisions` and `decision_audience` to `hcis-organ-decision`. The registry refuses a decision audience equal to that application's governance summary audience.

## 4. Probes before switching on

| Probe | Expected |
| --- | --- |
| Exchange from a member's `sq-organ` token to `hcis-organ-decision` with scope `sq-organ-decision-hcis` | `200`; the decoded token has `azp = sq-organ`, `aud` contains `hcis-organ-decision`, **and `acr` is `"2"`** |
| The same exchange without the scope | `aud` without the decision audience |
| The decision token presented to `GET /governance/summary` | `403 FORBIDDEN_AUDIENCE` |
| A summary token presented to `GET /governance/decisions` | `403 FORBIDDEN_AUDIENCE` |
| The same decision token presented twice to `GET /governance/decisions` | first `200`, second `409 DECISION_TOKEN_SPENT` |
| A token minted 61 seconds earlier | `401 TOKEN_TOO_OLD` |
| Sign in with a trusted device, then exchange | `acr` is not `"2"`, and the decision route answers `403 STEP_UP_REQUIRED` |
| `https://organ…/api/organ/decisions` with a session that has not stepped up | `403` with `step_up_required` and the step-up path |

The `acr` probe is the one ADR-0012 D4 made R2 wait for. If it fails, stop: leave both flags off and report. Nothing else in this file is worth applying without it.

## 5. Order

1. Realm: Level of Authentication (§1) **in the corrected structure**, then the trusted-device check. The 18 November shape must not be applied again; sq-core-ops#122 makes `stepup` refuse it.
2. Client and scope (§2).
3. HCIS release with ORG-015, flags still off.
4. SQ Hub release with R2, flag still off.
5. Registry fields for `hcis`.
6. Probes (§4), which need only the exchange and the HCIS routes.
7. Switch `GOVERNANCE_DECISIONS_ENABLED` on, then `PORTAL_ORGAN_DECISIONS_ENABLED`.

Between 7a and 7b the portal still links to `/board`, which keeps working.

## 6. Rollback

1. `PORTAL_ORGAN_DECISIONS_ENABLED=false` and restart SQ Hub. The Keputusan tab returns to counts and links, exactly as R1.
2. `GOVERNANCE_DECISIONS_ENABLED=false` and restart HCIS. Both decision routes answer 404.
3. The registry fields may be cleared, the client and scope may stay. Migration `0026` and HCIS `0166` are additive.

HCIS `/board` keeps the approval box throughout, so an organ member is never left without a way to decide.
