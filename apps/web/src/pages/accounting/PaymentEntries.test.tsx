import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { allocateOldestFirst, allocationsFrom, type OutstandingDocument, type PaymentEntry } from '@/hooks/accounting/use-payment-entries';
import { PaymentEntryNewPage } from './PaymentEntryNewPage';
import { PaymentEntryPage } from './PaymentEntryPage';

const createMutate = vi.fn();
const allocateMutate = vi.fn();
const unreconcileMutate = vi.fn();
const entryResult = vi.fn();
const outstandingResult = vi.fn();
const statusResult = vi.fn();
vi.mock('@/hooks/accounting/use-payment-entries', async (importActual) => ({
  ...(await importActual<typeof import('@/hooks/accounting/use-payment-entries')>()),
  useCreatePaymentEntry: () => ({ mutate: createMutate, isPending: false }),
  useAllocatePaymentEntry: () => ({ mutate: allocateMutate, isPending: false }),
  useUnreconcileAllocation: () => ({ mutate: unreconcileMutate, isPending: false }),
  useCancelPaymentEntry: () => ({ mutate: vi.fn(), isPending: false }),
  usePaymentEntry: () => entryResult(),
  useOutstanding: () => outstandingResult(),
}));
vi.mock('@/hooks/accounting/use-accounting-status', async (importActual) => ({
  ...(await importActual<typeof import('@/hooks/accounting/use-accounting-status')>()),
  useAccountingStatus: () => statusResult(),
  useGlAccounts: () => ({ data: [{ id: 'bank-1', code: '1121', name: 'HDFC', accountType: 'BANK', isGroup: false, isActive: true, isFrozen: false }] }),
}));
vi.mock('@/hooks/accounting/use-journal-entries', async (importActual) => ({
  ...(await importActual<typeof import('@/hooks/accounting/use-journal-entries')>()),
  useJournalApprovers: () => ({ data: [{ id: 'u-2', name: 'Asha (Accountant)', email: 'a@x', role: 'ACCOUNTANT' }] }),
}));
vi.mock('@/hooks/use-customers', () => ({ useCustomers: () => ({ data: [{ id: 'c-1', customerName: 'Ravi Stores' }] }) }));
vi.mock('@/hooks/use-suppliers', () => ({ useSuppliers: () => ({ data: [{ id: 's-1', supplierName: 'Acme Supplies', tdsSectionId: 'sec-c' }] }) }));
const tdsPreview = vi.fn((_input: unknown): { isFetching: boolean; data: unknown } => ({ isFetching: false, data: undefined }));
vi.mock('@/hooks/compliance/use-tds', () => ({
  useTdsOverview: () => ({
    data: {
      sections: [
        { id: 'sec-c', code: '194C', name: 'Payment to contractors', isActive: true },
        { id: 'sec-j', code: '194J(b)', name: 'Fees for professional services', isActive: true },
      ],
      certificates: [],
    },
  }),
  useTdsPreview: (input: unknown) => tdsPreview(input),
}));
vi.mock('@/hooks/use-shops', () => ({ useShops: () => ({ data: [] }) }));
vi.mock('@/hooks/accounting/use-payment-terms', () => ({
  useModesOfPayment: () => ({ data: [{ id: 'm-1', name: 'UPI', type: 'BANK', accountId: 'bank-1', isActive: true, account: { id: 'bank-1', code: '1121', name: 'HDFC' } }] }),
}));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u-1', permissions: ['accounting:post', 'accounting:read'] } }) }));
vi.mock('@/lib/permissions', () => ({ hasPermission: () => true }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const docs: OutstandingDocument[] = [
  { documentType: 'INVOICE', documentId: 'i-1', documentNumber: 'INV-1', date: '2026-10-01', dueDate: '2026-10-31', shopId: 's', total: '100.00', open: '100.00' },
  { documentType: 'INVOICE', documentId: 'i-2', documentNumber: 'INV-2', date: '2026-11-01', dueDate: null, shopId: 's', total: '60.00', open: '60.00' },
];

describe('allocation helpers', () => {
  it('spreads an amount over open documents oldest first, in paise', () => {
    expect(allocateOldestFirst(docs, 130.5)).toEqual({ 'i-1': '100.00', 'i-2': '30.50' });
    expect(allocateOldestFirst(docs, 40)).toEqual({ 'i-1': '40.00' });
  });

  it('turns typed amounts into allocations, dropping blanks and zeros', () => {
    expect(allocationsFrom(docs, { 'i-1': '25.555', 'i-2': '' })).toEqual([{ documentType: 'INVOICE', documentId: 'i-1', amount: 25.56 }]);
  });
});

describe('PaymentEntryNewPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    statusResult.mockReturnValue({ data: { paymentApprovalThreshold: '1000.00' } });
    outstandingResult.mockReturnValue({ isLoading: false, data: { documents: docs, advances: [] } });
  });

  const renderNew = () =>
    render(
      <MemoryRouter initialEntries={['/accounting/payment-entries/new?type=RECEIVE']}>
        <Routes>
          <Route path="/accounting/payment-entries/new" element={<PaymentEntryNewPage />} />
        </Routes>
      </MemoryRouter>,
    );

  it('allocates oldest first and records the receipt with the rest as an advance', async () => {
    renderNew();
    fireEvent.change(screen.getByLabelText('Customer'), { target: { value: 'c-1' } });
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '150' } });
    fireEvent.click(screen.getByRole('button', { name: 'Allocate oldest first' }));
    expect(screen.getByTestId('allocation-summary')).toHaveTextContent('Allocated 150.00 of 150.00');
    fireEvent.change(screen.getByLabelText('Allocate to INV-2'), { target: { value: '20' } });
    expect(screen.getByTestId('allocation-summary')).toHaveTextContent('30.00 left as an advance');
    fireEvent.click(screen.getByRole('button', { name: 'Record receipt' }));
    expect(await screen.findByText(/150.00 from .*dated today: 120.00 allocated, 30.00 left as an advance/)).toBeInTheDocument();
    expect(createMutate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Post receipt' }));
    await waitFor(() => expect(createMutate).toHaveBeenCalled());
    expect(createMutate).toHaveBeenCalledWith(
      expect.objectContaining({
        paymentType: 'RECEIVE',
        partyId: 'c-1',
        amount: 150,
        method: 'Cash',
        allocations: [
          { documentType: 'INVOICE', documentId: 'i-1', amount: 100 },
          { documentType: 'INVOICE', documentId: 'i-2', amount: 20 },
        ],
        approverId: undefined,
      }),
      expect.anything(),
    );
  });

  it('asks for an approver at or above the approval limit, and blocks over-allocation', () => {
    renderNew();
    fireEvent.change(screen.getByLabelText('Customer'), { target: { value: 'c-1' } });
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '1200' } });
    const send = screen.getByRole('button', { name: 'Send for approval' });
    expect(send).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Approver'), { target: { value: 'u-2' } });
    expect(send).toBeEnabled();
    fireEvent.change(screen.getByLabelText('Allocate to INV-1'), { target: { value: '101' } });
    expect(screen.getByText('An allocation is more than that document has open.')).toBeInTheDocument();
    expect(send).toBeDisabled();
  });

  it("works out TDS on an advance to a supplier under its section, and can pay one without", () => {
    outstandingResult.mockReturnValue({ isLoading: false, data: { documents: [], advances: [] } });
    const preview = { sectionId: 'sec-c', sectionCode: '194C', base: '60000.00', advanceBase: '0.00', rate: '2', amount: '1200.00', certificateId: null, note: '194C at 2%' };
    tdsPreview.mockImplementation((input) => ({ isFetching: false, data: input ? preview : undefined }));
    render(
      <MemoryRouter initialEntries={['/accounting/payment-entries/new?type=PAY']}>
        <Routes>
          <Route path="/accounting/payment-entries/new" element={<PaymentEntryNewPage />} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText('Supplier'), { target: { value: 's-1' } });
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '60000' } });
    // The supplier's own section applies to the whole 60,000 left as an advance.
    expect(tdsPreview).toHaveBeenLastCalledWith({ supplierId: 's-1', sectionId: 'sec-c', base: 60000, date: undefined });
    expect(screen.getByTestId('payment-tds-summary')).toHaveTextContent('TDS 1,200.00 on the 60,000.00 advance (194C at 2%) · the bank pays out 58,800.00');

    fireEvent.change(screen.getByLabelText('TDS section'), { target: { value: 'none' } });
    expect(screen.getByTestId('payment-tds-summary')).toHaveTextContent('No TDS deducted on this payment; the bank pays out 60,000.00.');
    fireEvent.change(screen.getByLabelText('Approver'), { target: { value: 'u-2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send for approval' }));
    expect(createMutate).toHaveBeenCalledWith(expect.objectContaining({ paymentType: 'PAY', partyId: 's-1', amount: 60000, skipTds: true, tdsSectionId: undefined }), expect.anything());
  });
});

describe('PaymentEntryPage', () => {
  beforeEach(() => vi.clearAllMocks());

  const entry = (over: Partial<PaymentEntry> = {}): PaymentEntry => ({
    id: 'pe-1',
    entryNumber: 'PE-2026-27-00001',
    paymentType: 'RECEIVE',
    partyId: 'c-1',
    partyName: 'Ravi Stores',
    shopId: 's',
    postingDate: '2026-11-15',
    method: 'Cash',
    accountId: 'cash',
    accountName: 'Cash',
    amount: '200.00',
    paidOut: '200.00',
    tdsSectionId: null,
    tdsSectionCode: null,
    tdsBase: '0',
    tdsRate: '0',
    tdsAmount: '0',
    allocated: '100.00',
    unallocated: '100.00',
    reference: null,
    remarks: null,
    status: 'SUBMITTED',
    approverId: null,
    rejectionReason: null,
    cancelReason: null,
    voucherId: 'v-1',
    allocations: [
      { id: 'a-1', documentType: 'INVOICE', documentId: 'i-1', documentNumber: 'INV-1', amount: '100.00', reversesAllocationId: null, reversed: false, reason: null, createdAt: '2026-11-15T10:00:00Z' },
    ],
    ...over,
  });

  const renderEntry = () =>
    render(
      <MemoryRouter initialEntries={['/accounting/payment-entries/pe-1']}>
        <Routes>
          <Route path="/accounting/payment-entries/:id" element={<PaymentEntryPage />} />
        </Routes>
      </MemoryRouter>,
    );

  it('unreconciles an allocation with a reason and allocates what is left', () => {
    entryResult.mockReturnValue({ isLoading: false, isError: false, data: entry() });
    outstandingResult.mockReturnValue({ isLoading: false, data: { documents: [docs[1]], advances: [] } });
    renderEntry();
    const allocations = screen.getByTestId('allocations');
    fireEvent.click(within(allocations).getByRole('button', { name: 'Unreconcile' }));
    fireEvent.change(screen.getByLabelText('Why unreconcile?'), { target: { value: 'Wrong invoice' } });
    fireEvent.click(within(allocations).getByRole('button', { name: 'Unreconcile' }));
    expect(unreconcileMutate).toHaveBeenCalledWith({ allocationId: 'a-1', reason: 'Wrong invoice' }, expect.anything());

    fireEvent.click(screen.getByRole('button', { name: 'Allocate oldest first' }));
    fireEvent.click(screen.getByRole('button', { name: 'Allocate 60.00' }));
    expect(allocateMutate).toHaveBeenCalledWith([{ documentType: 'INVOICE', documentId: 'i-2', amount: 60 }], expect.anything());
    // Something is allocated, so it cannot be cancelled yet.
    expect(screen.queryByRole('button', { name: 'Cancel entry' })).not.toBeInTheDocument();
  });

  it('shows the TDS deducted on an advance and what the bank paid out', () => {
    entryResult.mockReturnValue({
      isLoading: false,
      isError: false,
      data: entry({ paymentType: 'PAY', partyName: 'Acme Supplies', amount: '60000.00', paidOut: '58800.00', tdsSectionId: 'sec-c', tdsSectionCode: '194C', tdsBase: '60000', tdsRate: '2', tdsAmount: '1200', allocated: '0.00', unallocated: '60000.00', allocations: [] }),
    });
    outstandingResult.mockReturnValue({ isLoading: false, data: { documents: [], advances: [] } });
    renderEntry();
    const facts = screen.getByTestId('payment-facts');
    expect(within(facts).getByText('TDS (194C at 2%)')).toBeInTheDocument();
    expect(within(facts).getByText('1,200.00')).toBeInTheDocument();
    expect(within(facts).getByText('58,800.00')).toBeInTheDocument();
  });

  it('shows an entry waiting for approval without actions', () => {
    entryResult.mockReturnValue({ isLoading: false, isError: false, data: entry({ status: 'PENDING_APPROVAL', allocated: '0.00', unallocated: '0.00', allocations: [], voucherId: null }) });
    renderEntry();
    expect(screen.getByTestId('payment-status')).toHaveTextContent('Waiting for approval');
    expect(screen.queryByRole('button', { name: 'Cancel entry' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Allocate/ })).not.toBeInTheDocument();
  });
});
