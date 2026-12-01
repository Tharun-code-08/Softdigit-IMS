import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type SoLine = { cgstRate: string; sgstRate: string; igstRate: string; taxAmount: string; lineValue: string; unitPrice: string };
type So = { id: string; status: string; totalValue: string; taxAmount: string; subtotalBeforeTax: string; gstSupplyType: string; pricesIncludeTax: boolean; items: SoLine[] };

/**
 * A quotation carries no GST; the sales order made from it does, worked out as a new order would (the product's
 * rate for the customer's place of supply, on the company's pricing basis), with the quoted prices kept. The
 * order's invoice is taxed at the order's rates. Before this, a converted order had no GST and neither did its
 * invoice. The quotation and the order are in the audit log.
 */
describe('Quotation to sales order: GST (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(300_000);
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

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

  async function convert(pricesIncludeTax: boolean) {
    const ctx = await seedWorkflowMasterData(app, { pricesIncludeTax });
    const api = authed(app, ctx.token);
    await asSystem(() => prisma.product.update({ where: { id: ctx.productId }, data: { gstRate: 18, hsnCode: null } }));
    const quote = ok<{ id: string; quoteNumber: string; totalValue: string }>(
      await api.post('/api/v1/sales-quotations').send({ customerId: ctx.customerId, items: [{ productId: ctx.productId, quantity: 2, unitPrice: 100 }] }),
    );
    expect(quote.totalValue).toBe('200');
    await asSystem(() => prisma.salesQuotationHeader.update({ where: { id: quote.id }, data: { status: 'SENT' } }));
    const converted = ok<{ salesOrderId: string }>(await api.post(`/api/v1/sales-quotations/${quote.id}/convert-to-sales-order`));
    const order = ok<So>(await api.get(`/api/v1/sales-orders/${converted.salesOrderId}`));
    return { ctx, api, quote, order };
  }

  it('taxes the order at the product’s GST on top of the quoted price, and its invoice too', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx, api, quote, order } = await convert(false);
    expect(order).toMatchObject({ pricesIncludeTax: false, gstSupplyType: 'INTRA_STATE', subtotalBeforeTax: '200', taxAmount: '36', totalValue: '236' });
    expect(order.items[0]).toMatchObject({ unitPrice: '100', cgstRate: '9', sgstRate: '9', igstRate: '0', taxAmount: '36', lineValue: '236' });

    ok(await api.post(`/api/v1/sales-orders/${order.id}/confirm`));
    const invoice = ok<{ totalValue: string; items: { gstRate: string; taxableValue: string }[] }>(
      await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, salesOrderId: order.id }),
    );
    expect(invoice.totalValue).toBe('236');
    expect(invoice.items[0]).toMatchObject({ gstRate: '18', taxableValue: '200' });

    const audited = await asSystem(() =>
      prisma.auditLog.findMany({ where: { companyId: ctx.companyId, entityId: { in: [quote.id, order.id] }, action: 'CREATE' }, select: { entityType: true } }),
    );
    expect(audited.map((a) => a.entityType).sort()).toEqual(['SALES_ORDER', 'SALES_QUOTATION']);
  });

  it('keeps the quoted total when prices include GST (MRP), working the tax back out of it', async () => {
    if (!E2E_DB_ENABLED) return;
    const { order } = await convert(true);
    expect(order).toMatchObject({ pricesIncludeTax: true, subtotalBeforeTax: '169.49', taxAmount: '30.51', totalValue: '200' });
    expect(order.items[0]).toMatchObject({ cgstRate: '9', sgstRate: '9', lineValue: '200' });
  });
});
