# Control Center release 12: never miss a problem

Date: 2026-12-14. Part 3 of 4. One database migration: `20270622000000_ops_paging_and_releases` (two columns on `platform_ops_alerts`, new table `platform_releases`). Builds on releases 10 and 11 (PR 1 and PR 2), which merge first.

## What changed

- **New checks in the 5-minute scheduled check** (Alerts → Edit rules lists them with their thresholds):
  - Payment webhooks: none received for 12 h while payments are being started (critical), and webhooks with a bad signature (3 in an hour, usually a wrong `RAZORPAY_WEBHOOK_SECRET`).
  - WhatsApp: the platform number is not connected or its quality is red (critical), and the sign-in code template is not approved. Read from Meta at most every 30 minutes.
  - Sign-in codes: codes that could not be sent (5 in an hour, critical), and text-message codes at 80% of the daily cap (`OTP_DAILY_SMS_CAP`).
  - Phone notifications: Expo refusals (20 in an hour). Uninstalled apps are not counted.
  - Websites in `PLATFORM_SITE_URLS` (the shop app, the Control Center, the site): not answering (critical), and a certificate with fewer than 14 days left.
  - Backups: last database backup older than 26 h (critical), and last restore drill older than 35 days.
  - Each check is skipped, with no alert, when it is not set up or cannot be read. A broken reading never opens a false alert.
- **Critical alerts page the on-call contacts until someone acknowledges them.** Alerts → On call: up to 5 email addresses and 5 WhatsApp numbers, and how often to repeat (default every 15 minutes). The page goes out at once and repeats until the alert is acknowledged or resolves. The repeat says "page N, still not acknowledged". Nothing is paged during a platform-wide maintenance window. A "Send a test page" button reports each channel. Text messages are off, by decision.
- **Outside heartbeat.** After each complete check, the server pings `PLATFORM_HEARTBEAT_URL`. If the server or its scheduler stops, an outside monitor raises the alarm. It is off until the address is set.
- **Schedules page** (Operations → Schedules): every repeating job, when it runs, its next run, and how its last run went. A failed or late job is marked.
- **Releases & backups page** (Operations → Releases & backups):
  - Each API start records its release (`APP_VERSION`, `APP_COMMIT_SHA`) in `platform_releases`. Phone and desktop releases can be recorded by hand, with notes.
  - The last backup and the last restore drill, from the status file the server scripts write.
  - Heartbeat status and the website checks.
  - Phone app versions on devices used in 30 days, and how many are below the minimum.
  - **Minimum app versions** (Android, iPhone, desktop) are saved with a reason and served publicly at `GET /api/v1/app/minimum-version`.

## Needs you before it does anything

| What | Set | Until then |
|---|---|---|
| Outside heartbeat monitor (your account) | `PLATFORM_HEARTBEAT_URL` | No outside heartbeat |
| WhatsApp alert template, approved by Meta, with 2 body parameters (title, details) | `PLATFORM_ALERT_WHATSAPP_TEMPLATE` (and `PLATFORM_ALERT_WHATSAPP_LANGUAGE`, default `en`) | Pages go by email only; the test button says why |
| Sites to check | `PLATFORM_SITE_URLS`, comma separated | No site or certificate check |
| Backup status (server script change) | `PLATFORM_BACKUP_STATUS_FILE` pointing at a JSON file the backup and restore-drill scripts write: `{"lastBackupAt": ISO time, "lastBackupBytes": number, "lastRestoreDrillAt": ISO time, "lastRestoreDrillResult": "ok"}` | No backup alerts; the page says "not set up" |
| On-call contacts | Alerts → On call | Nobody is paged (in-app and admin email alerts are unchanged) |
| Release version | `APP_VERSION`, `APP_COMMIT_SHA` in the deploy | No automatic release record |

The phone and desktop apps do not read the minimum version yet. Wiring it into them is a follow-up.

## Verified

- API: `tsc`, lint on changed files, and unit tests: every new rule both ways; silence only while payments start; pager repeat and wording; quiet in maintenance; another worker's claim; email only until the template is set; the settings and version checks. The full suite result is in the PR.
- e2e against PostgreSQL 16: new `platform-monitoring` (pages, repeats after the interval, quiet in maintenance, stops on acknowledge; release recorded at start; public minimum version; schedules), plus `platform-ops` and `rls-coverage`.
- Admin: `tsc`, lint, vitest (40 files, 255 tests), including On call, Schedules and Releases & backups.

## Assumptions and limits

- **Assumption.** Payment webhook, sign-in code and push counts are hourly counters in Redis, kept 26 hours. If Redis cannot be read, those checks are skipped.
- **Limit.** Paging needs the scheduled check to run. The outside heartbeat covers the case where it does not.
- **Limit.** The desktop app does not report its version, so its in-use count is not shown.
