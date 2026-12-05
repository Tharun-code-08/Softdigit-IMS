# Platform Control Center: release 0 findings

Date: 2026-12-05. Scope: what the platform admin can do today, checked against the code, and the safety gaps to fix before the larger releases. Every point says whether it is **verified** (read in code or run in a test), an **assumption**, or a **decision**.

## 1. Who is a platform admin

- **Verified.** `PlatformAdminGuard` (`apps/api/src/modules/platform/platform-admin.guard.ts`) admits a request only when:
  1. the token is not a tenant support-session token;
  2. the signed-in email, trimmed and lower-cased, exactly equals one entry of `PLATFORM_ADMIN_EMAILS` (also trimmed and lower-cased; an email that merely contains an allowed address does not match);
  3. the account exists, is active, is not deleted and has two-step verification on (`mfaEnabled`), read from the database on every request. Set `PLATFORM_ADMIN_MFA_REQUIRED=false` to turn the last check off (local development only).
- **Verified.** Unit tests in `platform-admin.guard.spec.ts`, and e2e tests in `test/platform-admin-access.e2e-spec.ts` (case and padding match, a tenant owner refused, an admin without two-step refused with `PLATFORM_ADMIN_MFA_REQUIRED` and admitted once it is on).
- **Decision.** No admin roles in this phase. Exactly the two approved emails, held only in production configuration; never in code, fixtures, screenshots or logs.

### Deploy prerequisite

Two-step verification is now required by default. **Both admin accounts must turn it on (main app, Settings, Security) before this release is deployed**, or they are refused by every `/platform` route. Rollback without a code change: set `PLATFORM_ADMIN_MFA_REQUIRED=false` and restart the API.

## 2. Verified email

- **Verified.** `User` has no `emailVerified` column. An allowlisted email can still only reach an account through a proven inbox:
  - `assertNotPlatformAdminEmail` refuses an allowlisted email at tenant creation and at invite, so no one can create an account with it on someone else's behalf;
  - self sign-up requires an emailed one-time code, and Google sign-in returns a verified Google email.
- **Known limit (assumption about operations).** An account created with an admin email *before* the reservation check existed would not have been proven. Check once in production that each admin account was created by sign-up or Google sign-in.

## 3. Company suspension is not enforced at sign-in

- **Verified.** `Company.isActive = false` is not checked at sign-in (`chooseSignInCompany` does not filter on it) or in `JwtStrategy` (`jwt.strategy.ts` checks only `user.isActive` and onboarding).
- **Verified.** `subscriptionStatus = SUSPENDED` (outside a trial) makes the workspace read-only through the global `SubscriptionWriteGuard` (`modules/billing/guards/subscription-write.guard.ts`). Reads and sign-in still work.
- **Decision.** Release 4 adds one enforcement point used by sign-in, token refresh, workspace switch and the JWT strategy, with e2e tests that a suspended company is refused on all four and restored on reactivation. Until then, "suspend" in the admin means "read-only", and the admin screens must say so.
- **Fixed in release 4.** One decision (`common/auth/company-suspension.ts`: closed when `suspendedAt` is set or `isActive = false`) is used at sign-in (every method, through `issueSessionForUser`; a person with another open workspace lands there), at token refresh, at workspace switch, and on every request by the global `CompanySuspensionGuard`, which also covers existing access tokens and API keys. Refusals are 403 `WORKSPACE_SUSPENDED`. Suspending also ends the company's open sessions. Billing's `SUSPENDED` status is separate and still means read-only. Platform support sessions (read-only) and sign-out stay allowed. **Verified** in `test/platform-lifecycle.e2e-spec.ts`; a probe with the guard check removed failed that test.

## 4. Audit trail

- **Verified, changed in this release.** `PlatformAuditLog` was in the schema but never written. It is now the canonical platform trail:
  - every `PlatformAuditService.logPlatformAction` call writes it first (admin, email, company, platform action, reason, outcome, before and after values with secrets redacted, request ID, IP, user agent), then writes the tenant's own `AuditLog` copy as before;
  - platform-admin sign-ins are recorded (`platform_admin_sign_in`);
  - the table has forced row-level security with SELECT and INSERT policies for system access only. There is no UPDATE or DELETE policy, so rows cannot be changed or removed through the application role (e2e test: `updateMany` and `deleteMany` affect 0 rows, and a tenant-scoped read sees nothing).
- **Backfill.** Migration `20270223000000_platform_audit_trail` copies earlier tenant `AuditLog` rows that carry `platformAction`. History before the first such row is not available; the audit screen (release 3) will state the date it is complete from.
- **Gaps (verified by reading the controllers; fix when each screen is built).** These platform write routes do not write the platform trail:

  | Route | Today | Fix in |
  |---|---|---|
  | `POST platform/email-previews/send` | no audit | **fixed in release 7**: `platform_email_preview_send` (ids, sent and failed counts; no recipient) |
  | `DELETE platform/email-suppressions/:email` | no audit | **fixed in release 7**: replaced by `POST platform/email-suppressions/:email/remove` with a required reason and request ID, written as `platform_email_suppression_remove` with a masked address and a hashed reference, never the address itself. Complaints can no longer be removed (409). The `DELETE` route had no caller and is gone. |
  | `POST platform/workspace-mail/:companyId/pause`, `/resume` | no audit for pause or resume | **fixed in release 7**: required reason and request ID, `platform_workspace_mail_pause` / `_resume` on the platform trail and a copy in the workspace's own `AuditLog` (e2e verified). The pause reason the owner sees no longer contains the admin's email address. |
  | `PUT platform/tenant-usage/:companyId/alert-policy`, `/quotas`, `/rate-policy`; `POST .../alerts/:id/acknowledge` | tenant `AuditLog` only (`logRequired`) | **fixed in release 4**: also `platform_tenant_usage_set` on the platform trail (e2e verified) |
  | `POST support-sessions`, `/:id/activate`, `/:id/end` | tenant `AuditLog` only | release 5. Release 4 fixed a related bug: the tenant row for activate, expiry and end was written from the operator's own company scope, so RLS refused it and the first activate failed with a database error (the status changed, the audit row was lost). It is now written with system access (e2e verified). **Release 5:** the Control Center's own routes write the platform trail (`POST platform/support-sessions` as `platform_support_session_request`, `POST platform/support-sessions/:id/end` as `platform_support_session_end`). The same RLS bug also broke `POST support-sessions` (the web app's request form): every request failed with `DATABASE_ERROR`. Fixed and e2e verified. The operator's own `/:id/activate` and `/:id/end` still write the tenant `AuditLog` only; activation happens in the web app, where the data is read. |

- **Release 6.** The AI Command Center's writes (`PUT platform/ai/controls`, `PUT platform/ai/tenants/:companyId`) write the platform trail as `platform_ai_controls_set`, `platform_ai_emergency_stop` and `platform_ai_tenant_set`, with a required reason and request ID. A tenant setting is also copied to that tenant's `AuditLog`, without the reason (e2e verified).

- **Release 7.** System Operations and Configuration Center writes all take a reason and a request ID, run once, and write the platform trail: `platform_ops_check_run`, `platform_job_retry`, `platform_queue_pause` / `_resume`, `platform_ops_alert_acknowledge`, `platform_ops_alert_rules_set`, `platform_feature_flag_kill`, `platform_workflow_rollback`. Opening a failed job's stack is recorded as `platform_job_failure_view`. Job and queue actions have no tenant copy (they are platform actions, and a job's tenant is not always known).
- **Still open (release 7).** `PUT platform/tenant-usage/:companyId/quotas` and `/rate-policy` take no reason: they write `platform_tenant_usage_set` without one. The admin Limits page therefore only previews a change; it does not save.
- **Release 8.** Refused and failed platform changes are now recorded. A global interceptor writes `platform_request_failed`, with outcome `denied` (401 and 403) or `failed`, the route pattern, status and error code, and never the request body (e2e verified). Requests refused by `PlatformAdminGuard` itself (non-admins, admins without two-step) are recorded as security events in `platform_security_events`, without email addresses. Incident and maintenance writes are audited (`platform_incident_*`, `platform_maintenance_*`), and opening the raw security events is recorded as `platform_security_view`. **Disclosed gap:** refused and failed changes before release 8 were not recorded.
- **Release 8, personal data.** The `USER_NOT_FOUND` sign-in log line carried the attempted email address. It no longer does.
- **Still open (release 8).**
  - `job_failures` keeps the raw job data indefinitely (screens redact it).
  - `audit_logs` has no retention job.
  - Throttler 429 refusals are not stored as events.
- **Release 9 follow-ups** (`release-9-followups.md`).
  - Closed: `job_failures` keeps references only, and rows are deleted after `JOB_FAILURE_RETENTION_DAYS` (default 30).
  - Closed: `audit_logs` can be given a retention period with `AUDIT_LOG_RETENTION_DAYS`. It stays off by default, a legal decision.
  - Closed: 429 refusals are stored as `rate_limited` security events, without request content.
  - **New finding, not fixed:** `job_failures` has no row-level security. Company filtering is done in code.
- **Release 9.** The customer read marker for support chat is one server-side value shared by web and mobile, and it only moves forward (e2e verified). The phone keeps the support draft and unsent messages in memory only and clears them on sign-out and on a workspace switch.

## 5. System access reachable from platform routes

- **Verified.** 11 of the 18 platform controllers call `TenantContext.runWithSystemAccess` (directly or in their local services). They are listed per route in `route-matrix.md`, column "System access".
- Every one of those routes sits behind `PlatformAdminGuard`, so the bypass is only reachable by an admin. The guard check happens before any handler code runs.
- **Rule for new work.** System access is used only after the guard, only for platform-wide reads or for writes the admin explicitly confirmed, and each write goes through `PlatformAuditService`.

## 6. Route count

- **Verified.** `apps/api/scripts/platform-route-matrix.ts` counts **85** handlers behind `PlatformAdminGuard`. An earlier exploratory count gave 104; it included tenant-scoped routes in the same modules that are not admin routes. The script output is the number to use.
- 17 admin routes are used by neither front end (listed in the matrix as "none"): metrics, configuration compatibility, email suppressions, invoice backfill, quotas, rate policy, storage, workflow clone and fields, workspace mail, queue health and stats, and ending a support session. These are the backend half of features with no screen; releases 3–7 give them screens or remove them.

## 7. Duplicate revenue logic

- **Verified.** `mrrForCompany` exists twice: `modules/platform/platform-subscriptions.service.ts` and `modules/platform-notifications/platform-revenue.service.ts`. They match today but can drift, and the overview (release 3) and MRR milestone notifications would then disagree. Release 3 moves it to one shared function.
- **Fixed in release 3.** Both now import `mrrForCompany` from `common/plans/mrr.ts`, covered by `mrr.spec.ts`. The tenant 360 view uses the same function.

## 8. Backups and rollback

- **Verified (inventory only).** `apps/api/src/modules/backup/` provides tenant backups (scheduled with `BACKUP_SCHEDULE_CRON`, encrypted, optionally to Google Drive) and a two-step restore (`restore/dry-run`, then `restore/apply` with a confirmation token). `scripts/backup-db.sh` dumps the whole database daily and keeps seven days; see `docs/BACKUP-RECOVERY-GUIDE.md`.
- **Not done here (operations task).** A restore drill on production infrastructure. Tharun should run one before release 2 (support data) and record the date.
- **Release 9 follow-ups.** `deploy/postgres/scripts/pg-restore-drill.sh` restores a dump into a scratch database, checks migrations, tables, forced RLS and key row counts, then drops it. It was verified against the test database only; the production drill is still to be run.

### Rollback notes for this release

- Migration `20270223000000_platform_audit_trail` only adds columns, indexes and policies to `platform_audit_log`, which nothing read before. To roll back the code, deploy the previous build; the extra columns are harmless. To remove them, see the rollback note at the end of the migration file.
- Two-step requirement: `PLATFORM_ADMIN_MFA_REQUIRED=false`, as above.

## 9. Baseline (run on 2026-12-05, with this release's changes)

| Check | Result |
|---|---|
| API `tsc --noEmit` | pass |
| API eslint on changed files | pass |
| API unit tests (`npx jest`) | 441 suites passed, 1 skipped; 3,818 tests passed, 10 skipped (the skips existed before this release) |
| API e2e: every spec that calls platform routes (17), plus `rls-coverage`, `assistant-allowance`, `assistant-stream` | 20 suites, 125 tests passed |
| Admin `tsc` and vitest | pass; 16 files, 88 tests |
| Web `tsc` and vitest | pass; 233 files, 1,212 tests |

Not run: the full API e2e suite (only the platform-related specs above), Playwright, the mobile app.
