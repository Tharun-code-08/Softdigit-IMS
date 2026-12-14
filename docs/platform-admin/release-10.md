# Control Center release 10: true numbers and today's list

Date: 2026-12-14. Part 1 of 4 (true numbers, control each workspace, never miss a problem, money fixes). No database migration.

## What changed

- **MRR and ARR are money actually paid.** Before GST, spread over the paid period, minus refunds (the refunded share of the price). One service, `RevenueFiguresService`, feeds the Overview, the Revenue page, the shop page, the shops list and the MRR milestone alerts, so they cannot disagree.
  - Fixes the old bug: MRR came from the old price list (`common/plans/mrr.ts`), so a Starter yearly customer on the 2027 prices showed ₹349 a month instead of ₹2,500.
- **List price beside it.** Uses the price list of the shop's latest paid payment (`pricingVersion`; the default `catalog-2026-01-tax-zero` is the old list), the agreed Enterprise price, and 0 for complimentary shops.
- **"N paid shops not counted".** A paid shop whose payments were made before paid periods were recorded is named, never counted as 0.
- **Refunds by refund date.** Monthly Refunded count and amount use `refundedPaise` / `refundedAt`; subscription revenue takes off credit notes and refunds. A refund and the credit note for the same invoice in the same month are the same money, so for that invoice only the larger counts; refunds and credit notes of different invoices all count. A payment refunded in full still counts as cash in the month it was paid.
- **Today list on the Overview.** Trials ending in 7 days, renewals due in 7/15/30 days, open failed payments with the reason (a later paid payment clears it), overdue lead follow-ups, pending number requests (last 4 digits only), overdue support chats, shops that just became at risk.
- **Shop health.** New Health page (at risk, engaged, on trial, each with its reason) and a sign-up funnel by week (source and business size as totals only). Health panel on the shop page: stage, setup checklist, failed jobs in 7 days, usage against limits, next renewal, coupon. Shops list: last activity, seats, MRR, and an "At risk" filter.
- **Moved from the web app.** Renewals, failed payments and lifecycle emails are on the Revenue page; the old web `/platform/subscriptions` redirects to it (when `VITE_ADMIN_URL` is set).
- **Daily job.** Records shop health and ends expired trials even when mail is not set up (only the emails are skipped).
- **Audit noise.** The Overview's dashboard read is recorded at most once an hour per admin (was every minute).
- **Sign out** in the Control Center now ends the server session too.

## Verified

- API: `tsc`, lint, full unit suite (565 suites, 5,338 tests); e2e `platform-overview`, `platform-revenue`, `platform-subscriptions`, `platform-lifecycle` and the new `platform-attention` against PostgreSQL 16.
- Tests cover both price lists, the Enterprise price, a complimentary shop, partial and full refunds, a shop not counted, and the daily job with mail not configured.
- Admin: `tsc`, lint, vitest (36 files); signed-in browser check on a local stack with demo data.

## Assumptions and limits

- **Assumption.** Sign-out revokes the session named by the refresh cookie. Without the cookie, the existing logout endpoint revokes all the admin's sessions (unchanged behaviour of `/auth/logout`).
- **Limit.** "Finished onboarding" in the funnel means any member of the shop reached the DONE onboarding stage.
