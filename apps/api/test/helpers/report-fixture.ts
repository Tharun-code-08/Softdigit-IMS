import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../../src/common/tenant/tenant-context';
import { PrismaService } from '../../src/prisma/prisma.service';
import { authed, grLineItem, todayDateString, uniqueCode, unwrap } from './e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './workflow-fixture';

/**
 * Shared data for the report suites (test/reports-*.e2e-spec.ts). Everything goes through the real API
 * (goods receipt → post, POS sale), so a report that reads the wrong table or drops rows shows up as a
 * wrong figure, not just a wrong shape.
 *
 * The main company ends up with:
 * - Widget A: 20 received at 50, 3 sold at 19.99 → 17 on hand, worth 850. Minimum level 5.
 * - Slow B: 4 received at 25 → 4 on hand, worth 100. Minimum level 10, so it is low on stock.
 * - One POS sale of 3 × Widget A (59.97, no GST), paid in cash.
 * - Two purchase orders dated today: 500 (confirmed) and 300 (draft).
 * - One goods receipt per product (2 in all), from "Report Supplier".
 */
export type ReportCompany = WorkflowContext & {
  api: ReturnType<typeof authed>;
  productA: { id: string; code: string; description: string };
  productB: { id: string; code: string; description: string };
};

export const EXPECTED = {
  widgetA: { received: 20, rate: 50, sold: 3, onHand: 17, value: 850, minStock: 5, sellingPrice: 19.99 },
  slowB: { received: 4, rate: 25, onHand: 4, value: 100, minStock: 10 },
  stockValue: 950,
  sale: { quantity: 3, total: 59.97 },
  purchaseOrders: { count: 2, totalValue: 800, confirmed: 1, draft: 1 },
  goodsReceipts: 2,
} as const;

/** Throws with the response body, so a failing setup step says why. */
export function ok<T>(res: Response, status?: number): T {
  if (res.status >= 300 || (status !== undefined && res.status !== status)) {
    throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
  }
  return unwrap<T>(res.body);
}

export const asSystem = <T>(fn: () => Promise<T>): Promise<T> => TenantContext.runWithSystemAccess(fn);

/**
 * Today by the database's clock, as YYYY-MM-DD. The aging reports measure an invoice's age in SQL (`NOW() - invoice_date`) and the app's
 * connections run in UTC, so a test that seeds invoice dates and then expects an exact age ("overdue by 10 days") has to count from this
 * date, not from the business date (`todayDateString()`, India's calendar): between 00:00 and 05:30 IST the two differ by a day and every
 * age comes out one short.
 */
export async function databaseToday(app: INestApplication): Promise<string> {
  const [row] = await asSystem(() => app.get(PrismaService).$queryRaw<{ today: string }[]>`SELECT to_char(CURRENT_DATE, 'YYYY-MM-DD') AS today`);
  return row.today;
}

/** Receives stock through a posted goods receipt. */
export async function receive(app: INestApplication, ctx: WorkflowContext, productId: string, quantity: number, rate: number, supplierName = 'Report Supplier'): Promise<string> {
  const api = authed(app, ctx.token);
  const gr = ok<{ id: string }>(
    await api.post('/api/v1/goods-receipts').send({
      grDate: todayDateString(),
      shopId: ctx.shopId,
      supplierName,
      items: [grLineItem({ productId, storageLocationId: ctx.storageLocationId, quantity, purchaseRate: rate })],
    }),
  );
  ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`));
  return gr.id;
}

/** Sells through the POS. The first call reports the exact total the cash payment has to match. */
export async function posSale(app: INestApplication, ctx: WorkflowContext, productId: string, quantity: number): Promise<{ id: string; total: number }> {
  const api = authed(app, ctx.token);
  const lines = [{ productId, quantity }];
  const probe = await api.post('/api/v1/pos/sales').send({ shopId: ctx.shopId, customerId: ctx.customerId, lines, payments: [{ method: 'CASH', amount: 0.01 }] });
  const total = Number(JSON.stringify(probe.body).match(/invoice total \(([\d.]+)\)/)?.[1]);
  if (!Number.isFinite(total)) throw new Error(`POS probe did not report a total: ${JSON.stringify(probe.body)}`);
  const sale = ok<{ invoice: { id: string } }>(
    await api.post('/api/v1/pos/sales').send({ shopId: ctx.shopId, customerId: ctx.customerId, lines, payments: [{ method: 'CASH', amount: total }] }),
  );
  return { id: sale.invoice.id, total };
}

/** A second product in the company's shop. */
export async function addProduct(app: INestApplication, ctx: WorkflowContext, args: { description: string; purchasePrice: number; sellingPrice: number; minStockLevel: number; category?: string }) {
  const code = uniqueCode('RPT').slice(0, 30);
  const product = ok<{ id: string }>(
    await authed(app, ctx.token).post('/api/v1/products').send({
      productCode: code,
      description: args.description,
      uom: 'PCS',
      category: args.category ?? 'e2e',
      purchasePrice: args.purchasePrice,
      sellingPrice: args.sellingPrice,
      gstRate: 0,
      plants: [{ shopId: ctx.shopId, openingStock: 0, minStockLevel: args.minStockLevel }],
    }),
    201,
  );
  return { id: product.id, code, description: args.description };
}

/** A company with no stock, sales or orders at all: every report should answer with zeros or no rows. */
export async function seedEmptyCompany(app: INestApplication): Promise<ReportCompany> {
  const ctx = await seedWorkflowMasterData(app);
  const prisma = app.get(PrismaService);
  const productA = await asSystem(() => prisma.product.findUniqueOrThrow({ where: { id: ctx.productId }, select: { id: true, productCode: true, description: true } }));
  return {
    ...ctx,
    api: authed(app, ctx.token),
    productA: { id: productA.id, code: productA.productCode, description: productA.description },
    productB: { id: productA.id, code: productA.productCode, description: productA.description },
  };
}

/** The main report company described above. */
export async function seedReportCompany(app: INestApplication): Promise<ReportCompany> {
  const ctx = await seedWorkflowMasterData(app);
  const prisma = app.get(PrismaService);
  const api = authed(app, ctx.token);

  // The fixture's own product becomes Widget A.
  const a = await asSystem(() => prisma.product.update({
    where: { id: ctx.productId },
    data: { description: `Widget A ${ctx.companyId.slice(0, 6)}`, purchasePrice: EXPECTED.widgetA.rate, sellingPrice: EXPECTED.widgetA.sellingPrice },
    select: { id: true, productCode: true, description: true },
  }));
  const productB = await addProduct(app, ctx, { description: `Slow B ${ctx.companyId.slice(0, 6)}`, purchasePrice: EXPECTED.slowB.rate, sellingPrice: 40, minStockLevel: EXPECTED.slowB.minStock });

  await receive(app, ctx, a.id, EXPECTED.widgetA.received, EXPECTED.widgetA.rate);
  await receive(app, ctx, productB.id, EXPECTED.slowB.received, EXPECTED.slowB.rate);
  const sale = await posSale(app, ctx, a.id, EXPECTED.widgetA.sold);
  if (Math.abs(sale.total - EXPECTED.sale.total) > 0.001) throw new Error(`POS total ${sale.total}, expected ${EXPECTED.sale.total}`);

  const today = new Date(`${todayDateString()}T00:00:00.000Z`);
  await asSystem(() => prisma.purchaseOrderHeader.createMany({
    data: [
      { poNumber: 'PO-RPT-1', poDate: today, shopId: ctx.shopId, supplier: 'Report Supplier', totalValue: 500, status: 'CONFIRMED' },
      { poNumber: 'PO-RPT-2', poDate: today, shopId: ctx.shopId, supplier: 'Other Supplier', totalValue: 300, status: 'DRAFT' },
    ],
  }));

  return { ...ctx, api, productA: { id: a.id, code: a.productCode, description: a.description }, productB };
}

/**
 * A second company with its own stock (7 × "Other company item" at 11), for checking that no report
 * shows one company's figures to another.
 */
export async function seedOtherCompany(app: INestApplication): Promise<ReportCompany> {
  const ctx = await seedWorkflowMasterData(app);
  const prisma = app.get(PrismaService);
  const a = await asSystem(() => prisma.product.update({
    where: { id: ctx.productId },
    data: { description: `Other company item ${ctx.companyId.slice(0, 6)}` },
    select: { id: true, productCode: true, description: true },
  }));
  await receive(app, ctx, a.id, 7, 11, 'Other Company Supplier');
  await posSale(app, ctx, a.id, 1);
  const product = { id: a.id, code: a.productCode, description: a.description };
  return { ...ctx, api: authed(app, ctx.token), productA: product, productB: product };
}

/** Moves a product's last stock movement back in time, as if it had not moved for `days` days. */
export async function ageStock(app: INestApplication, ctx: WorkflowContext, productId: string, days: number): Promise<void> {
  const prisma = app.get(PrismaService);
  const when = new Date(Date.now() - days * 86_400_000);
  await asSystem(async () => {
    await prisma.stockSummary.updateMany({ where: { shopId: ctx.shopId, productId }, data: { lastMovementAt: when } });
    await prisma.stockLedger.updateMany({ where: { shopId: ctx.shopId, productId }, data: { transactionDate: when } });
  });
}

/** Sum of a numeric field across rows (reports return numbers or numeric strings). */
export const sum = (rows: readonly Record<string, unknown>[], key: string): number => rows.reduce((total, row) => total + Number(row[key] ?? 0), 0);
