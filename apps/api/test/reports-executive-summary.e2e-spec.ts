import type { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { todayDateString, unwrap } from './helpers/e2e-http';
import { asSystem, EXPECTED, seedEmptyCompany, seedOtherCompany, seedReportCompany, type ReportCompany } from './helpers/report-fixture';

type Kpi = { key: string; label: string; value: number; priorValue: number; changePct: number | null };
type Executive = {
  range: { from: string; to: string };
  kpis: Kpi[];
  alerts: { severity: string; label: string; count: number; drillTab: string }[];
  rankings: { topSuppliers: { label: string; value: number }[]; topCustomers: { label: string; value: number }[] };
  systemHealth: { negativeStockCount: number; failedEmailCount: number; pendingOutboxCount: number; staleDraftCount: number };
};

const DAY = 86_400_000;

/** Executive summary: period KPIs against the period before, alerts of the last week, top suppliers and customers, system health. */
describe('Report: executive summary (e2e)', () => {
  let app: INestApplication;
  let main: ReportCompany;
  let other: ReportCompany;
  let customerName: string;
  let grValue: number;
  jest.setTimeout(240_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    const prisma = app.get(PrismaService);
    main = await seedReportCompany(app);
    other = await seedOtherCompany(app);
    const today = new Date(`${todayDateString()}T00:00:00.000Z`);
    await asSystem(async () => {
      customerName = (await prisma.customer.findUniqueOrThrow({ where: { id: main.customerId } })).customerName;
      // Slow B's receipt (4 × 25 = 100) was against the confirmed PO of 20 × 25 = 500, so 400 of it is still open.
      const po = await prisma.purchaseOrderHeader.findFirstOrThrow({ where: { shopId: main.shopId, poNumber: 'PO-RPT-1' } });
      await prisma.purchaseOrderItem.create({ data: { poHeaderId: po.id, productId: main.productB.id, currentStock: 0, minStock: 0, suggestedQty: 0, orderQty: 20, rate: 25, lineValue: 500 } });
      const grB = await prisma.goodsReceiptHeader.findFirstOrThrow({ where: { shopId: main.shopId, items: { some: { productId: main.productB.id } } } });
      await prisma.goodsReceiptHeader.update({ where: { id: grB.id }, data: { purchaseOrderId: po.id } });
      const grs = await prisma.goodsReceiptHeader.aggregate({ where: { shopId: main.shopId, status: 'POSTED' }, _sum: { totalValue: true } });
      grValue = Number(grs._sum.totalValue ?? 0);
      // Yesterday's confirmed order (30) is the period before a today-only report.
      await prisma.salesOrderHeader.create({
        data: { soNumber: 'SO-EXEC-PRIOR', orderDate: new Date(today.getTime() - DAY), customerId: main.customerId, shopId: main.shopId, status: 'CONFIRMED', totalValue: 30 },
      });
      // A draft PO made 40 days ago and never confirmed: a stale draft (dated outside the default range).
      const old = new Date(today.getTime() - 40 * DAY);
      await prisma.purchaseOrderHeader.create({
        data: { poNumber: 'PO-EXEC-STALE', poDate: old, createdAt: old, shopId: main.shopId, supplier: 'Report Supplier', totalValue: 75, status: 'DRAFT' },
      });
      await prisma.alertEvent.create({ data: { alertType: 'LOW_STOCK', title: 'Low stock', message: 'Slow B is low', shopId: main.shopId } });
    });
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const executive = async (company: ReportCompany, query = '') =>
    unwrap<Executive>((await company.api.get(`/api/v1/reports/executive-summary${query}`).expect(200)).body);
  const kpi = (report: Executive, key: string) => report.kpis.find((k) => k.key === key)!;

  it('reports the period KPIs, rankings and health for the seeded company', async () => {
    if (!E2E_DB_ENABLED) return;
    expect(grValue).toBe(EXPECTED.widgetA.received * EXPECTED.widgetA.rate + EXPECTED.slowB.received * EXPECTED.slowB.rate);
    const report = await executive(main);
    expect(report.kpis.map((k) => k.key)).toEqual(['revenue', 'inventory_value', 'po_value', 'open_po_value', 'low_stock', 'sales_orders', 'gr_value']);
    // POS sale 59.97 + yesterday's order 30, both inside the default 30 days.
    expect(kpi(report, 'revenue').value).toBe(89.97);
    expect(kpi(report, 'inventory_value')).toMatchObject({ value: EXPECTED.stockValue, changePct: null });
    expect(kpi(report, 'po_value').value).toBe(EXPECTED.purchaseOrders.totalValue);
    expect(kpi(report, 'open_po_value').value).toBe(400);
    expect(kpi(report, 'low_stock').value).toBe(1);
    expect(kpi(report, 'sales_orders').value).toBe(2);
    expect(kpi(report, 'gr_value').value).toBe(1100);

    expect(report.rankings.topSuppliers).toEqual([
      { label: 'Report Supplier', value: 500 },
      { label: 'Other Supplier', value: 300 },
    ]);
    expect(report.rankings.topCustomers).toEqual([{ label: customerName, value: 89.97 }]);
    expect(report.alerts).toEqual([expect.objectContaining({ label: 'low stock', count: 1, drillTab: 'low-stock' })]);
    expect(report.systemHealth).toEqual({ negativeStockCount: 0, failedEmailCount: 0, pendingOutboxCount: 0, staleDraftCount: 1 });
  });

  it('compares a period with the one before it', async () => {
    if (!E2E_DB_ENABLED) return;
    const today = todayDateString();
    const report = await executive(main, `?date_from=${today}&date_to=${today}`);
    // Today 59.97 against yesterday's 30.
    expect(kpi(report, 'revenue')).toMatchObject({ value: EXPECTED.sale.total, priorValue: 30, changePct: 99.9 });
    expect(kpi(report, 'sales_orders')).toMatchObject({ value: 1, priorValue: 1, changePct: 0 });
    expect(kpi(report, 'po_value')).toMatchObject({ value: 800, priorValue: 0, changePct: null });
    expect(kpi(report, 'gr_value')).toMatchObject({ value: 1100, priorValue: 0, changePct: null });

    const past = await executive(main, '?date_from=2020-01-01&date_to=2020-01-31');
    expect(kpi(past, 'revenue').value).toBe(0);
    expect(kpi(past, 'po_value').value).toBe(0);
    expect(kpi(past, 'open_po_value').value).toBe(0);
    expect(past.rankings).toEqual({ topSuppliers: [], topCustomers: [] });
    // Stock is as of now, whatever the period.
    expect(kpi(past, 'inventory_value').value).toBe(EXPECTED.stockValue);
  });

  it('answers a company with nothing yet with zeros and empty lists', async () => {
    if (!E2E_DB_ENABLED) return;
    const report = await executive(await seedEmptyCompany(app));
    for (const key of ['revenue', 'inventory_value', 'po_value', 'open_po_value', 'sales_orders', 'gr_value']) {
      expect(kpi(report, key)).toMatchObject({ value: 0, priorValue: 0 });
    }
    // The fixture product (minimum 5, none on hand) is low on stock.
    expect(kpi(report, 'low_stock').value).toBe(1);
    expect(report.alerts).toEqual([]);
    expect(report.rankings).toEqual({ topSuppliers: [], topCustomers: [] });
    expect(report.systemHealth).toEqual({ negativeStockCount: 0, failedEmailCount: 0, pendingOutboxCount: 0, staleDraftCount: 0 });
  });

  it("never counts another company's figures", async () => {
    if (!E2E_DB_ENABLED) return;
    const theirs = await executive(other);
    expect(kpi(theirs, 'revenue').value).toBe(19.99);
    expect(kpi(theirs, 'inventory_value').value).toBe(66);
    expect(kpi(theirs, 'gr_value').value).toBe(77);
    expect(kpi(theirs, 'po_value').value).toBe(0);
    expect(theirs.rankings.topSuppliers).toEqual([]);
    expect(theirs.rankings.topCustomers.map((c) => c.label)).not.toContain(customerName);
    expect(theirs.alerts).toEqual([]);
    expect(theirs.systemHealth.staleDraftCount).toBe(0);
    await main.api.get(`/api/v1/reports/executive-summary?shop_id=${other.shopId}`).expect(403);
  });
});
