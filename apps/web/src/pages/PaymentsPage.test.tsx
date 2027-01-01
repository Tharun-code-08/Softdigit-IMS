import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { downloadCsv } from '@/lib/csv';
import { PaymentsPage } from './PaymentsPage';

vi.mock('@/api/client', () => ({ api: { get: vi.fn(async () => ({ data: { success: true, data: [] } })), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() } }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useModuleUsable: () => () => false, useCustomModuleLabel: () => () => null }));
vi.mock('@/components/shared/DocumentRowActions', () => ({ DocumentRowActions: ({ canSend = true }: { canSend?: boolean }) => (canSend ? <button type="button">Send email</button> : null) }));
vi.mock('@/lib/export-gate', () => ({ checkExportAllowed: () => true }));
vi.mock('@/lib/csv', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/csv')>()), downloadCsv: vi.fn() }));
vi.mock('@/hooks/use-invoices', () => ({ useInvoices: () => ({ data: [] }) }));
vi.mock('@/hooks/use-payments', () => ({
  usePayments: () => ({
    data: [
      { id: 'p1', receiptNumber: 'RCPT-3', receiptDate: '2026-11-12', amount: '300', method: 'UPI', reversedAt: null, invoice: { id: 'i1', invoiceNumber: 'INV-15' } },
      { id: 'p2', receiptNumber: 'RCPT-4', receiptDate: '2026-11-13', amount: '200', method: 'Cash', reversedAt: '2026-11-14T06:00:00Z', invoice: { id: 'i2', invoiceNumber: 'INV-16' } },
    ],
    refetch: vi.fn(),
  }),
  useCreatePayment: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname}{location.search}</output>;
}

function show() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/payments']}>
        <PaymentsPage />
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(cleanup);

describe('PaymentsPage rows', () => {
  it('opens a receipt from anywhere on the row', () => {
    show();
    fireEvent.click(screen.getByText('INV-15'));
    expect(screen.getByTestId('where')).toHaveTextContent('/payments/p1');
  });

  it('marks a reversed receipt, and offers to send only one that stands', () => {
    show();
    const row = (number: string) => within(screen.getByText(number).closest('tr')!);
    expect(row('RCPT-4').getByText('Reversed')).toBeInTheDocument();
    expect(row('RCPT-4').queryByRole('button', { name: 'Send email' })).toBeNull();
    expect(row('RCPT-3').queryByText('Reversed')).toBeNull();
    expect(row('RCPT-3').getByRole('button', { name: 'Send email' })).toBeInTheDocument();
  });

  it('says in the exported file which receipts were reversed', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
    const [name, csv] = vi.mocked(downloadCsv).mock.calls[0];
    expect(name).toBe('payments.csv');
    const [head, ...rows] = csv.trim().split(/\r?\n/).map((line) => line.split(',').at(-1)!.replace(/"/g, ''));
    expect([head, ...rows]).toEqual(['Status', 'Received', 'Reversed']);
  });
});
