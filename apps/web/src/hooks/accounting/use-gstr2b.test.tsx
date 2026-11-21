import { describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useLinkGstr2b } from './use-gstr2b';

const post = vi.fn();
vi.mock('@/api/client', () => ({ api: { post: (...args: unknown[]) => post(...args) } }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u-1', companyId: 'c-1' } }) }));

describe('useLinkGstr2b', () => {
  it.each([
    ['BILL', { supplierBillId: 'doc-1' }],
    ['RETURN', { supplierReturnId: 'doc-1' }],
    // Slice 9.4b: a bill of entry from the 2B's import section is linked to the books' bill of entry.
    ['BILL_OF_ENTRY', { billOfEntryId: 'doc-1' }],
  ] as const)('links a 2B document to a %s', async (kind, body) => {
    post.mockResolvedValue({ data: { success: true, data: { status: 'MATCHED' } } });
    const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const { result } = renderHook(() => useLinkGstr2b(), { wrapper });

    await act(() => result.current.mutateAsync({ id: 'imp-1', documentId: 'd-1', book: { id: 'doc-1', kind } }));

    expect(post).toHaveBeenLastCalledWith('/accounting/gstr2b/imp-1/documents/d-1/link', body);
  });
});
