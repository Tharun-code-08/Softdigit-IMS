import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ get: vi.fn<(path: string, config?: { params?: Record<string, unknown>; timeout?: number }) => Promise<{ data: unknown }>>() }));
vi.mock('@/api/client', () => ({ api: { get: mocks.get } }));

import { fetchShops } from './use-shops';

beforeEach(() => vi.clearAllMocks());

it('reads the shops to the last page', async () => {
  mocks.get
    .mockResolvedValueOnce({ data: { success: true, data: [{ id: 'a' }, { id: 'b' }], meta: { nextCursor: 'b', hasMore: true } } })
    .mockResolvedValueOnce({ data: { success: true, data: [{ id: 'c' }], meta: { nextCursor: null, hasMore: false } } });
  expect((await fetchShops(5000)).map(({ id }) => id)).toEqual(['a', 'b', 'c']);
  expect(mocks.get.mock.calls.map(([, config]) => config)).toEqual([{ params: { take: 100 }, timeout: 5000 }, { params: { take: 100, cursor: 'b' }, timeout: 5000 }]);
});

it('takes an answer without pages as the whole list', async () => {
  mocks.get.mockResolvedValueOnce({ data: [{ id: 'a' }] });
  expect(await fetchShops()).toEqual([{ id: 'a' }]);
  expect(mocks.get).toHaveBeenCalledTimes(1);
});
