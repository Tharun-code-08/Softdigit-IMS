import { describe, expect, it } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import type { Product } from '@/hooks/use-products';
import {
  findSavedProductByCode,
  isClearNo,
  isNetworkError,
  savedProductList,
  savedProducts,
  searchSavedProducts,
} from './saved-products';

const product = (productCode: string, description: string, isActive = true): Product => ({
  id: `id-${productCode}`,
  productCode,
  description,
  uom: 'PCS',
  category: 'Grocery',
  purchasePrice: 1,
  sellingPrice: 2,
  isActive,
});
const page = (items: Product[]) => ({ items, meta: { total: items.length, page: 1, limit: 30, totalPages: 1 } });

function clientWithSavedLists() {
  const client = new QueryClient();
  client.setQueryData(['products', 'list', { limit: 30 }], page([product('TEA-001', 'Ceylon Tea 500g'), product('OIL-01', 'Sunflower Oil')]));
  client.setQueryData(['products', 'list', { limit: 30 }, 'infinite'], {
    pages: [page([product('TEA-001', 'Ceylon Tea 500g'), product('SUGAR-1', 'White Sugar 1kg', false)])],
    pageParams: [1],
  });
  client.setQueryData(['products', 'detail', 'x'], product('NOT-LISTED', 'Detail only'));
  return client;
}

describe('an answer that will be the same the next time', () => {
  it('is a refusal, and no fault of the server, no wait and no silence', () => {
    const clear = [400, 403, 404, 409, 408, 429, 500, 503].filter((status) => isClearNo({ isAxiosError: true, response: { status } }));
    expect([clear, isClearNo({ isAxiosError: true }), isClearNo(null)]).toEqual([[400, 403, 404, 409], false, false]);
  });
});

describe('saved products', () => {
  it('collects products from plain and paged lists once each, ignoring details', () => {
    const codes = savedProducts(clientWithSavedLists()).map((p) => p.productCode).sort();
    expect(codes).toEqual(['OIL-01', 'SUGAR-1', 'TEA-001']);
  });

  it('searches code and description, optionally active only', () => {
    const client = clientWithSavedLists();
    expect(searchSavedProducts(client, 'tea').map((p) => p.productCode)).toEqual(['TEA-001']);
    expect(searchSavedProducts(client, 'sugar').map((p) => p.productCode)).toEqual(['SUGAR-1']);
    expect(searchSavedProducts(client, 'sugar', { activeOnly: true })).toEqual([]);
    expect(searchSavedProducts(client, '', { limit: 2 })).toHaveLength(2);
  });

  it('knows the stock only from the list of that shop, or from one of all shops', () => {
    const client = new QueryClient();
    const tea = product('TEA-001', 'Ceylon Tea 500g');
    client.setQueryData(['products', 'list', { shopId: 'main' }, 'pages'], { pages: [page([{ ...tea, stockByShop: { main: 7 }, totalStock: 7, currentStock: 7 }])], pageParams: [null] });
    const stockIn = (shopId?: string) => savedProducts(client, shopId).map(({ stockByShop, totalStock, currentStock }) => [stockByShop, totalStock, currentStock]);
    expect(stockIn('main')).toEqual([[{ main: 7 }, 7, 7]]);
    expect([stockIn('town'), stockIn()]).toEqual([[[undefined, undefined, undefined]], [[undefined, undefined, undefined]]]);
    // That of all shops says it for each of them, and comes first.
    client.setQueryData(['products', 'list', {}, 'pages'], { pages: [page([{ ...tea, stockByShop: { main: 7, town: 2 }, totalStock: 9 }])], pageParams: [null] });
    expect([stockIn('town')[0][0], stockIn()[0][1]]).toEqual([{ main: 7, town: 2 }, 9]);
  });

  it('leaves out what a shop does not keep, as the server does, and looks in one category', () => {
    const client = new QueryClient();
    const kept = { ...product('TEA-001', 'Ceylon Tea 500g'), plants: [{ shopId: 'main', minStockLevel: 0 }] };
    client.setQueryData(['products', 'list', { copy: true }], page([kept, product('OIL-01', 'Sunflower Oil'), { ...product('PEN-1', 'Pen'), category: 'Office' }]));
    const codes = (options: Parameters<typeof searchSavedProducts>[2]) => searchSavedProducts(client, '', options).map(({ productCode }) => productCode);
    expect(codes({ shopId: 'main' })).toEqual(['OIL-01', 'PEN-1', 'TEA-001']);
    expect(codes({ shopId: 'town' })).toEqual(['OIL-01', 'PEN-1']);
    expect(codes({ category: 'Office' })).toEqual(['PEN-1']);
  });

  it('takes the latest answer about a product, whichever was there first', () => {
    const client = new QueryClient();
    const at = (search: string, totalStock: number, updatedAt: number) => client.setQueryData(['products', 'list', { search }], page([{ ...product('TEA-001', 'Ceylon Tea 500g'), totalStock }]), { updatedAt });
    at('te', 25, 10);
    at('tea', 4, 20);
    at('ceylon', 30, 5);
    expect(savedProducts(client).map(({ totalStock }) => totalStock)).toEqual([4]);
  });

  it('finds a product by exact code, case-insensitive', () => {
    const client = clientWithSavedLists();
    expect(findSavedProductByCode(client, ' tea-001 ')?.id).toBe('id-TEA-001');
    expect(findSavedProductByCode(client, 'TEA')).toBeUndefined();
    expect(findSavedProductByCode(client, '')).toBeUndefined();
  });

  it('builds a single-page list flagged as saved', () => {
    const list = savedProductList(clientWithSavedLists(), 'oil');
    expect(list.fromSaved).toBe(true);
    expect(list.items.map((p) => p.productCode)).toEqual(['OIL-01']);
    expect(list.meta).toMatchObject({ total: 1, page: 1, totalPages: 1 });
  });
});

describe('isNetworkError', () => {
  it('is true only for request errors without a response', () => {
    expect(isNetworkError({ isAxiosError: true })).toBe(true);
    expect(isNetworkError({ isAxiosError: true, response: { status: 500 } })).toBe(false);
    expect(isNetworkError(new Error('boom'))).toBe(false);
    expect(isNetworkError(null)).toBe(false);
  });
});
