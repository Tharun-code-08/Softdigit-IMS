import { dehydrate, hydrate, type QueryKey } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ stored: new Map<string, string>() }));
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => h.stored.get(key) ?? null,
    setItem: async (key: string, value: string) => void h.stored.set(key, value),
    removeItem: async (key: string) => void h.stored.delete(key),
    getAllKeys: async () => [...h.stored.keys()],
  },
}));

import { crmKeys } from '@/lib/crm/crm-keys';
import { hrKeys } from '@/lib/hr/hr-keys';
import { filesIn, read } from '@/lib/kit/source-files';
import { isKeptOnPhone } from '@/lib/persisted-keys';
import { barcodeKeys, closingKeys, customerKeys, invoiceKeys, poKeys, posKeys, productKeys, supplierKeys } from '@/lib/query-keys';
import { savedProducts } from '@/lib/saved-products';
import { workCopy } from '@/lib/work-copy-store';
import { countSheets } from '@/lib/count-store';
import { toStocktake } from '@/lib/stock-count';
import { useAuthStore } from '@/store/authStore';
import { asyncStoragePersister, clearQueryCache, OFFLINE_KEPT_MS, queryClient, RECORD_KINDS } from './query-client';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** How long what nobody shows any more stays in the memory. */
const keptFor = (queryKey: QueryKey) => queryClient.getQueryCache().build(queryClient, { queryKey }).gcTime;

afterEach(() => queryClient.clear());

describe('how long an answer stays in the memory', () => {
  it('is half an hour for lists, searches and filters', () => {
    expect([customerKeys.list({ search: 'sri' }), [...invoiceKeys.list({ status: 'DRAFT' }), 'pages'], ['document-preview', 'x']].map(keptFor)).toEqual([30 * MINUTE, 30 * MINUTE, 30 * MINUTE]);
  });

  it('is a day for a record, which can be open behind another page', () => {
    expect([invoiceKeys.detail('i1'), customerKeys.detail('c1')].map(keptFor)).toEqual([DAY, DAY]);
  });

  it('is a day for the figures of money and for the till, which show what was read last while there is no signal', () => {
    expect([['finance-overview', 'main'], ['party-finance', 'CUSTOMER', 'c1'], posKeys.tills('main'), closingKeys.list('main')].map(keptFor)).toEqual([DAY, DAY, DAY, DAY]);
  });

  it('is a day for what a salesperson needs on the way, and half an hour for the chats and everything else of the CRM', () => {
    const keyOf = (name: string): QueryKey => {
      const key: unknown = crmKeys[name as keyof typeof crmKeys];
      return typeof key === 'function' ? (key as (...of: string[]) => QueryKey)('x', 'y') : (key as QueryKey);
    };
    // Every name of the CRM stands in one of the two, so that nobody adds one without saying how long it stays.
    const aDay = ['setup', 'myDay', 'leads', 'lead', 'dealsOf', 'deals', 'deal'];
    const asAList = ['all', 'check', 'customers', 'tasks', 'staff', 'comments', 'chats', 'chatCounts', 'chat', 'quickReplies', 'templates'];
    expect([...aDay, ...asAList].sort()).toEqual(Object.keys(crmKeys).sort());
    expect(aDay.filter((name) => keptFor(keyOf(name)) !== DAY)).toEqual([]);
    expect(asAList.filter((name) => keptFor(keyOf(name)) !== 30 * MINUTE)).toEqual([]);
    // In the memory only.
    expect(Object.keys(crmKeys).filter((name) => isKeptOnPhone(keyOf(name)))).toEqual([]);
  });

  it('is a week for what is written to the phone, and for what receiving without a signal needs', () => {
    const keys = [productKeys.list({ search: 'rice' }), productKeys.detail('p1'), ['dashboard', 'summary', ''], ['shops', 'list'], ['storage-locations', 's1'], ['mobile-config', 'u1', null, 'A'], poKeys.list({}), poKeys.detail('o1'), supplierKeys.list({}), barcodeKeys.list({})];
    expect(new Set(keys.map(keptFor))).toEqual(new Set([OFFLINE_KEPT_MS]));
    expect(OFFLINE_KEPT_MS).toBe(7 * DAY);
  });

  it('is as long for what comes back from the phone, or the copy there would go with it', () => {
    queryClient.setQueryData(productKeys.detail('p1'), { id: 'p1' });
    const copy = dehydrate(queryClient);
    queryClient.clear();
    hydrate(queryClient, copy);
    expect(queryClient.getQueryCache().find({ queryKey: productKeys.detail('p1') })?.gcTime).toBe(OFFLINE_KEPT_MS);
  });

  it('is written without the searches, and with what they have found', async () => {
    queryClient.setQueryData(productKeys.list({ search: 'ric', limit: 15 }), { items: [{ id: 'p1', productCode: 'RICE-25' }] });
    await asyncStoragePersister.persistClient({ timestamp: 1, buster: '', clientState: dehydrate(queryClient) });
    const written = h.stored.get('ims-query-cache');
    expect(written).toContain('RICE-25');
    expect(written).not.toContain('"search"');
  });

  it('has the products of the work copy among the lists, and nothing of them once everything is dropped', async () => {
    useAuthStore.getState().setSession('a', 'r', { id: 'u1', email: null, name: 'Ravi', role: 'OWNER', shopId: 'main', companyId: 'A', permissions: [] });
    await workCopy.open();
    const rice = { id: 'p9', productCode: 'RICE-9', description: 'Rice', uom: 'KG', category: 'Rice', purchasePrice: 1, sellingPrice: 2, shops: { main: [7, 1] as const } };
    await workCopy.put('products', [rice], workCopy.begin());
    expect(savedProducts(queryClient, 'main').map(({ productCode, stockByShop }) => [productCode, stockByShop])).toEqual([['RICE-9', { main: 7 }]]);
    const inCopy = () => [...h.stored.keys()].filter((key) => key.startsWith('work-copy:'));
    expect(inCopy()).toHaveLength(1);
    // The counts that somebody is at go with it.
    await countSheets.put(toStocktake({ id: 'c1', status: 'COUNTING' }), countSheets.begin('c1'));
    const sheets = () => [...h.stored.keys()].filter((key) => key.startsWith('count-sheet:'));
    expect(sheets()).toEqual(['count-sheet:A:c1:u1']);
    await clearQueryCache();
    expect([savedProducts(queryClient), inCopy(), sheets(), countSheets.all()]).toEqual([[], [], [], []]);
    useAuthStore.getState().clear();
  });

  it('is minutes for HR, and one for pay', () => {
    expect([hrKeys.home, [...hrKeys.payroll, 'runs']].map(keptFor)).toEqual([5 * MINUTE, MINUTE]);
  });

  it('knows every kind of record of the app', () => {
    const files = [...filesIn('src/hooks'), 'src/lib/query-keys.ts'];
    const kinds = files.flatMap((file) => [...read(file).matchAll(/const \w+ = \{\s*all: \['([^']+)'\][\s\S]*?\n\};/g)].filter(([keys]) => keys.includes("'detail'")).map(([, kind]) => kind));
    expect([...kinds].sort()).toEqual([...RECORD_KINDS].sort());
  });
});
