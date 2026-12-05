# Platform Control Center: follow-ups after release 9

Date: 2026-12-05. This closes the open items listed at the end of release 9 and release 8. Three of them need a real phone or the production servers. For those, this file gives the checklist or runbook, and says what was and was not run here.

Each point says whether it is **verified** (run in a test or read in code), an **assumption**, or a **decision**.

| Item | State |
|---|---|
| Push notification when the team replies | Built, verified by e2e and unit tests |
| Phone build on a real device | Checklist below; **not run** (no device in this environment) |
| Watch production alerts for a week and tune thresholds | Runbook below; **not run** (needs a production deployment) |
| Failed job records keep raw job data forever | Fixed: references only, existing rows reduced, deleted after 30 days |
| Tenant audit logs have no retention period | Fixed: optional `AUDIT_LOG_RETENTION_DAYS`, off by default (decision below) |
| 429 refusals not stored as security events | Fixed: stored as `rate_limited`, shown on the Security page |
| Backups not restore-tested | Drill script added and run against the test database; **the production drill is yours to run** |

## 1. Push when the team replies

- **What happens.** When a person from SoftDigit replies in a support chat, the customer gets one notification in their workspace:
  - title "SoftDigit support replied", text "Open Support to read it.";
  - link `/support`.
- **Where it shows.** The web bell and inbox, the phone's inbox, and a push on the phone when `PUSH_PROVIDER=expo`.
- **Lock screen text.** The push uses the fixed phrase from `push-text.ts`, like every other push. Neither the notification nor the push contains the reply text (verified by e2e: the stored notification does not contain any word of the reply).
- **One at a time.** While an earlier notice for the same chat is unread, a new reply creates no new notice and no new push. So a run of five replies is one push (verified by e2e, and by a probe: removing the check made the test fail).
- **Read on any device clears it.** Reading the chat (the read marker from release 9) or writing a message marks the notice read. The next reply then creates a new one (verified by e2e).
  - The push worker skips a notice that is already read when it runs. So a customer who reads the reply within seconds does not get a push for it (read in code: `PushService.send` loads unread notifications only).
- **Only the person in the chat.** A colleague in the same company does not see it (verified by e2e).
- **Not sent for:**
  - the bot's answers, because the customer is in the chat waiting for them (verified by e2e);
  - a retried reply with the same client key (verified by e2e).
- **Tapping it.**
  - The phone opens Contact support. `phoneRouteFor('/support')` is covered by a unit test. The phone switches workspace first when the notice belongs to another one, as for every push.
  - The web opens the support panel over Help & Support (new route `/support`, vitest).
- **Push settings.** Customers who turned push off get no push, and the notice still appears in the inbox. There is no separate switch for support replies (decision: a reply is an answer to their own question).
- **Failure.** If creating the notice or queueing the push fails, the reply is still saved and a warning is logged, without the reply text.

## 2. Phone build on a real device (checklist, not run)

Run this before stage 2 of the rollout, on one Android phone and one iPhone, with a build that points at staging.

| # | Step | Expected |
|---|---|---|
| 1 | More, then Contact support. Send "Test 1". | The message appears at once, then the bot's answer within a few seconds. |
| 2 | Turn on airplane mode. Send "Test 2" and "Test 3". | Each shows "Not sent. Tap to retry". The offline bar shows. |
| 3 | Turn off airplane mode. Wait 10 seconds. | Both are sent automatically, in order, once each. In the admin inbox the chat shows each message exactly once. |
| 4 | Airplane mode on, send "Test 4", force-close the app, airplane mode off, reopen. | "Test 4" is gone. Unsent messages are kept in memory only (decision from release 9). Note this for the support FAQ. |
| 5 | On a weak connection (developer options or a lift), send three messages quickly. | No duplicates in the admin inbox. |
| 6 | With the chat open, switch workspace (More, then Switch workspace). | The chat closes and the draft is gone. Contact support in the new workspace shows that workspace's own conversation. |
| 7 | Accept an invitation to another workspace with the chat open. | Same as step 6. |
| 8 | Sign out with a draft typed, sign in again. | The draft is gone. |
| 9 | Ask for a person. In the Control Center take over and reply. Put the phone in your pocket, locked. | One push: "SoftDigit support replied". The lock screen does not show the reply. |
| 10 | Reply twice more before opening the phone. | Still one push. |
| 11 | Tap the push. | Contact support opens with the replies. The More tab badge and the inbox clear within one poll (60 seconds). |
| 12 | Repeat step 9 while signed into another workspace on the phone. | Tapping the push switches to the chat's workspace, then opens Contact support. |
| 13 | Read the reply on the website first, then look at the phone. | The phone badge clears within 60 seconds. No push arrives if the web read happened before the push went out. |
| 14 | Turn push off in the phone's notification settings. Reply again. | No push. The reply shows in the inbox and the badge. |
| 15 | Suspend the test workspace in the Control Center. | The phone signs out and shows "This workspace has been suspended. Contact SoftDigit support." |
| 16 | Publish an incident notice for the workspace. | The banner shows under the header. It hides while offline. |

Record the phone models, OS versions, build number and any failure. A failure in steps 3, 5, 6, 9 or 12 blocks stage 2.

## 3. Production monitoring for the first week (runbook, not run)

**Before the week.**

1. Confirm the alert rules on System health are at their defaults (listed below), and that alert emails reach both admins: use "Run checks now" with a rule temporarily set low, then set it back.
2. Write down the baseline: CPU, memory, disk, queue depth and the AI spend on the day of deployment.

**Every day, about 5 minutes:**

- System health: open alerts, and any alert that fired and cleared.
- Queues: failed jobs in the last day, and the oldest waiting job.
- Security: refused admin requests, sign-in failures, and the new **Requests throttled (429)** chart. A steady few per day is normal. A spike from one address is a scraper or a broken client.
- Support inbox: chats past their first-response time.
- AI Command Center: support spend against `SUPPORT_AI_MONTHLY_CAP_CENTS`.

**Tuning rules (decision).** Change a threshold only with a reason written in the change dialog. The platform trail then explains each change.

| Rule | Default | Raise it if | Lower it if |
|---|---|---|---|
| `cpu_pct`, `memory_pct` | 80% | it fires daily at known batch times and clears by itself | normal load sits near 60% (you want earlier warning) |
| `disk_free_pct` | 15% free | never: add disk instead | the disk fills more than 5% a day |
| `db_storage_pct` | 80% | never: plan capacity instead | growth is fast |
| `api_errors_5m` | 10 | a known noisy client is being fixed (temporarily, with a reason) | errors are rare and you want each one |
| `queue_failed_hour` | 10 | one queue retries by design and fails noisily | any failure matters for that week |
| `queue_waiting` | 50 | nightly bulk jobs queue hundreds by design | queues are normally empty |
| `queue_oldest_wait_min` | 15 | scheduled reports wait by design | customer-facing jobs (email, push) should be faster |
| `platform_denied_hour` | 20 | never in the first week | anything over a handful: investigate who |
| `sign_in_failures_hour` | 100 | you have many users and see daily false alarms | you have few users |
| `support_overdue` | 3 chats | response targets are met but the queue is long | any overdue chat is unacceptable |

**At the end of the week:**

- List each alert that fired, whether it needed action, and the change made.
- Widen the rollout (release 9 stage table) only when no alert went unanswered, and every alert that fired either needed action or was tuned.

## 4. Failed job records

- **Before.** A failed job's whole data was stored in `job_failures.data` and kept forever. That data can hold email bodies, one-time codes, file contents and addresses. Screens redacted it, but the database kept it.
- **Now** (verified by e2e, and by a probe: storing the raw data again made the test fail):
  - Only references are kept: string values of 100 characters or less under `companyId`, `...Id`, `..._id`, `correlationId` and `requestId`. That is enough to follow a failure to its records.
  - Existing rows are reduced the same way by migration `20270510000000_job_failure_references` (verified on the test database with probe rows, since deleted).
  - Rows are deleted after `JOB_FAILURE_RETENTION_DAYS`: default 30, minimum 7.
    - BullMQ keeps its own copy of a failed job for a shorter time, so an older row can no longer be retried anyway (assumption: based on the queue options in the code; check your Redis settings).
- **How it runs.** The scheduled health check (every few minutes) runs retention at most every 6 hours per server. It logs counts only.
- **Finding, not fixed.** `job_failures` has no row-level security (`relrowsecurity = false`). Admin screens filter by company in code, so isolation depends on the query, not the database.
  - The data is now references only, which lowers the impact.
  - Adding a policy needs a check of every reader (the tenant job-health screen and workers that run with system access), so it is a separate change.

## 5. Tenant audit log retention

- **Decision: off by default.** Tenant audit logs are kept indefinitely unless `AUDIT_LOG_RETENTION_DAYS` is set.
  - How long audit evidence must be kept is a legal and business decision. India's rules for accounting records generally expect 8 years (assumption: confirm with your accountant or lawyer before setting a value).
  - The product does not choose one.
- **Limits.** The value must be 365 to 3,650 days. Environment validation rejects anything else at startup. Retention also ignores a value under 365, so a typo never deletes evidence (verified by unit and e2e tests).
- The platform audit trail (`platform_audit_log`) is never deleted by the application, as before.
- The Security page's retention table now shows the configured values instead of fixed text.

## 6. Rate-limit refusals (429)

- **Recorded.** Every request the global rate limiter refuses is stored as a `rate_limited` security event (verified by e2e with a real limit, and by a probe):
  - the address;
  - the route pattern, or the path without its query string;
  - the limit that refused, for example "120 per 60s".
- **Not recorded:**
  - the body, query or account (e2e checks that the password, a query token and the email are absent);
  - the account cannot be known: the limiter runs before sign-in checks.
- **Never delays or changes the refusal.** Recording is not awaited, and a failure to store it is caught (unit test).
- **Flood cap.** The security events store's per-address flood cap applies, so a flood of 429s cannot fill the table. Events are deleted after 90 days.
- **Where it shows.** Security page: the "Request throttled (429)" kind in the events list, and a new daily chart under Rate limits.
- **Coverage.** Tenant plan rate limits (the per-workspace limits) are not the global limiter and keep their own counters, as before.

## 7. Backup restore drill

- **What existed.**
  - `deploy/postgres/scripts/` takes daily dumps.
  - `pg-verify-backup.sh` checks that a backup exists, is recent and matches its checksum.
  - `pg-restore-full.sh` restores a dump.
  - Nothing checked that a restored copy is complete. `docs/postgres-backup-recovery.md` asks for a monthly drill by hand.
- **New `deploy/postgres/scripts/pg-restore-drill.sh`.** It restores a dump into a new scratch database, never the live one, and checks it:
  - the checksum;
  - a clean `pg_restore`;
  - every live migration present and none half-applied;
  - the same tables, with forced row-level security on the same tables;
  - key tables not empty, and no more rows than live.
  - It writes a report of counts only and drops the scratch database.
  - It exits 1 and runs `ALERT_CMD` on any failure, like the other backup scripts.
- **Run here against the test database** (verified):
  - A fresh dump passed: 349 tables, forced RLS on 330, 326 migrations, restored in 2 seconds, scratch database dropped.
  - A dump with a wrong checksum failed.
  - A truncated dump failed at `pg_restore`.
  - No scratch database was left behind in any case.
- **Your production drill (not run):**
  1. On the database server, or a staging machine with a copy of the latest dump:

     ```
     sudo -u postgres ENV_FILE=/etc/retail-ims/postgres-backup.env /opt/retail-ims/postgres-backup/scripts/pg-restore-drill.sh
     ```

  2. It needs free disk about twice the dump size, and the role must be able to create databases. It only reads from the live database.
  3. Record the date, the duration and the report path in your ops log. Treat a failure as "backups do not work" until fixed.
  4. Then run one point-in-time recovery test as in section 5 of `docs/postgres-backup-recovery.md`. The drill script covers the logical dump only.
  5. Schedule it monthly, for example as a systemd timer next to `pg-backup-verify.timer` (not added here: the timer files depend on your server layout).

## Verification (run on 2026-12-05)

| Check | Result |
|---|---|
| API `tsc --noEmit`, eslint on changed files | pass |
| API unit tests (`npx jest`) | 461 suites passed, 1 skipped; 3,939 tests passed, 10 skipped (skips existed before). New: `data-retention.spec.ts`, `security-throttler.guard.spec.ts`, push text. Two `job-failure.service.spec.ts` assertions changed from "payload kept, redacted" to "references only". |
| API e2e (14 suites: support-chat, data-retention, platform-security-incidents, platform-ops, rls-coverage, auth-csrf, mobile-session-rules, mobile-workspaces, workspace-switch, platform-admin-access, account-security, api-keys, multi-workspace-isolation, platform-lifecycle) | 14 passed, 95 tests |
| Web `tsc`, eslint, full vitest | pass; 239 files, 1,238 tests |
| Admin `tsc`, eslint, vitest | pass; 25 files, 167 tests |
| Mobile `tsc`, eslint, vitest | pass; 48 files, 292 tests |
| Probes (each reverted) | <br>• Removing the one-notice-while-unread check failed the support e2e. <br>• Storing raw job data failed the retention e2e. <br>• Not recording 429s failed the retention e2e. |
| Restore drill | pass on a fresh dump of the test database; fails on a wrong checksum and on a truncated dump |

**Not run:**

- a real phone;
- a production deployment;
- the production restore drill;
- the full API e2e suite;
- Playwright.

## Rollout and rollback

1. Deploy the API with migrations `20270510000000_job_failure_references` and `20270515000000_support_reply_alert`, then the web and admin apps, then publish the phone build.
   - Phone builds without this change show the notice and the push, and a tap stays on the inbox: `phoneRouteFor` returns no screen for a path it does not know (read in code).
2. **Behaviour changes:**
   - Customers get a notice and push for team replies.
   - Old failed-job payloads are reduced and then deleted after 30 days. This is irreversible: take a backup first if you need them.
   - 429s appear on the Security page.
3. **Rollback:**
   1. Deploy the previous builds.
   2. The enum value `SUPPORT_REPLY` stays (Postgres cannot drop it). Delete its rows with the SQL in the migration.
   3. Reduced job data cannot be restored except from a backup.

## Files

- **API:**
  - migrations `20270510000000_job_failure_references`, `20270515000000_support_reply_alert`; `schema.prisma`; `config/env.validation.ts`;
  - new `common/retention/data-retention.ts`, `.service.ts` and spec;
  - new `common/security/security-throttler.guard.ts` and spec;
  - `security-events.service.ts`, `common/queues/job-failure.service.ts`, `app.module.ts`;
  - `platform-notifications/platform-health.service.ts`, `platform-security/platform-security.service.ts`;
  - `support-chat/support-notifier.service.ts`, `support-admin.service.ts`, `support-chat.service.ts`, `support-chat.module.ts`;
  - `notifications/push/push-text.ts` and `push.spec.ts`;
  - tests `support-chat.e2e-spec.ts`, new `data-retention.e2e-spec.ts`, `helpers/e2e-bootstrap.ts` (optional throttler options).
- **Web:** new `pages/OpenSupportRoute.tsx` and its test, `routes/AppRoutes.tsx`.
- **Admin:** `lib/incidents-api.ts`, `pages/security/SecurityCenterPage.tsx`.
- **Mobile:** `src/lib/notification-rules.ts` and its test.
- **Ops:** new `deploy/postgres/scripts/pg-restore-drill.sh`; `docs/postgres-backup-recovery.md`.
- **Docs:** this file, `findings.md`, `release-8.md`, `release-9.md`.
