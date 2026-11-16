import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

const shift = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

type Plan = { id: string; name: string; price: string; frequency: string; inUse: boolean; isActive: boolean };
type PeriodRow = { id: string; periodStart: string; periodEnd: string; status: string; invoice: { id: string; invoiceNumber: string; status: string } | null; amount: string | null; note: string | null; canBillAgain: boolean };
type Subscription = {
  id: string;
  subscriptionNumber: string;
  status: string;
  frequency: string;
  amount: string;
  nextPeriod: { start: string; end: string; invoiceOn: string } | null;
  items: { planName: string; description: string | null; quantity: string; unitPrice: string | null; price: string; amount: string }[];
  periods?: PeriodRow[];
  cancelReason: string | null;
};
type Summary = { invoiced: number; total: string; failed: { subscriptionNumber: string; customer: string; period: string; reason: string }[]; more: number };

/**
 * Customer subscriptions (accounting roadmap slice 7.2): plans, subscriptions to them, and one sales invoice for each
 * period, made when the period starts (in advance) or once it has ended (in arrears), exactly once.
 */
describe('Customer subscriptions (e2e)', () => {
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

  it('invoices each period in advance, once, at the price of the day, and bills a voided period again', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    await activateBooks(app, ctx);

    // Plans: two by the week, one by the month. A plan's name is unique.
    const maintenance = ok<Plan>(await api.post('/api/v1/accounting/billing-plans').send({ name: 'Maintenance', price: 1000, frequency: 'WEEKLY', gstRate: 18 }));
    const support = ok<Plan>(await api.post('/api/v1/accounting/billing-plans').send({ name: 'Support desk', price: 250, frequency: 'WEEKLY', gstRate: 0 }));
    const hosting = ok<Plan>(await api.post('/api/v1/accounting/billing-plans').send({ name: 'Hosting', price: 5000, frequency: 'MONTHLY', gstRate: 18 }));
    expect((await api.post('/api/v1/accounting/billing-plans').send({ name: 'Maintenance', price: 1, frequency: 'DAILY' })).status).toBe(409);

    // One subscription's plans are billed over the same period.
    const mixed = await api.post('/api/v1/accounting/subscriptions').send({ customerId: ctx.customerId, startDate: today, items: [{ planId: maintenance.id }, { planId: hosting.id }] });
    expect(mixed.status).toBe(400);
    expect(messageOf(mixed)).toMatch(/same period/);
    expect((await api.post('/api/v1/accounting/subscriptions').send({ customerId: ctx.customerId, startDate: today, endDate: shift(today, -1), items: [{ planId: maintenance.id }] })).status).toBe(400);

    // Started two weeks ago: two of Maintenance at the plan's price, the support desk at this customer's own.
    const made = ok<Subscription>(
      await api.post('/api/v1/accounting/subscriptions').send({
        customerId: ctx.customerId,
        startDate: shift(today, -14),
        items: [{ planId: maintenance.id, quantity: 2 }, { planId: support.id, description: 'Help desk', unitPrice: 200 }],
      }),
    );
    expect(made.subscriptionNumber).toMatch(/^CSUB-/);
    expect([made.status, made.frequency, made.amount]).toEqual(['ACTIVE', 'WEEKLY', '2200.00']);
    expect(made.nextPeriod).toEqual({ start: shift(today, -14), end: shift(today, -8), invoiceOn: shift(today, -14) });
    expect(made.items.map((i) => [i.planName, i.description, i.unitPrice, i.price, i.amount])).toEqual([
      ['Maintenance', null, null, '1000.00', '2000.00'],
      ['Support desk', 'Help desk', '200.00', '200.00', '200.00'],
    ]);

    // Three periods have started: one invoice each (2,000 + 18% + 200), dated today.
    const run = ok<Summary>(await api.post('/api/v1/accounting/subscriptions/run').send({}));
    expect([run.invoiced, run.total, run.failed, run.more]).toEqual([3, '7680.00', [], 0]);
    const billed = ok<Subscription>(await api.get(`/api/v1/accounting/subscriptions/${made.id}`));
    expect(billed.periods!.map((p) => [p.periodStart, p.periodEnd, p.status, p.amount, p.invoice?.status, p.canBillAgain])).toEqual([
      [today, shift(today, 6), 'INVOICED', '2560.00', 'ISSUED', false],
      [shift(today, -7), shift(today, -1), 'INVOICED', '2560.00', 'ISSUED', false],
      [shift(today, -14), shift(today, -8), 'INVOICED', '2560.00', 'ISSUED', false],
    ]);
    expect(billed.nextPeriod).toEqual({ start: shift(today, 7), end: shift(today, 13), invoiceOn: shift(today, 7) });
    const invoice = ok<{ invoiceDate: string; totalValue: string; remarks: string; items: { description: string; quantity: string; unitPrice: string }[] }>(
      await api.get(`/api/v1/invoices/${billed.periods![0].invoice!.id}`),
    );
    expect(invoice.invoiceDate.slice(0, 10)).toBe(today);
    expect(Number(invoice.totalValue)).toBe(2560);
    expect(invoice.remarks).toContain(made.subscriptionNumber);
    expect(invoice.items.map((i) => [i.description.split(',')[0], Number(i.quantity), Number(i.unitPrice)])).toEqual([
      ['Maintenance', 2, 1000],
      ['Help desk', 1, 200],
    ]);
    expect(invoice.items[0].description).toMatch(/^Maintenance, \d{1,2} [A-Z][a-z]{2} \d{4} to \d{1,2} [A-Z][a-z]{2} \d{4}$/);

    // Nothing is invoiced twice, by the button or by the nightly job's own path.
    expect(ok<Summary>(await api.post('/api/v1/accounting/subscriptions/run').send({})).invoiced).toBe(0);
    expect(await asSystem(() => prisma.invoiceHeader.count({ where: { shopId: ctx.shopId } }))).toBe(3);

    // A plan in use keeps its period and cannot be deleted; a new price shows on the subscription at once.
    expect((await api.patch(`/api/v1/accounting/billing-plans/${maintenance.id}`).send({ name: 'Maintenance', price: 1000, frequency: 'MONTHLY', gstRate: 18 })).status).toBe(409);
    expect((await api.delete(`/api/v1/accounting/billing-plans/${maintenance.id}`)).status).toBe(409);
    ok(await api.delete(`/api/v1/accounting/billing-plans/${hosting.id}`));
    expect(ok<Plan>(await api.patch(`/api/v1/accounting/billing-plans/${maintenance.id}`).send({ name: 'Maintenance', price: 1100, frequency: 'WEEKLY', gstRate: 18 }))).toMatchObject({ price: '1100.00', inUse: true });
    expect(ok<Subscription>(await api.get(`/api/v1/accounting/subscriptions/${made.id}`)).amount).toBe('2400.00');

    // A period whose invoice stands cannot be billed again; once it is voided it can, at the new price.
    const latest = billed.periods![0];
    expect((await api.post(`/api/v1/accounting/subscriptions/periods/${latest.id}/retry`).send({})).status).toBe(409);
    ok(await api.post(`/api/v1/invoices/${latest.invoice!.id}/void`).send({ reason: 'Wrong quantity' }));
    const voided = ok<Subscription>(await api.get(`/api/v1/accounting/subscriptions/${made.id}`));
    expect([voided.periods![0].invoice?.status, voided.periods![0].canBillAgain]).toEqual(['VOID', true]);
    const again = ok<Summary>(await api.post(`/api/v1/accounting/subscriptions/periods/${latest.id}/retry`).send({}));
    expect([again.invoiced, again.total]).toEqual([1, '2796.00']);
    const rebilled = ok<Subscription>(await api.get(`/api/v1/accounting/subscriptions/${made.id}`));
    expect(rebilled.periods!.map((p) => [p.periodStart, p.status, p.amount, p.invoice?.status])).toEqual([
      [today, 'INVOICED', '2796.00', 'ISSUED'],
      [shift(today, -7), 'INVOICED', '2560.00', 'ISSUED'],
      [shift(today, -14), 'INVOICED', '2560.00', 'ISSUED'],
    ]);
    expect(rebilled.periods![0].invoice!.id).not.toBe(latest.invoice!.id);
    // Where it stands did not move.
    expect(rebilled.nextPeriod?.start).toBe(shift(today, 7));
  });

  it('bills in arrears with the revenue spread over the period, and pauses, resumes, ends and cancels', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    await activateBooks(app, ctx);
    const retainer = ok<Plan>(await api.post('/api/v1/accounting/billing-plans').send({ name: 'Retainer', price: 700, frequency: 'WEEKLY', gstRate: 0 }));
    const body = { customerId: ctx.customerId, startDate: shift(today, -14), billInAdvance: false, spreadRevenue: true, items: [{ planId: retainer.id }] };

    // In arrears: a period is invoiced the day after it ends, so two are due and the one running now is not.
    const made = ok<Subscription>(await api.post('/api/v1/accounting/subscriptions').send(body));
    expect(made.nextPeriod).toEqual({ start: shift(today, -14), end: shift(today, -8), invoiceOn: shift(today, -7) });
    const run = ok<Summary>(await api.post('/api/v1/accounting/subscriptions/run').send({}));
    expect([run.invoiced, run.total, run.failed]).toEqual([2, '1400.00', []]);
    const billed = ok<Subscription>(await api.get(`/api/v1/accounting/subscriptions/${made.id}`));
    expect(billed.periods!.map((p) => [p.periodStart, p.periodEnd, p.status])).toEqual([
      [shift(today, -7), shift(today, -1), 'INVOICED'],
      [shift(today, -14), shift(today, -8), 'INVOICED'],
    ]);
    expect(billed.nextPeriod).toEqual({ start: today, end: shift(today, 6), invoiceOn: shift(today, 7) });

    // Each invoice line carries its period as a service period: the revenue waits in Deferred Revenue.
    const schedules = ok<{ amount: string; status: string }[]>(await api.get('/api/v1/accounting/deferred'));
    expect(schedules.map((s) => [Number(s.amount), s.status])).toEqual([
      [700, 'ACTIVE'],
      [700, 'ACTIVE'],
    ]);
    const lines = await asSystem(() => prisma.invoiceItem.findMany({ where: { invoice: { shopId: ctx.shopId } }, select: { serviceStartDate: true, serviceEndDate: true }, orderBy: { serviceStartDate: 'asc' } }));
    expect(lines.map((l) => [l.serviceStartDate?.toISOString().slice(0, 10), l.serviceEndDate?.toISOString().slice(0, 10)])).toEqual([
      [shift(today, -14), shift(today, -8)],
      [shift(today, -7), shift(today, -1)],
    ]);

    // Paused: nothing is invoiced; resumed: it carries on from where it stood, which has not come yet.
    expect(ok<Subscription>(await api.post(`/api/v1/accounting/subscriptions/${made.id}/pause`).send({})).status).toBe('PAUSED');
    expect((await api.post(`/api/v1/accounting/subscriptions/${made.id}/pause`).send({})).status).toBe(409);
    expect(ok<Subscription>(await api.get(`/api/v1/accounting/subscriptions/${made.id}`)).nextPeriod).toBeNull();
    expect(ok<Summary>(await api.post('/api/v1/accounting/subscriptions/run').send({})).invoiced).toBe(0);
    const resumed = ok<Subscription>(await api.post(`/api/v1/accounting/subscriptions/${made.id}/resume`).send({}));
    expect([resumed.status, resumed.nextPeriod?.start]).toEqual(['ACTIVE', today]);

    // An end date before the next period ends it; taking the end date away brings it back where it stood.
    const ended = ok<Subscription>(await api.patch(`/api/v1/accounting/subscriptions/${made.id}`).send({ ...body, endDate: shift(today, -1) }));
    expect([ended.status, ended.nextPeriod]).toEqual(['ENDED', null]);
    const back = ok<Subscription>(await api.patch(`/api/v1/accounting/subscriptions/${made.id}`).send({ ...body, endDate: null }));
    expect([back.status, back.nextPeriod?.start]).toEqual(['ACTIVE', today]);
    // Once billed, the first day is fixed.
    expect((await api.patch(`/api/v1/accounting/subscriptions/${made.id}`).send({ ...body, startDate: shift(today, -13) })).status).toBe(409);

    // Cancelled for good: no change, no resuming, and (having been billed) no deleting.
    const cancelled = ok<Subscription>(await api.post(`/api/v1/accounting/subscriptions/${made.id}/cancel`).send({ reason: 'Contract ended' }));
    expect([cancelled.status, cancelled.cancelReason, cancelled.nextPeriod]).toEqual(['CANCELLED', 'Contract ended', null]);
    expect((await api.patch(`/api/v1/accounting/subscriptions/${made.id}`).send(body)).status).toBe(409);
    expect((await api.post(`/api/v1/accounting/subscriptions/${made.id}/resume`).send({})).status).toBe(409);
    expect((await api.delete(`/api/v1/accounting/subscriptions/${made.id}`)).status).toBe(409);
    expect(ok<Summary>(await api.post('/api/v1/accounting/subscriptions/run').send({})).invoiced).toBe(0);

    // One that has not started is not billed and can be deleted.
    const future = ok<Subscription>(await api.post('/api/v1/accounting/subscriptions').send({ customerId: ctx.customerId, startDate: shift(today, 30), items: [{ planId: retainer.id }] }));
    expect(ok<Summary>(await api.post('/api/v1/accounting/subscriptions/run').send({})).invoiced).toBe(0);
    expect(ok<{ deleted: boolean }>(await api.delete(`/api/v1/accounting/subscriptions/${future.id}`))).toEqual({ deleted: true });
    expect(ok<Subscription[]>(await api.get('/api/v1/accounting/subscriptions')).map((s) => s.status)).toEqual(['CANCELLED']);
  });

  it('records a period that cannot be invoiced with the reason, moves on, and bills it once the cause is gone', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const { accounts } = await activateBooks(app, ctx);
    const plan = ok<Plan>(await api.post('/api/v1/accounting/billing-plans').send({ name: 'Water cans', price: 40, frequency: 'DAILY', gstRate: 0 }));
    // Ends today: two one-day periods.
    const made = ok<Subscription>(await api.post('/api/v1/accounting/subscriptions').send({ customerId: ctx.customerId, startDate: shift(today, -1), endDate: today, items: [{ planId: plan.id, quantity: 3 }] }));

    // The sales account is frozen, so the invoices cannot post: both periods fail, and the subscription runs out.
    await asSystem(() => prisma.glAccount.update({ where: { id: accounts.sales }, data: { isFrozen: true } }));
    const refused = ok<Summary>(await api.post('/api/v1/accounting/subscriptions/run').send({}));
    expect(refused.invoiced).toBe(0);
    expect(refused.failed.map((f) => f.subscriptionNumber)).toEqual([made.subscriptionNumber, made.subscriptionNumber]);
    expect(refused.failed[0].reason).toMatch(/frozen/i);
    const failed = ok<Subscription>(await api.get(`/api/v1/accounting/subscriptions/${made.id}`));
    expect([failed.status, failed.nextPeriod]).toEqual(['ENDED', null]);
    expect(failed.periods!.map((p) => [p.periodStart, p.status, p.invoice, p.canBillAgain])).toEqual([
      [today, 'FAILED', null, true],
      [shift(today, -1), 'FAILED', null, true],
    ]);
    expect(failed.periods![0].note).toMatch(/frozen/i);
    expect(await asSystem(() => prisma.invoiceHeader.count({ where: { shopId: ctx.shopId } }))).toBe(0);

    // Still frozen: trying again fails again and leaves the period where it was.
    const still = ok<Summary>(await api.post(`/api/v1/accounting/subscriptions/periods/${failed.periods![1].id}/retry`).send({}));
    expect([still.invoiced, still.failed.length]).toEqual([0, 1]);

    // Unfrozen: each failed period is billed when asked.
    await asSystem(() => prisma.glAccount.update({ where: { id: accounts.sales }, data: { isFrozen: false } }));
    const periods = ok<Subscription>(await api.get(`/api/v1/accounting/subscriptions/${made.id}`)).periods!;
    for (const period of periods) {
      const retried = ok<Summary>(await api.post(`/api/v1/accounting/subscriptions/periods/${period.id}/retry`).send({}));
      expect([retried.invoiced, retried.total]).toEqual([1, '120.00']);
    }
    const done = ok<Subscription>(await api.get(`/api/v1/accounting/subscriptions/${made.id}`));
    expect(done.periods!.map((p) => [p.status, p.amount, p.note])).toEqual([
      ['INVOICED', '120.00', null],
      ['INVOICED', '120.00', null],
    ]);
    // A one-day period reads as its day.
    const invoice = ok<{ items: { description: string }[] }>(await api.get(`/api/v1/invoices/${done.periods![0].invoice!.id}`));
    expect(invoice.items[0].description).toMatch(/^Water cans, \d{1,2} [A-Z][a-z]{2} \d{4}$/);
    expect(done.status).toBe('ENDED');
  });
});
