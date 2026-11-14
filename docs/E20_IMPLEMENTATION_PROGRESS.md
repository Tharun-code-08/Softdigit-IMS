# E20 implementation progress — issue #198

Current working branch: `feature/e20-tenant-metering-audit`, targeting `deploy` in `Tharun-code-08/Softdigit-IMS`.

Updated 2026-11-13. Implementation checkpoint after full API regression, focused web/admin validation, and synchronization with the latest `deploy` branch. The branch is ready for PR review; it is not merged.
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
- Source-backed activity snapshots now include users, document-header activity, integrations, execution states and storage coverage. Tenant and operator activity APIs expose explicit pending/stale/error states, bounded operation history, filters and cursor pagination.
- Current quota status is calculated from the active billing period, including committed/reserved/remaining values. Plan rate limits support validated windows and audited tenant overrides. Billing-anniversary periods are calculated from the persisted activation date and cycle.
- Daily/monthly dimension-free rollups, completed-day reconciliation and compact idempotency receipts support safe raw-event retention. Archived event retries are fingerprint-checked and cannot double charge.
- Queue producers create durable QUEUED operation records with server correlation before enqueue; failed enqueue cancels the record. Backup artifacts are included in tenant storage accounting. Historical local inventory adopts only server-owned, physically inspected files and leaves unknown legacy bytes BLOCKED.

## Actual validation

- Full API regression after the latest additions: **229 suites passed, 1 skipped suite; 1,738 tests passed, 10 skipped**. Focused E20 API suites: **8 suites, 56 tests passed**. PostgreSQL RLS/concurrency suite: **15 tests passed**. Authenticated HTTP + isolated Redis suite: **4 tests passed**.
- Latest PostgreSQL integration: **12 tests passed** against isolated PostgreSQL 17 with NOSUPERUSER/NOBYPASSRLS. Includes concurrent quotas, two-tenant RLS, producer rollback, duplicate events, concurrent aggregation, alert lifecycle, workflow retry charging, actual file writes/deletion, conservative remote failures, interrupted-write recovery, backing-root fencing, concurrent notification deduplication and completed-hour operational alerts.
- Affected upload/product/return/branding regressions: **47 passed, 10 skipped**.
- Worker instrumentation/tenant/event foundation suites: 45 passed before latest storage/operational alert changes; affected checks will be rerun.
- Web E20 focused tests: **6 tests passed** across activity, usage page and operations. Admin E20 activity tests: **2 passed**. Admin lint passed. The full web suite still has one unrelated pre-existing Zoho SyncsCard interaction timeout; it is recorded as a blocker rather than hidden.
- All current additive migrations applied both to the isolated test database and existing development database. The development database was backed up first to `D:/Softdigits/.runtime/e20-before-migrations-20261113.dump`. No existing data was reset or deleted.
- Real API startup found and fixed Redis DI visibility for the new global guard. Verified HTTP 200 at `http://127.0.0.1:3000/api/v1/health`, tenant frontend `:5200`, admin frontend `:5300`. A single API watcher remains active. Docker Desktop and the existing Softdigit PostgreSQL/Redis containers are running.
- API lint passed, API type-check completed after the `deploy` merge, migrations 172/172 applied to both development and isolated test databases, and `git diff --check` is clean. Local API `:3000`, web `:5200` and admin `:5300` remain active; the health endpoint returned HTTP 200 after restarting the single watcher. Production SMTP verification still reports existing invalid credentials; email delivery is not claimed or used as a test result.
- The feature branch includes merge commit `887c55f4` from `origin/deploy`; the PR is now `MERGEABLE` against base `deploy`. GitHub reruns for the PR checks still fail before any job steps start (about five seconds, no logs), indicating an external Actions runner/workflow-start failure rather than a reported test failure. This remains a CI blocker until GitHub reports executable job steps.

## Remaining implementation and verification

1. Complete browser verification and capture evidence for tenant/operator dashboards and exports.
2. Resolve or document the unrelated full web-suite Zoho SyncsCard timeout; E20 focused frontend tests pass.
3. GitHub Actions must start executable job steps before CI can be considered green. **Do not merge.**
