import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { BUSINESS_TEMPLATE_KEY, GUEST_HOUSE_TEMPLATE } from '../src/common/business-template';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

/** The Guest house template keeps four decimals of quantities and rates; the database rounds every other company as before. */
describe('Four decimals (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(300_000);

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
  const asCompany = <T>(ctx: WorkflowContext, fn: () => Promise<T>) => TenantContext.run({ companyId: ctx.companyId, inRLSTx: false, systemAccess: false }, async () => await fn());

  /** Receives 10.1234 at 4.6561 and reads back the line, the stock ledger and the stock on hand. */
  async function receive(ctx: WorkflowContext) {
    const api = authed(app, ctx.token);
    const line = grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity: 10.1234, purchaseRate: 4.6561, uom: 'PCS' });
    const gr = ok<{ id: string }>(await api.post('/api/v1/goods-receipts').send({ grDate: todayDateString(), shopId: ctx.shopId, supplierName: 'Supplier', items: [line] }));
    ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`));
    return asCompany(ctx, async () => {
      const item = await prisma.goodsReceiptItem.findFirstOrThrow({ where: { grHeaderId: gr.id } });
      const ledger = await prisma.stockLedger.findFirstOrThrow({ where: { shopId: ctx.shopId, productId: ctx.productId, transactionType: 'GOODS_RECEIPT' } });
      const stock = await prisma.stockSummary.findUniqueOrThrow({ where: { shopId_productId: { shopId: ctx.shopId, productId: ctx.productId } } });
      return [item.quantity, item.purchaseRate, ledger.inQty, ledger.balanceQty, stock.currentStock].map(String);
    });
  }

  it('keeps four decimals for a guest house', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    await asCompany(ctx, () => prisma.companySetting.create({ data: { companyId: ctx.companyId, key: BUSINESS_TEMPLATE_KEY, value: GUEST_HOUSE_TEMPLATE } }));
    expect(await receive(ctx)).toEqual(['10.1234', '4.6561', '10.1234', '10.1234', '10.1234']);
  });

  it('rounds to three and two for every other company', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    expect(await receive(ctx)).toEqual(['10.123', '4.66', '10.123', '10.123', '10.123']);
  });
});
