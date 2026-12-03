#!/usr/bin/env bash
# OWASP ZAP scans of the web app and the API, with the reports kept as evidence.
#
#   web: zap-baseline.py   spider + passive rules (headers, cookies, info leaks);
#                          no attack payloads
#   api: zap-api-scan.py   imports the API's OpenAPI document and runs ZAP's API
#                          rules against every operation; this one DOES send attack
#                          payloads (SQLi, XSS, path traversal ...) unauthenticated
#
# Point it at a local stack or at STAGING, never at production: the API scan is
# active and will create load and junk requests.
#
# Usage:
#   WEB_URL=http://host:4173 API_SPEC_URL=http://host:3000/api/docs-json \
#     scripts/security/zap-scan.sh
# The API needs Swagger enabled (see swaggerEnabled() in apps/api/src/main.ts).
# Reports: docs/trust/evidence/<UTC date>/zap-{web,api}.{html,json,md}
set -euo pipefail

WEB_URL="${WEB_URL:-http://127.0.0.1:4173}"
API_SPEC_URL="${API_SPEC_URL:-http://127.0.0.1:3000/api/docs-json}"
IMAGE="${ZAP_IMAGE:-ghcr.io/zaproxy/zaproxy:stable}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
OUT="${ROOT}/docs/trust/evidence/$(date -u +%Y-%m-%d)"
mkdir -p "$OUT"
chmod 777 "$OUT"   # the ZAP container runs as uid 1000 and writes the reports here

run_zap() {
  # Exit codes: 0 clean, 1 at least one FAIL, 2 at least one WARN, 3 error.
  # FAIL/WARN are findings to read, not script errors, so only 3 aborts.
  local rc=0
  docker run --rm --network host -v "${OUT}:/zap/wrk:rw" "$IMAGE" "$@" || rc=$?
  if [[ $rc -ge 3 ]]; then echo "ZAP failed (exit $rc)" >&2; exit "$rc"; fi
}

echo "ZAP baseline: ${WEB_URL}"
run_zap zap-baseline.py -t "$WEB_URL" -j -m 3 -I \
  -r zap-web.html -J zap-web.json -w zap-web.md

echo "ZAP API scan: ${API_SPEC_URL}"
run_zap zap-api-scan.py -t "$API_SPEC_URL" -f openapi -I \
  -r zap-api.html -J zap-api.json -w zap-api.md

echo "Reports in ${OUT}"
