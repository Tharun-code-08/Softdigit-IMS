import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { ImportCenterPage } from './ImportCenterPage';

vi.mock('@/api/client', () => ({ api: { get: vi.fn(async () => ({ data: { success: true, data: [] } })), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() } }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-shops', () => ({ useShops: () => ({ data: [] }) }));
vi.mock('@/api/imports', async (original) => ({
  ...(await original<typeof import('@/api/imports')>()),
  useImportDomains: () => ({ data: [] }),
  useImportQuota: () => ({ data: undefined }),
  useUploadImport: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useImports: () => ({
    isLoading: false,
    isError: false,
    data: { meta: { hasMore: false, nextCursor: null }, items: [{ id: 'j1', fileName: 'stock.xlsx', domain: 'PRODUCTS', status: 'COMPLETED', counts: { committed: 3, total: 3 }, createdByName: 'Meena', createdAt: '2026-11-02T05:00:00Z', rollback: null, rollbackEligible: false }] },
  }),
}));

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname}{location.search}</output>;
}

describe('ImportCenterPage rows', () => {
  it('opens an import from anywhere on the row', () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/imports']}>
          <ImportCenterPage />
          <Where />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByText('stock.xlsx'));
    expect(screen.getByTestId('where').textContent).toBe('/imports/j1');
  });
});
