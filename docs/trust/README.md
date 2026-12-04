# Trust and security evidence

What a customer, auditor or VAPT firm can be shown, where it lives, and how to refresh it. The public summary is the
Security page (`/security`, content in `apps/web/src/lib/trust-content.ts`); update it whenever a row below changes.

| Evidence | Status (2026-12-03) | Where | Refresh |
|---|---|---|---|
| TLS grade (Qualys SSL Labs) | **B** on all hosts: Cloudflare still accepts TLS 1.0/1.1 | `evidence/<date>/external-scan.md`, `ssllabs-*.json` | `scripts/security/external-scan.sh` |
| Security headers (Mozilla Observatory) | **B+** marketing site, **D+** app | same | same |
| OWASP ZAP scans (local build) | Web baseline 0 fail / 7 warn; API active scan 0 fail / 5 warn (two real findings fixed) | `evidence/<date>/zap-summary.md`, `zap-*.{html,md,json}` | `scripts/security/zap-scan.sh` against staging |
| OWASP ASVS 5.0 L1 self-assessment | After fixes: 44 met, 17 partial, **0 not met**, 6 N/A, 3 unverified (first pass: 32 / 22 / 7) | `asvs-l1-self-assessment.md` (**internal**) | re-assess after each fix batch |
| Backup restore drill | **PASS** (schema copy; and 637 MB scaled copy restored in 9 s) | `evidence/<date>/restore-drill-*.md` | `scripts/security/restore-drill.sh` on the production host, monthly |
| OpenSSF Scorecard | Workflow added; results kept as an artifact while the repo is private | `.github/workflows/scorecard.yml` | weekly + on push |
| OpenSSF Best Practices badge | Answers prepared; **blocked until the repo is public** | `openssf-best-practices.md` | once |
| Privacy policy (DPDP Act 2023 / Rules 2025) | Updated, effective 17 Dec 2026 | `apps/web/src/pages/PrivacyPolicyPage.tsx` | on any change in processing |
| Data Processing Agreement | **Draft**, needs legal review | `data-processing-agreement.md` | |
| Udyam / DPIIT | Not filed; guide ready | `udyam-dpiit-registration.md` | |
| Anti-automation (rate limits, lockout, captcha) | Documented | `anti-automation.md` | when a limit changes |
| Dependency policy | Fix time frames in `SECURITY.md`; CI fails on high/critical production advisories | `.github/workflows/ci.yml` (Dependency audit) | every push |
| Vulnerability disclosure | `SECURITY.md`, `/.well-known/security.txt` (expires 2027-12-01), `/security#disclosure` | | renew `Expires` yearly |
| Independent VAPT (CERT-In empanelled) | Planned | | yearly and after major changes |

## Fix before the VAPT

Done on 3 December 2026 (details and tests in `asvs-l1-self-assessment.md`, "Fixes made"):

- Password policy: no letter/number/symbol rule, 10,000 common passwords refused, not the account email, at most 72
  bytes (V6.2.4, V6.2.5, V6.2.8).
- Access tokens carry their session id and stop working at logout or revocation; signing in again ends the session
  of an old cookie; JWT algorithm pinned (V7.4.1, V7.2.4, V9.1.2).
- Every route of every controller declares who may call it (test-enforced); `pdf/health` is platform-admin only
  (V8.1.1, V8.2.1, partly).
- Tenant email template HTML sanitised on save and render (V1.3.1).
- Supplier deletion by POST after a preview page, no longer a GET link (V3.5.3).
- `__Host-`/`__Secure-` cookie names; `Secure` whenever served over HTTPS (V3.3.1).
- Change-password counts toward the lockout; CSRF Origin check fails closed in production; API CSP
  `default-src 'none'`; nginx refuses dotfiles; dependency policy and `npm audit` gate; anti-automation doc.

Done on 4 December 2026:

- Supplier bills and supplier payments have their own read permissions, `supplier_bill:read` and
  `supplier_payment:read` (V8.2.1, partly). EMPLOYEE, SALES and VIEWER no longer see them: not the lists, detail
  pages, PDFs or email history, the payables part of the finance overview, supplier statements, the
  supplier-outstanding report, the bills embedded in goods receipt and purchase order details, or the dashboard's
  cash-available figure (receipts less supplier payments). Every other role that could read them still can
  (owner, admin, inventory manager, purchase manager, warehouse staff, accountant). The migration
  `20270215000000_supplier_bill_payment_read` grants the new permissions to those roles, to companies' edited copies
  of those roles, and to existing API keys that hold `shop:read` (a key still never exceeds its creator's role).
- Customer payments (receipts) have their own read permission, `customer_payment:read` (V8.2.1, partly), held by
  owner, admin, inventory manager, purchase manager and accountant. EMPLOYEE, SALES, VIEWER and WAREHOUSE_STAFF
  (warehouse staff keep supplier bills and payments) no longer see the payment list and detail pages, payment PDFs and
  email history, the payments on an invoice's page, customer statements, or the money received this month on the
  finance overview; the dashboard's cash-available figure now needs both payment permissions. Migration
  `20270216000000_customer_payment_read`, same pattern as above. A supplier bill's page likewise leaves out its
  payments without `supplier_payment:read`.
- Decided to stay on `shop:read`: invoices and sales orders (sales staff raise and look them up). Invoice status and
  paid total still show to those roles; only the payment records are left out.
- Till and cash-count totals also need `customer_payment:read`, since they are customer payments added up: the money
  on till shifts and store days (takings by method, expected cash, the count and the difference), the POS day
  summary's money taken, the daily-sales report's cash/UPI/card/other columns (empty, not zero), the cash closing
  report and the consolidated dashboard's cash summary. Shifts and store days still open, close and list without
  it: the count is blind, and the server asks for a reason without saying by how much the cash is out. No
  migration: the permission already exists.

Still to do, in this order:

1. **Cloudflare (you):** SSL/TLS > Edge Certificates > Minimum TLS Version = 1.2 (SSL Labs B to A). Align the HSTS
   setting there with the repo (two years, `includeSubDomains`).
2. **Ship a build artefact instead of a git checkout** for the API (V13.4.1): `.git` is still on the server and
   readable by the API process. The web and admin roots are already build copies.
3. **A real CSP** with `script-src` for the SPA (needs browser testing with Google sign-in, Turnstile, Razorpay, GA).
4. **Staging check of the cookie change:** after deploying, sign in on staging over HTTPS and confirm the browser
   holds `__Host-csrf_token` and `__Secure-session_id`, and that a session from before the deploy keeps working.

## Notes from the restore drill

- `scripts/backup-db.sh` must run as a role that is a superuser or has `BYPASSRLS`: the tenant tables use `FORCE ROW
  LEVEL SECURITY`, and `pg_dump` refuses to dump them otherwise (it fails loudly, so a misconfigured role shows up as
  "Backup failed" in `backup.log`, not as a silently empty backup).
- A dump does not contain roles. On a fresh server, create the `retail_app` role (`docs/DEPLOYMENT.md`, "Database
  roles") **before** restoring, or the `GRANT` statements in the dump stop the restore.
- `scripts/restore-test.sh` now stops on the first SQL error; before this change it hid errors and could report
  success for a half-restored database.
- The 24-hour data-loss window (RPO) comes from the daily cron; enable WAL archiving
  (`deploy/postgres/scripts/pg-restore-pitr.sh`) to shrink it.
