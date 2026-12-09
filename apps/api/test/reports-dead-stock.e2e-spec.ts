import type { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { unwrap } from './helpers/e2e-http';
import { ageStock, asSystem, EXPECTED, seedEmptyCompany, seedOtherCompany, seedReportCompany, type ReportCompany } from './helpers/report-fixture';

type DeadStock = {
  summary: { totalDeadItems: number; totalDeadQty: number; totalDeadValue: number; theme: string };
  items: {
    productId: string;
    productCode: string;
    name: string;
    category: string;
    supplier: string;
    currentStock: number;
    unitCost: number;
    stockValue: number;
    lastSaleDate: string | null;
    daysUnsold: number;
    severity: string;
    recommendation: string;
  }[];
  pagination: { page: number; limit: number; totalCount: number };
};

/**
 * Dead stock: products with stock on hand that have not sold for a number of days (90 by default),
 * valued at cost, with a severity and what to do about them.
 */
describe('Report: dead stock (e2e)', () => {
  let app: INestApplication;
  let main: ReportCompany;
  jest.setTimeout(240_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    main = await seedReportCompany(app);
    // Widget A last sold 130 days ago (its ledger dates move back; the rows were still written today).
    await ageStock(app, main, main.productA.id, 130);
    // Slow B has never sold: it counts from when the product was created, 200 days ago.
    const prisma = app.get(PrismaService);
    await asSystem(() => prisma.product.update({ where: { id: main.productB.id }, data: { createdAt: new Date(Date.now() - 200 * 86_400_000) } }));
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const deadStock = async (company: ReportCompany, query = '') =>
    unwrap<DeadStock>((await company.api.get(`/api/v1/reports/dead-stock${query}`).expect(200)).body);

  it('lists unsold stock at cost, by stock value, with totals over every row', async () => {
    if (!E2E_DB_ENABLED) return;
    const report = await deadStock(main);
    expect(report.summary).toEqual({ totalDeadItems: 2, totalDeadQty: EXPECTED.widgetA.onHand + EXPECTED.slowB.onHand, totalDeadValue: EXPECTED.stockValue, theme: 'Medium' });
    expect(report.pagination).toEqual({ page: 1, limit: 50, totalCount: 2 });
    expect(report.items.map((i) => i.productCode)).toEqual([main.productA.code, main.productB.code]);
    const [a, b] = report.items;
    expect(a).toMatchObject({ currentStock: EXPECTED.widgetA.onHand, unitCost: EXPECTED.widgetA.rate, stockValue: EXPECTED.widgetA.value, supplier: 'Report Supplier', category: 'e2e', severity: 'HIGH', recommendation: 'OFFER_DISCOUNT' });
    expect(b).toMatchObject({ currentStock: EXPECTED.slowB.onHand, unitCost: EXPECTED.slowB.rate, stockValue: EXPECTED.slowB.value, severity: 'CRITICAL', recommendation: 'STOP_REORDER' });
    expect(b.daysUnsold).toBeGreaterThanOrEqual(199);
  });

  it("counts days from the last sale's date, not from when the row was written", async () => {
    if (!E2E_DB_ENABLED) return;
    // The bug this guards: the last sale was MAX(stock_ledger.created_at), so a back-dated sale counted as today.
    const a = (await deadStock(main)).items.find((i) => i.productId === main.productA.id);
    expect(a?.daysUnsold).toBeGreaterThanOrEqual(129);
    expect(a?.daysUnsold).toBeLessThanOrEqual(130);
  });

  it('sorts by days unsold and narrows by days, category and supplier', async () => {
    if (!E2E_DB_ENABLED) return;
    expect((await deadStock(main, '?sort_by=daysUnsold')).items.map((i) => i.productCode)).toEqual([main.productB.code, main.productA.code]);
    const old = await deadStock(main, '?days_unsold=150');
    expect(old.items.map((i) => i.productCode)).toEqual([main.productB.code]);
    expect(old.summary).toMatchObject({ totalDeadItems: 1, totalDeadQty: EXPECTED.slowB.onHand, totalDeadValue: EXPECTED.slowB.value });
    expect((await deadStock(main, '?days_unsold=365')).items).toEqual([]);
    expect((await deadStock(main, '?category=e2e')).items).toHaveLength(2);
    expect((await deadStock(main, '?category=no-such-category')).items).toEqual([]);
    expect((await deadStock(main, '?supplier=report')).items).toHaveLength(2);
    expect((await deadStock(main, '?supplier=nobody')).summary).toMatchObject({ totalDeadItems: 0, totalDeadValue: 0 });
    expect((await deadStock(main, '?limit=1&page=2')).items.map((i) => i.productCode)).toEqual([main.productB.code]);
  });

  it('answers a company with no stock with no items and zero totals', async () => {
    if (!E2E_DB_ENABLED) return;
    // Even with days_unsold=0, a product with nothing on hand is not dead stock.
    const report = await deadStock(await seedEmptyCompany(app), '?days_unsold=0');
    expect(report.items).toEqual([]);
    expect(report.summary).toEqual({ totalDeadItems: 0, totalDeadQty: 0, totalDeadValue: 0, theme: 'Medium' });
  });

  it("never shows another company's stock, and refuses its shop", async () => {
    if (!E2E_DB_ENABLED) return;
    const other = await seedOtherCompany(app);
    const report = await deadStock(other, '?days_unsold=0');
    expect(report.items.map((i) => i.productCode)).toEqual([other.productA.code]);
    expect(report.summary).toMatchObject({ totalDeadItems: 1, totalDeadQty: 6, totalDeadValue: 66 });
    expect((await deadStock(main, '?days_unsold=0')).items.map((i) => i.productCode)).not.toContain(other.productA.code);
    await main.api.get(`/api/v1/reports/dead-stock?shop_id=${other.shopId}`).expect(403);
  });
});
