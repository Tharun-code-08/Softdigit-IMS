# Plans: the 2027 reference

This is the single reference for what the plans are, what they cost, what they allow and where each rule lives in code. It describes the code on the `feat/new-plans` branch (HEAD `c60213e0`). Where the code and an earlier brief disagreed, the code is described here and the difference is listed in section 14.

Marks: **(set)** = a number the product owner decided; **[CHECK]** = could not be verified in code; **[CONFIRM]** = a business or legal choice a person must confirm before it is published.

Owner decisions: 2026-12-09 (pricing plan), earlier tier decisions of 2026-11-26 where still true.

## 1. The plans

| Name shown to customers | Internal id (database, API) | Price a year before GST | GST 18% | Payable | Billing |
|---|---|---|---|---|---|
| Trial | `TRIAL` | free | none | none | 15 days, no card |
| Starter | `PRO` | ₹30,000 **(set)** | ₹5,400 | ₹35,400 | yearly only |
| Growth | `PLUS` | ₹60,000 **(set)** | ₹10,800 | ₹70,800 | yearly only |
| Enterprise | `PLUS` + a `CompanyPlanOverride` record | agreed in writing (`agreedYearlyPaise`) | 18% on the agreed price | agreed | yearly |

- The ids never change. `PLAN_NAMES_2027` (Trial, Starter, Growth) and `PLAN_NAMES_LEGACY` (Trial, Pro, Plus) in `plan-config.ts` map ids to names; `planDisplayName(plan, newPricing)` picks one. An Enterprise customer's own `label` replaces the name (`BillingQuoteService.pricingContext`).
- The monthly figures shown beside "billed annually" (₹2,500 and ₹5,000, `PLAN_PRICING_2027.*.displayPerMonth`) are for comparison on the page and are never charged.
- Enterprise is not a fourth plan. It is Growth plus a per-customer record (label, limits, agreed price, notes). The override applies **only while the workspace is on `PLUS`**; on any other plan it is ignored (`limitsFor` in `plan-override.ts`).
- GST is added on top: `gstOnNet` is CGST and SGST, each half of the rate rounded to the paisa, so the tax is always an even number of paise and an inter-state sale shows the same total as IGST.
- Launch offer (needs a coupon, section 8): 12 months plus 2 free months, for the first 20 paying customers or until 31 January 2027, whichever comes first **(set)**.

## 2. Limits

All four are enforced by `PLAN_LIMITS` in `apps/api/src/common/plans/plan-config.ts`. Every number is higher than the old plans, so the limits ship for everyone and are **not** behind the switch.

| Limit | Trial | Starter | Growth | Enterprise |
|---|---|---|---|---|
| Users | 2 | 3 | 6 | agreed (`maxUsers`) |
| Shops (any stock location) | 1 | 3 | 10 | agreed (`maxShops`) |
| Products (SKUs) | 500 | 10,000 | 50,000 | agreed (`maxSkus`) |
| Integrations | 1 | 1 | 3 | agreed (`maxIntegrations`) |

A null field in the Enterprise record means "as Growth". No plan is unlimited. A cap only refuses **new additions**; a workspace already over a cap keeps what it has and nothing is deleted by a plan change.

### Definitions (what the code counts)

- **User**: a person with an active membership of the workspace, owner and administrators included. `assertUserLimit` counts `user` rows with `memberOf(companyId)` (membership status ACTIVE) and `deletedAt = null`. Removed and suspended people do not count.
- **Shop**: any `Shop` row of the company: branch, counter outlet or warehouse (`assertWarehouseLimit` counts `shop` rows). The error text still says "warehouse"; the web screens and pages say "shop".
- **Product (SKU)**: one active product, counted once however many shops stock it. `countActiveSkus` in `plan-override.ts` is `COUNT(DISTINCT product_id)` over active `product_plants` of the company's shops. A variant is an ordinary product linked to a template (schema: "a variant is an ordinary product linked to it"), so it counts on its own. [CHECK] whether a variant template that is never stocked has an active `product_plants` row; if it does, it counts too. The old text of this file and the comment above `PlanLimits` still say "a SKU is an active product in one shop, so a product in two shops counts twice"; that is no longer true.
- **Integration**: one `IntegrationConnection` row (one connected outside account), checked in `connections.service.ts`.
- Check and create happen in one transaction under an advisory lock per company and resource, so two parallel creates cannot both pass (`lockLimit`).

### Documents, storage and API use

No published number; the Terms carry a fair-use clause. Nothing in code caps storage or API calls per plan. `api` (API keys, outbound webhooks) is a Growth feature.

## 3. Trial

- Length: **15 days under the new rules, 7 before them** (`NEW_TRIAL_DAYS`, `LEGACY_TRIAL_DAYS`). The env variable `TRIAL_DAYS`, if set, overrides both for new trials; it must be **unset** in production for the 15 days to apply. A running trial keeps the length it was given (`trialLengthDays` reads its own dates). New trials read the switch per workspace when they are created (`subscription.service.ts` ~544, `welcome.service.ts` ~253).
- Features: **everything Starter has except** `workspace_mail` (a workspace address on our mail domain) and `whatsapp_documents` (sending documents from the workspace's own WhatsApp Business number). That is `TRIAL_CLOSED` in `plan-config.ts`. Growth-only features stay closed (`PLUS_ONLY`). Report downloads (`report_export`), the point of sale, e-way bills, price lists, serial numbers and bank reconciliation are open so the trial can show them.
- Document caps (`TRIAL_DOCUMENT_CAPS`), counted per company; opening documents and entries made by the opening-balance tools are not counted:

| Kind | Cap | What counts |
|---|---|---|
| Invoices, counter bills and credit notes | 100 | invoices (not opening) plus credit notes |
| Supplier bills | 100 | not opening |
| Payments | 100 | customer receipts, supplier payments and payment entries together |
| Sales orders | 100 | all sales orders. A counter bill writes a sales order of its own, so counter bills also fill this cap |
| Purchase orders | 100 | all |
| Journal entries | 50 | made by hand (`generatedBy` null) |
| Bank accounts | 1 | |
| Fiscal years | 1 | |

  Enforced by `PlanFeatureGuard` on routes tagged `@TrialDocumentCap`, and by `assertTrialDocumentCap` for the assistant's create tools. The brief for the 2027 plans listed the first six; **bank accounts (1) and fiscal years (1) are also in code**.
- Other trial caps: 5 custom fields per module, 25 recipients a day through the platform relay address (`BUSINESS_RELAY_DAILY_CAP.TRIAL`), 0 from a Softdigit workspace address (not included).
- Trial end: the workspace is read-only **at once**. There is no grace period for a trial (section 9).

## 4. Features by plan

`planAllowsFeature(plan, feature)`:

- **Growth (`PLUS`)**: every feature.
- **Starter (`PRO`)**: every feature except `PLUS_ONLY` = `api`, `audit_rbac`, `dispatch`, `accounting_advanced`, `enterprise_reports`, `customization`, `backup_automation`.
- **Trial**: Starter's list minus `TRIAL_CLOSED` = `workspace_mail`, `whatsapp_documents`.

A plan gate refuses **writes and keeps reads open**, so a workspace that moves to a lower plan can still open what it made (reports that are themselves the feature also gate reads). Routes are gated by the module registry (`planGate`) or `@RequiresPlanFeature`; the web app shows an upgrade prompt naming the plan.

| Area | Trial | Starter | Growth | Gate key |
|---|---|---|---|---|
| Dashboard, products, suppliers, customers, storage locations, stock receive/send/returns, transfers, stocktake, labels, notifications | Yes | Yes | Yes | none |
| Approvals and workflows | Yes | Yes | Yes | none: approvals stay on every plan (decided 2026-11-26) |
| Price lists and pricing rules | Yes | Yes | Yes | `pricing` |
| Customer groups, territories, sales persons | Yes | Yes | Yes | `customer_groups` |
| Serial numbers | Yes | Yes | Yes | `serials` |
| Point of sale (counter billing) | Yes | Yes | Yes | `pos` (POS routes carry `@RequiresPlanFeature('pos')`) |
| Dispatch (reserve, pick, deliver, delivery notes) | No | No | Yes | `dispatch` |
| Purchase orders, quote requests (RFQs) | Yes (cap) | Yes | Yes | `purchase_orders`, `rfqs` |
| Contracts, supplier portal | Yes | Yes | Yes | `contracts`, `supplier_portal` (= `vendor_portal`) |
| Sales quotations, sales orders | Yes (cap) | Yes | Yes | `sales_quotations`, `sales_orders` |
| Invoices, credit notes, customer payments | Yes (cap) | Yes | Yes | `invoices`, `payments` |
| E-way bills | Yes | Yes | Yes | `eway_bills` |
| Standard reports | Yes | Yes | Yes | `reports` |
| Report and list downloads (CSV, Excel, PDF reports) | Yes | Yes | Yes | `report_export`. Documents (invoice, credit note, PO, e-way bill and statement PDFs), backups, import templates and import results are downloadable on every plan |
| Enterprise reports | No | No | Yes | `enterprise_reports` (reads too) |
| Accounting base: chart, setup, ledgers, trial balance, P&L, balance sheet, GST setup and registers | Yes (caps) | Yes | Yes | `accounting` |
| Bank reconciliation and rules, cheques, TDS, GSTR-2B, bills of entry, collections and late fees, cash flow statement | Yes | Yes | Yes | `accounting_standard` |
| Recurring journals, budgets, fixed assets, deferrals, exchange rates and FX revaluation, bank guarantees, payment orders, invoice discounting, shares, customer subscriptions, analysis reports and custom statements, e-invoicing (once a real GSP is live) | No | No | Yes | `accounting_advanced` |
| Integrations | Yes (1) | Yes (1) | Yes (3) | `integrations` + limit |
| Backups: manual (download or email) | Yes | Yes | Yes | `backups` |
| Backups: scheduled and Google Drive | No | No | Yes | `backup_automation`. A schedule saved on Growth stops running after a downgrade |
| API keys and outbound webhooks | No | No | Yes | `api`. Revoking a key always works |
| Audit logs and custom roles (RBAC) | No | No | Yes | `audit_rbac` |
| Form studio, managing extensions | No | No | Yes | `customization`. Installed extensions keep running on any plan |
| Workspace address on our domain (`name@mail.softdigitconsulting.com`) | No | Yes | Yes | `workspace_mail`; after a downgrade below Starter the address stops sending |
| Send customer documents from the workspace's own WhatsApp Business number | No | Yes | Yes | `whatsapp_documents`; Meta bills the workspace's own WhatsApp account, so there is no cap |
| Web, mobile and desktop apps | Yes | Yes | Yes | none |

Supporting per-plan numbers (all in `plan-config.ts`):

| Setting | Trial | Starter | Growth | Name |
|---|---|---|---|---|
| Custom fields per module | 5 | 20 | 100 | `CUSTOM_FIELDS_PER_MODULE` (fields over the cap after a downgrade stay) |
| Emails a day from a Softdigit workspace address | 0 | 200 | 500 | `WORKSPACE_MAIL_DAILY_CAP` (Indian calendar day, per recipient) |
| Emails a day from the platform relay ("<Shop> via SoftdigitIMS") | 25 | 200 | 500 | `BUSINESS_RELAY_DAILY_CAP` (proposed numbers from the mailing plan) |

### Data import (`IMPORT_LIMITS`)

| Limit | Trial | Starter | Growth |
|---|---|---|---|
| Rows per file | 500 | 5,000 | 20,000 |
| File size | 2 MB | 10 MB | 25 MB |
| Imports per month | 10 | 100 | 500 |
| Imports running at once | 1 | 3 | 5 |
| Import types (products, suppliers, customers, opening stock, opening balances) and industry templates | All | All | All |

A platform admin can give one company other import limits through the `import_limits_v1:company:<id>` system setting.

## 5. Support (promises on the pages; not enforced in code)

| | Starter | Growth | Enterprise |
|---|---|---|---|
| Hours | Monday to Saturday, 10 am to 7 pm India time, by email and WhatsApp | same | agreed in writing |
| First reply | within 1 working day | within 4 working hours | agreed in writing |
| Setup guidance | included | included | included |
| Remote training sessions | 1 | 2 | quoted |
| Data migration | paid service | paid service | quoted |

These strings live in `plan-catalogue.ts` (`SUPPORT_HOURS` and each plan's `support`). **Not offered and never to be promised**: dedicated deployment, single sign-on, an uptime figure or SLA, "priority support" as an undefined phrase. `plan-catalogue.spec.ts` fails if the 2027 catalogue contains "Priority support", "uptime", "single sign-on", "dedicated deployment" or "SLA".

Known leftovers outside the 2027 catalogue (they show only while the switch is off): `apps/web/src/lib/plans.ts` (`PLAN_CATALOG`, `UPGRADE_HIGHLIGHTS`) still lists "Priority support" for Plus and the old limits ("5 users, 5 warehouses, 5,000 SKUs"). The Enterprise card in the catalogue and in `ENTERPRISE_PLAN` says "Dedicated onboarding": [CONFIRM] that this is a service promise you want, and not read as "dedicated deployment".

## 6. The new-pricing switch: what it controls and what ships for everyone

The switch is the feature flag **`new-pricing`** (`feature-flags.service.ts`; built-in default off; platform-admin only). Three levels: a per-workspace override (Control Center, tenant page, Features tab; `PUT /api/v1/platform/tenants/:companyId/features/new-pricing`), the platform default for every workspace without an override (the server environment variable `WORKFLOW_FLAG_NEW_PRICING=true`, read at start, so changing it needs a restart), and an emergency kill switch that turns the flag off for every workspace (Control Center, Feature flags page; `PUT /api/v1/platform/feature-flags/new-pricing/kill`, with a reason, audited; stored in `platform.feature_flag_kills`). The kill wins over an override and over the default. A sign-up checkout, which has no workspace yet, follows the platform default (`newRulesFor(null)`).

**Controlled by the switch (per workspace):**

- Prices: yearly-only 2027 price table instead of `PLAN_PRICING` (the old monthly/yearly table).
- Billing: yearly only; a monthly request is refused with "Plans are billed yearly".
- GST on top (`SUBSCRIPTION_GST_PERCENT`).
- Upgrade credit, change modes (`now`, `at_renewal`), downgrade at renewal, the "does it fit" check.
- One promotion per order, the 50% renewal discount, Enterprise agreed price.
- Plan names (Starter, Growth) and the 15-day trial.
- Order stamp `pricingVersion = rules-2027-v1` (off: `catalog-2026-01-tax-zero`, "every price is final, no tax added").

**Ships for everyone, with or without the switch:** the new limits (section 2), the feature gates and `TRIAL_CLOSED`, the trial document caps, import limits, workspace mail and relay caps, Enterprise **limit** overrides, the public catalogue endpoint `GET /api/v1/public/plans` (returns both catalogues and a `defaultVersion`), the data-deletion warning emails (section 10), billing details on checkout, subscription invoices and credit-note numbering.

With the switch off, `quote()` reproduces the old numbers exactly: the coupon price or the list price, no credit, tax forced to 0 even if `SUBSCRIPTION_GST_PERCENT` is set. Setting the GST variable before the switch is therefore safe.

## 7. How an order is priced (`billing-quote.ts`, `billing-quote.service.ts`)

Order of work in `BillingQuoteService.quote`:

1. `listPaise`: the 2027 yearly price, or the Enterprise agreed price when the workspace is on `PLUS`, yearly, with a `CompanyPlanOverride.agreedYearlyPaise`. Monthly is refused under the new rules.
2. Coupon (if a code was typed): `CouponService.quote` with `basePaise = listPaise`. Checked for: active, valid dates, plan, billing cycle, the workspace's own earlier use, `maxRedemptions` (counted as distinct workspaces with a **paid** order).
3. Change mode (`chooseChangeMode`), only for an existing workspace:
   - no running paid period (trial, or lapsed): `now`.
   - higher plan (Starter to Growth): `now` with credit, unless the customer asks for `at_renewal`.
   - same plan: `at_renewal` (the new 12 months start when the current period ends).
   - lower plan (Growth to Starter): `at_renewal` only; asking for `now` is refused ("A lower plan starts when your current period ends"). The workspace must fit the lower plan **when the order is made** (`assertFits` names what is over, for example "7 users (allows 6)"). The check is not repeated when the plan switches.
   - one scheduled change at a time (`pendingPlan` set refuses a new order: "Contact support to change it").
4. Credit (mode `now` only): `unusedCreditPaise` adds, for every paid, consumed period still running, `upgradeCreditPaise` = net paid (price before GST, after any discount) × time left ÷ time in the period, **worked in milliseconds** with BigInt, never more than was paid. A period with bonus months is longer, so each day is worth less. A payment made before the 2027 rules has no period of its own: the latest such payment is spread from its `consumedAt` to the company's `subscriptionEndsAt`.
5. Promotions, **one per order**: the 50% renewal discount (`RENEWAL_DISCOUNT_PERCENT`) applies to a workspace that has a paid order stamped `catalog-2026-01-tax-zero` and none yet stamped `rules-2027-v1`. It is skipped when there is an Enterprise agreed price. It cannot be combined with a coupon (the quote is refused: "Remove the coupon to keep the discount"), so **a workspace that is entitled to the renewal discount cannot use the launch coupon**. The discount applies to the **first payment under the new rules, whatever it is** (a same-plan renewal or an upgrade), not only to a renewal. A coupon does apply on top of an Enterprise agreed price (the code passes the agreed price as the coupon base), although a code comment says neither stacks.
6. `orderTotals`: net = after-discount price − credit, never below ₹1 (`MIN_ORDER_PAISE`, Razorpay refuses less) or the price itself if that is lower; GST = `gstOnNet(net)`; total = net + GST. The credit actually applied is returned.
7. A bonus-months coupon keeps the price and adds free months to the period (`resolvePaidPeriod`).

Period rules (`resolvePaidPeriod`): `now` starts now; `at_renewal` starts when the running paid period ends (same plan: the paid time is extended; other plan: **deferred**, so the company keeps its plan and `pendingPlan`, `pendingBillingCycle`, `planSwitchAt` record the switch); 12 calendar months are added with the day clamped to the end of a short month (31 Jan plus one month is 28 or 29 Feb); bonus months follow.

Worked example (switch on, GST 18): Starter, 4 months used of 12, upgrading to Growth: credit = ₹30,000 × 8/12 = ₹20,000; net = ₹60,000 − ₹20,000 = ₹40,000; GST ₹7,200; pay ₹47,200.

Billing details (`billing-details.ts`): legal name, GSTIN (check digit validated), state (taken from the GSTIN when given, must agree with it), address, and a billing contact email that receives copies of invoices and billing notices. The place of supply decides CGST+SGST or IGST (`isIntraStateSupply`: same state, or either state unknown, counts as in-state). Invoices carry the SAC code, seller GSTIN, buyer snapshot and period.

Buyers outside India are not sold through checkout: rupee-only, domestic GST. [CHECK] no code refuses a non-Indian buyer at checkout; the rule is enforced by the pages sending those buyers to the Talk-to-us form.

## 8. Coupons

`SubscriptionCoupon` (Control Center, Billing, Coupons). Types: `PERCENT`, `AMOUNT`, `BONUS_MONTHS` (1 to 24 months). Fields: `maxRedemptions`, `plans` (`pro`, `plus`; empty = all), `billingCycles` (`yearly`; empty = all), `validFrom`, `validUntil`, `active`. Each workspace may redeem a code once (a paid order carrying it). A redemption counts only when paid, so two workspaces that quote at the same time can both pass the last use; "first 20" can be exceeded by a few. The error text for a wrong plan still says "Pro" or "Plus" (legacy names).

## 9. Expiry, grace and read-only

- **Paid plan**: `isSubscriptionEntitled` and `SubscriptionService.writeBlockReason` allow 3 grace days after `subscriptionEndsAt` (`SUBSCRIPTION_GRACE_DAYS`, default 3, read from the environment at each check). After that, or when the status is EXPIRED or SUSPENDED, every write is refused with `SUBSCRIPTION_READ_ONLY` ("Your subscription has expired. Your data is read-only until you renew."). A company with no end date recorded is never blocked.
- **Trial**: there is **no grace**. A trial whose end date has passed (or status EXPIRED) is read-only straight away ("Your N-day trial has ended. Your data is read-only until you upgrade.").
- The switch-over service has its own constant `GRACE_DAYS = 3` for "a period that ended no more than 3 days ago still counts as running"; it does not read the environment variable.
- Always writable while read-only (`SubscriptionWriteGuard`, `ALWAYS_WRITABLE`): auth (sign-in/out), billing (paying), platform, notifications, devices, `users/me`, email preferences, `backups`, `export`, `pdf`; API-key revocation. For 30 days after the end of the plan or trial, check-ins of staff in the HR app and their photos are taken too. Reads (GET/HEAD/OPTIONS) always pass. So sign-in, viewing and **data export keep working**.
- `SUBSCRIPTION_READ_ONLY_ENFORCED=false` turns the guard off; it must not be set in production.
- Plans do not renew by themselves: payments are one-off. The renewal emails say so.

## 10. Reminders and deletion

Campaigns in `lifecycle-rules.constants.ts`, sent by `engagement-tracker.service.ts` (the day count must match exactly on the day):

| Moment | Campaign |
|---|---|
| Trial | welcome; nurture on days 1, 3, 7, 14, 21, 30, 45, 60, 75, 90 (marketing, opt-out honoured); `trial_expiry` at 7, 3 and 1 days before the end; `trial_expired_day_0` (transactional), then marketing mails at 3, 7 and 14 days after |
| Yearly paid plan | `renewal_yearly_N` at **30, 15, 7, 3, 1 and 0 days** before the end (transactional, copied to the billing contact) |
| Monthly paid plan | `renewal_monthly_N` at 3, 1 and 0 days |
| After the end | `paid_ended` 1 day after; dunning mails after a failed payment (0, 1, 3, 7, 14 days); payment follow-ups 1, 3, 7 days after the failure |
| Deletion warnings | `data_deletion_warning_1` 335 days after the end (about 11 months), `data_deletion_warning_2` 350 days after (about 11 and a half months). Sent only to workspaces with the `new-pricing` flag on (checked in `subscription-lifecycle.processor.ts`) |
| Price change | `platform_pricing_notice`, once per paying workspace, sent by the switch-over `send_notice` step |

- `RENEWAL_OFFSETS.YEARLY` is `[7, 3, 1, 0]` but is used **only** to label the lifecycle stage "renewal due"; the emails follow the campaign list above (30, 15, 7, 3, 1, 0). [CHECK] whether the 30 and 15 day stage labels should be added.
- **Deletion after 12 months is not automatic.** The warnings say a platform admin deletes the workspace; there is no purge job for workspaces (the only scheduled purge is for leads, below). The two warnings are `paidOnly`, so a **trial that is never paid for gets no deletion warning**. A restored workspace that is never renewed is not deleted by anything.
- The deletion warnings are not behind the switch. Each is sent on the exact day 335 or 350 after a paid plan's end date, so any workspace that happens to be on that day when this code is deployed will be told its data is deleted in a month or two. The live Cancellation page still says "Your data is not deleted". The legal pages (see `docs/legal-drafts`) must go live before or together with the first deploy that carries these mails.
- **Blocker for the deletion clause**: `SubscriptionInvoice.company` is `onDelete: Cascade`. Deleting a workspace deletes **Softdigit's own GST invoices and credit notes** for that customer (`SubscriptionPayment.company` is `SetNull`, so payments stay but lose their link and their invoice link). The statement "we keep billing records as our tax records" is false until deletion archives or detaches the invoices first.
- Leads from the Talk-to-us form that are not won are deleted 24 months after they were created (`lead-retention.ts`, `LEAD_RETENTION_MONTHS = 24`, job `lead-retention` in `platform-check.scheduler`); their notes go with them (cascade). A won lead is never deleted by this job.

## 11. Enterprise records

`CompanyPlanOverride` (one per workspace): `label`, `maxUsers`, `maxShops`, `maxSkus`, `maxIntegrations`, `agreedYearlyPaise`, `notes`, `updatedByEmail`.

- Written only by platform admins: `PUT /api/v1/platform/tenants/:companyId/plan-override` (set), `DELETE` (clear), `GET` (summary: limits in force, usage, whether the override is effective). Each change needs a `reason` and a per-dialog `requestId` and is audited.
- Limits apply on `PLUS` only. Moving a workspace off Growth stops the override applying; it stays in the table.
- The agreed price replaces the catalogue price once the switch is on for the workspace. A bank-transfer payment is recorded with `POST /api/v1/platform/tenants/:companyId/billing/offline-payment` (`OfflinePaymentService`).
- Enterprise is sold by a separate written agreement with its own yearly price and limits. The Talk-to-us form (`source = enterprise_card`) creates the lead.

## 12. The switch-over (one-time steps)

`PricingSwitchoverService` (`POST /api/v1/platform/pricing-switchover`, platform admin, 10 requests a minute, audited when not a dry run; body `{ steps, noticeOn: "YYYY-MM-DD", dryRun, reason, requestId }`). `dryRun` defaults to **true**. `noticeOn` may not be more than 2 days in the past. The new prices apply **30 days after `noticeOn`** (`NOTICE_DAYS`). Each step can run alone and again, because the targets are fixed dates and not "now".

| Step | What it does | Who it matches |
|---|---|---|
| `extend_ending_periods` | sets `subscriptionEndsAt` to the effective day for paying workspaces whose period ends before it | every ACTIVE `PRO` or `PLUS` workspace with an end date between 3 days ago and the effective day, **including complimentary ones** |
| `extend_running_trials` | gives a running trial the new 15 days counted from its own start; never shortens | ACTIVE trials with a start date and an end date in the future |
| `cancel_open_checkouts` | marks unpaid `created` orders stamped with the old pricing version `cancelled` | all such orders |
| `send_notice` | sends `platform_pricing_notice` once per workspace to the owner (and billing contact); a repeat is skipped by the mail log | ACTIVE `PRO`/`PLUS` workspaces with at least one **paid old-price payment** (so workspaces with none, and complimentary ones, get no notice) |

The Control Center has a page for this (**Billing → Pricing switch-over**, `/pricing-switchover`): it previews with a dry run and runs for real after a typed confirmation. It never touches the `new-pricing` flag; that is switched on the Feature flags page. The ordered production procedure is in `docs/pricing-go-live-checklist.md`.

Existing paying customers keep their paid period, get at least 30 days' notice and half off their first yearly payment under the new rules (the renewal discount, section 7). The mail says the discount "is applied for you at checkout".

## 13. Where each rule lives

| Rule | File |
|---|---|
| Plan ids, names, prices, `PLAN_LIMITS`, `IMPORT_LIMITS`, `TRIAL_DOCUMENT_CAPS`, `TRIAL_CLOSED`, `PLUS_ONLY`, `planAllowsFeature`, trial days, `isSubscriptionEntitled`, custom-field and mail caps | `apps/api/src/common/plans/plan-config.ts` |
| What the pages promise (text, support lines, Enterprise card); reads its numbers from plan-config | `apps/api/src/common/plans/plan-catalogue.ts`, copy in `apps/web/src/lib/plan-catalogue.generated.json` |
| GST maths, credit, change modes, periods, MIN order, fit check | `apps/api/src/common/plans/billing-quote.ts` |
| Quote assembly, renewal discount, Enterprise price, usage | `apps/api/src/modules/billing/billing-quote.service.ts` |
| Coupons | `apps/api/src/modules/coupons/coupon.service.ts` |
| Activation of a paid period | `SubscriptionService.paidPeriodFor` (`subscription.service.ts`) |
| Limit checks, trial caps, read-only | `subscription.service.ts`; `guards/plan-feature.guard.ts`; `guards/subscription-write.guard.ts` |
| Enterprise limits | `common/plans/plan-override.ts`, `modules/billing/plan-override.service.ts` |
| Invoices, credit notes, numbering, seller | `modules/subscription-lifecycle/subscription-invoice.service.ts`, `seller.ts` |
| Refund events | `modules/billing/billing-refund.service.ts` |
| Switch-over | `modules/platform-lifecycle/pricing-switchover.service.ts` and its controller |
| Reminder and deletion mails | `subscription-lifecycle/lifecycle-rules.constants.ts`, `engagement-tracker.service.ts` |
| Environment checks | `apps/api/src/config/env.validation.ts` (`gstConfigProblem`) |
| Public catalogue endpoint | `modules/billing/public-plans.controller.ts` |
| Old-price web copy (to remove after the cutover) | `apps/web/src/lib/plans.ts` |
| Landing-page JSON-LD price range | `apps/web/src/lib/seo.ts` builds `lowPrice` and `highPrice` from the **old** `PLAN_CATALOG.*.monthlyDisplay` (₹399 and ₹599), so it still shows old prices after the cutover unless changed (section 16). `landing-copy.ts` and `PricingSection.tsx` read the catalogue [CHECK each] |

## 14. Where the code and the brief disagree (the code wins)

1. A trial gets **no grace period**; only paid plans get 3 days. The brief said 3 days after a plan or trial ends.
2. The deletion warnings are for paid plans only, and deletion is a manual admin action, not automatic.
3. Trial document caps also include 1 bank account and 1 fiscal year.
4. The renewal discount applies to the first payment under the new rules **for any order** (an upgrade included), not only a renewal; it is skipped on an Enterprise agreed price and cannot be combined with a coupon, so such customers cannot use the launch coupon. A coupon does apply to an Enterprise agreed price.
5. Upgrade credit uses the net actually paid (after discounts) and is pro-rated by milliseconds, not whole days; an older payment's period is estimated; the charge never falls below ₹1.
6. A downgrade is paid for up front and the fit check runs once, when the order is made.
7. Refund: the webhook only records the refund; `issueCreditNote` is not called from any route or screen, and nothing ends the paid period (section 15).
8. (Done) The Control Center has a Pricing switch-over page.
9. The code default seller address is "Bangalore, Karnataka, India" and the default SAC is `998431`; the Terms name the courts at Chennai.
10. "First 20" customers is `maxRedemptions = 20`, counted at payment, so it can be slightly exceeded.
11. The launch coupon is not tied to the switch: `CouponService.quote` runs with the switch off too, and the old-price path adds bonus months. Create it inactive, or with `validFrom` at the go-live moment.
12. Bank-transfer payments (`OfflinePaymentService.record`) always use the new rules: they are stamped `rules-2027-v1`, charge GST at `SUBSCRIPTION_GST_PERCENT` and use the new change-mode logic even while the switch is off. The renewal discount and `send_notice` look for a paid payment stamped with the old version, so a customer whose only payment was recorded by hand after the deploy gets neither. Payments recorded before this code carry the old stamp (database default).
13. The brief said "3 days' grace after a plan or trial ends": the code gives a trial none (item 1) and sends deletion warnings to paid plans only (item 2). The brief also implied the legal pages and the notice reach everyone: `send_notice` reaches only workspaces with an old-price payment.

## 15. Refunds and credit notes

The existing rule is in `CancellationPolicyPage.tsx` (a yearly payment cancelled within 7 days, with minimal use, may be refunded pro rata for the unused months at our discretion). In code:

1. The refund is made in the Razorpay dashboard by hand. The `refund.processed` webhook calls `BillingRefundService.recordRefund` (idempotent per refund id): it adds to `refundedPaise` on the payment, writes a line with the amount and the refund id into its status history and tells the platform admins. It never ends a plan, except as in item 4.
2. `issueCreditNote({ paymentId, refundedPaise })` creates a credit note (series `SCN`, GST split in the proportion of the payment, never more than the invoice in total). **No controller, script or screen calls it** [CHECK on `deploy`]. Until one does, a credit note is a manual developer action.
3. Ending the paid period after a refund is a separate admin decision (`POST /platform/tenants/:companyId/plan`); nothing does it automatically, except as in item 4.
4. Google-onboarding payments are the one exception: once the whole amount is refunded, in one or several parts, the workspace is suspended and its paid time ends. A refund of a part changes nothing about the workspace; the payment stays `paid` with its refunded amount.

## 16. How to change a price or a limit safely

1. Edit `apps/api/src/common/plans/plan-config.ts` only (a price in `PLAN_PRICING_2027`, a limit in `PLAN_LIMITS`, a cap in `TRIAL_DOCUMENT_CAPS`, a feature set in `PLUS_ONLY` or `TRIAL_CLOSED`). The catalogue reads these, so a page cannot promise more than the server enforces. Words that are not numbers (feature lines, support lines) are edited in `plan-catalogue.ts`.
2. From `apps/api`, regenerate the landing-page copy: `npx ts-node --transpile-only scripts/generate-plan-catalogue.ts` (writes `apps/web/src/lib/plan-catalogue.generated.json`). `plan-catalogue.spec.ts` fails when the file and the API disagree.
3. Update the guard and unit specs that pin the numbers: `plan-config.spec.ts` (limits, features, import limits, trial caps), `plan-catalogue.spec.ts` (prices, limits, feature lines, the banned words), `billing-quote.spec.ts` and `billing-quote.service.spec.ts` (credit and GST examples if a price changed), the trial-cap and feature route tables (`plan-feature.route-table.spec.ts`, `trial-document-caps.route-table.spec.ts`, `plan-feature.guard.spec.ts`), and `apps/api/test/new-plans.e2e-spec.ts`.
4. Check the places that copy a number by hand: the landing page JSON-LD and meta text (`apps/web/src/lib/seo.ts`, with `seo.test.ts`), `landing-copy.ts`, the web old-price mirror (`apps/web/src/lib/plans.ts` and `plans.test.ts`), the phone app screens, and the three legal drafts in `docs/legal-drafts`.
5. A price change for existing customers needs notice (30 days under the plan) and a decision on the renewal discount; a limit that is **lowered** needs the "keep what they have" rule checked (a cap only refuses new additions).
6. Run the API unit tests, then `npm run ci:local` as usual; flip nothing in production until the owner agrees.

## 17. Rules that stay

- Over a limit: existing data is kept; only new additions are blocked until the workspace is under the cap or upgrades.
- Platform admin overrides: import limits per company (system setting) and Enterprise records (users, shops, products, integrations, label, agreed price).
- Existing paying customers: they keep their paid period; the old plans' features are a subset of what the 2027 plans give.
- Downgrade: only at the next renewal, only if users, shops, products and integrations fit; nothing is ever deleted by a plan change.

## 18. Open decisions

- [CONFIRM] Deleting a workspace at 12 months must first protect Softdigit's own invoices (section 10 blocker); and a trial that is never paid needs a rule (no warning mails today).
- [CONFIRM] Whether the renewal discount should also apply to an upgrade, and whether existing payers may use the launch coupon.
- [CONFIRM] Whether a variant template counts as a product.
- [CONFIRM] "Dedicated onboarding" wording on the Enterprise card.
- [CONFIRM] A fair-use clause needs published numbers for documents, storage and API use, or a statement that none is published.
- Is the AI assistant a plan feature, and on which plan? (still open from 2026-11-26)
- Does a multi-workspace owner need a cap on workspaces per plan? (still open)
