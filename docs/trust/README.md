# Trust and security evidence

What a customer, auditor or VAPT firm can be shown, where it lives, and how to refresh it. The public summary is the
Security page (`/security`, content in `apps/web/src/lib/trust-content.ts`); update it whenever a row below changes.

| Evidence | Status (2026-12-03) | Where | Refresh |
|---|---|---|---|
| TLS grade (Qualys SSL Labs) | **B** on all hosts: Cloudflare still accepts TLS 1.0/1.1 | `evidence/<date>/external-scan.md`, `ssllabs-*.json` | `scripts/security/external-scan.sh` |
| Security headers (Mozilla Observatory) | **B+** marketing site, **D+** app | same | same |
| OWASP ZAP scans (local build) | Web baseline 0 fail / 7 warn; API active scan 0 fail / 5 warn (two real findings fixed) | `evidence/<date>/zap-summary.md`, `zap-*.{html,md,json}` | `scripts/security/zap-scan.sh` against staging |
| OWASP ASVS 5.0 L1 self-assessment | 32 met, 22 partial, 7 not met, 6 N/A, 3 unverified | `asvs-l1-self-assessment.md` (**internal**) | re-assess after fixes |
| Backup restore drill | **PASS** (schema copy; and 637 MB scaled copy restored in 9 s) | `evidence/<date>/restore-drill-*.md` | `scripts/security/restore-drill.sh` on the production host, monthly |
| OpenSSF Scorecard | Workflow added; results kept as an artifact while the repo is private | `.github/workflows/scorecard.yml` | weekly + on push |
| OpenSSF Best Practices badge | Answers prepared; **blocked until the repo is public** | `openssf-best-practices.md` | once |
| Privacy policy (DPDP Act 2023 / Rules 2025) | Updated, effective 17 Dec 2026 | `apps/web/src/pages/PrivacyPolicyPage.tsx` | on any change in processing |
| Data Processing Agreement | **Draft**, needs legal review | `data-processing-agreement.md` | |
| Udyam / DPIIT | Not filed; guide ready | `udyam-dpiit-registration.md` | |
| Vulnerability disclosure | `SECURITY.md`, `/.well-known/security.txt` (expires 2027-12-01), `/security#disclosure` | | renew `Expires` yearly |
| Independent VAPT (CERT-In empanelled) | Planned | | yearly and after major changes |

## Fix before the VAPT (in this order)

1. **Cloudflare:** SSL/TLS > Edge Certificates > Minimum TLS Version = 1.2 (SSL Labs B to A). Align the HSTS setting
   there with the repo (two years, `includeSubDomains`).
2. **Password policy** (ASVS V6.2.4/V6.2.5): drop the letter+number+symbol rule, check new passwords against a
   common-password list.
3. **Access tokens survive logout** for up to 15 minutes (V7.4.1): add a session id to the JWT and check it.
4. **Routes default to open** for any signed-in user when they declare no permission (V8.1.1), and `shop:read` lets
   the lowest roles read supplier payments.
5. **Email template HTML is not sanitised** (V1.3.1).
6. **`GET /suppliers/confirm-deletion` deletes** (V3.5.3): make it a POST.
7. **Cookies:** `__Host-`/`__Secure-` prefixes, `Secure` regardless of `NODE_ENV` (V3.3.1).
8. **Production runs from a git checkout** with `.git` on the server (V13.4.1): ship a build artefact.
9. **A real CSP** with `script-src` for the SPA (needs testing with Google sign-in, Turnstile, Razorpay, GA).
10. **Dependency policy:** write down fix time frames (e.g. critical 7 days, high 30 days) and add `npm audit
    --audit-level=high` to CI (V15.1.1).

Details and file references for each are in `asvs-l1-self-assessment.md`.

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
