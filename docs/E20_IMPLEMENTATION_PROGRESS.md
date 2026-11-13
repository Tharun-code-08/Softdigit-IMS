# E20 implementation progress — issue #198

Current working branch: `feature/e20-tenant-metering-audit`, targeting `deploy` in `Tharun-code-08/Softdigit-IMS`.

Updated 2026-11-13. **Implementation is continuing. No completion claim or PR has been made.**
The earlier `E20_198_PRODUCTION_AUDIT.md` is a historical baseline; its missing-feature matrix predates the additions below and must be rewritten at final validation.

## Implemented and evidenced so far

- Durable tenant events and conflict-safe duplicate ingestion; bounded transactional hourly aggregation with concurrent-worker claims.
- Atomic consumptive reservations, exact-once settlement/release, expiry recovery, explicit quota responses and tenant Redis rate controls.
- Actual-plan policy mapping, operator overrides, explicit unlimited (`null`) policies, and subscription-aware new-work checks. Previously accepted retries retain their reservation after subscription suspension.
- Authenticated API admission metering and final-response observations; precomputed response totals, averages, status/error breakdown, endpoint activity and histogram percentile bounds.
- Event-consumer/workflow execution metering and stable retry charging; shared BullMQ worker instrumentation installed before handler registration. Server-resolved tenant ownership and durable job correlation are preserved.
- Persisted quota alerts, acknowledgement, upgrade resolution and in-app notification fan-out. Operational rules for traffic/error/latency and workflow/job/integration failures are evaluated on completed UTC hours.
- Tenant/operator performance, alerts and correlation APIs and UI controls. Operator rule-management endpoints are implemented; the rule editor is still being completed.
- Immutable storage-object accounting and allocation-before-write for assets, product/return images and tenant avatars. Concurrent hard limits, idempotent identical-content retries, verified deletion and definite-failure cleanup.
- Provider/root fingerprints prevent a changed storage configuration from releasing old allocations. Streaming content inspection and a separate reconciliation worker verify interrupted writes and pending deletions. Uncertain remote allocations remain charged.

## Actual validation

- Full API baseline before the latest additions: 227 passing suites, 1,724 tests passed, 10 skipped. Must rerun after remaining implementation.
- Latest PostgreSQL integration: **12 tests passed** against isolated PostgreSQL 17 with NOSUPERUSER/NOBYPASSRLS. Includes concurrent quotas, two-tenant RLS, producer rollback, duplicate events, concurrent aggregation, alert lifecycle, workflow retry charging, actual file writes/deletion, conservative remote failures, interrupted-write recovery, backing-root fencing, concurrent notification deduplication and completed-hour operational alerts.
- Affected upload/product/return/branding regressions: **47 passed, 10 skipped**.
- Worker instrumentation/tenant/event foundation suites: 45 passed before latest storage/operational alert changes; affected checks will be rerun.
- Web baseline: 171 tests passed; admin baseline: 33 passed. New operational controls need their own interaction tests and full reruns.
- All current additive migrations applied both to the isolated test database and existing development database. The development database was backed up first to `D:/Softdigits/.runtime/e20-before-migrations-20261113.dump`. No existing data was reset or deleted.
- Real API startup found and fixed Redis DI visibility for the new global guard. Verified HTTP 200 at `http://127.0.0.1:3000/api/v1/health`, tenant frontend `:5200`, admin frontend `:5300`. A single API watcher remains active. Docker Desktop and the existing Softdigit PostgreSQL/Redis containers are running.
- Browser verification, comparative performance measurements, final builds/lint/full suites and CI are pending. Production SMTP verification reports existing invalid credentials; email delivery is not claimed or used as a test result.

## Remaining implementation and verification

1. Complete source-backed activity/storage/job/integration overview, drill-down filters, quota utilization and operator rule editor; verify all UI states with actual API responses.
2. Finish historical storage initialization/backfill and all applicable file/artifact adapters. Distinguish tracked bytes from legacy/unattributed storage and never fabricate historical ownership.
3. Finish daily/monthly rollups, reconciliation evidence, bounded raw-event retention and failure/replay maintenance.
4. Finish billing-period semantics and plan-change coverage; enforce valid storage gauge policies at configuration time.
5. Add HTTP integration/security coverage, recovery and notification tests, frontend interactions, live Redis concurrency and browser verification.
6. Run full regression suites, types, lint, isolated production builds, migration checks, diff/security review and instrumentation overhead measurements.
7. Rewrite final acceptance matrix with actual evidence. Commit/push to the correct repository, create/update the PR against `deploy`, add the issue audit comment, inspect CI. **Do not merge.**
