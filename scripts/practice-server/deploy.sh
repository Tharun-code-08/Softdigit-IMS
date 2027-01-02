#!/bin/bash
# Puts one commit on the practice server and starts it. Started as root by scripts/practice-server/run.mjs.
#   deploy.sh <bucket> <commit> <web address> release|reset|seed [build-here]
# The server and the website come built, next to the code; build-here builds them on this machine instead.
set -Eeuo pipefail
BUCKET=$1
SHA=$2
DOMAIN=$3
MODE=${4:-release}
BUILD=${5:-}
REGION=ap-south-1
BASE=/opt/softdigit-practice
ETC=/etc/softdigit-practice
STATE=/var/lib/softdigit-practice
LOG=/var/log/softdigit-practice/deploy.log

# Everything goes to the log; only the steps (and the end of the log, on a failure) go back to the caller.
# The answer the caller reads keeps only its first 24,000 characters, so every tail is cut short.
exec 3>&1
exec >>"$LOG" 2>&1
NOW=start
say() {
  NOW=$*
  echo "== $(date -u +%H:%M:%S) $*"
  echo "== $*" >&3
}
trap 'echo "FAILED during: $NOW" >&3; tail -n 60 "$LOG" | tail -c 16000 >&3' ERR
as_app() { runuser -u practice -- env HOME=/home/practice "$@"; }
dc() { docker compose -f "$ETC/compose.yml" -p practice "$@"; }

exec 9>/run/practice-deploy.lock
flock -n 9 || {
  echo 'Another deploy is still running on the server.' >&3
  exit 1
}
[ -f "$STATE/bootstrap.done" ] || {
  echo 'The first start of this server did not finish: see /var/log/softdigit-practice-bootstrap.log' >&3
  exit 1
}

say settings
if [ ! -f "$ETC/env.secrets" ]; then
  (
    umask 077
    {
      echo "DB_OWNER=$(openssl rand -hex 24)"
      echo "DB_APP=$(openssl rand -hex 24)"
      echo "JWT=$(openssl rand -hex 32)"
      echo "REFRESH=$(openssl rand -hex 32)"
      echo "COOKIE=$(openssl rand -hex 32)"
      echo "PORTAL=$(openssl rand -hex 32)"
      echo "SMTPKEY=$(openssl rand -hex 32)"
      echo "MFAKEY=$(openssl rand -hex 32)"
      echo "VAULT=$(openssl rand -base64 32)"
    } >"$ETC/env.secrets"
  )
fi
# shellcheck disable=SC1091
. "$ETC/env.secrets"
parameter() { aws ssm get-parameter --region "$REGION" --name "$1" --with-decryption --query Parameter.Value --output text; }
LOGINS=$(parameter /softdigit/practice/logins)
login() { jq -r ".$1" <<<"$LOGINS"; }
OWNER_EMAIL=$(login ownerEmail)
OWNER_PASSWORD=$(login ownerPassword)
DEMO_PASSWORD=$(login demoPassword)

write_env() {
  (
    umask 027
    cat >"$ETC/api.env" <<ENV
NODE_ENV=staging
API_PORT=3000
API_HOST=127.0.0.1
DATABASE_URL=postgresql://retail_app:$DB_APP@127.0.0.1:5433/retail_ims
MIGRATION_DATABASE_URL=postgresql://retail:$DB_OWNER@127.0.0.1:5433/retail_ims
REDIS_HOST=127.0.0.1
REDIS_PORT=6379
JWT_SECRET=$JWT
REFRESH_SECRET=$REFRESH
COOKIE_SECRET=$COOKIE
SUPPLIER_PORTAL_SECRET=$PORTAL
SMTP_CREDENTIALS_KEY=$SMTPKEY
MFA_SECRET_ENCRYPTION_KEY=$MFAKEY
SECRET_VAULT_KEYS=k1:$VAULT
SECRET_VAULT_ACTIVE_KEY=k1
WEB_ORIGIN=https://$DOMAIN
PUBLIC_WEB_URL=https://$DOMAIN
PUBLIC_API_URL=https://$DOMAIN
MAIL_TRANSPORT=json
OTP_PROVIDER=dummy
OTP_DUMMY_CODE=$(login otpCode)
PUSH_PROVIDER=expo
MFA_REQUIRED_ROLES=
SIGNUP_ENABLED=false
BACKUP_FEATURE_ENABLED=false
BACKUP_SCHEDULE_ENABLED=false
UPLOAD_STORAGE_DIR=$STATE/uploads
EXPORT_STORAGE_DIR=$STATE/exports
ATTACHMENTS_DIR=$STATE/attachments
BACKUP_STORAGE_DIR=$STATE/backups
ATTACHMENTS_STORAGE=local
STORAGE_TYPE=local
RATE_LIMIT_GLOBAL_LIMIT=600
APP_DEBUG=false
APP_COMMIT_SHA=$SHA
SUPPORT_AI_MONTHLY_CAP_CENTS=0
AI_ANSWER_EMBEDDINGS=false
AI_PROVIDER=openai
AI_BASE_URL=http://127.0.0.1:3901/openai/v1
AI_API_KEY=local
AI_MODEL=deepseek.v3.2
AI_MODEL_PRICES='{"deepseek.v3.2":{"input":620000,"output":1850000}}'
AI_VISION_PROVIDER=kimi
AI_VISION_MODEL=in.moonshotai.kimi-k3.1
BEDROCK_REGION=$REGION
AWS_ENDPOINT_URL_BEDROCK_RUNTIME=http://127.0.0.1:3902
AWS_ACCESS_KEY_ID=local
AWS_SECRET_ACCESS_KEY=local
ENV
    chown root:practice "$ETC/api.env"
    chmod 640 "$ETC/api.env"
  )
}

# The one way out: questions to two AI models (ai-door.mjs). It runs as a user of its own, and the API stays shut in.
open_ai_door() {
  cat >/etc/systemd/system/softdigit-ai-door.service <<UNIT
[Unit]
Description=SoftdigitIMS practice AI door
After=network-online.target
Wants=network-online.target

[Service]
DynamicUser=yes
ProtectHome=yes
ExecStart=/usr/bin/node $BASE/door/ai-door.mjs
Restart=always
RestartSec=5
StandardOutput=append:/var/log/softdigit-practice/ai-door.log
StandardError=append:/var/log/softdigit-practice/ai-door.log

[Install]
WantedBy=multi-user.target
UNIT
  systemctl daemon-reload
  systemctl enable softdigit-ai-door
  systemctl restart softdigit-ai-door
}

# What all AI of this server may cost in a month of India, in US cents. Past it every question is refused until the next one.
AI_MONTH_CENTS=1000
limit_ai() {
  dc exec -T postgres psql -U retail -d retail_ims -q -v ON_ERROR_STOP=1 -v cents="$AI_MONTH_CENTS" <<'SQL'
INSERT INTO system_settings (id, key, value, updated_at)
VALUES (gen_random_uuid(), 'platform.ai_controls', jsonb_build_object('globalBudgetCents', :cents), now())
ON CONFLICT (key) DO UPDATE SET value = system_settings.value::jsonb || excluded.value::jsonb, updated_at = now();
SQL
}

# The web front serves only requests that carry our own web address's header.
allow_web_address() {
  local secret
  secret=$(parameter /softdigit/practice/origin)
  (
    umask 027
    printf 'if ($http_x_practice_origin != "%s") { return 403; }\n' "$secret" >/etc/nginx/practice-origin.conf
  )
  nginx -t
  systemctl reload nginx
}

seed() {
  say 'demo data'
  (
    cd "$BASE/current/apps/api"
    as_app env CI=true DATABASE_URL="postgresql://retail:$DB_OWNER@127.0.0.1:5433/retail_ims" \
      SEED_ADMIN_EMAIL="$OWNER_EMAIL" SEED_ADMIN_PASSWORD="$OWNER_PASSWORD" npm run db:seed
  )
  if as_app env API_URL=http://127.0.0.1:3000/api/v1 SEED_ADMIN_EMAIL="$OWNER_EMAIL" SEED_ADMIN_PASSWORD="$OWNER_PASSWORD" \
    DEMO_USER_PASSWORD="$DEMO_PASSWORD" node "$BASE/seed.mjs"; then
    touch "$STATE/seeded"
  else
    echo 'The demo data is not complete (the server itself works); see the log.' >&3
    tail -n 20 "$LOG" | tail -c 8000 >&3
  fi
}

# After every deploy, also without an empty database: it makes what is not there yet, and then only adds the check-ins
# since the last time. It never runs db:seed, which would set the owner's password back.
seed_hr() {
  say 'demo HR data'
  if ! as_app env API_URL=http://127.0.0.1:3000/api/v1 DATABASE_URL="postgresql://retail:$DB_OWNER@127.0.0.1:5433/retail_ims" \
    DEMO_API_DIR="$BASE/current/apps/api" DEMO_USER_PASSWORD="$DEMO_PASSWORD" node "$BASE/seed-hr.mjs"; then
    echo 'The demo HR data is not complete (the server itself works); see the log.' >&3
    tail -n 20 "$LOG" | tail -c 8000 >&3
  fi
}

# After the HR data, whose people it pays. It makes each thing once, and nothing once somebody works with payroll here.
seed_pay() {
  say 'demo payroll'
  if ! as_app env API_URL=http://127.0.0.1:3000/api/v1 DATABASE_URL="postgresql://retail:$DB_OWNER@127.0.0.1:5433/retail_ims" \
    DEMO_API_DIR="$BASE/current/apps/api" DEMO_USER_PASSWORD="$DEMO_PASSWORD" node "$BASE/seed-pay.mjs"; then
    echo 'The demo payroll is not complete (the server itself works); see the log.' >&3
    tail -n 20 "$LOG" | tail -c 8000 >&3
  fi
}

# After every deploy too: a company by itself that asks for fields of its own. What is there already stays as it is.
seed_fields() {
  say 'demo shop with its own fields'
  if ! as_app env API_URL=http://127.0.0.1:3000/api/v1 DATABASE_URL="postgresql://retail:$DB_OWNER@127.0.0.1:5433/retail_ims" \
    DEMO_API_DIR="$BASE/current/apps/api" DEMO_USER_PASSWORD="$DEMO_PASSWORD" node "$BASE/seed-fields.mjs"; then
    echo 'The demo shop with its own fields is not complete (the server itself works); see the log.' >&3
    tail -n 20 "$LOG" | tail -c 8000 >&3
  fi
}

for name in seed seed-hr seed-pay seed-fields; do
  aws s3 cp --only-show-errors --region "$REGION" "s3://$BUCKET/code/$SHA/$name.mjs" "$BASE/$name.mjs"
  chown practice:practice "$BASE/$name.mjs"
done
mkdir -p "$BASE/door"
for name in ai-door pass; do
  aws s3 cp --only-show-errors --region "$REGION" "s3://$BUCKET/code/$SHA/$name.mjs" "$BASE/door/$name.mjs"
  chmod 644 "$BASE/door/$name.mjs"
done
chmod 755 "$BASE/door"

if [ "$MODE" = seed ]; then
  # Once it is there, never again: db:seed would set the owner's password back.
  if [ ! -f "$STATE/seeded" ]; then
    seed
  fi
  seed_hr
  seed_pay
  seed_fields
  say 'done'
  exit 0
fi

say "code ${SHA:0:12}"
# Room first: a failed build must not fill the disk. The running release stays.
RUNNING=$(readlink -f "$BASE/current" || true)
find "$BASE/releases" -mindepth 1 -maxdepth 1 ! -path "$RUNNING" -exec rm -rf {} +
REL=$BASE/releases/$(date -u +%Y%m%d%H%M%S)-${SHA:0:12}
aws s3 cp --only-show-errors --region "$REGION" "s3://$BUCKET/code/$SHA.tar.gz" /tmp/practice-code.tar.gz
mkdir -p "$REL"
tar -xzf /tmp/practice-code.tar.gz -C "$REL"
rm /tmp/practice-code.tar.gz
if [ "$BUILD" = build-here ]; then
  aws s3 cp --only-show-errors --region "$REGION" "s3://$BUCKET/code/$SHA/build.sh" "$BASE/build.sh"
else
  aws s3 cp --only-show-errors --region "$REGION" "s3://$BUCKET/code/$SHA/built.tar.gz" /tmp/practice-built.tar.gz
  tar -xzf /tmp/practice-built.tar.gz -C "$REL"
  rm /tmp/practice-built.tar.gz
fi
chown -R practice:practice "$REL"
write_env

say databases
(
  umask 077
  cat >"$ETC/compose.yml" <<YML
services:
  postgres:
    image: postgres:15-alpine
    restart: unless-stopped
    environment:
      POSTGRES_USER: retail
      POSTGRES_PASSWORD: "$DB_OWNER"
      POSTGRES_DB: retail_ims
    ports: ['127.0.0.1:5433:5432']
    volumes: [pg:/var/lib/postgresql/data]
  redis:
    image: redis:7-alpine
    restart: unless-stopped
    ports: ['127.0.0.1:6379:6379']
volumes:
  pg: {}
YML
)
dc up -d
# Over TCP: the first start runs a temporary server on the socket only.
for _ in $(seq 1 90); do
  dc exec -T postgres pg_isready -q -h 127.0.0.1 -U retail -d retail_ims && break
  sleep 2
done
dc exec -T postgres pg_isready -h 127.0.0.1 -U retail -d retail_ims

cd "$REL"
# What npm ci goes by. The same in the running release means that its packages are the right ones.
PACKAGES=$({ node -v && cat package-lock.json package.json; } | sha256sum)
if [ "$BUILD" != build-here ] && [ "$(cat "$RUNNING/.packages" 2>/dev/null || true)" = "$PACKAGES" ]; then
  say 'packages (the same as before)'
  # Links to the same files: no copy, and deleting the old release leaves them. Only a build needs those of the other apps.
  for dir in node_modules apps/api/node_modules; do
    [ ! -d "$RUNNING/$dir" ] || cp -al "$RUNNING/$dir" "$REL/$dir"
  done
  # What Prisma writes there must not reach the running release.
  rm -rf {,apps/api/}node_modules/{.prisma,.cache}
else
  say 'packages (several minutes)'
  as_app npm ci --strict-allow-scripts --no-audit --no-fund
fi
echo "$PACKAGES" >.packages
if [ -f deploy/api/install-chromium-pdf-deps.sh ] && [ ! -f "$STATE/chromium.done" ]; then
  bash deploy/api/install-chromium-pdf-deps.sh
  touch "$STATE/chromium.done"
fi
ln -sfn "$ETC/api.env" apps/api/.env
chown -h practice:practice apps/api/.env

say 'database client'
(
  cd apps/api
  as_app npx prisma generate
)

if [ "$BUILD" = build-here ]; then
  say 'server build'
  as_app bash "$BASE/build.sh" server
  say 'website build'
  as_app bash "$BASE/build.sh" website "$DOMAIN"
fi
# The last look before the running release is stopped.
test -f apps/api/dist/main.js
test -f apps/web/dist/index.html

say 'database changes'
systemctl stop softdigit-api || true
dc exec -T redis redis-cli flushall
if [ "$MODE" = reset ]; then
  say 'empty database'
  dc exec -T postgres psql -U retail -d postgres -v ON_ERROR_STOP=1 \
    -c 'DROP DATABASE IF EXISTS retail_ims WITH (FORCE)' -c 'CREATE DATABASE retail_ims'
  rm -f "$STATE/seeded"
fi
# The API connects as a role that row-level security applies to (docs/DEPLOYMENT.md, "Database roles").
dc exec -T postgres psql -U retail -d retail_ims -q -v ON_ERROR_STOP=1 -v pw="$DB_APP" <<'SQL'
SELECT format('CREATE ROLE retail_app LOGIN PASSWORD %L NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE', :'pw')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'retail_app') \gexec
ALTER ROLE retail_app PASSWORD :'pw';
GRANT CONNECT ON DATABASE retail_ims TO retail_app;
GRANT USAGE ON SCHEMA public TO retail_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO retail_app;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO retail_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO retail_app;
ALTER DEFAULT PRIVILEGES FOR ROLE retail IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO retail_app;
ALTER DEFAULT PRIVILEGES FOR ROLE retail IN SCHEMA public GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO retail_app;
ALTER DEFAULT PRIVILEGES FOR ROLE retail IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO retail_app;
SQL
(
  cd "$REL"
  as_app bash scripts/migrate-deploy.sh
)
# Before the start: no question is answered without the limit.
limit_ai
open_ai_door
ln -sfn "$REL" "$BASE/current"

say start
systemctl restart softdigit-api
for _ in $(seq 1 200); do
  curl -fsS -o /dev/null http://127.0.0.1:3000/api/v1/health/ready && break
  sleep 3
done
if ! curl -fsS -o /dev/null http://127.0.0.1:3000/api/v1/health/ready; then
  tail -n 80 /var/log/softdigit-practice/api.log
  false
fi
allow_web_address

if [ ! -f "$STATE/seeded" ]; then
  seed
fi
seed_hr
seed_pay
seed_fields

# Keep the running release and the one before it.
find "$BASE/releases" -mindepth 1 -maxdepth 1 | sort | head -n -2 | xargs -r rm -rf
say 'done'
