import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { changeField } from '@/test/choose';
import type { Gstr1, Gstr3b, Gstr3bLedger, GstRegister, HsnSummary } from '@/hooks/compliance/use-gst-reports';
import { GstRegistersPage } from './GstRegistersPage';

const period = { from: '2026-11-01', to: '2026-11-15' };
const salesDocuments: GstRegister = {
  period,
  view: 'documents',
  rows: [
    { date: '2026-11-10', documentType: 'INVOICE', documentId: 'i-1', number: 'INV-1', reference: null, partyName: 'Bengaluru Traders', partyGstin: '29AABCT1332L1ZA', ownGstin: '29AAACW1234K1ZB', placeOfSupply: '29', interState: false, reverseCharge: false, taxable: '20000.00', cgst: '500.00', sgst: '500.00', igst: '0.00', cess: '0.00', total: '21000.00' },
    { date: '2026-11-12', documentType: 'CREDIT_NOTE', documentId: 'c-1', number: 'CN-1', reference: 'INV-1', partyName: 'Bengaluru Traders', partyGstin: '29AABCT1332L1ZA', ownGstin: '29AAACW1234K1ZB', placeOfSupply: '29', interState: false, reverseCharge: false, taxable: '-2000.00', cgst: '-50.00', sgst: '-50.00', igst: '0.00', cess: '0.00', total: '-2100.00' },
  ],
  totals: { documents: 2, taxable: '18000.00', cgst: '450.00', sgst: '450.00', igst: '0.00', cess: '0.00', total: '18900.00' },
};
const purchaseDocuments: GstRegister = {
  period,
  view: 'documents',
  rows: [
    { date: '2026-11-11', documentType: 'BILL', documentId: 'b-1', number: 'SB-1', reference: 'MM/77', partyName: 'Pune Transport', partyGstin: null, ownGstin: null, placeOfSupply: '29', interState: true, reverseCharge: true, taxable: '10000.00', cgst: '0.00', sgst: '0.00', igst: '500.00', cess: '0.00', total: '10000.00', itcEligible: '500.00', itcIneligible: '0.00' },
  ],
  totals: { documents: 1, taxable: '10000.00', cgst: '0.00', sgst: '0.00', igst: '500.00', cess: '0.00', total: '10000.00', itcEligible: '500.00', itcIneligible: '0.00' },
};
const hsn: HsnSummary = {
  period,
  side: 'outward',
  rows: [{ b2b: true, hsn: '5007', description: 'Silk', uom: 'NOS', rate: '5', quantity: '1', taxable: '18000.00', igst: '0.00', cgst: '450.00', sgst: '450.00', cess: '0.00', total: '18900.00' }],
  totals: { quantity: '1', taxable: '18000.00', igst: '0.00', cgst: '450.00', sgst: '450.00', cess: '0.00', total: '18900.00' },
};

const gstr1: Gstr1 = {
  period,
  gstin: '29AAACW1234K1ZB',
  gstins: ['29AAACW1234K1ZB'],
  b2b: [{ number: 'INV-1', date: '2026-11-10', value: '21500.00', placeOfSupply: '29', partyName: 'Bengaluru Traders', partyGstin: '29AABCT1332L1ZA', items: [{ rate: '5', taxable: '20000.00', igst: '0.00', cgst: '500.00', sgst: '500.00', cess: '0.00' }] }],
  b2cl: [],
  b2cs: [{ supplyType: 'INTER', placeOfSupply: '33', rate: '5', taxable: '10000.00', igst: '500.00', cgst: '0.00', sgst: '0.00', cess: '0.00' }],
  exp: [],
  cdnr: [],
  cdnur: [],
  nil: [{ supplyType: 'INTRAB2B', nilRated: '500.00' }],
  hsn: { b2b: [], b2c: [] },
  documents: [{ kind: 'INVOICE', from: 'INV-1', to: 'INV-5', total: 5, cancelled: 1, issued: 4 }],
  summary: [
    { section: 'B2B', documents: 1, taxable: '20000.00', igst: '0.00', cgst: '500.00', sgst: '500.00', cess: '0.00' },
    { section: 'B2CS', documents: 1, taxable: '10000.00', igst: '500.00', cgst: '0.00', sgst: '0.00', cess: '0.00' },
  ],
  warnings: ['1 line has no HSN code; table 12 needs one for every line.'],
};

const amounts = (taxable: string, igst: string, cgst: string, sgst: string) => ({ taxable, igst, cgst, sgst, cess: '0.00' });
const nothing = amounts('0.00', '0.00', '0.00', '0.00');
const gstr3b: Gstr3b = {
  period,
  gstin: '29AAACW1234K1ZB',
  gstins: ['29AAACW1234K1ZB'],
  outward: { taxable: amounts('29000.00', '450.00', '500.00', '500.00'), zeroRated: nothing, nilExempt: amounts('500.00', '0.00', '0.00', '0.00'), reverseCharge: amounts('10000.00', '500.00', '0.00', '0.00'), nonGst: nothing },
  interStateUnregistered: [{ placeOfSupply: '33', taxable: '9000.00', igst: '450.00' }],
  itc: {
    importGoods: nothing,
    importServices: nothing,
    reverseCharge: amounts('0.00', '500.00', '0.00', '0.00'),
    isd: nothing,
    others: amounts('0.00', '0.00', '150.00', '150.00'),
    available: amounts('0.00', '500.00', '150.00', '150.00'),
    reversedRules: amounts('0.00', '0.00', '50.00', '50.00'),
    reversedOthers: nothing,
    net: amounts('0.00', '500.00', '100.00', '100.00'),
    reclaimed: nothing,
    ineligible: nothing,
  },
  inwardExempt: { interState: '0.00', intraState: '300.00' },
  reverseChargeCash: amounts('0.00', '500.00', '0.00', '0.00'),
  itcSource: 'BOOKS',
  gstr2b: null,
  itcReversedBreakdown: null,
  itcHeldBack: null,
  itcReclaimed: [],
  itcReclaimable: null,
  reclaimBalance: null,
  filing: null,
  itcNotes: ['Input tax credit is from the books, which may take credit the portal does not allow: upload the GSTR-2B for Nov 2026 to take it as GSTR-2B shows it'],
};
const tax = (cgst: string) => ({ igst: '0.00', cgst, sgst: cgst, cess: '0.00' });
let gstr1Data: Gstr1 = gstr1;
let gstr3bData: Gstr3b = gstr3b;
let ledgerData: Gstr3bLedger[] = [];
let canAct = true;
const markFiled = vi.fn();
const undoFiling = vi.fn();

const registerArgs = vi.fn();
const downloadJson = vi.fn((_return: unknown, _input: unknown) => Promise.resolve());
const download = vi.fn((_report: unknown, _filters: unknown) => Promise.resolve());
vi.mock('@/hooks/compliance/use-gst-reports', () => ({
  useGstRegister: (kind: string, filters: unknown) => {
    registerArgs(kind, filters);
    return { data: kind === 'sales' ? salesDocuments : purchaseDocuments, isLoading: false, isError: false };
  },
  useHsnSummary: () => ({ data: hsn, isLoading: false, isError: false }),
  useGstr1: () => ({ data: gstr1Data, isLoading: false, isError: false }),
  useGstr3b: () => ({ data: gstr3bData, isLoading: false, isError: false }),
  useGstr3bLedger: () => ({ data: ledgerData, isLoading: false, isError: false }),
  useMarkGstr3bFiled: () => ({ mutate: markFiled, isPending: false }),
  useUndoGstr3bFiling: () => ({ mutate: undoFiling, isPending: false }),
  downloadGstReportCsv: (report: unknown, filters: unknown) => download(report, filters),
  downloadReturnJson: (gstReturn: unknown, input: unknown) => downloadJson(gstReturn, input),
}));
vi.mock('@/hooks/compliance/use-gst', () => ({
  useGstOverview: () => ({ data: { registrations: [{ id: 'r-1', gstin: '29AAACW1234K1ZB', tradeName: 'Main', legalName: null }], shops: [{ id: 's-1', shopName: 'HQ' }] } }),
}));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u-1' } }) }));
vi.mock('@/lib/permissions', () => ({ hasPermission: () => canAct }));

const renderPage = () =>
  render(
    <MemoryRouter>
      <GstRegistersPage />
    </MemoryRouter>,
  );

describe('GstRegistersPage', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows the sales register with notes signed, the place of supply, and the totals', () => {
    renderPage();
    const table = screen.getByTestId('gst-register');
    expect(within(table).getByText('INV-1')).toBeInTheDocument();
    expect(within(table).getByText('Credit note · on INV-1')).toBeInTheDocument();
    expect(within(table).getAllByText('Karnataka (29)')).toHaveLength(2);
    expect(within(table).getByText('-2,100.00')).toBeInTheDocument();
    expect(within(table).getByText('Total (2 documents)')).toBeInTheDocument();
    expect(screen.getByTestId('gst-period')).toHaveTextContent('(this month to date)');
  });

  it('shows purchases with reverse charge and input tax credit, then filters and downloads', () => {
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'Purchase register' }));
    const table = screen.getByTestId('gst-register');
    expect(within(table).getByText('Bill · MM/77 · reverse charge')).toBeInTheDocument();
    expect(within(table).getByText('Unregistered')).toBeInTheDocument();
    changeField(screen.getByLabelText('GSTIN'), { target: { value: 'r-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'By line' }));
    expect(registerArgs).toHaveBeenLastCalledWith('purchases', { from: '', to: '', registrationId: 'r-1', shopId: '', view: 'items' });
    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    expect(download).toHaveBeenCalledWith('purchases', { from: '', to: '', registrationId: 'r-1', shopId: '', view: 'items' });
  });

  it('shows GSTR-1 table by table with its warnings, and downloads the JSON for a month', () => {
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'GSTR-1' }));
    expect(screen.getByText('For GSTIN 29AAACW1234K1ZB')).toBeInTheDocument();
    expect(screen.getByTestId('gstr1-warnings')).toHaveTextContent('1 line has no HSN code');
    const summary = screen.getByTestId('gstr1-summary');
    expect(within(summary).getByText('B2B invoices (4A)')).toBeInTheDocument();
    expect(within(summary).getByText('B2C small (7)')).toBeInTheDocument();
    expect(within(screen.getByTestId('gstr1-b2b')).getByText('5% on 20,000.00')).toBeInTheDocument();
    expect(screen.getByTestId('gstr1-nil')).toHaveTextContent('Within the state, to registered: 500.00');
    expect(within(screen.getByTestId('gstr1-documents')).getByText('INV-5')).toBeInTheDocument();
    changeField(screen.getByLabelText('Return month'), { target: { value: '2026-11' } });
    fireEvent.click(screen.getByRole('button', { name: 'Download GSTR-1 JSON' }));
    expect(downloadJson).toHaveBeenCalledWith('gstr1', { month: '2026-11', registrationId: '', shopId: '' });
  });

  it('shows GSTR-3B table by table, and downloads its JSON for a month', () => {
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'GSTR-3B' }));
    const supplies = screen.getByTestId('gstr3b-supplies');
    expect(within(supplies).getByText('(a) Outward taxable supplies')).toBeInTheDocument();
    expect(within(supplies).getByText('29,000.00')).toBeInTheDocument();
    expect(within(screen.getByTestId('gstr3b-inter-state')).getByText('Tamil Nadu (33)')).toBeInTheDocument();
    const itc = screen.getByTestId('gstr3b-itc');
    expect(within(itc).getByText('(B)(1) Reversed: section 17(5) and rules 38, 42, 43')).toBeInTheDocument();
    expect(within(itc).getAllByText('100.00')).toHaveLength(2);
    expect(screen.getByTestId('gstr3b-exempt')).toHaveTextContent('within the state 300.00');
    expect(screen.getByText(/Tax on reverse charge supplies is paid in cash/)).toBeInTheDocument();
    changeField(screen.getByLabelText('Return month'), { target: { value: '2026-11' } });
    fireEvent.click(screen.getByRole('button', { name: 'Download GSTR-3B JSON' }));
    expect(downloadJson).toHaveBeenCalledWith('gstr3b', { month: '2026-11', registrationId: '', shopId: '' });
    expect(screen.getByTestId('gstr3b-itc-source')).toHaveTextContent('Credit from the books.');
    expect(screen.getByTestId('gstr3b-itc-notes')).toHaveTextContent('upload the GSTR-2B for Nov 2026');
  });

  it("says GSTR-3B's credit comes from the month's GSTR-2B, and what its reversals are made of", () => {
    gstr3bData = {
      ...gstr3b,
      itc: { ...gstr3b.itc, reversedOthers: amounts('0.00', '0.00', '378.00', '378.00'), ineligible: amounts('0.00', '0.00', '30.00', '30.00') },
      itcSource: 'GSTR2B',
      gstr2b: { id: 'imp-1', period: '2026-11', generatedOn: '2026-12-14', uploadedAt: '2026-12-15T10:00:00Z' },
      itcReversedBreakdown: { creditNotes: tax('90.00'), notInBooks: tax('270.00'), aboveBooks: tax('18.00'), amendmentsDown: tax('0.00') },
      itcHeldBack: { ...tax('90.00'), bills: 1 },
      itcNotes: ['1 bill with ₹180.00 of credit is not in any GSTR-2B yet; the credit is taken in the month the 2B shows it'],
    };
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'GSTR-3B' }));
    const source = screen.getByTestId('gstr3b-itc-source');
    expect(source).toHaveTextContent('Credit as the GSTR-2B for Nov 2026 shows it');
    expect(within(source).getByRole('link', { name: 'Open the reconciliation' })).toHaveAttribute('href', '/compliance/gst/gstr-2b?id=imp-1');
    expect(within(screen.getByTestId('gstr3b-itc')).getByText('(D)(2) Not available: section 16(4) and place of supply')).toBeInTheDocument();
    const reversed = screen.getByTestId('gstr3b-itc-reversed');
    expect(within(reversed).getByText('Credit notes from suppliers')).toBeInTheDocument();
    expect(within(reversed).queryByText('Amendments that lower a document')).not.toBeInTheDocument();
    expect(screen.getByTestId('gstr3b-itc-notes')).toHaveTextContent('not in any GSTR-2B yet');
    gstr3bData = gstr3b;
  });

  it("marks a whole month's GSTR-3B as filed, and shows what it takes back under 4(D)(1)", () => {
    const month = { from: '2026-09-01', to: '2026-09-30' };
    gstr3bData = {
      ...gstr3b,
      period: month,
      itcSource: 'GSTR2B',
      gstr2b: { id: 'imp-9', period: '2026-09', generatedOn: '2026-10-14', uploadedAt: '2026-10-15T10:00:00Z' },
      itc: { ...gstr3b.itc, reclaimed: amounts('0.00', '0.00', '270.00', '270.00') },
      itcReclaimed: [{ month: '2026-08', document: 'RR/900 (29AAFCR8765Q1ZX)', reason: 'NOT_IN_BOOKS', reversed: tax('270.00'), reclaimedBefore: tax('0.00'), reclaimed: tax('270.00') }],
      itcReclaimable: { ...tax('90.00'), documents: 1 },
      reclaimBalance: tax('270.00'),
    };
    ledgerData = [{ gstin: '29AAACW1234K1ZB', balance: tax('270.00'), months: [{ id: 'f-8', month: '2026-08', filedOn: '2026-09-20', arn: null, itcSource: 'GSTR2B', markedAt: '2026-09-20T10:00:00Z', reversed: { ...tax('270.00'), documents: 1 }, reclaimed: { ...tax('0.00'), documents: 0 }, balance: tax('270.00'), canUndo: true }] }];
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'GSTR-3B' }));
    const reclaimed = screen.getByTestId('gstr3b-itc-reclaimed');
    expect(within(reclaimed).getByText('RR/900 (29AAFCR8765Q1ZX)')).toBeInTheDocument();
    expect(within(reclaimed).getByText('Bill not in your books then')).toBeInTheDocument();
    expect(within(reclaimed).getByText('540.00')).toBeInTheDocument();
    expect(within(screen.getByTestId('gstr3b-itc')).getByText('(D)(1) Reclaimed: reversed under (B)(2) earlier').closest('tr')).toHaveTextContent('270.00');

    const filing = screen.getByTestId('gstr3b-filing');
    expect(within(filing).getByTestId('gstr3b-reclaimable')).toHaveTextContent('180.00 on 1 document may be taken back later.');
    expect(within(screen.getByTestId('gstr3b-reclaim-ledger')).getByText('Aug 2026')).toBeInTheDocument();
    changeField(within(filing).getByLabelText('Filed on'), { target: { value: '2026-10-20' } });
    changeField(within(filing).getByLabelText('ARN'), { target: { value: ' AA2910260123456 ' } });
    fireEvent.click(within(filing).getByRole('button', { name: 'Mark as filed' }));
    expect(markFiled).toHaveBeenCalledWith({ month: '2026-09', registrationId: undefined, filedOn: '2026-10-20', arn: 'AA2910260123456' }, expect.anything());
    gstr3bData = gstr3b;
    ledgerData = [];
  });

  it('undoes the latest filed month with a reason, and offers nothing to someone who may not file', () => {
    const month = { from: '2026-08-01', to: '2026-08-31' };
    gstr3bData = { ...gstr3b, period: month, filing: { id: 'f-8', filedOn: '2026-09-20', arn: 'AA2909260123456', itcSource: 'GSTR2B', markedAt: '2026-09-20T10:00:00Z' } };
    ledgerData = [{ gstin: '29AAACW1234K1ZB', balance: tax('0.00'), months: [{ id: 'f-8', month: '2026-08', filedOn: '2026-09-20', arn: 'AA2909260123456', itcSource: 'GSTR2B', markedAt: '2026-09-20T10:00:00Z', reversed: { ...tax('0.00'), documents: 0 }, reclaimed: { ...tax('0.00'), documents: 0 }, balance: tax('0.00'), canUndo: true }] }];
    const { unmount } = renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'GSTR-3B' }));
    const filing = screen.getByTestId('gstr3b-filing');
    expect(filing).toHaveTextContent('ARN AA2909260123456');
    fireEvent.click(within(filing).getByRole('button', { name: 'Undo filing' }));
    const confirm = within(filing).getByRole('button', { name: 'Undo filing' });
    expect(confirm).toBeDisabled();
    changeField(within(filing).getByLabelText('Why undo it'), { target: { value: 'Marked too early' } });
    fireEvent.click(confirm);
    expect(undoFiling).toHaveBeenCalledWith({ id: 'f-8', reason: 'Marked too early' }, expect.anything());
    unmount();

    canAct = false;
    gstr3bData = { ...gstr3b, period: month };
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'GSTR-3B' }));
    expect(screen.getByTestId('gstr3b-filing')).toHaveTextContent('Not marked as filed.');
    expect(screen.queryByRole('button', { name: 'Mark as filed' })).not.toBeInTheDocument();
    canAct = true;
    gstr3bData = gstr3b;
    ledgerData = [];
  });

  it('does not offer filing for part of a month, and shows the return month on request', () => {
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'GSTR-3B' }));
    expect(screen.queryByTestId('gstr3b-filing')).not.toBeInTheDocument();
    changeField(screen.getByLabelText('Return month'), { target: { value: '2026-02' } });
    fireEvent.click(within(screen.getByTestId('gstr3b-filing-hint')).getByRole('button', { name: 'Show Feb 2026' }));
    expect(screen.getByLabelText('From')).toHaveValue('2026-02-01');
    expect(screen.getByLabelText('To')).toHaveValue('2026-02-28');
  });

  it('shows exports in table 6A with their port and shipping bill, and SEZ supplies by type (slice 9.3)', () => {
    const item = { rate: '5', taxable: '200000.00', igst: '0.00', cgst: '0.00', sgst: '0.00', cess: '0.00' };
    gstr1Data = {
      ...gstr1,
      exp: [
        { exportType: 'WOPAY', number: 'INV-00031', date: '2026-11-10', value: '200000.00', partyName: 'Dubai Imports', portCode: null, shippingBillNumber: null, shippingBillDate: null, items: [item] },
        { exportType: 'WPAY', number: 'INV-00032', date: '2026-11-11', value: '10500.00', partyName: 'Dubai Imports', portCode: 'INMAA1', shippingBillNumber: '1234567', shippingBillDate: '2026-11-12', items: [{ ...item, taxable: '10000.00', igst: '500.00' }] },
      ],
      b2b: [{ number: 'INV-00033', date: '2026-11-12', value: '20000.00', placeOfSupply: '29', partyName: 'SEZ Unit', partyGstin: '29AAACS1234E1ZX', items: [{ ...item, taxable: '20000.00', rate: '18' }], invoiceType: 'SEWOP' }],
    };
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'GSTR-1' }));
    const exp = screen.getByTestId('gstr1-exp');
    expect(within(exp).getByText('Not given yet')).toBeInTheDocument();
    expect(within(exp).getByText(/INMAA1 · 1234567/)).toBeInTheDocument();
    expect(within(exp).getByText(/without IGST \(LUT\)/)).toBeInTheDocument();
    expect(within(screen.getByTestId('gstr1-b2b')).getByText(/SEZ, without IGST \(6B\)/)).toBeInTheDocument();
    gstr1Data = gstr1;
  });

  it('opens on the report and period a link gives', () => {
    render(
      <MemoryRouter initialEntries={['/compliance/gst/registers?tab=gstr3b&from=2026-10-01&to=2026-10-31']}>
        <GstRegistersPage />
      </MemoryRouter>,
    );
    expect(screen.getByRole('tab', { name: 'GSTR-3B' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByLabelText('From')).toHaveValue('2026-10-01');
    expect(screen.getByLabelText('To')).toHaveValue('2026-10-31');
    expect(screen.getByLabelText('Return month')).toHaveValue('2026-10');
  });

  it('shows the HSN summary of sales split B2B and B2C', () => {
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'HSN summary' }));
    const table = screen.getByTestId('hsn-summary');
    expect(within(table).getByText('B2B')).toBeInTheDocument();
    expect(within(table).getByText('5007')).toBeInTheDocument();
    expect(within(table).getAllByText('18,900.00')).toHaveLength(2);
  });
});
