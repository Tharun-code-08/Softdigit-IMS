#!/bin/bash
# Runs every check of .github/workflows on one big machine, side by side, and stores the result.
# Started as root by run.mjs. Needs: RUN (its folder in the bucket), BUCKET, GROUPS_E2E.
# REAL_AI (all or few) sends the WhatsApp messages of the tests to the real chat model, through this machine's own role;
# REAL_AI=examples asks that model the golden questions of the chat instead.
# ONLY (job names with commas) and SPECS (part of a spec file's path) make it a quick look at some of the checks.
# BUILD_FOR (a web address) makes it no test at all: it only builds the code for the practice server at that address.
# VOICE_TRIAL (the most dollars it may spend) makes it no test either: it only sends the recorded sentences through Amazon Transcribe.
#
# Each job sees its own copy of the code at the same path (an overlay in memory), so no job disturbs another.
# Each group of the API e2e suite has its own PostgreSQL and Redis, as on GitHub.
set -uo pipefail
OUT=/results
CODE=/work/repo
mkdir -p "$OUT/jobs" "$OUT/e2e" /jobs /data /overlay /tests
STARTED=$(date +%s)

phase() { echo "$1" >"$OUT/phase"; }
# What run.mjs shows while it waits: the phase and one line per finished job.
send_status() {
  local jobs
  jobs=$(cat "$OUT"/jobs/*.json 2>/dev/null | paste -sd, -)
  printf '{"phase":"%s","seconds":%s,"jobs":[%s],"done":%s}' "$(cat "$OUT/phase")" "$(($(date +%s) - STARTED))" "$jobs" "${1:-false}" >/tmp/status.json
  aws s3 cp --only-show-errors /tmp/status.json "s3://$BUCKET/runs/$RUN/status.json"
}
finish() {
  aws s3 cp --only-show-errors --recursive "$OUT" "s3://$BUCKET/runs/$RUN/results/" --exclude phase
  send_status true
}
record() { # name, passed, seconds
  printf '{"name":"%s","passed":%s,"seconds":%s}\n' "$1" "$2" "$3" >"$OUT/jobs/$1.json"
}

# Whether this run asks for the job: every one, unless ONLY names some.
wanted() { [ -z "${ONLY:-}" ] || [[ ",$ONLY," == *",$1,"* ]]; }

# job <name> <layers below, top first> <env file> <command>
job() {
  wanted "${1%-[0-9]*}" || return 0
  local name=$1 lower=$2 env=$3 command=$4 start=$SECONDS passed=true
  mkdir -p "/overlay/$name/up" "/overlay/$name/work"
  chown runner:runner "/overlay/$name/up"
  printf '#!/bin/bash\nset -a\n. /jobs/path.env\n. %s\nset +a\ncd %s\n%s\n' "$env" "$CODE" "$command" >"/jobs/$name.sh"
  unshare --mount --propagation private bash -c "
    mount -t overlay overlay -o lowerdir=$lower,upperdir=/overlay/$name/up,workdir=/overlay/$name/work $CODE &&
    exec runuser -u runner -- env -i bash /jobs/$name.sh" >"$OUT/$name.log" 2>&1 || passed=false
  record "$name" "$passed" "$((SECONDS - start))"
}

databases() { # name, postgres port, redis port
  docker run -d --name "pg-$1" -p "127.0.0.1:$2:5432" -v "/data/$1:/var/lib/postgresql/data" -e POSTGRES_USER=retail -e POSTGRES_PASSWORD=retail -e POSTGRES_DB=retail_ims \
    postgres:15-alpine -c fsync=off -c synchronous_commit=off -c full_page_writes=off >/dev/null
  docker run -d --name "redis-$1" -p "127.0.0.1:$3:6379" redis:7-alpine redis-server --save '' >/dev/null
}
wait_for() { # postgres port
  for _ in $(seq 1 120); do
    PGPASSWORD=retail psql -h 127.0.0.1 -p "$1" -U retail -d retail_ims -tAc 'select 1' >/dev/null 2>&1 && return 0
    sleep 0.5
  done
  return 1
}
env_file() { # name, postgres port, redis port
  cat >"/jobs/$1.env" <<ENV
DATABASE_URL=postgresql://retail_app:retail_app@127.0.0.1:$2/retail_ims
REDIS_HOST=127.0.0.1
REDIS_PORT=$3
NODE_ENV=test
JWT_SECRET=ci_jwt_secret_must_be_at_least_32_characters_long
REFRESH_SECRET=ci_refresh_secret_must_be_at_least_32_chars
COOKIE_SECRET=ci_cookie_secret_must_be_at_least_32_chars
WEB_ORIGIN=http://127.0.0.1:5200
EXPORT_STORAGE_DIR=./storage/exports
MAIL_TRANSPORT=json
BACKUP_ENCRYPTION_KEYS='{"ci":"AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE="}'
BACKUP_ENCRYPTION_ACTIVE_KEY=ci
NODE_OPTIONS=--max-old-space-size=6144
ENV
}

(while sleep 10; do send_status; done) &
HEARTBEAT=$!
trap 'kill "$HEARTBEAT" 2>/dev/null; finish' EXIT

phase 'unpacking'
mount -t tmpfs -o size=90% tmpfs /work && mount -t tmpfs -o size=90% tmpfs /overlay && mount -t tmpfs -o size=50% tmpfs /data
mkdir -p "$CODE" && tar -xzf /root/repo.tar.gz -C "$CODE"
# The machine may only ever know invented data.
if [ -n "$(find "$CODE" -name '.env' -not -path '*/node_modules/*')" ]; then
  echo 'The code holds a .env file. Nothing was run.' | tee "$OUT/unpacking.log"
  record unpacking false 0
  exit 1
fi
cat >/jobs/path.env <<ENV
HOME=/home/runner
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
LANG=C.UTF-8
CI=true
TURBO_TELEMETRY_DISABLED=1
ENV
: >/jobs/none.env
[ -n "${BUILD_FOR:-}${VOICE_TRIAL:-}" ] || databases main 5500 6500
if [ "$(sha256sum "$CODE/package-lock.json" | cut -d' ' -f1)" = "$(cat /image/lock)" ]; then
  zstd -dc /image/node_modules.tar.zst | tar -xf - -C "$CODE"
else
  phase 'installing packages (the lock file is newer than the image)'
fi
chown -R runner:runner /work

if [ -n "${BUILD_FOR:-}" ]; then
  [ ! -d "$CODE/node_modules" ] || phase 'building'
  start=$SECONDS passed=true
  cat >/jobs/practice-build.sh <<JOB
set -ea
. /jobs/path.env
cd $CODE
[ -d node_modules ] || npm ci --strict-allow-scripts --no-audit --no-fund
npm run prisma:generate --workspace=api
bash /jobs/build.sh server
bash /jobs/build.sh website $BUILD_FOR
tar -czf /work/built.tar.gz apps/api/dist apps/web/dist
JOB
  {
    aws s3 cp --only-show-errors "s3://$BUCKET/input/$RUN/build.sh" /jobs/build.sh &&
      runuser -u runner -- env -i bash /jobs/practice-build.sh &&
      aws s3 cp --only-show-errors /work/built.tar.gz "s3://$BUCKET/runs/$RUN/built.tar.gz"
  } >"$OUT/practice-build.log" 2>&1 || passed=false
  record practice-build "$passed" "$((SECONDS - start))"
  exit 0
fi

if [ -n "${VOICE_TRIAL:-}" ]; then
  [ ! -d "$CODE/node_modules" ] || phase 'hearing the recordings'
  start=$SECONDS passed=true
  cat >/jobs/voice-trial.sh <<JOB
set -ea
. /jobs/path.env
cd $CODE
[ -d node_modules ] || npm ci --strict-allow-scripts --no-audit --no-fund
npm run -s voice:trial --workspace=api -- --pay --most=$VOICE_TRIAL
JOB
  # The recordings lie in the code's folder and not in $OUT, which is stored with the results.
  {
    mkdir -p "$CODE/voice-recordings" &&
      aws s3 cp --only-show-errors --recursive "s3://$BUCKET/voice-trial/recordings/" "$CODE/voice-recordings/" &&
      chown -R runner:runner "$CODE/voice-recordings" &&
      runuser -u runner -- env -i bash /jobs/voice-trial.sh
  } >"$OUT/voice-trial.log" 2>&1 || passed=false
  record voice-trial "$passed" "$((SECONDS - start))"
  exit 0
fi

phase 'preparing the code and the database'
env_file main 5500 6500
prepare='set -e; mkdir -p storage/exports storage/uploads'
[ -d "$CODE/node_modules" ] || prepare="$prepare; npm ci --strict-allow-scripts --no-audit --no-fund"
printf '#!/bin/bash\nset -a\n. /jobs/path.env\n. /jobs/main.env\nset +a\ncd %s\n%s\nnpm run prisma:generate --workspace=api\nnpx prisma migrate deploy --schema apps/api/prisma/schema.prisma\nnpx prisma db seed --schema apps/api/prisma/schema.prisma\n' "$CODE" "$prepare" >/jobs/prepare.sh
wait_for 5500
PGPASSWORD=retail psql -h 127.0.0.1 -p 5500 -U retail -d retail_ims -v ON_ERROR_STOP=1 >"$OUT/prepare.log" 2>&1 <<'SQL'
CREATE ROLE retail_app LOGIN PASSWORD 'retail_app' NOSUPERUSER NOBYPASSRLS;
ALTER DATABASE retail_ims OWNER TO retail_app;
ALTER SCHEMA public OWNER TO retail_app;
SQL
prepared=$SECONDS
if ! runuser -u runner -- env -i bash /jobs/prepare.sh >>"$OUT/prepare.log" 2>&1; then
  record prepare false "$((SECONDS - prepared))"
  exit 1
fi
record prepare true "$((SECONDS - prepared))"

# Every database is a copy of the prepared one, so the migrations run once.
docker stop pg-main >/dev/null
names=(web accounting)
for g in $(seq 1 "$GROUPS_E2E"); do names+=("e2e-$g"); done
i=1
for name in "${names[@]}"; do
  cp -a /data/main "/data/$name"
  databases "$name" "$((5500 + i))" "$((6500 + i))"
  env_file "$name" "$((5500 + i))" "$((6500 + i))"
  i=$((i + 1))
done
docker start pg-main >/dev/null
for p in $(seq 5500 "$((5500 + i - 1))"); do wait_for "$p"; done

# A pass for one model that ends within the hour. It stays on this machine: the job environments are not stored with the results.
if [ -n "${REAL_AI:-}" ]; then
  export BEDROCK_REGION=ap-south-1 AI_MODEL=deepseek.v3.2
  asked=$SECONDS
  if ! pass=$(eval "$(aws configure export-credentials --format env)" && node "$CODE/scripts/aws-tests/bedrock-pass.mjs" 2>"$OUT/real-ai.log"); then
    record real-ai false "$((SECONDS - asked))"
    exit 1
  fi
  cat >/jobs/examples.env <<ENV
NODE_ENV=test
AI_PROVIDER=openai
AI_API_KEY='$pass'
AI_BASE_URL=https://bedrock-runtime.$BEDROCK_REGION.amazonaws.com/openai/v1
AI_MODEL=$AI_MODEL
AI_MODEL_PRICES='{"$AI_MODEL":{"input":620000,"output":1850000}}'
ENV
  for g in $(seq 1 "$GROUPS_E2E"); do
    cat >>"/jobs/e2e-$g.env" <<ENV
AI_PROVIDER=openai
AI_API_KEY='$pass'
AI_BASE_URL=https://bedrock-runtime.$BEDROCK_REGION.amazonaws.com/openai/v1
AI_MODEL=$AI_MODEL
AI_MODEL_PRICES='{"$AI_MODEL":{"input":620000,"output":1850000}}'
AI_USER_MONTHLY_COST_CENTS=1000
WHATSAPP_REAL_AI=$REAL_AI
WHATSAPP_REAL_AI_LIMIT=${REAL_AI_LIMIT:-1}
WHATSAPP_REAL_AI_REPORT=$OUT/e2e
ENV
  done
fi

phase 'testing'
chown runner:runner /tests "$OUT/e2e"
# The web preview and the API of the browser tests use fixed ports, so only one job may start them.
cat >>/jobs/web.env <<ENV
DATABASE_URL=postgresql://retail:retail@127.0.0.1:5501/retail_ims
MFA_REQUIRED_ROLES=
PLAYWRIGHT_SKIP_WEBSERVER=1
ENV
# The usage tests refuse a database that is not named as one for tests.
PGPASSWORD=retail psql -h 127.0.0.1 -p 5502 -U retail -d postgres -qc 'ALTER DATABASE retail_ims RENAME TO retail_ims_test'
cat >>/jobs/accounting.env <<ENV
DATABASE_URL=postgresql://retail_app:retail_app@127.0.0.1:5502/retail_ims_test
E20_ISOLATED_REDIS=true
TENANT_CONTEXT_MODE=strict
ENV

pids=()
if [ "${REAL_AI:-}" = examples ]; then
  n=0
  # WhatsApp has the most questions, and Tamil and Hindi the fewest: of each dollar, so much.
  for which in '0.7 --channel web' '1 --channel whatsapp' '0.3 --channel web --set language' '0.3 --channel whatsapp --set language'; do
    n=$((n + 1))
    most=$(awk "BEGIN { print ${REAL_AI_LIMIT:-1} * ${which%% *} }")
    job "examples-$n" "$CODE" /jobs/examples.env "npm run ai:eval:chat --workspace=api -- ${which#* } --show --most $most --report $OUT/e2e/real-ai-examples-$n.jsonl" &
    pids+=($!)
  done
fi
for g in $(seq 1 "$GROUPS_E2E"); do
  job "e2e-$g" "$CODE" "/jobs/e2e-$g.env" "npm run test:e2e --workspace=api -- --forceExit ${SPECS:+--testPathPatterns ${SPECS//,/ } --passWithNoTests} --shard=$g/$GROUPS_E2E --json --outputFile=$OUT/e2e/api-e2e-$g.json" &
  pids+=($!)
done
job database "$CODE" /jobs/main.env "set -e
(cd apps/api && npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script --exit-code)
test \"\$(psql \"\$DATABASE_URL\" -tAc 'SELECT count(*) FROM companies')\" = 0
npm run -s config:preflight --workspace=api" &
pids+=($!)
job accounting "$CODE" /jobs/accounting.env 'npm run test:e2e --workspace api -- --runInBand --testPathPatterns tenant-usage && npm run test:e2e:usage --workspace api' &
pids+=($!)
job shellcheck "$CODE" /jobs/none.env "find scripts -name '*.sh' -print0 | xargs -0 shellcheck --severity=warning &&
{ [ ! -f scripts/aws-tests/cost.test.mjs ] || node --test scripts/aws-tests/cost.test.mjs; } &&
{ [ ! -f scripts/practice-server/ai-door.test.mjs ] || node --test scripts/practice-server/ai-door.test.mjs; }" &
pids+=($!)
job lint "$CODE" /jobs/none.env 'npm run lint' &
pids+=($!)
# All three, whatever the first ones find: one run then shows everything there is to repair.
# shellcheck disable=SC2016 # the variables belong to the job
job mobile "$CODE" /jobs/none.env 'failed=0; for step in test typecheck check:bundle; do npm run "$step" --workspace=mobile || failed=1; done; exit $failed' &
pids+=($!)
# With the memory GitHub's build step has: the API's type check no longer fits in Node's own limit.
job build "$CODE" /jobs/none.env 'NODE_OPTIONS=--max-old-space-size=6144 npm run build'

# These need the built code: its layer lies on top of the source, and nobody writes to it any more.
BUILT="/overlay/build/up:$CODE"
if grep -q '"passed":true' "$OUT/jobs/build.json" 2>/dev/null; then
  job types-api "$BUILT" /jobs/none.env 'NODE_OPTIONS=--max-old-space-size=6144 npx tsc --noEmit -p apps/api/tsconfig.json' &
  pids+=($!)
  job types-web "$BUILT" /jobs/none.env 'npm run typecheck --workspace=web' &
  pids+=($!)
  job bundle-budget "$BUILT" /jobs/none.env 'npm run check:bundle-budget' &
  pids+=($!)
  job web "$BUILT" /jobs/none.env "npm run test --workspace=web -- --maxWorkers=8 --reporter=default --reporter=json --outputFile.json=$OUT/e2e/web.json" &
  pids+=($!)
  job admin "$BUILT" /jobs/none.env 'npm run test --workspace=admin' &
  pids+=($!)
  # With coverage, so this one run stands for both unit steps of GitHub.
  job unit "$BUILT" /jobs/none.env "npm run test:cov --workspace=api -- --maxWorkers=10 ${UNIT_SPECS:+--testPathPatterns ${UNIT_SPECS//,/ } --coverage=false} --json --outputFile=$OUT/e2e/unit.json" &
  pids+=($!)
  # shellcheck disable=SC2016 # the variables belong to the job
  job browser "$BUILT" /jobs/web.env 'npm run start --workspace=api >/tmp/api.log 2>&1 &
npm run preview --workspace=web -- --host 127.0.0.1 --port 5200 >/tmp/preview.log 2>&1 &
for _ in $(seq 1 90); do
  curl -sf http://127.0.0.1:3000/api/v1/health >/dev/null && curl -sf http://127.0.0.1:5200 >/dev/null && ready=1 && break
  sleep 2
done
status=1
if [ "${ready:-}" = 1 ]; then npm run test:e2e --workspace=web; status=$?; else tail -50 /tmp/api.log /tmp/preview.log; fi
pkill -u runner -f "dist/main.js|vite preview"
exit "$status"' &
  pids+=($!)
fi
wait "${pids[@]}"

phase 'collecting'
# A quick look runs only some spec files, so there is nothing to count.
[ -z "${ONLY:-}${SPECS:-}" ] || exit 0
mkdir -p /tests/groups && cp "$OUT"/e2e/api-e2e-*.json /tests/groups/ 2>/dev/null
start=$SECONDS passed=true
(cd "$CODE" && node scripts/check-e2e-groups.mjs /tests/groups "$GROUPS_E2E") >"$OUT/every-spec-ran.log" 2>&1 || passed=false
record every-spec-ran "$passed" "$((SECONDS - start))"
