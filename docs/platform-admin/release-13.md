# Control Center release 13: money fixes

Date: 2026-12-14. Part 4 of 4. One database migration: `20270623000000_money_fixes`. It adds the enum value `PLATFORM_STEP_UP_EMAIL`, a `reason` column on `subscription_invoices`, changes the `subscription_invoices` to `companies` foreign key from CASCADE to RESTRICT, and adds the table `company_plan_override_history` (row-level security on, like `company_plan_overrides`). Builds on releases 10 to 12 (PR 1 to PR 3), which merge first.

The Control Center **records** refunds. It never moves money. Refunds are still made in the Razorpay dashboard or by bank transfer.

## What changed

- **Confirm it's you (step-up).** These changes now need a pass that lasts 5 minutes:
  - recording a refund, issuing a credit note,
  - ending or shortening a paid period,
  - suspending a shop,
  - resetting an admin's two-step verification,
  - switching prices: a real switch-over run, not a dry run, and turning the `new-pricing` flag on or off for a workspace or everywhere.

  How the pass works:
  - It comes from a fresh authenticator code or a code sent by email.
  - An authenticator code can be used once, and an emailed code works once, for the same sign-in, with 5 tries.
  - The pass is signed with its own secret and belongs to the admin's current sign-in. Another sign-in or another admin cannot use it.
  - It is sent in the `X-Platform-Step-Up` header.
  - The admin app asks for the code when the API answers `403 PLATFORM_STEP_UP_REQUIRED`, then sends the same request again once.
- **Shop billing** (workspace → Billing) shows each payment's method (Razorpay or bank transfer), how much was refunded, its status history, and how much was credited. Credit notes show which invoice they credit and why.
- **Refund or credit a payment.** The dialog shows the GST split (CGST and SGST, or IGST) of the amount before anything is saved.
  - *Record a refund* is for a refund already made. A Razorpay payment needs its `rfnd_` refund id. That id is claimed the same way the Razorpay webhook claims it, so a refund cannot be counted twice. A bank transfer needs its bank reference. The total refunded cannot exceed the amount paid. When Razorpay later names another amount for the same refund id, its amount counts and the platform admins are told the difference. When it names another payment, the refund counts there and is taken off the payment on which it was recorded. Nothing opens a workspace again by itself: the notice says when one was closed although not everything is refunded.
  - *Issue a credit note* needs a reason. It reuses `BillingRefundService.issueCreditNote`, so the note gets its own number, the same GST split, and the reason is stored on it. The total credited can never exceed the amount paid. A payment refunded in full can be credited too.
  - **Credit notes are off** until `PLATFORM_CREDIT_NOTES_ENABLED=true`. Until then the button is disabled, the page says so, and the API answers `409 CREDIT_NOTES_OFF`.
- **End or shorten a paid period**, always through a preview.
  - The preview shows the new end, the days removed, and roughly how much of the current payment is unused, before GST.
  - A paid period cannot be lengthened here, and cannot be changed while a plan change is pending.
  - If the period moved since the preview, the change is refused.
  - Ending it now lapses the plan. The workspace's owners and billing contact get a notice.
- **Invoice register** (Billing → Invoice register): every invoice and credit note issued in a month (India time), with the buyer's GSTIN, place of supply, and the GST split, plus totals. *Export CSV* is for the accountant and each export is audited. The register shows up to 5,000 rows a month and says when there are more.
- **Enterprise terms.** Each set or clear is kept in a history (before, after, reason, who), shown on the Enterprise page. The workspace's owners and billing contact get a notice of the new terms. Internal notes are not included in the notice.
- **Invoices cannot be deleted with a company.** The `subscription_invoices` foreign key is now RESTRICT, so deleting a company that has issued invoices fails instead of silently deleting tax documents. The test helpers `apps/api/test/helpers/delete-test-companies.ts` and `prisma/purge-test-data.ts` now delete invoices first.

## Needs you

| What | Set | Until then |
|---|---|---|
| CA approval of credit notes (numbering series, wording) | `PLATFORM_CREDIT_NOTES_ENABLED=true` | Refunds can be recorded; credit notes cannot be issued |
| Optional own secret for step-up passes (at least 32 characters) | `PLATFORM_STEP_UP_SECRET` | The secret is derived from `JWT_SECRET`, which works. Setting its own secret means rotating `JWT_SECRET` does not cut passes short, and the reverse |

Before deploying, check that no job or script deletes companies with issued invoices. With RESTRICT, such a delete now fails, by design.

## Verified

- API: `tsc`, lint on changed files, and unit tests for:
  - the pass: signing, tied to the sign-in, expiry;
  - step-up codes: single use, newest code only, replay of an authenticator code;
  - refund and credit-note limits and the GST split;
  - period rules;
  - the register's India-time month;
  - notices.

  The full suite result is in the PR.
- e2e against PostgreSQL 16:
  - new `platform-money`: step-up by emailed code; refund recording, including Razorpay id reuse; credit-note limit and the off switch; period preview and change; register and CSV; Enterprise history; the RESTRICT foreign key; a non-admin with a pass is still refused;
  - `platform-lifecycle`, `platform-users` and `new-plans` with step-up;
  - the other platform suites, `rls-coverage` and `config-*`.
- Admin: `tsc`, lint, vitest (41 files, 266 tests). These include the step-up retry and dialog, the refund dialog, the period dialog, and the invoice register.

## Assumptions and limits

- **Assumption.** Refunds made in Razorpay before this release were recorded by the `refund.processed` webhook. This page only adds what the webhook did not record, such as bank-transfer refunds.
- **Limit.** The pass is held in the admin app's memory. Reloading the page asks for a code again.
