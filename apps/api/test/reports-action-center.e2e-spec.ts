import type { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { unwrap } from './helpers/e2e-http';
import { addProduct, asSystem, databaseToday, ok, posSale, receive, seedEmptyCompany, seedOtherCompany, seedReportCompany, type ReportCompany } from './helpers/report-fixture';

type ActionCenter = {
  generatedAt: string;
  actionsSummary: { critical: number; high: number; medium: number };
  actions: { id: string; priority: string; category: string; title: string; description: string; details: Record<string, unknown>; reportSource: string }[];
};

const DAY = 86_400_000;

/**
 * Action center: the few things to do now, drawn from dead stock, reorder needs, overdue customers and loss-making
 * products, most urgent first.
 */
describe('Report: action center (e2e)', () => {
  let app: INestApplication;
  let main: ReportCompany;
  let other: ReportCompany;
  let runner: { id: string; code: string };
  let stuck: { id: string; code: string };
  let debtor: { id: string; name: string };
  jest.setTimeout(300_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    const prisma = app.get(PrismaService);
    main = await seedReportCompany(app);
    other = await seedOtherCompany(app);
    const tag = main.companyId.slice(0, 6);

    // Fast Runner: 10 received, 9 sold → 1 left at 9 / 31 = 0.29 a day (the default period is 31 days), so it runs out in 3 days.
    runner = await addProduct(app, main, { description: `Fast Runner ${tag}`, purchasePrice: 5, sellingPrice: 20, minStockLevel: 2 });
    await receive(app, main, runner.id, 10, 5);
    await posSale(app, main, runner.id, 9);

    // Stuck Stock: 10000 at 60 (600000) that has never sold, on the books for 200 days.
    stuck = await addProduct(app, main, { description: `Stuck Stock ${tag}`, purchasePrice: 60, sellingPrice: 90, minStockLevel: 0 });
    await receive(app, main, stuck.id, 10000, 60);
    await asSystem(() => prisma.product.update({ where: { id: stuck.id }, data: { createdAt: new Date(Date.now() - 200 * DAY) } }));

    // Big Debtor: 200000 invoiced 40 days ago, due 10 days ago, nothing paid.
    const name = `Big Debtor ${tag}`;
    const customer = ok<{ id: string }>(await main.api.post('/api/v1/customers').send({ customerCode: `AC-${tag}`.toUpperCase(), customerName: name, shopId: main.shopId, phone: '+94771234571' }));
    debtor = { id: customer.id, name };
    // The overdue days come from the aging report, which counts with the database's clock (NOW() - invoice_date), so count from the
    // database's today, not from India's business date: between 00:00 and 05:30 IST they differ by a day (see databaseToday).
    const today = new Date(`${await databaseToday(app)}T00:00:00.000Z`).getTime();
    await asSystem(() =>
      prisma.invoiceHeader.create({
        data: { invoiceNumber: `INV-AC-${tag}`, invoiceDate: new Date(today - 40 * DAY), dueDate: new Date(today - 10 * DAY), customerId: debtor.id, shopId: main.shopId, status: 'ISSUED', totalValue: 200000 },
      }),
    );
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const center = async (company: ReportCompany, query = '') =>
    unwrap<ActionCenter>((await company.api.get(`/api/v1/reports/action-center${query}`).expect(200)).body);

  it('lists one action per problem, critical ones first', async () => {
    if (!E2E_DB_ENABLED) return;
    const report = await center(main);
    expect(report.actions.map((a) => [a.id, a.priority, a.category, a.reportSource])).toEqual([
      [`dead-${stuck.id}`, 'CRITICAL', 'inventory', 'dead-stock'],
      [`reorder-${runner.id}`, 'CRITICAL', 'procurement', 'reorder-intelligence'],
      [`aging-${debtor.id}`, 'CRITICAL', 'cash-flow', 'customer-aging'],
      // Widget A sells at 19.99 against a cost of 50.
      [`profit-${main.productA.id}`, 'HIGH', 'pricing', 'product-profitability'],
    ]);
    expect(report.actionsSummary).toEqual({ critical: 3, high: 1, medium: 0 });

    const [dead, reorder, aging, loss] = report.actions;
    expect(dead).toMatchObject({ title: `Stop ordering ${stuck.code}`, description: '₹6.0L stuck for 200 days', details: { stockValue: 600000, daysUnsold: 200 } });
    expect(reorder).toMatchObject({ title: `Order ${runner.code} immediately`, description: 'Stock ends in 3 days, need 11 units', details: { currentStock: 1, daysRemaining: 3, suggestedOrderQty: 11, avgSalesPerDay: 0.29 } });
    expect(aging).toMatchObject({ title: `Collect ₹2.0L from ${debtor.name}`, description: '1 invoice(s) overdue by 10 days', details: { overdueAmount: 200000, overdueInvoiceCount: 1, riskScore: 'CRITICAL' } });
    expect(loss).toMatchObject({ title: `${main.productA.code}: Selling at loss (-150%)`, details: { marginPercentage: -150, profit: -90.03, unitsSold: 3 } });
  });

  it('narrows to its own shop and refuses a shop of another company', async () => {
    if (!E2E_DB_ENABLED) return;
    expect((await center(main, `?shop_id=${main.shopId}`)).actions).toHaveLength(4);
    await main.api.get(`/api/v1/reports/action-center?shop_id=${other.shopId}`).expect(403);
  });

  it('has nothing to suggest for a company with no activity', async () => {
    if (!E2E_DB_ENABLED) return;
    const report = await center(await seedEmptyCompany(app));
    expect(report.actions).toEqual([]);
    expect(report.actionsSummary).toEqual({ critical: 0, high: 0, medium: 0 });
  });

  it("never acts on another company's data", async () => {
    if (!E2E_DB_ENABLED) return;
    // The other company sells at a profit, has stock for months and no unpaid invoices.
    const report = await center(other);
    expect(report.actions).toEqual([]);
    const mine = (await center(main)).actions.map((a) => a.id);
    expect(mine).not.toContain(`profit-${other.productA.id}`);
    expect(mine).not.toContain(`reorder-${other.productA.id}`);
  });
});
