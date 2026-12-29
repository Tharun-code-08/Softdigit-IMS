import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BillOfEntry, BillOfEntryDetail, BillOfEntryDraft } from '@/hooks/compliance/use-bills-of-entry';
import { BillsOfEntryPage, billOfEntryTotals, lineIgst } from './BillsOfEntryPage';

// Slice 9.4: bills of entry, recorded from an import bill or by hand, and voided.

const createMutate = vi.fn();
const voidMutate = vi.fn();
const state: { list: BillOfEntry[]; detail?: BillOfEntryDetail; draft?: BillOfEntryDraft } = { list: [] };

vi.mock('@/hooks/compliance/use-bills-of-entry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/compliance/use-bills-of-entry')>()),
  useBillsOfEntry: () => ({ data: state.list, isLoading: false, error: null }),
  useBillOfEntry: (id: string | null) => ({ data: id ? state.detail : undefined, isLoading: false, error: null }),
  useBillOfEntryDraft: (billId: string | null) => ({ data: billId ? state.draft : undefined, error: null }),
  useCreateBillOfEntry: () => ({ mutate: createMutate, isPending: false }),
  useVoidBillOfEntry: () => ({ mutate: voidMutate, isPending: false }),
}));
vi.mock('@/hooks/accounting/use-accounting-status', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/accounting/use-accounting-status')>()),
  useGlAccounts: () => ({
    data: [
      { id: 'acc-duty', code: '5130', name: 'Customs Duty', rootType: 'EXPENSE', accountType: 'CHARGEABLE', isGroup: false, isActive: true, isFrozen: false, templateKey: 'customs_duty', parentId: null },
      { id: 'acc-payable', code: '2160', name: 'Customs Duty Payable', rootType: 'LIABILITY', accountType: null, isGroup: false, isActive: true, isFrozen: false, templateKey: 'customs_duty_payable', parentId: null },
      { id: 'acc-bank', code: '1121', name: 'HDFC Current', rootType: 'ASSET', accountType: 'BANK', isGroup: false, isActive: true, isFrozen: false, templateKey: null, parentId: null },
      { id: 'acc-creditors', code: '2111', name: 'Creditors', rootType: 'LIABILITY', accountType: 'PAYABLE', isGroup: false, isActive: true, isFrozen: false, templateKey: 'creditors', parentId: null },
      { id: 'acc-output-igst', code: '2133', name: 'Output Tax IGST', rootType: 'LIABILITY', accountType: 'TAX', isGroup: false, isActive: true, isFrozen: false, templateKey: 'output_igst', parentId: null },
    ],
  }),
}));
vi.mock('@/hooks/use-shops', () => ({ useShops: () => ({ data: [{ id: 's-1', shopName: 'Headquarters' }] }) }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u-1', shopId: 's-1' } }) }));
vi.mock('@/lib/permissions', () => ({ hasPermission: () => true }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const page = (path = '/compliance/gst/bills-of-entry') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <BillsOfEntryPage />
    </MemoryRouter>,
  );

const line = { description: '', hsnCode: '', quantity: '', uom: '', assessableValue: '250000', customsDuty: '27500', gstRate: '5', igst: '', cess: '', itc: true };

describe('bills of entry', () => {
  beforeEach(() => {
    createMutate.mockReset();
    voidMutate.mockReset();
    state.list = [];
    state.detail = undefined;
    state.draft = undefined;
  });

  it('works out IGST on the assessable value plus duty unless the bill of entry gives its own, and the total paid to customs', () => {
    expect(lineIgst(line)).toBe(13875);
    expect(lineIgst({ ...line, igst: '13875.40' })).toBe(13875.4);
    expect(billOfEntryTotals([line, { ...line, assessableValue: '1000', customsDuty: '0', gstRate: '18', cess: '30' }])).toEqual({ assessable: 251000, duty: 27500, igst: 14055, cess: 30, total: 41585 });
  });

  it("starts from an import bill's lines and records the bill of entry against it, with the customs accounts", () => {
    state.draft = {
      shopId: 's-1',
      supplierBill: { id: 'bill-1', billNumber: 'SB-0007', supplierInvoiceNumber: 'INV-88', billDate: '2026-11-10', currency: 'USD' },
      supplier: { id: 'v-1', supplierName: 'Shenzhen Spindles Ltd' },
      billsOfEntry: [],
      lines: [{ description: 'Cotton yarn', hsnCode: '52051210', quantity: '500', uom: 'KGS', assessableValue: '249000.00', customsDuty: '0.00', gstRate: '5' }],
    };
    page('/compliance/gst/bills-of-entry?bill=bill-1');
    const form = screen.getByTestId('boe-form');
    expect(form).toHaveTextContent('For the goods on supplier bill SB-0007 from Shenzhen Spindles Ltd');
    expect(screen.getByLabelText('Line 1 item')).toHaveValue('Cotton yarn');
    fireEvent.change(screen.getByLabelText('Bill of entry number'), { target: { value: '4567890' } });
    fireEvent.change(screen.getByLabelText('Port code'), { target: { value: 'inmaa1' } });
    fireEvent.change(screen.getByLabelText('Line 1 assessable value'), { target: { value: '250000' } });
    fireEvent.change(screen.getByLabelText('Line 1 customs duty'), { target: { value: '27500' } });
    expect(screen.getByLabelText('Line 1 IGST')).toHaveAttribute('placeholder', '13,875.00');
    expect(screen.getByTestId('boe-totals')).toHaveTextContent('Paid to customs ₹41,375.00');
    // Creditors (a party account) and Output IGST (a tax account) are not offered for what customs is owed.
    expect(within(screen.getByLabelText('Paid from or owed in')).queryByText(/Creditors/)).toBeNull();
    expect(within(screen.getByLabelText('Paid from or owed in')).queryByText(/Output Tax IGST/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Record and post' }));
    expect(createMutate).toHaveBeenCalledWith(
      expect.objectContaining({
        shopId: 's-1',
        number: '4567890',
        portCode: 'INMAA1',
        supplierBillId: 'bill-1',
        dutyAccountId: 'acc-duty',
        payableAccountId: 'acc-payable',
        lines: [{ description: 'Cotton yarn', hsnCode: '52051210', quantity: 500, uom: 'KGS', assessableValue: 250000, customsDuty: 27500, gstRate: 5 }],
      }),
      expect.anything(),
    );
  });

  it("starts from a goods-receipt bill's line with no description of its own, and asks for one", () => {
    state.draft = {
      shopId: 's-1',
      supplierBill: { id: 'bill-2', billNumber: 'SB-0008', supplierInvoiceNumber: null, billDate: '2026-11-10', currency: 'USD' },
      supplier: { id: 'v-1', supplierName: 'Shenzhen Spindles Ltd' },
      billsOfEntry: [],
      lines: [{ description: null, hsnCode: '84483310', quantity: '100', uom: 'NOS', assessableValue: '252000.00', customsDuty: '0.00', gstRate: '18' }],
    };
    page('/compliance/gst/bills-of-entry?bill=bill-2');
    expect(screen.getByLabelText('Line 1 item')).toHaveValue('');
    fireEvent.change(screen.getByLabelText('Bill of entry number'), { target: { value: '4567890' } });
    fireEvent.change(screen.getByLabelText('Port code'), { target: { value: 'INMAA1' } });
    expect(screen.getByTestId('boe-form')).toHaveTextContent('Every line needs a description');
  });

  it('says what a bill of entry still needs before it can be recorded', () => {
    page();
    fireEvent.click(screen.getByRole('button', { name: 'Record a bill of entry' }));
    expect(screen.getByRole('button', { name: 'Record and post' })).toBeDisabled();
    expect(screen.getByTestId('boe-form')).toHaveTextContent('Give the bill of entry number');
  });

  it('lists bills of entry and voids one from its page', () => {
    const boe: BillOfEntry = {
      id: 'boe-1', shopId: 's-1', gstin: '29AAACW1234K1Z9', number: '4567890', date: '2026-11-18', portCode: 'INMAA1', supplierId: 'v-1', supplierBillId: 'bill-1', sezGstin: null,
      assessableValue: '250000.00', customsDuty: '27500.00', igst: '13875.00', cess: '0.00', totalAmount: '41375.00', status: 'POSTED', voidReason: null, voidedAt: null, remarks: null,
      supplier: { id: 'v-1', supplierName: 'Shenzhen Spindles Ltd' }, supplierBill: { id: 'bill-1', billNumber: 'SB-0007' },
    };
    state.list = [boe];
    state.detail = {
      ...boe,
      lines: [{ id: 'l-1', lineNo: 1, description: 'Cotton yarn', hsnCode: '52051210', quantity: '500.000', uom: 'KGS', assessableValue: '250000.00', customsDuty: '27500.00', gstRate: '5.0000', igst: '13875.00', cess: '0.00', itcEligible: true }],
      dutyAccount: { id: 'acc-duty', code: '5130', name: 'Customs Duty' },
      payableAccount: { id: 'acc-payable', code: '2160', name: 'Customs Duty Payable' },
      vouchers: [{ id: 'v1', reference: 'BOE 4567890', sourceEvent: 'POST', postingDate: '2026-11-18' }],
    };
    page('/compliance/gst/bills-of-entry?record=boe-1');
    expect(screen.getByTestId('boe-list')).toHaveTextContent('4567890');
    const detail = screen.getByTestId('boe-detail');
    expect(detail).toHaveTextContent('Duty charged to 5130 Customs Duty; customs 2160 Customs Duty Payable. Vouchers: posted 18 Nov 2026.');
    fireEvent.change(screen.getByLabelText('Void it'), { target: { value: 'Wrong port' } });
    fireEvent.click(screen.getByRole('button', { name: 'Void' }));
    expect(voidMutate).toHaveBeenCalledWith({ id: 'boe-1', reason: 'Wrong port' }, expect.anything());
  });

  it('opens a bill of entry when its row is clicked', () => {
    state.list = [
      {
        id: 'boe-1', shopId: 's-1', gstin: '29AAACW1234K1Z9', number: '4567890', date: '2026-11-18', portCode: 'INMAA1', supplierId: 'v-1', supplierBillId: null, sezGstin: null,
        assessableValue: '250000.00', customsDuty: '27500.00', igst: '13875.00', cess: '0.00', totalAmount: '41375.00', status: 'POSTED', voidReason: null, voidedAt: null, remarks: null,
        supplier: { id: 'v-1', supplierName: 'Shenzhen Spindles Ltd' }, supplierBill: null,
      },
    ];
    state.detail = { ...state.list[0], lines: [], dutyAccount: { id: 'acc-duty', code: '5130', name: 'Customs Duty' }, payableAccount: { id: 'acc-payable', code: '2160', name: 'Customs Duty Payable' }, vouchers: [] };
    page();
    expect(screen.queryByTestId('boe-detail')).not.toBeInTheDocument();
    fireEvent.click(within(screen.getByTestId('boe-list')).getByText('Shenzhen Spindles Ltd'));
    expect(screen.getByTestId('boe-detail')).toBeInTheDocument();
  });
});
