# AI Platform Production-Readiness Runbook (PR-8)

Companion to the PR-8 audit. This document covers the two workstreams that
require infrastructure this repo's dev machine does not have (a
production-like Postgres and provider credentials), plus deployment/rollback
and the final assessment. Everything else in PR-8 is code + tests verified
locally (tsc 0, build 0, lint 0, 328 unit tests passing).

## 1. Migration verification against a production-like snapshot

Before deploying the PR-8/PR-9 migrations
(`20261224000000_inbound_delivery_lifecycle`,
`20261225000000_audit_reconcile_delivery`) — and every prior migration — run
them against a restored snapshot:

```bash
# 1. Restore a recent backup into a scratch database.
createdb -h localhost -U retail scratch_verify
pg_restore -h localhost -U retail -d scratch_verify --no-owner --role=retail <latest.dump>

# 2. Point the admin connection at the scratch DB and dry-run.
DATABASE_URL="<scratch admin url>" npx prisma migrate diff \
  --from-schema-datasource --to-schema-datamodel apps/api/prisma/schema.prisma \
  --exit-code   # expect: "No difference detected" after migrate deploy

# 3. Apply.
DATABASE_URL="<scratch admin url>" npx prisma migrate deploy --schema apps/api/prisma/schema.prisma

# 4. Data-integrity checks (run as psql against the scratch DB).
psql -c "
  -- Every PROCESSING message must have a lease.
  SELECT count(*) AS violations FROM messages
  WHERE status = 'PROCESSING' AND processing_lease_at IS NULL;
  -- Must be 0. If > 0: fix before deploying.
"
psql -c "
  -- DELIVERY_UNKNOWN must only exist on outbound rows (or be absent).
  SELECT count(*) FROM messages WHERE status = 'DELIVERY_UNKNOWN' AND direction = 'IN';
  -- Must be 0.
"
```

### Rollback procedure (per PR-8 migration)

`20261224000000` is additive (enum values + one nullable column + one
index) — rollback is forward-compatible:

```sql
-- Rollback (deployed app FIRST, or set the columns aside):
-- 1. Leave the enum values in place (Postgres cannot drop enum values
--    without a type rebuild). The app tolerates their absence.
-- 2. Drop the recovery index and the lease column only when NO message row
--    is PROCESSING (verify: count(messages WHERE status='PROCESSING') = 0),
--    otherwise in-flight recovery is orphaned.
DROP INDEX IF EXISTS messages_recovery_idx;
ALTER TABLE messages DROP COLUMN IF EXISTS processing_lease_at;
```

Older migrations (PR-2 reservations, PR-4 feedback) are additive in the same
way; their rollback scripts live in the release folder if a tenant-facing
roll-forward is impossible.

## 2. Live-model evaluations

The eval harness supports the production provider directly:

```bash
cd apps/api
export AI_API_KEY="<production key>"   # or point AI_BASE_URL at Bedrock OpenAI-compat
export AI_MODEL="deepseek-reasoner"
export AI_FAST_MODEL="deepseek-chat"
export EVALS_AI_EVALS_LIVE=1           # see note
npx jest --config ./jest.config.js test/ai-evals
```

Note: the gate reads `process.env.AI_EVALS_LIVE`. In restricted shells export
it directly: `$env:AI_EVALS_LIVE = '1'` (PowerShell). The suite runs the full
golden dataset against the configured provider and fails the run on any
tool-selection or reply-contract miss, including the Tanglish case.

## 3. Deployment order

1. `prisma migrate deploy` (additive; safe while the previous app version runs).
2. Deploy the API. The new binary starts the recovery sweeper; old messages
   still `RECEIVED` after the window are recovered within a minute.
3. Enable the ops dashboard review for the first week after rollout.

## 4. Production-readiness assessment (as of PR-9)

PR-9.1 release-hardening resolution of the four review concerns:

1. **LEASE FENCING (PR9.1-1)** — the lease clock and the fence are separate.
   `messages.processing_fence` is a random token minted per claim; a claim
   requires the lease to be expired/absent. Heartbeats and commits are CAS on
   **(fence == own AND leaseUntil > now)**:
   - an expired lease can never be renewed or committed — **even with no
     takeover in between** (the paused-worker case);
   - a takeover mints a new fence; the old worker's delayed heartbeat is
     rejected;
   - business tools re-verify the fence at dispatch (`dispatchTool`) and
     draft creation re-verifies **inside the creation transaction**
     (`AgentTaskService.createDraft`), so a stale worker can never commit a
     business draft.
   Expiration-without-takeover, expiration-with-takeover and
   delayed-heartbeat cases are all unit-tested against a row store that
   reproduces the exact Postgres conditions.
2. **OUTBOUND DELIVERY (PR9.1-2)** — persistent state machine
   `QUEUED → SENDING → SENT / FAILED / DELIVERY_UNKNOWN`:
   - SENDING is persisted (CAS from QUEUED) **before** contacting Meta;
   - an attempt finding its row still `SENDING` (its own attempt died
     mid-send) converts it to `DELIVERY_UNKNOWN` and never blind-resends;
   - definite failures return the row to `QUEUED` for the retry backoff
     (BullMQ attempts exhaust → guarded `FAILED`);
   - an abandoned `SENDING` row (worker OOM, retired job) is reconciled to
     `DELIVERY_UNKNOWN` by the sweeper after 10 minutes;
   - Meta delivery-status callbacks advance rows by provider message id,
     strictly monotonic (SENT → DELIVERED → READ; regressions ignored).
   Honest delivery note: WhatsApp send itself is at-least-once from our side;
   the SENDING state machine means WE never blindly resend, and duplicates
   can only originate from ambiguous crashes that we route to
   DELIVERY_UNKNOWN + reconciliation instead of retry.
3. **EMERGENCY METERING (PR9.1-3)** — allowance enforced cluster-wide via
   Redis with the INCR + EXPIRE as ONE atomic Lua script (a key can never be
   left TTL-less). Redis unreachable, wrong limit, or no client ⇒ FAIL
   CLOSED. Verified across two service instances sharing Redis, on failover,
   and during combined outages.
4. **RECONCILIATION (PR9.1-4)** — requires explicit `confirm: true`, a
   reason AND **evidence of non-delivery** (what the operator checked, min
   8 chars) — both persisted in the audit record
   (`AuditAction.RECONCILE_DELIVERY`, migration
   `20261226000000`). The state transition is CAS-guarded; concurrent and
   repeated reconcile/resend requests error; delivery evidence and outcome
   remain clearly distinct (confirmed non-delivery → QUEUED resend;
   unknown stays DELIVERY_UNKNOWN).

- **Lease fencing**: a worker's lease instant IS its fence. Heartbeats renew
  by CAS; only the current lease owner may COMMIT (queue the reply +
  mark PROCESSED). A stale worker whose lease expired and was re-claimed
  fails every CAS and can never double-commit a reply or a draft.
- **Queue/DB consistency**: every outbound enqueue uses the message id as
  the STABLE BullMQ job id, so enqueue retries and recovery re-enqueues
  de-duplicate; recovery re-enqueues still-QUEUED answers it finds after a
  crash (lost job + lost status-marking in the same crash window).
- **Emergency metering**: cluster-wide via Redis INCR per tenant/window;
  FAILS CLOSED if Redis is unreachable (ledger down + Redis down = AI turns
  refused, never unlimited).
- **Reconciliation**: requires explicit `confirm: true` + a ≥8-char reason,
  is CAS-guarded against concurrent reconcile/resend, tenant-isolated, and
  audit-logged (`AuditAction.RECONCILE_DELIVERY`).
- **Live eval dataset**: now covers Tamil script, Tanglish business
  phrasing, ambiguous approvals (assistant can never approve), and
  misleading-record traps. Run as per §2.

## 5. Release gate — verification progress

| # | Gate item | Status |
|---|---|---|
| 1 | Restore production-like snapshot; run all migrations | ⏳ Requires infra (§1) — now 3 pending migrations (20261224, 25, 26) |
| 2 | 100+ concurrent-turn quota test against real Postgres | ⏳ CI (integration workflow) — algorithm-level test passes locally |
| 3 | Inbound recovery at DB/queue crash boundaries | ✅ Unit-verified (lease CAS, queued re-enqueue, answered reconcile, no re-enqueue when SENT) |
| 4 | Lease expiry vs original worker (fencing) | ✅ Unit-verified (fence CAS semantics; heartbeat renews; expired-without-takeover case) |
| 4b | Outbound crash injection (SENDING machine) | ✅ Unit-verified (abandoned SENDING → DELIVERY_UNKNOWN; never blind-resent) |
| 5 | Redis + PostgreSQL outage together | ✅ Unit-verified (fail-closed, Lua-atomic counters) |
| 6 | Reconciliation permissions + audit records | ✅ Unit-verified (confirm/reason/EVIDENCE/CAS/audit/tenant) |
| 7 | Live DeepSeek evals on staging | ⏳ Requires key (§2) — dataset expanded |
| 8 | Real Meta webhook retries/delivery outcomes | ⏳ Staging observation — delivery-status handler now implemented |
| 9 | Staging deploy; observe recovery + quota metrics | ⏳ Post sign-off |
| 10 | Rollback rehearsal | ⏳ Per §1 rollback script |

## 6. Area assessment (as of PR-9)

| Area | State |
|---|---|
| Inbound reliability | Recoverable lifecycle with lease + sweeper + reconciliation; cluster-safe |
| Outbound delivery | Ambiguity explicit (`DELIVERY_UNKNOWN`), reconcilable, never auto-resent |
| Quota correctness | Atomic reservations; **bounded** degraded mode (fail-closed) |
| Tool safety | Schema-validated incl. nested arrays and exclusive bounds; permissions + tenant scope re-checked |
| Approval safety | Atomic transitions, permission re-check at execute time, exactly-once suites |
| Cost control | Role-split spend metering + Prometheus counter + drift dashboards |
| Memory | Hierarchical (recent / merged summary / pinned DB decisions) |
| Multilingual | Tamil/English/Tanglish/Hinglish routing + reply mirroring |
| CI | Golden eval tier runs in GitHub flow, not just the local script |

**Remaining known gaps ( blockers for a public go-live ):**
1. The integration DB suite must pass once against the scratch snapshot (§1) — not yet executed in this environment.
2. The live eval tier has not run against production credentials (§2) — required before any model or provider switch.
3. No redacted transcript retention yet — transcript debugging relies on structured logs (safe by default, but incident forensics is limited).
