import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { legacyStorageKey, resetCategoryImportsForTests, useProductCategories } from './use-product-categories';

const get = vi.fn();
const post = vi.fn();
const del = vi.fn();
const patch = vi.fn();
vi.mock('@/api/client', () => ({
  api: {
    get: (...a: unknown[]) => get(...a),
    post: (...a: unknown[]) => post(...a),
    delete: (...a: unknown[]) => del(...a),
    patch: (...a: unknown[]) => patch(...a),
  },
}));
vi.mock('@/store/authStore', () => ({
  useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u1', companyId: 'co1' } }),
}));

const KEY = legacyStorageKey('u1', 'co1');
const SERVER = [{ id: 'c1', name: 'Grocery', code: 'GROC', skuPrefix: 'GRC' }];

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  resetCategoryImportsForTests();
  localStorage.clear();
  get.mockReset().mockResolvedValue({ data: { data: SERVER } });
  post.mockReset().mockResolvedValue({ data: { data: { added: 1, categories: SERVER } } });
  del.mockReset().mockResolvedValue({ data: { data: { id: 'c1' } } });
  patch.mockReset().mockRejectedValue(new Error('no update expected here'));
});
afterEach(() => localStorage.clear());

describe('useProductCategories', () => {
  it('reads the company list from the server', async () => {
    const { result } = renderHook(() => useProductCategories(), { wrapper });
    await waitFor(() => expect(result.current.categories).toEqual(SERVER));
    expect(result.current.categoryNames).toEqual(['Grocery']);
    expect(post).not.toHaveBeenCalled();
  });

  it("sends this browser's old list over once, leaving out what the server would refuse, then forgets it", async () => {
    localStorage.setItem(
      KEY,
      JSON.stringify([
        { name: 'Bakery', code: 'BAKE', skuPrefix: 'BAK', defaultHsnCode: '1905' },
        { name: ' Odd ', code: 'has space', skuPrefix: 'TOO-LONG-PREFIX', defaultHsnCode: '12' },
        { code: 'NONAME' },
      ]),
    );
    const first = renderHook(() => useProductCategories(), { wrapper });
    const second = renderHook(() => useProductCategories(), { wrapper });
    await waitFor(() => expect(first.result.current.categories).toEqual(SERVER));
    await waitFor(() => expect(second.result.current.categories).toEqual(SERVER));

    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith('/product-categories/import', {
      categories: [{ name: 'Bakery', code: 'BAKE', skuPrefix: 'BAK', defaultHsnCode: '1905' }, { name: 'Odd' }],
    });
    expect(localStorage.getItem(KEY)).toBeNull();
    // The import runs before the list is read, so the list already holds what came over.
    expect(post.mock.invocationCallOrder[0]).toBeLessThan(get.mock.invocationCallOrder[0]);
  });

  it('keeps the browser list to try again when the import fails, and still shows the server list', async () => {
    localStorage.setItem(KEY, JSON.stringify([{ name: 'Bakery', code: 'BAKE', skuPrefix: 'BAK' }]));
    post.mockRejectedValueOnce(new Error('offline'));
    const { result } = renderHook(() => useProductCategories(), { wrapper });
    await waitFor(() => expect(result.current.categories).toEqual(SERVER));
    expect(localStorage.getItem(KEY)).not.toBeNull();
  });

  it('adds and deletes through the server', async () => {
    const { result } = renderHook(() => useProductCategories(), { wrapper });
    await waitFor(() => expect(result.current.categories).toHaveLength(1));
    post.mockResolvedValueOnce({ data: { data: { id: 'c2', name: 'Bakery', code: 'BAKE', skuPrefix: 'BAK' } } });
    let saved;
    await act(async () => {
      saved = await result.current.addCategory({ name: 'Bakery', code: 'BAKE', skuPrefix: 'BAK' });
    });
    expect(saved).toMatchObject({ id: 'c2' });
    expect(post).toHaveBeenLastCalledWith('/product-categories', { name: 'Bakery', code: 'BAKE', skuPrefix: 'BAK' });
    await act(async () => {
      await result.current.removeCategory('c1');
    });
    expect(del).toHaveBeenCalledWith('/product-categories/c1');
  });

  it("points a category's stock at a chart account and keeps the category the server answered with", async () => {
    const { result } = renderHook(() => useProductCategories(), { wrapper });
    await waitFor(() => expect(result.current.categories).toHaveLength(1));
    patch.mockResolvedValueOnce({ data: { data: { id: 'c1', name: 'Grocery', code: 'GROC', skuPrefix: 'GRC', stockAccountId: 'acc-fg' } } });
    patch.mockResolvedValueOnce({ data: { data: { id: 'c1', name: 'Grocery', code: 'GROC', skuPrefix: 'GRC' } } });
    let updated;
    await act(async () => {
      updated = await result.current.setCategoryStockAccount({ id: 'c1', stockAccountId: 'acc-fg' });
    });
    expect(updated).toMatchObject({ id: 'c1', stockAccountId: 'acc-fg' });
    expect(patch).toHaveBeenCalledWith('/product-categories/c1', { stockAccountId: 'acc-fg' });
    await act(async () => {
      await result.current.setCategoryStockAccount({ id: 'c1', stockAccountId: null });
    });
    expect(patch).toHaveBeenLastCalledWith('/product-categories/c1', { stockAccountId: null });
  });
});
