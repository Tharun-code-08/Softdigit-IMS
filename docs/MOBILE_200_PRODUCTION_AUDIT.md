# #200 production-readiness audit — 2026-11-12

Verdict: **NOT production-ready**. This PR fixes concrete failures and adds regression
coverage. Passing unit tests do not establish native-device or PostgreSQL concurrency
readiness. No existing tests were weakened and no merge is requested.

## Findings and remediation

- Original code had no durable operation queue or published configuration consumer.
  Added a persisted, serialized GR/GI draft-intent queue. Network uncertainty keeps
  the same key; account/warehouse identity separates replay; definitive rejections
  and changed config are retained as conflicts. Sync status shows payload/error and
  requires explicit review before retrying changed configuration. Replay creates
  server drafts; stock posting remains a separate authorized ledger transaction.
- GI create used a normal transaction and best-effort replay storage. GI now uses
  serializable retry; both GR/GI fail closed on replay storage failure. New results
  bind the key to a canonical payload fingerprint; changed payload reuse is 409.
  GR replay now rechecks the cached document's store scope.
- Mobile sends its reviewed configuration version; the production write interceptor
  rejects a version mismatch with 409. Queue fingerprints also detect role/plan/field
  metadata differences at the same version. Upgrades and rollbacks pause replay.
- Published `/me/config` now controls module navigation and direct-route access.
  Backend module/plan/permission/store guards remain authoritative on every replay.
- Replaced fake approvals and success alerts with actual approval API requests.
  Replaced customer/supplier/invoice placeholders with API-backed lists/details.
  Search can select authorized product/customer/supplier resources. Cursor metadata
  is retained for cursor-based APIs. These screens still need device/UI acceptance.
- Wrong PO deep links for transfer/RFQ/quotation notifications now open the warehouse
  list or notification inbox. Dedicated RFQ/quotation mobile details remain absent.
- Legacy mobile stock-count calls nonexistent `/stock-count` routes. Navigation was
  already disabled; direct access now reports unavailable instead of calling fake
  endpoints. Real `/stocktakes` backend workflow remains intact. Mobile stocktake
  integration is a remaining implementation gap, not a completed feature.

## Acceptance matrix

Paths below are repository-relative. COMPLETE applies only to the exact tested unit.

| Requirement | Implementation file | Test proving it | Actual result | Remaining issue/status |
| --- | --- | --- | --- | --- |
| Find placeholders/mocks | mobile app approvals, customers, suppliers, invoices, search; src/lib/deep-linking.ts | Source scan for TODO/mock/Coming soon | Fake approval data and Coming soon screens removed | PARTIAL: legacy stock-count API remains unsupported; dedicated RFQ/quotation details absent |
| Offline intents do not overwrite balances | mobile src/lib/offline-queue.ts, warehouse-queue.ts; API goods-receipts/issues services | goods-receipts.service.spec.ts, goods-issues.service.spec.ts, stocktake.service.spec.ts | Passed within 331-test run; drafts vs posting inspected | PARTIAL: real DB/mobile end-to-end reconciliation unverified |
| Concurrent duplicate requests | goods-issues.service.ts; common/utils/serializable-tx.ts, idempotency.ts | GI fail-closed/replay unit tests; mobile-warehouse-replay.e2e-spec.ts | 26 affected backend tests passed; integration failed at setup | NOT COMPLETE: PostgreSQL concurrent replay test must execute |
| Ledger/transaction integrity | stock service, GR/GI post, stocktake post | stock.service.spec.ts; stocktake.service.spec.ts; new integration ledger assertions | Unit regressions passed | PARTIAL: DB rollback/ledger conservation not executed |
| Tenant/plan/role/permission/store enforcement | ModuleConfigGate, use-mobile-config; API guards, shop-scope, module access | permissions.guard.spec.ts, shop-scope.spec.ts, config suite | Passed in 331-test run | PARTIAL: live cross-tenant/RLS/plan matrix not executed; dynamic field rendering still incomplete on existing forms |
| Config upgrade/rollback with pending work | offline-queue.ts; custom-fields.interceptor.ts | offline-queue.test.ts; custom-fields.http.spec.ts | 9 mobile queue tests and 28 targeted backend tests passed | COMPLETE for tested queue/version logic; native/reconnect end-to-end verification pending |
| Conflicts persisted and recoverable | offline-queue.ts; app/(app)/sync-status.tsx | restart, 409 retention, explicit retry, account separation tests | 9 tests passed | COMPLETE for tested persistence/retry logic; no device-loss/server-side conflict registry; invalid payload editing not implemented |
| Real approvals and resource screens | approvals.tsx; ResourceScreen.tsx | Mobile TypeScript check | Passed | NOT COMPLETE: API/device interaction tests not run; no native UI coverage |
| Backend regression | common/config, permissions, shop scope, stock, stocktake, GR/GI | 27 suites | 331 tests passed; later fingerprint regression 26 passed | Final affected rerun recorded below |
| Integration/native verification | test/mobile-warehouse-replay.e2e-spec.ts | Explicit disposable database integration run | FAILED setup: Prisma P1001, localhost:15432 unavailable | BLOCKED: Docker Linux engine unavailable; no emulator/device verification |

## Executed validation

- Mobile `typecheck`: passed. Mobile queue tests: 1 suite, 9 passed.
- API build and lint: passed after idempotency fingerprint changes.
- Backend broad regression: 27 suites, 331 tests passed before fingerprint change;
  affected idempotency/GR/GI regression rerun: 3 suites, 26 tests passed afterward.
  Final affected rerun including config-version HTTP tests: 4 suites, 36 passed.
- Database integration attempted with explicitly named disposable database
  `retail_ims_mobile_audit_test`; global setup failed at connection, before tests.
  No database reset or deletion performed. Do not report this as a test pass.
- Android production bundle export passed (1,940 modules, Hermes bundle generated).
  This is compilation evidence, not device verification. Native application/simulator was not run. New resource/approval UI and full offline
  scanning/reconnect flow need actual device tests before launch.
- No migration added. Existing unique idempotency key and stock ledger schema reused.

## Remaining production gates

Execute PostgreSQL integration and real device validation, wire mobile stocktake to
the actual stocktakes workflow, complete dynamic field/form metadata rendering,
test plan/role/warehouse changes end-to-end, support correction of invalid queued
payloads with a safe server outcome contract, and verify new resource screens.
Do not close #200 on the strength of this remediation PR.
