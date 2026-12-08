import type { ReactNode } from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fetchRegisterForExport, useGiRegister, useGrRegister, useInventoryAging, useLowStockReport, usePoSummary, useReorderIntelligence, useStockLedger } from './use-reports';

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

  it('asks the registers for one page, with the search and reason, and reads the page reply', async () => {
    get.mockImplementation(async (url: string) => {
      if (url.startsWith('/reports/gr-register')) {
        return { data: { data: { rows: [{ id: 'g1', grNumber: 'GR-1', items: [{ lineValue: 10 }] }], summary: { totalValue: 999, itemCount: 4 }, pagination: { page: 2, limit: 50, totalCount: 60 } } } };
      }
      return { data: { data: { rows: [], pagination: { page: 1, limit: 50, totalCount: 0 } } } };
    });
    const gr = renderHook(() => useGrRegister({ ...RANGE, page: 2 }), { wrapper });
    renderHook(() => useGiRegister({ ...RANGE, giReason: 'DAMAGE' }), { wrapper });
    renderHook(() => useStockLedger({ ...RANGE, search: 'SKU' }), { wrapper });
    await waitFor(() => expect(gr.result.current.data?.rows).toHaveLength(1));
    expect(gr.result.current.data?.summary).toEqual({ totalValue: 999, itemCount: 4 });
    expect(gr.result.current.data?.pagination?.totalCount).toBe(60);
    await waitFor(() => expect(get).toHaveBeenCalledTimes(3));
    const urls = get.mock.calls.map(([url]) => url as string);
    expect(urls.find((u) => u.startsWith('/reports/gr-register'))).toContain('page=2');
    expect(urls.find((u) => u.startsWith('/reports/gi-register'))).toMatch(/page=1.*reason=DAMAGE/);
    expect(urls.find((u) => u.startsWith('/reports/stock-ledger'))).toMatch(/q=SKU.*page=1|page=1.*q=SKU/);
  });

  it('still reads a plain list from an older API', async () => {
    get.mockResolvedValue({ data: { data: [{ product_id: 'p1', product_code: 'A', current_stock: 1, min_stock_level: 5 }] } });
    const low = renderHook(() => useLowStockReport({}), { wrapper });
    await waitFor(() => expect(low.result.current.data?.rows).toHaveLength(1));
    expect(low.result.current.data?.pagination).toBeUndefined();
  });

  it('exports a register from the unpaged list with the same filters', async () => {
    await fetchRegisterForExport('gi-register', { ...RANGE, page: 3, search: 'x', giReason: 'DAMAGE' });
    const url = get.mock.calls[0][0] as string;
    expect(url).not.toContain('page=');
    expect(url).toContain('q=x');
    expect(url).toContain('reason=DAMAGE');
  });
});
