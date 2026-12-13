import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render as rtlRender, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { changeField } from '@/test/choose';
import type { LedgerHealthRun } from '@/hooks/accounting/use-accounting-status';
import { issuesOf, type MissingVoucher, type RepostPreview, type RepostRecord, type RepostTarget, type StockRepost } from '@/hooks/accounting/use-ledger-health';
import { LedgerHealthPage } from './LedgerHealthPage';

const render = () =>
  rtlRender(
    <MemoryRouter>
      <LedgerHealthPage />
    </MemoryRouter>,
  );

const runMutate = vi.fn();
const repostMutate = vi.fn();
const previewFor = vi.fn();
let preview: RepostPreview | undefined;
let reposts: RepostRecord[] = [];
const perms: Record<string, boolean> = { 'accounting:close': true, 'accounting:report': true };
const books = { status: 'ACTIVE' };
let runs: (LedgerHealthRun & { ranBy: string | null })[] = [];
let missing: MissingVoucher[] = [];
let stockReposts: StockRepost[] = [];
const runStock = vi.fn();
const retryStock = vi.fn();

vi.mock('@/hooks/accounting/use-accounting-status', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/accounting/use-accounting-status')>()),
  useAccountingStatus: () => ({ data: { books: books.status } }),
  useRunLedgerHealth: () => ({ mutate: runMutate, isPending: false }),
}));
vi.mock('@/hooks/accounting/use-ledger-health', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/accounting/use-ledger-health')>()),
  useLedgerHealthHistory: () => ({ data: runs, isLoading: false, isError: false }),
  useMissingVouchers: () => ({ data: missing, isLoading: false, isError: false }),
  downloadHealthCsv: vi.fn(),
  useRepostPreview: (target: RepostTarget | null) => {
    previewFor(target);
    return { data: target ? preview : undefined, isFetching: false, isError: false };
  },
  useRepostHistory: () => ({ data: reposts }),
  useRepost: () => ({ mutate: repostMutate, isPending: false }),
  useStockReposts: () => ({ data: stockReposts, isLoading: false, isError: false }),
  useRunStockReposts: () => ({ mutate: runStock, isPending: false }),
  useRetryStockRepost: () => ({ mutate: retryStock, isPending: false }),
}));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u-1' } }) }));
vi.mock('@/lib/permissions', () => ({ hasPermission: (_user: unknown, permission: string) => perms[permission] ?? false }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

const check = (key: string, title: string, ok: boolean, differences: { label: string; ledger: string; documents: string; difference: string }[] = []) => ({ key, title, ok, detail: ok ? 'Agrees.' : `${differences.length} differ.`, differences });

describe('LedgerHealthPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    perms['accounting:close'] = true;
    perms['accounting:report'] = true;
    books.status = 'ACTIVE';
    runs = [
      {
        id: 'r-3',
        status: 'ISSUES',
        trigger: 'MANUAL',
        ranAt: '2026-11-16T09:30:00.000Z',
        ranBy: 'u-1',
        checks: [
          check('ledger_balanced', 'Ledger balances', true),
          check('stock_matches', 'Stock In Hand matches the stock ledger', false, [{ label: 'Main Shop', ledger: '300.00', documents: '330.00', difference: '-30.00' }]),
          check('vouchers_complete', 'Every posted document has its voucher', false, [{ label: 'INV-00012 (invoice, 2026-11-16)', ledger: '0.00', documents: '125000.00', difference: '-125000.00' }]),
        ],
      },
      { id: 'r-2', status: 'OK', trigger: 'SCHEDULED', ranAt: '2026-11-15T21:00:00.000Z', ranBy: null, checks: [check('ledger_balanced', 'Ledger balances', true), check('stock_matches', 'Stock In Hand matches the stock ledger', true)] },
    ];
    stockReposts = [];
    missing = [{ documentType: 'INVOICE', documentId: 'i-12', number: 'INV-00012', date: '2026-11-16', amount: '125000.00' }];
    reposts = [{ id: 'rp-1', kind: 'REPOSTED', documentType: 'PAYMENT_RECEIPT', documentId: 'r-1', documentNumber: 'RCPT-00007', documentDate: '2026-11-10', reason: 'UPI settles into HDFC', at: '2026-11-16T10:00:00.000Z' }];
    const acc = (code: string, name: string) => ({ id: `a-${code}`, code, name });
    preview = {
      document: { type: 'PAYMENT_RECEIPT', id: 'r-9', number: 'RCPT-00009', date: '2026-11-12', description: 'Receipt RCPT-00009 from Kaveri Mills for INV-00031' },
      kind: 'REPOSTED',
      current: [
        { account: acc('1111', 'Debtors'), shop: 'Main Shop', party: 'Kaveri Mills', debit: '0.00', credit: '400.00' },
        { account: acc('1121', 'Bank'), shop: 'Main Shop', party: null, debit: '400.00', credit: '0.00' },
      ],
      proposed: [
        { account: acc('1111', 'Debtors'), shop: 'Main Shop', party: 'Kaveri Mills', debit: '0.00', credit: '400.00' },
        { account: acc('1122', 'UPI collections'), shop: 'Main Shop', party: null, debit: '400.00', credit: '0.00' },
      ],
      canRepost: true,
      problem: null,
    };
  });

  it('lists the runs, shows the latest with every check and its differences, and the documents without a voucher', () => {
    render();
    const list = screen.getByTestId('health-runs');
    const [latest, previous] = within(list).getAllByRole('button');
    expect(latest).toHaveTextContent('2 with differences');
    expect(latest).toHaveTextContent('by hand');
    expect(latest).toHaveAttribute('aria-current', 'true');
    expect(previous).toHaveTextContent('All passed');
    expect(previous).toHaveTextContent('nightly');
    const detail = screen.getByTestId('health-run');
    expect(detail).toHaveTextContent('Differences found');
    expect(within(detail).getByTestId('check-ledger_balanced')).toHaveTextContent('PassedLedger balances');
    expect(within(detail).getByTestId('check-stock_matches')).toHaveTextContent('Main Shop300.00330.00-30.00');
    expect(within(detail).getByTestId('check-vouchers_complete')).toHaveTextContent('INV-00012 (invoice, 2026-11-16)0.001,25,000.00-1,25,000.00');
    expect(screen.getByTestId('missing-vouchers')).toHaveTextContent('InvoiceINV-0001216 Nov 20261,25,000.00');
  });

  it('opens an earlier run, and runs the check now', () => {
    render();
    fireEvent.click(within(screen.getByTestId('health-runs')).getAllByRole('button')[1]);
    expect(screen.getByTestId('health-run')).toHaveTextContent('All checks passed');
    fireEvent.click(screen.getByRole('button', { name: 'Run now' }));
    expect(runMutate).toHaveBeenCalled();
  });

  it('says so when no document lacks a voucher, or nothing has run yet', () => {
    runs = [];
    missing = [];
    render();
    expect(screen.getByText(/Not checked yet/)).toBeInTheDocument();
    expect(screen.getByText(/None: every posted document dated in the books has its voucher/)).toBeInTheDocument();
  });

  it('waits for active books, and offers no run or CSV without the permissions', () => {
    perms['accounting:close'] = false;
    perms['accounting:report'] = false;
    render();
    expect(screen.queryByRole('button', { name: 'Run now' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Download CSV' })).not.toBeInTheDocument();
    expect(within(screen.getByTestId('missing-vouchers')).queryByRole('button', { name: 'Post its voucher' })).not.toBeInTheDocument();
  });

  it('shows only a note while the books are not active', () => {
    books.status = 'SETTING_UP';
    render();
    expect(screen.getByText('The health check runs once the books are active.')).toBeInTheDocument();
    expect(screen.queryByTestId('health-runs')).not.toBeInTheDocument();
  });

  it('previews a repost by document number, shows the voucher now and afresh, and reposts with a reason', () => {
    render();
    changeField(screen.getByLabelText('Document type'), { target: { value: 'PAYMENT_RECEIPT' } });
    changeField(screen.getByLabelText('Document number'), { target: { value: ' RCPT-00009 ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect(previewFor).toHaveBeenLastCalledWith({ documentType: 'PAYMENT_RECEIPT', number: 'RCPT-00009' });
    const panel = screen.getByTestId('repost-preview');
    expect(panel).toHaveTextContent('Receipt RCPT-00009 from Kaveri Mills for INV-00031, 12 Nov 2026');
    expect(within(panel).getByTestId('repost-current')).toHaveTextContent('1121 Bank400.00');
    expect(within(panel).getByTestId('repost-proposed')).toHaveTextContent('1122 UPI collections400.00');
    expect(within(panel).getByTestId('repost-proposed')).toHaveTextContent('1111 Debtors · Kaveri Mills400.00');
    const button = within(panel).getByRole('button', { name: 'Repost' });
    expect(button).toBeDisabled();
    changeField(within(panel).getByLabelText('Why it is reposted'), { target: { value: 'UPI now settles into the collections account' } });
    fireEvent.click(button);
    expect(repostMutate).toHaveBeenCalledWith({ documentType: 'PAYMENT_RECEIPT', number: 'RCPT-00009', reason: 'UPI now settles into the collections account' }, expect.anything());
    expect(screen.getByTestId('repost-history')).toHaveTextContent('RepostedReceipt RCPT-00007, 10 Nov 2026UPI settles into HDFC');
  });

  it('posts a missing voucher from the list, and says why a document cannot be reposted', () => {
    preview = { ...preview!, kind: 'POSTED_MISSING', current: [], document: { ...preview!.document, type: 'INVOICE', id: 'i-12', number: 'INV-00012' } };
    render();
    fireEvent.click(within(screen.getByTestId('missing-vouchers')).getByRole('button', { name: 'Post its voucher' }));
    expect(previewFor).toHaveBeenLastCalledWith({ documentType: 'INVOICE', documentId: 'i-12' });
    const panel = screen.getByTestId('repost-preview');
    expect(panel).toHaveTextContent('Now: no voucher');
    expect(within(panel).getByRole('button', { name: 'Post its voucher' })).toBeInTheDocument();

    preview = { ...preview!, canRepost: false, problem: 'it is void' };
    render();
    fireEvent.click(within(screen.getAllByTestId('missing-vouchers')[1]).getByRole('button', { name: 'Post its voucher' }));
    expect(screen.getAllByTestId('repost-problem')[0]).toHaveTextContent('It cannot be reposted: it is void.');
  });

  it('counts the checks with differences', () => {
    expect(issuesOf(runs[0])).toBe(2);
    expect(issuesOf(runs[1])).toBe(0);
  });

  it('lists stock revaluations, revalues the waiting ones and retries a failed one (B3.6)', () => {
    const base = { shop: { id: 's1', shopName: 'Main Shop' }, product: { id: 'p1', productCode: 'TEE-S', description: 'Tee' }, fromDate: '2026-11-10', error: null, processedAt: null, createdAt: '2026-11-16T10:00:00.000Z' };
    stockReposts = [
      { ...base, id: 'sr-1', status: 'PENDING', difference: null },
      { ...base, id: 'sr-2', status: 'DONE', difference: '-25.00' },
      { ...base, id: 'sr-3', status: 'FAILED', difference: null, error: 'boom' },
    ];
    const { unmount } = render();
    const table = screen.getByTestId('stock-reposts');
    expect(table).toHaveTextContent('TEE-S Tee');
    expect(table).toHaveTextContent('Waiting');
    expect(table).toHaveTextContent('Failed');
    fireEvent.click(screen.getByRole('button', { name: 'Revalue now (1)' }));
    expect(runStock).toHaveBeenCalled();
    fireEvent.click(within(table).getByRole('button', { name: 'Retry' }));
    expect(retryStock).toHaveBeenCalledWith('sr-3', expect.anything());
    unmount();

    // Without accounting:close: read only.
    perms['accounting:close'] = false;
    render();
    expect(screen.queryByRole('button', { name: /Revalue now/ })).toBeNull();
    expect(within(screen.getByTestId('stock-reposts')).queryByRole('button', { name: 'Retry' })).toBeNull();
  });
});
