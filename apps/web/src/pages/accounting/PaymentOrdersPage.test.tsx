import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { choose } from '@/test/choose';
import { PaymentOrdersPage } from './PaymentOrdersPage';

const createMutate = vi.fn();
const submitMutate = vi.fn();
const cancelMutate = vi.fn();
const order = {
  id: 'o1',
  orderNumber: 'PORD-2026-27-00001',
  postingDate: '2026-11-15',
  method: 'Bank transfer',
  accountName: null,
  remarks: null,
  status: 'DRAFT',
  total: '3200.00',
  suppliers: [
    {
      supplierId: 's1',
      supplierName: 'First Supplier',
      bank: { accountName: null, bankName: null, accountNumber: null, ifsc: null },
      total: '1200.00',
      paymentEntryId: null,
      paymentEntryNumber: null,
      paymentEntryStatus: null,
      bills: [{ lineId: 'l1', supplierBillId: 'b1', billNumber: 'SB-1', supplierInvoiceNumber: 'INV/77', dueDate: null, amount: '1200.00' }],
    },
    {
      supplierId: 's2',
      supplierName: 'Second Supplier',
      bank: { accountName: 'Second Pvt Ltd', bankName: 'State Bank', accountNumber: '000123', ifsc: 'SBIN0001234' },
      total: '2000.00',
      paymentEntryId: null,
      paymentEntryNumber: null,
      paymentEntryStatus: null,
      bills: [{ lineId: 'l3', supplierBillId: 'b3', billNumber: 'SB-3', supplierInvoiceNumber: null, dueDate: null, amount: '2000.00' }],
    },
  ],
};
vi.mock('@/hooks/accounting/use-payment-orders', () => ({
  usePaymentOrders: () => ({ data: [{ id: 'o1', orderNumber: 'PORD-2026-27-00001', postingDate: '2026-11-15', method: 'Bank transfer', status: 'DRAFT', total: '3200.00', bills: 2, suppliers: 2, createdAt: '2026-11-15T10:00:00Z' }] }),
  usePaymentOrder: (id: string | null) => ({ data: id ? order : undefined }),
  usePayableBills: () => ({
    data: [
      { supplierBillId: 'b1', billNumber: 'SB-1', supplierInvoiceNumber: 'INV/77', billDate: '2026-11-01', dueDate: '2026-11-30', supplierId: 's1', supplierName: 'First Supplier', open: '1000.00', inDraftOrder: null },
      { supplierBillId: 'b2', billNumber: 'SB-2', supplierInvoiceNumber: null, billDate: '2026-11-02', dueDate: null, supplierId: 's1', supplierName: 'First Supplier', open: '500.00', inDraftOrder: null },
    ],
  }),
  useCreatePaymentOrder: () => ({ mutate: createMutate, isPending: false }),
  useSubmitPaymentOrder: () => ({ mutate: submitMutate, isPending: false }),
  useCancelPaymentOrder: () => ({ mutate: cancelMutate, isPending: false }),
  downloadPaymentOrderCsv: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('@/hooks/accounting/use-accounting-status', () => ({ useAccountingStatus: () => ({ data: { paymentApprovalThreshold: '1500.00' } }) }));
vi.mock('@/hooks/accounting/use-journal-entries', () => ({
  formatAmount: (v: string | number) => Number(v).toFixed(2),
  useJournalApprovers: () => ({ data: [{ id: 'u-2', name: 'Approver Two' }] }),
}));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u-1' } }) }));
vi.mock('@/lib/permissions', () => ({ hasPermission: () => true }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const renderPage = () =>
  render(
    <MemoryRouter>
      <PaymentOrdersPage />
    </MemoryRouter>,
  );

describe('PaymentOrdersPage', () => {
  beforeEach(() => vi.clearAllMocks());

  it('saves a draft for the bills picked, with part of one bill', () => {
    renderPage();
    const bills = screen.getByTestId('payable-bills');
    fireEvent.click(within(bills).getByLabelText('Pay SB-1'));
    fireEvent.click(within(bills).getByLabelText('Pay SB-2'));
    fireEvent.change(within(bills).getByLabelText('Amount for SB-2'), { target: { value: '600' } });
    expect(screen.getByText('An amount is more than that bill has open.')).toBeInTheDocument();
    fireEvent.change(within(bills).getByLabelText('Amount for SB-2'), { target: { value: '200' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save draft (2 bills, 1200.00)' }));
    expect(createMutate).toHaveBeenCalledWith(
      { method: 'Bank transfer', postingDate: undefined, remarks: undefined, lines: [{ supplierBillId: 'b1', amount: undefined }, { supplierBillId: 'b2', amount: 200 }] },
      expect.anything(),
    );
  });

  it('pays a draft order, asking for an approver when a supplier is paid over the threshold', async () => {
    renderPage();
    fireEvent.click(within(screen.getByTestId('payment-orders')).getByRole('button', { name: 'Open' }));
    const detail = screen.getByTestId('payment-order-detail');
    expect(detail).toHaveTextContent('State Bank · 000123 · SBIN0001234');
    expect(detail).toHaveTextContent('No bank details on file');
    const pay = within(detail).getByRole('button', { name: 'Pay (send for approval)' });
    expect(pay).toBeDisabled();
    choose(within(detail).getByLabelText('Approver'), 'Approver Two');
    fireEvent.click(pay);
    expect(submitMutate).toHaveBeenCalledWith({ id: 'o1', approverId: 'u-2' }, expect.anything());
    fireEvent.click(within(detail).getByRole('button', { name: 'Cancel order' }));
    expect(cancelMutate).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel order' }));
    await waitFor(() => expect(cancelMutate).toHaveBeenCalledWith('o1', expect.anything()));
  });

  it('opens an order when its row is clicked', () => {
    renderPage();
    expect(screen.queryByTestId('payment-order-detail')).not.toBeInTheDocument();
    fireEvent.click(within(screen.getByTestId('payment-orders')).getByText('Bank transfer'));
    expect(screen.getByTestId('payment-order-detail')).toHaveTextContent('State Bank');
  });
});
