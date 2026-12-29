import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { EwayBillsPage } from './EwayBillsPage';

vi.mock('@/api/client', () => ({ api: { get: vi.fn(async () => ({ data: { success: true, data: [] } })), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() } }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useModuleUsable: () => () => false, useCustomModuleLabel: () => () => null }));
vi.mock('@/components/eway-bills/EwayBillPortalActions', () => ({ EwayBillPortalActions: () => null }));
vi.mock('@/hooks/use-eway-bills', async (original) => ({
  ...(await original<typeof import('@/hooks/use-eway-bills')>()),
  useEwayBills: () => ({ data: [{ id: 'e1', status: 'GENERATED', ewayBillNumber: '331012345678', documentNumber: 'INV-15', fromName: 'Main shop', toName: 'Asha Stores', totalValue: '1180', taxableValue: '1000', igstValue: '180', documentDate: '2026-11-10', validUpto: '2026-11-18', transportMode: 'ROAD' }], isLoading: false }),
  useEwayBillStats: () => ({ data: undefined }),
}));

describe('EwayBillsPage rows', () => {
  it('opens an e-way bill from anywhere on the row', () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <EwayBillsPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Asha Stores'));
    expect(screen.getByRole('dialog')).toHaveTextContent('331012345678');
  });
});
