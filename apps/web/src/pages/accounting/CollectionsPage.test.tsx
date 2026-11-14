import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { CollectionsPage } from './CollectionsPage';

const runMutate = vi.fn();
const requestMutate = vi.fn();
const cancelMutate = vi.fn();
vi.mock('@/hooks/accounting/use-collections', () => ({
  useStatementRuns: () => ({ data: [{ id: 'run-1', periodFrom: '2026-11-01', periodTo: '2026-11-15', sent: 3, skipped: 1, failed: 0, createdAt: '2026-11-15T10:00:00Z' }] }),
  useStatementRun: (id: string | null) => ({
    data: id
      ? {
          id,
          items: [
            { id: 'a', customerId: 'c1', customerName: 'Acme', closingBalance: '1000.00', recipient: 'a@x.test', status: 'SENT', detail: null },
            { id: 'b', customerId: 'c2', customerName: 'Beta', closingBalance: '20.00', recipient: null, status: 'SKIPPED', detail: 'No email address' },
          ],
        }
      : undefined,
  }),
  useRunStatements: () => ({ mutate: runMutate, isPending: false }),
  usePaymentRequests: () => ({
    data: [
      { id: 'r1', invoiceId: 'i1', invoiceNumber: 'INV-1', customerName: 'Acme', amount: '400.00', invoiceOpen: '1000.00', recipient: 'a@x.test', message: null, status: 'OPEN', sentAt: '2026-11-15T10:00:00Z' },
      { id: 'r2', invoiceId: 'i2', invoiceNumber: 'INV-2', customerName: 'Acme', amount: '100.00', invoiceOpen: '0.00', recipient: 'a@x.test', message: null, status: 'PAID', sentAt: '2026-11-10T10:00:00Z' },
    ],
  }),
  useRequestPayment: () => ({ mutate: requestMutate, isPending: false }),
  useCancelPaymentRequest: () => ({ mutate: cancelMutate, isPending: false }),
  downloadStatementPdf: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('@/hooks/use-customers', () => ({ useCustomers: () => ({ data: [{ id: 'c1', customerName: 'Acme' }] }) }));
vi.mock('@/hooks/use-invoices', () => ({
  useInvoices: () => ({ data: [{ id: 'i1', invoiceNumber: 'INV-1', status: 'ISSUED', totalValue: '1000', paidValue: '0', customer: { customerName: 'Acme' } }] }),
}));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u-1' } }) }));
vi.mock('@/lib/permissions', () => ({ hasPermission: () => true }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const renderPage = () =>
  render(
    <MemoryRouter>
      <CollectionsPage />
    </MemoryRouter>,
  );

describe('CollectionsPage', () => {
  beforeEach(() => vi.clearAllMocks());

  it('runs statements for the period and shows what happened per customer', () => {
    renderPage();
    fireEvent.change(screen.getByLabelText('Statement from'), { target: { value: '2026-10-01' } });
    fireEvent.click(screen.getByRole('button', { name: 'Email all customers their statements' }));
    expect(runMutate).toHaveBeenCalledWith({ from: '2026-10-01', to: undefined }, expect.anything());
    fireEvent.click(within(screen.getByTestId('statement-runs')).getByRole('button', { name: 'Details' }));
    const items = screen.getByTestId('statement-run-items');
    expect(items).toHaveTextContent('Sent to a@x.test');
    expect(items).toHaveTextContent('Skipped: No email address');
  });

  it('sends a payment request for part of an open invoice and cancels a waiting one', () => {
    renderPage();
    const form = screen.getByTestId('payment-request-form');
    fireEvent.change(within(form).getByLabelText('Invoice to request'), { target: { value: 'i1' } });
    fireEvent.change(within(form).getByLabelText('Amount to request'), { target: { value: '250' } });
    fireEvent.change(within(form).getByLabelText('Request message'), { target: { value: 'UPI: shop@okbank' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Send request' }));
    expect(requestMutate).toHaveBeenCalledWith({ invoiceId: 'i1', amount: 250, message: 'UPI: shop@okbank' }, expect.anything());
    const list = screen.getByTestId('payment-requests');
    expect(list).toHaveTextContent('Waiting');
    expect(list).toHaveTextContent('Paid');
    const cancels = within(list).getAllByRole('button', { name: 'Cancel' });
    expect(cancels).toHaveLength(1);
    fireEvent.click(cancels[0]);
    expect(cancelMutate).toHaveBeenCalledWith('r1', expect.anything());
  });
});
