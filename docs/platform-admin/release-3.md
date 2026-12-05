# Platform Control Center: release 3, overview, tenant 360 and platform audit

Date: 2026-12-05. A landing page with the platform's figures, a one-page view of each tenant, and a screen over the platform audit trail.

Each point says whether it is **verified** (run in a test or read in code), an **assumption**, or a **decision**.

## What shipped

### Overview (`/overview`, now the landing page)

- **Six cards:**
  - Revenue: MRR, ARR, paid tenants, expired, failed payments.
  - Tenants: active, dormant, suspended, new, trials running and ending, trial conversion.
  - AI cost: total, assistant, support bot, calls, daily bars, highest-spending tenant.
  - Support: needs attention, overdue, unassigned, bot handling, sweep warning.
  - Health: database use, lowest free disk, CPU, HTTP 5xx in 5 minutes.
  - Queues: waiting, active and failed jobs per queue.
- **What every card shows:**
  - its source;
  - its time range;
  - when it was read;
  - a link to the full list, where one exists.
- **Independent loading.** Each card loads and fails on its own: one failing source shows an inline error and a retry on its card only. **Verified** in vitest and in the screenshots, where the AI source returns 500.
- **Time range.** 7, 30 or 90 days, applied to tenants and AI cost. Revenue, support and health are "now".
- **Refresh.**
  - Counts refresh every minute while the tab is visible.
  - Health and queues refresh only when the page opens or on Refresh. **Decision:** each `platform/health` read writes an audit row (release 0), so polling would flood the trail.
- **Where the figures come from:**
  - Revenue: the existing `platform/subscriptions/dashboard`.
  - Support: `platform/support/counts` (release 2).
  - Health and queues: `platform/health`.
  - Tenants: the new `GET platform/overview/tenants`.
  - AI cost: the new `GET platform/ai-usage` (totals by purpose, model, top 10 companies and UTC day).
- **Metric definitions.** Tenant figures follow `metrics.md`:
  - **Active:** not suspended and a sign-in in 30 days, where a sign-in is a `LOGIN` audit row.
  - **Trial conversion:** trials that ended in the range and became paid within 7 days of the trial end, shown as "not enough data" below 5.

### Tenant 360 (`/tenants/:id`, the tenant's Overview tab)

- **One request** (`GET platform/tenants/:companyId/overview`) gathers:
  - **Account:**
    - identity and lifecycle: created, trial, first paid plan, subscription end;
    - plan, cycle and MRR (from the shared `mrrForCompany`);
    - published config version.
  - **People:**
    - active members;
    - members signed in within 30 days;
    - last sign-in and the 5 most recent sign-ins;
    - active plants against the total.
  - **Configuration:** feature flags, with links to Modules and Usage against quota.
  - **AI this calendar month (UTC):** assistant and support bot cost, shown separately.
  - **Support:** open, overdue and total chats, plus the 5 most recent.
  - **Payments:** failed payments in 30 days and recent payments.
  - **History:** the last 10 admin actions, linked to the audit trail filtered to this tenant, and a timeline that merges lifecycle, admin actions, support chats and payments.
- **Signals are listed one by one, each with its reason:**
  - suspended or read-only;
  - expired;
  - no sign-in for 14 days;
  - trial ending within 7 days;
  - failed payment in 30 days;
  - support overdue, or open.

  **Decision:** there is no combined score, as the plan requires. **Verified:** the response has no score field.
- **Failure handling.** If the overview request fails, the plants list from the existing tenant endpoint still shows. **Verified** in vitest.
- **Audit.** Opening the page writes `platform_tenant_view` to the platform trail with no tenant copy. **Verified** in e2e: one platform row and no tenant `audit_logs` row.

### Platform audit trail (`/audit`)

- **Table:** time, admin, action, tenant, outcome and reason, read from `PlatformAuditLog`.
- **Filters:** action, admin, outcome, from and to (a bare `to` date includes the whole UTC day), and tenant (from a tenant page link). Paging uses a cursor.
  - Filters live in the address, so a filtered view can be shared or bookmarked.
- **Details dialog:** admin, tenant, record, outcome, reason, request id and IP. A field-by-field before and after table marks changed fields; when only "after" values exist, it shows "Details recorded".
- **Export CSV:**
  - Exports the current filters, newest first, up to 10,000 rows. When the limit cuts the export short, the admin is told how many rows were exported.
  - The CSV is not cached (`Cache-Control: no-store`).
  - Cells starting with `= + - @`, a tab or a carriage return get a leading quote, so a spreadsheet does not run them as formulas. **Verified** in e2e and a unit spec. **Probe:** with the escaping removed, the e2e test failed; it was restored before commit.
  - Each export writes `platform_audit_export` with the filters, the row count and whether the export was cut short. **Verified** in e2e.
- **"Complete from".** The page says from which date every admin action is recorded with its reason and outcome. That is the date the release 0 migration (`20270223000000_platform_audit_trail`) finished, read from `_prisma_migrations`.
  - Earlier rows were copied from tenant audit logs and may lack a reason, an outcome and refused attempts; the page says so.
  - If the migrations table cannot be read, the page says the date is unknown rather than guessing.
- **Read-only:**
  - No route updates or deletes a record: `PUT` and `DELETE` on `/platform/audit/:id` return 404.
  - With system access, `updateMany` and `deleteMany` change 0 rows, because forced RLS has no UPDATE or DELETE policy.
  - **Verified** in e2e.

### Navigation

- New Overview and Security (Audit trail) groups.
- `/` now redirects to `/overview` instead of `/tenants`. Billing stays hidden until release 4.
- The support inbox accepts `?q=` to prefill its search, which is used by the tenant page's Inbox link.

## Other changes

- **Shared MRR function (findings item 7).**
  - `mrrForCompany` lives in `common/plans/mrr.ts`.
  - The subscription dashboard, the MRR milestone notifications and the tenant 360 view all use it.
  - `mrr.spec.ts` covers trial, monthly, missing cycle and yearly.
- **`metrics.md`, failed-job rate.**
  - BullMQ's counts are the jobs it still holds under each queue's retention, not a 24-hour window, so the rate is marked **not measured yet**.
  - The overview shows the held counts and says so.
  - A real rate needs completed and failed counters per queue (release 7).

## Endpoints added

All are behind `PlatformAdminGuard`, throttled (120 per minute; export 10 per minute), and run with system access.

| Method | Path | Audited |
|---|---|---|
| GET | `platform/overview/tenants?days=7\|30\|90` | no (counts only) |
| GET | `platform/ai-usage?days=7\|30\|90` | no (totals only) |
| GET | `platform/tenants/:companyId/overview` | `platform_tenant_view`, platform trail only |
| GET | `platform/audit` (filters, `cursor`, `take` up to 100) | no |
| GET | `platform/audit/meta` | no |
| GET | `platform/audit/export` | `platform_audit_export`, platform trail only |

**Decision:** reading counts and the audit list is not audited. These reads show aggregates or the trail itself, and auditing every page of the trail would bury real actions. Viewing one tenant and exporting are recorded.

## Deferred, with reasons

- **The tenant web app's `/platform/subscriptions` page is not redirected yet.**
  - The plan allows the redirect only after a side-by-side check that the overview shows the same figures.
  - The Revenue card reads the same endpoint, so MRR, ARR and paid tenants match by construction.
  - However:
    - the old page also shows email analytics, lifecycle stages and recent subscribers, which the overview does not;
    - the web app has no setting for the Control Center's address to redirect to.
  - Next step: add an admin URL setting to the web app, compare the two pages on staging, then redirect. This can come with release 4's billing screens.
- **Recent failed jobs for one tenant** are not in tenant 360: jobs are not recorded per tenant in a queryable form today.
- **A real failed-job rate** (see `metrics.md`).

## Known limits

- **Active tenants and sign-ins** depend on `LOGIN` audit rows. If a deployment prunes `audit_logs`, older sign-ins disappear and tenants can look dormant.
- **The tenants card** reads every company row in one query. That is fine at today's scale; past several thousand companies it should move to SQL aggregates.
- **Top companies by AI cost** are the top 10 only.
- **"Used by" in the route matrix** lists `web` for some new routes (`/audit`, `/overview`). These are false matches on the web app's own pages with the same endings; the web app does not call these platform routes.
- **Mobile.** No mobile change. The mobile API is untouched; all routes are new `platform/...` paths.

## Rollout and rollback

- **No migration.** Deploy the API and admin together. The admin's new pages call the new endpoints; an older API would show inline errors on the Tenants and AI cost cards, tenant 360 and the audit page, and nothing else would break.
- **Rollback:** deploy the previous build. Nothing is stored except new audit rows, which stay.

## Verification (run on 2026-12-05)

| Check | Result |
|---|---|
| API `tsc --noEmit` | pass |
| API eslint on changed files | pass |
| API unit tests (`npx jest`) | 445 suites passed, 1 skipped; 3,833 tests passed, 10 skipped |
| API e2e `platform-overview` (new) | 4 tests passed |
| API e2e `platform-admin-access`, `platform-subscriptions`, `rls-coverage`, `support-chat` (with `platform-overview`) | 5 suites, 30 tests passed |
| Admin `tsc`, eslint and vitest | pass; 20 files, 120 tests |
| Screenshots (Playwright, mocked API) | overview (all sources up, and one failing), tenant 360, audit trail and its details dialog; desktop and phone, light and dark |

Not run: the full API e2e suite (only the suites above), the web suite (no web code changed), and the mobile app.
