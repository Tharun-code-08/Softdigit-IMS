import { BadRequestException } from '@nestjs/common';
import type { RazorpayAccess } from '@/common/integrations/razorpay/razorpay-api';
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
const AT = Date.UTC(2026, 10, 17, 8, 0, 0) / 1000;

function setup(opts: { cursorAt?: Date | null; full?: 'payments' | 'settlements'; importFeed?: jest.Mock; user?: boolean } = {}) {
  const requests: { path: string; query: Record<string, string> }[] = [];
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  const fetch = jest.fn(async (url: unknown) => {
    const u = new URL(String(url));
    const path = u.pathname.replace('/v1', '');
    requests.push({ path, query: Object.fromEntries(u.searchParams) });
    const page = (items: unknown[]) => json(200, { entity: 'collection', count: items.length, items });
    if (path === '/payments') return page(opts.full === 'payments' ? Array.from({ length: 100 }, (_, i) => ({ id: `pay_${i}`, amount: 100, currency: 'INR', status: 'captured', created_at: AT + i })) : [{ id: 'pay_1', amount: 10000, currency: 'INR', status: 'captured', method: 'upi', created_at: AT }]);
    if (path === '/refunds') return page([]);
    if (path === '/settlements') return page(opts.full === 'settlements' ? Array.from({ length: 100 }, (_, i) => ({ id: `setl_${i}`, amount: 100, fees: 0, tax: 0, status: 'processed', created_at: AT + i })) : [{ id: 'setl_1', amount: 9764, fees: 236, tax: 36, utr: 'UTR1', status: 'processed', created_at: AT + 60 }]);
    return json(404, {});
  });
  const importFeed = opts.importFeed ?? jest.fn(async (_u: unknown, _c: string, _id: string, feed: { rows: unknown[] }) => ({ import: { id: 'imp-1' }, imported: feed.rows.length, duplicates: 0 }));
  const syncUpdates: Record<string, unknown>[] = [];
  const prisma = {
    integrationSync: {
      findFirst: jest.fn(async () => ({ id: SYNC, cursorAt: opts.cursorAt === undefined ? new Date('2026-11-17T09:00:00Z') : opts.cursorAt, createdById: USER })),
      update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => syncUpdates.push(data)),
    },
    user: { findFirst: jest.fn(async () => (opts.user === false ? null : { id: USER, email: 'owner@acme.test', shopId: SHOP, role: { name: 'OWNER', permissions: [] } })) },
    shop: { findMany: jest.fn(async () => [{ id: SHOP }]) },
    // The sync creator acts through their ACTIVE membership in the company.
    companyMembership: { findUnique: jest.fn(async () => (opts.user === false ? null : { status: 'ACTIVE', defaultShopId: SHOP, role: { name: 'OWNER', permissions: [] } })) },
  };
  const access: RazorpayAccess = { credentials: async () => ({ keyId: 'rzp_test_AbCdEf123456', keySecret: 'S3cretKey' }) };
  const action = new RazorpayStatementImportAction(
    {
      prisma: prisma as unknown as PrismaService,
      connections: async (name) => (name === 'rzp' ? { id: CONNECTION, kind: 'RAZORPAY', baseUrl: 'https://api.razorpay.com', headers: {}, razorpay: access } : null),
      policy: policyFor('api.razorpay.com'),
      http: () => ({ resolve: async () => [{ address: '93.184.216.34', family: 4 }], fetch: fetch as never }),
      bankAccounts: { importFeed },
    },
    () => NOW,
  );
  const run = () => runConnector(action, { connection: 'rzp', bankAccountId: BANK }, { companyId: COMPANY, syncId: SYNC });
  return { run, requests, importFeed, syncUpdates };
}

describe('RazorpayStatementImportAction', () => {
  it("imports the window's payments, refunds and settlements into the clearing account as the sync's creator, and moves the cursor", async () => {
    const t = setup();
    expect(await t.run()).toEqual({ performed: true, detail: 'razorpay: imported 4 new lines (1 payment, 0 refunds, 1 settlement read)' });
    const from = Date.parse('2026-11-17T09:00:00Z') / 1000 - LOOKBACK_SECONDS;
    expect(t.requests.map((r) => [r.path, r.query.from, r.query.to])).toEqual([
      ['/payments', String(from), String(TO)],
      ['/refunds', String(from), String(TO)],
      ['/settlements', String(from), String(TO)],
    ]);
    const [user, company, bank, feed] = t.importFeed.mock.calls[0];
    expect(user).toMatchObject({ id: USER, companyId: COMPANY });
    expect([company, bank]).toEqual([COMPANY, BANK]);
    expect(feed).toMatchObject({ format: 'razorpay', name: 'Razorpay rzp 2026-11-14 to 2026-11-17' });
    expect(feed.rows.map((r: { key: string }) => r.key)).toEqual(['razorpay:payment:pay_1', 'razorpay:settlement:setl_1', 'razorpay:settlement:setl_1:fee', 'razorpay:settlement:setl_1:tax']);
    expect(t.syncUpdates).toEqual([{ cursorAt: new Date(TO * 1000), cursorId: null }]);
  });

  it('says when the window brought nothing new, and reads a month back on its first run', async () => {
    const t = setup({ cursorAt: null, importFeed: jest.fn(async () => ({ import: null, imported: 0, duplicates: 4 })) });
    expect((await t.run()).detail).toBe('razorpay: nothing new (1 payment, 0 refunds, 1 settlement read)');
    expect(t.requests[0].query.from).toBe(String(TO - FIRST_RUN_SECONDS));
  });

  it('catches up a busy window at once, from the last entry of the kind that filled its read', async () => {
    const t = setup({ full: 'settlements' });
    await t.run();
    expect(t.requests.filter((r) => r.path === '/settlements')).toHaveLength(10);
    expect(t.syncUpdates).toEqual([{ cursorAt: new Date((AT + 99) * 1000), cursorId: null, nextRunAt: NOW }]);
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

  it('needs an active user who made the sync', async () => {
    expect(await setup({ user: false }).run()).toMatchObject({ performed: false, retryable: false, detail: expect.stringContaining('can no longer act for the company') });
  });
});
