# OWASP ZAP scans, 2026-12-03

Generated with `scripts/security/zap-scan.sh` (image `ghcr.io/zaproxy/zaproxy:stable`) against a local build of the
`deploy` branch (`cb9fde2` plus this change set): API on Node 22 with PostgreSQL 16 and Redis 7, web app served with
`vite preview`. No production system was scanned. Full reports: `zap-web.*`, `zap-api.*`.

| Scan | What it does | Result |
|---|---|---|
| Baseline (web app) | Spider + AJAX spider, passive rules only | **0 fail**, 7 warn, 55 pass |
| API scan | Imports the OpenAPI document (1,222 operations) and runs ZAP's active rules (SQL injection, XSS, path traversal, command injection, SSTI, XXE, SSRF to cloud metadata, Log4Shell, ...), unauthenticated | **0 fail**, 5 warn, 111 pass |

## Warnings and what was done

| Warning | Verdict |
|---|---|
| Missing anti-clickjacking, `X-Content-Type-Options`, CSP (web, 10020/10021/10038) | Artefact of `vite preview`, which sends no headers. Production sends `X-Frame-Options`, `nosniff` and a CSP (see `headers-*.txt`). The CSP has no `script-src` yet: tracked in `docs/trust/README.md` ("A real CSP") |
| Application error disclosure / server error (500) on `auth/refresh`, `auth/login` | The local web origin was not on the CORS allowlist, and **a rejected CORS origin answered 500 with a stack trace in the logs**. Fixed: it now answers 403 (`apps/api/src/main.ts`) |
| Server error (500) on supplier portal, Google onboarding, password reset, postal codes | Features this local stack leaves unconfigured (`SUPPLIER_PORTAL_SECRET`, Google OAuth, SMTP, the external postal-code service). Production configures them; confirm on staging that each answers 4xx for bad input |
| `X-Powered-By: Express` on some error responses (10037) | Requests rejected by the body parser before helmet ran. Fixed: `app.disable('x-powered-by')` |
| Cookie without HttpOnly (10010), `auth/onboarding/configuration` | The double-submit CSRF cookie, which the browser script must read. By design |
| Unexpected Content-Type (100001), client error responses (100000) | Unauthenticated requests correctly refused with 401/403/404 |
| CSP `style-src 'unsafe-inline'` (10055) | The one API HTML page (Google sign-in return) allows inline styles; low risk, it has `default-src 'none'` |
| Suspicious comments in vendor bundles (10027) | Comments inside third-party libraries (TanStack Query, React Router); nothing sensitive |

## Limits

- Unauthenticated only: logged-in functionality, authorisation between roles and tenant isolation were not exercised.
  The VAPT must test those with accounts for at least two tenants and every role.
- Local hosting differs from production (Cloudflare, nginx); production TLS and headers are covered by
  `external-scan.md`.
