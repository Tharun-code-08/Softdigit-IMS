import type { INestApplication } from '@nestjs/common';
import { writeFileSync } from 'fs';
import type { AddressInfo } from 'net';
import { performance } from 'perf_hooks';
import { REDIS_CLIENT } from '../../src/common/cache/redis.provider';
import { ConfigPublishService } from '../../src/common/config/config-publish.service';
import { ConfigResolverService, snapshotCacheKey } from '../../src/common/config/config-resolver.service';
import { latestVersionCacheKey } from '../../src/common/config/config-snapshot';
import { MODULE_KEYS } from '../../src/common/config/module-registry';
import { MetricsService } from '../../src/common/observability/metrics.service';
import { TenantContext } from '../../src/common/tenant/tenant-context';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from '../helpers/e2e-bootstrap';
import { login } from '../helpers/e2e-http';
import { seedWorkflowMasterData, WORKFLOW_OWNER_PASSWORD, type WorkflowContext } from '../helpers/workflow-fixture';

/**
 * Config-resolution load test (#173). Boots API nodes in-process against the
 * same Postgres and Redis, with 50 companies × 10 sessions, and checks the
 * targets below. Run with `npm run test:load:config -w apps/api`.
 *
 * GET /me/config is driven open-loop: requests arrive at LOAD_RPS spread over
 * every session, as page loads would, and latency is measured at that rate. A
 * closed loop of 500 simultaneous requests on one process measures only its
 * queue, so the per-node capacity is reported separately instead.
 *
 * Env: LOAD_COMPANIES, LOAD_USERS (scale), LOAD_RPS (arrival rate per node,
 * default 60), LOAD_DURATION_S (sustained run, default 30; 1800 for the
 * 30-minute memory check), LOAD_REPORT (path for the JSON report).
 */
const COMPANIES = Number(process.env.LOAD_COMPANIES ?? 50);
const USERS = Number(process.env.LOAD_USERS ?? 10);
const RPS = Number(process.env.LOAD_RPS ?? 60);
const DURATION_S = Number(process.env.LOAD_DURATION_S ?? 30);
const TARGETS = {
  warmResolveP99Ms: 5,
  meConfigP95Ms: 50,
  coldP95Ms: 200,
  publishVisibleMs: 5000,
  publish30ModulesMs: 2000,
  // Heap growth tolerated across the sustained run, after GC where available.
  heapGrowthMb: 64,
};

const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? Number(s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)].toFixed(2)) : NaN;
};
const summary = (xs: number[]) => ({ n: xs.length, p50: pct(xs, 50), p95: pct(xs, 95), p99: pct(xs, 99), max: pct(xs, 100) });
const asCompany = <T>(companyId: string, fn: () => Promise<T>) =>
  TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, fn);

describe('Config resolution under load (#173)', () => {
  let nodeA: INestApplication;
  let nodeB: INestApplication;
  let prisma: PrismaService;
  const tenants: WorkflowContext[] = [];
  const report: Record<string, unknown> = { companies: COMPANIES, usersPerCompany: USERS, rps: RPS, durationS: DURATION_S, targets: TARGETS };
  jest.setTimeout(Math.max(600_000, (DURATION_S + 600) * 1000));

  const base = (app: INestApplication) => `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api/v1`;
  /** One timed GET /me/config; returns [ms, etag]. */
  const getConfig = async (app: INestApplication, token: string, etag?: string): Promise<[number, string]> => {
    const t = performance.now();
    const res = await fetch(`${base(app)}/me/config`, { headers: { authorization: `Bearer ${token}`, ...(etag ? { 'if-none-match': etag } : {}) } });
    await res.arrayBuffer();
    const ms = performance.now() - t;
    if (res.status !== 200 && res.status !== 304) throw new Error(`GET /me/config → ${res.status}`);
    return [ms, res.headers.get('etag') ?? ''];
  };
  /**
   * Open-loop load: requests arrive every 1/RPS seconds, round-robin over every
   * company's USERS sessions, for `seconds` (or until `until()` is true).
   */
  const openLoop = async (app: INestApplication, seconds: number, until: () => boolean = () => false) => {
    const sessions = tenants.flatMap((t) => Array.from({ length: USERS }, () => t.token));
    const times: number[] = [];
    const inFlight: Promise<void>[] = [];
    const start = performance.now();
    for (let i = 0; performance.now() - start < seconds * 1000 && !until(); i += 1) {
      const due = start + (i * 1000) / RPS;
      const wait = due - performance.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      inFlight.push(getConfig(app, sessions[i % sessions.length]).then(([ms]) => void times.push(ms)));
    }
    await Promise.all(inFlight);
    return times;
  };
  const publishModules = async (companyId: string, moduleKeys: readonly string[], enabled: boolean | null) => {
    const publisher = nodeA.get(ConfigPublishService);
    await prisma.tenantModuleConfig.deleteMany({ where: { companyId } });
    await prisma.tenantModuleConfig.createMany({ data: moduleKeys.map((moduleKey) => ({ companyId, shopId: null, moduleKey, enabled, config: {} })) });
    const active = await publisher.activeVersion(companyId);
    const t = performance.now();
    await publisher.publish({ companyId, expectedBaseVersion: active?.version ?? 0, actorId: tenants[0].user.id, note: 'load test' });
    return performance.now() - t;
  };

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    nodeA = await createE2eApp();
    nodeB = await createE2eApp();
    prisma = nodeA.get(PrismaService);
    for (let i = 0; i < COMPANIES; i += 1) tenants.push(await seedWorkflowMasterData(nodeA));
    // Every company has a published version, so resolution reads a real snapshot.
    for (const t of tenants) await publishModules(t.companyId, ['contracts'], true);
  });

  afterAll(async () => {
    if (process.env.LOAD_REPORT) writeFileSync(process.env.LOAD_REPORT, JSON.stringify(report, null, 2));
    console.log(`config-resolution load report\n${JSON.stringify(report, null, 2)}`);
    await nodeA?.close();
    await nodeB?.close();
  });

  it('resolves server-side from the warm in-process cache in p99 < 5ms', async () => {
    if (!E2E_DB_ENABLED) return;
    const resolver = nodeA.get(ConfigResolverService);
    for (const t of tenants) await asCompany(t.companyId, () => resolver.resolve({ shopId: t.shopId }));
    const times: number[] = [];
    for (let r = 0; r < 20; r += 1) {
      for (const t of tenants) {
        const s = performance.now();
        await asCompany(t.companyId, () => resolver.resolve({ shopId: t.shopId }));
        times.push(performance.now() - s);
      }
    }
    report.warmResolve = summary(times);
    expect(pct(times, 99)).toBeLessThan(TARGETS.warmResolveP99Ms);
  });

  it(`serves GET /me/config for ${COMPANIES} companies × ${USERS} sessions at ${RPS} req/s in p95 < 50ms`, async () => {
    if (!E2E_DB_ENABLED) return;
    await openLoop(nodeA, 3); // warm up
    const times = await openLoop(nodeA, 15);
    report.meConfigSteady = summary(times);
    expect(pct(times, 95)).toBeLessThan(TARGETS.meConfigP95Ms);
  });

  it('reports what one node sustains (closed loop, 10 in flight)', async () => {
    if (!E2E_DB_ENABLED) return;
    const sessions = tenants.map((t) => t.token);
    const times: number[] = [];
    const start = performance.now();
    let next = 0;
    await Promise.all(
      Array.from({ length: 10 }, async () => {
        while (next < 1000) {
          const token = sessions[next++ % sessions.length];
          times.push((await getConfig(nodeA, token))[0]);
        }
      }),
    );
    const seconds = (performance.now() - start) / 1000;
    report.capacityPerNode = { requests: times.length, reqPerSec: Number((times.length / seconds).toFixed(1)), latency: summary(times) };
  });

  it('cold start (stampede on empty caches) stays under p95 < 200ms', async () => {
    if (!E2E_DB_ENABLED) return;
    const redis = nodeA.get<{ del: (...keys: string[]) => Promise<number> }>(REDIS_CLIENT);
    const publisher = nodeA.get(ConfigPublishService);
    const keys: string[] = [];
    for (const t of tenants) {
      const v = (await publisher.activeVersion(t.companyId))?.version ?? 0;
      keys.push(latestVersionCacheKey(t.companyId), snapshotCacheKey(t.companyId, v));
    }
    await redis.del(...keys);
    // A node that has never served these companies: each company's first request
    // misses the in-process cache and Redis and loads from Postgres.
    const cold = await createE2eApp();
    try {
      const first: number[] = [];
      for (const t of tenants) first.push((await getConfig(cold, t.token))[0]);
      report.meConfigColdFirstRequest = summary(first);
      expect(pct(first, 95)).toBeLessThan(TARGETS.coldP95Ms);
    } finally {
      await cold.close();
    }
    // Stampede: every company's sessions resolve at once on empty caches; one load per key.
    await redis.del(...keys);
    const loads = { count: 0 };
    const findFirst = prisma.configVersion.findFirst.bind(prisma.configVersion);
    const counted = new Proxy(prisma, {
      get: (target, prop) =>
        prop === 'configVersion'
          ? new Proxy(target.configVersion, { get: (cv, p) => (p === 'findFirst' ? (...args: Parameters<typeof findFirst>) => (loads.count++, findFirst(...args)) : Reflect.get(cv, p)) })
          : Reflect.get(target, prop),
    });
    const stampedeResolver = new ConfigResolverService(counted as PrismaService, nodeA.get(REDIS_CLIENT), new MetricsService());
    const times: number[] = [];
    await Promise.all(
      tenants.flatMap((t) =>
        Array.from({ length: USERS }, async () => {
          const s = performance.now();
          await asCompany(t.companyId, () => stampedeResolver.resolve({ shopId: t.shopId }));
          times.push(performance.now() - s);
        }),
      ),
    );
    report.coldStampedeResolve = { ...summary(times), latestVersionLoads: loads.count };
    expect(loads.count).toBe(tenants.length);
    expect(pct(times, 95)).toBeLessThan(TARGETS.coldP95Ms);
  });

  it('serves from Postgres when Redis is down', async () => {
    if (!E2E_DB_ENABLED) return;
    const down = { get: async () => { throw new Error('redis down'); }, set: async () => { throw new Error('redis down'); }, del: async () => { throw new Error('redis down'); } };
    const resolver = new ConfigResolverService(prisma, down as never, new MetricsService());
    const times: number[] = [];
    for (const t of tenants) {
      const s = performance.now();
      const resolved = await asCompany(t.companyId, () => resolver.resolve({ shopId: t.shopId }));
      times.push(performance.now() - s);
      expect(resolved.modules.contracts.enabled).toBe(true);
    }
    report.redisDownColdResolve = summary(times);
    expect(pct(times, 95)).toBeLessThan(TARGETS.coldP95Ms);
  });

  it('publishes 30 module drafts in < 2s under load, visible on another node within 5s', async () => {
    if (!E2E_DB_ENABLED) return;
    const target = tenants[0];
    const [, before] = await getConfig(nodeB, target.token);
    let loading = true;
    const background = openLoop(nodeA, 30, () => !loading);
    // Every registry module plus one shop override: 30 drafts.
    const keys = [...MODULE_KEYS].slice(0, 29);
    await prisma.tenantModuleConfig.deleteMany({ where: { companyId: target.companyId } });
    await prisma.tenantModuleConfig.createMany({
      data: [
        ...keys.map((moduleKey) => ({ companyId: target.companyId, shopId: null, moduleKey, enabled: null, config: {} })),
        { companyId: target.companyId, shopId: target.shopId, moduleKey: 'contracts', enabled: false, config: {} },
      ],
    });
    const publisher = nodeA.get(ConfigPublishService);
    const active = await publisher.activeVersion(target.companyId);
    const t0 = performance.now();
    await publisher.publish({ companyId: target.companyId, expectedBaseVersion: active?.version ?? 0, actorId: target.user.id, note: '30 modules' });
    const publishMs = performance.now() - t0;
    let visibleMs = NaN;
    while (performance.now() - t0 < 15_000) {
      const [, etag] = await getConfig(nodeB, target.token);
      if (etag !== before) {
        visibleMs = performance.now() - t0;
        break;
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    loading = false;
    report.publishUnderLoad = { drafts: keys.length + 1, publishMs: Number(publishMs.toFixed(1)), visibleOnOtherNodeMs: Number(visibleMs.toFixed(1)), backgroundMeConfig: summary(await background) };
    expect(publishMs).toBeLessThan(TARGETS.publish30ModulesMs);
    expect(visibleMs).toBeLessThan(TARGETS.publishVisibleMs);
  });

  it(`holds latency and heap steady over a sustained ${DURATION_S}s run`, async () => {
    if (!E2E_DB_ENABLED) return;
    const gc = (globalThis as { gc?: () => void }).gc;
    const heap = () => {
      gc?.();
      return process.memoryUsage().heapUsed / 1024 / 1024;
    };
    const samples: number[] = [];
    const times: number[] = [];
    const end = performance.now() + DURATION_S * 1000;
    let lastSample = 0;
    let lastLogin = performance.now();
    while (performance.now() < end) {
      // Access tokens are short-lived: sessions sign in again on a long run.
      if (performance.now() - lastLogin > 5 * 60_000) {
        for (const t of tenants) t.token = (await login(nodeA, t.user.email, WORKFLOW_OWNER_PASSWORD)).accessToken;
        lastLogin = performance.now();
      }
      times.push(...(await openLoop(nodeA, Math.min(5, (end - performance.now()) / 1000))));
      if (performance.now() - lastSample > 1000) {
        samples.push(heap());
        lastSample = performance.now();
      }
    }
    const third = Math.max(1, Math.floor(samples.length / 3));
    const avg = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
    const growth = avg(samples.slice(-third)) - avg(samples.slice(0, third));
    report.sustained = { requests: times.length, latency: summary(times), heapMb: { start: Number(avg(samples.slice(0, third)).toFixed(1)), end: Number(avg(samples.slice(-third)).toFixed(1)), growth: Number(growth.toFixed(1)), gcExposed: Boolean(gc) } };
    expect(pct(times, 95)).toBeLessThan(TARGETS.meConfigP95Ms);
    expect(growth).toBeLessThan(TARGETS.heapGrowthMb);
  }, (DURATION_S + 120) * 1000);
});
