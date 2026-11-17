import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AccountingSetupPage } from './AccountingSetupPage';

const statusResult = vi.fn();
const setUpMutate = vi.fn();
let currentUser: { role: string; permissions: string[] } | null = null;
vi.mock('@/hooks/accounting/use-accounting-status', () => ({
  useAccountingStatus: () => statusResult(),
  useSetUpBooks: () => ({ mutate: setUpMutate, isPending: false }),
}));
vi.mock('@/store/authStore', () => ({ useAuthStore: (select: (s: unknown) => unknown) => select({ user: currentUser }) }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('./BooksReadiness', () => ({ BooksReadiness: () => <p>readiness checklist</p> }));
vi.mock('./LedgerHealthCard', () => ({ LedgerHealthCard: () => <p>ledger health</p> }));
vi.mock('./ApprovalLimitsCard', () => ({ ApprovalLimitsCard: () => <p>approval limits</p> }));

const baseStatus = {
  baseCurrency: 'INR',
  timeZone: 'Asia/Kolkata',
  fiscalYearStartMonth: 4,
  currentFiscalYear: { label: '2026-27', start: '2026-04-01', end: '2027-03-31' },
  chartTemplate: null,
  counts: { accounts: 0, fiscalYears: 0, costCenters: 0 },
};

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/accounting/setup']}>
      <AccountingSetupPage />
    </MemoryRouter>,
  );
}

describe('AccountingSetupPage', () => {
  beforeEach(() => {
    statusResult.mockReset();
    setUpMutate.mockReset();
    currentUser = { role: 'OWNER', permissions: [] };
  });

  it("shows the base currency and fiscal year, and offers set-up to someone who can administer the books", () => {
    statusResult.mockReturnValue({ isLoading: false, isError: false, data: { ...baseStatus, books: 'NOT_SET_UP' } });
    renderPage();
    expect(screen.getByTestId('accounting-base-currency')).toHaveTextContent('INR');
    expect(screen.getByTestId('accounting-fiscal-year')).toHaveTextContent('2026-27');
    expect(screen.getByText('1 Apr 2026 – 31 Mar 2027')).toBeInTheDocument();
    expect(screen.getByTestId('accounting-books-status')).toHaveTextContent('Not set up');
    fireEvent.click(screen.getByRole('button', { name: 'Set up books' }));
    expect(setUpMutate).toHaveBeenCalledTimes(1);
  });

  it('tells someone without accounting:close to ask an admin instead of offering set-up', () => {
    currentUser = { role: 'VIEWER', permissions: ['accounting:read'] };
    statusResult.mockReturnValue({ isLoading: false, isError: false, data: { ...baseStatus, books: 'NOT_SET_UP' } });
    renderPage();
    expect(screen.queryByRole('button', { name: 'Set up books' })).not.toBeInTheDocument();
    expect(screen.getByText(/Ask an owner, admin or accountant/)).toBeInTheDocument();
  });

  it('once set up, links to the chart of accounts and fiscal years with their counts', () => {
    statusResult.mockReturnValue({
      isLoading: false,
      isError: false,
      data: { ...baseStatus, books: 'SETTING_UP', chartTemplate: 'INDIA_STANDARD', counts: { accounts: 98, fiscalYears: 1, costCenters: 2 } },
    });
    renderPage();
    expect(screen.getByTestId('accounting-books-status')).toHaveTextContent('Being set up');
    expect(screen.getByRole('link', { name: /Chart of accounts/ })).toHaveAttribute('href', '/accounting/chart');
    expect(screen.getByText('98 accounts')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Fiscal years and periods/ })).toHaveAttribute('href', '/accounting/fiscal-years');
    expect(screen.getByText('1 fiscal year')).toBeInTheDocument();
    expect(screen.getByText('readiness checklist')).toBeInTheDocument();
  });

  it('once active, shows when the books started and no checklist', () => {
    statusResult.mockReturnValue({
      isLoading: false,
      isError: false,
      data: { ...baseStatus, books: 'ACTIVE', booksStartDate: '2026-11-14', counts: { accounts: 98, fiscalYears: 1, costCenters: 2 } },
    });
    renderPage();
    expect(screen.getByTestId('accounting-books-status')).toHaveTextContent('Active');
    expect(screen.getByText('Since 14 Nov 2026')).toBeInTheDocument();
    expect(screen.queryByText('readiness checklist')).not.toBeInTheDocument();
    expect(screen.getByText('ledger health')).toBeInTheDocument();
    expect(screen.getByText('approval limits')).toBeInTheDocument();
    // The link grid moved to the sidebar (apps plan S6); setup keeps the set-up pages.
    expect(screen.queryByRole('link', { name: /Payment entries/ })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Opening invoices and bills/ })).toHaveAttribute('href', '/accounting/opening-invoices');
  });

  it('shows a loading placeholder, and says so when the status cannot be loaded', () => {
    statusResult.mockReturnValue({ isLoading: true, isError: false, data: undefined });
    const { unmount } = renderPage();
    expect(screen.getByLabelText('Loading accounting status')).toBeInTheDocument();
    unmount();
    statusResult.mockReturnValue({ isLoading: false, isError: true, data: undefined });
    renderPage();
    expect(screen.getByRole('alert')).toHaveTextContent('Could not load the accounting status');
  });
});
