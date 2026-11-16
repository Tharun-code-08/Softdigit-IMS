import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render as rtlRender, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { LedgerHealthRun } from '@/hooks/accounting/use-accounting-status';
import { issuesOf, type MissingVoucher } from '@/hooks/accounting/use-ledger-health';
import { LedgerHealthPage } from './LedgerHealthPage';

const render = () =>
  rtlRender(
    <MemoryRouter>
      <LedgerHealthPage />
    </MemoryRouter>,
  );

const runMutate = vi.fn();
const perms: Record<string, boolean> = { 'accounting:close': true, 'accounting:report': true };
const books = { status: 'ACTIVE' };
let runs: (LedgerHealthRun & { ranBy: string | null })[] = [];
let missing: MissingVoucher[] = [];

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
    missing = [{ documentType: 'INVOICE', documentId: 'i-12', number: 'INV-00012', date: '2026-11-16', amount: '125000.00' }];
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
  });

  it('shows only a note while the books are not active', () => {
    books.status = 'SETTING_UP';
    render();
    expect(screen.getByText('The health check runs once the books are active.')).toBeInTheDocument();
    expect(screen.queryByTestId('health-runs')).not.toBeInTheDocument();
  });

  it('counts the checks with differences', () => {
    expect(issuesOf(runs[0])).toBe(2);
    expect(issuesOf(runs[1])).toBe(0);
  });
});
