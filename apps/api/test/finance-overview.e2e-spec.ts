import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Side = { open: string; openCount: number; overdue: string; overdueCount: number; dueIn7Days: string; dueIn7DaysCount: number; settledThisMonth: string | null };
type Overview = { asOf: string; stockValue: string | null; receivables: Side | null; payables: Side | null; books: { cashAndBank: string; profitMonthToDate: string } | null };

const shift = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * Finance overview (apps plan S5): receivables and payables from open documents,
 * each only when its module is usable, and book figures only once the books are
 * active. Run with Accounting off, then on.
 */
describe('Finance overview (e2e)', () => {
  let app: INestApplication;
  jest.setTimeout(240_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };

  it('counts open, overdue and due-soon invoices; adds the books once they are active', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const inv = async (total: number, dueDate: string) =>
      ok(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, totalValue: total, invoiceDate: today, dueDate }));

    // Accounting off: billing figures only.
    await inv(100, shift(today, -5));
    await inv(40, shift(today, 3));
    await inv(10, shift(today, 30));
    const off = ok<Overview>(await api.get('/api/v1/finance/overview'));
    expect(off.asOf).toBe(today);
    expect(off.receivables).toMatchObject({ open: '150.00', openCount: 3, overdue: '100.00', overdueCount: 1, dueIn7Days: '40.00', dueIn7DaysCount: 1 });
    expect(off.receivables!.settledThisMonth).not.toBeUndefined();
    expect(off.payables).toMatchObject({ open: '0.00', openCount: 0 });
    expect(off.books).toBeNull();
    // The stock value moved here from the Inventory home: nothing in stock yet.
    expect(off.stockValue).toBe('0.00');
    const gr = ok<{ id: string }>(
      await api.post('/api/v1/goods-receipts').send({ grDate: today, shopId: ctx.shopId, supplierName: 'Stock Supplier', items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity: 10, purchaseRate: 20 })] }),
    ).id;
    ok(await api.post(`/api/v1/goods-receipts/${gr}/post`));
    expect(ok<Overview>(await api.get('/api/v1/finance/overview')).stockValue).toBe('200.00');

    // Accounting on and the books active: cash and bank, and profit for the month, appear.
    await activateBooks(app, ctx);
    const on = ok<Overview>(await api.get('/api/v1/finance/overview'));
    expect(on.books).not.toBeNull();
    expect(Number.isFinite(Number(on.books!.cashAndBank))).toBe(true);
    expect(Number.isFinite(Number(on.books!.profitMonthToDate))).toBe(true);
    expect(on.receivables!.open).toBe('150.00');
  });
});
