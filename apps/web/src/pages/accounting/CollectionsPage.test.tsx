import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { choose } from '@/test/choose';
import { CollectionsPage } from './CollectionsPage';

const runMutate = vi.fn();
const requestMutate = vi.fn();
const cancelMutate = vi.fn();
const chargeMutate = vi.fn();
const settingsMutate = vi.fn();
let lateFeePreviewOverride: unknown = null;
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
  useLateFeePreview: () => lateFeePreviewOverride ?? ({
    data: {
      today: '2026-11-15',
      settings: { fixed: '100.00', annualPercent: '18.00', graceDays: 7, gstRate: '18.00' },
      rows: [
        { invoiceId: 'i1', invoiceNumber: 'INV-1', customerName: 'Acme', dueDate: '2026-10-01', open: '10000.00', daysOverdue: 45, lastChargedOn: null, eligible: true, reason: null, fee: '321.92' },
        { invoiceId: 'i3', invoiceNumber: 'INV-3', customerName: 'Beta', dueDate: '2026-11-12', open: '500.00', daysOverdue: 3, lastChargedOn: null, eligible: false, reason: 'Within the 7 grace days', fee: '0.00' },
      ],
    },
  }),
  useLateFees: () => ({
    data: [{ id: 'f1', invoiceId: 'i9', invoiceNumber: 'INV-9', customerName: 'Acme', debitNoteId: 'd1', debitNoteNumber: 'DN-00001', debitNoteStatus: 'ISSUED', chargedOn: '2026-11-01', daysOverdue: 40, openAmount: '1000.00', fee: '120.00', total: '141.60' }],
  }),
  useChargeLateFees: () => ({ mutate: chargeMutate, isPending: false }),
}));
vi.mock('@/hooks/accounting/use-accounting-status', () => ({ accountingKeys: { all: ['accounting'] }, useUpdateBooksSettings:() => ({ mutate: settingsMutate, isPending: false }) }));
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
  beforeEach(() => {
    vi.clearAllMocks();
    lateFeePreviewOverride = null;
  });

  it('says late fees wait for the books to be set up instead of failing', () => {
    lateFeePreviewOverride = { data: undefined, isError: true, error: { response: { status: 400, data: { error: { message: 'Set up the books first' } } } } };
    renderPage();
    expect(screen.getByTestId('late-fees-unavailable')).toHaveTextContent('once the books are set up');
    expect(screen.getByRole('link', { name: 'Go to books setup' })).toHaveAttribute('href', '/accounting/setup');
    expect(screen.queryByText('No overdue invoices.')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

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

  it('sends a payment request for part of an open invoice and cancels a waiting one', async () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Request a payment' }));
    const form = screen.getByTestId('payment-request-form');
    choose(within(form).getByLabelText('Invoice to request'), /INV-1/);
    fireEvent.change(within(form).getByLabelText('Amount to request'), { target: { value: '250' } });
    fireEvent.change(within(form).getByLabelText('Request message'), { target: { value: 'UPI: shop@okbank' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Send request' }));
    expect(requestMutate).toHaveBeenCalledWith({ invoiceId: 'i1', amount: 250, message: 'UPI: shop@okbank' }, expect.anything());
    const list = screen.getByTestId('payment-requests');
    expect(list).toHaveTextContent('Waiting');
    expect(list).toHaveTextContent('Paid');
    const cancels = within(list).getAllByRole('button', { name: /^Cancel/ });
    expect(cancels).toHaveLength(1);
    fireEvent.click(cancels[0]);
    expect(cancelMutate).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel request' }));
    await waitFor(() => expect(cancelMutate).toHaveBeenCalled());
    expect(cancelMutate).toHaveBeenCalledWith('r1', expect.anything());
  });

  it('charges late fees on the overdue invoices picked, and saves the late fee settings', () => {
    renderPage();
    const preview = screen.getByTestId('late-fee-preview');
    expect(preview).toHaveTextContent('321.92 + GST');
    expect(preview).toHaveTextContent('Within the 7 grace days');
    // Only invoices due a fee can be picked.
    expect(within(preview).queryByLabelText('Charge INV-3')).toBeNull();
    const charge = screen.getByRole('button', { name: 'Charge late fees (0)' });
    expect(charge).toBeDisabled();
    fireEvent.click(within(preview).getByLabelText('Charge INV-1'));
    fireEvent.click(screen.getByRole('button', { name: 'Charge late fees (1)' }));
    expect(chargeMutate).toHaveBeenCalledWith(['i1'], expect.anything());
    expect(screen.getByTestId('late-fee-charges')).toHaveTextContent('DN-00001');

    const settings = screen.getByTestId('late-fee-settings');
    expect(settings).toHaveTextContent('18% a year on what is open, from 7 days after the due date; GST 18%');
    fireEvent.change(within(settings).getByLabelText('Late fee grace days'), { target: { value: '10' } });
    fireEvent.click(within(settings).getByRole('button', { name: 'Save' }));
    expect(settingsMutate).toHaveBeenCalledWith({ lateFeeFixed: 100, lateFeeAnnualPercent: 18, lateFeeGraceDays: 10, lateFeeGstRate: 18 }, expect.anything());
  });

  it('shows a statement run when its row is clicked', () => {
    renderPage();
    expect(screen.queryByTestId('statement-run-items')).not.toBeInTheDocument();
    const row = within(screen.getByTestId('statement-runs')).getAllByRole('row')[1];
    fireEvent.click(within(row).getByText('3'));
    expect(screen.getByTestId('statement-run-items')).toHaveTextContent('Sent to a@x.test');
  });
});
