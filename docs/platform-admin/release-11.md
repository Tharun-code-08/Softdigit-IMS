# Control Center release 11: control each workspace

Date: 2026-12-14. Part 2 of 4 (true numbers, control each workspace, never miss a problem, money fixes). One database migration: `20270621000000_company_feature_grants`. Builds on release 10 (PR 1), which must merge first.

## What changed

- **Plans page (read only).** Billing → Plans shows, as the server enforces them today: features by plan, limits (users, warehouses, products, integrations, imports), the AI allowance, trial length and document caps, mail caps, and any server setting that changes a plan without a release (`TRIAL_DAYS` and similar; names and values only). It also counts feature grants in force and Enterprise records. Changing what a plan includes stays a code change.
- **Unlock one feature for one shop.** Shop → Plan features. A grant has a reason, an optional end date (end of that day, India time) and no email to the shop. It opens exactly that feature for that shop and nothing else. A feature the shop's plan already includes is refused. A grant ends on its date if it has one; otherwise it stays until someone closes it ("Close now", with a reason). Both actions are audited and run once per dialog.
  - New table `company_feature_grants` (one row per shop and feature, RLS: shops can read only their own rows and cannot write; only system access writes).
  - One helper, `entitledTo(plan, feature, grants)` in `common/plans/feature-grants.ts`, is used by `PlanFeatureGuard`, `SubscriptionService.assertFeature`, `ModuleRegistryService.isUsable`, me-config (phone), the subscription snapshot (web and desktop), tenant config, extensions and the Control Center module switches.
  - The grants load with the plan in the existing 60-second `currentPlan` cache in `billing/subscription.service.ts`, so the hot path does not get an extra query. A grant change clears it on this server; another server sees it within 60 seconds. An end date is checked on every read, so a cached grant still closes on time.
- **Limits, in one place.** Shop → Limits now saves quotas (after the preview), the request rate, and the operational alert rules (moved from the Usage page). Every save:
  - needs a reason (kept on both the shop's and the platform's audit trail),
  - runs once per dialog (a double click or retry saves once),
  - is refused with `409 LIMITS_CHANGED_SINCE_READ` if someone changed that limit after you opened it (the read returns a version; the save sends it back).
  - The request body is now `{ value, reason, requestId, expectedVersion }` for `PUT platform/tenant-usage/:companyId/quotas`, `/rate-policy` and `/alert-policy`. The old bare body is refused with 400.
- **Feature flags per shop need a reason and a confirmation.** `PUT platform/tenants/:companyId/features/:feature` now needs `reason` and `requestId`. The dialog says what changes. For `new-pricing` you also type the flag's name.
- **Bug fix: the approval chain could be saved only once per shop.** The page always created a workflow with the same key, and the second save was refused (`WORKFLOW_EXISTS`). It now publishes a new version of the existing chain and starts from the saved number of levels.

## Decisions applied (from the plan)

- A Starter shop may be given a Growth feature: yes.
- A grant ends only if it has an end date.
- No email to the shop when a feature is granted or closed.

## Verified

- API: `tsc`; unit tests for `entitledTo` (no grant changes nothing for any plan and feature; a grant opens exactly one feature; it closes at its end date and when revoked), the guard and the subscription cache (one lookup, expiry inside the cache window, cleared on change), the snapshot, and the limits-save helper. Architecture tests updated for the new table and controller.
- e2e against PostgreSQL 16: new `platform-feature-grants` (one feature for one shop over HTTP, refused when already in the plan, run once, closed on revoke and on its end date, platform-only; limits save with reason, replay and stale refusal), `tenant-usage.http-spec` (4), `config-admin`, `config-audit-completeness`, `platform-ops`, `platform-lifecycle`, `rls-coverage`.
- Admin: `tsc`, lint, vitest, including new tests for the Plan features page, the flag dialog (new pricing asks for the name), the approval chain's second save, and the Limits save.

## Assumptions and limits

- **Limit.** Other API servers see a grant change within 60 seconds (the plan cache), not at once.
- **Limit.** The Plans page lists only server settings that are set and that change a plan (trial days, grace days, AI allowance). Quota and rate defaults (`TENANT_PLAN_QUOTAS`, `TENANT_PLAN_RATE_LIMITS`) stay on each shop's Limits page with their source.
- **Assumption.** The shop's own audit row for a limits change is now written after the save (in the same request), so a replayed request does not add a second row.
