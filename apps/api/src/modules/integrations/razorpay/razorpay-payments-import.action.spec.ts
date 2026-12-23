import { BadRequestException, ConflictException, InternalServerErrorException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { RazorpayAccess } from '@/common/integrations/razorpay/razorpay-api';
import { RAZORPAY_PAYMENT_LINK } from '@/common/integrations/razorpay/razorpay-payment-links';
import { PAYMENTS_PER_RUN, RAZORPAY_PAYMENT } from '@/common/integrations/razorpay/razorpay-payments';
import { policyFor, runConnector } from '@/common/workflow-engine/connectors/connector-test-kit';
import type { PrismaService } from '@/prisma/prisma.service';
import { FIRST_RUN_SECONDS, LOOKBACK_SECONDS, RazorpayPaymentsImportAction, SETTLE_SECONDS } from './razorpay-payments-import.action';

const COMPANY = '00000000-0000-4000-8000-000000000001';
const CONNECTION = '00000000-0000-4000-8000-0000000000aa';
const SYNC = '00000000-0000-4000-8000-0000000000e1';
const USER = '00000000-0000-4000-8000-0000000000d1';
const SHOP = '00000000-0000-4000-8000-0000000000c1';
const INV1 = '00000000-0000-4000-8000-0000000000f1';
const INV2 = '00000000-0000-4000-8000-0000000000f2';
const NOW = new Date('2026-11-17T10:00:00Z');
const NOW_S = NOW.getTime() / 1000;
const TO = NOW_S - SETTLE_SECONDS;
const CURSOR = new Date('2026-11-17T09:00:00Z');
const CURSOR_S = CURSOR.getTime() / 1000;
/** 2026-11-16T20:00:00Z: already the 17th in India. */
const PAID_AT = Date.UTC(2026, 10, 16, 20, 0, 0) / 1000;

type Row = { id: string; entity: string; localId: string; externalId: string; detail: Record<string, unknown> };
type Invoice = { id: string; invoiceNumber: string; status: string; currency: string; total: number; paid?: number; credited?: number };
type Payment = { id: string; amount: number; currency?: string; status?: string; method?: string; created_at: number; notes?: Record<string, string> | [] };

/** Razorpay's list: the entries made from `from` to `to` (both inclusive), newest first, `count` of them after `skip`. */
function listPage<T extends { id: string; created_at: number }>(all: readonly T[], q: URLSearchParams): T[] {
  const from = Number(q.get('from') ?? 0);
  const to = Number(q.get('to') ?? Number.MAX_SAFE_INTEGER);
  const skip = Number(q.get('skip') ?? 0);
  const count = Number(q.get('count') ?? 10);
  return all
    .filter((e) => e.created_at >= from && e.created_at <= to)
    .sort((a, b) => b.created_at - a.created_at || b.id.localeCompare(a.id))
    .slice(skip, skip + count);
}

function setup(
  opts: {
    invoices?: Invoice[];
    linkRows?: Omit<Row, 'id'>[];
    linkPayments?: { payment_id: string; amount: number; status: string; created_at: number }[];
    linkStatus?: string;
    /** Runs while Razorpay answers for the link: the invoice sync replacing it at that moment, say. */
    onLinkRead?: (rows: Row[]) => void;
    payments?: Payment[];
    cursorAt?: Date | null;
    create?: jest.Mock;
    user?: boolean;
    permissions?: string[];
  } = {},
) {
  const rows: Row[] = (opts.linkRows ?? []).map((r, i) => ({ id: `row-${i}`, ...r }));
  const requests: { path: string; query: Record<string, string> }[] = [];
  /** Every payment Razorpay listed in a page the action read (not the one-entry checks). */
  const listed: string[] = [];
  const all = (opts.payments ?? []).map((p) => ({ currency: 'INR', status: 'captured', method: 'upi', notes: [], ...p }));
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  const fetch = jest.fn(async (url: unknown) => {
    const u = new URL(String(url));
    const path = u.pathname.replace('/v1', '');
    requests.push({ path, query: Object.fromEntries(u.searchParams) });
    if (path === '/payment_links/plink_1') {
      opts.onLinkRead?.(rows);
      return json(200, { id: 'plink_1', reference_id: INV1, status: opts.linkStatus ?? 'paid', amount: 11800, amount_paid: 11800, short_url: 'https://rzp.io/i/L1', payments: opts.linkPayments ?? [] });
    }
    if (path === '/payments') {
      const page = listPage(all, u.searchParams);
      if (u.searchParams.get('count') !== '1') listed.push(...page.map((p) => p.id));
      return json(200, { entity: 'collection', count: page.length, items: page });
    }
    return json(404, { error: { description: 'not found' } });
  });
  let receipts = 0;
  const create =
    opts.create ??
    jest.fn(async () => {
      receipts += 1;
      return { id: `rcpt-${receipts}`, receiptNumber: `RCPT-000${receipts}` };
    });
  const syncUpdates: Record<string, unknown>[] = [];
  let cursorAt = opts.cursorAt === undefined ? CURSOR : opts.cursorAt;
  const invoices = opts.invoices ?? [{ id: INV1, invoiceNumber: 'INV-0042', status: 'ISSUED', currency: 'INR', total: 118 }];
  const role = { name: 'OWNER', permissions: opts.permissions ?? ['shop:write'] };
  const prisma = {
    integrationSync: {
      findFirst: jest.fn(async () => ({ id: SYNC, cursorAt, createdById: USER })),
      update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        syncUpdates.push(data);
        if (data.cursorAt !== undefined) cursorAt = data.cursorAt as Date;
      }),
    },
    integrationLink: {
      // Copies, as the database returns them.
      findMany: jest.fn(async ({ where }: { where: { entity: string; externalId?: { in: string[] } } }) => rows.filter((r) => r.entity === where.entity && (!where.externalId || where.externalId.in.includes(r.externalId))).map((r) => ({ ...r, detail: { ...r.detail } }))),
      findUnique: jest.fn(async ({ where }: { where: { connectionId_entity_externalId: { entity: string; externalId: string } } }) =>
        rows.find((r) => r.entity === where.connectionId_entity_externalId.entity && r.externalId === where.connectionId_entity_externalId.externalId) ?? null,
      ),
      create: jest.fn(async ({ data }: { data: Omit<Row, 'id'> }) => {
        if (rows.some((r) => r.entity === data.entity && r.externalId === data.externalId)) {
          throw new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'test' });
        }
        rows.push({ ...data, id: `row-${rows.length}` });
      }),
      updateMany: jest.fn(async ({ where, data }: { where: { id: string; externalId: string }; data: Partial<Row> }) => {
        const row = rows.find((r) => r.id === where.id && r.externalId === where.externalId);
        if (row) Object.assign(row, data);
        return { count: row ? 1 : 0 };
      }),
    },
    invoiceHeader: {
      findFirst: jest.fn(async ({ where }: { where: { id: string } }) => {
        const inv = invoices.find((i) => i.id === where.id);
        return inv
          ? {
              id: inv.id,
              invoiceNumber: inv.invoiceNumber,
              status: inv.status,
              currency: inv.currency,
              totalValue: new Prisma.Decimal(inv.total),
              paidValue: new Prisma.Decimal(inv.paid ?? 0),
              creditedValue: new Prisma.Decimal(inv.credited ?? 0),
            }
          : null;
      }),
    },
    user: { findFirst: jest.fn(async () => (opts.user === false ? null : { id: USER, email: 'owner@acme.test', shopId: SHOP, role })) },
    shop: { findMany: jest.fn(async () => [{ id: SHOP }]) },
    // The sync creator acts through their ACTIVE membership in the company.
    companyMembership: { findUnique: jest.fn(async () => (opts.user === false ? null : { status: 'ACTIVE', defaultShopId: SHOP, role })) },
  };
  const access: RazorpayAccess = { credentials: async () => ({ keyId: 'rzp_test_AbCdEf123456', keySecret: 'S3cretKey' }) };
  const action = new RazorpayPaymentsImportAction(
    {
      prisma: prisma as unknown as PrismaService,
      connections: async (name) => (name === 'rzp' ? { id: CONNECTION, kind: 'RAZORPAY', baseUrl: 'https://api.razorpay.com', headers: {}, razorpay: access } : null),
      policy: policyFor('api.razorpay.com'),
      http: () => ({ resolve: async () => [{ address: '93.184.216.34', family: 4 }], fetch: fetch as never }),
      payments: { create },
    },
    () => NOW,
  );
  const run = (connection = 'rzp') => runConnector(action, { connection }, { companyId: COMPANY, syncId: SYNC });
  const paymentRows = () => rows.filter((r) => r.entity === RAZORPAY_PAYMENT);
  return { run, create, rows, paymentRows, requests, listed, syncUpdates, invoiceReads: prisma.invoiceHeader.findFirst };
}

const linkRow = (detail: Record<string, unknown> = {}) => ({
  entity: RAZORPAY_PAYMENT_LINK,
  localId: INV1,
  externalId: 'plink_1',
  detail: { referenceId: INV1, generation: 1, amount: 11800, status: 'created', shortUrl: 'https://rzp.io/i/L1', ...detail },
});

describe('RazorpayPaymentsImportAction', () => {
  it("records a payment made through the invoice's link once, as a Razorpay receipt dated the day it was paid in India", async () => {
    const t = setup({ linkRows: [linkRow()], linkPayments: [{ payment_id: 'pay_A1', amount: 11800, status: 'captured', created_at: PAID_AT }] });
    expect(await t.run()).toEqual({ performed: true, detail: 'razorpay: recorded 1 payment(s): pay_A1 → RCPT-0001 on INV-0042 (₹118.00)' });
    expect(t.create).toHaveBeenCalledTimes(1);
    expect(t.create.mock.calls[0][0]).toMatchObject({ id: USER, companyId: COMPANY });
    expect(t.create.mock.calls[0][1]).toEqual({
      invoiceId: INV1,
      amount: 118,
      receiptDate: '2026-11-17',
      method: 'Razorpay',
      reference: 'pay_A1',
      remarks: 'Razorpay payment pay_A1 (link https://rzp.io/i/L1)',
      idempotencyKey: 'razorpay-payment:pay_A1',
    });
    expect(t.paymentRows()).toEqual([expect.objectContaining({ localId: 'rcpt-1', externalId: 'pay_A1', detail: expect.objectContaining({ receiptNumber: 'RCPT-0001', amount: 11800 }) })]);
    // The link is paid and every payment on it recorded: the next run need not look at it again.
    expect(t.rows.find((r) => r.entity === RAZORPAY_PAYMENT_LINK)!.detail).toMatchObject({ status: 'paid', recorded: true });

    // The same payment in the payments list on the same run, or again on the next, is not recorded twice.
    const again = setup({
      linkRows: [linkRow()],
      linkPayments: [{ payment_id: 'pay_A1', amount: 11800, status: 'captured', created_at: PAID_AT }],
      payments: [{ id: 'pay_A1', amount: 11800, created_at: PAID_AT }],
    });
    await again.run();
    await again.run();
    expect(again.create).toHaveBeenCalledTimes(1);
  });

  it("leaves a link row the invoice sync replaced while the run read it: the new link's state is not the run's to write", async () => {
    const t = setup({
      linkRows: [linkRow()],
      linkPayments: [{ payment_id: 'pay_A2', amount: 11800, status: 'captured', created_at: PAID_AT }],
      onLinkRead: (rows) => Object.assign(rows[0], { externalId: 'plink_2', detail: { referenceId: INV1, generation: 2, amount: 5000, status: 'created', shortUrl: 'https://rzp.io/i/L2' } }),
    });
    await t.run();
    // The payment through the old link is recorded…
    expect(t.paymentRows().map((r) => r.externalId)).toEqual(['pay_A2']);
    // …and the row still stands for the new, open link.
    expect(t.rows[0]).toMatchObject({ externalId: 'plink_2', detail: { generation: 2, status: 'created' } });
    expect(t.rows[0].detail.recorded).toBeUndefined();
  });

  it("records another payment only when its notes name one of the company's invoices, and lists the rest by id", async () => {
    const t = setup({
      invoices: [
        { id: INV1, invoiceNumber: 'INV-0042', status: 'ISSUED', currency: 'INR', total: 118 },
        { id: INV2, invoiceNumber: 'INV-0043', status: 'PARTIALLY_PAID', currency: 'INR', total: 500, paid: 200 },
      ],
      payments: [
        { id: 'pay_B1', amount: 30000, created_at: PAID_AT, notes: { invoice_id: INV2 } },
        { id: 'pay_B2', amount: 5000, created_at: PAID_AT + 1 },
        { id: 'pay_B3', amount: 5000, created_at: PAID_AT + 2, status: 'authorized', notes: { invoice_id: INV1 } },
        { id: 'pay_B4', amount: 5000, created_at: PAID_AT + 3, notes: { invoice_id: 'INV-0042' } },
        { id: 'pay_B5', amount: 5000, created_at: PAID_AT + 4, notes: { invoice_id: '00000000-0000-4000-8000-0000000000ff' } },
      ],
    });
    const res = await t.run();
    expect(res.performed).toBe(true);
    expect(res.detail).toBe(
      'razorpay: recorded 1 payment(s): pay_B1 → RCPT-0001 on INV-0043 (₹300.00); ' +
        "not recorded: pay_B4 (its notes name invoice INV-0042, not one of this company's), pay_B5 (invoice 00000000-0000-4000-8000-0000000000ff is not one of this company's); " +
        '1 payment(s) name no invoice, record by hand: pay_B2',
    );
    // Not captured yet: not recorded, and not reported either.
    expect(t.create).toHaveBeenCalledTimes(1);
    expect(t.create.mock.calls[0][1]).toMatchObject({ invoiceId: INV2, amount: 300, remarks: 'Razorpay payment pay_B1 (upi)' });
  });

  it('never records more than is owed, nor anything on a settled or void invoice', async () => {
    const t = setup({
      invoices: [
        { id: INV1, invoiceNumber: 'INV-0042', status: 'ISSUED', currency: 'INR', total: 118, credited: 18 },
        { id: INV2, invoiceNumber: 'INV-0043', status: 'PAID', currency: 'INR', total: 500, paid: 500 },
      ],
      payments: [
        { id: 'pay_C1', amount: 15000, created_at: PAID_AT, notes: { invoice_id: INV1 } },
        { id: 'pay_C2', amount: 5000, created_at: PAID_AT + 1, notes: { invoice_id: INV2 } },
      ],
    });
    const res = await t.run();
    expect(res.detail).toBe(
      'razorpay: recorded 1 payment(s): pay_C1 → RCPT-0001 on INV-0042 (₹100.00; ₹50.00 over the balance not recorded); ' +
        'not recorded: pay_C2 (₹50.00 for INV-0043, already settled; refund it or record it by hand)',
    );
    expect(t.create.mock.calls[0][1]).toMatchObject({ amount: 100 });
    const voided = setup({ invoices: [{ id: INV1, invoiceNumber: 'INV-0042', status: 'VOID', currency: 'INR', total: 118 }], payments: [{ id: 'pay_C3', amount: 100, created_at: PAID_AT, notes: { invoice_id: INV1 } }] });
    expect((await voided.run()).detail).toContain('pay_C3 (₹1.00 for INV-0042, which is void; refund it or record it by hand)');
    expect(voided.create).not.toHaveBeenCalled();
  });

  it('reports a payment the payment rules refuse, and keeps the link to look at again', async () => {
    const t = setup({
      linkRows: [linkRow()],
      linkPayments: [{ payment_id: 'pay_D1', amount: 11800, status: 'captured', created_at: PAID_AT }],
      create: jest.fn(async () => {
        throw new BadRequestException('Payments require a paid plan');
      }),
    });
    const res = await t.run();
    expect(res).toEqual({ performed: true, detail: 'razorpay: no new payments; not recorded: pay_D1 (not recorded on INV-0042: Payments require a paid plan)' });
    expect(t.paymentRows()).toEqual([]);
    expect(t.rows[0].detail).toMatchObject({ status: 'paid', recorded: false });
  });

  it('reads the invoice again and tries once more when another payment changed it at the same moment', async () => {
    const create = jest
      .fn()
      .mockRejectedValueOnce(new ConflictException('Invoice was modified by another payment. Please retry.'))
      .mockResolvedValueOnce({ id: 'rcpt-1', receiptNumber: 'RCPT-0001' });
    const t = setup({ payments: [{ id: 'pay_E1', amount: 11800, created_at: PAID_AT, notes: { invoice_id: INV1 } }], create });
    expect(await t.run()).toEqual({ performed: true, detail: 'razorpay: recorded 1 payment(s): pay_E1 → RCPT-0001 on INV-0042 (₹118.00)' });
    expect(create).toHaveBeenCalledTimes(2);
    expect(t.invoiceReads).toHaveBeenCalledTimes(2);
  });

  it('reports a payment a conflict keeps refusing (no bank account in the books, say) and goes on with the others and the cursor', async () => {
    const create = jest.fn(async (_user: unknown, dto: { reference: string }) => {
      if (dto.reference === 'pay_E2') throw new ConflictException('Add an active bank account to the chart of accounts before recording bank payments');
      return { id: 'rcpt-1', receiptNumber: 'RCPT-0001' };
    });
    const t = setup({
      invoices: [
        { id: INV1, invoiceNumber: 'INV-0042', status: 'ISSUED', currency: 'INR', total: 118 },
        { id: INV2, invoiceNumber: 'INV-0043', status: 'ISSUED', currency: 'INR', total: 118 },
      ],
      payments: [
        { id: 'pay_E2', amount: 11800, created_at: PAID_AT, notes: { invoice_id: INV1 } },
        { id: 'pay_E3', amount: 11800, created_at: PAID_AT + 1, notes: { invoice_id: INV2 } },
      ],
      create,
    });
    expect(await t.run()).toEqual({
      performed: true,
      detail:
        'razorpay: recorded 1 payment(s): pay_E3 → RCPT-0001 on INV-0043 (₹118.00); ' +
        'not recorded: pay_E2 (not recorded on INV-0042: Add an active bank account to the chart of accounts before recording bank payments)',
    });
    expect(t.syncUpdates).toEqual([{ cursorAt: new Date(TO * 1000), cursorId: null }]);
  });

  it('retries the run, with its cursor where it was, on a server error', async () => {
    const t = setup({
      payments: [{ id: 'pay_E4', amount: 11800, created_at: PAID_AT, notes: { invoice_id: INV1 } }],
      create: jest.fn(async () => {
        throw new InternalServerErrorException('database unavailable');
      }),
    });
    expect(await t.run()).toMatchObject({ performed: false, retryable: true });
    expect(t.syncUpdates).toEqual([]);
  });

  it('reads from a day before its cursor up to a minute ago, and a month back on its first run', async () => {
    const t = setup();
    await t.run();
    const from = String(CURSOR_S - LOOKBACK_SECONDS);
    // First: is there a payment past what one run reads? No, so the whole window is read.
    expect(t.requests.filter((r) => r.path === '/payments').map((r) => r.query)).toEqual([
      { from, to: String(TO), count: '1', skip: String(PAYMENTS_PER_RUN) },
      { from, to: String(TO), count: '100', skip: '0' },
    ]);
    expect(t.syncUpdates).toEqual([{ cursorAt: new Date(TO * 1000), cursorId: null }]);

    const first = setup({ cursorAt: null });
    await first.run();
    expect(first.requests[0].query.from).toBe(String(TO - FIRST_RUN_SECONDS));
  });

  it('reads a busy month whole, oldest first, a stretch a run, and records every payment in it once', async () => {
    // 2,500 payments in the month before the first run: more than two runs read.
    const start = TO - FIRST_RUN_SECONDS;
    const payments = Array.from({ length: 2500 }, (_, i) => ({ id: `pay_${String(i).padStart(4, '0')}`, amount: 100, created_at: start + 1000 + i * 1000, notes: { invoice_id: INV1 } }));
    const t = setup({ cursorAt: null, invoices: [{ id: INV1, invoiceNumber: 'INV-0042', status: 'ISSUED', currency: 'INR', total: 1_000_000 }], payments });
    const cursors: number[] = [];
    for (let runs = 0; runs < 10; runs += 1) {
      expect((await t.run()).performed).toBe(true);
      const update = t.syncUpdates.at(-1)!;
      cursors.push((update.cursorAt as Date).getTime() / 1000);
      if (!update.nextRunAt) break;
    }
    // Each run read no more than one run reads, and got further than the last.
    expect(cursors.length).toBeGreaterThanOrEqual(3);
    expect(cursors).toEqual([...cursors].sort((a, b) => a - b));
    expect(new Set(cursors).size).toBe(cursors.length);
    expect(cursors.at(-1)).toBe(TO);
    // Every payment was read, and recorded exactly once.
    expect(new Set(t.listed)).toEqual(new Set(payments.map((p) => p.id)));
    expect(t.create).toHaveBeenCalledTimes(2500);
    expect(new Set(t.create.mock.calls.map((c) => (c[1] as { reference: string }).reference)).size).toBe(2500);
  });

  it('keeps the most recent part of a busy look back, as much as one run reads, and every payment since the cursor', async () => {
    // 1,500 payments in the day before the cursor, read already, and 20 since: more than a run reads.
    const before = Array.from({ length: 1500 }, (_, i) => ({ id: `pay_old_${String(i).padStart(4, '0')}`, amount: 100, created_at: CURSOR_S - LOOKBACK_SECONDS + 10 + i * 50 }));
    const since = Array.from({ length: 20 }, (_, i) => ({ id: `pay_new_${i}`, amount: 100, created_at: CURSOR_S + 10 + i * 60 }));
    const t = setup({ payments: [...before, ...since] });
    expect((await t.run()).performed).toBe(true);
    const reads = t.requests.filter((r) => r.path === '/payments' && r.query.count === '100');
    const from = Number(reads[0].query.from);
    expect(from).toBeGreaterThan(CURSOR_S - LOOKBACK_SECONDS);
    expect(from).toBeLessThan(CURSOR_S);
    expect(reads.every((r) => r.query.to === String(TO))).toBe(true);
    // Every payment since the cursor, and the newest of the look back up to what one run reads.
    expect(t.listed).toEqual(expect.arrayContaining(since.map((p) => p.id)));
    expect(t.listed.length).toBeLessThanOrEqual(PAYMENTS_PER_RUN);
    expect(t.listed.length).toBeGreaterThan(PAYMENTS_PER_RUN - 5);
    expect(t.listed).toContain(before[before.length - 1].id);
    expect(t.syncUpdates).toEqual([{ cursorAt: new Date(TO * 1000), cursorId: null }]);
  });

  it('keeps the look back when only the look back and the new payments together hold more than a run reads', async () => {
    // 700 in the look back and 400 since: each fits a run, together they do not.
    const before = Array.from({ length: 700 }, (_, i) => ({ id: `pay_lb_${String(i).padStart(3, '0')}`, amount: 100, created_at: CURSOR_S - LOOKBACK_SECONDS + 100 + i * 120 }));
    const since = Array.from({ length: 400 }, (_, i) => ({ id: `pay_nw_${String(i).padStart(3, '0')}`, amount: 100, created_at: CURSOR_S + 1 + i * 8 }));
    const t = setup({ payments: [...before, ...since] });
    expect((await t.run()).performed).toBe(true);
    expect(t.listed).toEqual(expect.arrayContaining(since.map((p) => p.id)));
    // Most of the look back is read again (all of it would be 1,100), the most recent first.
    const lookedBack = t.listed.filter((id) => id.startsWith('pay_lb_'));
    expect(lookedBack.length).toBeGreaterThan(550);
    expect(lookedBack).toContain(before[before.length - 1].id);
    expect(t.listed.length).toBeLessThanOrEqual(PAYMENTS_PER_RUN);
    expect(t.syncUpdates).toEqual([{ cursorAt: new Date(TO * 1000), cursorId: null }]);
  });

  it('needs its sync, an active user who made it and may still record payments, and a Razorpay connection', async () => {
    expect(await setup({ user: false }).run()).toMatchObject({ performed: false, retryable: false, detail: expect.stringContaining('can no longer act for the company') });
    const refused = setup({ permissions: ['shop:read'], payments: [{ id: 'pay_G1', amount: 11800, created_at: PAID_AT, notes: { invoice_id: INV1 } }] });
    expect(await refused.run()).toMatchObject({ performed: false, retryable: false, detail: expect.stringContaining('may not record payments (shop:write or billing:write)') });
    expect(refused.create).not.toHaveBeenCalled();
    expect((await setup({ permissions: ['billing:write'] }).run()).performed).toBe(true);
    expect(await setup().run('other')).toEqual({ performed: false, detail: 'razorpay: no connection named other', retryable: false });
  });
});
