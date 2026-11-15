import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

const shift = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * Deferred revenue (accounting roadmap slice 6.4a): an invoice line for a service over a period is credited to Deferred
 * Revenue and recognized into Sales month by month (each month on its last day, by days); processing posts what is due;
 * credit notes are refused while it runs; voiding the invoice reverses what was recognized and cancels the rest.
 */
describe('Deferred revenue (e2e)', () => {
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
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

  it('defers a service line, recognizes what is due, refuses credit notes, and undoes it all on void', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    await activateBooks(app, ctx);
    const balance = async (key: string) => {
      const [row] = await asSystem(() =>
        prisma.$queryRaw<{ balance: string }[]>`SELECT coalesce(sum(e.credit) - sum(e.debit), 0)::text AS balance FROM gl_entries e JOIN gl_accounts a ON a.id = e.account_id WHERE e.company_id = ${ctx.companyId}::uuid AND a.template_key = ${key}`,
      );
      return Number(row.balance).toFixed(2);
    };

    // A goods line (500), a one-day service today (1,000) and a year of service from tomorrow (36,500).
    const invoice = ok<{ id: string; invoiceNumber: string }>(
      await api.post('/api/v1/invoices').send({
        shopId: ctx.shopId,
        customerId: ctx.customerId,
        invoiceDate: today,
        items: [
          { description: 'Spare parts', quantity: 1, unitPrice: 500, gstRate: 0 },
          { description: 'Site visit', quantity: 1, unitPrice: 1000, gstRate: 0, serviceStartDate: today, serviceEndDate: today },
          { description: 'Annual maintenance', quantity: 1, unitPrice: 36500, gstRate: 0, serviceStartDate: shift(today, 1), serviceEndDate: shift(today, 365) },
        ],
      }),
    );
    // Sales takes the goods; Deferred Revenue the two services.
    expect([await balance('sales'), await balance('deferred_revenue')]).toEqual(['500.00', '37500.00']);

    type Schedule = { id: string; description: string; amount: string; recognizedAmount: string; remainingAmount: string; status: string; next: { periodEnd: string } | null };
    const listed = ok<Schedule[]>(await api.get('/api/v1/accounting/deferred'));
    expect(listed.map((s) => [s.description, Number(s.amount), s.status]).sort()).toEqual([
      ['Annual maintenance', 36500, 'ACTIVE'],
      ['Site visit', 1000, 'ACTIVE'],
    ]);
    const annual = ok<{ lines: { amount: string; periodEnd: string }[] }>(await api.get(`/api/v1/accounting/deferred/${listed.find((s) => s.description === 'Annual maintenance')!.id}`));
    expect(annual.lines.length).toBeGreaterThanOrEqual(12);
    expect(annual.lines.reduce((sum, l) => sum + Number(l.amount), 0).toFixed(2)).toBe('36500.00');

    // Processing today: the one-day service is due (its month slice ends today); the year from tomorrow is not.
    const run = ok<{ posted: number; amount: string; failed: unknown[] }>(await api.post('/api/v1/accounting/deferred/process').send({}));
    expect([run.posted, run.amount, run.failed]).toEqual([1, '1000.00', []]);
    expect([await balance('sales'), await balance('deferred_revenue')]).toEqual(['1500.00', '36500.00']);
    const after = ok<Schedule[]>(await api.get('/api/v1/accounting/deferred'));
    expect(after.find((s) => s.description === 'Site visit')).toMatchObject({ status: 'COMPLETED', recognizedAmount: '1000', remainingAmount: '0' });
    // Run again: nothing more is due.
    expect(ok<{ posted: number }>(await api.post('/api/v1/accounting/deferred/process').send({ upTo: today })).posted).toBe(0);
    // Not past today.
    expect((await api.post('/api/v1/accounting/deferred/process').send({ upTo: shift(today, 1) })).status).toBe(400);

    // A credit note would reverse Sales not yet recognized: refused while revenue is deferred.
    const credit = await api.post('/api/v1/credit-notes').send({ customerId: ctx.customerId, shopId: ctx.shopId, invoiceId: invoice.id, reason: 'Discount', items: [{ description: 'Discount', quantity: 1, unitPrice: 10, gstRate: 0 }] });
    expect(credit.status).toBe(400);
    expect(messageOf(credit)).toMatch(/revenue is deferred/);

    // Voided: the invoice's voucher reversed, the recognized month reversed, the rest cancelled; nothing is left.
    ok(await api.post(`/api/v1/invoices/${invoice.id}/void`).send({ reason: 'Raised in error' }));
    expect([await balance('sales'), await balance('deferred_revenue')]).toEqual(['0.00', '0.00']);
    const voided = ok<Schedule[]>(await api.get('/api/v1/accounting/deferred'));
    expect(voided.map((s) => s.status)).toEqual(['CANCELLED', 'CANCELLED']);
    const lineStatuses = await asSystem(() => prisma.deferredScheduleLine.groupBy({ by: ['status'], where: { companyId: ctx.companyId }, _count: true }));
    expect(Object.fromEntries(lineStatuses.map((r) => [r.status, r._count])).REVERSED).toBe(1);
  });

  it('refuses a service period on a debit note, a foreign-currency invoice, or the wrong way round', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    await activateBooks(app, ctx);
    const line = { description: 'Support', quantity: 1, unitPrice: 100, gstRate: 0, serviceStartDate: today, serviceEndDate: shift(today, 30) };
    const backwards = await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, invoiceDate: today, items: [{ ...line, serviceEndDate: shift(today, -1) }] });
    expect(backwards.status).toBe(400);
    expect(messageOf(backwards)).toMatch(/ends .* before it starts/);
    const halfGiven = await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, invoiceDate: today, items: [{ ...line, serviceEndDate: undefined }] });
    expect(halfGiven.status).toBe(400);
    const foreign = await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, invoiceDate: today, currency: 'USD', exchangeRate: 83, items: [line] });
    expect(foreign.status).toBe(400);
    expect(messageOf(foreign)).toMatch(/base currency/);
    const base = ok<{ id: string }>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, invoiceDate: today, items: [{ description: 'Goods', quantity: 1, unitPrice: 100, gstRate: 0 }] }));
    const debitNote = await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, invoiceDate: today, kind: 'DEBIT_NOTE', againstInvoiceId: base.id, items: [line] });
    expect(debitNote.status).toBe(400);
    expect(messageOf(debitNote)).toMatch(/debit note cannot defer/);
  });
});
