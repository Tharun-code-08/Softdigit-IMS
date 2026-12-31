import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Response } from 'supertest';
import { TenantUsageService } from '../src/common/observability/tenant-usage.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

/**
 * A payment that settles an invoice records a usage event of the company inside its own serializable transaction.
 * Background work of the same company records its own events at the same moment. Neither changes anything the other
 * needs, so counting must never be a reason to refuse the payment.
 */
describe('Payments while usage is being counted (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let usage: TenantUsageService;
  jest.setTimeout(180_000);
  const sys = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);
  const ok = <T>(res: Response, status: number): T => {
    if (res.status !== status) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    usage = app.get(TenantUsageService, { strict: false });
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  /**
   * A serializable transaction that takes its snapshot now, and records one event of the company when it is told to.
   * The event is recorded inside the callback: PrismaService sends what is called from elsewhere to another connection.
   */
  const recorder = async (companyId: string) => {
    let begin!: () => void;
    const told = new Promise<void>((resolve) => (begin = resolve));
    let opened!: () => void;
    const open = new Promise<void>((resolve) => (opened = resolve));
    const ended = prisma.$transaction(
      async (tx) => {
        await tx.company.findUniqueOrThrow({ where: { id: companyId } });
        opened();
        await told;
        await usage.record({ companyId, eventKey: `beside:${randomUUID()}`, category: 'transaction', metric: 'emitted_events', dimensions: {} }, tx);
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30_000 },
    );
    ended.catch(() => undefined);
    await Promise.race([open, ended]);
    return () => {
      begin();
      return ended;
    };
  };

  it('records an event beside others of the company that were recorded at the same moment', async () => {
    if (!E2E_DB_ENABLED) return;
    const [busy, quiet] = [await seedWorkflowMasterData(app), await seedWorkflowMasterData(app)];
    const { companyId } = quiet;
    await sys(async () => {
      // A company PostgreSQL has no statistics of, beside one with many events: it then finds an event of the quiet
      // company by going through all of that company's events, so it meets those that others are recording.
      const filler = `filler:${randomUUID()}:`;
      await prisma.tenantUsageEvent.createMany({
        data: Array.from({ length: 3000 }, (_, i) => ({ companyId: busy.companyId, eventKey: `${filler}${i}`, category: 'transaction', metric: 'filler', dimensions: {}, processedAt: new Date() })),
      });
      await prisma.tenantUsageEvent.deleteMany({ where: { companyId } });
      await prisma.$executeRaw`ANALYZE tenant_usage_events`;
      // As in daily use: the company already asks for a new count, so nobody changes that row.
      await usage.markSnapshotDirty(companyId);
      const payment = await recorder(companyId);
      const second = await recorder(companyId);
      const first = await recorder(companyId);
      await first();
      await second();
      await payment();
      expect(await prisma.tenantUsageEvent.count({ where: { companyId, eventKey: { startsWith: 'beside:' } } })).toBe(3);
      await prisma.tenantUsageEvent.deleteMany({ where: { companyId: busy.companyId, eventKey: { startsWith: filler } } });
    });
  });

  /**
   * What a count does to its company's row when it takes it. The lease keeps the app's own counter away from the
   * company, so that only the test changes the row.
   */
  const takenByACount = (companyId: string) => {
    const taken = { claimId: randomUUID(), leaseExpiresAt: new Date(Date.now() + 3_600_000) };
    return prisma.tenantUsageSnapshot.upsert({ where: { companyId }, create: { companyId, ...taken }, update: taken });
  };
  const recordedBeside = (companyId: string) => prisma.tenantUsageEvent.count({ where: { companyId, eventKey: { startsWith: 'beside:' } } });

  it('records events of the same moment while the company is being counted', async () => {
    if (!E2E_DB_ENABLED) return;
    const { companyId } = await seedWorkflowMasterData(app);
    await sys(async () => {
      await takenByACount(companyId);
      const payment = await recorder(companyId);
      const job = await recorder(companyId);
      await job();
      await payment();
      expect(await recordedBeside(companyId)).toBe(2);
    });
  });

  it('records an event although a count takes the company while the transaction runs', async () => {
    if (!E2E_DB_ENABLED) return;
    const { companyId } = await seedWorkflowMasterData(app);
    await sys(async () => {
      await takenByACount(companyId);
      const payment = await recorder(companyId);
      await takenByACount(companyId);
      await payment();
      expect(await recordedBeside(companyId)).toBe(1);
    });
  });

  const invoiceOf = async (ctx: WorkflowContext) => {
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const so = ok<{ id: string; totalValue: string }>(
      await api.post('/api/v1/sales-orders').send({
        shopId: ctx.shopId,
        orderDate: today,
        customerId: ctx.customerId,
        items: [{ productId: ctx.productId, quantity: 1, unitPrice: 100, discountAmount: 0, taxRate: 0.18 }],
      }),
      201,
    );
    ok(await api.post(`/api/v1/sales-orders/${so.id}/confirm`), 201);
    const res = ok<{ invoice?: { id: string }; id?: string }>(
      await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, salesOrderId: so.id, invoiceDate: today, totalValue: Number(so.totalValue) }),
      201,
    );
    return { id: (res.invoice?.id ?? res.id) as string, total: Number(so.totalValue) };
  };
  const pay = (ctx: WorkflowContext, invoice: { id: string; total: number }) =>
    authed(app, ctx.token).post('/api/v1/payments').send({ invoiceId: invoice.id, amount: invoice.total, receiptDate: todayDateString(), method: 'CASH' });

  /** Runs `work` while the company's background jobs and the counter itself keep going. */
  const whileCounting = async <T>(companyId: string, work: () => Promise<T>): Promise<T> => {
    let going = true;
    let jobs = 0;
    const loops = Array.from({ length: 4 }, async (_, i) => {
      while (going) {
        // A job refused by another job is not what this test is about; it is only here to be counted.
        await usage
          .trackOperation({ companyId, key: `load-${i}-${randomUUID()}`, category: 'job', jobType: 'load', correlationId: randomUUID() }, async () => undefined)
          .then(() => jobs++, () => undefined);
      }
    });
    const counter = (async () => {
      while (going) await sys(() => usage.aggregateBatch()).catch(() => undefined);
    })();
    try {
      return await work();
    } finally {
      going = false;
      await Promise.all([...loops, counter]);
      expect(jobs).toBeGreaterThan(0);
    }
  };

  it('accepts every payment, each on its own invoice, and counts each one once', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const invoices: Array<{ id: string; total: number }> = [];
    for (let i = 0; i < 15; i++) invoices.push(await invoiceOf(ctx));

    const statuses = await whileCounting(ctx.companyId, async () => {
      const seen: number[] = [];
      for (const invoice of invoices) seen.push((await pay(ctx, invoice)).status);
      return seen;
    });

    expect(statuses).toEqual(invoices.map(() => 201));
    const settled = await sys(() => prisma.invoiceHeader.findMany({ where: { id: { in: invoices.map((i) => i.id) } }, include: { payments: true } }));
    expect(settled.map((i) => [i.status, Number(i.paidValue), i.payments.length])).toEqual(invoices.map((i) => ['PAID', i.total, 1]));
    const events = await sys(() => prisma.outboxEvent.findMany({ where: { companyId: ctx.companyId, eventType: 'invoice.paid' } }));
    expect(events).toHaveLength(invoices.length);
    expect(await sys(() => prisma.tenantUsageEvent.count({ where: { companyId: ctx.companyId, eventKey: { in: events.map((e) => `outbox:${e.eventId}`) } } }))).toBe(invoices.length);
  });

  it('still takes only one of two full payments of the same invoice', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const invoices: Array<{ id: string; total: number }> = [];
    for (let i = 0; i < 5; i++) invoices.push(await invoiceOf(ctx));

    await whileCounting(ctx.companyId, async () => {
      for (const invoice of invoices) {
        const statuses = (await Promise.all([pay(ctx, invoice), pay(ctx, invoice)])).map((r) => r.status);
        expect(statuses.filter((s) => s === 201)).toHaveLength(1);
        expect([400, 409]).toContain(statuses.find((s) => s !== 201));
      }
    });

    const settled = await sys(() => prisma.invoiceHeader.findMany({ where: { id: { in: invoices.map((i) => i.id) } }, include: { payments: true } }));
    expect(settled.map((i) => [i.status, Number(i.paidValue), i.payments.length])).toEqual(invoices.map((i) => ['PAID', i.total, 1]));
  });
});
