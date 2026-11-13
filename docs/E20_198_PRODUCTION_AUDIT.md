# E20 (#198): implementation and production-readiness audit

## Latest verified checkpoint — 2026-11-13

This document is historical evidence plus the current acceptance state. The branch is `feature/e20-tenant-metering-audit`, repository `Tharun-code-08/Softdigit-IMS`, base `deploy`. No merge has been performed.

| Requirement | Implementation | Evidence | Result |
|---|---|---|---|
| Durable tenant events and duplicate safety | `tenant-usage.service.ts`, usage tables | 15-test PostgreSQL suite; full API regression | COMPLETE |
| Concurrent quota enforcement and audited denials | usage policy/service/guard | 4-test authenticated HTTP + Redis suite; 15 DB tests | COMPLETE |
| Tenant-aware configurable rate windows | usage policy, operator controller, guard | focused API tests and HTTP rate-isolation coverage | COMPLETE |
| API outcomes, latency/status/error metrics | metrics middleware/service | full API regression; focused performance tests | COMPLETE with response observations explicitly asynchronous |
| Daily/monthly rollups, reconciliation, retention | rollups/receipts migration and service | retention retry and reconcile tests | COMPLETE |
| Source activity/storage snapshots | activity/snapshot services and UI | 15 DB tests; 6 web and 2 admin focused tests | COMPLETE |
| Storage accounting and historical adoption | tenant storage/inventory/reconciliation | storage, ownership, recovery and inventory DB tests | COMPLETE for verifiable local/provider objects; unknown legacy bytes remain blocked |
| Queue/job correlation and durable queued state | worker instrumentation and operations | worker instrumentation tests; full API regression | COMPLETE |
| Tenant/operator security and RLS | controllers, settings guard, forced RLS | cross-tenant HTTP/DB tests and strict-context regression | COMPLETE |
| Production validation | migrations, lint, types, build | 172 migrations applied; API lint/type/build run; `git diff --check` clean | API COMPLETE |
| Frontend regression | web/admin UI | E20 focused tests pass; admin lint passes | Web full suite has one unrelated Zoho SyncsCard timeout |

The only open validation issue is the unrelated full web-suite timeout. It is not being represented as an E20 pass. Production SMTP credentials remain invalid in the local environment, so email delivery is not claimed.

Audit date: 2026-11-12. Repository: `Tharun-code-08/Softdigit-IMS`.
Branch: `feature/e20-tenant-metering-audit`. Base/default branch verified with GitHub: `deploy`.

**Overall: PARTIALLY COMPLETE. This change does not finish or close #198.**
The durable accounting and API admission controls below are implemented. Full job/workflow/storage instrumentation, alerting and correlation drill-down are still missing. Do not promote this audit into a claim that the entire supplied E20 specification is production-ready.

## Repository findings

- NestJS API, Prisma 7/PostgreSQL, existing tenant-aware Prisma client and forced RLS, Redis/BullMQ, transactional domain-event outbox and relay.
- Existing process-wide Prometheus HTTP histograms, error counters and request context. These are not durable per-tenant latency percentiles.
- Actual plans are TRIAL, PRO and PLUS; no new plan names, prices or arbitrary entitlement limits were introduced.
- Existing tenant `CompanySetting` stores audited operator quota overrides instead of duplicating a configuration table. AI usage quotas still have their own service and have not been migrated into this engine.
- Web uses React/Query/Router/Recharts. Platform admin uses its existing authenticated, allowlisted operator shell. Both new pages consume actual API responses; test fixtures are confined to automated tests.
- Redis rate limiting previously failed open. Connector rate-limit checks separately incremented and expired keys. Both paths are hardened in this change.

## Accounting implementation and precise semantics

`apps/api/src/common/observability/usage-policy.ts` validates internal producer events, actual plan names and quota policies. Dimensions are allowlisted normalized endpoint/method/status/job-type/outcome fields. Request bodies, raw URLs, customer names, documents and credentials are not accepted. Quantities use integer accounting and bigint counters.

`TenantUsageService.record` persists an event with `(companyId,eventKey)` uniqueness using `createMany(skipDuplicates)` and reads back the winner. A changed accounting payload, including duration, is rejected. This replaces the initial empty-update Prisma upsert, which the real concurrent PostgreSQL test demonstrated could race with P2002. Producers may pass their existing transaction client; a failed business transaction rolls back its metering event too.

The BullMQ `tenant-usage` scheduler runs every five seconds. A processor claims at most 200 unprocessed rows with `FOR UPDATE SKIP LOCKED`, fetches the batch once, updates hour/tenant/category/metric/dimension aggregates, and marks source rows processed in the same database transaction. A rollback retains unprocessed events. Queue attempts/backoff and bounded completed/failed job retention are configured. Raw-event retention, poison-event quarantine and an operator replay workflow are not implemented.

API accounting measures **authenticated tenant request attempts admitted by TenantUsageGuard**, before permission/subscription guards and controller execution. Every HTTP retry is another API attempt. Each receives a fresh server-generated event/charge key; a reused client correlation ID cannot bypass accounting. This is deliberately distinct from idempotent business-operation charging. Public/pre-auth requests, management exemptions and quota-denied attempts are not all represented by the `api.requests` metric. Tenant rate denials have a separate `api.rate_limited` event.

`OutboxService.emit` records `emitted_events` in the same transaction as a registered domain event and propagates persisted correlation/actor identifiers. Event types beginning `connector.`/`workflow.` are classified accordingly; remaining domain events are transaction-category emissions. **These are event emission counts, not job executions, sales totals or completed external calls.** Existing correlation propagation is reused, not treated as proof that every asynchronous producer has complete tracing.

`MetricsMiddleware` observes final HTTP status on response finish, including guard failures. Labels use route templates, never original URLs/IDs/query strings. The retained, currently unregistered interceptor also records once for multi-emission/error responses. These Prometheus metrics remain process-wide, not tenant outcome/percentile records.

## Quotas and rate enforcement

- Server environment `TENANT_PLAN_QUOTAS` maps actual plans to policies. `TENANT_PLAN_RATE_LIMITS` optionally maps them to tenant requests/minute. Both default to empty objects, with startup validation. Empty configuration is explicitly shown as unconfigured, never marketed as an unlimited entitlement.
- A policy supports safe integer limit, UTC day/month/lifetime period, informational/warning/soft/hard mode, and warning percentage. Fractional percentage thresholds are compared using integer cross multiplication rather than rounding down. Informational mode does not warn/block.
- Audited operator overrides replace matching plan resource policies. Frontends do not calculate entitlements or submit arbitrary usage events.
- Consumptive reservation support is limited to API requests, workflow executions, background jobs and transactions. Only API admissions are currently wired to enforcement. Storage, concurrent jobs, seats and integration gauges reject generic reservation attempts until their source-specific lifecycle adapters exist; accepting a counter here would give incorrect gauge semantics.
- Reservations run with serializable retries and a tenant-bound budget row lock. Stable producer operation keys reserve once. HELD/COMMITTED duplicates do not reserve again; changed quantity is rejected. Explicit release permits a failed operation to retry with its original key. Expired commits fail; cleanup releases expired capacity. Policy/actor snapshots are persisted on reservations.
- Non-API protected resources require an active tenant/subscription. Existing subscription/feature/module guards remain responsible for application entitlements. Not every published-config/feature entitlement has been integrated into central quota policy resolution.
- Hard limit denies before controller execution with structured 429, resource, limit, used, remaining, period/reset, permanent retry guidance and upgrade flag. Denials require durable audit evidence. Rate denials include Retry-After and a separate audit record. Usage and billing management endpoints remain reachable after API quota exhaustion.
- Tenant rate checks share one tenant key across sessions, using atomic Redis Lua. Global Redis throttle keys share a Redis Cluster hash slot. Redis outages return 503 instead of bypassing protection. Connector execution is deferred in RETRYING state if its atomic Redis limiter is unavailable. Health/liveness probes are exempt; readiness remains protected.
- The request path performs lightweight durable database reads/writes and quota transactions. Analytics aggregation is asynchronous. **Synchronous admission overhead is unmeasured and must not be called zero or negligible.**

## APIs and UI

All paths have the existing `/api/v1` prefix:

| API | Authorization and behavior |
|---|---|
| `GET /tenant-usage?days=1..90` | Current authenticated tenant, OWNER/ADMIN only, support sessions rejected. At most 1,000 aggregate rows and 100 budget rows; truncation and oldest-pending processing lag are returned. |
| `GET /platform/tenant-usage?threshold=N&after=UUID` | Platform-admin guard; audited global aggregate query for the last completed UTC hour. Positive threshold; UUID keyset pagination of at most 100 tenant IDs/counts. No business content. |
| `GET /platform/tenant-usage/:companyId` | UUID validation, platform-admin guard and required operator-access audit. Aggregate tenant summary only. |
| `PUT /platform/tenant-usage/:companyId/quotas` | Platform-admin guard; strict policy validation, existing company verification, required audit and tenant override persistence. |

Web: `TenantUsagePage.tsx`, route `/settings/usage`, linked from Settings. Real request-hour trend, plan/policy cards and budget history; period selector, loading/error/empty/truncated states. Unsupported resource tracking is stated explicitly.

Admin: `UsagePage.tsx`, tenant Usage tab; `NoisyTenantsPage.tsx`, global `/usage` navigation. Threshold selection and cursor paging show tenant IDs/request counts only. This is not an alert history engine or a complete operational dashboard.

The route-module guard registry includes explicit infrastructure exemptions for these management controllers, analogous to billing/metrics; business route assertions remain intact. Platform allowlist and support-session denial have dedicated negative tests.

## Database and migration verification

New additive migration: `20261112120000_tenant_usage_quotas`.
Four tables: `tenant_usage_events`, `tenant_usage_aggregates`, `tenant_quota_budgets`, `tenant_quota_reservations`. Tenant FKs, unique event/operation/budget keys, time/query indexes, nonnegative/status checks and forced tenant RLS are included. No business inventory balances are modified. Restrict FKs intentionally require an accounting retention policy before tenant hard deletion.

The configured development PostgreSQL on port 25432 was unavailable. Docker Desktop's engine was unavailable. Instead of touching existing development data, an **isolated PostgreSQL 17 cluster** was initialized under `%TEMP%/ims-e20-postgres-20261112`, bound only to `127.0.0.1:25433`. Database `ims_e20_audit` uses `e20_test`, explicitly NOSUPERUSER/NOBYPASSRLS. The complete chain of **162 migrations applied successfully**, including this migration. No existing database was reset or deleted. Migration application to the normal development/deployed database remains outstanding.

The first real integration run uncovered concurrent duplicate-ingestion P2002, fixed as above. An initial raw RLS assertion mistakenly awaited Prisma's lazy raw promise after exiting tenant scope; it now awaits inside the scoped callback while preserving the cross-tenant empty-result assertion. The non-superuser role assertion prevents a misleading RLS pass under a superuser.

## Executed validation

| Check | Actual result |
|---|---|
| Full API Jest run | PASS: 227 suites, 1,723 tests, 10 skipped. Subsequently changed ingestion/warning logic is covered again by affected tests below. |
| Focused quota/metering/throttler/connector/route security suites | Final result recorded in delivery addendum. |
| PostgreSQL integration, `test/tenant-usage.e2e-spec.ts` | PASS: 4 tests. 12 concurrent reservations accept exactly 3 and reject 9 with 429; duplicate settle charges once; foreign tenant rejected; simultaneous duplicate ingestion counts once; raw forced RLS hides foreign data; 6 identical reservation requests share one hold; expiration cleanup releases capacity twice safely; producer rollback retains no event; 2 concurrent aggregators process 40 events totaling exactly 80 units. |
| Prisma generate / schema validation | PASS. |
| All 162 migrations, isolated PostgreSQL 17 non-bypass role | PASS. Normal development database not altered. |
| API production build / lint / TypeScript | Final result recorded in delivery addendum. |
| Web usage component | PASS: 2 tests before final rerun. Real UI wiring tested with isolated test API fixtures, not a browser session. |
| Admin suite | PASS: 33 tests before final rerun, including privacy-safe noisy tenant rendering. |
| Web/admin production build and lint | Final result recorded in delivery addendum. |
| `git diff --check` | Final result recorded in delivery addendum. |
| Browser and healthy local API | NOT VERIFIED. No claim that ports 3000/5200 are running. Normal runtime dependencies, notably Redis, remain unavailable. |
| Redis distributed runtime/cluster test | NOT RUN; Lua/fail-closed behavior covered with unit test doubles only. |
| Comparative request overhead/load benchmark | NOT RUN. |

## Acceptance matrix

COMPLETE below is deliberately limited to the precise requirement in that row, not the whole E20 workstream.

| Requirement | Implementation location | Test proving it | Actual result | Status / remaining issue |
|---|---|---|---|---|
| Validated privacy-safe producer metadata | `observability/usage-policy.ts` | `tenant-usage.spec.ts`: unknown dimensions/resources | PASS | COMPLETE for the implemented internal event contract |
| Durable producer writes, including rollback | `tenant-usage.service.ts`, `event-platform/outbox.service.ts` | `tenant-usage.e2e-spec.ts`: producer transaction rollback | PASS, real PostgreSQL | COMPLETE for the recording API; producer coverage is incomplete |
| Concurrent duplicate-event safety | `TenantUsageService.record` | Unit changed payload + PostgreSQL simultaneous duplicate insertion | PASS after P2002 fix | COMPLETE for immutable accounting payloads |
| Repeatable concurrent hourly aggregation | `aggregateBatch`, worker, SQL indexes | Real two-aggregator/40-event exact-total integration + unit bound/transaction assertions | PASS | COMPLETE for hourly accounting; no daily/monthly materialized rollups |
| API tenant volume and user attribution | `tenant-usage.guard.ts` | Guard producer test | PASS | PARTIALLY COMPLETE; authenticated admitted attempts only |
| API latency/errors | `metrics.middleware.ts`, `metrics.interceptor.ts` | Final guard 429, multi-emission and 500/503 tests | PASS | PARTIALLY COMPLETE; process-wide, no durable tenant percentiles/outcomes |
| Workflow execution lifecycle | `outbox.service.ts` emission hook | Existing event tests and new producer integration | Emission path only | PARTIALLY COMPLETE; no execution/retry/cancellation/duration instrumentation |
| Background job lifecycle | Generic category schema/queue maintenance | No end-to-end job lifecycle test | NOT RUN | NOT IMPLEMENTED across application queues |
| Storage/artifact accounting | Generic schema only; unsupported reservations reject | Gauge-refusal unit test | PASS refusal | NOT IMPLEMENTED; actual bytes/cleanup/growth missing |
| User seats/activity/sessions | Generic resource names only | No lifecycle test | NOT RUN | NOT IMPLEMENTED |
| Business transaction counts | Outbox `emitted_events` | Producer transaction integration | PASS emissions | PARTIALLY COMPLETE; not authoritative counts by transaction type |
| External integration lifecycle | Connector event emissions, limiter | `connector-rate-limit.spec.ts` | PASS fail-closed deferral | PARTIALLY COMPLETE; no actual call latency/outcome/retry metering |
| Plan policies and tenant overrides | `effectivePolicies`, controller, `usage-policy.ts` | Policy and override-precedence tests | PASS | PARTIALLY COMPLETE; full published entitlements/effective dates/overage policies missing |
| Informational/warning/soft/hard decisions | `quotaDecision` | Exact capacity, warning fraction, mode tests | PASS | COMPLETE for the implemented policy modes |
| Atomic consumptive quota reservations | `reserve`, budget lock, migration | Real 12-request contention, six-key replay | PASS | COMPLETE for primitive; background/business adapters still missing |
| Release/settle/expired recovery | `settle`, `expireBatch` | Unit transitions + PostgreSQL expiration/double settlement | PASS | COMPLETE for primitive; crash/partial-use lifecycle across all workers missing |
| Gauge/concurrent job quotas | Explicit refusal until adapters exist | Unit gauge refusal | PASS refusal | NOT IMPLEMENTED |
| Explicit hard-limit response and required denial audit | Service/guard + AuditService | Unit denial + actual PostgreSQL 429 contention | PASS | PARTIALLY COMPLETE; success decisions stored as reservations, not immutable audit history for every change |
| Tenant-wide plan rate limit | Guard + Redis storage | Unit Redis contract and client-correlation/session-independent key tests | PASS unit tests | PARTIALLY COMPLETE; actual Redis concurrency/burst behavior unverified |
| Distributed fail-closed rate safety | Throttler Lua, connector limiter | Redis failure defers connector; throttle 503; same hash-slot test | PASS unit tests | PARTIALLY COMPLETE; no live Redis Cluster test |
| Tenant isolation and operator authorization | Controller, service, forced SQL RLS | Foreign reservation deny, raw two-tenant RLS, operator allowlist/support denial | PASS | COMPLETE for tested new boundaries; full HTTP adversarial suite still missing |
| Request/job/workflow correlation | Existing context/outbox plus new persisted usage correlation | Guard correlation key test | PASS partial path | PARTIALLY COMPLETE; no complete execution timeline/drill-down |
| Privacy-safe noisy tenant lookup | `noisyTenants`, operator page | Admin privacy rendering test | PASS UI test | PARTIALLY COMPLETE; API traffic threshold only, other resource baselines absent |
| Tenant dashboard with real endpoint wiring | Web `TenantUsagePage.tsx` | Usage component tests | PASS | PARTIALLY COMPLETE; no browser test or full resource/alerts dashboard |
| Operator dashboard and audited access | Admin usage pages, operator controller | Admin UI and platform guard tests | PASS | PARTIALLY COMPLETE; no complete filters/health/correlation timelines |
| Alert threshold/state/history/channel deduplication | None | None | NOT RUN | NOT IMPLEMENTED |
| Processing retry/lag/recovery | Worker/scheduler, oldest pending timestamp | Unit transaction checks, database unprocessed accounting | PASS scoped checks | PARTIALLY COMPLETE; poison-event DLQ/replay/retention missing |
| Performance/indexing/bounded loading | SQL indexes, 200 claim, 1,000 summary, 100 noisy tenant page | Unit SQL bounds + concurrent aggregation integration | PASS correctness | PARTIALLY COMPLETE; no measured comparative latency or load benchmark |
| Backend regressions | Full API Jest suite | 227 suites / 1,723 passed; 10 skipped | PASS before final affected reruns | COMPLETE for executed unit suite, not all runtime behavior |
| Database migration readiness | Prisma schema/new SQL | Full fresh-chain deployment, PostgreSQL 17 | PASS 162 migrations | PARTIALLY COMPLETE; deployed upgrade/data-volume tests not performed |
| Browser/runtime verification | Actual app | Not executed | UNVERIFIED | BLOCKED by unavailable normal Redis/runtime; no healthy server claim |
| No in-scope placeholders/fake responses | New source search and API wiring inspection | Source review, UI tests | No TODO/mock/fake source implementation found | PARTIALLY COMPLETE: missing requirements are documented, not represented by fabricated values |

## Run and verify

From repository root after provisioning real PostgreSQL and Redis and reviewing environment configuration:

```powershell
npm run prisma --workspace api -- migrate deploy
npm run dev
# Individual processes: npm run dev:api / npm run dev:web / npm run dev:admin
Invoke-WebRequest http://localhost:3000/api/v1/health
```

Frontend's existing Vite port configuration is retained. Do not infer a running service from these commands.

For database integration use an explicitly supplied **disposable** database, migrated first and a role without superuser/BYPASSRLS; this command runs the repository seed in that database:

```powershell
$env:DATABASE_URL='<disposable-postgresql-url>'
$env:TENANT_CONTEXT_MODE='strict'
npm run test:e2e --workspace api -- --runInBand --testPathPatterns tenant-usage
```

No automatic merge is authorized for this delivery. Leave #198 open; remaining implementation above must not be hidden by a closing keyword.
