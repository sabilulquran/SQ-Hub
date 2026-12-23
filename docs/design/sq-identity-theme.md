> **RETIRED / ARCHIVED — DO NOT DEPLOY — DO NOT RECREATE.** Staging references and staging commands in this document are historical evidence. The production VPS is production-only by owner decision of 2 October 2026. See the permanent-retirement runbook; historical staging instructions do not authorize deployment.

# Akun SQ Theme

**Status:** ACCEPTED IMPLEMENTATION PROFILE  
**Specification:** `HUB-IMPL-015` for provider theme + `HUB-IMPL-019` for native user-facing account, preserving the functional contracts of `HUB-IMPL-001`, `008`, `010`, `011`, and `012`
**Runtime target:** Keycloak 26.7.2 / `sq-staff-staging`

## Product identity

**Akun SQ** is the only user-facing name for the shared sign-in and account-security experience. Keycloak remains the identity engine. Existing technical identifiers such as realm key `sq-staff-staging`, issuer URLs, client IDs, service names, and network aliases remain stable because they are integration contracts rather than product copy.

The authentication host must look like a focused account system. It must not present an HCIS application shell, the SQ Hub workspace, organizational value board, or generic Keycloak branding.

## Login theme

The `sq-hub` login theme extends `keycloak.v2`. It uses Keycloak's native templates for login, errors, reset password, required actions, recovery, logout, and identity brokering. The trusted-device TOTP override remains narrow and preserves the native action URL and field names.

The accepted composition is:

- one centered white account card on a quiet light-gray canvas;
- compact Akun SQ mark and Yayasan Sabilul Qur'an label;
- Google sign-in first, followed by a quiet divider and the NIP/email form;
- direct headings, short supporting text, and full-width controls;
- turquoise primary/focus states, dark navy text, and low-contrast borders;
- no split-screen hero, HCIS panel, pattern grid, or Nilai Utsman content;
- on small screens, a white edge-to-edge surface with comfortable padding;
- normal states fit common desktop/mobile viewports and long states remain scrollable.
- browser autofill retains the same white field surface and readable navy text.

Only `footer.ftl` and the existing trusted-device `login-otp.ftl` are overridden. Shared `template.ftl`, login form, recovery form, and protocol behavior remain owned by the pinned Keycloak release.

Required-action and status pages (authenticator setup, new password, profile, email verification, forgotten password, error, info, sign-out confirmation, expired page) keep their native templates and are styled by the same stylesheet: numbered setup steps on one indent, inline callouts in the design-system status colours (info, warning, success, danger), stacked primary and secondary actions, and a centred status layout with a status glyph for error, info and sign-out pages. Light and dark follow the device setting.

`footer.ftl` also carries two small page-scoped scripts:

- **Sign-out confirmation** (`logout-confirm`): the confirmation code lives only a few minutes. Keycloak 26.7.2 answers a stale code with "failedLogout" and, if the same form is sent again (for example after Back), with an internal server error (NPE in `LogoutEndpoint.logoutConfirmAction`). The page reloads itself when it is reached through Back/Forward or has been open for more than four minutes, so the user always submits a fresh code. Applications should still send `id_token_hint` on RP-initiated logout so this page is not needed at all.
- **Info** (`info`): hides the body sentence when it only repeats the title.

### Six-digit code as six slots

Every page that asks for a six-digit code shows six slots instead of one long field (owner, 2026-12-23: the single field read as a password field): the authenticator step (`#otp`), authenticator setup (`#totp`), and the WhatsApp/email code of Karir and Keluarga (`#code`). `resources/js/akun-sq-kode-<hash>.js` draws them; `theme.properties` loads it through `scripts=`, which `sq-karir` and `sq-keluarga` inherit.

- The form still has **one** real input with its native name, `autocomplete="one-time-code"` and numeric keyboard. The slots are a picture of its value (`aria-hidden`), so the posted form, paste, code suggestions from the phone, password managers and screen readers behave as before.
- Only digits are kept, at most six; `123 456` pastes as `123456`. A whole code pasted over a half-typed one replaces it.
- Six is the `otpPolicyDigits` of every realm. Raising it means changing the script first, or codes would be cut.
- Nothing is submitted by itself after the sixth digit: "Ingat perangkat ini" sits below the code and must stay reachable.
- Without the script the page falls back to the plain field.

## Native Akun SQ account

HUB-IMPL-019 supersedes the Keycloak Account Console as the normal user-facing account destination. `hub.sabilulquran.or.id/account` is a native surface of the SQ Hub platform with Profil Saya, Keamanan, Login & perangkat, and Aplikasi Saya.

Keycloak still owns credentials, MFA, recovery, brokering, and IdP sessions. Native Akun SQ may launch supported Keycloak Application Initiated Actions through an explicit server-side allowlist, while the user-facing required-action screens remain Akun SQ themed.

## Legacy Account Console compatibility

The `keycloak.v3` account theme remains packaged only as a compatibility/operator fallback while the native surface reaches production acceptance. It is not linked from the normal SQ Hub journey and must not be treated as the final product experience.

If compatibility access is used during rollback or diagnosis, the existing Akun SQ account theme remains branded and responsive rather than falling back to default provider visuals.

## Asset and cache rules

Custom login and account stylesheets, and the login code-slot script, use content-derived filenames. `theme.properties` declares matching `contentHashPattern` values. Any content change must change the filename and references in the same PR.

Historical stylesheets may remain for audit history, but `theme.properties` must load only the accepted Akun SQ assets. The active HTML must not load legacy `sq-identity`, HCIS composition, or placeholder overlays.

## Language and accessibility

Wave 1 remains Indonesian-first. Controls retain visible keyboard focus, labels, semantic native form behavior, readable error states, and adequate contrast. English message files may remain as fallback assets but are not enabled as a selectable realm locale.

## Verification

Repository and image smoke checks must prove:

1. login theme declarations are valid and the legacy Account Console compatibility theme remains structurally valid;
2. login HTML renders `Akun SQ`, the versioned stylesheet, and favicon without active legacy styles;
3. realm issuer/key remains stable and both `loginTheme` and `accountTheme` equal `sq-hub`;
4. native authentication action/form boundaries and trusted-device fields remain intact;
5. normal login has no unnecessary overflow on 1440×900, 1280×720, and 390×844, while long content scrolls;
6. native `/account` renders without provider branding and without exposing technical identity identifiers or credentials;
7. native account layout has no horizontal overflow on 390×844 and remains usable on desktop;
8. no secret or production identity data is committed.

CI is structural evidence. Staging visual UAT must still inspect login, invalid credentials, password reset, TOTP/trusted device, recovery, logout, native account profile/security/application surfaces, and mobile behavior before production rollout.

Brand assets must reuse the existing official Sabilul Qur'an mark (ysq-mark.svg) and favicon.svg. The generic SQ hexagon from the mockup is a placeholder and is not an approved replacement for the organization logo.
