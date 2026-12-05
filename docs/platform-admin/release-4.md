# Platform Control Center: release 4, organisation lifecycle and billing

Date: 2026-12-05. Platform admins can suspend and reactivate a tenant, change its plan, extend a trial, keep admins-only notes, and see each tenant's invoices and payments and the platform's revenue by month.

Each point says whether it is **verified** (run in a test or read in code), an **assumption**, or a **decision**.

## Decisions taken with Tharun

- **Suspension is a full block.**
  - Sign-in, token refresh, workspace switch, existing access tokens and API keys are refused with 403 `WORKSPACE_SUSPENDED` ("This workspace has been suspended. Contact SoftDigit support.").
  - Open sessions are ended.
  - Read-only platform support sessions still work, and so does signing out.
- **Change plan switches the plan and keeps the dates.**
  - Plan and billing cycle change at once. Paid-until and first-paid dates stay. No invoice is issued, because no money moves.
  - A trial or lapsed tenant needs a complimentary end date (1 to 366 days ahead). It then becomes `ACTIVE` with `complimentary = true` and is not counted as revenue.
  - Downgrades are allowed. The preview lists plan limits the tenant would exceed. **Verified in code:** today only bulk product import enforces plan limits, so the dialog says the excess is a warning, not a block.

## What shipped

### Suspension (API)

- **Separate from billing (decision).** New `Company.suspendedAt`, `suspendedReason` and `suspendedById`.
  - Billing sets `subscriptionStatus = SUSPENDED` by itself: after a failed renewal, a refund, or an unpaid new sign-up. That still means read-only, and it never locks anyone out.
  - A deleted company (`isActive = false`) is treated as closed too.
- **One decision, used everywhere:** `common/auth/company-suspension.ts`.
  1. **Sign-in, every method.** `chooseSignInCompany` skips closed workspaces, so a person with another open workspace lands there. Only someone whose every workspace is closed is refused. The company-code sign-in path checks the chosen company.
  2. **Refresh.** `refreshFromToken` checks the session's company.
  3. **Workspace switch.** `switchWorkspace` checks the target.
  4. **Every request.** A global `CompanySuspensionGuard`, registered after `SupportSessionGuard`. It covers access tokens issued before the suspension and API keys alike.
- **Caching.** Lookups are cached for 15 seconds per API process, and the cache is cleared on the process that made the change. Other instances refuse within 15 seconds (**assumption** that 15 seconds is acceptable; the open sessions are revoked at once anyway).
- **No self-lockout.** Suspending a company where an allowlisted platform admin is an active member is refused with 409 `TENANT_HAS_PLATFORM_ADMIN`.

### Lifecycle actions (`modules/platform-lifecycle/`)

| Endpoint (`platform/tenants/:companyId/...`) | Notes |
|---|---|
| `POST lifecycle/preview` | Read-only. Shows before and after, members, open sessions, plan limits exceeded, and `blocked` with the same rule the action applies. |
| `POST suspend` | `confirmCode` must equal the company code (any case). Ends open sessions. |
| `POST reactivate` | Clears the suspension. Billing is untouched. |
| `POST plan` | As described above. |
| `POST trial/extend` | Trial only, 1 to 90 days. The new end is the later of now and the old end, plus the days. An expired trial becomes `ACTIVE`, because the expiry job only reselects active trials. |
| `GET lifecycle` | Lifecycle audit rows, notes and milestones. |
| `POST notes` | Admins-only, 1 to 2,000 characters. |
| `GET billing` | Invoices and the latest 50 payments. Never creates invoices. |
| `GET billing/invoices/:id/pdf` | Audited as `platform_invoice_view`. |
| `GET platform/revenue?months=1..24` | Collected per month by plan, failed and refunded counts, MRR, ARR, paying and complimentary counts. |

- **How every write works:**
  - It runs in one transaction that locks the company row.
  - It needs a reason (3 to 500 characters) and a `requestId`. The same `requestId` returns the first result and writes nothing more (`replayed: true`). **Verified:** one audit row after two sends.
  - It is audited (`platform_tenant_suspend|reactivate|plan_change|trial_extend`) with before and after values, the reason, and a copy in the tenant's own audit log.
- **Notes** live in a new `company_notes` table: forced RLS, system access only, no update or delete. The audit row (`platform_tenant_note`) has no tenant copy and does not contain the text. **Verified:** a tenant-scoped read sees no notes.

### Complimentary plans and revenue

- **Excluded from paid figures.** `complimentary` tenants are left out of paid tenants and MRR on the subscription dashboard, the overview and tenant 360, and out of MRR milestone notifications. The dashboard has a new `complimentary` count.
- **Cleared on payment.** The flag is cleared on any real paid activation (`activatePaidPlan`, `consumeVerifiedPayment`, onboarding capture).
- **No invoices for free plans.** The invoice backfill's legacy fallback created a list-price invoice for any PRO or PLUS company with no payments. That would have invoiced complimentary tenants, so it now skips them. **Verified** in e2e through the tenant's own billing page. **Probe:** with the check removed, that test failed.

### Directory (`GET platform/tenants`, backward compatible)

- Filters: `plan`, `status`, `state` (`working`, `suspended`, `inactive`, `complimentary`), `trialEndingDays`.
- `sort`: created, name, trial end, paid until. Date sorts list only tenants that have that date.
- Each item gains the cycle, trial end, paid-until, suspension date and complimentary flag.

### Web app

- A 403 `WORKSPACE_SUSPENDED` on any signed-in request, refresh or startup signs the user out and opens `/login?reason=workspace-suspended`. That page says "This workspace has been suspended. Contact SoftDigit support."
- A sign-in attempt refused for this reason stays on the form, which shows the server's message.
- Any other 403 is unchanged. **Verified** in vitest.
- **Old `/platform/subscriptions` page:** shows a "moved to the Control Center" note when `VITE_ADMIN_URL` is set (only an http or https address is used). The page itself stays, because email analytics and lifecycle stages are not in the admin yet. The redirect is still deferred.

### Admin

- **Tenants:** plan, subscription and state filters and a sort, all kept in the address. A trial end or paid-until column. "Suspended by SoftDigit" is shown in red; billing's own suspension shows as "billing suspended" in amber.
- **Tenant header:**
  - a suspended banner with the date and reason;
  - an Actions menu: Suspend or Reactivate, Change plan, and Extend trial (trials only).
- **Every action dialog:**
  - loads the preview first;
  - cannot be confirmed while the preview is loading or blocked;
  - asks for a reason;
  - keeps one `requestId` for its whole life, so a retry after an error cannot apply the action twice;
  - for Suspend, also needs the typed company code.
- **New tenant group "Billing & lifecycle":**
  - **Billing:** invoices with PDF download, and payments.
  - **Lifecycle & notes:** history, milestones, and notes marked "Admins only, never shown to the tenant".
- **New Billing group, Revenue page (`/revenue`):**
  - KPIs, monthly bars by plan, and a monthly table.
  - Invoice backfill with a required reason. The existing endpoint gained an optional `reason`, which is audited.
- **Overview:** the Tenants card separates "Suspended" (no access) from "Billing stopped" (read-only). The Revenue card notes complimentary tenants and links to `/revenue`.

## Fixes found on the way

1. **Lifecycle audit tenant copy was refused by RLS.**
   - The platform trail row was written, but the tenant's copy was written from the admin's own company scope and failed silently.
   - It is now written with system access. **Verified** in e2e.
2. **Support-session activation failed on first try (pre-existing).**
   - `POST support-sessions/:id/activate` changed the status, then the tenant audit row was refused by RLS, so the request returned a database error and the activation was never recorded. Expiry and end had the same pattern.
   - These rows are now written with system access. **Verified:** activation returns 201 with exactly one `SUPPORT_SESSION_ACTIVATED` row.
3. **Tenant-usage writes** (rate policy, alert policy, alert acknowledgement, quotas) now also write `platform_tenant_usage_set` to the platform trail. This closes the findings gap from release 0.
4. **SaaS invoice numbers could collide across tenants (pre-existing; separate commit).**
   - `nextInvoiceNumber` took "highest + 1" from `subscription_invoices`. Inside a tenant request, forced RLS shows only that tenant's invoices, so it could return a number another tenant already holds. Invoicing then failed with a unique-constraint error.
   - Numbers now come from a new `subscription_invoice_counters` table (one row per month, advanced with an atomic upsert in the invoice's transaction). It holds no tenant data and is listed in the RLS coverage test with that reason.
   - The migration seeds each month from the highest number already issued.
   - **Verified:** three tenants invoiced at once through their own billing pages get distinct numbers. **Probe:** with the old read-based numbering, that test failed.

## Migrations

- **`20270301000000_org_lifecycle`**
  - Adds four nullable or defaulted columns on `companies` and the `company_notes` table (RLS, system-only SELECT and INSERT).
  - Rollback steps are at the end of the file.
- **`20270302000000_subscription_invoice_counters`**
  - Creates the counter table and seeds it.
  - Rollback: drop the table and deploy the previous build.

## Rollout and rollback

1. Deploy the API with both migrations, then the admin and the web app. Older admin and web builds keep working against the new API: every new field is optional and every route is new.
2. **Before suspending anyone**, check that each platform admin account is not an active member of the tenant (the API refuses it anyway).
3. **Rollback:** deploy the previous API build.
   - The previous build ignores `suspendedAt`, so every suspended tenant becomes usable again. Write down which tenants are suspended before rolling back.
   - Complimentary tenants would count as paid again.
   - The previous build would number invoices by reading them again, which brings back the collision bug.

## Known limits

- **Mobile UI text.** The mobile app receives the same 403 `WORKSPACE_SUSPENDED` on its existing routes. Its UI text is release 9. The mobile API shape is unchanged.
- **Refunds and payment retries** are not possible from the admin: the Razorpay integration supports neither.
- **No bulk actions.**
- **"Used by" in the route matrix** lists `web` for `platform/revenue` and `platform/tenants/:companyId/lifecycle`. These are false matches on web pages with the same path endings.
- **Invoice month.** It still uses the server's local time zone (unchanged).

## Verification (run on 2026-12-05)

| Check | Result |
|---|---|
| API `tsc --noEmit`, eslint on changed files | pass |
| API unit tests (`npx jest`) | 448 suites passed, 1 skipped; 3,843 tests passed, 10 skipped (skips existed before) |
| API e2e `platform-lifecycle` (new) | 8 tests passed |
| API e2e `subscription-invoice-numbers` (new) | 1 test passed |
| API e2e: workspace-switch, mobile-workspaces, mobile-session-rules, auth-csrf, multi-workspace-isolation, api-keys, billing-write, platform-subscriptions, platform-overview, rls-coverage, support-chat, platform-admin-access, tenant-usage | all passed (13 suites with platform-lifecycle: 74 tests; tenant-usage 16 tests) |
| Probes (reverted) | suspension guard check removed: e2e failed. Complimentary invoice guard removed: e2e failed. Old invoice numbering: e2e failed. |
| Admin `tsc`, eslint, vitest | pass; 21 files, 128 tests |
| Web `tsc`, eslint on changed files, vitest | pass; 236 files, 1,230 tests |
| Screenshots (Playwright, mocked API) | tenants, tenant billing, lifecycle and notes, suspend and change-plan dialogs, suspended banner, revenue; desktop and phone, light and dark |

**Not run:**

- the full API e2e suite (only the suites above);
- the mobile app;
- Playwright end-to-end against a real API.
