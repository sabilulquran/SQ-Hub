#!/usr/bin/env bash
set -euo pipefail

# Declares hcisEmployeeId in the declarative user profile of the staff realm (HUB-IMPL-024).
#
# Why this exists: the realm had no declarative user profile at all, so Keycloak's built-in default
# applied -- and that default drops every attribute it does not declare, while still answering 201
# to the create. Hub writes hcisEmployeeId when it provisions an employee's Akun SQ, Keycloak threw
# it away in silence, and the password e-mail was then refused because the identity had no employee
# link. Three production accounts were created that way, with nobody able to sign in to them and
# no error anywhere. HUB-IMPL-021 recorded the same behaviour for the earlier sqProvisionedFor
# attribute on 2026-10-18; HUB-IMPL-024 kept depending on an attribute regardless.
#
# The profile is MERGED, never replaced: username, email, firstName and lastName keep whatever the
# realm already says about them. Only hcisEmployeeId is added, or corrected if it is already there
# with the wrong permissions.
#
# view and edit are both ["admin"]: the attribute is written by Hub's admin client and read back by
# it, and must never be editable by the person it names. Without "admin" in view, the admin API
# would not return it and Hub's verify-after-write would fail even though the write succeeded.
#
# KEYCLOAK_EXEC_MODE selects how kcadm runs, as in reconcile-karir-realm.sh:
#   compose (default) - inside the Docker Compose `keycloak` service
#   host              - a host-native kcadm.sh (Mi8, no Docker). Set KEYCLOAK_KCADM_BIN.
#   container         - `docker exec` into KEYCLOAK_CONTAINER
# KEYCLOAK_KCADM_CONFIG must already be authenticated.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
KEYCLOAK_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
EXEC_MODE="${KEYCLOAK_EXEC_MODE:-compose}"
REALM="${KEYCLOAK_REALM:-sq-staff}"
KCADM_CONFIG="${KEYCLOAK_KCADM_CONFIG:-/tmp/sq-staff-profile.kcadm}"
ATTRIBUTE="hcisEmployeeId"

fail() {
  echo "STAFF_USER_PROFILE_FAIL: $1" >&2
  exit 1
}

[[ "${REALM}" == "sq-staff" ]] || fail "this script only manages the realm sq-staff"
command -v jq >/dev/null 2>&1 || fail "jq is required"

exec {DEV_NULL_FD}</dev/null
stdin_for_kcadm() {
  KCADM_STDIN="${DEV_NULL_FD}"
  local previous=""
  for arg in "$@"; do
    if [[ "${previous}" == "-f" && "${arg}" == "-" ]]; then KCADM_STDIN=0; fi
    previous="${arg}"
  done
}

case "${EXEC_MODE}" in
  compose)
    ENV_FILE="${KEYCLOAK_ENV_FILE:-}"
    COMPOSE_FILE="${KEYCLOAK_COMPOSE_FILE:-${KEYCLOAK_DIR}/docker-compose.ci.yml}"
    [[ -n "${ENV_FILE}" && -f "${ENV_FILE}" ]] || fail "KEYCLOAK_ENV_FILE is required in compose mode"
    [[ -f "${COMPOSE_FILE}" ]] || fail "compose file not found"
    command -v docker >/dev/null 2>&1 || fail "docker is required"
    kc_exec() { docker compose --env-file "${ENV_FILE}" -f "${COMPOSE_FILE}" exec -T keycloak "$@"; }
    kcadm() { stdin_for_kcadm "$@"; kc_exec /opt/keycloak/bin/kcadm.sh "$@" --config "${KCADM_CONFIG}" <&"${KCADM_STDIN}"; }
    kc_exec test -f "${KCADM_CONFIG}" >/dev/null 2>&1 || fail "pre-authenticated kcadm config is missing in the container"
    ;;
  container)
    CONTAINER="${KEYCLOAK_CONTAINER:-}"
    [[ -n "${CONTAINER}" ]] || fail "KEYCLOAK_CONTAINER is required in container mode"
    command -v docker >/dev/null 2>&1 || fail "docker is required"
    kcadm() { stdin_for_kcadm "$@"; docker exec -i "${CONTAINER}" /opt/keycloak/bin/kcadm.sh "$@" --config "${KCADM_CONFIG}" <&"${KCADM_STDIN}"; }
    docker exec "${CONTAINER}" test -f "${KCADM_CONFIG}" >/dev/null 2>&1 || fail "pre-authenticated kcadm config is missing in the container"
    ;;
  host)
    KCADM_BIN="${KEYCLOAK_KCADM_BIN:-}"
    [[ -n "${KCADM_BIN}" && -x "${KCADM_BIN}" ]] || fail "KEYCLOAK_KCADM_BIN must be an executable kcadm.sh in host mode"
    kcadm() { stdin_for_kcadm "$@"; "${KCADM_BIN}" "$@" --config "${KCADM_CONFIG}" <&"${KCADM_STDIN}"; }
    [[ -f "${KCADM_CONFIG}" ]] || fail "pre-authenticated kcadm config is missing on this host"
    ;;
  *)
    fail "KEYCLOAK_EXEC_MODE must be compose, host or container"
    ;;
esac

current="$(kcadm get users/profile -r "${REALM}")" || fail "unable to read the user profile"
jq -e '.attributes | type == "array"' >/dev/null <<<"${current}" || fail "Keycloak returned no attribute list"

before="$(jq -r '[.attributes[].name] | sort | join(",")' <<<"${current}")"
echo "STAFF_USER_PROFILE_BEFORE attributes=${before}"

# Replace the attribute if it is already declared, otherwise append it. Everything else is kept
# exactly as the realm has it, including any group or unmanaged-attribute policy already set.
desired="$(jq --arg name "${ATTRIBUTE}" '
  .attributes = (
    [.attributes[] | select(.name != $name)]
    + [{
        name: $name,
        displayName: "HCIS employee",
        multivalued: false,
        permissions: { view: ["admin"], edit: ["admin"] },
        validations: {
          pattern: {
            pattern: "^hcis:employee:[0-9a-fA-F-]{36}$",
            "error-message": "invalid hcisEmployeeId"
          }
        }
      }]
  )
' <<<"${current}")" || fail "unable to build the desired profile"

printf '%s' "${desired}" | kcadm update users/profile -r "${REALM}" -n -f - >/dev/null \
  || fail "unable to update the user profile"

# Read back from Keycloak: a write that reports success but does not persist is the exact failure
# this whole change exists to stop, so it is never assumed here either.
verified="$(kcadm get users/profile -r "${REALM}")" || fail "unable to read the user profile back"
jq -e --arg name "${ATTRIBUTE}" '
  ([.attributes[] | select(.name == $name)] | length) == 1
  and ([.attributes[] | select(.name == $name) | .permissions.view] | all(. == ["admin"]))
  and ([.attributes[] | select(.name == $name) | .permissions.edit] | all(. == ["admin"]))
' >/dev/null <<<"${verified}" || fail "${ATTRIBUTE} did not converge"

jq -e --argjson before "$(jq -c . <<<"${current}")" --arg name "${ATTRIBUTE}" '
  (.attributes | map(select(.name != $name)) | sort_by(.name))
    == ($before.attributes | map(select(.name != $name)) | sort_by(.name))
  and (.groups // null) == ($before.groups // null)
  and (.unmanagedAttributePolicy // null) == ($before.unmanagedAttributePolicy // null)
' >/dev/null <<<"${verified}" || fail "the update changed something other than ${ATTRIBUTE}"

echo "STAFF_USER_PROFILE_AFTER attributes=$(jq -r '[.attributes[].name] | sort | join(",")' <<<"${verified}")"
echo "STAFF_USER_PROFILE_PASS"
