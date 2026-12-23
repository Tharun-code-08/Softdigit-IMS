import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render as rtlRender, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { DiscountableInvoice, InvoiceDiscounting } from '@/hooks/accounting/use-invoice-discounting';
import { InvoiceDiscountingPage } from './InvoiceDiscountingPage';

const render = () =>
  rtlRender(
    <MemoryRouter>
      <InvoiceDiscountingPage />
    </MemoryRouter>,
  );

const mutates = { save: vi.fn(), remove: vi.fn(), disburse: vi.fn(), settle: vi.fn(), cancel: vi.fn() };
const perms = { bank: true };
const books = { status: 'ACTIVE' };
let rows: InvoiceDiscounting[] = [];
let open: DiscountableInvoice[] = [];

const accounts = [
  { id: 'a-hdfc', code: '1121', name: 'HDFC Bank', parentId: 'g', rootType: 'ASSET', accountType: 'BANK', isGroup: false, isFrozen: false, isActive: true, templateKey: null },
  { id: 'a-cash', code: '1131', name: 'Cash', parentId: 'g', rootType: 'ASSET', accountType: 'CASH', isGroup: false, isFrozen: false, isActive: true, templateKey: 'cash' },
  { id: 'a-secured', code: '2201', name: 'Secured Loans', parentId: 'g', rootType: 'LIABILITY', accountType: null, isGroup: false, isFrozen: false, isActive: true, templateKey: 'secured_loans' },
  { id: 'a-unsecured', code: '2202', name: 'Unsecured Loans', parentId: 'g', rootType: 'LIABILITY', accountType: null, isGroup: false, isFrozen: false, isActive: true, templateKey: 'unsecured_loans' },
  { id: 'a-creditors', code: '2111', name: 'Creditors', parentId: 'g', rootType: 'LIABILITY', accountType: 'PAYABLE', isGroup: false, isFrozen: false, isActive: true, templateKey: 'creditors' },
  { id: 'a-charges', code: '5212', name: 'Bank Charges', parentId: 'g', rootType: 'EXPENSE', accountType: 'EXPENSE_ACCOUNT', isGroup: false, isFrozen: false, isActive: true, templateKey: 'bank_charges' },
];

vi.mock('@/hooks/accounting/use-accounting-status', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/accounting/use-accounting-status')>()),
  useAccountingStatus: () => ({ data: { books: books.status } }),
  useGlAccounts: () => ({ data: accounts }),
}));
vi.mock('@/hooks/accounting/use-invoice-discounting', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/accounting/use-invoice-discounting')>()),
  useInvoiceDiscountings: () => ({ data: rows, isLoading: false, isError: false }),
  useDiscountableInvoices: (shopId: string | null) => ({ data: shopId ? open : [], isLoading: false }),
  useSaveInvoiceDiscounting: () => ({ mutate: mutates.save, isPending: false }),
  useDeleteInvoiceDiscounting: () => ({ mutateAsync: async (...args: unknown[]) => mutates.remove(...args), isPending: false }),
  useDisburseInvoiceDiscounting: () => ({ mutate: mutates.disburse, isPending: false }),
  useSettleInvoiceDiscounting: () => ({ mutate: mutates.settle, isPending: false }),
  useCancelInvoiceDiscounting: () => ({ mutate: mutates.cancel, isPending: false }),
}));
vi.mock('@/hooks/use-shops', () => ({ useShops: () => ({ data: [{ id: 'shop-1', shopNumber: '001', shopName: 'Main Shop' }] }) }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u-1' } }) }));
vi.mock('@/lib/permissions', () => ({ hasPermission: () => perms.bank }));
vi.mock('@/lib/local-date', () => ({ localDateString: () => '2026-11-16' }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const ref = (id: string, code: string, name: string) => ({ id, code, name });
const invoice = (over: Partial<DiscountableInvoice>): DiscountableInvoice => ({ id: 'i-1', invoiceNumber: 'INV-00031', invoiceDate: '2026-11-01', dueDate: '2026-12-01', status: 'ISSUED', customer: { id: 'c-1', name: 'Kaveri Mills' }, total: '150000.00', outstanding: '150000.00', ...over });
const discounting = (over: Partial<InvoiceDiscounting>): InvoiceDiscounting => ({
  id: 'd-1',
  discountingNumber: 'INVD-00001',
  shop: { id: 'shop-1', name: 'Main Shop' },
  financier: 'HDFC Bank',
  reference: 'BD/0417',
  status: 'DISBURSED',
  discountDate: '2026-11-02',
  dueDate: '2027-01-31',
  invoiceTotal: '250000.00',
  loanAmount: '200000.00',
  charges: '3500.00',
  net: '196500.00',
  advancePercent: '80.00',
  bankAccount: ref('a-hdfc', '1121', 'HDFC Bank'),
  loanAccount: ref('a-secured', '2201', 'Secured Loans'),
  chargesAccount: ref('a-charges', '5212', 'Bank Charges'),
  settledDate: null,
  settlementAccount: null,
  interest: null,
  interestAccount: null,
  remarks: null,
  cancelledAt: null,
  cancelReason: null,
  overdue: false,
  coverage: { collected: '150000.00', open: '100000.00', overdue: '40000.00', paidUp: 1, covered: false },
  invoices: [
    { ...invoice({ outstanding: '0.00' }), pledged: '150000.00' },
    { ...invoice({ id: 'i-2', invoiceNumber: 'INV-00032', total: '100000.00', outstanding: '100000.00', dueDate: '2026-11-10' }), pledged: '100000.00' },
  ],
  ...over,
});

describe('InvoiceDiscountingPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    perms.bank = true;
    books.status = 'ACTIVE';
    rows = [
      discounting({}),
      discounting({ id: 'd-2', discountingNumber: 'INVD-00002', status: 'DRAFT', financier: 'Axis Bank', reference: null, coverage: { collected: '0.00', open: '30000.00', overdue: '0.00', paidUp: 0, covered: false } }),
      discounting({ id: 'd-3', discountingNumber: 'INVD-00003', status: 'SETTLED', settledDate: '2026-11-15', interest: '1250.00', coverage: null }),
    ];
    open = [invoice({ id: 'i-5', invoiceNumber: 'INV-00041', outstanding: '120000.00' }), invoice({ id: 'i-6', invoiceNumber: 'INV-00042', customer: { id: 'c-2', name: 'Lotus Traders' }, outstanding: '80000.00', dueDate: null })];
  });

  it('shows each discounting with its figures, where its invoices stand, and what each status offers', async () => {
    render();
    expect(screen.getByText(/Owed to banks now: 2,00,000.00 on 1 advance\./)).toBeInTheDocument();
    const live = screen.getByTestId('discounting-INVD-00001');
    expect(live).toHaveTextContent('INVD-00001 · HDFC Bank (BD/0417)');
    expect(live).toHaveTextContent('Main Shop · advance on 02 Nov 2026, to be repaid by 31 Jan 2027');
    expect(within(live).getByTestId('discounting-figures')).toHaveTextContent('Invoices outstanding2,50,000.00Advance (80.00%)2,00,000.00Charges kept back3,500.00Into HDFC Bank1,96,500.00Owed on2201 Secured Loans');
    expect(within(live).getByTestId('discounting-coverage')).toHaveTextContent('Since pledging, the customers have paid 1,50,000.00 and still owe 1,00,000.00, 40,000.00 of it past due.');
    expect(live).toHaveTextContent('INV-00032Kaveri Mills10 Nov 20261,00,000.001,00,000.00');
    expect(within(live).getByRole('button', { name: 'Repaid' })).toBeInTheDocument();
    expect(within(live).queryByRole('button', { name: /^Edit/ })).not.toBeInTheDocument();

    const draft = screen.getByTestId('discounting-INVD-00002');
    fireEvent.click(within(draft).getByRole('button', { name: 'Advance received' }));
    expect(mutates.disburse).toHaveBeenCalledWith('d-2', expect.anything());
    fireEvent.click(within(draft).getByRole('button', { name: /^Delete/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(mutates.remove).toHaveBeenCalled());
    expect(mutates.remove).toHaveBeenCalledWith('d-2');

    const settled = screen.getByTestId('discounting-INVD-00003');
    expect(settled).toHaveTextContent('Repaid');
    expect(settled).toHaveTextContent('repaid on 15 Nov 2026');
    expect(settled).toHaveTextContent('Further interest paid on repayment: 1,250.00.');
    expect(within(settled).queryByRole('button')).not.toBeInTheDocument();
  });

  it('records the repayment from a bank account, with further interest', () => {
    render();
    const live = screen.getByTestId('discounting-INVD-00001');
    fireEvent.click(within(live).getByRole('button', { name: 'Repaid' }));
    const form = within(live).getByTestId('settle-form');
    fireEvent.keyDown(within(form).getByLabelText('Repaid from'), { key: 'Enter' });
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['1121 HDFC Bank']);
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });
    fireEvent.change(within(form).getByLabelText('Repaid on'), { target: { value: '2026-11-01' } });
    expect(within(form).getByTestId('settle-problem')).toHaveTextContent('It cannot be repaid before the advance was received.');
    fireEvent.change(within(form).getByLabelText('Repaid on'), { target: { value: '2026-11-14' } });
    fireEvent.change(within(form).getByLabelText('Further interest'), { target: { value: '1250' } });
    expect(within(form).getByTestId('settle-total')).toHaveTextContent('2,00,000.00 clears the loan and 1,250.00 interest: 2,01,250.00 out of the bank.');
    fireEvent.click(within(form).getByRole('button', { name: 'Record the repayment' }));
    expect(mutates.settle).toHaveBeenCalledWith({ id: 'd-1', input: { settledDate: '2026-11-14', accountId: 'a-hdfc', interest: 1250, interestAccountId: 'a-charges' } }, expect.anything());
  });

  it('cancels a disbursed discounting only with a reason', () => {
    render();
    const live = screen.getByTestId('discounting-INVD-00001');
    fireEvent.click(within(live).getByRole('button', { name: /^Cancel/ }));
    const form = within(live).getByTestId('cancel-form');
    const confirm = within(form).getByRole('button', { name: 'Cancel and reverse the advance' });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(form).getByLabelText('Why it is cancelled'), { target: { value: 'Wrong bank' } });
    fireEvent.click(confirm);
    expect(mutates.cancel).toHaveBeenCalledWith({ id: 'd-1', reason: 'Wrong bank' }, expect.anything());
  });

  it('puts invoices and terms in a draft, with the advance as a share of what they owe', () => {
    render();
    fireEvent.click(screen.getByRole('button', { name: 'New discounting' }));
    const editor = screen.getByTestId('discounting-editor');
    const save = within(editor).getByRole('button', { name: 'Save draft' });
    // The one shop is chosen; its open invoices are offered.
    expect(within(editor).getByLabelText('Shop')).toHaveTextContent('Main Shop');
    expect(within(editor).getByTestId('discounting-problem')).toHaveTextContent('Name the bank or financier.');
    fireEvent.change(within(editor).getByLabelText('Financier'), { target: { value: 'ICICI Bank' } });
    expect(within(editor).getByTestId('discounting-problem')).toHaveTextContent('Choose the invoices to pledge.');
    fireEvent.click(within(editor).getByLabelText('Pledge INV-00041'));
    fireEvent.click(within(editor).getByLabelText('Pledge INV-00042'));
    fireEvent.change(within(editor).getByLabelText('Amount advanced'), { target: { value: '200000.01' } });
    expect(within(editor).getByTestId('discounting-problem')).toHaveTextContent('The advance is more than the invoices have outstanding (2,00,000.00).');
    fireEvent.change(within(editor).getByLabelText('Amount advanced'), { target: { value: '160000' } });
    fireEvent.change(within(editor).getByLabelText('Charges'), { target: { value: '2400' } });
    expect(within(editor).getByTestId('pledged-total')).toHaveTextContent('2 invoices with 2,00,000.00 outstanding: an advance of 80.00%, 1,57,600.00 into the bank.');
    fireEvent.change(within(editor).getByLabelText('Repayment date'), { target: { value: '2026-11-15' } });
    expect(within(editor).getByTestId('discounting-problem')).toHaveTextContent('The repayment date is before the advance.');
    fireEvent.change(within(editor).getByLabelText('Repayment date'), { target: { value: '2027-02-14' } });
    // The bank account (the only one) and Secured Loans are chosen; only loan accounts are offered for the loan.
    fireEvent.keyDown(within(editor).getByLabelText('Loan account'), { key: 'Enter' });
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Choose…', '2201 Secured Loans', '2202 Unsecured Loans']);
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });
    expect(save).toBeEnabled();
    fireEvent.click(save);
    expect(mutates.save).toHaveBeenCalledWith(
      {
        id: undefined,
        input: {
          shopId: 'shop-1',
          financier: 'ICICI Bank',
          reference: undefined,
          discountDate: '2026-11-16',
          dueDate: '2027-02-14',
          invoiceIds: ['i-5', 'i-6'],
          loanAmount: 160000,
          charges: 2400,
          bankAccountId: 'a-hdfc',
          loanAccountId: 'a-secured',
          chargesAccountId: undefined,
          remarks: undefined,
        },
      },
      expect.anything(),
    );
  });

  it("offers a draft's own invoices again when it is edited", () => {
    render();
    fireEvent.click(within(screen.getByTestId('discounting-INVD-00002')).getByRole('button', { name: /^Edit/ }));
    const editor = screen.getByTestId('discounting-editor');
    expect(within(editor).getByLabelText('Pledge INV-00031')).toBeChecked();
    expect(within(editor).getByLabelText('Pledge INV-00041')).not.toBeChecked();
    expect(within(editor).getByLabelText('Shop')).toBeDisabled();
  });

  it('asks for active books, and shows nothing to change without accounting:bank', () => {
    books.status = 'SETTING_UP';
    perms.bank = false;
    render();
    expect(screen.getByText(/Activate the books to discount invoices/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New discounting' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Repaid' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Advance received' })).not.toBeInTheDocument();
  });
});
