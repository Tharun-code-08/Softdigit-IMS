import { describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider, type UseMutationResult } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useCreateBillOfEntry, useVoidBillOfEntry } from './use-bills-of-entry';

const post = vi.fn();
vi.mock('@/api/client', () => ({ api: { post: (...args: unknown[]) => post(...args) } }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u-1', companyId: 'c-1' } }) }));

/** Runs a bill of entry mutation and returns the query keys it invalidated. */
async function invalidatedBy<I>(hook: () => UseMutationResult<unknown, Error, I>, input: I) {
  post.mockResolvedValue({ data: { success: true, data: { id: 'boe-1' } } });
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const { result } = renderHook(hook, { wrapper });
  await act(() => result.current.mutateAsync(input));
  return invalidate.mock.calls.map(([filters]) => filters?.queryKey);
}

// An import bill's page lists the bills of entry recorded on it (['supplier-bills', 'detail', id]): it is refreshed too.
describe('bill of entry mutations', () => {
  it('refresh the books and the import bill page after recording one', async () => {
    const keys = await invalidatedBy(useCreateBillOfEntry, { shopId: 's-1', number: '4567890', date: '2026-11-18', portCode: 'INMAA1', lines: [] });
    expect(keys).toEqual(expect.arrayContaining([['accounting'], ['supplier-bills']]));
  });

  it('refresh the books and the import bill page after voiding one', async () => {
    const keys = await invalidatedBy(useVoidBillOfEntry, { id: 'boe-1', reason: 'Recorded twice' });
    expect(keys).toEqual(expect.arrayContaining([['accounting'], ['supplier-bills']]));
  });
});
