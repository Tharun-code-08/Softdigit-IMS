import { beforeEach, describe, expect, it, vi } from 'vitest';

type Sent = { headers?: Record<string, string> };
type Body = Record<string, unknown>;
const h = vi.hoisted(() => ({
  phone: new Map<string, string>(),
  isFull: false,
  hasSignal: true,
  get: vi.fn<(path: string, config?: Sent) => Promise<{ data: unknown; headers?: object }>>(),
  post: vi.fn<(path: string, body?: unknown, config?: Sent) => Promise<{ data: unknown }>>(),
}));
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => h.phone.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      if (h.isFull) throw new Error('database or disk is full (code 13 SQLITE_FULL)');
      h.phone.set(key, value);
    },
    removeItem: async (key: string) => void h.phone.delete(key),
    getAllKeys: async () => [...h.phone.keys()],
  },
}));
vi.mock('expo-file-system', () => ({ Directory: class { exists = false; delete = () => undefined; }, File: class {}, Paths: { document: 'document', cache: 'cache' } }));
vi.mock('@/api/client', () => ({ api: { get: h.get, post: h.post } }));
vi.mock('@/lib/network', () => ({ isOnline: () => h.hasSignal, onReconnect: () => () => undefined }));
vi.mock('@/lib/save-key', () => ({ newSaveKey: () => 'a-new-key' }));

import type { Entered } from '@/lib/count-sheet';
import type { MobileConfig } from '@/hooks/use-mobile-config';
import type { AuthUser } from '@/store/authStore';

const user: AuthUser = { id: 'me', email: null, name: 'Me', role: 'WAREHOUSE_STAFF', shopId: 'main', homeShopId: 'main', companyId: 'A', permissions: ['stock_count:write', 'goods_receipt:create'] };
const on = { usable: true, label: '', config: {} };
const settings: MobileConfig = { version: 1, modules: { 'goods-receipts': on, warehouse: on }, serverCan: ['count-lines'] };
const noAnswer = () => Object.assign(new Error('Network Error'), { isAxiosError: true });
const refusal = (status: number, code: string, message: string, details?: object) => Object.assign(new Error('Request failed'), { response: { status, data: { error: { code, message, details } } } });
const MINUTE = 60_000;

/** The app as it is opened: nothing in the memory, and what stands on the phone. */
async function opened() {
  vi.resetModules();
  const [{ useAuthStore }, { queryClient }, counts, queue, waiting, { countSheets }, reading, { stockCountKeys }] = await Promise.all([
    import('@/store/authStore'), import('@/lib/query-client'), import('@/lib/send-counts'), import('@/lib/warehouse-queue'), import('@/lib/waiting-work'), import('@/lib/count-store'), import('@/lib/stock-count-read'), import('@/lib/query-keys'),
  ]);
  useAuthStore.setState({ user, accessToken: 'token', isUnconfirmed: false });
  queryClient.setQueryData(['mobile-config', 'me', 'main', 'A'], settings);
  await Promise.all([countSheets.open(), counts.countNumbers.open()]);
  const queryKey = stockCountKeys.detail('c1');
  const read = async () => queryClient.setQueryData(queryKey, await reading.readStocktake('c1'));
  const count = () => queryClient.getQueryData<Awaited<ReturnType<typeof reading.readStocktake>>>(queryKey) ?? countSheets.get('c1')?.count;
  const enter = async (code: string, entered: Entered) => {
    const now = count();
    const item = now?.items.find(({ productCode }) => productCode === code);
    if (!now || !item) throw new Error(`${code} is not in the count`);
    await counts.enterOnCount(now, item, entered);
    await vi.waitFor(() => expect(counts.entryOf('c1')?.numbers.every(({ after }) => after !== undefined) ?? true).toBe(true), { interval: 1 });
  };
  const receive = (productId: string, quantity: number, { key, ...more }: { key: string; replaces?: string; isBad?: boolean }) =>
    queue.createWarehouseIntent('/goods-receipts', { shopId: 'main', supplierName: more.isBad ? '' : 'Sri', items: [{ productId, quantity }] }, key, { post: true, replaces: more.replaces }).then(() => 'sent', (error: Error) => error.name);
  return { counts, waiting, read, count, enter, receive, send: () => counts.sendCounts().catch(() => undefined), sendAll: () => waiting.sendAllThatWaits().catch(() => undefined), states: () => (counts.entryOf('c1')?.numbers ?? []).map(({ code, state, quantity }) => [code, state, quantity]) };
}

// A server with the rules of `saveLines`: the stock of the moment a number was counted, and the documents that were made before it.

type Line = { itemId: string; countedQty?: number; secondsAgo?: number; notes?: string; after?: string[] };
type Row = { id: string; productId: string; countedQty: string; countedAt: string | null; countedById: string | null; recountRequired: boolean; notes: string | null; serialNumbers: string[]; expectedQty: null; product: object };
let clock: number;
let server: { status: string; rejectedAt: number; rows: Row[]; expected: Record<string, number>; moved: { productId: string; quantity: number; at: number; document?: string }[]; receipts: Map<string, { body: Body; status: string }>; losesAnswer: boolean };
const pass = (minutes: number) => void (clock += minutes * MINUTE);
const PRODUCTS = 50;
const codeOf = (index: number) => `P${index}`;
const rowOf = (code: string) => server.rows.find(({ productId }) => productId === code)!;
const sell = (productId: string, quantity: number) => server.moved.push({ productId, quantity: -quantity, at: clock });
/** Counted, and what the system held then. */
const figures = (code: string) => [Number(rowOf(code).countedQty), server.expected[code]];
const countBy = (code: string, countedQty: string, countedById: string) => Object.assign(rowOf(code), { countedQty, countedById, countedAt: new Date(clock).toISOString() });

function saved({ itemId, countedQty, secondsAgo = 0, notes, after = [] }: Line) {
  const row = server.rows.find(({ id }) => id === itemId);
  if (!row) return { itemId, end: 'gone', message: 'No longer in this count' };
  const at = clock - secondsAgo * 1000;
  const before = row.countedAt && countedQty !== undefined ? { countedQty: row.countedQty, countedAt: row.countedAt, countedById: row.countedById, countedBy: row.countedById === 'ravi' ? 'Ravi' : 'Me' } : undefined;
  if (countedQty !== undefined) {
    if (at < server.rejectedAt) return { itemId, end: 'again', message: 'Counted before the count was sent back. Count this one again.', item: { ...row } };
    if (row.countedAt && row.countedById !== 'me' && Date.parse(row.countedAt) > at) return { itemId, end: 'older', message: `Counted again later by Ravi: ${row.countedQty}`, item: { ...row } };
    Object.assign(row, { countedQty: String(countedQty), countedAt: new Date(at).toISOString(), countedById: 'me' });
    server.expected[row.productId] = server.moved.filter((one) => one.productId === row.productId && (one.at <= at || (one.document !== undefined && after.includes(one.document)))).reduce((sum, { quantity }) => sum + quantity, 0);
  }
  if (notes !== undefined) row.notes = notes || null;
  return { itemId, end: 'saved', item: { ...row }, ...(before ? { before } : {}) };
}

beforeEach(() => {
  clock = Date.parse('2027-01-02T04:30:00Z');
  vi.spyOn(Date, 'now').mockImplementation(() => clock);
  h.phone.clear();
  h.isFull = false;
  h.hasSignal = true;
  const ids = Array.from({ length: PRODUCTS }, (_one, index) => codeOf(index));
  server = {
    status: 'COUNTING', rejectedAt: 0, expected: {}, receipts: new Map(), losesAnswer: false,
    rows: ids.map((id) => ({ id: `i-${id}`, productId: id, countedQty: '0', countedAt: null, countedById: null, recountRequired: false, notes: null, serialNumbers: [], expectedQty: null, product: { productCode: id, description: id, uom: 'PCS', isSerialised: false } })),
    moved: ids.map((productId) => ({ productId, quantity: 10, at: clock - 1e9 })),
  };
  h.get.mockReset().mockImplementation(async (path) => {
    if (!h.hasSignal) throw noAnswer();
    if (path === '/me/config') return { data: { data: settings }, headers: {} };
    const [, kind, id] = path.split('/');
    if (kind === 'goods-receipts') return { data: { data: { status: server.receipts.get(id)?.status } } };
    return {
      data: { data: { id: 'c1', sessionNumber: 'SC-0012', status: server.status, submittedAt: '2027-01-02T08:40:00Z', countType: 'FULL', shopId: 'main', approvalAssigneeId: 'boss', createdAt: '2027-01-01T00:00:00Z', items: server.rows.map((row) => ({ ...row })), people: [{ id: 'ravi', name: 'Ravi' }] } },
      headers: { date: new Date(clock).toUTCString() },
    };
  });
  h.post.mockReset().mockImplementation(async (path, sent) => {
    if (!h.hasSignal) throw noAnswer();
    if (path === '/goods-receipts') {
      if ((sent as Body).supplierName === '') throw refusal(400, 'BAD', 'Name the supplier');
      const id = `gr-${server.receipts.size + 1}`;
      server.receipts.set(id, { body: sent as Body, status: 'DRAFT' });
      return { data: { data: { id, grNumber: id.toUpperCase() } } };
    }
    if (path.startsWith('/goods-receipts/')) {
      const id = path.split('/')[2];
      const receipt = server.receipts.get(id)!;
      receipt.status = 'POSTED';
      for (const { productId, quantity } of receipt.body.items as { productId: string; quantity: number }[]) server.moved.push({ productId, quantity, at: clock, document: id });
      return { data: {} };
    }
    if (server.status !== 'COUNTING' && server.status !== 'REJECTED') throw refusal(409, 'COUNT_CLOSED', 'SC-0012 is no longer being counted', { status: server.status });
    const lines = (sent as { lines: Line[] }).lines.map(saved);
    if (server.losesAnswer) {
      server.losesAnswer = false;
      throw noAnswer();
    }
    return { data: { data: { status: server.status, lines } } };
  });
});
const linesSent = () => h.post.mock.calls.filter(([path]) => path.endsWith('/lines')).map(([, body]) => (body as { lines: Line[] }).lines);

describe('counting without a signal', () => {
  it('sends fifty numbers once, also when the app was closed in between, and a sale meanwhile is no difference', async () => {
    let app = await opened();
    await app.read();
    h.hasSignal = false;
    for (let index = 0; index < 25; index += 1) await app.enter(codeOf(index), { quantity: 10 });
    await app.counts.countNumbers.written();
    pass(5);
    app = await opened();
    // The count is on the phone, with what was counted in it.
    expect(app.count()?.items).toHaveLength(PRODUCTS);
    for (let index = 25; index < PRODUCTS; index += 1) await app.enter(codeOf(index), { quantity: 10 });
    pass(30);
    sell('P0', 2);
    sell('P49', 3);
    pass(30);
    expect((await app.waiting.readWaiting('me', 'A')).here).toMatchObject([{ id: 'counts', count: PRODUCTS }]);
    h.hasSignal = true;
    await app.sendAll();
    await app.sendAll();
    expect(linesSent().map((lines) => lines.length)).toEqual([PRODUCTS]);
    expect(server.rows.map(({ productId }) => figures(productId))).toEqual(server.rows.map(() => [10, 10]));
    expect([app.states(), (await app.waiting.readWaiting('me', 'A')).all]).toEqual([[], []]);
  });

  it('sends a receipt that was made before first, and its goods are no difference either', async () => {
    const app = await opened();
    await app.read();
    h.hasSignal = false;
    expect(await app.receive('P1', 24, { key: 'r1' })).toBe('QueuedOfflineError');
    pass(5);
    await app.enter('P1', { quantity: 34 });
    await app.enter('P2', { quantity: 10 });
    pass(60);
    h.hasSignal = true;
    await app.sendAll();
    expect([figures('P1'), figures('P2'), app.states()]).toEqual([[34, 34], [10, 10], []]);
    expect(h.post.mock.calls.map(([path]) => path).slice(0, 2)).toEqual(['/goods-receipts', '/goods-receipts/gr-1/post']);
  });

  it('holds the number while the receipt is refused, and lets it go with the corrected one', async () => {
    const app = await opened();
    await app.read();
    h.hasSignal = false;
    await app.receive('P1', 24, { key: 'r1', isBad: true });
    await app.enter('P1', { quantity: 34 });
    pass(10);
    h.hasSignal = true;
    await app.sendAll();
    expect([rowOf('P1').countedAt, app.states()]).toEqual([null, [['P1', 'waiting', 34]]]);
    expect(await app.counts.sendBeforeSubmit('c1')).toMatch(/needs you first/);
    expect(await app.receive('P1', 24, { key: 'r2', replaces: 'r1' })).toBe('sent');
    await vi.waitFor(() => expect(app.states()).toEqual([]));
    expect(figures('P1')).toEqual([34, 34]);
  });

  it('holds it also while the receipt is only a draft, until that was posted somewhere else', async () => {
    const app = await opened();
    await app.read();
    h.hasSignal = false;
    await app.receive('P1', 24, { key: 'r1' });
    await app.enter('P1', { quantity: 34 });
    pass(10);
    h.hasSignal = true;
    const answers = h.post.getMockImplementation()!;
    h.post.mockImplementation(async (path, body) => {
      if (path.endsWith('/post')) throw refusal(400, 'BAD', 'Choose a storage area');
      return answers(path, body);
    });
    await app.sendAll();
    expect(app.states()).toEqual([['P1', 'waiting', 34]]);
    await answers('/goods-receipts/gr-1/post');
    await app.counts.sendCounts({ isAsked: true });
    expect([figures('P1'), app.states()]).toEqual([[34, 34], []]);
  });
});

describe('two numbers for one product', () => {
  it('keeps the one that was typed while the one before was on its way', async () => {
    const app = await opened();
    await app.read();
    const answers = h.post.getMockImplementation()!;
    h.post.mockImplementationOnce(async (path, body) => {
      await app.enter('P1', { quantity: 12 });
      return answers(path, body);
    });
    await app.enter('P1', { quantity: 11 });
    await vi.waitFor(() => expect(app.states()).toEqual([]));
    expect([rowOf('P1').countedQty, app.count()?.items.find(({ productId }) => productId === 'P1')?.countedQty]).toEqual(['12', 12]);
  });

  it('does not take its own number, of which the answer was lost, for one of another phone', async () => {
    const app = await opened();
    await app.read();
    server.losesAnswer = true;
    await app.enter('P1', { quantity: 11 });
    await vi.waitFor(() => expect(rowOf('P1').countedQty).toBe('11'));
    h.hasSignal = false;
    await app.send();
    await app.enter('P1', { quantity: 12 });
    pass(10);
    h.hasSignal = true;
    await app.send();
    expect([rowOf('P1').countedQty, app.states()]).toEqual(['12', []]);
  });

  it('of one person on two phones asks which one counts', async () => {
    const app = await opened();
    await app.read();
    h.hasSignal = false;
    await app.enter('P1', { quantity: 7 });
    await app.enter('P2', { quantity: 8 });
    pass(5);
    countBy('P1', '9', 'me');
    countBy('P2', '9', 'me');
    pass(5);
    h.hasSignal = true;
    await app.send();
    expect([rowOf('P1').countedQty, app.states()]).toEqual(['9', [['P1', 'twice', 7], ['P2', 'twice', 8]]]);
    expect(await app.counts.sendBeforeSubmit('c1')).not.toBeNull();
    await app.counts.chooseNumber('c1', 'i-P1', true);
    await app.counts.chooseNumber('c1', 'i-P2', false);
    expect([rowOf('P1').countedQty, rowOf('P2').countedQty, app.states()]).toEqual(['7', '9', []]);
    expect(await app.counts.sendBeforeSubmit('c1')).toBeNull();
  });

  it('says so also with a signal, when somebody has counted the same since the count was read', async () => {
    const app = await opened();
    await app.read();
    pass(1);
    countBy('P1', '5', 'ravi');
    countBy('P2', '9', 'me');
    await app.enter('P1', { quantity: 8 });
    await app.enter('P2', { quantity: 7 });
    await vi.waitFor(() => expect(app.states()).toEqual([['P2', 'twice', 7]]));
    expect(app.counts.entryOf('c1')?.told).toEqual([expect.stringMatching(/^P1: Ravi counted 5 at /)]);
    await app.counts.chooseNumber('c1', 'i-P2', false);
    expect([rowOf('P1').countedQty, rowOf('P2').countedQty, app.states()]).toEqual(['8', '9', []]);
  });

  it('looks for it first on a server that does not say what stood there, also when a reading of the count was thrown away', async () => {
    const app = await opened();
    await app.read();
    const answers = h.post.getMockImplementation()!;
    h.post.mockImplementation(async (path, body) => {
      const answer = (await answers(path, body)) as { data: { data: { lines: { before?: unknown }[] } } };
      answer.data.data.lines.forEach((line) => delete line.before);
      return answer;
    });
    h.hasSignal = false;
    await app.enter('P1', { quantity: 7 });
    pass(2);
    countBy('P1', '9', 'me');
    pass(2);
    h.hasSignal = true;
    // The page does not get this one.
    await (await import('@/lib/stock-count-read')).readStocktake('c1');
    await app.send();
    expect([rowOf('P1').countedQty, app.states()]).toEqual(['9', [['P1', 'twice', 7]]]);
  });

  it('of two people lets the later one stand, and says so on both sides', async () => {
    const app = await opened();
    await app.read();
    h.hasSignal = false;
    countBy('P1', '5', 'ravi');
    pass(5);
    await app.enter('P1', { quantity: 8 });
    await app.enter('P2', { quantity: 3 });
    pass(5);
    countBy('P2', '4', 'ravi');
    pass(5);
    h.hasSignal = true;
    await app.send();
    const entry = app.counts.entryOf('c1');
    expect([rowOf('P1').countedQty, rowOf('P2').countedQty, app.states()]).toEqual(['8', '4', [['P2', 'older', 3]]]);
    expect(entry?.told).toEqual([expect.stringMatching(/^P1: Ravi counted 5 at .* Your 8 from .* so it counts\.$/)]);
    expect(entry?.numbers[0]?.words).toMatch(/^Counted again later by Ravi: 4\. Your 3 from .* was not taken\.$/);
    // It is over, and keeps nobody from submitting. It goes once it was read.
    expect(await app.counts.sendBeforeSubmit('c1')).toBeNull();
    await app.counts.seenOnCount('c1');
    expect(app.counts.entryOf('c1')).toBeUndefined();
  });
});

it('is sent also from a phone that has no room to write it down, and the person hears of that', async () => {
  const app = await opened();
  await app.read();
  h.isFull = true;
  await expect(app.enter('P1', { quantity: 7 })).rejects.toThrow(/no room/);
  await vi.waitFor(() => expect(app.states()).toEqual([]));
  expect(rowOf('P1').countedQty).toBe('7');
});

it('is not submitted while nobody can read what this phone holds, and the person hears why', async () => {
  h.phone.set('count-lines-v1', 'broken');
  const app = await opened().catch(() => null);
  expect(app).toBeNull();
  const { sendBeforeSubmit } = await import('@/lib/send-counts');
  expect(await sendBeforeSubmit('c1')).toMatch(/cannot be read/);
});

describe('a count that changed meanwhile', () => {
  it('keeps the numbers when it was submitted, and asks for them again once it was sent back', async () => {
    const app = await opened();
    await app.read();
    h.hasSignal = false;
    await app.enter('P1', { quantity: 7 });
    pass(5);
    server.status = 'PENDING_APPROVAL';
    h.hasSignal = true;
    await app.send();
    expect([app.states(), app.counts.entryOf('c1')?.stop]).toMatchObject([[['P1', 'waiting', 7]], { kind: 'closed', status: 'PENDING_APPROVAL', words: expect.stringMatching(/^SC-0012 was submitted at /) }]);
    // Nobody is asked about it each minute.
    const asked = h.get.mock.calls.length;
    await app.send();
    expect(h.get.mock.calls.length).toBe(asked);

    pass(5);
    server.status = 'REJECTED';
    server.rejectedAt = clock;
    await app.read();
    await app.counts.countGoesOn('c1');
    expect(app.states()).toEqual([['P1', 'again', 7]]);
    pass(1);
    await app.enter('P1', { quantity: 6 });
    await vi.waitFor(() => expect(app.states()).toEqual([]));
    expect(rowOf('P1').countedQty).toBe('6');
  });

  it('says which number belongs to a product that is not in it any more, and sends the others', async () => {
    const app = await opened();
    await app.read();
    h.hasSignal = false;
    await app.enter('P1', { quantity: 7 });
    await app.enter('P2', { notes: 'Two are torn' });
    server.rows = server.rows.filter(({ productId }) => productId !== 'P1');
    pass(5);
    h.hasSignal = true;
    await app.send();
    expect([app.states(), rowOf('P2').notes, rowOf('P2').countedAt]).toEqual([[['P1', 'gone', 7]], 'Two are torn', null]);
  });
});

it.each([['keep', 1], ['delete', 0]] as const)('at a sign-out is asked about, and the sheet goes in any case (%s)', async (choice, left) => {
  const app = await opened();
  const { removedAtSignOut } = await import('@/lib/auth/sign-out-rules');
  const { clearQueryCache } = await import('@/lib/query-client');
  await app.read();
  await vi.waitFor(() => expect([...h.phone.keys()]).toContain('count-sheet:A:c1:me'));
  h.hasSignal = false;
  await app.enter('P1', { quantity: 7 });
  expect((await app.waiting.readWaiting('me', 'A')).all).toMatchObject([{ id: 'counts', count: 1 }]);
  await app.waiting.removeWaiting((row) => removedAtSignOut(row, 'me', choice));
  await clearQueryCache();
  expect([(JSON.parse(h.phone.get('count-lines-v1') ?? '[]') as unknown[]).length, [...h.phone.keys()].filter((key) => key.startsWith('count-sheet:'))]).toEqual([left, []]);
});
