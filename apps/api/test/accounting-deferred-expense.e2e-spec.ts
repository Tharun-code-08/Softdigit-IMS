import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

const shift = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * Deferred expense (accounting roadmap slice 6.4b): a supplier bill line for a service over a period is debited to
 * Deferred Expense and recognized month by month into the line's own account; voiding the bill reverses what was
 * recognized and cancels the rest.
 */
describe('Deferred expense (e2e)', () => {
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
  const messageOf = (res: Response) => String(res.body?.error?.message ?? res.body?.message ?? '');

  it('defers a bill line into Deferred Expense, recognizes what is due into its account, and undoes it on void', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const { accounts } = await activateBooks(app, ctx);
    const balance = async (key: string) => {
      const [row] = await TenantContext.runWithSystemAccess(() =>
        prisma.$queryRaw<{ balance: string }[]>`SELECT coalesce(sum(e.debit) - sum(e.credit), 0)::text AS balance FROM gl_entries e JOIN gl_accounts a ON a.id = e.account_id WHERE e.company_id = ${ctx.companyId}::uuid AND a.template_key = ${key}`,
      );
      return Number(row.balance).toFixed(2);
    };

    // Rent paid for today (1,000) and a year from tomorrow (36,500), plus an ordinary line (500).
    const bill = ok<{ id: string; billNumber: string }>(
      await api.post('/api/v1/supplier-bills').send({
        supplierId: ctx.supplierId,
        shopId: ctx.shopId,
        billDate: today,
        supplierInvoiceNumber: uniqueCode('DX'),
        items: [
          { description: 'Repairs', accountId: accounts.office_rent, quantity: 1, unitCost: 500, gstRate: 0 },
          { description: 'Rent, today', accountId: accounts.office_rent, quantity: 1, unitCost: 1000, gstRate: 0, serviceStartDate: today, serviceEndDate: today },
          { description: 'Rent, a year', accountId: accounts.office_rent, quantity: 1, unitCost: 36500, gstRate: 0, serviceStartDate: shift(today, 1), serviceEndDate: shift(today, 365) },
        ],
      }),
    );
    expect([await balance('office_rent'), await balance('deferred_expense'), await balance('creditors')]).toEqual(['500.00', '37500.00', '-38000.00']);

    const run = ok<{ posted: number; amount: string }>(await api.post('/api/v1/accounting/deferred/process').send({}));
    expect([run.posted, run.amount]).toEqual([1, '1000.00']);
    expect([await balance('office_rent'), await balance('deferred_expense')]).toEqual(['1500.00', '36500.00']);
    const listed = ok<{ kind: string; description: string; status: string }[]>(await api.get('/api/v1/accounting/deferred?kind=EXPENSE'));
    expect(listed.map((s) => [s.kind, s.description, s.status]).sort()).toEqual([
      ['EXPENSE', 'Rent, a year', 'ACTIVE'],
      ['EXPENSE', 'Rent, today', 'COMPLETED'],
    ]);

    ok(await api.post(`/api/v1/supplier-bills/${bill.id}/void`).send({ reason: 'Entered twice' }));
    expect([await balance('office_rent'), await balance('deferred_expense'), await balance('creditors')]).toEqual(['0.00', '0.00', '0.00']);
  });

  it('needs the line’s account, and the base currency', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const { accounts } = await activateBooks(app, ctx);
    ok(await api.post('/api/v1/accounting/exchange-rates').send({ currency: 'USD', rateDate: today, rate: 83 }));
    const line = { description: 'Licence', accountId: accounts.office_rent, quantity: 1, unitCost: 100, gstRate: 0, serviceStartDate: today, serviceEndDate: shift(today, 30) };
    const foreign = await api.post('/api/v1/supplier-bills').send({ supplierId: ctx.supplierId, shopId: ctx.shopId, billDate: today, currency: 'USD', supplierInvoiceNumber: uniqueCode('DX'), items: [line] });
    expect(foreign.status).toBe(400);
    expect(messageOf(foreign)).toMatch(/base currency/);
    const backwards = await api.post('/api/v1/supplier-bills').send({ supplierId: ctx.supplierId, shopId: ctx.shopId, billDate: today, supplierInvoiceNumber: uniqueCode('DX'), items: [{ ...line, serviceEndDate: shift(today, -2) }] });
    expect(backwards.status).toBe(400);
    expect(messageOf(backwards)).toMatch(/ends .* before it starts/);
  });
});
