#!/usr/bin/env bash
set -euo pipefail

# Resolve repo root from this file's location (scripts/ lives at repo root).
CRM_SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CRM_REPO_ROOT="$(cd "$CRM_SCRIPT_DIR/.." && pwd)"
CRM_ENV_FILE="${CRM_ENV_FILE:-$CRM_REPO_ROOT/apps/api/.env}"
CRM_COMPOSE_FILE="${CRM_COMPOSE_FILE:-$CRM_REPO_ROOT/docker-compose.dev.yml}"
CRM_DB_SERVICE="${CRM_DB_SERVICE:-db}"

crm_die()  { printf '\033[31m[db] ERROR: %s\033[0m\n' "$*" >&2; exit 1; }
crm_warn() { printf '\033[33m[db] WARN:  %s\033[0m\n' "$*" >&2; }
crm_info() { printf '\033[36m[db] %s\033[0m\n' "$*" >&2; }
crm_ok()   { printf '\033[32m[db] %s\033[0m\n' "$*" >&2; }

# Read DATABASE_URL from apps/api/.env ONLY. Deliberately ignores $DATABASE_URL
# already in the environment.
crm_load_url() {
  [ -f "$CRM_ENV_FILE" ] || crm_die "env file not found: $CRM_ENV_FILE"
  # Grab the last DATABASE_URL= line, strip key, surrounding quotes and CR.
  local raw
  raw="$(grep -E '^\s*DATABASE_URL\s*=' "$CRM_ENV_FILE" | tail -n1 | sed -E 's/^\s*DATABASE_URL\s*=\s*//')"
  raw="${raw%$'\r'}"
  raw="${raw#\"}"; raw="${raw%\"}"
  raw="${raw#\'}"; raw="${raw%\'}"
  [ -n "$raw" ] || crm_die "DATABASE_URL not found in $CRM_ENV_FILE"
  CRM_DB_URL="$raw"
}

# Parse CRM_DB_URL -> CRM_DB_USER / PASS / HOST / PORT / NAME.
crm_parse_url() {
  [ -n "${CRM_DB_URL:-}" ] || crm_load_url
  local re='^postgres(ql)?://([^:/?#]+)(:([^@/?#]*))?@([^:/?#]+)(:([0-9]+))?/([^?#]+)'
  [[ "$CRM_DB_URL" =~ $re ]] || crm_die "cannot parse DATABASE_URL: $CRM_DB_URL"
  CRM_DB_USER="${BASH_REMATCH[2]}"
  CRM_DB_PASS="${BASH_REMATCH[4]}"
  CRM_DB_HOST="${BASH_REMATCH[5]}"
  CRM_DB_PORT="${BASH_REMATCH[7]:-5432}"
  CRM_DB_NAME="${BASH_REMATCH[8]}"
}

crm_target_str() {
  crm_parse_url
  printf '%s@%s:%s/%s' "$CRM_DB_USER" "$CRM_DB_HOST" "$CRM_DB_PORT" "$CRM_DB_NAME"
}
