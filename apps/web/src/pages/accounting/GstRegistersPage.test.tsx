import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { Gstr1, Gstr3b, GstRegister, HsnSummary } from '@/hooks/accounting/use-gst-reports';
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
  },
  inwardExempt: { interState: '0.00', intraState: '300.00' },
  reverseChargeCash: amounts('0.00', '500.00', '0.00', '0.00'),
};

const registerArgs = vi.fn();
const downloadJson = vi.fn((_return: unknown, _input: unknown) => Promise.resolve());
const download = vi.fn((_report: unknown, _filters: unknown) => Promise.resolve());
vi.mock('@/hooks/accounting/use-gst-reports', () => ({
  useGstRegister: (kind: string, filters: unknown) => {
    registerArgs(kind, filters);
    return { data: kind === 'sales' ? salesDocuments : purchaseDocuments, isLoading: false, isError: false };
  },
  useHsnSummary: () => ({ data: hsn, isLoading: false, isError: false }),
  useGstr1: () => ({ data: gstr1, isLoading: false, isError: false }),
  useGstr3b: () => ({ data: gstr3b, isLoading: false, isError: false }),
  downloadGstReportCsv: (report: unknown, filters: unknown) => download(report, filters),
  downloadReturnJson: (gstReturn: unknown, input: unknown) => downloadJson(gstReturn, input),
}));
vi.mock('@/hooks/accounting/use-gst', () => ({
  useGstOverview: () => ({ data: { registrations: [{ id: 'r-1', gstin: '29AAACW1234K1ZB', tradeName: 'Main', legalName: null }], shops: [{ id: 's-1', shopName: 'HQ' }] } }),
}));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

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
    fireEvent.change(screen.getByLabelText('GSTIN'), { target: { value: 'r-1' } });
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
    fireEvent.change(screen.getByLabelText('Return month'), { target: { value: '2026-11' } });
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
    fireEvent.change(screen.getByLabelText('Return month'), { target: { value: '2026-11' } });
    fireEvent.click(screen.getByRole('button', { name: 'Download GSTR-3B JSON' }));
    expect(downloadJson).toHaveBeenCalledWith('gstr3b', { month: '2026-11', registrationId: '', shopId: '' });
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
