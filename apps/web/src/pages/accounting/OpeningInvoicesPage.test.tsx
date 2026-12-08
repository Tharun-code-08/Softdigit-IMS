import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render as rtlRender, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { mapSheetRows, templateCsv, type OpeningDocument, type OpeningPreview } from '@/hooks/accounting/use-opening-invoices';
import { OpeningInvoicesPage } from './OpeningInvoicesPage';

const render = () =>
  rtlRender(
    <MemoryRouter>
      <OpeningInvoicesPage />
    </MemoryRouter>,
  );

const previewMutate = vi.fn();
const importMutate = vi.fn();
const listedFor = vi.fn();
const perms = { post: true, close: true };
let sheet: Record<string, unknown>[] = [];
let documents: OpeningDocument[] = [];

vi.mock('xlsx', () => ({
  read: () => ({ SheetNames: ['Sheet1'], Sheets: { Sheet1: {} } }),
  utils: { sheet_to_json: () => sheet },
}));
vi.mock('@/hooks/accounting/use-opening-invoices', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/accounting/use-opening-invoices')>()),
  usePreviewOpening: () => ({ mutate: previewMutate, isPending: false }),
  useImportOpening: () => ({ mutate: importMutate, isPending: false }),
  useOpeningDocuments: (kind: string) => {
    listedFor(kind);
    return { data: documents, isLoading: false };
  },
}));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u-1' } }) }));
vi.mock('@/lib/permissions', () => ({ hasPermission: (_u: unknown, p: string) => (p === 'accounting:close' ? perms.close : perms.post) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const goodSheet = [
  { Shop: '', 'Customer code': 'C-1', Number: 'OLD/0912', Date: '15-09-2026', 'Due date': '2026-10-15', Amount: '12,500.00', Remarks: '' },
  { Shop: '002', 'Customer code': 'C-1', Number: 'OLD/0950', Date: '2026-10-20', 'Due date': '', Amount: '800', Remarks: 'Counter sale' },
];
const checked = (over: Partial<OpeningPreview['rows'][number]>): OpeningPreview['rows'][number] => ({
  row: 1, shopId: 's1', shopName: 'Main Street', partyId: 'c1', partyName: 'Asha Traders', partyCode: 'C-1', number: 'OLD/0912', date: '2026-09-15', dueDate: '2026-10-15', amount: '12500.00', remarks: null, errors: [], ...over,
});

const upload = () => {
  const file = { name: 'opening.csv', arrayBuffer: async () => new ArrayBuffer(0) };
  fireEvent.change(screen.getByLabelText('Customer invoices file'), { target: { files: [file] } });
};

describe('OpeningInvoicesPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    perms.post = true;
    perms.close = true;
    sheet = goodSheet;
    documents = [];
  });

  it('maps a sheet by its headings, and names the columns it lacks', () => {
    expect(mapSheetRows(goodSheet)).toEqual({
      rows: [
        { party: 'C-1', number: 'OLD/0912', date: '15-09-2026', dueDate: '2026-10-15', amount: '12,500.00' },
        { shop: '002', party: 'C-1', number: 'OLD/0950', date: '2026-10-20', amount: '800', remarks: 'Counter sale' },
      ],
      missing: [],
    });
    expect(mapSheetRows([{ Supplier: 'S-1', 'Bill no': 'B/1', Outstanding: 10, Notes: '' }, { Supplier: '', 'Bill no': '', Outstanding: '', Notes: '' }])).toEqual({
      rows: [{ party: 'S-1', number: 'B/1', date: '', amount: '10' }],
      missing: ['date'],
    });
    expect(templateCsv('BILL').split('\r\n')[0]).toBe('Shop,Supplier code,Number,Date,Due date,Amount,Remarks');
  });

  it('checks an upload and shows each row with its problems, refusing to take it on until they are fixed', async () => {
    previewMutate.mockImplementation((_input, opts: { onSuccess: (p: OpeningPreview) => void }) =>
      opts.onSuccess({
        kind: 'INVOICE',
        booksStart: '2026-11-01', blocker: null,
        summary: { rows: 2, ready: 1, withProblems: 1, total: '12500.00' },
        rows: [checked({}), checked({ row: 2, shopName: null, number: 'OLD/0950', amount: '800', errors: ['No shop "002" in this company'] })],
      }),
    );
    render();
    upload();
    await waitFor(() => expect(previewMutate).toHaveBeenCalled());
    expect(previewMutate.mock.calls[0][0]).toEqual({ kind: 'INVOICE', rows: mapSheetRows(goodSheet).rows });
    const shown = screen.getByTestId('opening-preview');
    expect(shown).toHaveTextContent('opening.csv: 2 rows. 1 ready for 12,500.00, 1 with problems: correct them in the file and upload it again. Dated before 1 Nov 2026; posted on it.');
    expect(within(shown).getByText('No shop "002" in this company')).toBeInTheDocument();
    expect(within(shown).getByRole('button', { name: 'Take on 1 invoices' })).toBeDisabled();
  });

  it('takes on a clean upload after confirming', async () => {
    previewMutate.mockImplementation((_input, opts: { onSuccess: (p: OpeningPreview) => void }) =>
      opts.onSuccess({ kind: 'INVOICE', booksStart: '2026-11-01', blocker: null, summary: { rows: 2, ready: 2, withProblems: 0, total: '13300.00' }, rows: [checked({}), checked({ row: 2, number: 'OLD/0950', amount: '800.00' })] }),
    );
    render();
    upload();
    const button = await screen.findByRole('button', { name: 'Take on 2 invoices' });
    fireEvent.click(button);
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('Take on 2 invoices for 13,300.00?');
    expect(dialog).toHaveTextContent('Each posts against Temporary Opening on 1 Nov 2026; a mistake is undone by voiding the document.');
    expect(importMutate).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Take on 2 invoices' }));
    await waitFor(() => expect(importMutate).toHaveBeenCalledWith({ kind: 'INVOICE', rows: mapSheetRows(goodSheet).rows }, expect.anything()));
  });

  it('says when the books start in a closed period, and does not take the file on', async () => {
    previewMutate.mockImplementation((_input, opts: { onSuccess: (p: OpeningPreview) => void }) =>
      opts.onSuccess({ kind: 'INVOICE', booksStart: '2025-04-01', blocker: 'Apr 2025, when the books start, is closed: open it on the Fiscal years page to take documents on', summary: { rows: 1, ready: 1, withProblems: 0, total: '12500.00' }, rows: [checked({})] }),
    );
    render();
    upload();
    expect(await screen.findByTestId('opening-blocker')).toHaveTextContent('Apr 2025, when the books start, is closed');
    expect(screen.getByRole('button', { name: 'Take on 1 invoices' })).toBeDisabled();
  });

  it('says which columns a file lacks instead of checking it', async () => {
    sheet = [{ Customer: 'C-1', Amount: '5' }];
    render();
    upload();
    expect(await screen.findByRole('alert')).toHaveTextContent('No column for the number, date. Start from the template.');
    expect(previewMutate).not.toHaveBeenCalled();
  });

  it('lists the bills taken on, and offers no upload without the permissions', () => {
    perms.post = false;
    documents = [
      { id: 'b1', number: 'SB-2025-26-00031', reference: 'KM/24-25/101', date: '2026-08-01', dueDate: '2026-08-31', status: 'PARTIALLY_PAID', shopName: 'Main Street', partyCode: 'S-1', partyName: 'Kaveri Mills', amount: '5000.00', open: '4000.00', takenOn: '2026-11-01T10:00:00.000Z' },
    ];
    render();
    fireEvent.click(screen.getByRole('tab', { name: 'Supplier bills' }));
    expect(listedFor).toHaveBeenLastCalledWith('BILL');
    expect(screen.queryByLabelText('Supplier bills file')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Taken on: 1 bills, 4,000.00 still open' })).toBeInTheDocument();
    expect(screen.getByTestId('opening-documents')).toHaveTextContent('SB-2025-26-00031their KM/24-25/101Kaveri MillsMain Street1 Aug 202631 Aug 2026Partially paid5,000.004,000.00');
  });
});
