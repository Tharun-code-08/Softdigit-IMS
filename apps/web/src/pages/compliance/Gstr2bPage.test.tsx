import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render as rtlRender, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { changeField } from '@/test/choose';
import type { BookDocument, Gstr2bCandidate, Gstr2bDocument, Gstr2bImport, Gstr2bReconciliation } from '@/hooks/compliance/use-gstr2b';
import { Gstr2bPage } from './Gstr2bPage';

const render = () =>
  rtlRender(
    <MemoryRouter>
      <Gstr2bPage />
    </MemoryRouter>,
  );

const uploadMutate = vi.fn();
const linkMutate = vi.fn();
const acceptMutate = vi.fn();
const unlinkMutate = vi.fn();
const perms = { tax: true };
let imports: Gstr2bImport[] = [];
let reconciliation: Gstr2bReconciliation | undefined;
let candidates: Gstr2bCandidate[] = [];

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname}{location.search}</output>;
}

vi.mock('@/hooks/compliance/use-gstr2b', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/compliance/use-gstr2b')>()),
  useGstr2bImports: () => ({ data: imports, isLoading: false }),
  useGstr2bReconciliation: () => ({ data: reconciliation, isLoading: false, error: null }),
  useGstr2bCandidates: () => ({ data: candidates, isLoading: false }),
  useUploadGstr2b: () => ({ mutate: uploadMutate, isPending: false }),
  useLinkGstr2b: () => ({ mutate: linkMutate, isPending: false }),
  useAcceptGstr2b: () => ({ mutate: acceptMutate, isPending: false }),
  useUnlinkGstr2b: () => ({ mutate: unlinkMutate, isPending: false }),
  useUnacceptGstr2b: () => ({ mutate: vi.fn(), isPending: false }),
  useRematchGstr2b: () => ({ mutate: vi.fn(), isPending: false }),
  useRemoveGstr2b: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/compliance/use-gst', () => ({ useGstOverview: () => ({ data: { registrations: [{ id: 'reg-29', gstin: '29AAACW1234K1Z9' }] } }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u-1' } }) }));
vi.mock('@/lib/permissions', () => ({ hasPermission: () => perms.tax }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const SUPPLIER = '29AAFCM4321P1ZX';
const book = (id: string, number: string, supplierNumber: string) => ({ id, kind: 'BILL' as const, number, supplierNumber, date: '2026-10-05', supplierId: 's1', supplierName: 'Mysore Mills', supplierGstin: SUPPLIER, reverseCharge: false, taxable: '10000.00', igst: '0.00', cgst: '900.00', sgst: '900.00', cess: '0.00' });
const doc = (over: Partial<Gstr2bDocument> & Pick<Gstr2bDocument, 'id' | 'number' | 'status'>): Gstr2bDocument => ({
  section: 'b2b',
  documentType: 'INVOICE',
  supplierGstin: SUPPLIER,
  supplierName: 'Mysore Mills',
  originalNumber: null,
  date: '2026-10-05',
  placeOfSupply: '29',
  reverseCharge: false,
  itcAvailable: true,
  itcReason: null,
  supplierFiledOn: '2026-11-11',
  supplierPeriod: '102026',
  taxable: '10000.00',
  igst: '0.00',
  cgst: '900.00',
  sgst: '900.00',
  cess: '0.00',
  value: '11800.00',
  accepted: false,
  acceptedNote: null,
  matchedBy: null,
  book: null,
  differences: [],
  note: null,
  ...over,
});
const itc = (total: string) => ({ igst: '0.00', cgst: '0.00', sgst: '0.00', cess: '0.00', total });
// A bill of entry in the books (slice 9.4b): customs' number, the port, assessable value plus duty as its taxable value.
const entry = (id: string, number: string, portCode: string): BookDocument => ({ id, kind: 'BILL_OF_ENTRY', number, supplierNumber: number, portCode, date: '2026-10-12', supplierId: null, supplierName: 'Customs', supplierGstin: null, reverseCharge: false, taxable: '277500.00', igst: '49950.00', cgst: '0.00', sgst: '0.00', cess: '0.00' });
const imported = (over: Partial<Gstr2bDocument> & Pick<Gstr2bDocument, 'id' | 'number' | 'status'>) =>
  doc({ section: 'impg', documentType: 'BILL_OF_ENTRY', supplierGstin: null, supplierName: null, portCode: 'INMAA1', date: '2026-10-12', placeOfSupply: null, supplierFiledOn: null, supplierPeriod: null, taxable: '277500.00', igst: '49950.00', cgst: '0.00', sgst: '0.00', value: '327450.00', ...over });

describe('Gstr2bPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    perms.tax = true;
    candidates = [{ id: 'bill-9', kind: 'BILL', number: 'BILL-00009', supplierNumber: 'MM-150', date: '2026-10-09', supplierId: 's1', supplierName: 'Mysore Mills', supplierGstin: '29AAFCM4321P1ZX', reverseCharge: false, taxable: '3000.00', igst: '0.00', cgst: '270.00', sgst: '270.00', cess: '0.00', differences: [] }];
    imports = [{ id: 'imp-1', gstin: '29AAACW1234K1Z9', period: '2026-10', generatedOn: '2026-11-14', documentCount: 4, linkedCount: 2, fileNames: ['oct.json'], uploadedAt: '2026-11-15T10:00:00Z' }];
    reconciliation = {
      import: { id: 'imp-1', gstin: '29AAACW1234K1Z9', period: '2026-10', generatedOn: '2026-11-14', fileNames: ['oct.json'], documentCount: 4, skipped: { impg: 2 }, uploadedAt: '2026-11-15T10:00:00Z' },
      window: { from: '2025-10-01', to: '2026-12-31' },
      summary: { counts: { MATCHED: 1, MISMATCH: 1, SUGGESTED: 1, MISSING_IN_BOOKS: 1, accepted: 0, missingIn2b: 1 }, itcIn2b: itc('7200.00'), itcMatched: itc('1800.00'), booksTax: itc('6840.00') },
      documents: [
        doc({ id: 'd1', number: 'MM/101', status: 'MATCHED', matchedBy: 'AUTO', book: book('bill-1', 'BILL-00001', 'MM/101') }),
        doc({ id: 'd2', number: 'MM/102', status: 'MISMATCH', matchedBy: 'AUTO', book: book('bill-2', 'BILL-00002', 'MM/102'), differences: [{ field: 'taxable', portal: '5200.00', books: '5000.00' }] }),
        doc({ id: 'd3', number: 'MM/0103', status: 'SUGGESTED', book: book('bill-3', 'BILL-00003', '103') }),
        doc({ id: 'd4', number: 'MM/150', status: 'MISSING_IN_BOOKS' }),
      ],
      missingIn2b: [{ ...book('bill-4', 'BILL-00004', 'MM/104'), earlier: false }],
    };
  });

  it('shows the counts, the credit and what is not reconciled, and starts on what needs attention', () => {
    render();
    expect(screen.getByRole('heading', { name: /Oct 2026 · 29AAACW1234K1Z9/ })).toBeInTheDocument();
    expect(screen.getByText('Credit in GSTR-2B')).toBeInTheDocument();
    // GSTR-3B for the month and this 2B's GSTIN, so table 4 comes from it.
    expect(screen.getByRole('link', { name: 'GSTR-3B for Oct 2026' })).toHaveAttribute('href', '/compliance/gst/registers?tab=gstr3b&from=2026-10-01&to=2026-10-31&registrationId=reg-29');
    // A 2B uploaded before its import section was read says to upload it again.
    expect(screen.getByText(/Not reconciled here yet: 2 imported goods \(Bills of Entry\) documents\. Upload this GSTR-2B again to match its bills of entry/)).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Needs attention (3)' })).toHaveAttribute('aria-selected', 'true');
    const table = screen.getByTestId('gstr2b-documents');
    expect(within(table).queryByText('MM/101')).not.toBeInTheDocument();
    expect(within(screen.getByTestId('gstr2b-row-MM/102')).getByText('Taxable value: 2B 5,200.00, books 5,000.00')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'All (4)' }));
    expect(within(screen.getByTestId('gstr2b-documents')).getByText('MM/101')).toBeInTheDocument();
  });

  it('confirms a suggestion, links a document by hand and accepts one with a reason', () => {
    render();
    fireEvent.click(within(screen.getByTestId('gstr2b-row-MM/0103')).getByRole('button', { name: 'Confirm' }));
    expect(linkMutate).toHaveBeenCalledWith(expect.objectContaining({ id: 'imp-1', documentId: 'd3', book: expect.objectContaining({ id: 'bill-3' }) }), expect.anything());

    fireEvent.click(within(screen.getByTestId('gstr2b-row-MM/150')).getByRole('button', { name: 'Link…' }));
    changeField(screen.getByLabelText('Choose the bill'), { target: { value: 'bill-9' } });
    fireEvent.click(screen.getByRole('button', { name: 'Link' }));
    expect(linkMutate).toHaveBeenLastCalledWith(expect.objectContaining({ documentId: 'd4', book: expect.objectContaining({ id: 'bill-9' }) }), expect.anything());

    fireEvent.click(within(screen.getByTestId('gstr2b-row-MM/102')).getByRole('button', { name: 'Accept…' }));
    const accept = screen.getByRole('button', { name: 'Accept' });
    expect(accept).toBeDisabled();
    changeField(screen.getByLabelText('Why it is accepted'), { target: { value: 'Supplier billed freight on it' } });
    fireEvent.click(accept);
    expect(acceptMutate).toHaveBeenCalledWith({ id: 'imp-1', documentId: 'd2', note: 'Supplier billed freight on it' }, expect.anything());
  });

  it('lists the bills not in the 2B', () => {
    render();
    fireEvent.click(screen.getByRole('tab', { name: 'Bills not in GSTR-2B (1)' }));
    const table = screen.getByTestId('gstr2b-missing');
    expect(within(table).getByRole('link', { name: 'BILL-00004' })).toHaveAttribute('href', '/supplier-bills/bill-4');
  });

  it("shows the import section's bills of entry, links one to the books and lists those not in the 2B", () => {
    reconciliation = {
      ...reconciliation!,
      import: { ...reconciliation!.import, skipped: {} },
      documents: [
        imported({ id: 'e1', number: '4567890', status: 'MATCHED', matchedBy: 'AUTO', book: entry('boe-1', '4567890', 'INMAA1') }),
        imported({ id: 'e2', number: '7654321', status: 'MISSING_IN_BOOKS', portCode: 'INBOM1', amended: true }),
        imported({ id: 'e3', section: 'impgsez', number: '2223334', status: 'MISSING_IN_BOOKS', supplierGstin: '33AABCS1234F1Z5', supplierName: 'Chennai SEZ Unit', portCode: 'INMAA6' }),
      ],
      missingIn2b: [{ ...entry('boe-2', '1111111', 'INDEL4'), earlier: false }],
    };
    candidates = [{ ...entry('boe-3', '7654321', 'INBOM1'), differences: [] }];
    render();
    expect(screen.queryByText(/Not reconciled here yet/)).not.toBeInTheDocument();

    const amended = screen.getByTestId('gstr2b-row-7654321');
    expect(within(amended).getByText('Customs')).toBeInTheDocument();
    expect(within(amended).getByText('Bill of entry · INBOM1, amended')).toBeInTheDocument();
    // Goods from an SEZ unit carry its name and GSTIN.
    expect(within(screen.getByTestId('gstr2b-row-2223334')).getByText('Chennai SEZ Unit')).toBeInTheDocument();
    expect(within(screen.getByTestId('gstr2b-row-2223334')).getByText('33AABCS1234F1Z5')).toBeInTheDocument();

    fireEvent.click(within(amended).getByRole('button', { name: 'Link…' }));
    changeField(screen.getByLabelText('Choose the bill of entry'), { target: { value: 'boe-3' } });
    expect(screen.getByLabelText('Choose the bill of entry')).toHaveTextContent(/7654321 · INBOM1 · /);
    fireEvent.click(screen.getByRole('button', { name: 'Link' }));
    expect(linkMutate).toHaveBeenCalledWith(expect.objectContaining({ documentId: 'e2', book: expect.objectContaining({ id: 'boe-3', kind: 'BILL_OF_ENTRY' }) }), expect.anything());

    fireEvent.click(screen.getByRole('tab', { name: 'All (3)' }));
    expect(within(screen.getByTestId('gstr2b-row-4567890')).getByRole('link', { name: 'Bill of entry 4567890' })).toHaveAttribute('href', '/compliance/gst/bills-of-entry?record=boe-1');

    fireEvent.click(screen.getByRole('tab', { name: 'Bills not in GSTR-2B (1)' }));
    const missing = screen.getByTestId('gstr2b-missing');
    expect(within(missing).getByRole('link', { name: 'Bill of entry 1111111' })).toHaveAttribute('href', '/compliance/gst/bills-of-entry?record=boe-2');
    expect(within(missing).getByText('port INDEL4')).toBeInTheDocument();
  });

  it('says when no bill of entry at the port is free to link', () => {
    reconciliation = { ...reconciliation!, documents: [imported({ id: 'e2', number: '7654321', status: 'MISSING_IN_BOOKS', portCode: 'INBOM1' })] };
    candidates = [];
    render();
    fireEvent.click(within(screen.getByTestId('gstr2b-row-7654321')).getByRole('button', { name: 'Link…' }));
    expect(screen.getByText('No free bill of entry at port INBOM1. Record it first, then match again.')).toBeInTheDocument();
  });

  it('uploads, and offers to replace a month already uploaded', () => {
    render();
    const file = new File(['{}'], 'oct.json', { type: 'application/json' });
    fireEvent.change(screen.getByLabelText('GSTR-2B JSON files'), { target: { files: [file] } });
    fireEvent.click(screen.getByRole('button', { name: 'Upload and match' }));
    expect(uploadMutate).toHaveBeenCalledWith({ files: [file], replace: false }, expect.anything());
    const { onError } = uploadMutate.mock.calls[0][1] as { onError: (e: unknown) => void };
    act(() => onError({ response: { status: 409, data: { error: { message: 'The GSTR-2B for 29AAACW1234K1Z9, 2026-10 is already uploaded. Upload it again to replace it' } } } }));
    fireEvent.click(screen.getByRole('button', { name: 'Replace it' }));
    expect(uploadMutate).toHaveBeenLastCalledWith({ files: [file], replace: true }, expect.anything());
  });

  it('only shows the figures to someone who cannot change GST', () => {
    perms.tax = false;
    render();
    expect(screen.queryByText('Upload a GSTR-2B')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirm' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download CSV' })).toBeInTheDocument();
  });

  it('opens a bill not in the 2B when its row is clicked', () => {
    rtlRender(
      <MemoryRouter>
        <Gstr2bPage />
        <Where />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Bills not in GSTR-2B (1)' }));
    fireEvent.click(within(screen.getByTestId('gstr2b-missing')).getByText('Mysore Mills'));
    expect(screen.getByTestId('where').textContent).toBe('/supplier-bills/bill-4');
  });
});
