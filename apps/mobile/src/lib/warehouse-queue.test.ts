import { beforeEach, describe, expect, it, vi } from 'vitest';

type Sent = { headers?: Record<string, string>; params?: Record<string, unknown> };
const mocks = vi.hoisted(() => ({
  stored: new Map<string, string>(),
  made: 0,
  get: vi.fn<(path: string, config?: Sent) => Promise<{ data: unknown }>>(),
  post: vi.fn<(path: string, body?: unknown, config?: Sent) => Promise<{ data: unknown }>>(),
}));

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => mocks.stored.get(key) ?? null,
    setItem: async (key: string, value: string) => void mocks.stored.set(key, value),
    removeItem: async (key: string) => void mocks.stored.delete(key),
  },
}));
vi.mock('@/api/client', () => ({ api: { get: mocks.get, post: mocks.post } }));
vi.mock('@/lib/save-key', () => ({ newSaveKey: () => `key-${(mocks.made += 1)}` }));

import type { MobileConfig } from '@/hooks/use-mobile-config';
import { moduleStamp, type OfflineOperation } from '@/lib/offline-queue';
import { queryClient } from '@/lib/query-client';
import { waitingKeys } from '@/lib/query-keys';
import { onRefusal } from '@/lib/waiting-news';
import { useAuthStore, type AuthUser } from '@/store/authStore';
import { workCopy } from '@/lib/work-copy-store';
import { AlreadyQueuedError, createWarehouseIntent, DocumentRefusedError, onDocumentsSent, QueuedOfflineError, syncWarehouseQueue, warehouseQueue } from './warehouse-queue';

const user: AuthUser = { id: 'me', email: null, name: 'Me', role: 'OWNER', shopId: 'main', homeShopId: 'main', companyId: 'c1', permissions: [] };
const on = (usable: boolean) => ({ usable, label: '', config: {} });
/** Serial numbers are on in the main shop, and off in the town shop. */
const settingsOf = (shop: string | undefined): MobileConfig => ({ version: 7, modules: { 'goods-receipts': on(true), serials: on(shop !== 'town') } });
const noAnswer = Object.assign(new Error('Network Error'), { isAxiosError: true });
const refused = Object.assign(new Error('Request failed'), { response: { status: 400, data: { error: { message: 'Check the lines' } } } });
const receipt = (shopId: string) => ({ shopId, supplierName: 'Sri Traders', items: [{ productId: 'p1', quantity: 2 }] });
const creates = () => mocks.post.mock.calls.filter(([path]) => path === '/goods-receipts').map(([, body, config]) => ({ body, headers: config?.headers ?? {} }));

beforeEach(() => {
  mocks.stored.clear();
  mocks.made = 0;
  vi.clearAllMocks();
  queryClient.clear();
  useAuthStore.setState({ user, isUnconfirmed: false });
  mocks.get.mockImplementation(async (path, config) => {
    if (path === '/me/config') return { data: { data: settingsOf(config?.headers?.['X-Shop-Id']) } };
    throw new Error(`Not asked for here: ${path}`);
  });
  mocks.post.mockImplementation(async () => ({ data: { data: { id: 'doc-1', grNumber: 'GR-1' } } }));
});

describe('the queue of the phone and the server', () => {
  it('still sends what an earlier build has queued, once, under its key and in its own shop', async () => {
    // It took the settings of the person's own shop for every document, and did not say so.
    const earlier: OfflineOperation = {
      id: 'm-old-key', owner: 'me:main', companyId: 'c1', shopId: 'town', path: '/goods-receipts', payload: receipt('town'), state: 'pending', post: true, stamp: 'module', config: moduleStamp(settingsOf('main'), '/goods-receipts'),
    };
    await warehouseQueue.enqueue(earlier);
    await syncWarehouseQueue();
    await syncWarehouseQueue();
    expect(creates()).toEqual([{ body: receipt('town'), headers: { 'X-Shop-Id': 'town', 'X-Idempotency-Key': 'm-old-key', 'x-mobile-config-version': '7' } }]);
    const posts = mocks.post.mock.calls.filter(([path]) => path === '/goods-receipts/doc-1/post');
    expect(posts.map(([, , config]) => config?.headers)).toEqual([{ 'X-Shop-Id': 'town', 'X-Idempotency-Key': 'm-old-key:post' }]);
    expect((await warehouseQueue.list())[0]).toMatchObject({ state: 'done', posted: true, documentId: 'doc-1' });
  });

  it('saves under the settings of the shop that the person works in now', async () => {
    queryClient.setQueryData(['mobile-config', 'me', 'town', 'c1'], settingsOf('town'), { updatedAt: 2 });
    queryClient.setQueryData(['mobile-config', 'me', 'main', 'c1'], settingsOf('main'), { updatedAt: 1 });
    let asItLeft: OfflineOperation[] = [];
    mocks.post.mockImplementationOnce(async () => {
      asItLeft = await warehouseQueue.list();
      return { data: { data: { id: 'doc-1', grNumber: 'GR-1' } } };
    });
    expect(await createWarehouseIntent('/goods-receipts', receipt('town'))).toEqual({ documentId: 'doc-1', documentNumber: 'GR-1', posted: false, postError: null });
    expect(creates()[0].headers).toMatchObject({ 'X-Shop-Id': 'town', 'X-Idempotency-Key': 'key-1' });
    expect(asItLeft).toMatchObject([{ rulesOf: 'town', config: moduleStamp(settingsOf('town'), '/goods-receipts'), state: 'pending' }]);
  });

  it('answers a form that was saved before the app was closed with the document there is, and sends nothing', async () => {
    queryClient.setQueryData(['mobile-config', 'me', 'main', 'c1'], settingsOf('main'));
    await createWarehouseIntent('/goods-receipts', receipt('main'), 'key-a');
    expect(await createWarehouseIntent('/goods-receipts', receipt('main'), 'key-a')).toMatchObject({ documentId: 'doc-1', documentNumber: 'GR-1' });
    expect(creates()).toHaveLength(1);
    await expect(createWarehouseIntent('/goods-receipts', { ...receipt('main'), supplierName: 'Another' }, 'key-a')).rejects.toBeInstanceOf(AlreadyQueuedError);
  });

  it('says that one was refused that nobody waited for, and leaves the one at its form to the form', async () => {
    const told: string[] = [];
    const stop = onRefusal((words) => void told.push(words));
    queryClient.setQueryData(['mobile-config', 'me', 'main', 'c1'], settingsOf('main'));
    mocks.get.mockRejectedValueOnce(noAnswer);
    await expect(createWarehouseIntent('/goods-receipts', receipt('main'), 'waited')).rejects.toBeInstanceOf(QueuedOfflineError);
    mocks.post.mockRejectedValue(refused);
    // Its save sends the one that waited along.
    await expect(createWarehouseIntent('/goods-receipts', receipt('main'), 'at-its-form')).rejects.toBeInstanceOf(DocumentRefusedError);
    expect(told).toEqual(['A goods receipt was not accepted.']);
    await syncWarehouseQueue();
    expect(told).toHaveLength(1);
    stop();
  });

  it('sends a document for another shop, and does not call it a change that the two have other settings', async () => {
    queryClient.setQueryData(['mobile-config', 'me', 'main', 'c1'], settingsOf('main'));
    expect(await createWarehouseIntent('/goods-receipts', receipt('town'))).toMatchObject({ documentId: 'doc-1' });
    expect(creates()[0].headers).toMatchObject({ 'X-Shop-Id': 'town' });
  });

  it('keeps a document without a signal, and sends it under the same key later', async () => {
    queryClient.setQueryData(['mobile-config', 'me', 'main', 'c1'], settingsOf('main'));
    mocks.get.mockRejectedValueOnce(noAnswer);
    await expect(createWarehouseIntent('/goods-receipts', receipt('main'), 'key-a')).rejects.toBeInstanceOf(QueuedOfflineError);
    expect(creates()).toEqual([]);
    // The same form, saved again before the signal is back, is the same document; with other contents it is another one.
    await expect(createWarehouseIntent('/goods-receipts', { ...receipt('main'), supplierName: 'Another' }, 'key-a')).rejects.toBeInstanceOf(AlreadyQueuedError);
    await syncWarehouseQueue();
    expect(creates().map(({ headers }) => headers['X-Idempotency-Key'])).toEqual(['key-a']);
  });

  describe('a receipt against an order that is on the phone', () => {
    const against = { ...receipt('main'), purchaseOrderId: 'o1' };
    const came = () => workCopy.get('orders')?.rows[0].receiptProgress;
    beforeEach(async () => {
      queryClient.setQueryData(['mobile-config', 'me', 'main', 'c1'], settingsOf('main'));
      await workCopy.open();
      const order = { id: 'o1', poNumber: 'PO-1', poDate: '2027-01-01', shopId: 'main', supplier: 'Sri', status: 'CONFIRMED', lifecycleStatus: 'CONFIRMED', remarks: null, items: [{ productId: 'p1', orderQty: 5, rate: 1, lineDescription: null }], receiptProgress: [] };
      await workCopy.put('orders', [order], workCopy.begin());
    });

    it('is taken off it once it is posted, and the orders are old as soon as anybody hears of it', async () => {
      const heard: boolean[] = [];
      const stop = onDocumentsSent(() => void heard.push(workCopy.isNew('orders')));
      await createWarehouseIntent('/goods-receipts', against, 'key-a', { post: true });
      expect([came(), heard]).toEqual([[{ productId: 'p1', receivedQty: 2 }], [false]]);
      stop();
    });

    it('is taken off also when only the answer to its posting was lost, and not for a draft', async () => {
      await createWarehouseIntent('/goods-receipts', against, 'draft');
      expect(came()).toEqual([]);
      mocks.post.mockImplementation(async (path) => {
        if (path.endsWith('/post')) throw Object.assign(new Error('no'), { response: { status: 409, data: { error: { message: 'It is posted already' } } } });
        return { data: { data: { id: 'doc-2', grNumber: 'GR-2' } } };
      });
      mocks.get.mockImplementation(async (path) => ({ data: { data: path === '/me/config' ? settingsOf('main') : { status: 'POSTED' } } }));
      expect(await createWarehouseIntent('/goods-receipts', against, 'key-b', { post: true })).toMatchObject({ posted: true });
      expect(came()).toEqual([{ productId: 'p1', receivedQty: 2 }]);
    });
  });

  it('goes by no settings of another company', async () => {
    queryClient.setQueryData(['mobile-config', 'me', 'main', 'c2'], settingsOf('main'));
    await expect(createWarehouseIntent('/goods-receipts', receipt('main'))).rejects.toThrow('Connect once');
    expect(await warehouseQueue.list()).toEqual([]);
  });

  it('tells the pages that show it of each change, and no clock asks', async () => {
    const shown = [waitingKeys.documents('me', 'c1'), waitingKeys.work('me', 'c1')];
    for (const queryKey of shown) queryClient.setQueryData(queryKey, []);
    const old = () => shown.map((queryKey) => queryClient.getQueryState(queryKey)?.isInvalidated);
    expect(old()).toEqual([false, false]);
    queryClient.setQueryData(['mobile-config', 'me', 'main', 'c1'], settingsOf('main'));
    await createWarehouseIntent('/goods-receipts', receipt('main'));
    expect(old()).toEqual([true, true]);
  });

  describe('as the app opens', () => {
    const waiting: OfflineOperation = {
      id: 'kept', owner: 'me:main', companyId: 'c1', shopId: 'main', path: '/goods-receipts', payload: receipt('main'), state: 'pending', stamp: 'module', config: moduleStamp(settingsOf('main'), '/goods-receipts'), rulesOf: 'main',
    };
    const open = () => useAuthStore.getState().openSaved('a', 'r', user);

    it('waits to hear who the person is now before it sends anything', async () => {
      await warehouseQueue.enqueue(waiting);
      open();
      const sent = syncWarehouseQueue();
      await new Promise((resolve) => setTimeout(resolve, 5));
      expect([mocks.get.mock.calls.length, mocks.post.mock.calls.length]).toEqual([0, 0]);
      useAuthStore.getState().setSession('a2', 'r2', user);
      await sent;
      expect(creates()).toHaveLength(1);
    });

    it('sends nothing for somebody who works only for HR by now, and keeps it', async () => {
      await warehouseQueue.enqueue(waiting);
      open();
      const sent = syncWarehouseQueue();
      useAuthStore.getState().setSession('a2', 'r2', { ...user, role: 'STAFF', isHr: true });
      await sent;
      expect(creates()).toEqual([]);
      expect(await warehouseQueue.list()).toEqual([waiting]);
    });

    it('sends nothing once the sign-in was refused', async () => {
      await warehouseQueue.enqueue(waiting);
      open();
      const sent = syncWarehouseQueue();
      useAuthStore.getState().clear();
      await expect(sent).rejects.toThrow('Sign in');
      expect(creates()).toEqual([]);
    });

    it('stops at a sign-out between two documents, and knows that the second never left the phone', async () => {
      await warehouseQueue.enqueue(waiting);
      await warehouseQueue.enqueue({ ...waiting, id: 'next' });
      mocks.post.mockImplementationOnce(async () => {
        useAuthStore.getState().clear();
        return { data: { data: { id: 'doc-1', grNumber: 'GR-1' } } };
      });
      await syncWarehouseQueue();
      expect(creates()).toHaveLength(1);
      const [first, next] = await warehouseQueue.list();
      expect([first.state, first.documentId]).toEqual(['done', 'doc-1']);
      expect([next.state, next.unanswered]).toEqual(['pending', undefined]);
    });
  });
});
