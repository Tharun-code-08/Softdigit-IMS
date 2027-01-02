import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@react-native-async-storage/async-storage', () => ({ default: {} }));

import { asWaitingRow, emptyEntry, withEntered, type CountEntry } from '@/lib/count-sheet';
import { toStocktake, type Stocktake } from '@/lib/stock-count';
import { useAuthStore, type AuthUser } from '@/store/authStore';
import { CountNumbers } from './count-numbers';
import { CountSheets, type SheetStorage } from './count-store';

const ravi: AuthUser = { id: 'ravi', email: null, name: 'Ravi', role: 'WAREHOUSE_STAFF', shopId: 'main', companyId: 'A', permissions: [] };
const signIn = (user: AuthUser) => useAuthStore.getState().setSession('a', 'r', user);
const line = { id: 'i1', productId: 'rice', countedQty: '0', product: { productCode: 'RICE', description: 'Rice' } };
const countOf = (id: string): Stocktake => toStocktake({ id, sessionNumber: id, status: 'COUNTING', shopId: 'main', items: [line] });

let phone: Map<string, string>;
let now: number;
let isFull: boolean;
const storage: SheetStorage = {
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
  const sheets = new CountSheets(storage, () => now, 0);
  await sheets.open();
  return sheets;
};
const read = async (sheets: CountSheets, id: string) => sheets.put(countOf(id), sheets.begin(id));
const idsIn = (sheets: CountSheets) => sheets.all().map(({ count }) => count.id);

beforeEach(() => {
  phone = new Map();
  now = 1_000;
  isFull = false;
  signIn(ravi);
});

describe('the counts on the phone', () => {
  it('are there after the app was closed, also without having been opened first, and only for their person in their company', async () => {
    await read(new CountSheets(storage, () => now), 'c1');
    expect(idsIn(await opened())).toEqual(['c1']);
    signIn({ ...ravi, companyId: 'B' });
    expect(idsIn(await opened())).toEqual([]);
    signIn({ ...ravi, id: 'asha' });
    expect(idsIn(await opened())).toEqual([]);
  });

  it('are five at most, and the oldest goes first, but not while numbers wait for it', async () => {
    const sheets = await opened();
    sheets.isInUse = (id) => id === 'c1';
    for (const id of ['c1', 'c2', 'c3', 'c4', 'c5', 'c6']) {
      now += 1;
      await read(sheets, id);
    }
    expect([idsIn(sheets), phone.size]).toEqual([['c6', 'c5', 'c4', 'c3', 'c1'], 5]);
  });

  it('have what was answered, and a reading from before that changes nothing', async () => {
    const sheets = await opened();
    await read(sheets, 'c1');
    const reading = sheets.begin('c1');
    sheets.change('c1', [{ ...countOf('c1').items[0]!, counted: true, countedQty: 24 }]);
    await sheets.put(countOf('c1'), reading);
    expect(sheets.get('c1')?.count.countedCount).toBe(1);
    await vi.waitFor(async () => expect((await opened()).get('c1')?.count.countedCount).toBe(1));
    expect(sheets.get('c1')?.readAt).toBe(1_000);
  });

  it('are written at once when the app is put away', async () => {
    const sheets = new CountSheets(storage, () => now);
    await read(sheets, 'c1');
    sheets.change('c1', [{ ...countOf('c1').items[0]!, counted: true, countedQty: 24 }]);
    sheets.flush();
    await vi.waitFor(async () => expect((await opened()).get('c1')?.count.countedCount).toBe(1));
  });

  it('are gone at once when everything is forgotten, also what was on its way', async () => {
    const sheets = await opened();
    await read(sheets, 'c1');
    const reading = sheets.begin('c2');
    await sheets.forget();
    await sheets.put(countOf('c2'), reading);
    expect([idsIn(sheets), phone.size]).toEqual([[], 0]);
  });

  it('give their room to what is not sent yet, and stay until the app is closed', async () => {
    const sheets = await opened();
    await read(sheets, 'c1');
    await sheets.freeRoom();
    expect([idsIn(sheets), phone.size]).toEqual([['c1'], 0]);
  });
});

describe('the numbers that wait', () => {
  const of = { userId: 'ravi', companyId: 'A', countId: 'c1' };
  const put = (quantity: number) => (entry: CountEntry | undefined) => withEntered(entry ?? emptyEntry(countOf('c1'), 'Full count', { userId: 'ravi', companyId: 'A' }), countOf('c1').items[0]!, { quantity }, now);
  const KEY = 'count-lines-v1';

  it('are there after the app was closed, and say when something has changed once it is written', async () => {
    const changed = vi.fn(() => expect(phone.get(KEY)).toContain('"quantity":24'));
    await new CountNumbers(storage, KEY, changed).change(of, put(24));
    expect(changed).toHaveBeenCalledTimes(1);
    const again = new CountNumbers(storage, KEY);
    await again.open();
    expect(again.get(of)?.numbers).toMatchObject([{ code: 'RICE', quantity: 24, state: 'waiting' }]);
    expect(await again.rows()).toEqual([{ owner: 'ravi:A', companyId: 'A', state: 'pending', unanswered: false }]);
  });

  it('stand in the memory at once, also when the phone has no room for them', async () => {
    const numbers = new CountNumbers(storage, KEY);
    await numbers.open();
    isFull = true;
    const written = numbers.change(of, put(24));
    expect(numbers.get(of)?.numbers).toHaveLength(1);
    await expect(written).rejects.toThrow();
    isFull = false;
    await numbers.change(of, put(25));
    expect(phone.get(KEY)).toContain('"quantity":25');
  });

  it('that come faster than the phone writes are written together, and the last one stands', async () => {
    const numbers = new CountNumbers(storage, KEY);
    await numbers.open();
    const written = vi.spyOn(storage, 'setItem');
    await Promise.all([1, 2, 3, 4].map((quantity) => numbers.change(of, put(quantity))));
    expect(written.mock.calls.length).toBeLessThan(4);
    expect(phone.get(KEY)).toContain('"quantity":4');
    written.mockRestore();
  });

  it('are not written over when they cannot be read', async () => {
    phone.set(KEY, 'broken');
    const numbers = new CountNumbers(storage, KEY);
    await expect(numbers.change(of, put(24))).rejects.toThrow();
    await expect(numbers.rows()).rejects.toThrow();
    expect([numbers.isReady, numbers.isBroken]).toEqual([false, true]);
    expect(phone.get(KEY)).toBe('broken');
  });

  it('of somebody else stay when one signs out', async () => {
    const numbers = new CountNumbers(storage, KEY);
    await numbers.change(of, put(24));
    await numbers.change({ ...of, userId: 'asha' }, (entry) => ({ ...put(3)(entry), userId: 'asha' }));
    await numbers.removeWhere(({ owner }) => owner.startsWith('ravi:'));
    expect(numbers.all().map(({ userId }) => userId)).toEqual(['asha']);
  });

  it('are finished once they are only told', () => {
    expect(asWaitingRow({ userId: 'ravi', companyId: 'none' }, null)).toMatchObject({ state: 'done', companyId: undefined });
  });
});
