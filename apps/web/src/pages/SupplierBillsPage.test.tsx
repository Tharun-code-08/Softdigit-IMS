import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { SupplierBillsPage } from './SupplierBillsPage';

vi.mock('@/api/client', () => ({ api: { get: vi.fn(async () => ({ data: { success: true, data: [] } })), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() } }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useModuleUsable: () => () => false, useCustomModuleLabel: () => () => null }));
vi.mock('@/components/shared/DocumentRowActions', () => ({ DocumentRowActions: () => null }));
vi.mock('@/components/supplier-bills/ReceiptBillForm', () => ({ ReceiptBillForm: () => null }));
vi.mock('@/components/supplier-bills/StandaloneBillForm', () => ({ StandaloneBillForm: () => null }));
vi.mock('@/hooks/use-supplier-bills', () => ({
  useSupplierBills: () => ({ data: [{ id: 'b1', billNumber: 'BILL-9', billDate: '2026-11-02', status: 'OPEN', totalValue: '1180', paidValue: '0', supplier: { id: 'sup1', supplierName: 'Kaveri Mills' } }], isLoading: false, refetch: vi.fn() }),
  useVoidSupplierBill: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname}{location.search}</output>;
}

describe('SupplierBillsPage rows', () => {
  it('opens a bill from anywhere on the row', () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/supplier-bills']}>
          <SupplierBillsPage />
          <Where />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByText('Kaveri Mills'));
    expect(screen.getByTestId('where')).toHaveTextContent('/supplier-bills/b1');
  });
});
