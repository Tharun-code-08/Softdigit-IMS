import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { changeField, optionsOf } from '@/test/choose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TdsChallan, TdsChallanDetail, TdsDeduction } from '@/hooks/compliance/use-tds-challans';
import { defaultAssessmentYear, TdsChallansPage } from './TdsChallansPage';

// Slice 9.5: TDS challans, recorded against the deductions they paid, and voided.

const createMutate = vi.fn();
const voidMutate = vi.fn();
const deallocateMutate = vi.fn();
const allocateMutate = vi.fn();
const state: { list: TdsChallan[]; detail?: TdsChallanDetail; unpaid: TdsDeduction[] } = { list: [], unpaid: [] };
// What the deductions to pay were last asked for: the section, up to the challan's date, in its assessment year.
const unpaidAsked: { sectionId: string | null; to?: string; assessmentYear?: string }[] = [];

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname}{location.search}</output>;
}

vi.mock('@/hooks/compliance/use-tds-challans', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/compliance/use-tds-challans')>()),
  useTdsChallans: () => ({ data: state.list, isLoading: false, error: null }),
  useTdsChallan: (id: string | null) => ({ data: id ? state.detail : undefined, isLoading: false, error: null }),
  useUnpaidTdsDeductions: (sectionId: string | null, to?: string, assessmentYear?: string) => {
    unpaidAsked.push({ sectionId, to, assessmentYear });
    return { data: sectionId ? state.unpaid : undefined, isLoading: false };
  },
  useCreateTdsChallan: () => ({ mutate: createMutate, isPending: false }),
  useVoidTdsChallan: () => ({ mutate: voidMutate, isPending: false }),
  useAllocateTdsChallan: () => ({ mutate: allocateMutate, isPending: false }),
  useDeallocateTdsChallan: () => ({ mutate: deallocateMutate, isPending: false }),
}));
vi.mock('@/hooks/compliance/use-tds', () => ({
  useTdsOverview: () => ({ data: { sections: [{ id: 'sec-194c', code: '194C', name: 'Payment to contractors' }, { id: 'sec-194j', code: '194J(b)', name: 'Fees for professional services' }], certificates: [] } }),
}));
vi.mock('@/hooks/accounting/use-accounting-status', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/accounting/use-accounting-status')>()),
  useGlAccounts: () => ({
    data: [
      { id: 'acc-bank', code: '1121', name: 'HDFC Current', rootType: 'ASSET', accountType: 'BANK', isGroup: false, isActive: true, isFrozen: false, templateKey: null, parentId: null },
      { id: 'acc-interest', code: '5224', name: 'Interest and Fees on Taxes', rootType: 'EXPENSE', accountType: 'EXPENSE_ACCOUNT', isGroup: false, isActive: true, isFrozen: false, templateKey: 'tax_interest_fees', parentId: null },
      { id: 'acc-tds', code: '2138', name: 'TDS Payable', rootType: 'LIABILITY', accountType: 'TAX', isGroup: false, isActive: true, isFrozen: false, templateKey: 'tds_payable', parentId: null },
    ],
  }),
}));
vi.mock('@/hooks/use-shops', () => ({ useShops: () => ({ data: [{ id: 's-1', shopName: 'Headquarters' }] }) }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u-1', shopId: 's-1' } }) }));
vi.mock('@/lib/permissions', () => ({ hasPermission: () => true }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const page = (path = '/compliance/tds/challans') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <TdsChallansPage />
    </MemoryRouter>,
  );

const deduction = (over: Partial<TdsDeduction> & Pick<TdsDeduction, 'documentId' | 'documentNumber' | 'tds'>): TdsDeduction => ({
  documentType: 'BILL',
  reference: null,
  date: '2026-11-10',
  supplierId: 'v-1',
  supplierName: 'Tumkur Traders',
  amount: '100000.00',
  dueDate: '2026-12-07',
  ...over,
});

describe('TDS challans', () => {
  beforeEach(() => {
    createMutate.mockReset();
    voidMutate.mockReset();
    deallocateMutate.mockReset();
    unpaidAsked.length = 0;
    state.list = [];
    state.detail = undefined;
    state.unpaid = [deduction({ documentId: 'bill-1', documentNumber: 'SBILL-00007', tds: '2100.00' }), deduction({ documentId: 'adv-1', documentNumber: 'PAY-00003', documentType: 'ADVANCE', tds: '800.00' })];
  });

  it("defaults the assessment year to that of last month's TDS", () => {
    expect(defaultAssessmentYear('2026-11-22')).toBe('2027-28');
    // In April the TDS paid is March's: the year before.
    expect(defaultAssessmentYear('2027-04-30')).toBe('2027-28');
    expect(defaultAssessmentYear('2026-04-05')).toBe('2026-27');
  });

  it('records a challan for the deductions ticked, its TDS their total, posted from the bank', () => {
    page();
    fireEvent.click(screen.getByRole('button', { name: 'Record a challan' }));
    const form = screen.getByTestId('challan-form');
    expect(screen.getByRole('button', { name: 'Record and post' })).toBeDisabled();
    expect(form).toHaveTextContent('Choose the section (nature of payment)');
    changeField(screen.getByLabelText('Nature of payment'), { target: { value: 'sec-194c' } });
    fireEvent.click(screen.getByLabelText('Paid SBILL-00007'));
    fireEvent.click(screen.getByLabelText('Paid PAY-00003'));
    expect(screen.getByTestId('challan-total')).toHaveTextContent('Paid on the challan ₹2,900.00');
    changeField(screen.getByLabelText('BSR code'), { target: { value: '0510032' } });
    changeField(screen.getByLabelText('Challan serial number'), { target: { value: '00123' } });
    changeField(screen.getByLabelText('Date paid'), { target: { value: '2026-12-05' } });
    expect(form).toHaveTextContent('Choose the bank or cash account it was paid from');
    // TDS Payable (a tax account) is not where a challan is paid from.
    expect(within(screen.getByLabelText('Paid from')).queryByText(/TDS Payable/)).toBeNull();
    changeField(screen.getByLabelText('Paid from'), { target: { value: 'acc-bank' } });
    // Interest calls for the account it is charged to, which defaults to Interest and Fees on Taxes.
    changeField(screen.getByLabelText('Interest'), { target: { value: '63' } });
    expect(screen.getByLabelText('Interest, fee and other charged to')).toHaveAttribute('data-value', 'acc-interest');
    fireEvent.click(screen.getByRole('button', { name: 'Record and post' }));
    expect(createMutate).toHaveBeenCalledWith(
      {
        shopId: 's-1',
        sectionId: 'sec-194c',
        minorHead: '200',
        assessmentYear: '2027-28',
        bsrCode: '0510032',
        challanSerial: '00123',
        depositDate: '2026-12-05',
        tds: 2900,
        interest: 63,
        bankAccountId: 'acc-bank',
        expenseAccountId: 'acc-interest',
        supplierBillIds: ['bill-1'],
        paymentEntryIds: ['adv-1'],
      },
      expect.anything(),
    );
  });

  it("offers only the deductions of the challan's assessment year, up to its date", () => {
    page();
    fireEvent.click(screen.getByRole('button', { name: 'Record a challan' }));
    changeField(screen.getByLabelText('Nature of payment'), { target: { value: 'sec-194c' } });
    changeField(screen.getByLabelText('BSR code'), { target: { value: '0510032' } });
    changeField(screen.getByLabelText('Challan serial number'), { target: { value: '00123' } });
    changeField(screen.getByLabelText('Date paid'), { target: { value: '2026-12-05' } });
    // The assessment year defaults to that of last month's TDS.
    expect(unpaidAsked.at(-1)).toEqual({ sectionId: 'sec-194c', to: '2026-12-05', assessmentYear: '2027-28' });
    fireEvent.click(screen.getByLabelText('Paid SBILL-00007'));
    // Another year: other deductions, and those ticked are let go.
    changeField(screen.getByLabelText('Assessment year'), { target: { value: '2026-27' } });
    expect(unpaidAsked.at(-1)).toEqual({ sectionId: 'sec-194c', to: '2026-12-05', assessmentYear: '2026-27' });
    expect(screen.getByLabelText('Paid SBILL-00007')).not.toBeChecked();
    // Half typed, it asks for no year rather than a wrong one, and says what is missing.
    changeField(screen.getByLabelText('Assessment year'), { target: { value: '2026-2' } });
    expect(unpaidAsked.at(-1)?.assessmentYear).toBeUndefined();
    expect(screen.getByTestId('challan-form')).toHaveTextContent('Give the assessment year, e.g. 2027-28');
  });

  it('records a challan of interest alone, for the quarter whose return it says', () => {
    page();
    fireEvent.click(screen.getByRole('button', { name: 'Record a challan' }));
    const form = screen.getByTestId('challan-form');
    changeField(screen.getByLabelText('Nature of payment'), { target: { value: 'sec-194c' } });
    changeField(screen.getByLabelText('BSR code'), { target: { value: '0510032' } });
    changeField(screen.getByLabelText('Challan serial number'), { target: { value: '00131' } });
    changeField(screen.getByLabelText('Date paid'), { target: { value: '2026-12-05' } });
    changeField(screen.getByLabelText('Paid from'), { target: { value: 'acc-bank' } });
    expect(form).toHaveTextContent('Give what it paid: the TDS (or tick the deductions it paid), interest or a fee');
    // Interest for TDS paid late, on a challan of its own: no TDS, so it says which quarter it is for.
    changeField(screen.getByLabelText('Interest'), { target: { value: '450' } });
    expect(form).toHaveTextContent('Choose the quarter whose return the interest or fee is for');
    expect(screen.getByRole('button', { name: 'Record and post' })).toBeDisabled();
    expect(optionsOf(screen.getByLabelText('For the return of'))).toContain('Q2 · July to September 2026-27');
    changeField(screen.getByLabelText('For the return of'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record and post' }));
    expect(createMutate).toHaveBeenCalledWith(
      {
        shopId: 's-1',
        sectionId: 'sec-194c',
        minorHead: '200',
        assessmentYear: '2027-28',
        bsrCode: '0510032',
        challanSerial: '00131',
        depositDate: '2026-12-05',
        tds: 0,
        interest: 450,
        bankAccountId: 'acc-bank',
        expenseAccountId: 'acc-interest',
        quarter: 2,
        supplierBillIds: [],
        paymentEntryIds: [],
      },
      expect.anything(),
    );
  });

  it('refuses deductions above the TDS given', () => {
    page();
    fireEvent.click(screen.getByRole('button', { name: 'Record a challan' }));
    changeField(screen.getByLabelText('Nature of payment'), { target: { value: 'sec-194c' } });
    fireEvent.click(screen.getByLabelText('Paid SBILL-00007'));
    changeField(screen.getByLabelText('BSR code'), { target: { value: '0510032' } });
    changeField(screen.getByLabelText('Challan serial number'), { target: { value: '00123' } });
    changeField(screen.getByLabelText('TDS'), { target: { value: '1000' } });
    expect(screen.getByTestId('challan-form')).toHaveTextContent('The deductions ticked come to 2,100.00, more than the TDS on the challan');
  });

  it('opens a challan with the deductions it paid, takes one off, and voids it', () => {
    state.detail = {
      id: 'ch-1', shopId: 's-1', sectionId: 'sec-194c', minorHead: '200', assessmentYear: '2027-28', bsrCode: '0510032', challanSerial: '00123', depositDate: '2026-12-08',
      tds: '2100', surcharge: '0', cess: '0', interest: '0', fee: '0', other: '0', total: '2100', status: 'POSTED', voidReason: null, remarks: null,
      section: { id: 'sec-194c', code: '194C', name: 'Payment to contractors' }, allocated: '2100.00', unallocated: '0.00', interestDue: '63.00',
      bankAccount: { id: 'acc-bank', code: '1121', name: 'HDFC Current' }, payableAccount: { id: 'acc-tds', code: '2138', name: 'TDS Payable' }, expenseAccount: null,
      allocations: [{ ...deduction({ documentId: 'bill-1', documentNumber: 'SBILL-00007', tds: '2100.00' }), id: 'al-1', late: true }],
      vouchers: [{ id: 'v-1', reference: 'TDS 00123', sourceEvent: 'POST', postingDate: '2026-12-08' }],
    };
    page('/compliance/tds/challans?challan=ch-1');
    const detail = screen.getByTestId('challan-detail');
    expect(detail).toHaveTextContent('paid late (due');
    expect(screen.getByTestId('challan-interest')).toHaveTextContent('interest of ₹63.00 may be due');
    fireEvent.click(within(screen.getByTestId('challan-allocations')).getByRole('button', { name: 'Take off' }));
    expect(deallocateMutate).toHaveBeenCalledWith({ id: 'ch-1', allocationId: 'al-1' }, expect.anything());
    changeField(screen.getByLabelText('Void it'), { target: { value: 'Wrong serial number' } });
    fireEvent.click(screen.getByRole('button', { name: 'Void' }));
    expect(voidMutate).toHaveBeenCalledWith({ id: 'ch-1', reason: 'Wrong serial number' }, expect.anything());
  });

  it('lists challans with what each paid and has not matched', () => {
    state.list = [
      { id: 'ch-1', shopId: 's-1', sectionId: 'sec-194c', minorHead: '200', assessmentYear: '2027-28', bsrCode: '0510032', challanSerial: '00123', depositDate: '2026-12-05', tds: '2900', surcharge: '0', cess: '0', interest: '0', fee: '0', other: '0', total: '2900', status: 'POSTED', voidReason: null, remarks: null, section: { id: 'sec-194c', code: '194C', name: 'Payment to contractors' }, allocated: '2100.00', unallocated: '800.00' },
    ];
    page();
    const row = within(screen.getByTestId('challan-list')).getByRole('row', { name: /0510032 \/ 00123/ });
    expect(row).toHaveTextContent('194C');
    expect(row).toHaveTextContent('800.00');
  });

  it('opens a challan from its row, and the bill a challan paid from that row', () => {
    state.list = [
      { id: 'ch-1', shopId: 's-1', sectionId: 'sec-194c', minorHead: '200', assessmentYear: '2027-28', bsrCode: '0510032', challanSerial: '00123', depositDate: '2026-12-05', tds: '2100', surcharge: '0', cess: '0', interest: '0', fee: '0', other: '0', total: '2100', status: 'POSTED', voidReason: null, remarks: null, section: { id: 'sec-194c', code: '194C', name: 'Payment to contractors' }, allocated: '2100.00', unallocated: '0.00' },
    ];
    state.detail = {
      ...state.list[0], interestDue: '0.00',
      bankAccount: { id: 'acc-bank', code: '1121', name: 'HDFC Current' }, payableAccount: { id: 'acc-tds', code: '2138', name: 'TDS Payable' }, expenseAccount: null,
      allocations: [{ ...deduction({ documentId: 'bill-1', documentNumber: 'SBILL-00007', tds: '2100.00' }), id: 'al-1', late: false }],
      vouchers: [],
    };
    render(
      <MemoryRouter initialEntries={['/compliance/tds/challans']}>
        <TdsChallansPage />
        <Where />
      </MemoryRouter>,
    );
    expect(screen.queryByTestId('challan-detail')).not.toBeInTheDocument();
    fireEvent.click(within(screen.getByTestId('challan-list')).getByText('194C'));
    fireEvent.click(within(screen.getByTestId('challan-allocations')).getByText('Tumkur Traders'));
    expect(screen.getByTestId('where').textContent).toBe('/supplier-bills/bill-1');
  });
});
