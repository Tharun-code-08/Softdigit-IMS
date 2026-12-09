import type { INestApplication } from '@nestjs/common';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { applyDuePlanSwitches } from '../src/modules/subscription-lifecycle/plan-switch';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

/** A plan paid for in advance starts on its date, once, and a workspace with nothing scheduled is untouched. */
describe('Scheduled plan switch (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(120_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const system = <T>(work: () => Promise<T>) => TenantContext.runWithSystemAccess(work);

  it('switches a due workspace to its pending plan and clears the schedule, leaving the others alone', async () => {
    if (!E2E_DB_ENABLED) return;
    const due = await seedWorkflowMasterData(app);
    const later = await seedWorkflowMasterData(app);
    const none = await seedWorkflowMasterData(app);
    const now = new Date('2027-06-01T00:00:00Z');
    const base = { subscriptionPlan: 'PLUS' as const, billingCycle: 'YEARLY' as const, subscriptionStatus: 'ACTIVE' as const, subscriptionEndsAt: new Date('2028-06-01T00:00:00Z') };
    await system(async () => {
      await prisma.company.update({ where: { id: due.companyId }, data: { ...base, pendingPlan: 'PRO', pendingBillingCycle: 'YEARLY', planSwitchAt: new Date('2027-05-31T00:00:00Z') } });
      await prisma.company.update({ where: { id: later.companyId }, data: { ...base, pendingPlan: 'PRO', pendingBillingCycle: 'YEARLY', planSwitchAt: new Date('2027-07-01T00:00:00Z') } });
      await prisma.company.update({ where: { id: none.companyId }, data: base });
    });

    const switched = await system(() => applyDuePlanSwitches(prisma, now));
    expect(switched).toContain(due.companyId);
    expect(switched).not.toContain(later.companyId);
    expect(switched).not.toContain(none.companyId);

    const rows = await system(() =>
      prisma.company.findMany({ where: { id: { in: [due.companyId, later.companyId, none.companyId] } }, select: { id: true, subscriptionPlan: true, subscriptionEndsAt: true, pendingPlan: true, planSwitchAt: true } }),
    );
    const byId = new Map(rows.map((r) => [r.id, r]));
    expect(byId.get(due.companyId)).toMatchObject({ subscriptionPlan: 'PRO', pendingPlan: null, planSwitchAt: null, subscriptionEndsAt: base.subscriptionEndsAt });
    expect(byId.get(later.companyId)).toMatchObject({ subscriptionPlan: 'PLUS', pendingPlan: 'PRO' });
    expect(byId.get(none.companyId)).toMatchObject({ subscriptionPlan: 'PLUS', pendingPlan: null });

    // Running it again switches nothing: the schedule is gone.
    expect(await system(() => applyDuePlanSwitches(prisma, now))).not.toContain(due.companyId);
  });
});
