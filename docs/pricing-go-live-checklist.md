# Pricing go-live checklist (Stage 3: turning the 2027 plans on)

The ordered production procedure for the 2027 pricing: Trial 15 days, Starter ₹30,000 and Growth ₹60,000 a year plus 18% GST (₹35,400 and ₹70,800 payable), yearly only. The rules behind each step are in `docs/plan-tiers-split.md`. Read that first, especially sections 6, 7, 9, 10, 12 and 14.

Marks: **[OWNER]** = only the owner can do or decide this (a production release, money, a legal choice, anything the CA or lawyer signs). **[CHECK]** = could not be verified in code. Tick each box in order; do not skip ahead. After each step there is a "Check" line: do not go on until it is true.

Rules of this project that apply throughout: production releases go to AWS by hand through SSM and are asked first, the "Deploy to Production" workflow is disabled, and the default branch is the deploy branch. Never run a step against production "to see what happens" except the dry runs.

## 0. Facts that change the plan (read before step 1)

1. **The switch-over has a Control Center page** (Billing group, "Pricing switch-over", `/pricing-switchover`): dry run first, then "Run for real". The API call it makes is `POST /api/v1/platform/pricing-switchover` (body `{ steps, noticeOn, dryRun, reason, requestId }`); step 7 shows it. Sending the notice emails customers at once, so run `send_notice` on the notice day.
2. **A refund cannot be completed from a screen.** The Razorpay webhook only records the refund. `BillingRefundService.issueCreditNote` has no route or screen, and nothing ends the paid period. The refund drill in step 6 therefore needs a developer to issue the credit note and an admin to end the period (`POST /api/v1/platform/tenants/:companyId/plan`). Build the missing piece, or accept the manual path in writing before the first real refund.
3. **The data-deletion warning emails are behind the switch.** `data_deletion_warning_1` and `_2` (335 and 350 days after a paid plan ended) are sent only to workspaces with `new-pricing` on (checked in the daily job), so deploying the code warns nobody. Once the flag is on for everyone they go to any workspace on exactly that day, so the new Cancellation page ("data is deleted 12 months after the end") must be live by then (see 0.8).
4. **Deleting a workspace deletes Softdigit's own GST invoices** (`SubscriptionInvoice.company` is `onDelete: Cascade`). The 12-month deletion is a manual admin action today. Do not delete any workspace until invoices are archived or detached. The Terms and Cancellation drafts promise Softdigit keeps its billing records.
5. A trial has no grace period (read-only at once); paid plans get 3 days. The legal drafts say so.
6. The renewal discount (50% on the first payment under the new rules) applies to any first order under the new rules, upgrades included, and cannot be combined with the launch coupon: customers who paid at old prices cannot use the coupon.
7. The landing page JSON-LD price range (`apps/web/src/lib/seo.ts`) still reads the old monthly prices. Fix it in the same release or accept it (step 3).
8. **Sequencing of the legal pages and the 14-day notice.** The Terms, Privacy and Cancellation drafts keep the rule "we notify registered users by email at least 14 days before material changes take effect". If the new pages go live at the step-2 deploy, that notice is skipped, and until step 9 the live Terms would say "yearly only, ₹30,000" while checkout still sells ₹399 a month. The notice mail of the switch-over (`send_notice`) reaches only workspaces with an old-price payment: trials and other registered users get nothing. So: email **all** registered users about the legal changes, with each page's effective date at least 14 days away and set to the switch-on date (step 3a), and publish the new pages at the switch-on, not before. If the pages must go live earlier, add a transitional sentence to the Terms.
9. **Bank-transfer (offline) payments ignore the switch.** `OfflinePaymentService.record` always works under the new rules: it stamps the payment `rules-2027-v1`, applies the plan-change logic and charges GST at `SUBSCRIPTION_GST_PERCENT` even while the switch is off. Both `send_notice` and the renewal discount look for a paid payment stamped with the **old** version (`catalog-2026-01-tax-zero`). A customer whose only payment was recorded by hand **after** the deploy gets neither the notice nor the 50% discount the notice promises. Customers whose offline payment was recorded **before** this code are stamped by the database default (`catalog-2026-01-tax-zero`) and are fine. Either hold offline payments until step 9, or give those customers the discount by another route.

## 1. Prerequisites before any deploy

- [ ] **[OWNER]** Softdigit's legal name, registered address, state and GSTIN are decided and confirmed on the GST registration certificate. The placeholders `[LEGAL NAME]`, `[REGISTERED ADDRESS]`, `[GSTIN]` in the three legal drafts are replaced.
- [ ] **[OWNER]** The courts clause. The Terms say the courts in Chennai, Tamil Nadu. The code default seller address is "Bangalore, Karnataka, India", and the GST state code (first two digits of the GSTIN) fixes the state of supply. Decide that these agree (or that they are meant to differ) before the invoice shows an address.
- [ ] **[OWNER + CA]** The SAC code for the service is confirmed in writing (the code defaults to `998431`; the CA confirms). Set it explicitly, never rely on the default.
- [ ] **[OWNER + CA]** Invoice numbering: `legacy` (`SINV-YYYYMM-NNNNN`, credit notes `SCN-`) or `fy` (`SDI/26-27/000123`, one series per financial year, credit notes `SCN/26-27/...`). Switching later starts a new series, so choose once. GST law expects a consecutive series per financial year: this is the CA's call.
- [ ] **[OWNER + CA]** The credit-note layout is approved (it carries the original invoice number, the amount before GST and the GST split in the proportion of the payment). The invoice layout (seller block, GSTIN, SAC, place of supply, CGST+SGST or IGST) is approved on a sample PDF from a test order (step 5).
- [ ] **[OWNER]** Razorpay: confirm in writing, with Razorpay support, that the account accepts a single online payment of ₹70,800 on the methods you want to offer (card, UPI, net banking). Per-method limits can be lower than one order; UPI has a per-transaction limit. [CHECK] nothing in code limits an order amount. If a method cannot take it, decide what the customer is told (bank transfer is recorded with `POST /api/v1/platform/tenants/:companyId/billing/offline-payment`).
- [ ] **[OWNER]** The legal pages are approved by the owner and the CA or lawyer and ready in `apps/web/src/pages` (drafts: `docs/legal-drafts/terms-of-service-2027.md`, `cancellation-policy-2027.md`, `privacy-policy-2027.md`) but **not released yet** (see 0.8). They cover the 12-month deletion clause: do not publish that clause until the invoice-cascade issue (0.4) is solved.
- [ ] **[OWNER + CA]** The invoice always prints the seller GSTIN and the SAC code. On the old-price path GST is forced to 0. So from the moment `PLATFORM_GSTIN` is set (step 2) until step 9, every old-price order gets an invoice that shows your GSTIN, the SAC code and 0% GST. Ask the CA whether that is acceptable. If not, keep the gap between step 2 and step 9 short, or set the GSTIN at step 9 instead (then the 2027 checkout must not be switched on before it).
- [ ] The Talk-to-us form: `TURNSTILE_SECRET_KEY` is set in production (without it the check is skipped), the sales WhatsApp number (`VITE_SALES_WHATSAPP`) is built into the web app, mail is configured so the acknowledgement email goes out.

### Environment variables (decide the values here; **set them in step 2**, with the deploy, together, in one restart)

The code that reads them (and refuses to start on a bad value) is part of the release, so they are set when the release is deployed, not before.

| Variable | Value | Why |
|---|---|---|
| `SUBSCRIPTION_GST_PERCENT` | `18` | GST on top. Setting it while the switch is off is safe: the old-price path forces tax to 0 |
| `PLATFORM_GSTIN` | the GSTIN | Required when GST is above 0; the API **refuses to start** without it. Must be a valid GSTIN (check character verified) |
| `PLATFORM_STATE_CODE` | the two digits of the GSTIN's state | Required when GST is above 0; must equal the first two digits of the GSTIN, or the API refuses to start |
| `PLATFORM_LEGAL_NAME` | the legal name | Printed on invoices; the trading name "Softdigit Consulting" when unset |
| `PLATFORM_ADDRESS` | the registered address | Printed on invoices; defaults to "Bangalore, Karnataka, India" when unset |
| `SUBSCRIPTION_SAC_CODE` | as confirmed by the CA | Printed on invoices |
| `SUBSCRIPTION_INVOICE_NUMBERING` | `legacy` or `fy` | See above |
| `WORKFLOW_FLAG_NEW_PRICING` | **leave unset** until step 9 | This is the platform default of the switch. `true` turns the new rules on for every workspace without an override |
| `TRIAL_DAYS` | **unset** | If set it overrides the 15 days for every new trial |
| `BILLING_DEMO_PLUS_PRICE_INR` | **unset** | Demo Growth price override; [CHECK] it is not read anywhere in the 2027 quote path (a search of `apps/api/src` finds it only in `env.validation.ts`), but it must be unset |
| `SUBSCRIPTION_GRACE_DAYS` | unset (3) | Paid-plan grace |
| `SUBSCRIPTION_READ_ONLY_ENFORCED` | unset | `false` would switch the read-only guard off |
| `TURNSTILE_SECRET_KEY` | set | Bot check on Talk-to-us |

The check that goes with these (the API starts, and a legacy quote shows no tax) is in step 2.

## 2. Deploy with the switch off

- [ ] **[OWNER]** Decide the release. The deploy tip contains earlier unreleased work (mail slices 2 and 3, the schedule check, two migrations). Ask first, then deploy by hand through SSM as in `production-deploys`. Record the rollback commit before starting.
- [ ] Set the environment variables of step 1 in the same restart. If `PLATFORM_GSTIN` or `PLATFORM_STATE_CODE` is wrong the API refuses to start: have the previous value ready.
- [ ] Run the migrations the release carries. The pricing code reads columns and tables from `20270602000000_billing_machinery` (order fields such as `pricingVersion`, `changeMode`, `bonusMonths`, the pending plan columns) and `20270611000000_plan_overrides_and_sales_leads` (`CompanyPlanOverride`, `SalesLead`). [CHECK] which of these two are already applied in production (compare with the `_prisma_migrations` table; the commit `c60213e0` itself adds no migration). Read every pending migration before running it and take a backup first.
- [ ] Deploy the web app and the admin app in the same release.
- [ ] Do **not** publish the new legal pages in this release (see 0.8). They go live at step 9.

Check, with the switch **off**:
- The API starts. A **legacy** quote (`POST /api/v1/billing/quote` for a workspace with the switch off) shows `gstPercent: 0`, `taxPaise: 0` and the old price. This proves GST cannot leak to old-price customers.
- `GET /api/v1/public/plans` returns `defaultVersion: "legacy"` and both catalogues.
- The pricing page shows the old plans and prices. The signed-in upgrade page shows old prices. An old-price test checkout of a low amount behaves as before.
- Limits: the new limits (Starter 3/3/10,000/1, Growth 6/10/50,000/3, Trial 2/1/500/1) are **already live for everyone** (they ship without the switch). Look for any workspace now over a cap (existing data is kept; only new additions are blocked): run the usage check for the internal and the biggest workspaces from the tenant page.
- Trial: a new trial is still 7 days.
- No `data_deletion_warning_*` email went out that you did not expect (see 0.3).
- API log is clean; no `Unknown job` errors.

Rollback of this step: redeploy the previous release. The migration columns are additive; do not roll the database back.

## 3. Before turning anything on: pages and copy

- [ ] **3a. Legal-change notice [OWNER]**: email **all registered users** (not only paying ones) that the Terms, Privacy Policy and Cancellation & Refund Policy change, naming what changes (yearly plans, GST, 15-day trial, limits, 12-month deletion, support) and an effective date at least 14 days away that equals the day step 9 happens (or the day you choose, see step 7). There is no mail tool for "all registered users" in the switch-over steps (`send_notice` reaches only old-price payers): a developer or the Control Center communications page sends it. [CHECK] which of those can send to trial workspaces. Keep a copy of what was sent and when.

- [ ] The landing page JSON-LD (`apps/web/src/lib/seo.ts`) reads `PLAN_CATALOG.*.monthlyDisplay`, the old ₹399 and ₹599. Decide: change it in a release that goes out together with step 9, and update `seo.test.ts`.
- [ ] The Enterprise card says "Dedicated onboarding". **[OWNER]** confirm that wording is acceptable (the pages must not promise dedicated deployment, single sign-on, an uptime figure, an SLA or undefined "priority support"; `plan-catalogue.spec.ts` guards the 2027 catalogue only).
- [ ] The old-price web copy (`apps/web/src/lib/plans.ts`) still says "Priority support" for Plus. It shows only while the switch is off for that visitor; remove it after step 10.

## 4. Turn on the switch for one internal workspace

- [ ] **[OWNER]** Pick or create an internal workspace that is a real paying test (a workspace of your own company). It must be a normal workspace on the Trial plan, not a complimentary one, and it must **never have paid at the old prices** (a card or bank-transfer payment recorded before the deploy counts as an old-price payment): a workspace with an old-price payment gets the 50% renewal discount, so the test payment would be ₹17,700 and not ₹35,400.
- [ ] In the Control Center, open that tenant, Features tab, switch `new-pricing` on (`PUT /api/v1/platform/tenants/:companyId/features/new-pricing`). Audited.

Check, signed in as that workspace:
- `GET /api/v1/billing/subscription` (its `pricing` block) says `version: "2027"`, the plan name is "Trial" or "Starter" or "Growth", the trial days say 15.
- The upgrade page shows Starter ₹30,000 and Growth ₹60,000 plus 18% GST, **yearly only**, "payable ₹35,400" and "₹70,800".
- A monthly order is refused ("Plans are billed yearly").
- A different workspace, with the switch off, still sees the old pricing.

Rollback: switch the flag off for that workspace (the page toggle). Nothing has been charged yet.

## 5. A real ₹35,400 checkout (Starter)

- [ ] **[OWNER]** Start a real Starter yearly order from the internal workspace. Enter billing details: legal name, GSTIN, state, address and a billing contact email. Pay ₹35,400 with a real card or UPI (this is real money; refund it in step 6).
- [ ] Do not use a coupon.
- [ ] On the payment page, choose UPI, then Card, then Netbanking, opening Razorpay's window each time and closing it again before paying: it should show only the method chosen. This was seen in Razorpay's Test Mode on 13 December 2026; check it again with the live key. A successful payment through Razorpay's window has not been tried yet, so also check that the success screen appears after paying.

Check:
- The Razorpay order amount is exactly ₹35,400 (`netPaise` 3,000,000, `taxPaise` 540,000, `totalPaise` 3,540,000).
- The payment is `paid`, the workspace is on Starter, `subscriptionEndsAt` is 12 months out, `billingCycle` yearly.
- A subscription invoice exists: number in the chosen series, SAC code, seller GSTIN, buyer GSTIN and state, CGST 9% + SGST 9% (the seller's state) or IGST 18% (another state), total ₹35,400, period dates. **[OWNER + CA]** review the PDF: legal name, address, SAC, numbering, layout.
- The welcome and invoice mails arrived, and the billing contact got a copy.
- The Control Center billing view shows the payment and the invoice.

Rollback: refund (step 6). The plan stays until the period is ended by an admin.

## 6. Upgrade with credit, then refund with credit note

- [ ] **Upgrade with credit.** On the same workspace, request Growth with change mode "now". Quote it first (`POST /api/v1/billing/quote`): credit = ₹30,000 x unused time / period (worked in milliseconds), net = ₹60,000 − credit, GST 18% on the net. Example 4 months in: credit ₹20,000, net ₹40,000, GST ₹7,200, pay ₹47,200. The quote must match to the paisa. **[OWNER]** pay it. The drill runs minutes after step 5, so almost nothing of the Starter year is used: expect a credit close to ₹30,000 and a total close to ₹35,400 (₹30,000 + GST ₹5,400), not the ₹47,200 of the example. Read the quote, pay the amount it shows, and refund that actual total in the next bullet.
  Check: the workspace is on Growth at once, the new period runs from now for 12 months, the invoice shows the credit and GST on the net, the earlier Starter payment stays in the history.
- [ ] **Refund with credit note (drill).** **[OWNER]** refund the upgrade payment (its actual total) in the Razorpay dashboard (the Starter payment of step 5 too if you want to end the drill clean).
  - The webhook records the refund on the payment (`refundedPaise`) and notifies platform admins. Check that.
  - Credit note: **a developer must issue it** (`BillingRefundService.issueCreditNote({ paymentId, refundedPaise })`, no screen on this branch). Check: the credit note has its own number (`SCN...`), points to the original invoice, the amount and GST are split in the proportion of the payment, and the credit notes of an invoice never exceed it.
  - End the paid period: an admin ends or changes the plan (`POST /api/v1/platform/tenants/:companyId/plan`, with a reason). Check that the workspace is read-only or back on the Trial as agreed.
  - **[OWNER + CA]** The refund rule you promise is the one on the Cancellation page (pro rata within 7 days of a yearly payment; "minimal use"; at our discretion). Check the sample credit note against what the CA expects for the return of the GST.
- [ ] Downgrade drill: on a spare workspace, request Starter while on Growth. The quote must say it starts at renewal, the workspace must fit (users, shops, products, integrations: an over-limit workspace is refused with what is over), and `pendingPlan` / `planSwitchAt` are set. Note that the lower plan is **paid for up front** and only one change can be pending (changing it needs support).

Rollback of the drill: none needed beyond the refund; set the internal workspace's flag off if you want to stop.

## 7. The switch-over steps (existing customers, notice day)

What these do and who they match is in `docs/plan-tiers-split.md` section 12. Facts to remember:

- The new prices apply **30 days after `noticeOn`**. `noticeOn` may not be more than 2 days in the past.
- `extend_ending_periods` matches **every ACTIVE Starter or Growth workspace** whose period ends before the effective day, complimentary ones included. `send_notice` matches only workspaces with at least one **paid old-price payment**. The two do not cover the same set.
- The notice mail promises "half price on your first yearly payment" and "everything you have paid for stays yours". Make sure that matches the Terms.

Procedure (API calls; the Control Center page does not exist yet on this branch):

- [ ] **[OWNER]** Choose `noticeOn`, the day the notice goes (a working day, `YYYY-MM-DD`). The effective day is `noticeOn` + 30 days.
- [ ] **Dry run, all four steps** (the default is a dry run):
  `POST /api/v1/platform/pricing-switchover` with `{ "steps": ["extend_ending_periods","extend_running_trials","cancel_open_checkouts","send_notice"], "noticeOn": "YYYY-MM-DD", "dryRun": true, "reason": "Pricing 2027 dry run", "requestId": "<new uuid>" }`.
  Check the counts: `extend_ending_periods` matched (the paying workspaces whose period ends too early), `send_notice` matched (equal to the paying workspaces that ever paid at old prices: compare with the payments list), `cancel_open_checkouts` matched, `extend_running_trials` matched. Nothing changes on a dry run. **[OWNER]** approve the numbers.
- [ ] **Notice day**, real run (`dryRun: false`, a new `requestId`, a reason). Run `extend_ending_periods` first, check, then `send_notice`:
  - `extend_ending_periods`: every paying workspace whose period ends before the effective day now ends on the effective day, free. Check a sample on the tenant page. Safe to repeat (fixed target date).
  - `send_notice`: once per workspace, to the owner and the billing contact. Check the mail log and a received copy. Safe to repeat (a repeat is skipped by the mail log).
  The two steps are audited (`platform_pricing_switchover`).
- [ ] When the flag goes on for everyone (step 9), run `cancel_open_checkouts` (so nobody pays an old price after the switch) and `extend_running_trials` (running trials get the 15 days from their own start; never shortened). Both are safe to repeat.
- [ ] **[OWNER]** Decide whether step 9 happens **on notice day** (the new prices apply to new buyers at once; existing payers keep their period to the effective day) or **on the effective day** (the old prices continue for 30 more days). Existing paying customers keep their paid period and have at least 30 days' notice either way.

Rollback: the extension and the notice cannot be undone (periods stay extended, mail is sent). If the notice was wrong, send a correction by hand. `cancel_open_checkouts` marks unpaid orders `cancelled`; the customer simply starts a new checkout.

## 8. The launch coupon

**Timing matters.** A coupon is checked whether or not the switch is on, and the old-price path also adds bonus months. If the coupon is live before step 9, old-price yearly buyers (₹4,188 for Starter, ₹6,588 for Growth) can use up the 20 redemptions. So create it **inactive** (or with a "valid from" at the go-live moment) and turn it on in step 9.

- [ ] **[OWNER]** Create the coupon in the Control Center, Billing, Coupons, with a reason and one request id, **inactive** or with "valid from" = the step 9 moment:
  - Type: Free months (`BONUS_MONTHS`), 2 months.
  - Code: decide a code (for example `LAUNCH2`).
  - Maximum uses: **20** (a workspace counts once; each workspace can use it once).
  - Plans: Starter (`pro`) and Growth (`plus`). Billing: yearly.
  - Valid until: **2027-01-31 end of day India time** (`2027-01-31T18:29:59Z`, or enter the date in the page and read back what it saved).
  - Description: "12 months plus 2 free months. First 20 paying customers or until 31 January 2027, whichever comes first."
- Check: quote Starter with the code as a workspace that has **no** old-price payment: price unchanged (₹30,000 + GST), bonus months 2, the period is 14 months. A workspace that is entitled to the renewal discount is **refused** with the coupon ("Remove the coupon to keep the discount"): tell the owner this before the launch mail.
- "First 20" is checked when the order is made and counted when it is paid, so two buyers at the same moment can both pass; it can be exceeded by a few. **[OWNER]** accept this or lower the cap to 18.
- The coupon plan error text still says "Pro" or "Plus" (legacy names).

Rollback: switch the coupon off (`active` false) in the Control Center.

## 9. Turn the switch on for everyone

- [ ] **[OWNER]** Go. Confirm steps 4 to 8 are done and checked, the legal pages are live, the Razorpay confirmation (step 1) is in hand.
- [ ] Set `WORKFLOW_FLAG_NEW_PRICING=true` in the production API environment and restart (a production change by hand, asked first), **or** switch the flag on for each workspace from the Control Center. The environment variable is the platform default for every workspace without its own override; the sign-up checkout also follows it.
- [ ] Run `cancel_open_checkouts` and `extend_running_trials` for real (step 7).
- [ ] Turn the launch coupon **on** (step 8) and release the new legal pages with the effective date promised in step 3a.
- [ ] If you are changing the landing JSON-LD and the old web copy, release it now.

Check, as an ordinary workspace and as a visitor who is not signed in:
- `GET /api/v1/public/plans` returns `defaultVersion: "2027"`.
- The pricing page and sign-up plan step show Starter and Growth, 15 days, yearly only, GST.
- A new sign-up gets a 15-day trial with `trialEndsAt` 15 days out (and `TRIAL_DAYS` is not overriding it).
- An existing Starter customer (old price) is quoted the renewal discount: 50% of ₹30,000 = ₹15,000 + GST ₹2,700 = ₹17,700. A customer who paid at old prices and upgrades gets the credit **and** the discount applied to the first order (check this is what you want).
- A Growth customer on an Enterprise record is quoted the agreed price.
- The first real payments arrive with the right invoice numbers and GST.
- Watch for 24 hours: failed payments, the support inbox, the lifecycle mail log.

## 10. After go-live

- [ ] Remove the old price table and legacy copy in a later release (`PLAN_PRICING`, `PLAN_NAMES_LEGACY`, `apps/web/src/lib/plans.ts`, the legacy catalogue) only after every workspace is on the new rules and the old orders are history.
- [ ] Review the flag (`reviewBy` 2027-03-09 in the registry).
- [ ] After 31 January 2027, switch the launch coupon off.
- [ ] Monitor: the renewal reminders for yearly plans (30, 15, 7, 3, 1 and 0 days), the first readonly conversions (paid plans after 3 days; trials at once), and the leads job (unwon leads are deleted 24 months after creation).
- [ ] Workspace deletion (12 months after the end, after two warnings) is **manual** and **not yet safe** (invoice cascade). Write the runbook before the first workspace reaches 12 months.

## Stage 4: landing

The public pages (the landing page and `/pricing`) read the plan catalogue when they open (`GET /api/v1/public/plans`) and show the version it names as its default, so they follow the flag on their own. Three build-time settings of the web app decide the rest. Set them only after the pricing flag is on for everyone (step 9) and the launch coupon exists and is switched on (step 8):

- [ ] `VITE_LANDING_PRICING=2027`: the plans the pages fall back to when the catalogue request fails, and the prices the page markup (JSON-LD) states. Left unset it is `legacy`, today's data.
- [ ] `VITE_LAUNCH_OFFER_CODE=<the coupon code>`: switches the launch ribbon on until the end of 31 January 2027 (India time). Never set it before the coupon exists: the ribbon prints the code.
- [ ] `VITE_SALES_WHATSAPP=<digits with the country code>`: the "Chat on WhatsApp" button on the pages (not shown when unset).
- [ ] Rebuild and release the web app (the three are read at build time).

Check: the prices and limits on `/` and `/pricing` equal a real quote (`POST /api/v1/billing/quote` for Starter and Growth), the ribbon shows the coupon's real code, the view-source JSON-LD says ₹30,000 and ₹60,000 and its FAQ matches the visible FAQ, and `/pricing/` is in `sitemap.xml`. Search Console: resubmit the sitemap.

## How to turn it off again

Fastest first:

1. **Emergency kill switch** (every workspace, immediately, audited): Control Center, Feature flags page, `new-pricing`, "turn off for every tenant" with a reason (`PUT /api/v1/platform/feature-flags/new-pricing/kill`). It wins over per-workspace overrides and over the environment default.
2. A single workspace: its tenant page, Features tab, switch `new-pricing` off.
3. Remove `WORKFLOW_FLAG_NEW_PRICING` from the environment and restart (only changes the default, not overrides or a kill).

What switching off does: new quotes use the old prices, no GST, no credit, no renewal discount, monthly billing again, the 7-day trial for new trials. Every plan name goes back to Pro and Plus.

What does **not** roll back, so plan for it:
- A paid 2027 order, its invoice (with GST) and any credit note. A customer who paid ₹35,400 stays on Starter until the end of the period. Fix by a credit note and a refund, by hand.
- `pendingPlan`, `pendingBillingCycle` and `planSwitchAt` on a workspace that scheduled a downgrade: they are applied when the date comes.
- Paid periods and trials already extended by the switch-over, and notices already sent.
- Open checkouts already cancelled (customers start again).
- The new limits and the feature gates: they never depended on the switch.
- Orders stamped `rules-2027-v1` stay as they are; the renewal discount reads the payment history, so a customer who has already paid under the new rules is no longer eligible after you turn it back on.

## Open items that need a person

**[OWNER]** release approval and timing; legal name, address, state, GSTIN; courts clause; Razorpay confirmation for ₹70,800; coupon code and cap; whether step 9 is on notice day or the effective day; whether the renewal discount may apply to an upgrade and whether those customers may use the coupon; accept a manual refund/credit-note path or build it first; workspace deletion rule.
**[OWNER + CA]** SAC code; invoice and credit-note layout and numbering; GST on a refund; the retention wording in the legal drafts.
**Developer, before go-live:** a Control Center page (or documented call) for the switch-over; a way to issue a credit note and end a paid period; deletion that keeps Softdigit's invoices; JSON-LD price; deletion warnings for trials (none today).
