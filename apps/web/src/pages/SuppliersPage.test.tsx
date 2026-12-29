import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { SuppliersPage } from './SuppliersPage';

vi.mock('@/api/client', () => ({ api: { get: vi.fn(async () => ({ data: { success: true, data: [] } })), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() } }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useModuleUsable: () => () => false, useCustomModuleLabel: () => () => null }));
vi.mock('@/components/parties/PartyFinancePanel', () => ({ PartyFinancePanel: () => null }));
vi.mock('@/components/parties/PartyBookPanel', () => ({ PartyBookPanel: () => null }));
vi.mock('@/components/suppliers/OneTimeSuppliersPanel', () => ({ OneTimeSuppliersPanel: () => null }));
vi.mock('@/hooks/use-suppliers', async (original) => ({
  ...(await original<typeof import('@/hooks/use-suppliers')>()),
  useSuppliers: () => ({ data: [{ id: 's1', supplierName: 'Ravi Traders', supplierCode: 'SUP-1', contactPerson: 'Kumar', isActive: true }], isLoading: false }),
  useSupplier: () => ({ data: undefined, isError: false }),
}));

describe('SuppliersPage rows', () => {
  it('opens a supplier from anywhere on the row', () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <SuppliersPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Kumar'));
    expect(screen.getByRole('dialog')).toHaveTextContent('Ravi Traders');
  });
});
