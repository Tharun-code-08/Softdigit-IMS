import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { PaymentsPage } from './PaymentsPage';

vi.mock('@/api/client', () => ({ api: { get: vi.fn(async () => ({ data: { success: true, data: [] } })), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() } }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useModuleUsable: () => () => false, useCustomModuleLabel: () => () => null }));
vi.mock('@/components/shared/DocumentRowActions', () => ({ DocumentRowActions: () => null }));
vi.mock('@/hooks/use-invoices', () => ({ useInvoices: () => ({ data: [] }) }));
vi.mock('@/hooks/use-payments', () => ({
  usePayments: () => ({ data: [{ id: 'p1', receiptNumber: 'RCPT-3', receiptDate: '2026-11-12', amount: '300', method: 'UPI', invoice: { id: 'i1', invoiceNumber: 'INV-15' } }], refetch: vi.fn() }),
  useCreatePayment: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname}{location.search}</output>;
}

describe('PaymentsPage rows', () => {
  it('opens a receipt from anywhere on the row', () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/payments']}>
          <PaymentsPage />
          <Where />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByText('INV-15'));
    expect(screen.getByTestId('where')).toHaveTextContent('/payments/p1');
  });
});
