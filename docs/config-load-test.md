# Config resolution load test (#173)

`apps/api/test/load/config-resolution.load-spec.ts` boots API nodes in-process. They share one Postgres and one Redis. The test seeds 50 companies with 10 sessions each, publishes a config version for every company, and then checks each target from issue #173.

```bash
# Needs a disposable database, like the e2e suites (DATABASE_URL set explicitly) and Redis.
npm run test:load:config -w apps/api
LOAD_DURATION_S=1800 LOAD_REPORT=/tmp/config-load.json npm run test:load:config -w apps/api   # 30-minute memory run
```

| Env | Default | Meaning |
|---|---|---|
| `LOAD_COMPANIES` / `LOAD_USERS` | 50 / 10 | Scale |
| `LOAD_RPS` | 60 | `GET /me/config` arrival rate per node, spread over every session |
| `LOAD_DURATION_S` | 30 | Length of the sustained run |
| `LOAD_REPORT` | — | Writes the JSON report to this path (it is always printed too) |

## How load is applied

`GET /me/config` is driven **open-loop**. Requests arrive at a fixed rate, round-robin over all 500 sessions, the way page loads arrive. Latency is measured at that rate.

A closed loop of 500 requests in flight at once on one process measures only that process's queue. So per-node capacity is reported separately, as a closed loop with 10 requests in flight. Use it to size how many nodes a given traffic level needs.

## Results (2026-11-06)

Local sandbox: 4 vCPU, with Postgres 16, Redis and the API all on one host. Two API nodes share them. The load generator runs in the same process as the nodes.

| Target | Result | |
|---|---|---|
| Server-side resolution, warm in-process cache: p99 < 5 ms | p99 **0.07 ms** (1,000 resolves) | ✅ |
| `GET /me/config`, 50 companies × 10 sessions: p95 < 50 ms | p95 **16 ms**, p99 23 ms at 60 req/s | ✅ |
| Cold path (cache miss → Postgres): p95 < 200 ms | First request per company on a fresh node: p95 **23 ms** | ✅ |
| Cold stampede, 500 concurrent resolves on empty caches | p95 **151 ms**; **50** loads of the latest version for 50 companies (single-flight) | ✅ |
| Redis down (serves from Postgres) | p95 **6 ms**, correct config | ✅ |
| Admin publish of 30 module drafts: < 2 s | **56 ms**, under load | ✅ |
| Publish → visible on another node: < 5 s | **2.0 s** | ✅ |
| No memory growth over a sustained run | 30 s: +0.7 MB heap after GC. 30-minute run: see below | ✅ |
| Capacity of one node (reported, not a target) | **~130 req/s** with 10 in flight, p95 98 ms | — |

### 30-minute run

`LOAD_DURATION_S=1800`: all 7 checks passed.

- **Sustained run:** 102,201 requests at 60 req/s. p50 10.3 ms, p95 **15.0 ms**, p99 20.9 ms, max 150 ms.
- **Heap after GC:** 324 MB at the start and 314 MB at the end, a **−10 MB** change, so no growth.
- **The other checks in the same run:**
  - steady p95 15 ms
  - cold first request p95 22 ms
  - cold stampede p95 121 ms (50 loads of the latest version)
  - Redis down p95 5 ms
  - publish of 30 modules in 21 ms, visible on the other node in 2.0 s
  - capacity 140 req/s per node

Sessions sign in again every 5 minutes during long runs, because access tokens expire.

## Findings

- **Cross-node visibility.** The "latest version" pointer was trusted for 5 s on each node, which made the 5 s target worst-case marginal. A reader racing a publish could also re-seed Redis with the old version for another TTL. The TTL is now 2 s (`LATEST_TTL_SECONDS`), which bounds visibility to about 4 s. The cost is one Redis GET per company per node every 2 s.
- **Where a request's time goes.** About 10 ms per authenticated request on this host, nearly all of it CPU:
  - Prisma's query compiler and driver, on about 3.7 transactions per request
  - the JWT strategy's user, store and permission lookups

  Config resolution itself is about 0.03 ms. Throughput scales with nodes, not with concurrency inside one node.
