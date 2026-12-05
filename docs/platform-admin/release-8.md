# Platform Control Center: release 8, Security and Incident Management

Date: 2026-12-05. Blueprint phases I (security, audit and data governance) and J (incident and status management). Release gate: privileged actions are traceable end to end.

Platform admins can now:

- see a refused or failed platform change on the audit trail, as well as a successful one;
- see refused Control Center requests, failed and unknown-address sign-ins, lockouts, two-step resets, session revocations, refresh-token reuse, support access and rate limits in one Security page, each figure with the record it comes from;
- get an alert when refused admin requests or failed sign-ins spike;
- read how long each store keeps data, and the list of data processors (`data-processors.md`);
- run an incident from an alert or by hand: owner and responders, status, internal timeline, links to alerts, support conversations and request IDs, customer updates through one approved path, a post-incident review and corrective actions with owners and due dates;
- schedule maintenance windows that show a banner only to the workspaces they affect.

There is **no public status page**, as the blueprint asks. The security view is a **visibility layer only**: it blocks nothing.

Each point says whether it is **verified** (run in a test or read in code), an **assumption**, or a **decision**.

## What shipped

### Audit outcomes: every privileged change ends in a record

- **Success.** Unchanged: every platform write already goes through `PlatformAuditService` with outcome `success` (releases 0 to 7).
- **Refused or failed** (new, verified by e2e). A global interceptor, `PlatformAuditOutcomeInterceptor`, watches non-GET routes guarded by `PlatformAdminGuard`. When the handler, a pipe or the service throws, it writes one `platform_audit_log` row:
  - action `platform_request_failed`, entity `PlatformRoute`, entity ID `METHOD /route/:pattern`;
  - outcome `denied` for 401 and 403, `failed` for everything else;
  - `newValues = { status, code }`, the company from the route parameters, and the reason when the body carried one;
  - **never the request body or the error message**, which can echo input.
  - It runs only for signed-in platform admins. A non-admin is refused by the guard before any handler runs, and is recorded as a security event instead (next section).
- **Searchable and unchangeable.** The trail is the existing `platform_audit_log`: filters and export on the audit screen (release 3), forced RLS with no UPDATE or DELETE policy.
- **Historical gap (disclosed).** Refused and failed changes before this release were not recorded. The audit page says so next to `platform_request_failed`.

### Security events: `GET platform/security/summary`, `/events`, `/retention`

- **New store `platform_security_events`** for what the product did not record before:

  | Kind | Written by |
  |---|---|
  | `platform_admin_denied` | `PlatformAdminGuard`, with a reason code (`NOT_PLATFORM_ADMIN`, `PLATFORM_ADMIN_MFA_REQUIRED`, `PLATFORM_SUPPORT_SESSION`, `PLATFORM_ALLOWLIST_UNSET`, ...) |
  | `sign_in_unknown_account` | sign-in for an address with no active account |
  | `account_locked` | the lockout alert in `AuthService` |
  | `sessions_revoked` | the user revoking their own sessions, or a workspace admin doing it |
  | `refresh_token_reuse` | reuse detection on refresh |

  - It holds the account ID, company ID, address, route without the query string, a short detail code and the request ID. **No email addresses, passwords or tokens** (verified by e2e: the stored rows of a refused request do not contain the user's email).
  - Writing an event never fails the request.
  - **Flood limit (decision).** At most 30 events per kind and address per minute on each server. Excess events are counted, not stored, and the page shows the count.
  - Kept 90 days, deleted by the scheduled health check.
- **The summary** reads every source and labels each section with it: security events, the tenant `audit_logs` (`LOGIN_FAILED` of known accounts), `users` (locked now), the platform trail (two-step resets, sessions ended by an admin), support sessions, and the throttler's tenant counters.
- **Opening the raw event list** is recorded as `platform_security_view` (first page only), without a tenant copy.
- **Spike alerts (new rules in the release 7 alert engine).** `platform_denied_hour` (20 an hour) and `sign_in_failures_hour` (100 an hour), both WARNING, both linking to `/security`. They need two checks in a row, like every other rule.

### Data governance

- **Retention per store**, served by `GET platform/security/retention` and shown on the Security page. Each row was checked against the code that writes or deletes the data:

  | Store | Kept |
  |---|---|
  | Platform audit trail | indefinitely; cannot be changed or removed by the application |
  | Tenant audit logs | indefinitely (no deletion job) |
  | Support conversation text | deleted `SUPPORT_RETENTION_DAYS` after the last message of a closed conversation; events kept without text |
  | Security events | 90 days |
  | Health check history | 14 days |
  | Operations alerts, AI usage, incidents | indefinitely |
  | Recorded job failures | indefinitely, **raw job data** (screens redact it) |
  | Application logs | outside the product |

- **Exports are restricted and logged.** The platform exports (audit trail, `platform_audit_export`; tenant configuration, `platform_config_export`) are behind the guard and audited. Release 8 adds no export.
- **Minimal personal data.** The email address was removed from the `USER_NOT_FOUND` sign-in log line. The admin people list returns IDs and names only.
- **Processors** are recorded in `docs/platform-admin/data-processors.md`, outside the dashboard as the blueprint asks.

### Incidents: `platform/incidents`

- **Record.**
  - A number, severity (SEV1 to SEV3, each with a plain description), title, affected services, and scope (all workspaces or chosen ones).
  - Status Investigating, Identified, Monitoring or Resolved; owner and responders (platform admins only).
  - Started, detected, acknowledged and resolved times; links to alerts, support conversations and request IDs.
  - A customer impact summary in plain words.
- **Operations.** Every write takes a request ID and runs once. Edits, assignment, status changes and the review carry an expected version and are refused with 409 when someone else changed the incident first.
  - **Create** by hand, or from an alert (the Alerts page links to it): the alert is linked, and its first-seen time becomes the start and detection time.
  - An in-app notification goes to the admins; a SEV1 also emails them (a link only).
  - **Acknowledge, assign, change status.** Resolving needs an owner. A resolved incident can be reopened.
  - **Internal notes** go to the timeline. The audit row records that a note was added, not its text.
  - **Customer updates** go through one path only: `POST :id/updates` with `customerVisible: true`. The admin dialog shows a preview and the audience, and needs a ticked confirmation that the text holds nothing internal.
  - **Review** (summary, root cause, contributing factors) only once resolved. **Corrective actions** have an owner (an admin), a due date, and open or done. Open and overdue actions are listed across all incidents.
- **Append-only.** The timeline and customer updates have no UPDATE or DELETE policy (verified by e2e: `updateMany` and `deleteMany` affect 0 rows).
- **Audited** as `platform_incident_create`, `_acknowledge`, `_edit`, `_assign`, `_status`, `_note`, `_link`, `_publish`, `_review` and `_action`, without tenant copies.

### Maintenance windows and the customer banner

- `platform/maintenance`: schedule with a reason, cancel with a reason (`platform_maintenance_schedule`, `_cancel`).
  - Validation: the end is after the start, a window lasts at most 7 days, starts at most 90 days ahead, and is not already over.
- **`GET status/notices`** (any signed-in user; the company comes from the session, never from the request). It returns:
  - the latest published update of an incident affecting that workspace, while it is open and for 24 hours after it is resolved;
  - maintenance affecting it from 7 days before the start until the end.
  - **Never** the internal title, notes, names or diagnostic IDs. The query reads only the updates and maintenance tables.
- **Web app.** A banner above the trial banner. It refreshes every 5 minutes, and can be dismissed until the next update. **The mobile app does not show it** (release 9). The mobile API is unchanged.

### Admin app

- New nav group **Incidents** (Incidents, Maintenance). **Security events** is added to the Security group.
- Pages: Security, Incidents, Incident detail (status, owner, edit and publish dialogs; notes; links; review; actions; timeline), Maintenance.
- The Alerts page gets "Open incident" on unresolved alerts. The audit page explains `platform_request_failed` and links to Security.

## Blueprint items not done in this release

- **Throttler refusals (429) are not stored as security events.** The Security page shows tenant rate-limit counts only. Recording each 429 would need a hook in the throttler guard and a flood limit of its own.
- **No public status page** (by blueprint decision), and **no email or push to customers** about incidents. Customers see the in-app banner only.
- **No automatic incident from a sustained alert.** An admin opens one from the alert in one click. Creating them automatically risks duplicates while the alert rules are still being tuned.
- **No retention job for `audit_logs` or `job_failures`** (see recommendations). *Closed in the release 9 follow-ups, together with the 429 item above; see `release-9-followups.md`.*
- **No mobile banner** (release 9).

## Verification (run on 2026-12-05)

| Check | Result |
|---|---|
| API `tsc --noEmit`, eslint on changed files | pass |
| API unit tests (`npx jest`) | 459 suites passed, 1 skipped; all tests passed, 10 skipped (skips existed before). <br>• The first run failed `tenant-usage.spec.ts`: it called `PlatformAdminGuard.canActivate` synchronously, and the guard is now async. The spec was updated; the re-run passed (21 tests). <br>• New specs: `security-events.service`, `platform-audit-outcome.interceptor`, `platform-incidents.rules`. Additions to `platform-admin.guard` and `ops-alerts.rules`. |
| API e2e `platform-security-incidents` (new) | 5 tests passed. Covers: <br>• 403 with a recorded event (no email) on every new route <br>• refused and failed outcomes on the trail, with no body <br>• summary sources, an audited event list, and retention <br>• an incident from an alert through owner, status, notes, customer update, review and actions; notes and the title never reach `status/notices`; the timeline and updates are append-only <br>• maintenance seen only by the affected workspace, and gone after cancel |
| Probes (reverted) | <br>• Leaking the incident title into notices <br>• Removing the guard's recording <br>• Unregistering the interceptor <br>Each made an e2e test fail. Removing the publish dialog's confirmation made the admin test fail. |
| API e2e regression (15 suites: account-security, api-keys, auth-csrf, mobile-session-rules, mobile-workspaces, platform-admin-access, platform-ai, platform-lifecycle, platform-ops, platform-overview, platform-security-incidents, platform-users, rls-coverage, support-chat, workspace-switch) | 15 passed, 101 tests |
| Admin `tsc`, eslint, vitest | pass; 25 files, 167 tests. New `release8.test.tsx`, 6 tests: nav and links, Security, create from alert, the publish confirmation, maintenance validation. |
| Web `tsc`, vitest (`src/components`, `src/features/onboarding`) | pass; 70 files, 416 tests, including `ServiceNoticeBanner.test.tsx` (3) |

**Not run:**

- the full API e2e suite;
- the mobile app;
- Playwright screenshots for this release;
- Playwright against a real API.

## Rollout and rollback

1. Deploy the API with migration `20270415000000_security_incidents`, then the admin and web apps. Older admin and web builds keep working: no existing route changed shape.
2. **Behaviour changes:**
   - Refused and failed platform changes now add rows to the platform trail.
   - `PlatformAdminGuard` refusals for a support session or an unset allowlist now return `{ code, message }` in the 403 body. Before, they returned a message only. The status code is unchanged.
   - The `USER_NOT_FOUND` log line no longer carries the email address.
   - Two new alert rules are active at their defaults.
3. **Recommended first steps:**
   - Look at the Security page after a day, to set the spike thresholds against normal traffic.
   - Agree who owns SEV1 incidents out of hours.
4. **Rollback:**
   1. Deploy the previous API build.
   2. Run the rollback SQL in the migration header, which drops the seven new tables.
   3. Rows added to `platform_audit_log` (`platform_request_failed`, incident and maintenance actions) stay. They cannot be deleted through the application, and the previous build displays them as unknown actions.

## Files

- **API, new:**
  - migration `20270415000000_security_incidents`;
  - `src/common/security/security-events.service.ts` and its spec;
  - `src/modules/platform/platform-audit-outcome.interceptor.ts` and its spec;
  - `src/modules/platform-security/` (controller, service, module);
  - `src/modules/platform-incidents/` (controllers, service, DTOs, module, rules spec);
  - `test/platform-security-incidents.e2e-spec.ts`.
- **API, changed:**
  - `schema.prisma`, `app.module.ts`;
  - `platform-admin.guard.ts` and its spec;
  - `platform-audit.service.ts` (new actions);
  - `auth.service.ts`;
  - `ops-alerts.service.ts` and its rules spec, `platform-health.service.ts`;
  - `requires-module.route-table.spec.ts`;
  - `common/observability/tenant-usage.spec.ts`.
- **Admin, new:**
  - `lib/incidents-api.ts`, `components/IncidentBits.tsx`;
  - `pages/incidents/` (Incidents, IncidentDetail, Maintenance);
  - `pages/security/SecurityCenterPage.tsx`;
  - `pages/release8.test.tsx`.
- **Admin, changed:** `App.tsx`, `lib/navigation.ts`, `lib/safe-redirect.ts`, `pages/operations/AlertsPage.tsx`, `PlatformAuditPage.tsx`.
- **Web:**
  - new `lib/service-notices.ts`, `components/ServiceNoticeBanner.tsx` and its test;
  - changed `AppLayout.tsx`.
- **Docs:** this file, `data-processors.md`, `findings.md`, `route-matrix.md` (regenerated).
