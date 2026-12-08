import type { ReactNode } from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useInventoryAging, useLowStockReport, usePoSummary, useReorderIntelligence } from './use-reports';

const get = vi.fn();
vi.mock('@/api/client', () => ({ api: { get: (url: string) => get(url) } }));

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const RANGE = { shopId: 's1', dateFrom: '2026-11-01', dateTo: '2026-11-30' };

beforeEach(() => {
  get.mockReset();
  get.mockResolvedValue({ data: { data: [] } });
});

describe('report hooks', () => {
  it('sends no dates for reports of stock as it stands today', async () => {
    renderHook(() => useLowStockReport(RANGE), { wrapper });
    renderHook(() => useInventoryAging(RANGE), { wrapper });
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    for (const [url] of get.mock.calls) {
      expect(url).toContain('shop_id=s1');
      expect(url).not.toContain('date_from');
      expect(url).not.toContain('date_to');
    }
  });

  it('keeps the period for dated reports', async () => {
    renderHook(() => usePoSummary(RANGE), { wrapper });
    await waitFor(() => expect(get).toHaveBeenCalled());
    expect(get.mock.calls[0][0]).toContain('date_from=2026-11-01');
  });

  it('waits for a store before asking for reorder intelligence', async () => {
    renderHook(() => useReorderIntelligence({ dateFrom: RANGE.dateFrom }), { wrapper });
    renderHook(() => useReorderIntelligence({ shopId: 's1', dateFrom: RANGE.dateFrom }), { wrapper });
    await waitFor(() => expect(get).toHaveBeenCalledTimes(1));
    expect(get.mock.calls[0][0]).toContain('/reports/reorder-intelligence?shop_id=s1&date_from=2026-11-01');
  });
});
