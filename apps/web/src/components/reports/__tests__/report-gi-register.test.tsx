import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { ReportsPage } from '@/pages/ReportsPage';
import { rangeForPreset } from '@/components/reports/ReportsDateRangeBar';
import {
  failedQuery,
  lastFilters,
  loadedQuery,
  pickColumnFilter,
  pickSelectOption,
  renderReportTab,
  reportHooks,
  resetReportTestState,
} from './reports-test-utils';

vi.mock('@/hooks/use-reports', async () => (await import('./reports-test-utils')).reportHooksModule());
vi.mock('@/hooks/use-shops', async () => (await import('./reports-test-utils')).shopsModule());
vi.mock('@/hooks/use-product-categories', async () => (await import('./reports-test-utils')).categoriesModule());
vi.mock('@/hooks/use-products', async () => (await import('./reports-test-utils')).productsModule());
vi.mock('@/hooks/use-breadcrumbs', async () => (await import('./reports-test-utils')).breadcrumbsModule());
vi.mock('@/components/AppLayout', async () => (await import('./reports-test-utils')).appLayoutModule());
vi.mock('@/hooks/use-module-config', async () => (await import('./reports-test-utils')).moduleConfigModule());
vi.mock('@/store/authStore', async () => (await import('./reports-test-utils')).authStoreModule());

const GI = {
  rows: [
    { id: 'gi-1', giNumber: 'GI-0001', giDate: '2026-11-20T00:00:00.000Z', issueReason: 'PO_RETURN', itemCount: 4, status: 'POSTED' },
    { id: 'gi-2', giNumber: 'GI-0002', giDate: '2026-11-21T00:00:00.000Z', issueReason: 'DAMAGE', itemCount: 1200, status: 'DRAFT' },
  ],
  pagination: { page: 1, limit: 50, totalCount: 2 },
  summary: { monthly: [{ month: '2026-10', count: 5 }, { month: '2026-11', count: 7 }], reasons: ['SALE', 'PO_RETURN', 'DAMAGE'] },
};

const page = () => renderReportTab(<ReportsPage />, 'gi-register');

beforeEach(() => {
  resetReportTestState();
  reportHooks.useGiRegister.mockImplementation(() => loadedQuery(GI));
});

describe('Goods issues report', () => {
  it('lists each issue with a readable reason and the monthly chart', () => {
    page();
    const returned = screen.getByRole('row', { name: /GI-0001/ });
    // Abbreviations stay in capitals: "PO return", not "Po return".
    expect(within(returned).getByText('PO return')).toBeInTheDocument();
    expect(within(returned).getByText('20 Nov 2026')).toBeInTheDocument();
    expect(within(returned).getByText('Posted')).toBeInTheDocument();
    const damaged = screen.getByRole('row', { name: /GI-0002/ });
    expect(within(damaged).getByText('Damage')).toBeInTheDocument();
    expect(within(damaged).getByText('Draft')).toBeInTheDocument();
    expect(within(damaged).getByText('1,200')).toBeInTheDocument();
    expect(screen.getByText('Goods issues per month')).toBeInTheDocument();
  });

  it('offers the reasons the API found, labelled', () => {
    page();
    fireEvent.click(screen.getByRole('button', { name: 'REASON' }));
    const panel = screen.getByRole('dialog');
    expect(within(panel).getByRole('button', { name: 'PO return' })).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Sale' })).toBeInTheDocument();
  });

  it('says nothing was issued, or that the search found nothing', async () => {
    reportHooks.useGiRegister.mockImplementation(() => loadedQuery({ rows: [], pagination: { page: 1, limit: 50, totalCount: 0 }, summary: { monthly: [], reasons: [] } }));
    page();
    expect(screen.getByText('No goods issued in this period.')).toBeInTheDocument();
    expect(screen.queryByText('Goods issues per month')).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search GI number or remarks' }), { target: { value: 'zzz' } });
    expect(await screen.findByText('No goods issue matches this search.')).toBeInTheDocument();
  });

  it('shows the error with Retry instead of the table', () => {
    const failed = failedQuery('GI register failed');
    reportHooks.useGiRegister.mockImplementation(() => failed);
    page();
    expect(screen.getByRole('alert')).toHaveTextContent('GI register failed');
    expect(screen.queryByText('No goods issued in this period.')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(failed.refetch).toHaveBeenCalled();
  });

  it('sends the period, store, reason and search to the report', async () => {
    page();
    const last30 = rangeForPreset('30d');
    expect(lastFilters(reportHooks.useGiRegister)).toEqual(expect.objectContaining({ dateFrom: last30.from, dateTo: last30.to, page: 1, search: '' }));
    expect(lastFilters(reportHooks.useGiRegister).giReason).toBeUndefined();

    pickColumnFilter('REASON', 'PO return');
    await waitFor(() => expect(lastFilters(reportHooks.useGiRegister)).toEqual(expect.objectContaining({ giReason: 'PO_RETURN' })));

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search GI number or remarks' }), { target: { value: 'GI-0001' } });
    await waitFor(() => expect(lastFilters(reportHooks.useGiRegister)).toEqual(expect.objectContaining({ search: 'GI-0001', giReason: 'PO_RETURN' })));

    await pickSelectOption('Period', 'Last 7 days');
    const last7 = rangeForPreset('7d');
    await waitFor(() => expect(lastFilters(reportHooks.useGiRegister)).toEqual(expect.objectContaining({ dateFrom: last7.from, dateTo: last7.to })));

    await pickSelectOption('Store filter for all reports', 'Airport kiosk');
    await waitFor(() => expect(lastFilters(reportHooks.useGiRegister)).toEqual(expect.objectContaining({ shopId: 'shop-2' })));

    pickColumnFilter('REASON', 'All');
    await waitFor(() => expect(lastFilters(reportHooks.useGiRegister).giReason).toBeUndefined());
  });
});
