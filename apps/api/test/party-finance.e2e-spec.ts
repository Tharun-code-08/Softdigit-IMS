import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

/**
 * Apps plan S13: a customer's finance panel, and a credit limit only a credit
 * controller (accounting:approve) may set.
 */
describe('party finance panel and credit limit (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(240_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };

  const PASSWORD = 'E2eUser@123';
  async function addUser(ctx: WorkflowContext, role: RoleName, tag: string) {
    const user = await TenantContext.runWithSystemAccess(async () => {
      const row = await prisma.role.findFirstOrThrow({ where: { name: role } });
      return prisma.user.create({
        data: { name: `${role} ${tag}`, email: `pf-${tag}-${Date.now()}@e2e.local`, passwordHash: await bcrypt.hash(PASSWORD, 4), roleId: row.id, shopId: ctx.shopId, isActive: true },
      });
    });
    return authed(app, (await login(app, user.email, PASSWORD)).accessToken);
  }

  it('shows open money and lets only a credit controller set the limit', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const owner = authed(app, ctx.token);
    const today = todayDateString();
    ok(await owner.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, totalValue: 400, invoiceDate: today, dueDate: today }));

    const accountant = await addUser(ctx, RoleName.ACCOUNTANT, 'acct');
    const sales = await addUser(ctx, RoleName.SALES, 'sales');

    expect((await sales.put(`/api/v1/customers/${ctx.customerId}/credit-limit`).send({ creditLimit: 1000 })).status).toBe(403);
    expect(ok<{ creditLimit: string }>(await accountant.put(`/api/v1/customers/${ctx.customerId}/credit-limit`).send({ creditLimit: 1000 })).creditLimit).toBe('1000.00');

    const panel = ok<{ open: { open: string } | null; creditLimit: string; creditAvailable: string | null; documents: { number: string }[] }>(await accountant.get(`/api/v1/finance/customers/${ctx.customerId}`));
    expect(panel.creditLimit).toBe('1000.00');
    // What is left under the limit is the limit less what is open.
    expect(panel.open).not.toBeNull();
    expect(Number(panel.creditAvailable)).toBeCloseTo(1000 - Number(panel.open!.open), 2);

    const audited = await TenantContext.runWithSystemAccess(() => prisma.auditLog.findFirst({ where: { entityType: 'CUSTOMER_CREDIT_LIMIT', entityId: ctx.customerId } }));
    expect(audited).not.toBeNull();

    // Removing the limit.
    expect(ok<{ creditLimit: string | null }>(await accountant.put(`/api/v1/customers/${ctx.customerId}/credit-limit`).send({ creditLimit: null })).creditLimit).toBeNull();

    // A supplier's panel.
    const supplierPanel = ok<{ partyName: string; creditLimit: null }>(await accountant.get(`/api/v1/finance/suppliers/${ctx.supplierId}`));
    expect(supplierPanel.creditLimit).toBeNull();
  });
});
