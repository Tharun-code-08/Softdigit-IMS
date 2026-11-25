import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SubscriptionSnapshot } from '@/lib/plans';
import { AgingHubPage, agingSource } from './AgingHubPage';

// S16: one aging page: the books' aging with Accounting, else the documents-based receivables aging.

const refetch = vi.fn();
const state = { accounting: true, reports: true, books: 'ACTIVE' as string | undefined, loading: false, error: false, perms: ['accounting:report', 'report:view'] };

vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => undefined, useModuleUsable: () => (key: string) => (key === 'accounting' ? state.accounting : key === 'reports' ? state.reports : false) }));
vi.mock('@/hooks/accounting/use-accounting-status', () => ({ useAccountingStatus: () => ({ data: state.books ? { books: state.books } : undefined, isLoading: state.loading, isError: state.error, refetch }) }));
vi.mock('@/hooks/use-shops', () => ({ useShops: () => ({ data: [{ id: 's1', shopName: 'Headquarters' }, { id: 's2', shopName: 'Branch' }] }) }));
vi.mock('@/lib/permissions', () => ({ hasPermission: (_u: unknown, p: string) => state.perms.includes(p) }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u1', role: 'ACCOUNTANT', shopId: 's1' } }) }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('./accounting/AgingPage', () => ({ AgingPage: () => <p>Books aging</p> }));
vi.mock('@/components/reports/CustomerAgingReport', () => ({ default: ({ shopId }: { shopId?: string }) => <p>Documents aging {shopId ?? 'all shops'}</p> }));

const endedTrial = { plan: 'TRIAL', isTrialExpired: true, features: { accounting: false, reports: false } } as unknown as SubscriptionSnapshot;

const page = (path = '/aging', subscription?: SubscriptionSnapshot) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <AgingHubPage subscription={subscription} />
    </MemoryRouter>,
  );

describe('agingSource', () => {
  const base = { accountingUsable: true, canReadBooks: true, books: 'ACTIVE' as const, booksLoading: false, reportsUsable: true, canViewReports: true };
  it('picks the books when Accounting is usable, readable and active', () => {
    expect(agingSource(base)).toBe('books');
    expect(agingSource({ ...base, booksLoading: true, books: undefined })).toBe('loading');
  });
  it('falls back to documents when the books are not active, Accounting is off, or its reports are not allowed', () => {
    expect(agingSource({ ...base, books: 'SETTING_UP' })).toBe('documents');
    expect(agingSource({ ...base, accountingUsable: false })).toBe('documents');
    expect(agingSource({ ...base, canReadBooks: false })).toBe('documents');
  });
  it('never falls back silently when the books status fails', () => {
    expect(agingSource({ ...base, books: undefined, booksError: true })).toBe('error');
  });
  it('refuses on an ended trial, and shows none without reports either', () => {
    expect(agingSource({ ...base, accountingPlan: false, reportsPlan: false })).toBe('trial-ended');
    expect(agingSource({ ...base, accountingPlan: false })).toBe('documents');
    expect(agingSource({ ...base, accountingUsable: false, canViewReports: false })).toBe('none');
  });
});

describe('AgingHubPage', () => {
  beforeEach(() => {
    refetch.mockReset();
    Object.assign(state, { accounting: true, reports: true, books: 'ACTIVE', loading: false, error: false, perms: ['accounting:report', 'report:view'] });
  });

  it('shows the books aging when the books are active and accounting reports are allowed', () => {
    page();
    expect(screen.getByText('Books aging')).toBeInTheDocument();
  });

  it('uses the documents aging for someone who may read the books but not run their reports', () => {
    state.perms = ['accounting:read', 'report:view'];
    page();
    expect(screen.getByText('Documents aging all shops')).toBeInTheDocument();
  });

  it('shows the documents aging with a store filter kept in the URL', () => {
    state.accounting = false;
    page('/aging?shopId=s2');
    expect(screen.getByText('Documents aging s2')).toBeInTheDocument();
    expect(screen.getByTestId('aging-documents-note')).toHaveTextContent('With Accounting on');
    fireEvent.change(screen.getByLabelText('Store'), { target: { value: '' } });
    expect(screen.getByText('Documents aging all shops')).toBeInTheDocument();
  });

  it('asks to subscribe when the trial has ended', () => {
    page('/aging', endedTrial);
    expect(screen.getByText('Your trial has ended')).toBeInTheDocument();
  });

  it('offers a retry when the books cannot be checked', () => {
    Object.assign(state, { books: undefined, error: true });
    page();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(refetch).toHaveBeenCalled();
  });

  it('says why when there is nothing to show', () => {
    Object.assign(state, { accounting: false, perms: [] });
    page();
    expect(screen.getByText(/You can.t see the aging/)).toBeInTheDocument();
  });
});

// The redirects as AppRoutes defines them (mirrored here with the same rules).
function Where() {
  const l = useLocation();
  return <p data-testid="where">{l.pathname + l.search}</p>;
}
function RedirectKeepingQuery({ to }: { to: string }) {
  const { search } = useLocation();
  return <Navigate to={`${to}${search}`} replace />;
}
describe('old aging addresses', () => {
  it('send /accounting/reports/aging (with its side) to /aging', () => {
    render(
      <MemoryRouter initialEntries={['/accounting/reports/aging?side=PAYABLE']}>
        <Routes>
          <Route path="/accounting/reports/aging" element={<RedirectKeepingQuery to="/aging" />} />
          <Route path="/aging" element={<Where />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByTestId('where')).toHaveTextContent('/aging?side=PAYABLE');
  });
});
