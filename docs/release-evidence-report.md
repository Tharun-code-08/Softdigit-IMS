# SoftDigit IMS — AI Platform Release Evidence Report (PR9.2)

Produced as the final artifact of the release-validation milestone
(`docs/ai-platform-production-readiness.md` is its procedure companion).

**Environment legend**
- LOCAL — this development machine (Windows, Node 24, no running
  Postgres/Redis, no Meta, no provider credentials). Verification is by
  unit/contract tests over real production code paths.
- STAGING-GATE — environment with a production-like Postgres snapshot,
  Redis, a Meta staging number and provider credentials. These runs are
  PROCEDURES ONLY at the time of writing — not yet executed, and therefore
  not presented as passing.

## Part A — Executed locally (code-level release review, PR9.2)

| # | Check performed | Environment | Expected | Actual | Evidence | Status |
|---|---|---|---|---|---|---|
| A1 | Fence verification is a single CAS, not read-then-act | LOCAL | `ensureFenced` = conditional UPDATE (fence + unexpired lease + status) | Implemented; grant renews 15 min, covering enqueue + PROCESSED | `conversation.service.ts:130-149`; test `claims a processing lease + fence …` asserts the CAS shape | PASS |
| A2 | Expired worker cannot renew or commit **without takeover** | LOCAL | Heartbeat/commit CAs fail | Verified against a row store reproducing Postgres conditions | `conversation.service.spec.ts › EXPIRATION WITHOUT TAKEOVER` | PASS |
| A3 | Takeover mints a new fence; old worker's delayed heartbeat is rejected | LOCAL | Old fence fails all CAS; new owner proceeds | Verified | `… EXPIRATION WITH TAKEOVER`, `… DELAYED HEARTBEAT` | PASS |
| A4 | Draft creation re-verifies the fence inside its transaction | LOCAL | Stale worker cannot create a business draft | `createDraft` fence check inside `$transaction`; wired in all 8 write-tool services (11 draft sites) | `agent-task.service.ts:60-77` | PASS |
| A5 | Outbound SENDING before external call; abandoned SENDING → DELIVERY_UNKNOWN | LOCAL | No blind resend; CAS protects double-workers | `conversation.processor.ts` SENDING claim + crash-handling; sweeper reconciles after 10 min | processor spec: SENDING/DELIVERY_UNKNOWN cases; service spec `reconciles an abandoned SENDING …` | PASS |
| A6 | Webhook race: delivery callback before provider-id persist | LOCAL | Callback buffered (Redis, 10-min TTL, 500-cap fallback), applied exactly once at persist | `bufferUnmatchedDelivery` / `takePendingDelivery` / `applyBufferedDeliveryOnSend` | service spec `BUFFERS a callback whose wamid is unknown yet`, `applies the buffered callback …` | PASS |
| A7 | Meta statuses: sent (acceptance of SENDING), delivered, read, failed (incl. resolving DELIVERY_UNKNOWN on known failure) | LOCAL | Monotonic advancement, regressions ignored | `handleDeliveryStatuses` map | service spec `advances SENT → DELIVERED …`, `accepts a Meta "sent" callback …` | PASS |
| A8 | Reconciliation: confirm + reason + **evidence**, audit persisted, CAS against concurrent/repeated resends | LOCAL | Guards fire before any write; audit record retains reason+evidence | `ai-ops.service.reconcileDelivery` | ops spec ×7 (incl. CAS-loser and tenant-isolation cases) | PASS |
| A9 | Emergency allowance atomicity (INCR+EXPIRE as one Lua script) | LOCAL | No TTL-less counter key can exist | Lua script in `usage-limit.service.ts`; harness reproduces semantics | usage spec `enforces the allowance through Redis — shared state…` | PASS |
| A10 | Emergency allowance cluster-wide + fail-closed on Redis outage | LOCAL | Two instances share one window; Redis error ⇒ refuse | Redis INCR path; no per-instance fallback remains | usage spec (two-instance case; fail-closed ×3) | PASS |
| A11 | Emergency window semantics: fixed windows, expiry set once at creation, increments never extend | LOCAL | Window id in key; TTL only at first creation | Lua + windowed key `ai:emergency:{tenant}:{windowId}` | same suite | PASS |
| A12 | Recovery reconciles queued-but-undelivered outbound with stable job id; never re-enqueues SENT | LOCAL | Exactly one rebuild; SENT rows untouched | recovery queue re-enqueue logic | conversation spec ×2 | PASS |
| A13 | Full API suite green | LOCAL | 0 failures | **178 suites, 1,378 tests passed, 0 failed, 11 skipped (gated suites)** | jest run 20.4 s, 2026-12-20 | PASS |
| A14 | Typecheck / lint / production build / schema | LOCAL | 0 errors | tsc 0; eslint 0; `nest build` 0; `prisma validate` ✓ | same run | PASS |

### Local residual defects/risk register
1. **Fence tokens are random, not monotonic generations.** Reviewed per
   instruction: every durable write is either inside a fence-checking
   transaction (drafts) or immediately inside a freshly CAS-granted lease
   window (reply enqueue + PROCESSED; the only external call is bounded by
   the 15 s adapter timeout, far inside the 15-min window). Approval
   execution is intentionally outside the fence (fresh, user-authorized
   action with atomic transitions + idempotency keys). **Random tokens
   therefore suffice; no monotonic generation was added** (decision, not an
   omission). Risk accepted: a write that takes > 15 min between commit-CAS
   and its durable effect would need a generation number — none exists today.
2. **Redis failover can lose acknowledged emergency-counter writes** — the
   allowance may partially reset for the current 5-min window. Bounded
   exposure: ≤ `AI_EMERGENCY_TURN_LIMIT` (50) unmetered turns per tenant
   per window, one window at a time. Documented; not "fixed" (an honest
   statement about Redis semantics, not a code defect).
3. **Delivery buffer fallback is per-instance** when Redis is absent
   (bounded to 500 entries, 10-min TTL). Cluster-consistency of the buffer
   requires Redis; production deployments always have it.
4. **Emergency metering and buffering read env `AI_EMERGENCY_TURN_LIMIT`
   per call** rather than via ConfigService — reviewed and accepted
   (deliberately dynamic for ops; Joi-validated at boot).

## Part B — Staging gate (NOT EXECUTED — procedures and acceptance criteria)

| # | Gate item | Environment | Expected outcome | Evidence to capture | Status |
|---|---|---|---|---|---|
| B1 | Restore production-like snapshot; `prisma migrate deploy` (20261220/21/22/23/24/25/26) | STAGING-GATE Postgres | All 7 pending migrations apply; integrity queries in runbook §1 return 0 violations | `prisma migrate status`, psql outputs, timing | ⏳ not executed |
| B2 | 100+ concurrent inbound turns, one tenant, real Postgres | STAGING-GATE | Exactly `dailyRequestLimit` admitted; unique turnIds; no duplicates | e2e test log + `ai_usage_logs` query | ⏳ not executed |
| B3 | Lease takeover under real DB: kill worker mid-turn, observe recovery | STAGING-GATE | Recovery completes turn once; old worker fenced out | App logs (fence-lost line), single reply in WhatsApp | ⏳ not executed |
| B4 | Outbound crash injection: kill between SENDING and request; kill after request before SENT | STAGING-GATE | First → reconcilable; second → DELIVERY_UNKNOWN or buffered delivery applied | Message states in DB + Meta console cross-check | ⏳ not executed |
| B5 | Redis + Postgres outage together | STAGING-GATE | Turns refused (fail-closed), recovery resumes cleanly after restore | Logs + metric `ai_turns_total{outcome="refused_metering"}` | ⏳ not executed |
| B6 | Reconciliation permissions: wrong tenant, missing confirm/evidence, duplicate request | STAGING-GATE | All rejected; audit row only for successes | API responses + `audit_logs` query | ⏳ not executed |
| B7 | Live provider multilingual evals (AI_EVALS_LIVE=1) | STAGING-GATE | All golden cases pass incl. Tamil-script, Tanglish, ambiguous-approval cases | Jest live-tier log with per-case tool/reply assertions | ⏳ not executed |
| B8 | Real Meta webhook retries + delayed delivery callbacks | STAGING-GATE | Deduped inbound; no lost delivery updates (buffer race) | Webhook delivery logs vs `messages` table | ⏳ not executed |
| B9 | Multi-replica deploy; observe recovery/allowance/delivery metrics across replicas | STAGING-GATE | Cluster-wide allowance enforced; no duplicate recovery | Prometheus snapshots ×2 replicas | ⏳ not executed |
| B10 | Rollback rehearsal (app version + §1 script) | STAGING-GATE | App stable on previous version; DB consistent | Runbook §1 outputs | ⏳ not executed |

## Remaining risks (honest summary)

1. Everything in Part B is unexecuted as of this report; production
   readiness is NOT claimed until B1–B10 each records real evidence.
2. WhatsApp delivery is at-least-once from our side; we never blindly
   resend, but an ambiguous crash can produce duplicate delivery only via
   explicit operator reconciliation mistakes — mitigated by evidence +
   audit requirements.
3. Emergency-mode degraded turns are unmetered in `ai_usage_logs` until a
   post-recovery reconciliation pass (they're capped, not metered); a
   backfill script is a future ops nicety, not a control.
4. The delivery buffer's Redis-outage fallback is per-instance; in that
   state a minority of webhook-before-persist races could be lost (10-min
   window) — bounded and rare; cluster deployments always run Redis.
