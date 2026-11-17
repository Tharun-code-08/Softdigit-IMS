import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

/**
 * Apps plan S9 (decision D4): an accountant bills with billing:write, without
 * shop:write; warehouse staff still cannot. E-way bills are eway_bill:write.
 */
describe('billing:write for accountants (e2e)', () => {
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
        data: { name: `${role} ${tag}`, email: `bw-${tag}-${Date.now()}@e2e.local`, passwordHash: await bcrypt.hash(PASSWORD, 4), roleId: row.id, shopId: ctx.shopId, isActive: true },
      });
    });
    return { user, api: authed(app, (await login(app, user.email, PASSWORD)).accessToken) };
  }

  it('lets an accountant create an invoice, receipt, bill and supplier payment; warehouse staff get 403', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const today = todayDateString();
    const { accounts } = await activateBooks(app, ctx);
    const accountant = await addUser(ctx, RoleName.ACCOUNTANT, 'acct');
    const staff = await addUser(ctx, RoleName.WAREHOUSE_STAFF, 'staff');

    // The accountant role holds billing:write and not shop:write.
    const perms = await TenantContext.runWithSystemAccess(() => prisma.role.findFirstOrThrow({ where: { name: RoleName.ACCOUNTANT } }));
    expect(perms.permissions).toEqual(expect.arrayContaining(['billing:write', 'eway_bill:write']));
    expect(perms.permissions).not.toContain('shop:write');

    const invoice = ok<{ id: string }>(await accountant.api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, totalValue: 500, invoiceDate: today, dueDate: today }));
    ok(await accountant.api.post('/api/v1/payments').send({ invoiceId: invoice.id, amount: 200, method: 'NEFT' }));
    const bill = ok<{ id: string }>(
      await accountant.api.post('/api/v1/supplier-bills').send({
        supplierId: ctx.supplierId,
        shopId: ctx.shopId,
        billDate: today,
        supplierInvoiceNumber: uniqueCode('BW'),
        items: [{ description: 'Shop rent', accountId: accounts.office_rent, quantity: 1, unitCost: 1000, gstRate: 0 }],
      }),
    );
    ok(await accountant.api.post('/api/v1/supplier-payments').send({ supplierBillId: bill.id, amount: 400, paymentDate: today, method: 'BANK' }));

    // Warehouse staff have neither shop:write nor billing:write.
    expect((await staff.api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, totalValue: 100, invoiceDate: today })).status).toBe(403);
    expect((await staff.api.post('/api/v1/payments').send({ invoiceId: invoice.id, amount: 10, method: 'NEFT' })).status).toBe(403);
    expect((await staff.api.post('/api/v1/supplier-payments').send({ supplierBillId: bill.id, amount: 10, paymentDate: today, method: 'BANK' })).status).toBe(403);
    expect((await staff.api.post(`/api/v1/invoices/${invoice.id}/void`).send({ reason: 'x' })).status).toBe(403);
  });
});
