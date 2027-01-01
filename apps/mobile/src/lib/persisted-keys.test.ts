import { dehydrate, hydrate, QueryClient, type QueryKey } from '@tanstack/react-query';
import type { PersistedClient } from '@tanstack/react-query-persist-client';
import { describe, expect, it } from 'vitest';
import type { Product } from '@/hooks/use-products';
import { crmKeys } from '@/lib/crm/crm-keys';
import { hrKeys } from '@/lib/hr/hr-keys';
import { productKeys } from '@/lib/query-keys';
import { findSavedProductByCode, savedProducts, searchSavedProducts } from '@/lib/saved-products';
import { isKeptOnPhone, joinSearches } from './persisted-keys';

const product = (productCode: string, more: Partial<Product> = {}): Product => ({
  id: `id-${productCode}`, productCode, description: `About ${productCode}`, uom: 'PCS', category: 'Grocery', purchasePrice: 1, sellingPrice: 2, isActive: true, totalStock: 7, ...more,
});
const page = (items: Product[]) => ({ items, meta: { total: items.length, page: 1, limit: 15, totalPages: 1 } });
const numbered = (prefix: string, many: number) => Array.from({ length: many }, (_, index) => product(`${prefix}-${index}`));

function clientWith(answers: Array<[QueryKey, unknown]>): QueryClient {
  const client = new QueryClient();
  // Each one later than the one before.
  answers.forEach(([queryKey, data], index) => client.setQueryData(queryKey, data, { updatedAt: index + 1 }));
  return client;
}
const write = (client: QueryClient): string =>
  JSON.stringify(joinSearches({ timestamp: 1, buster: '', clientState: dehydrate(client, { shouldDehydrateQuery: ({ queryKey }) => isKeptOnPhone(queryKey) }) }));
const queriesIn = (written: string) => (JSON.parse(written) as PersistedClient).clientState.queries;
/** The app was closed, and opened again from the copy on the phone. */
function reopened(client: QueryClient): QueryClient {
  const next = new QueryClient();
  hydrate(next, { queries: queriesIn(write(client)) });
  return next;
}

describe('what is written to the phone', () => {
  it('is nothing of the CRM and nothing of HR', () => {
    expect([crmKeys.leads, crmKeys.lead('l1'), crmKeys.chat('c1'), hrKeys.home].map(isKeptOnPhone)).toEqual([false, false, false, false]);
    expect([productKeys.list({}), ['mobile-config', 'u1', null, 'A']].map(isKeptOnPhone)).toEqual([true, true]);
  });

  it('has no list with a search text, and leaves every other answer as it is', () => {
    const kept: Array<[QueryKey, unknown]> = [
      [productKeys.list({ limit: 15, search: undefined }), page([product('TEA')])],
      [[...productKeys.list({ category: 'Grocery' }), 'pages'], { pages: [page([product('SALT')])], pageParams: [null] }],
      [productKeys.detail('id-TEA'), product('TEA')],
      [['storage-locations', 's1'], [{ id: 'rack' }]],
    ];
    const client = clientWith([...kept, [productKeys.list({ search: 'ric', limit: 15 }), page([product('RICE')])]]);
    const written = write(client);
    expect(written).not.toContain('"search"');
    expect(queriesIn(written).map(({ queryKey, state }) => [queryKey, state.data]).slice(0, 4)).toEqual(JSON.parse(JSON.stringify(kept)));
    expect(queriesIn(written)).toHaveLength(5);
    // Without a search there is nothing to join.
    expect(queriesIn(write(clientWith(kept)))).toHaveLength(4);
  });
});

describe('receiving without a signal, after the app was opened again', () => {
  const client = clientWith([
    [productKeys.list({ shopId: 'main', isActive: true, limit: 15 }), page([product('TEA', { stockByShop: { main: 1 } })])],
    [productKeys.list({ shopId: 'main', isActive: true, search: 'ric', limit: 15 }), page([product('RICE', { stockByShop: { main: 25 } })])],
    [[...productKeys.list({ search: 'oil' }), 'pages'], { pages: [page([product('OIL', { stockByShop: { main: 3, town: 4 } })]), page([product('OIL-2')])], pageParams: [null, 'x'] }],
    [productKeys.list({ shopId: 'town', search: 'sug', limit: 15 }), page([product('SUGAR', { stockByShop: { town: 9 } })])],
  ]);

  it.each(['', 'main', 'town'])('finds every product that was found before, with the stock that is known of it (shop "%s")', (shopId) => {
    const known = (of: QueryClient) => savedProducts(of, shopId).map(({ productCode, stockByShop, totalStock }) => [productCode, stockByShop, totalStock]).sort();
    expect(known(client)).toHaveLength(5);
    expect(known(reopened(client))).toEqual(known(client));
    // However often it is opened.
    expect(known(reopened(reopened(client)))).toEqual(known(client));
  });

  it('finds them by a word and by a scanned code', () => {
    expect(searchSavedProducts(reopened(client), 'sugar').map(({ productCode }) => productCode)).toEqual(['SUGAR']);
    expect(findSavedProductByCode(reopened(client), 'rice')?.id).toBe('id-RICE');
  });

  it('takes the latest of two answers, and nothing of one that was put together on the phone', () => {
    const search = (text: string) => productKeys.list({ search: text, limit: 15 });
    const twice = clientWith([
      [search('ri'), page([product('RICE', { totalStock: 10 })])],
      [search('ric'), page([product('RICE', { totalStock: 4 })])],
      [search('rice'), { ...page([product('RICE', { totalStock: undefined })]), fromSaved: true }],
    ]);
    expect(savedProducts(reopened(twice)).map(({ totalStock }) => totalStock)).toEqual([4]);
  });
});

describe('a product that was read again', () => {
  const rice = (totalStock: number) => page([product('RICE', { totalStock })]);
  const stock = (of: QueryClient) => savedProducts(of).filter(({ productCode }) => productCode === 'RICE').map(({ totalStock }) => totalStock);

  it('is shown as it was read last, and not as an earlier day has left it on the phone', () => {
    const today = reopened(clientWith([[productKeys.list({ search: 'rice', limit: 15 }), rice(25)]]));
    expect(stock(today)).toEqual([25]);
    today.setQueryData(productKeys.list({ search: 'rice', limit: 15 }), rice(4), { updatedAt: 100 });
    expect([stock(today), stock(reopened(today))]).toEqual([[4], [4]]);
  });

  it('keeps the time of its own answer among others that were found later', () => {
    const client = clientWith([
      [productKeys.list({ search: 'rice', limit: 15 }), rice(25)],
      [productKeys.list({ limit: 15 }), rice(4)],
      [productKeys.list({ search: 'oil', limit: 15 }), page([product('OIL')])],
    ]);
    expect([stock(client), stock(reopened(client)), stock(reopened(reopened(client)))]).toEqual([[4], [4], [4]]);
  });
});

describe('the size of the copy', () => {
  it('does not grow with searches that find the same', () => {
    const rows = numbered('RICE', 15);
    const searches = (many: number) => clientWith(Array.from({ length: many }, (_, index): [QueryKey, unknown] => [productKeys.list({ search: `rice ${index}`, limit: 15 }), page(rows)]));
    expect(write(searches(100)).length).toBeLessThan(write(searches(1)).length + 100);
  });

  it('ends at 500 products that were found, the latest ones, also after many starts of the app', () => {
    const day = (name: string) => Array.from({ length: 30 }, (_, index): [QueryKey, unknown] => [productKeys.list({ search: `${name}${index}`, limit: 15 }), page(numbered(`${name}${index}`, 15))]);
    const add = (client: QueryClient, answers: Array<[QueryKey, unknown]>, from: number) => answers.forEach(([queryKey, data], index) => client.setQueryData(queryKey, data, { updatedAt: from + index }));
    const phone = clientWith(day('A'));
    expect(savedProducts(reopened(phone))).toHaveLength(450);
    const next = reopened(phone);
    add(next, day('B'), 1000);
    const codes = savedProducts(reopened(next)).map(({ productCode }) => productCode);
    expect(codes).toHaveLength(500);
    expect(codes.filter((code) => code.startsWith('B'))).toHaveLength(450);
    // Of the day before the last ones are left.
    expect([codes.includes('A29-0'), codes.includes('A0-0')]).toEqual([true, false]);
  });
});
