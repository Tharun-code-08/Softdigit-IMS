#!/usr/bin/env bash
# Restore drill: proves a logical backup can actually be restored, then throws the copy away.
#
# It restores the dump into a new scratch database (never the live one), checks it, prints a report and drops the
# scratch database. Nothing in the live database is changed. The report holds counts and names only, no row data.
#
# Checks (any failure exits 1 and runs ALERT_CMD, like the other backup scripts):
#   1. The dump's checksum matches (when a .sha256 file sits next to it; required unless DRILL_ALLOW_NO_CHECKSUM=1).
#   2. pg_restore finishes without errors.
#   3. Every Prisma migration in the live database is in the restored copy, and none is half-applied.
#   4. The same tables exist, and the same tables have forced row-level security (tenant isolation survives a restore).
#   5. Key tables are not empty in the copy when they are not empty in the live database.
# Row counts per key table are compared and reported. A copy can have fewer rows than live (writes after the dump),
# never more; more is a failure.
#
# Usage (as a role that can create databases, e.g. postgres):
#   sudo -u postgres ENV_FILE=/etc/retail-ims/postgres-backup.env ./pg-restore-drill.sh [dump_file]
# Environment:
#   PGDATABASE                 the live database to compare with (from ENV_FILE; default retail_ims)
#   DRILL_KEEP=1               keep the scratch database for inspection (drop it yourself afterwards)
#   DRILL_ALLOW_NO_CHECKSUM=1  accept a dump without a .sha256 file (e.g. one copied by hand)
#   DRILL_REPORT               where to write the report (default ${LOG_DIR}/restore-drill-<time>.txt)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck disable=SC1091
source "${SCRIPT_DIR}/lib.sh"

require_cmd pg_restore
require_cmd psql
require_cmd createdb
require_cmd dropdb

DUMP_FILE="${1:-${LOGICAL_DIR}/latest.dump}"
LIVE_DB="${PGDATABASE}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
SCRATCH_DB="${LIVE_DB}_drill_$(date -u +%Y%m%d%H%M%S)"
REPORT="${DRILL_REPORT:-${LOG_DIR}/restore-drill-${STAMP}.txt}"
KEY_TABLES=(companies users _prisma_migrations audit_logs platform_audit_logs products invoices stock_movements support_conversations)

[[ "$SCRATCH_DB" != "$LIVE_DB" ]] || fail "Scratch database name equals the live database; refusing"
[[ -f "$DUMP_FILE" ]] || fail "Dump file not found: $DUMP_FILE"

mkdir -p "$(dirname "$REPORT")"
: >"$REPORT"
chmod 640 "$REPORT" 2>/dev/null || true
report() { echo "$*" | tee -a "$REPORT"; }
problems=0
problem() { report "FAIL: $*"; problems=$((problems + 1)); }

cleanup() {
  if [[ "${DRILL_KEEP:-0}" == "1" ]]; then
    log "Keeping scratch database ${SCRATCH_DB} (DRILL_KEEP=1); drop it with: dropdb ${SCRATCH_DB}"
  else
    dropdb --if-exists "$SCRATCH_DB" >/dev/null 2>&1 || log "WARN: could not drop ${SCRATCH_DB}; drop it by hand"
  fi
}
trap cleanup EXIT

q() { psql -X -v ON_ERROR_STOP=1 -At -d "$1" -c "$2"; }
exists() { [[ "$(q "$1" "SELECT to_regclass('public.\"$2\"') IS NOT NULL")" == "t" ]]; }

report "Restore drill ${STAMP}"
report "  dump:     $(readlink -f "$DUMP_FILE" 2>/dev/null || echo "$DUMP_FILE") ($(du -h "$DUMP_FILE" | cut -f1))"
report "  dump age: $(( ($(date +%s) - $(stat -c %Y "$DUMP_FILE" 2>/dev/null || stat -f %m "$DUMP_FILE")) / 3600 ))h"
report "  live:     ${LIVE_DB} (read-only comparison)"
report "  scratch:  ${SCRATCH_DB}"

# 1. Checksum.
if [[ -f "${DUMP_FILE}.sha256" ]]; then
  # The .sha256 file names the dump by the path it had when written: try that, then the dump's own folder.
  if sha256sum -c "${DUMP_FILE}.sha256" >/dev/null 2>&1 \
    || (cd "$(dirname "$DUMP_FILE")" && sed "s#  .*/#  #" "$(basename "$DUMP_FILE").sha256" | sha256sum -c - >/dev/null 2>&1); then
    report "OK:   checksum matches"
  else
    fail "Restore drill FAILED: checksum of ${DUMP_FILE} does not match; the file is damaged or was changed"
  fi
elif [[ "${DRILL_ALLOW_NO_CHECKSUM:-0}" == "1" ]]; then
  report "WARN: no checksum file; accepted because DRILL_ALLOW_NO_CHECKSUM=1"
else
  fail "No checksum file ${DUMP_FILE}.sha256 (set DRILL_ALLOW_NO_CHECKSUM=1 for a dump copied by hand)"
fi

# 2. Restore.
createdb "$SCRATCH_DB"
started=$(date +%s)
if pg_restore --no-owner --no-privileges --exit-on-error --jobs="$(nproc 2>/dev/null || echo 2)" -d "$SCRATCH_DB" "$DUMP_FILE" 2>>"$REPORT"; then
  report "OK:   restored in $(( $(date +%s) - started ))s"
else
  problem "pg_restore failed after $(( $(date +%s) - started ))s (errors above)"
  fail "Restore drill FAILED: the dump could not be restored. Report: ${REPORT}"
fi

# 3. Migrations.
if exists "$SCRATCH_DB" _prisma_migrations; then
  half=$(q "$SCRATCH_DB" "SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL")
  [[ "$half" == "0" ]] && report "OK:   no half-applied migrations" || problem "${half} half-applied migration(s) in the copy"
  missing=$(comm -23 \
    <(q "$LIVE_DB" "SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL ORDER BY 1") \
    <(q "$SCRATCH_DB" "SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL ORDER BY 1") | wc -l)
  latest=$(q "$SCRATCH_DB" "SELECT max(migration_name) FROM _prisma_migrations WHERE finished_at IS NOT NULL")
  if [[ "$missing" == "0" ]]; then
    report "OK:   all live migrations present (latest ${latest})"
  else
    # Expected only when a migration was deployed after the dump was taken.
    problem "${missing} migration(s) applied live are not in the copy (latest in copy: ${latest}); was a migration deployed after this dump?"
  fi
else
  problem "the copy has no _prisma_migrations table"
fi

# 4. Tables and row-level security.
TABLES_SQL="SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r','p') ORDER BY 1"
RLS_SQL="SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r','p') AND c.relrowsecurity AND c.relforcerowsecurity ORDER BY 1"
table_gap=$(comm -3 <(q "$LIVE_DB" "$TABLES_SQL") <(q "$SCRATCH_DB" "$TABLES_SQL") | wc -l)
tables=$(q "$SCRATCH_DB" "$TABLES_SQL" | wc -l)
[[ "$table_gap" == "0" ]] && report "OK:   same ${tables} tables as live" || problem "${table_gap} table(s) differ between live and the copy"
rls_gap=$(comm -23 <(q "$LIVE_DB" "$RLS_SQL") <(q "$SCRATCH_DB" "$RLS_SQL"))
rls=$(q "$SCRATCH_DB" "$RLS_SQL" | wc -l)
if [[ -z "$rls_gap" ]]; then
  report "OK:   forced row-level security on the same ${rls} tables"
else
  problem "forced row-level security missing in the copy on: $(echo "$rls_gap" | tr '\n' ' ')"
fi

# 5. Key tables: counts only.
report ""
report "$(printf '%-28s %12s %12s' table live copy)"
for t in "${KEY_TABLES[@]}"; do
  if ! exists "$LIVE_DB" "$t"; then continue; fi
  if ! exists "$SCRATCH_DB" "$t"; then problem "table ${t} missing in the copy"; continue; fi
  live=$(q "$LIVE_DB" "SELECT count(*) FROM \"$t\"")
  copy=$(q "$SCRATCH_DB" "SELECT count(*) FROM \"$t\"")
  report "$(printf '%-28s %12s %12s' "$t" "$live" "$copy")"
  if [[ "$copy" -gt "$live" ]]; then problem "${t}: the copy has more rows than live"; fi
  if [[ "$live" -gt 0 && "$copy" -eq 0 ]]; then problem "${t}: empty in the copy"; fi
done
report ""

if [[ "$problems" -gt 0 ]]; then
  fail "Restore drill FAILED with ${problems} problem(s). Report: ${REPORT}"
fi
log "Restore drill OK in $(( $(date +%s) - started ))s. Report: ${REPORT}"
