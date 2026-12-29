import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { SupplierPaymentsPage } from './SupplierPaymentsPage';

vi.mock('@/api/client', () => ({ api: { get: vi.fn(async () => ({ data: { success: true, data: [] } })), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() } }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useModuleUsable: () => () => false, useCustomModuleLabel: () => () => null }));
vi.mock('@/components/shared/DocumentRowActions', () => ({ DocumentRowActions: () => null }));
vi.mock('@/hooks/use-supplier-bills', () => ({ useSupplierBills: () => ({ data: [] }) }));
vi.mock('@/hooks/use-supplier-payments', () => ({
  useSupplierPayments: () => ({ data: [{ id: 'sp1', paymentNumber: 'SPAY-2', paymentDate: '2026-11-05', amount: '500', method: 'NEFT', supplierBill: { id: 'b1', billNumber: 'BILL-9' } }], refetch: vi.fn() }),
  useCreateSupplierPayment: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useReverseSupplierPayment: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname}{location.search}</output>;
}

describe('SupplierPaymentsPage rows', () => {
  it('opens a payment from anywhere on the row, but not from Reverse', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/supplier-payments']}>
          <SupplierPaymentsPage />
          <Where />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Reverse' }));
    expect(screen.getByTestId('where').textContent).toBe('/supplier-payments');
    fireEvent.click(screen.getByText('BILL-9'));
    expect(screen.getByTestId('where').textContent).toBe('/supplier-payments/sp1');
    vi.restoreAllMocks();
  });
});
