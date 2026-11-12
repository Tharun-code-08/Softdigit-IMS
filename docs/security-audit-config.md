# Config security audit: evidence map (#172)

This document is for the security review and pen test of the configuration platform. For each checklist item in #172, it lists the automated tests that prove the property today. Every listed test runs in `npm run ci:local` (API unit, API e2e, and API e2e in strict tenant-context mode).

This is not a pen test report. Rows marked **Manual** have no automated proof yet, or need a reviewer's judgement. The pen test, its report, and the sign-off below are still required before #172 closes.

| # | Checklist item | Evidence (automated) | Status |
|---|---|---|---|
| 1 | Config, preferences and custom field values never cross tenants | `test/tenant-isolation.e2e-spec.ts`: RLS hides and refuses B's config rows from A, and the resolver and preferences never return B's values. `test/rls-coverage.e2e-spec.ts`: every table with `company_id`/`shop_id` has forced RLS. `test/raw-sql-tenant.e2e-spec.ts`: raw SQL stays in the tenant. `test/custom-field-values.e2e-spec.ts`: another company's published fields don't apply. `test/me-config.e2e-spec.ts`: never includes another company's data. | Automated |
| 2 | Every `/platform/*` route rejects non-platform-admins | `test/config-admin.e2e-spec.ts` "requires platform admin on every /platform route": a route-table check that every platform controller carries the platform-admin guard, plus 403 for a tenant user. `src/modules/platform/platform-admin.guard.spec.ts`: the guard admits only allowlisted emails (case/padding-insensitive, no substring or domain tricks), ignores any `isPlatformAdmin` flag on the request, refuses everyone when the allowlist is empty or unset, and refuses during tenant support sessions | Automated |
| 3 | `isPlatformAdmin` cannot be set via any API | There is no `isPlatformAdmin` column. The flag is derived on every request from the account's email and `PLATFORM_ADMIN_EMAILS` (`PlatformAdminGuard`, `JwtStrategy` loads the email from the database, not the token), and no DTO accepts it (`forbidNonWhitelisted`). The way to "set" it is to get an allowlisted email onto an account. Tenant-driven creation refuses allowlisted addresses: `users.service.spec.ts` "refuses to create a user with an allowlisted email" and "refuses to invite an allowlisted email", `invite.service.spec.ts` (acceptance, including invites issued earlier), `platform-admin.util.spec.ts`. Self-signup (email OTP) and Google sign-in prove control of the inbox, and no API changes an account's email | Automated (tenant paths); signup/OAuth inbox proof: **Manual** |
| 4 | Config never grants access (plan and permissions still enforced) | `test/tenant-isolation.e2e-spec.ts` "a module enabled in config but blocked by plan or permission stays blocked". `module-enabled.guard.spec.ts` "does not apply plan or permission limits (other guards own those)". `test/plan-feature-guard.e2e-spec.ts` | Automated |
| 5 | `ModuleEnabledGuard` covers every business controller | `src/common/config/requires-module.route-table.spec.ts`: every business controller declares a valid `@RequiresModule`, and exemptions are listed and still exist. `module-enabled.guard.spec.ts` | Automated |
| 6 | Mandatory/hidden field and custom field rules enforced server-side | `module-fields.interceptor.spec.ts`: 422 on a missing mandatory field before the handler runs, and hidden fields stripped from body and response. `test/custom-field-values.e2e-spec.ts`: read/write roles, required, invalid values 422, no probing via filters. `test/me-config.e2e-spec.ts`: preferences never hide mandatory columns | Automated |
| 7 | Cache keys derived only from `TenantContext` | `test/tenant-isolation.e2e-spec.ts` "cache keys come from TenantContext, never request input". `config-resolver.service.spec.ts` "scopes every read to the TenantContext company, ignoring smuggled input" and "refuses to resolve outside a tenant context" | Automated |
| 8 | Rate limits and bulk limits on admin endpoints | Every platform config controller has `@Throttle` at `PLATFORM_CONFIG_RATE_LIMIT` (60/min): config-admin, custom fields, feature flags, policies, templates, workflows. No e2e test exercises the throttle, and bulk-size limits on import are not tested | Partly automated; limits under abuse: **Manual** |
| 9 | Audit log complete (actor, before/after, IP) for every config mutation | `test/config-admin.e2e-spec.ts`: platform actions are audited with an IP on each row. `test/custom-fields.e2e-spec.ts` "each write is audited". `test/config-admin.e2e-spec.ts` (#170): policy rules audited. Draft, publish, rollback, export and import record before/after (`ConfigAdminService.audit`) | Automated for the flows tested; every-mutation completeness: **Manual** |
| 10 | No PII stored in config values | Config values are validated against fixed schemas (registry, zod), which narrows what can be stored. There is no check that free-text values (labels, notes) hold no personal data | **Manual** |

Related hardening with tests:
- **Missing tenant context fails closed:** strict mode, `test/tenant-context-mode.e2e-spec.ts`; the whole e2e suite also runs in strict mode in CI.
- **Background jobs run as their company:** `test/job-tenant-scope.e2e-spec.ts`.
- **Load and cache behaviour:** `docs/config-load-test.md` (#173).

## Sign-off

| | Name | Date | Notes |
|---|---|---|---|
| Security reviewer / pen tester | | | |
| Product owner | | | |
