import { describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useAccountingStatus } from './use-accounting-status';

const get = vi.fn();
vi.mock('@/api/client', () => ({ api: { get: (...args: unknown[]) => get(...args) } }));

describe('useAccountingStatus', () => {
  it('reads GET /accounting/status and unwraps the response envelope', async () => {
    const status = {
      books: 'NOT_SET_UP',
      baseCurrency: 'INR',
      timeZone: 'Asia/Kolkata',
      fiscalYearStartMonth: 4,
      currentFiscalYear: { label: '2026-27', start: '2026-04-01', end: '2027-03-31' },
    };
    get.mockResolvedValue({ data: { success: true, data: status } });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

    const { result } = renderHook(() => useAccountingStatus(), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(get).toHaveBeenCalledWith('/accounting/status');
    expect(result.current.data).toEqual(status);
  });
});
