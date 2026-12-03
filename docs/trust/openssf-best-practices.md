# OpenSSF Best Practices badge: answers for the "passing" level

The badge is free and self-certified at <https://www.bestpractices.dev>. Sign in with the GitHub account that owns
the repository, choose **Add project**, enter `https://github.com/Tharun-code-08/Softdigit-IMS`, and fill in the form
with the answers below (each answer needs a short justification, usually a URL). The form saves as you go.

## Blocker: the repository must be public

`repo_public` is a MUST: the badge is for open-source projects whose source anyone can read. The repository is
**private** today, so the badge cannot be earned yet. Before you make it public:

1. Fix or move the internal gap lists in `docs/trust/asvs-l1-self-assessment.md` (they point at unfixed weaknesses).
2. Check the full git history for secrets (for example with `gitleaks detect`) and rotate anything found.
3. Decide that AGPL-3.0 is the licence you want published (it is what `LICENSE` says).

Making it public also turns on CodeQL (`codeql.yml`) and Scorecard publishing (`scorecard.yml`), which are gated on
visibility.

## Answers

Status: **Met** = can be answered Met today with the evidence given; **Gap** = fix first; **Public** = Met once the
repository is public.

### Basics

| Criterion | Status | Evidence / justification |
|---|---|---|
| `description_good` | Met | `README.md` opening section |
| `interact` | Met | README (how to run), `CONTRIBUTING.md`, GitHub issues and discussions |
| `contribution` | Met | `CONTRIBUTING.md` |
| `contribution_requirements` | Met | `CONTRIBUTING.md` (tests, lint, typecheck, PR description) |
| `floss_license` / `floss_license_osi` | Met | AGPL-3.0-only, OSI approved (`LICENSE`, `package.json`) |
| `license_location` | Met | `LICENSE` in the repository root |
| `documentation_basics` | Met | `README.md`, `docs/` |
| `documentation_interface` | Met | OpenAPI document generated from the API (`/api/docs` when Swagger is enabled) |
| `sites_https` | Met | Project site and repository are HTTPS only |
| `discussion` | Public | GitHub issues and discussions (searchable, URL-addressable) |
| `english` | Met | All documentation is in English |
| `maintained` | Met | Commits merged daily |

### Change control

| Criterion | Status | Evidence / justification |
|---|---|---|
| `repo_public` | **Gap** | Repository is private (see blocker) |
| `repo_track` / `repo_interim` / `repo_distributed` | Met | Git on GitHub; every change is a pull request |
| `version_unique` | **Gap** | No release identifiers: there are no git tags. Tag each production deploy (e.g. `v2026.12.03`) from `deploy.yml` |
| `version_semver` / `version_tags` | Gap (suggested) | Same fix as above |
| `release_notes` | **Gap** | `CHANGELOG.md` exists but its last entry is 2026-10-28; keep it current per release |
| `release_notes_vulns` | Gap | Mark security fixes in the changelog (and link the GitHub security advisory) |

### Reporting

| Criterion | Status | Evidence / justification |
|---|---|---|
| `report_process` / `report_tracker` | Public | GitHub issues |
| `report_responses` / `enhancement_responses` | Met | Issues are answered (keep it that way: most reports in the last 6–12 months need a response) |
| `report_archive` | Public | GitHub issues are a public archive |
| `vulnerability_report_process` | Met | `SECURITY.md`; `/.well-known/security.txt`; `/security#disclosure` |
| `vulnerability_report_private` | Met | GitHub private vulnerability reporting and email (`SECURITY.md`) |
| `vulnerability_report_response` | Met | `SECURITY.md` promises acknowledgement within a few days (the criterion is 14 days) |

### Quality

| Criterion | Status | Evidence / justification |
|---|---|---|
| `build` / `build_common_tools` / `build_floss_tools` | Met | `npm ci && npm run build` (npm, TypeScript, Vite, Nest CLI, all FLOSS) |
| `test` / `test_invocation` | Met | `npm test` per workspace, `npm run ci:local`; documented in README "Testing" |
| `test_most` / `test_continuous_integration` | Met | Unit, integration (real PostgreSQL + Redis) and Playwright suites in `.github/workflows` |
| `test_policy` / `tests_are_added` / `tests_documented_added` | Met | `CONTRIBUTING.md` step 3: "Add or update tests for behavior changes"; PRs show it |
| `warnings` / `warnings_fixed` / `warnings_strict` | Met | ESLint and `tsc --noEmit` in CI, failing on errors (`ci.yml`, `ci-quality-gate.yml`) |

### Security

| Criterion | Status | Evidence / justification |
|---|---|---|
| `know_secure_design` / `know_common_errors` | Met (self-declared) | The primary developer must know secure design and the common errors (OWASP Top 10). Evidence: `docs/trust/asvs-l1-self-assessment.md` |
| `crypto_published` / `crypto_floss` | Met | Node.js `crypto` (AES-256-GCM), bcrypt, jsonwebtoken; no home-made crypto |
| `crypto_call` | Met | Crypto through standard libraries only |
| `crypto_keylength` / `crypto_working` / `crypto_weaknesses` | Met | AES-256-GCM, HMAC-SHA-256, bcrypt. (Remove RSA-SHA1 acceptance in SNS signature checks to keep `crypto_weaknesses` clean; see ASVS V11 notes) |
| `crypto_pfs` | Met | TLS 1.2/1.3 with forward secrecy (SSL Labs report, `docs/trust/evidence/`) |
| `crypto_password_storage` | Met | bcrypt (`apps/api/src/common/auth`) |
| `crypto_random` | Met | `crypto.randomBytes` / `randomUUID` for tokens |
| `delivery_mitm` / `delivery_unsigned` | Met | Delivered over HTTPS from GitHub and npm; no unsigned hash downloads over HTTP |
| `vulnerabilities_fixed_60_days` / `vulnerabilities_critical_fixed` | Met | `npm audit`: 0 high/critical (2026-12-03); Dependabot weekly |
| `no_leaked_credentials` | Check | Run `gitleaks detect` over the full history before going public |
| `static_analysis` / `static_analysis_common_vulnerabilities` / `static_analysis_often` | Public | CodeQL on every push and PR (`codeql.yml`) runs once the repository is public |
| `static_analysis_fixed` | Met | Fix CodeQL alerts as they appear |
| `dynamic_analysis` | Met | OWASP ZAP baseline and API scans (`scripts/security/zap-scan.sh`, reports in `docs/trust/evidence/`) |
| `dynamic_analysis_unsafe` | N/A | TypeScript/JavaScript is memory-safe |
| `dynamic_analysis_enable_assertions` / `dynamic_analysis_fixed` | Met | Tests run with assertions; ZAP findings are triaged |

## After you get the badge

Add the badge to `README.md` (bestpractices.dev gives the Markdown) and update `apps/web/src/lib/trust-content.ts`.
