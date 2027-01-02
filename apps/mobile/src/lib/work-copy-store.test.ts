import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@react-native-async-storage/async-storage', () => ({ default: {} }));

import type { KeptProduct } from '@/lib/work-copy';
import { useAuthStore, type AuthUser } from '@/store/authStore';
import { WorkCopyStore, type CopyStorage } from './work-copy-store';

const DAY = 24 * 60 * 60_000;
const ravi: AuthUser = { id: 'ravi', email: null, name: 'Ravi', role: 'OWNER', shopId: 'main', companyId: 'A', permissions: [] };
const signIn = (user: AuthUser) => useAuthStore.getState().setSession('a', 'r', user);
const product = (id: string): KeptProduct => ({ id, productCode: id, description: id, uom: 'PCS', category: '', purchasePrice: 1, sellingPrice: 1, shops: {} });
const order = { id: 'o1', poNumber: 'PO-1', poDate: '2027-01-01', shopId: 'main', supplier: 'Sri', status: 'CONFIRMED', lifecycleStatus: 'CONFIRMED', remarks: null, items: [{ productId: 'p1', orderQty: 24, rate: 1, lineDescription: null }], receiptProgress: [] };

let phone: Map<string, string>;
let now: number;
let isFull: boolean;
const storage: CopyStorage = {
  getItem: async (key) => phone.get(key) ?? null,
  setItem: async (key, value) => {
    if (isFull) throw new Error('database or disk is full (code 13 SQLITE_FULL)');
    phone.set(key, value);
  },
  removeItem: async (key) => void phone.delete(key),
  getAllKeys: async () => [...phone.keys()],
};
/** The app as it is opened again: nothing in the memory. */
const opened = async () => {
  const store = new WorkCopyStore(storage, () => now);
  await store.open();
  return store;
};
const idsIn = (store: WorkCopyStore) => store.get('products')?.rows.map(({ id }) => id);

beforeEach(() => {
  phone = new Map([['warehouse-intents-v1', 'unsent'], ['form-draft:A:goods-receipt:ravi', 'typed']]);
  now = 100 * DAY;
  isFull = false;
  signIn(ravi);
});

describe('the copy of one person in one company', () => {
  it('is there again after the app was closed', async () => {
    const store = await opened();
    await store.put('products', [product('p1')], store.begin());
    const again = await opened();
    expect([idsIn(again), again.isNew('products'), again.isStored('products'), again.isStored('codes')]).toEqual([['p1'], true, true, false]);
  });

  it('is nothing for another person, nor for the same one in another company', async () => {
    const store = await opened();
    await store.put('products', [product('p1')], store.begin());
    for (const user of [{ ...ravi, id: 'devi' }, { ...ravi, companyId: 'B' }]) {
      signIn(user);
      // Before anybody has read anything, and after.
      expect(idsIn(store)).toBeUndefined();
      await store.open();
      expect([idsIn(store), idsIn(await opened())]).toEqual([undefined, undefined]);
    }
    useAuthStore.getState().clear();
    expect(idsIn(store)).toBeUndefined();
  });

  it('is gone from the phone when it is forgotten, and nothing else with it', async () => {
    const store = await opened();
    await store.put('products', [product('p1')], store.begin());
    await store.markOld('products');
    const gone = store.forget();
    expect(idsIn(store)).toBeUndefined();
    await gone;
    expect([...phone.keys()]).toEqual(['warehouse-intents-v1', 'form-draft:A:goods-receipt:ravi']);
  });

  it('is not written any more by a reading that was on its way as it was forgotten', async () => {
    const store = await opened();
    const reading = store.begin();
    await store.forget();
    await store.open();
    expect(store.isStill(reading)).toBe(false);
    await store.put('products', [product('p1')], reading);
    expect([idsIn(store), phone.size]).toEqual([undefined, 2]);
  });
});

describe('its age', () => {
  it('is that of the reading, and after a week it is not used', async () => {
    const store = await opened();
    await store.put('products', [product('p1')], store.begin());
    now += 2 * DAY;
    expect([store.isNew('products'), idsIn(store)]).toEqual([false, ['p1']]);
    now += 6 * DAY;
    expect([idsIn(store), idsIn(await opened()), store.isStored('products')]).toEqual([undefined, undefined, false]);
  });

  it('is over when something in it was changed elsewhere, also after the app was closed, until it is read anew', async () => {
    const store = await opened();
    await store.put('products', [product('p1')], store.begin());
    await store.markOld('products');
    const again = await opened();
    expect([again.isNew('products'), idsIn(again), again.isMarkedOld('products'), again.isMarkedOld('codes')]).toEqual([false, ['p1'], true, false]);
    await again.put('products', [product('p1')], again.begin());
    expect([again.isNew('products'), (await opened()).isNew('products'), again.isMarkedOld('products')]).toEqual([true, true, false]);
  });
});

describe('what changes on this phone', () => {
  it('is in it at once, and a reading from before is known to be older', async () => {
    const store = await opened();
    await store.put('products', [product('p1')], store.begin());
    const reading = store.begin();
    await store.change('products', (rows) => [product('p2'), ...rows]);
    expect([store.hasChanged('products', reading), store.hasChanged('codes', reading)]).toEqual([true, false]);
    expect(idsIn(await opened())).toEqual(['p2', 'p1']);
  });

  it('takes a receipt off its order, which is old from the same moment on', async () => {
    const store = await opened();
    await store.put('orders', [order], store.begin());
    const received = store.receive('o1', [{ productId: 'p1', quantity: 24 }]);
    // Whoever asks for what is old right after it must not have to wait until the orders are written.
    await store.open();
    await Promise.resolve();
    expect(store.isNew('orders')).toBe(false);
    await received;
    expect((await opened()).get('orders')?.rows[0]).toMatchObject({ lifecycleStatus: 'FULLY_RECEIVED', receiptProgress: [{ productId: 'p1', receivedQty: 24 }] });
  });

  it('is told to the pages', async () => {
    const store = await opened();
    const told = vi.fn();
    const stop = store.subscribe(told);
    await store.put('products', [], store.begin());
    const { version } = store;
    expect([told.mock.calls.length > 0, version > 0]).toEqual([true, true]);
    stop();
    told.mockClear();
    await store.forget();
    expect([told.mock.calls.length, store.version > version]).toEqual([0, true]);
  });
});

describe('a phone that is full', () => {
  it('has it until the app is closed, and does not say that it is there for later', async () => {
    const store = await opened();
    isFull = true;
    await store.put('products', [product('p1')], store.begin());
    expect([idsIn(store), store.isNew('products'), store.isStored('products'), idsIn(await opened())]).toEqual([['p1'], true, false, undefined]);
  });

  it('gets its room for what is not sent yet, and the pages go on with what is in the memory', async () => {
    const store = await opened();
    await store.put('products', [product('p1')], store.begin());
    await store.freeRoom();
    expect([...phone.keys()]).toEqual(['warehouse-intents-v1', 'form-draft:A:goods-receipt:ravi']);
    expect([idsIn(store), store.isStored('products')]).toEqual([['p1'], false]);
  });
});
