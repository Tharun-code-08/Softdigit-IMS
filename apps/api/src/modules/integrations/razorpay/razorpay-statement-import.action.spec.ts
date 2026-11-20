import { BadRequestException } from '@nestjs/common';
import type { RazorpayAccess } from '@/common/integrations/razorpay/razorpay-api';
import { ENTRIES_PER_RUN } from '@/common/integrations/razorpay/razorpay-settlements';
import { policyFor, runConnector } from '@/common/workflow-engine/connectors/connector-test-kit';
import type { PrismaService } from '@/prisma/prisma.service';
import { FIRST_RUN_SECONDS, LOOKBACK_SECONDS, RazorpayStatementImportAction, SETTLE_SECONDS } from './razorpay-statement-import.action';

const COMPANY = '00000000-0000-4000-8000-000000000001';
const CONNECTION = '00000000-0000-4000-8000-0000000000aa';
const SYNC = '00000000-0000-4000-8000-0000000000e1';
const USER = '00000000-0000-4000-8000-0000000000d1';
const SHOP = '00000000-0000-4000-8000-0000000000c1';
const BANK = '00000000-0000-4000-8000-0000000000b1';
const NOW = new Date('2026-11-17T10:00:00Z');
const TO = NOW.getTime() / 1000 - SETTLE_SECONDS;
const CURSOR = new Date('2026-11-17T09:00:00Z');
const AT = Date.UTC(2026, 10, 17, 8, 0, 0) / 1000;

type Entry = { id: string; created_at: number } & Record<string, unknown>;

/** Razorpay's list: the entries made from `from` to `to` (both inclusive), newest first, `count` of them after `skip`. */
function listPage(all: readonly Entry[], q: URLSearchParams): Entry[] {
  const from = Number(q.get('from') ?? 0);
  const to = Number(q.get('to') ?? Number.MAX_SAFE_INTEGER);
  const skip = Number(q.get('skip') ?? 0);
  const count = Number(q.get('count') ?? 10);
  return all
    .filter((e) => e.created_at >= from && e.created_at <= to)
    .sort((a, b) => b.created_at - a.created_at || b.id.localeCompare(a.id))
    .slice(skip, skip + count);
}

const PAYMENT: Entry = { id: 'pay_1', amount: 10000, currency: 'INR', status: 'captured', method: 'upi', created_at: AT };
const SETTLEMENT: Entry = { id: 'setl_1', amount: 9764, fees: 236, tax: 36, utr: 'UTR1', status: 'processed', created_at: AT + 60 };

function setup(
  opts: {
    cursorAt?: Date | null;
    payments?: Entry[];
    refunds?: Entry[];
    settlements?: Entry[];
    importFeed?: jest.Mock;
    user?: boolean;
    permissions?: string[];
    accounting?: boolean;
  } = {},
) {
  const requests: { path: string; query: Record<string, string> }[] = [];
  const lists: Record<string, Entry[]> = { '/payments': opts.payments ?? [PAYMENT], '/refunds': opts.refunds ?? [], '/settlements': opts.settlements ?? [SETTLEMENT] };
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  const fetch = jest.fn(async (url: unknown) => {
    const u = new URL(String(url));
    const path = u.pathname.replace('/v1', '');
    requests.push({ path, query: Object.fromEntries(u.searchParams) });
    if (!lists[path]) return json(404, {});
    const items = listPage(lists[path], u.searchParams);
    return json(200, { entity: 'collection', count: items.length, items });
  });
  const importFeed = opts.importFeed ?? jest.fn(async (_u: unknown, _c: string, _id: string, feed: { rows: unknown[] }) => ({ import: { id: 'imp-1' }, imported: feed.rows.length, duplicates: 0 }));
  const syncUpdates: Record<string, unknown>[] = [];
  let cursorAt = opts.cursorAt === undefined ? CURSOR : opts.cursorAt;
  const role = { name: 'OWNER', permissions: opts.permissions ?? ['accounting:bank'] };
  const prisma = {
    integrationSync: {
      findFirst: jest.fn(async () => ({ id: SYNC, cursorAt, createdById: USER })),
      update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        syncUpdates.push(data);
        if (data.cursorAt !== undefined) cursorAt = data.cursorAt as Date;
      }),
    },
    user: { findFirst: jest.fn(async () => (opts.user === false ? null : { id: USER, email: 'owner@acme.test', shopId: SHOP, role })) },
    shop: { findMany: jest.fn(async () => [{ id: SHOP }]) },
    // The sync creator acts through their ACTIVE membership in the company.
    companyMembership: { findUnique: jest.fn(async () => (opts.user === false ? null : { status: 'ACTIVE', defaultShopId: SHOP, role })) },
  };
  const access: RazorpayAccess = { credentials: async () => ({ keyId: 'rzp_test_AbCdEf123456', keySecret: 'S3cretKey' }) };
  const action = new RazorpayStatementImportAction(
    {
      prisma: prisma as unknown as PrismaService,
      connections: async (name) => (name === 'rzp' ? { id: CONNECTION, kind: 'RAZORPAY', baseUrl: 'https://api.razorpay.com', headers: {}, razorpay: access } : null),
      policy: policyFor('api.razorpay.com'),
      http: () => ({ resolve: async () => [{ address: '93.184.216.34', family: 4 }], fetch: fetch as never }),
      bankAccounts: { importFeed },
      modules: { isEnabled: jest.fn(async () => opts.accounting ?? true) },
    },
    () => NOW,
  );
  const run = () => runConnector(action, { connection: 'rzp', bankAccountId: BANK }, { companyId: COMPANY, syncId: SYNC });
  const keys = () => importFeed.mock.calls.flatMap((c) => (c[3] as { rows: { key: string }[] }).rows.map((r) => r.key));
  return { run, requests, importFeed, syncUpdates, keys, lists };
}

describe('RazorpayStatementImportAction', () => {
  it("imports the window's payments, refunds and settlements into the clearing account as the sync's creator, and moves the cursor", async () => {
    const t = setup();
    expect(await t.run()).toEqual({ performed: true, detail: 'razorpay: imported 4 new lines (1 payment, 0 refunds, 1 settlement read)' });
    const from = String(CURSOR.getTime() / 1000 - LOOKBACK_SECONDS);
    // First: does any kind hold more than one run reads? None does, so each is read whole.
    expect(t.requests.map((r) => [r.path, r.query.from, r.query.to, r.query.count])).toEqual([
      ['/payments', from, String(TO), '1'],
      ['/refunds', from, String(TO), '1'],
      ['/settlements', from, String(TO), '1'],
      ['/payments', from, String(TO), '100'],
      ['/refunds', from, String(TO), '100'],
      ['/settlements', from, String(TO), '100'],
    ]);
    expect(t.requests[0].query.skip).toBe(String(ENTRIES_PER_RUN));
    const [user, company, bank, feed] = t.importFeed.mock.calls[0];
    expect(user).toMatchObject({ id: USER, companyId: COMPANY });
    expect([company, bank]).toEqual([COMPANY, BANK]);
    expect(feed).toMatchObject({ format: 'razorpay', name: 'Razorpay rzp 2026-11-14 to 2026-11-17' });
    expect(t.keys()).toEqual(['razorpay:payment:pay_1', 'razorpay:settlement:setl_1', 'razorpay:settlement:setl_1:fee', 'razorpay:settlement:setl_1:tax']);
    expect(t.syncUpdates).toEqual([{ cursorAt: new Date(TO * 1000), cursorId: null }]);
  });

  it('takes in a refund once it is made, pending or processed, but not one that failed', async () => {
    const t = setup({
      settlements: [],
      refunds: [
        { id: 'rfnd_1', payment_id: 'pay_1', amount: 2000, status: 'pending', created_at: AT + 10 },
        { id: 'rfnd_2', payment_id: 'pay_1', amount: 1000, status: 'processed', created_at: AT + 20 },
        { id: 'rfnd_3', payment_id: 'pay_1', amount: 500, status: 'failed', created_at: AT + 30 },
      ],
    });
    await t.run();
    expect(t.keys()).toEqual(['razorpay:payment:pay_1', 'razorpay:refund:rfnd_1', 'razorpay:refund:rfnd_2']);
  });

  it('says when the window brought nothing new, and reads a month back on its first run', async () => {
    const t = setup({ cursorAt: null, importFeed: jest.fn(async () => ({ import: null, imported: 0, duplicates: 4 })) });
    expect((await t.run()).detail).toBe('razorpay: nothing new (1 payment, 0 refunds, 1 settlement read)');
    expect(t.requests[0].query.from).toBe(String(TO - FIRST_RUN_SECONDS));
  });

  it('reads a busy month whole, a stretch a run, so every payment and settlement in it comes in', async () => {
    const start = TO - FIRST_RUN_SECONDS;
    // 1,800 payments and 30 daily settlements in the month before the first run: one run reads at most 1,000 of a kind.
    const payments = Array.from({ length: 1800 }, (_, i) => ({ id: `pay_${String(i).padStart(4, '0')}`, amount: 100, currency: 'INR', status: 'captured', created_at: start + 600 + i * 1400 }));
    const settlements = Array.from({ length: 30 }, (_, i) => ({ id: `setl_${String(i).padStart(2, '0')}`, amount: 5000, fees: 0, tax: 0, status: 'processed', created_at: start + 3600 + i * 86_000 }));
    const t = setup({ cursorAt: null, payments, settlements });
    const cursors: number[] = [];
    for (let runs = 0; runs < 10; runs += 1) {
      expect((await t.run()).performed).toBe(true);
      const update = t.syncUpdates.at(-1)!;
      cursors.push((update.cursorAt as Date).getTime() / 1000);
      if (!update.nextRunAt) break;
    }
    expect(cursors.length).toBeGreaterThanOrEqual(2);
    expect(new Set(cursors).size).toBe(cursors.length);
    expect(cursors.at(-1)).toBe(TO);
    // The feed is keyed, so a line read twice comes in once; here each was read, none skipped.
    const keys = new Set(t.keys());
    for (const p of payments) expect(keys.has(`razorpay:payment:${p.id}`)).toBe(true);
    for (const s of settlements) expect(keys.has(`razorpay:settlement:${s.id}`)).toBe(true);
  });

  it('reads a quiet kind over its whole look back even when payments are busy: a settlement processed later still comes in', async () => {
    const cursor = CURSOR.getTime() / 1000;
    // 1,100 payments in the three days before the cursor: more than a run reads with the new ones.
    const payments = Array.from({ length: 1100 }, (_, i) => ({ id: `pay_${String(i).padStart(4, '0')}`, amount: 100, currency: 'INR', status: 'captured', created_at: cursor - LOOKBACK_SECONDS + 60 + i * 200 }));
    // A settlement made two days before the cursor, still being processed when first read.
    const settlement = { id: 'setl_late', amount: 5000, fees: 0, tax: 0, utr: 'UTRLATE', status: 'created', created_at: cursor - 2 * 86_400 };
    const t = setup({ payments, settlements: [settlement] });
    await t.run();
    expect(t.keys()).not.toContain('razorpay:settlement:setl_late');
    const reads = t.requests.filter((r) => r.query.count === '100');
    expect(reads.find((r) => r.path === '/settlements')!.query.from).toBe(String(cursor - LOOKBACK_SECONDS));
    expect(Number(reads.find((r) => r.path === '/payments')!.query.from)).toBeGreaterThan(cursor - LOOKBACK_SECONDS);
    // Processed since: the next run reads it again, over the whole look back, and takes it in.
    t.lists['/settlements'][0].status = 'processed';
    await t.run();
    expect(t.keys()).toContain('razorpay:settlement:setl_late');
  });

  it('stops for a person when the bank account is gone or inactive, without moving the cursor', async () => {
    const t = setup({
      importFeed: jest.fn(async () => {
        throw new BadRequestException('The bank account is inactive');
      }),
    });
    expect(await t.run()).toEqual({ performed: false, retryable: false, detail: 'razorpay: the bank account: The bank account is inactive' });
    expect(t.syncUpdates).toEqual([]);
  });

  it('retries a database failure with the cursor where it was', async () => {
    const t = setup({
      importFeed: jest.fn(async () => {
        throw new Error('connection reset');
      }),
    });
    expect(await t.run()).toMatchObject({ performed: false, retryable: true });
    expect(t.syncUpdates).toEqual([]);
  });

  it('needs an active user who made the sync and may still import bank statements, with Accounting on', async () => {
    expect(await setup({ user: false }).run()).toMatchObject({ performed: false, retryable: false, detail: expect.stringContaining('can no longer act for the company') });
    const refused = setup({ permissions: ['accounting:read'] });
    expect(await refused.run()).toMatchObject({ performed: false, retryable: false, detail: expect.stringContaining('may not import bank statements (accounting:bank)') });
    expect(refused.importFeed).not.toHaveBeenCalled();
    const off = setup({ accounting: false });
    expect(await off.run()).toEqual({ performed: false, retryable: false, detail: 'razorpay: Accounting is turned off for this company' });
    expect(off.importFeed).not.toHaveBeenCalled();
    expect(off.syncUpdates).toEqual([]);
  });
});
