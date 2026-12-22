import type { INestApplication } from '@nestjs/common';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

/**
 * Every authenticated request is recorded against its company before it runs. Requests that arrive together must all
 * be recorded and served: recording one is never a reason to refuse another.
 */
describe('Requests arriving together are all admitted (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(120_000);
  const BURST = 40;
  const sys = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const burst = async (ctx: WorkflowContext) => {
    const responses = await Promise.all(Array.from({ length: BURST }, () => authed(app, ctx.token).get('/api/v1/shops')));
    return responses.map((r) => r.status);
  };
  const limitTo = (companyId: string, limit: number) =>
    sys(() =>
      prisma.companySetting.create({
        data: { companyId, key: 'tenant-quota-overrides-v1', value: JSON.stringify({ api_requests: { limit, period: 'month', mode: 'hard' } }) },
      }),
    );
  const budgetOf = (companyId: string) => sys(() => prisma.tenantQuotaBudget.findFirstOrThrow({ where: { companyId, resource: 'api_requests' } }));
  const recorded = (companyId: string) => sys(() => prisma.tenantUsageEvent.count({ where: { companyId, category: 'api', metric: 'requests' } }));

  it('serves every request of a burst and records each once', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    for (let round = 0; round < 3; round++) {
      const before = await recorded(ctx.companyId);
      expect(await burst(ctx)).toEqual(Array<number>(BURST).fill(200));
      expect((await recorded(ctx.companyId)) - before).toBe(BURST);
    }
  });

  it('counts every request of a burst against a request quota', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    await limitTo(ctx.companyId, 100000);
    expect(await burst(ctx)).toEqual(Array<number>(BURST).fill(200));
    const budget = await budgetOf(ctx.companyId);
    expect([budget.committed, budget.reserved]).toEqual([BigInt(BURST), 0n]);
  });

  it('lets exactly the quota through when a burst is larger than it', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    await limitTo(ctx.companyId, 10);
    const responses = await Promise.all(Array.from({ length: BURST }, () => authed(app, ctx.token).get('/api/v1/shops')));

    expect(responses.filter((r) => r.status === 200)).toHaveLength(10);
    const refused = responses.filter((r) => r.status !== 200);
    // The quota's own refusal, not the per-address rate limit, which is also a 429.
    expect(refused.map((r) => [r.status, JSON.stringify(r.body).includes('TENANT_QUOTA_EXCEEDED')])).toEqual(Array(BURST - 10).fill([429, true]));
    const budget = await budgetOf(ctx.companyId);
    expect([budget.committed, budget.reserved]).toEqual([10n, 0n]);
    // Each refusal is still on the company's audit trail.
    expect(await sys(() => prisma.auditLog.count({ where: { companyId: ctx.companyId, entityType: 'TENANT_QUOTA_DENIED' } }))).toBe(BURST - 10);
  });
});
