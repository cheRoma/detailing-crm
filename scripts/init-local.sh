#!/usr/bin/env bash
# Bootstrap a local, single-studio checkout. Never read a database address from the login shell.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
unset DATABASE_URL CRM_ENV_FILE
export CRM_LOCAL_DB_PORT="${CRM_LOCAL_DB_PORT:-55436}"
[[ "$CRM_LOCAL_DB_PORT" =~ ^[1-9][0-9]{3,4}$ && "$CRM_LOCAL_DB_PORT" -le 65535 && "$CRM_LOCAL_DB_PORT" != 5434 ]] || {
  echo 'Некорректный локальный порт PostgreSQL.' >&2; exit 1;
}
env_file=apps/api/.env
marker="# Local studio on port $CRM_LOCAL_DB_PORT"
if [[ -e "$env_file" ]] && ! grep -Fxq "$marker" "$env_file"; then
  echo 'В этой копии уже есть настройки API. Для новой студии нужна отдельная папка.' >&2
  exit 1
fi

read -rp 'Название студии: ' STUDIO_NAME
read -rp 'Телефон владельца (+7 и 10 цифр): ' OWNER_PHONE
read -rsp 'Пароль владельца (от 12 символов): ' OWNER_PASSWORD
echo
[[ "$STUDIO_NAME" =~ [^[:space:]] && "$OWNER_PHONE" =~ ^\+7[0-9]{10}$ && ${#OWNER_PASSWORD} -ge 12 ]] || {
  echo 'Проверьте название, телефон и длину пароля.' >&2; exit 1;
}
if [[ ! -e "$env_file" ]]; then
  tmp=$(mktemp apps/api/.env.local-init.XXXXXX)
  trap 'rm -f -- "$tmp"' EXIT
  access_secret=$(openssl rand -hex 32)
  refresh_secret=$(openssl rand -hex 32)
  {
    echo "$marker"
    sed -n "/^DATABASE_URL=/s/localhost:5436/127.0.0.1:$CRM_LOCAL_DB_PORT/p" .env.example
    printf 'JWT_SECRET=%s\nJWT_REFRESH_SECRET=%s\n' "$access_secret" "$refresh_secret"
    printf '%s\n' 'API_BIND_HOST=127.0.0.1' 'STORAGE_DRIVER=fs' 'STORAGE_FS_DIR=.local-photos' \
      'SMARTGATE_ENABLED=false' 'TELEGRAM_ENABLED=false' 'ONLINE_BOOKING_ENABLED=false' \
      'BUNDLES_ENABLED=false' 'STOCK_ENABLED=false'
  } > "$tmp"
  ln "$tmp" "$env_file"
fi
source scripts/db-common.sh
crm_parse_url
[[ "$CRM_DB_HOST:$CRM_DB_PORT/$CRM_DB_NAME" == "127.0.0.1:$CRM_LOCAL_DB_PORT/crm" ]] || crm_die 'Unexpected local database'
docker compose -f docker-compose.dev.yml up -d db
for ((i=0; i<60; i++)); do
  docker compose -f docker-compose.dev.yml exec -T db pg_isready -q -U crm && break
  sleep 1
done
export DATABASE_URL="$CRM_DB_URL"
pnpm --filter api exec prisma generate
CRM_MIGRATE_ALLOW="$CRM_DB_HOST:$CRM_DB_PORT" pnpm db:migrate deploy
export STUDIO_NAME OWNER_PHONE OWNER_PASSWORD
(cd apps/api && node prisma/init-local.cjs)
