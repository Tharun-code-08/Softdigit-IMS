# Platform Control Center: release 7, System Operations and Configuration Center

Date: 2026-12-05. Blueprint phases G (system operations and reliability) and H (configuration centre and communications).

Platform admins can now:

- see real dependency checks and their 14-day history;
- see queue backlogs and failed jobs (redacted, no payloads), pause and resume a queue, and re-run a failed job where running it again is safe;
- look up everything recorded under one request ID;
- see server resources and the tenants most often rate-limited;
- receive alerts that open only when a problem lasts, with acknowledgement;
- stop a feature everywhere in an emergency, and see each feature flag's owner, dates and stale signals;
- restore an earlier workflow version;
- see each tenant limit against its use and where the limit comes from, and preview a change;
- remove bounce suppressions, pause or resume a workspace's mail, read the delivery log, and send safe test emails, all with a reason and an audit record.

Each point says whether it is **verified** (run in a test or read in code), an **assumption**, or a **decision**.

## What shipped

### Health: `GET platform/ops/health`, `GET platform/ops/health/history`, `POST platform/ops/checks/run`

- **Real checks, each with a 3-second timeout:**

  | Component | How it is checked |
  |---|---|
  | Database | A query |
  | Redis | A ping |
  | Background workers | Workers connected to the checks queue |
  | Storage | A lookup in the configured store |
  | Email | The failure and bounce share of the last hour's document emails. Too few samples count as "ok". |
  | AI provider | Recent `failed` and timed-out turns |
  | Web, admin | Static sites with no health endpoint, so they are reported as "not checked". This is a **decision**: watch them at the hosting provider. |

- **Liveness separate from readiness.** The response says the API is live (it answered). It is ready only when the database is ok and Redis is ok or not configured (**verified** in `ops-health.service.spec.ts`).
- **Error text.** Check details never contain connection strings, hosts or credentials. The unit test makes the database fail with a URL containing a password and checks that the password does not appear (**verified**).
- **History.** The scheduled check runs every 5 minutes and stores one row per component in `platform_health_checks`, kept 14 days. The page shows a status strip per component for 6, 24 or 72 hours.
- **Run checks now** runs the scheduled check at once. It is audited as `platform_ops_check_run`, because it can raise alerts.

### Queues and jobs

| Endpoint (`platform/ops/...`) | Notes |
|---|---|
| `GET queues` | Waiting, active, delayed, failed and completed counts per queue, plus paused state, workers, oldest waiting job, and whether a retry is allowed and why. |
| `GET queues/:name/failed` | Failed jobs: id, name, attempts, times, redacted error. **No payload** (**verified**: `jobSummary` has no data field). |
| `POST queues/:name/jobs/:jobId/retry` | Reason and request ID required. Refused with 409 unless the queue is on the retry allowlist. Audited as `platform_job_retry`. |
| `POST queues/:name/pause`, `/resume` | Reason and request ID. The admin page asks the admin to type the queue name before pausing. Audited as `platform_queue_pause` / `_resume`. |
| `GET job-failures`, `GET job-failures/:id` | Terminal failures recorded in `job_failures`, redacted. Opening one shows its redacted stack and is audited as `platform_job_failure_view`. |

- **Retry only when idempotent (decision).** `RETRY_POLICY` in `common/queues/queue-registry.service.ts` lists every queue with a reason.
  - Re-running is allowed for `exports`, `data-imports`, `platform-checks` and `support-sweep`.
  - Every queue that sends messages, posts ledger entries, bills, calls a tenant webhook or calls the e-invoice service is refused.
  - A queue not in the list is refused by default.
  - A queue named after an `Object` property (such as `constructor`) is refused too. A unit test found this bug and it was fixed (**verified**).
- **Redaction (verified, `ops-queues.redaction.spec.ts`).** Error text has the following removed:
  - bearer tokens, JWTs, API keys, passwords in URLs, `key=value` secrets, AWS keys, private keys, card numbers and long hex secrets (11 kinds in all);
  - email addresses, which are masked.

  The text is then cut to a fixed length.

### Request trace: `GET platform/ops/trace/:requestId`

- Returns everything stored under one request ID:
  - platform audit rows;
  - tenant audit rows;
  - background operations started by the request;
  - job failures carrying the ID.
- A new index on `platform_audit_log.request_id` supports this.
- **Logs are not stored by the product (decision).** The response says so (`logsStored: false`), and points to the log service for log lines. Log search in the blueprint means a log store this application does not have.

### Resources: `GET platform/ops/resources`

- Shows:
  - process memory and CPU;
  - load;
  - disk free;
  - database size against its limit;
  - request latency percentiles from the metrics histogram;
  - the tenants most rate-limited in the last 24 hours (counts only).
- Values that cannot be read are reported as unknown, never as zero.

### Alerts: `GET platform/ops/alerts`, `POST alerts/:id/acknowledge`, `GET` / `PUT platform/ops/alert-rules`

- **Rules, with their defaults:**

  | Rule | Default |
  |---|---|
  | A dependency check fails | always on |
  | Database size, share of its limit | 80 percent |
  | Free disk space | below 15 percent |
  | CPU | 80 percent |
  | Memory | 80 percent |
  | API server errors between checks | 10 |
  | Failed jobs in a queue in the last hour | 10 |
  | Jobs waiting in a queue | 50 |
  | Oldest waiting job | 15 minutes |
  | Jobs waiting with no worker connected | always on |

- **Only sustained failures.** An alert opens only after its problem appears in `sustainChecks` checks in a row (default 2, so about 10 minutes).
- **Deduplication.** A lasting problem updates its one open alert (a unique index on the key while not resolved).
- **Cooldown.** An alert that resolves and comes back within `cooldownMinutes` (default 30) reopens quietly.
- **Notifications.** Only a newly opened alert notifies: in-app, and by email for critical alerts. The notification links to the screen to diagnose it, and the admin app follows that link only for admin paths (`adminLink`).
- **Acknowledgement and ownership.**
  - Acknowledging records the admin and an optional note (`platform_ops_alert_acknowledge`).
  - An acknowledged alert stays until its problem clears.
- **Changing the rules.** Rules are edited with range checks on both the server and the page, and need a reason (`platform_ops_alert_rules_set`).
- **Replaced behaviour.** The old scheduled check sent a notification on a single bad reading (database storage at 80 and 90 percent, and similar). That code is gone; the sustained alerts replace it (**decision**).

### Feature flags: `GET platform/feature-flags`, `PUT platform/feature-flags/:feature/kill`

- **Registry.** Every flag has a description, owner, kind (rollout, permanent, dark launch), date added and review date. The registry shows:
  - the default and its source;
  - who controls it (platform only, or tenants as well);
  - counts of tenants switched on and off (counts only, never tenant names).
- **Stale report.** A flag is reported as stale when:
  - it is a rollout flag with no review date;
  - it is past its review date;
  - it is on for every tenant (it can be removed from the code);
  - it is on for no tenant.
- **Emergency disable.**
  - A kill with a reason and request ID turns the feature off for every tenant. It overrides tenant overrides and the environment default (**verified** in the unit tests).
  - The state is stored in `system_settings` under an advisory lock and audited as `platform_feature_flag_kill`.
  - Each instance caches kills for a short time, so a kill reaches every instance within that time. If reading the setting fails, the instance keeps the last known kills rather than turning features back on (**verified**).
  - Feature state now reports source `killed`. The web type gained that value.
- **Targeting.** Targeting is per tenant, through the existing tenant feature switch. There is no percentage rollout (**decision**; see "not done").

### Workflow versions and rollback

- `GET platform/tenants/:companyId/workflows/:id/versions` lists every saved version.
- `POST .../rollback` takes `{version, expectedLatest, reason}`. It republishes the old version as a new one, so history is never rewritten. It is refused with 409 when:
  - the workflow is disabled;
  - someone saved in the meantime (`expectedLatest` differs);
  - the target is already the current version.
- Rollback is audited as `platform_workflow_rollback`. Runs already in progress keep their version.

### Limits: `GET platform/tenant-usage/:companyId/limits`, `POST .../limits/preview`

- **What the page shows.** Each resource's effective limit, its source (tenant override, plan default or none), the plan default, and use in the current period.
  - API requests, workflow runs, background jobs and transactions use the quota budget.
  - Storage uses stored bytes, and seats use active members.
  - Resources that are not counted say so.
- **Preview.** It shows each proposed limit, whether current use is over it, and whether new work would then be refused (hard) or only alerted (soft or warning). It saves nothing.
- **Saving is not available from this screen (decision).** `PUT quotas` and `PUT rate-policy` take no reason, so a save from here could not meet the audit rule. This is recorded as "still open" in `findings.md`.

### Communications

| Endpoint | Notes |
|---|---|
| `GET platform/email-suppressions` | Each suppression with reason, source and date, and whether it may be removed and why. |
| `POST platform/email-suppressions/:email/remove` | Reason and request ID. Bounces only: complaints are refused with 409 (**decision**: sending to someone who reported spam risks every workspace's sending reputation). Audited with a masked address and a hash, never the address. Replaces the unaudited `DELETE` route, which had no caller. |
| `POST platform/workspace-mail/:companyId/pause`, `/resume` | Reason and request ID. Audited on the platform trail, with a copy in that workspace's audit log (**verified** in e2e). The pause message the owner sees no longer contains the admin's email address. |
| `GET platform/email-deliveries` | Document emails with every provider outcome (pending, sent, delivered, failed, bounced, complained), filtered by status, days (1 to 90) and address, with paging. Also counts platform mail by template. Recipients are masked unless searched for. No message body is stored or shown. |
| `POST platform/email-previews/send` | Safe test send: sample data only, sent only to the signed-in admin, kept off the BCC copy, 3 per minute and a 2-minute cooldown. Audited as `platform_email_preview_send` with no recipient. |
| `GET platform/email-previews` | Each design has a version, a fingerprint of what it renders that changes whenever its wording or layout does. Designs live in code, so the version follows the code. |

### Admin app

- **Operations:**
  - **System health** (`/operations`): tiles, components with history strips, resources, top rate-limited tenants.
  - **Queues and jobs** (`/operations/queues`).
  - **Alerts** (`/operations/alerts`): open, acknowledged and resolved alerts, and the rules editor.
  - **Request trace** (`/operations/trace?id=`).
- **Configuration:** **Feature flags** (`/feature-flags`), with emergency stop (type the feature name) and restore, and the stale report.
- **Communications:** Deliveries, Suppressions, Workspace mail, and Email designs (now with version).
- **Tenant:** **Limits** (under Account) and **Workflows and versions** (under Workflow).
- **Dialogs.** Every change dialog requires a reason of at least 3 characters and keeps one request ID for its life, so a retry cannot apply a change twice (**verified** in vitest).
- **Navigation.** The Overview health and queue cards link to the new screens. The navigation no longer highlights System health while on its sub-pages.

## Blueprint items not done in this release

These are **not built**:

- **Percentage rollout and per-segment targeting of flags.** Flags switch per tenant, platform-wide, or by kill. A percentage rollout needs a stable bucketing rule and a decision on who owns rollout flags.
- **Versions of plan or quota policies.** Workflows have versions. Plan defaults are server configuration, and tenant overrides are single values with an audit trail.
- **Saving limits from the Limits page** (see above).
- **Log storage and log search.** Trace covers stored records only.
- **Web and admin health.** Static sites with no endpoint.
- **Recording failed uploads.** Not every queue writes `job_failures`. Those that do not show only BullMQ's own failed list.
- **Platform-wide AI concurrency limit** (deferred from release 6). It still needs a shared counter.

## Verification (run on 2026-12-05)

| Check | Result |
|---|---|
| API `tsc --noEmit`, eslint on changed files | pass |
| API unit tests (`npx jest`) | 456 suites passed, 1 skipped; 3,910 tests passed, 10 skipped (skips existed before). New specs: `ops-alerts.rules`, `ops-queues.redaction`, `ops-health.service`, `queue-registry.service`, `platform-ops.quantile`, `platform-communications.service`, and additions to `feature-flags.service`. |
| API e2e `platform-ops` (new) | 13 tests passed. Covers: <br>• 403 for a tenant user on every new route <br>• health, liveness and readiness, and history <br>• retry only on a safe queue and only once; pause and resume, audited <br>• redaction in failed jobs and traces <br>• trace by request ID <br>• alert sustain, dedup, acknowledgement, resolution and quiet reopen within the cooldown <br>• suppression removal and complaint refusal, audited without the address <br>• workspace mail with the tenant copy and no admin name <br>• flag isolation between tenants, and the kill <br>• workflow rollback, with stale and repeated rollback refused <br>• the limits preview, which saves nothing <br>• deliveries masked and redacted <br>• resources and queue retry policies |
| Probe (reverted) | Removing the system-access wrap from the workspace mail audit made the tenant-copy assertion fail. |
| API e2e regression (16 suites, including account-security, api-keys, auth-csrf, mobile-session-rules, mobile-workspaces, multi-workspace-isolation, platform-admin-access, platform-lifecycle, platform-users, rls-coverage, support-chat, workspace-switch, platform-overview) | 14 passed at first. <br>• `platform-admin-access` failed because 222 leftover notifications from earlier support-chat runs capped the unread count. It passed (5/5) after those rows were removed from the local test database. <br>• `workspace-mail` has 2 failures that also happen on the commit before this release (checked in a separate worktree). |
| Admin `tsc`, eslint, vitest | pass; 24 files, 161 tests. New: `release7.test.tsx`, 14 tests. |
| Web `tsc`, page tests, workflow and feature-gate tests | pass (513 and 65 tests) |
| Screenshots (Playwright, mocked API) | 54 shots: every new screen and dialog, desktop and phone, light and dark |

**Not run:**

- the full API e2e suite;
- the mobile app;
- Playwright against a real API.

## Rollout and rollback

1. Deploy the API with migration `20270401000000_system_operations`, then the admin app. The old admin build keeps working, because existing routes keep their shapes. The one exception is the removed `DELETE platform/email-suppressions/:email`, which no build called.
2. **Defaults.**
   - The default alert rules apply at once (see the table).
   - No feature is killed.
   - The health history starts with the first scheduled check after deploy.
3. **Behaviour change.** The single-reading health notifications (database storage at 80 and 90 percent, and the others in the old `runHealthChecks`) are replaced by sustained alerts. Expect fewer, later notifications. A problem must show in two checks in a row.
4. **Recommended first steps:**
   - Review the alert thresholds against normal load on the System health page.
   - Set review dates and owners for rollout flags that the stale report lists.
5. **Rollback:**
   1. Deploy the previous API build.
   2. Run the rollback SQL in the migration header: drop `platform_ops_alerts` and `platform_health_checks`, and drop the index `platform_audit_log_request_id_idx`.
   3. Flag kills and alert rules stay in `system_settings` and are ignored by the previous build. **Clear `platform.feature_flag_kills` first** if a kill should not outlive the rollback (the previous build ignores it either way).

## Files

- **API, new:**
  - migration `20270401000000_system_operations`;
  - `src/modules/platform-ops/` (controller, service, DTOs, module, quantile spec);
  - `src/modules/platform-notifications/ops-health.service.ts`, `ops-queues.service.ts`, `ops-alerts.service.ts` and their specs;
  - `src/common/queues/queue-registry.service.ts` and its spec;
  - `src/modules/platform/platform-change.dto.ts`, `platform-once.ts`;
  - `src/modules/email-senders/platform-communications.service.ts` and its spec, `platform-email-deliveries.controller.ts`;
  - `test/platform-ops.e2e-spec.ts`.
- **API, changed:**
  - `schema.prisma`, `app.module.ts`, `queues.module.ts`;
  - `platform-health.service.ts` and `platform-notifications.module.ts`;
  - `platform-audit.service.ts` (new actions);
  - the feature-flags service and its spec;
  - the config-admin platform feature-flag and workflow controllers and services, and `config-admin.module.ts`;
  - the tenant-usage controller and service;
  - the email-senders module, and the email previews, suppressions and workspace mail controllers and specs;
  - the route table spec.
- **Admin, new:**
  - `lib/ops-api.ts`, `components/OpsBits.tsx`;
  - `pages/operations/` (SystemHealth, Queues, Trace, Alerts);
  - `pages/config/` (FeatureRegistry, TenantLimits, TenantWorkflows);
  - `pages/communications/CommunicationsPages.tsx`;
  - `pages/release7.test.tsx`.
- **Admin, changed:**
  - `App.tsx`, `lib/navigation.ts`, `lib/safe-redirect.ts`, `lib/platform-api.ts`;
  - `components/Layout.tsx`, `components/shell/NotificationBell.tsx`;
  - `pages/EmailPreviewsPage.tsx`, `pages/overview/OverviewPage.tsx`.
- **Web, changed:** `src/api/workflow-engine.ts` (flag source `killed`).
- **Docs:** this file; `findings.md` section 4; `route-matrix.md` regenerated (153 routes).
