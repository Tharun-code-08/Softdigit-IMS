# Enterprise expansion progress

Last updated: 2026-11-06 (Asia/Kolkata)

## PR #297 re-audit

- Remote head `c6bff2498b2e57342f69fb1f45dbfcce3eb48172` matched the local support branch before audit repairs.
- All 21 expected changed files are present, including the review page, route, banner, API, two migrations, tests and this tracker.
- `deploy` is the repository default and the PR base.
- GitHub reports no check runs; CI is unverified, not passing.
- Security review found platform admin authorization still accepted the operator email during a narrowed support session. The platform guard now rejects that context.
- Follow-up hardening adds an explicit purpose, operator request/status/activation workflow, tenant audit-history view, server route allowlisting for active sessions, recursive diagnostic value redaction, and fail-closed support audit writes.
- PR #297 is already merged by GitHub; it cannot be updated or reopened. Validation below distinguishes executed checks from the unavailable local dependency install.

This file records verified implementation state. A workstream is not marked
complete until its migration, authorization boundaries, tests, builds, and PR
checks have all passed.

## Shared platform dependency map

| Foundation | Reused by |
|---|---|
| Tenant RLS (`TenantContext`, `TenantRlsInterceptor`) | Every tenant feature |
| Published config (`TenantModuleConfig`, `ConfigVersion`, config-admin) | Mobile sync, onboarding, extensions, forms, templates, dashboards, marketplace |
| Audit service and request context | Support access, portability, quotas, onboarding, workflows |
| Policy/workflow runtime | Rules studio, workflow studio, onboarding approvals |
| Document/PDF services | Localization, template designer, portability |
| Plan/module guards | Quotas, mobile navigation, dashboards, extensions |

## Workstreams

| Workstream | Issue | Status | Branch / PR | Verified state | Blocker |
|---|---:|---|---|---|---|
| Controlled tenant support access | #203 | IMPLEMENTED — local dependency validation blocked | [#297 (merged)](https://github.com/Tharun-code-08/Softdigit-IMS/pull/297) | Purpose-bound request and approval; explicit activation/end; max eight-hour server expiry; read-only product diagnostics only; tenant RLS; append-only evidence; redacted diagnostics; banner; tenant review, revocation and history | Existing worktree dependency cache lacks Jest/Vite/Nest binaries; install required before final local build/test rerun |
| Localization and regional settings | #201 | IN PROGRESS | `feature/localization-regional-settings` | Tenant regional policy, RLS model, protected API, restricted personal locale/timezone overrides, settings UI, locale formatters, and catalog fallback added | Document rendering and workflow scheduling still need tenant-format adoption and integration coverage |
| Mobile config sync and offline conflicts | #200 | NOT STARTED | — | Expo/mobile and published config architecture identified | Depends on versioned config contract |
| Data portability, retention and recovery | #199 | NOT STARTED | — | Existing export/backup modules identified | Needs retention model and recovery drill database |
| Observability, metering and quotas | #198 | NOT STARTED | — | Existing observability and queue metrics identified | Needs durable metering foundation |
| Onboarding and guided migration | #197 | NOT STARTED | — | Existing signup/config templates/import primitives identified | Depends on localization and template contracts |
| Declarative extension framework | #196 | NOT STARTED | — | Module registry and config versions identified | Depends on manifest validation contract |
| Document template designer | #194 | NOT STARTED | — | Existing document/PDF/branding services identified | Depends on localization settings |
| Custom dashboard builder | #193 | NOT STARTED | — | Existing dashboard/reports/permissions identified | Depends on widget registry |
| Advanced business rules studio | #192 | NOT STARTED | — | Existing policy API #170 identified | Depends on published policy version API |
| Visual workflow studio | #191 | NOT STARTED | — | Existing graph compiler/runtime identified | Depends on published workflow API #169 |
| Visual form and UI studio | #189 | NOT STARTED | — | Existing custom field engine identified | Depends on safe form definition contract |
| Industry template marketplace | #188 | NOT STARTED | — | Existing template/config import/export identified | Depends on extensions/forms/workflows/templates |

## Local development

- Web HMR: `http://localhost:5200` — running.
- API: `http://localhost:3000` — running and health endpoint returns 200.
- API docs: `http://localhost:3000/api`.
- PostgreSQL: existing `retail-ims-postgres` container recovered on `15432`; migration applied.
- Redis: existing `retail-ims-redis` container recovered on `6380`.

## Validation log

- 2026-11-06: E23 schema validation and focused web formatter/catalog tests passed. API and full web validation remain pending the isolated worktree dependency install.

- 2026-11-06: audited the support session flow and closed self-approval, implicit activation, alternate-route and key-only-redaction gaps.
- 2026-11-06: added focused redaction and self-approval tests. They could not execute in this isolated worktree because its linked dependency cache lacks `jest`, `vite`, and the web React plugin; no test result is claimed.

- 2026-11-06: controlled support access Prisma schema validation passed.
- 2026-11-06: controlled support access API build and lint passed.
- 2026-11-06: controlled support access focused unit tests passed (2 tests).
- 2026-11-06: `20261106110000_controlled_support_access` migration applied successfully to local development PostgreSQL.
- 2026-11-06: support-access tenant-admin web page build and lint passed.
- 2026-11-06: `20261106113000_support_session_actions_append_only` migration applied; RLS policy inspection confirmed only SELECT and INSERT policies on the evidence ledger.
- 2026-11-06: support-access API/web production builds and both linters passed; API health returned 200 after restart.
