#!/usr/bin/env bash
# Runs the checks from .github/workflows (ci.yml, ci-quality-gate.yml,
# integration-tests.yml) on this machine, in the same order, plus the suites no
# workflow ran (admin and mobile unit tests, mobile typecheck), and prints a pass/fail
# table. Used in place of GitHub Actions; CodeQL and the deploy workflow are not
# covered.
#
# Needs: Node deps installed (npm ci), PostgreSQL and Redis running, and
#   DATABASE_URL        the non-superuser app role the API connects as (RLS enforced)
#   ADMIN_DATABASE_URL  a role that may run migrations and the seed
# plus the API env the workflows set (JWT_SECRET, REFRESH_SECRET, COOKIE_SECRET,
# WEB_ORIGIN, REDIS_HOST, REDIS_PORT); defaults below match CI. As in CI, only the
# integration steps run with NODE_ENV=test: a build under it bundles React's
# development build and fails the bundle budget. Logs go to CI_LOCAL_LOG_DIR
# (default: a new temp dir).
#
# Usage: scripts/ci-local.sh [--skip-playwright]
set -uo pipefail

cd "$(dirname "$0")/.." || exit 1

export JWT_SECRET="${JWT_SECRET:-ci_jwt_secret_must_be_at_least_32_characters_long}"
export REFRESH_SECRET="${REFRESH_SECRET:-ci_refresh_secret_must_be_at_least_32_chars}"
export COOKIE_SECRET="${COOKIE_SECRET:-ci_cookie_secret_must_be_at_least_32_chars}"
export WEB_ORIGIN="${WEB_ORIGIN:-http://127.0.0.1:5200}"
export REDIS_HOST="${REDIS_HOST:-127.0.0.1}"
export REDIS_PORT="${REDIS_PORT:-6379}"
export EXPORT_STORAGE_DIR="${EXPORT_STORAGE_DIR:-./storage/exports}"
export MAIL_TRANSPORT="${MAIL_TRANSPORT:-json}"
# Throwaway backup key ring, as in integration-tests.yml. Not a real secret.
# The default is set with a test, not "${VAR:-{...}}": bash ends that expansion at the first "}",
# so with the variable already set the value got a stray "}" and JSON.parse failed.
if [ -z "${BACKUP_ENCRYPTION_KEYS:-}" ]; then
  export BACKUP_ENCRYPTION_KEYS='{"ci":"AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE="}'
fi
export BACKUP_ENCRYPTION_ACTIVE_KEY="${BACKUP_ENCRYPTION_ACTIVE_KEY:-ci}"

: "${DATABASE_URL:?set DATABASE_URL to the non-superuser app role}"
: "${ADMIN_DATABASE_URL:?set ADMIN_DATABASE_URL to a role that can migrate and seed}"

skip_playwright=0
[ "${1:-}" = "--skip-playwright" ] && skip_playwright=1

log_dir="${CI_LOCAL_LOG_DIR:-$(mktemp -d)}"
mkdir -p "$log_dir"
results=()
failed=0

step() {
  local name="$1"
  shift
  local log
  log="$log_dir/$(echo "$name" | tr -c 'a-zA-Z0-9' '_').log"
  printf '%-45s ' "$name"
  local start=$SECONDS
  if "$@" >"$log" 2>&1; then
    printf 'pass  (%ss)\n' "$((SECONDS - start))"
    results+=("pass  $name")
  else
    printf 'FAIL  (%ss)  log: %s\n' "$((SECONDS - start))" "$log"
    tail -n 30 "$log" | sed 's/^/    /'
    results+=("FAIL  $name")
    failed=1
  fi
}

shellcheck_scripts() { find scripts -name '*.sh' -print0 | xargs -0 shellcheck --severity=warning; }
migrate_and_seed() {
  mkdir -p ./storage/exports ./storage/uploads
  NODE_ENV='test' DATABASE_URL="$ADMIN_DATABASE_URL" npx prisma migrate deploy --schema apps/api/prisma/schema.prisma &&
    NODE_ENV='test' DATABASE_URL="$ADMIN_DATABASE_URL" npx prisma db seed --schema apps/api/prisma/schema.prisma
}
# The migrations must build exactly what schema.prisma describes (exit 2 = drift).
schema_matches_migrations() {
  (cd apps/api && DATABASE_URL="$ADMIN_DATABASE_URL" npx prisma migrate diff \
    --from-config-datasource --to-schema prisma/schema.prisma --script --exit-code)
}
rls_enforced() {
  local visible
  visible=$(psql "$DATABASE_URL" -tAc "SELECT count(*) FROM companies")
  [ "$visible" = "0" ] || { echo "DATABASE_URL sees $visible companies without a tenant context; RLS is not enforced"; return 1; }
}
port_in_use() { curl -s -o /dev/null --max-time 2 "http://127.0.0.1:$1" ; }
playwright_e2e() {
  local api_pid web_pid status
  # A server left over from an earlier run would answer the readiness check and be tested instead.
  for port in 3000 5200; do
    if port_in_use "$port"; then echo "port $port is already in use; stop that server first"; return 1; fi
  done
  # Empty MFA_REQUIRED_ROLES: the seeded admin has no authenticator, as in integration-tests.yml.
  NODE_ENV='test' MFA_REQUIRED_ROLES='' npm run start --workspace=api >"$log_dir/api-server.log" 2>&1 &
  api_pid=$!
  npm run preview --workspace=web -- --host 127.0.0.1 --port 5200 >"$log_dir/web-preview.log" 2>&1 &
  web_pid=$!
  local ready=0
  for _ in $(seq 1 60); do
    if curl -sf http://127.0.0.1:3000/api/v1/health >/dev/null && curl -sf http://127.0.0.1:5200 >/dev/null; then
      ready=1
      break
    fi
    sleep 2
  done
  if [ "$ready" = 1 ]; then
    NODE_ENV='test' CI=true PLAYWRIGHT_SKIP_WEBSERVER=1 npm run test:e2e --workspace=web
    status=$?
  else
    echo "API or web preview did not become ready within 120s"
    status=1
  fi
  # npm starts the servers as grandchildren, so stop them by port as well.
  pkill -P "$api_pid" 2>/dev/null
  pkill -P "$web_pid" 2>/dev/null
  kill "$api_pid" "$web_pid" 2>/dev/null
  command -v fuser >/dev/null && fuser -k 3000/tcp 5200/tcp >/dev/null 2>&1
  return "$status"
}

# ci.yml
step "ShellCheck" shellcheck_scripts
step "Prisma client" npm run prisma:generate --workspace=api
step "Build (all workspaces)" npm run build
step "Typecheck API specs" npx tsc --noEmit -p apps/api/tsconfig.json
step "API unit tests" npm run test --workspace=api
step "Lint (all workspaces)" npm run lint
# ci-quality-gate.yml
# The web build (vite) does not check types; ci-quality-gate.yml does, as its own step.
step "Web typecheck" npm run typecheck --workspace=web
step "Web bundle budget" npm run check:bundle-budget
step "Web smoke tests" npm run test --workspace=web
step "API unit tests with coverage gate" npm run test:cov --workspace=api -- --runInBand
# Not in any workflow: everything else in the repo that has tests or a typecheck.
step "Admin unit tests" npm run test --workspace=admin
step "Mobile unit tests" npm run test --workspace=mobile
step "Mobile typecheck" npm run typecheck --workspace=mobile
# integration-tests.yml
step "Migrate and seed" migrate_and_seed
step "Schema matches migrations" schema_matches_migrations
step "RLS enforced for the app role" rls_enforced
step "Config compatibility preflight" env DATABASE_URL="$ADMIN_DATABASE_URL" npm run -s config:preflight --workspace=api
# Strict tenant-context mode, the app's default since #239.
step "API e2e" env NODE_ENV='test' npm run test:e2e --workspace=api -- --forceExit
if [ "$skip_playwright" = 0 ]; then
  step "Playwright (web e2e)" playwright_e2e
fi

echo
printf '%s\n' "${results[@]}"
echo "logs: $log_dir"
exit "$failed"
