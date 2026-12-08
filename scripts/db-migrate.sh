#!/usr/bin/env bash
set -euo pipefail

# Resolved BEFORE db-common.sh is sourced — that is where CRM_ENV_FILE gets its default.
if [ "${1:-}" = "--test" ]; then
  shift
  CRM_SCRIPT_DIR_EARLY="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  export CRM_ENV_FILE="${CRM_ENV_FILE:-$CRM_SCRIPT_DIR_EARLY/../apps/api/.env.test}"
fi

source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/db-common.sh"

SUBCMD="${1:-}"
[ -n "$SUBCMD" ] || crm_die "usage: db-migrate.sh [--test] <deploy|status|dev|reset> [prisma args...]"
shift || true

crm_parse_url
TARGET="$CRM_DB_HOST:$CRM_DB_PORT"

if [ "$CRM_DB_PORT" = "5434" ]; then
  crm_die "REFUSING: target port 5434 is the reserved database port. Wrong DATABASE_URL."
fi

# 2. Allow-list check.
ALLOW="${CRM_MIGRATE_ALLOW:-localhost:5436,127.0.0.1:5436}"
DEV_HOSTS="localhost:5436 127.0.0.1:5436"
is_allowed=0
IFS=',' read -ra allow_arr <<<"$ALLOW"
for a in "${allow_arr[@]}"; do
  a="$(echo "$a" | xargs)"   # trim
  [ "$a" = "$TARGET" ] && is_allowed=1
done

is_dev=0
for d in $DEV_HOSTS; do [ "$d" = "$TARGET" ] && is_dev=1; done

crm_info "Prisma migrate '$SUBCMD' -> $(crm_target_str)"

if [ "$is_allowed" -ne 1 ]; then
  crm_warn "Target $TARGET is NOT on the allow-list ($ALLOW)."
  crm_warn "If this is a legitimate production DB, re-run with:"
  crm_warn "  CRM_MIGRATE_ALLOW=\"$TARGET\" scripts/db-migrate.sh $SUBCMD"
  crm_die  "Refusing to migrate an un-allow-listed target."
fi

# 3. Destructive subcommands are dev-only.
case "$SUBCMD" in
  reset|dev)
    if [ "$is_dev" -ne 1 ]; then
      crm_die "'$SUBCMD' is destructive and only permitted against the dev DB (localhost:5436). Use 'deploy' for prod."
    fi
    ;;
esac

# Extra typed confirmation for reset even in dev.
if [ "$SUBCMD" = "reset" ]; then
  crm_warn "This will DROP and recreate database '$CRM_DB_NAME'."
  read -r -p "Type the database name ('$CRM_DB_NAME') to confirm: " ans
  [ "$ans" = "$CRM_DB_NAME" ] || crm_die "confirmation mismatch — aborted."
fi

# 4. Run prisma with DATABASE_URL exported EXPLICITLY (never the ambient one).
cd "$CRM_REPO_ROOT/apps/api"
case "$SUBCMD" in
  deploy) set -- migrate deploy "$@" ;;
  status) set -- migrate status "$@" ;;
  dev)    set -- migrate dev "$@" ;;
  reset)  set -- migrate reset --force "$@" ;;
  *)      crm_die "unknown subcommand: $SUBCMD" ;;
esac

crm_ok "Running: prisma $*"
DATABASE_URL="$CRM_DB_URL" exec pnpm exec prisma "$@"
