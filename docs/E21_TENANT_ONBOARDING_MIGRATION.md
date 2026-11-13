# E21 — Tenant onboarding, guided setup, industry templates and recoverable data migration

This document records what the repository already had, the decisions taken on top of it,
and what was built. It is written against the code on `origin/deploy` at `541e61c6`.

## 1. What already existed (and is reused)

| Concern | Existing piece | How E21 uses it |
|---|---|---|
| Tenant isolation | `TenantContext` (AsyncLocalStorage), `TenantRlsInterceptor`, `PrismaService` setting `app.current_company_id` per query/transaction, forced RLS policies on every tenant table, `rls-coverage.e2e-spec.ts` | Every new table carries `company_id` with a forced RLS policy. Workers run through `runJobAsCompany`. No second isolation mechanism. |
| Request context / audit | `RequestContextStore`, `AuditService.log` / `logRequired` (detached writes, redaction, requestId) | Import and onboarding events are audit rows with new `AuditAction` values. Commit and rollback use `logRequired` (fail closed). |
| Config | `TenantModuleConfig` drafts, `ConfigDraftService`, `ConfigPublishService` (advisory publish lock, `expectedBaseVersion`, immutable `ConfigVersion` snapshots), `BUSINESS_TEMPLATES` + `templateImport` (merge mode) | Template install loads drafts through `ConfigPublishService.importDrafts`; tenants preview with `compileDraft` and publish with `publish(expectedBaseVersion)`. Nothing goes live without an explicit publish. Until now only platform admins could reach this; E21 adds a tenant-scoped, permission-checked path to the same services. |
| Modules & plans | `MODULE_REGISTRY`, `ModuleAccessService`, `ModuleEnabledGuard`, `PlanFeatureGuard`, `PLAN_LIMITS` in `plan-config.ts`, `SubscriptionService` | Import quotas live next to `PLAN_LIMITS` (`IMPORT_LIMITS`) and are resolved by plan through `SubscriptionService.currentPlan`; each import domain checks its module with `ModuleAccessService`. Product imports respect `assertSkuLimit`. |
| Permissions | `roles.permissions` JSON + per-company overrides, `@RequirePermission`, `PermissionsGuard` | New permissions `onboarding:manage`, `data_import:read`, `data_import:write`, `data_import:rollback`, added to roles by a data migration and to `seed.ts`. |
| Inventory | `stock_ledger` (DB trigger keeps balances, prevents negative stock, maintains `stock_summary`), `StockService.postMovement`, `CostingService.recordInflow/recordOutflow`, `TransactionType.OPENING/ADJUSTMENT`, unique `stock_ledger.idempotency_key` | Opening stock is posted only as `OPENING` ledger movements with idempotency keys `import:<jobId>:<row>`; reversals are compensating `ADJUSTMENT` out-movements. Quantities are never written directly. |
| Background jobs | BullMQ via `@nestjs/bullmq` (`exports` queue pattern), `JobFailureService`, Redis already required | New `data-imports` queue. No new infrastructure. |
| File storage | `StorageService` (local / S3 / R2 providers) | Uploaded source files are stored under `imports/<companyId>/<importId>/source.<ext>` and cleaned up by retention. |
| Spreadsheet parsing | SheetJS `xlsx@0.20.3` (CDN build, already in the lockfile for the web app) | Declared for the API too; parsed with formulas, HTML, styles and VBA disabled. |

### Gaps found

* **There is no general ledger.** Receivables and payables are document sub-ledgers (invoices,
  receipts and credit notes; supplier bills, payments and returns) and statements derive balances from
  them. There is no chart of accounts, journal, cash or bank account model.
* Config drafts/publishing were reachable by platform admins only.
* Only three templates existed (retail, wholesale, manufacturing) with module toggles only.
* The existing product bulk import parses on the client and writes in one call; it has no staging,
  mapping, preview, idempotency, progress or rollback.

## 2. Decisions

1. **Opening balances get a minimal, append-only double-entry journal** (`opening_balance_journals`,
   `opening_balance_lines`) because no ledger exists to post into. Each imported row becomes one
   balanced journal (the account line and an *Opening Balance Equity* line). A deferred constraint
   trigger rejects any unbalanced journal at commit; update/delete triggers make it immutable for
   tenants. Reversal is a new journal with the opposite lines (`reversal_of_id`, unique). Customer and
   supplier statements include these lines, so imported balances show up where balances are read today.
   Cash, bank and other accounts are recorded against named accounts in the same journal.
2. **Create-only imports.** Master-data imports never update existing records: a code that already
   exists is a row error. This keeps rollback exact (an import can only remove what it created) and
   matches "Records to be updated, if updates are explicitly supported" — they are not.
3. **Staged, validated, then one atomic commit.** Rows are staged in `import_rows`; every issue is
   stored in `import_issues`. The commit for a job is a single database transaction holding a per-job
   advisory lock: either every valid row lands with its links, ledger rows and audit trail, or nothing
   does. Progress counters are written outside that transaction, so they never imply committed data.
4. **Invalid rows.** Inventory and financial imports (opening stock, opening balances) are
   all-or-nothing: any error blocks confirmation. Master-data imports may be confirmed with an explicit
   `skipInvalidRows` acknowledgement; skipped rows stay in the report and the job ends
   `COMPLETED_WITH_WARNINGS`. Nothing is dropped silently.
5. **Idempotency.** `(company_id, idempotency_key)` is unique on `import_jobs`; replaying an upload
   returns the same job. Confirm is a conditional state transition (`READY_TO_IMPORT → IMPORTING`), so a
   second confirm cannot enqueue a second commit or count quota twice. Ledger rows carry unique
   idempotency keys, and `import_record_links` is unique per job and entity. A worker that dies
   mid-commit leaves nothing (the transaction rolls back); the stalled job is retried and the advisory
   lock plus status check make a retry after success a no-op.
6. **Rollback** is a compensating operation recorded in `import_rollbacks` (unique per job, so a second
   rollback is refused by the database too). Master records an import created are removed only when
   nothing depends on them; opening stock is reversed with `ADJUSTMENT` out-movements (refused if the
   stock has since been consumed); opening balances are reversed with reversing journals. Ledger history
   is never deleted.
7. **Quotas** come from `IMPORT_LIMITS` per plan (overridable per company in `system_settings`), checked
   on the server at upload (file size, concurrent imports, domain), at staging (row count) and at confirm
   (imports per month, counted atomically in `import_quota_usage`). Failed validation does not count.
8. **Onboarding** is a persistent per-company session (`tenant_onboarding`) plus a checklist
   (`tenant_onboarding_tasks`) whose completion is mostly *derived* from real data (shops, published
   config, completed imports) rather than clicked; explicit skips are recorded with who and when.

## 3. Lifecycle

```
DRAFT → UPLOADED → MAPPING_REQUIRED → VALIDATING → READY_TO_IMPORT → IMPORTING → COMPLETED
                                         ↓             ↓                    ↓        COMPLETED_WITH_WARNINGS
                                   VALIDATION_FAILED   CANCELLED          FAILED      ↓
                                   (remap / cancel)                            ROLLBACK_PENDING → ROLLED_BACK
```

Cancellation is allowed until the commit starts. Allowed transitions are enforced in
`import-state.ts` and by conditional updates in the database.

## 4. What was built

### Database (2 migrations)

* `20261114090000_tenant_onboarding_data_imports`: `tenant_onboarding`, `tenant_onboarding_tasks`,
  `tenant_template_installations`, `import_jobs`, `import_rows`, `import_issues`, `import_record_links`,
  `import_rollbacks`, `import_mapping_profiles`, `import_quota_usage`, `opening_balance_journals`,
  `opening_balance_lines`; new `AuditAction` values; forced RLS on every new table; tenant-scoped composite
  foreign keys from the import child tables to `import_jobs (id, company_id)`; CHECK constraints; a deferred
  balance trigger and append-only triggers on the opening balance journal; an update guard on `audit_logs`;
  `onboarding:manage` and `data_import:*` permissions for the system roles.
* `20261114091000_customer_terms`: nullable `shipping_address`, `credit_limit`, `payment_terms` on customers.

### API

| Method | Path | Permission |
|---|---|---|
| GET | `/onboarding` | `onboarding:manage` or `company:read` |
| PUT | `/onboarding/profile`, `/onboarding/step` | `onboarding:manage` |
| POST / DELETE | `/onboarding/tasks/:key/skip` | `onboarding:manage` |
| GET | `/onboarding/config`, POST `/onboarding/config/preview` | `onboarding:manage` or `company:read` |
| PUT | `/onboarding/config/modules/:key`; POST `/onboarding/config/publish` | `onboarding:manage` |
| GET | `/onboarding/templates`, `/onboarding/templates/:key/preview` | `onboarding:manage` or `company:read` |
| POST | `/onboarding/templates/:key/install` | `onboarding:manage` |
| GET | `/onboarding/verification`; POST `/onboarding/verify`, `/onboarding/complete` | as above |
| GET | `/imports/domains`, `/imports/quota`, `/imports/templates/:domain`, `/imports/mapping-profiles` | `data_import:read` |
| POST | `/imports` (multipart, `Idempotency-Key`) | `data_import:write` + the domain's own permission and module |
| GET | `/imports`, `/imports/:id`, `/imports/:id/rows`, `/imports/:id/issues`, `/imports/:id/error-report`, `/imports/:id/rollback-eligibility` | `data_import:read` |
| POST/PUT | `/imports/:id/sheet`, `/imports/:id/mapping`, `/imports/:id/confirm`, `/imports/:id/cancel`; DELETE `/imports/mapping-profiles/:id` | `data_import:write` |
| POST | `/imports/:id/rollback` | `data_import:rollback` |
| GET | `/opening-balances/summary` | `company:read` |

Customer and supplier statements now include opening balance journals and their reversals.

### Web

`/onboarding` (dashboard and checklist), `/onboarding/setup?step=` (wizard: business, configuration, template,
data, verification), `/onboarding/templates` (gallery, compare, preview, install, publish), `/imports` (import
centre: quota, upload with real progress, samples, history), `/imports/:id` (sheet choice, column mapping,
live progress, validation preview, error reports, confirmation, summary with reconciliation, rollback).
A resume banner on the dashboard and launcher entries link to them.

## 5. Known limitations

* Opening receivables/payables live in the opening balance journal. Statements include them; invoice-based
  ageing and dunning do not, because they work from invoices.
* Imports create records only; updating existing records by import is not supported (by design, see §2).
* A master record that ledger history still references (for example a product whose opening stock was
  imported and then reversed) is archived, not deleted, by a rollback, so its code stays taken.
* Product–supplier association is stored as the barcode's supplier and a "Preferred supplier" specification;
  the product model has no supplier link.
* Template numbering defaults are applied only on explicit opt-in at publish and only to document series the
  tenant has not customised.
* The XLSX parser is SheetJS 0.20.3; workbooks over ZIP64, with macros, external links or encryption are refused.
