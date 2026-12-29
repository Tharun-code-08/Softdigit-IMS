import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import CustomerAgingReport from '@/components/reports/CustomerAgingReport';
import { AgingHubPage } from '@/pages/AgingHubPage';
import {
  failedQuery,
  idleQuery,
  lastFilters,
  loadedQuery,
  moduleState,
  pickSelectOption,
  renderWithProviders,
  reportHooks,
  resetReportTestState,
} from './reports-test-utils';

// The documents-based customer aging: the report component, and the /aging page that shows it when
// the books' aging is not available (Accounting off here).
vi.mock('@/hooks/use-reports', async () => (await import('./reports-test-utils')).reportHooksModule());
vi.mock('@/hooks/use-shops', async () => (await import('./reports-test-utils')).shopsModule());
vi.mock('@/hooks/use-breadcrumbs', async () => (await import('./reports-test-utils')).breadcrumbsModule());
vi.mock('@/hooks/use-module-config', async () => (await import('./reports-test-utils')).moduleConfigModule());
vi.mock('@/store/authStore', async () => (await import('./reports-test-utils')).authStoreModule());
vi.mock('@/hooks/accounting/use-accounting-status', () => ({ useAccountingStatus: () => ({ data: undefined, isLoading: false, isError: false, refetch: vi.fn() }) }));
vi.mock('@/pages/accounting/AgingPage', () => ({ AgingPage: () => <p>Books aging</p> }));

const AGING = {
  summary: { totalCustomers: 1200, totalOutstanding: 2500000, totalOverdue: 500000, overdueCustomers: 40, avgCollectionDays: 32 },
  items: [
    {
      customerId: 'c-1', customerName: 'Ravi Stores', lastTransactionDate: '2026-11-02T00:00:00.000Z',
      agingBuckets: { current_0_30: 100000, watch_31_60: 50000, highRisk_61_90: 25000, critical_90plus: 125000 },
      totalOutstanding: 300000, overdueAmount: 200000, overdueInvoiceCount: 4, collectionPercentage: 62, avgPaymentDays: 48,
      riskScore: 'CRITICAL', actions: ['Call for payment'],
    },
    {
      customerId: 'c-2', customerName: 'Asha Traders', lastTransactionDate: null,
      agingBuckets: { current_0_30: 999.5, watch_31_60: 0, highRisk_61_90: 0, critical_90plus: 0 },
      totalOutstanding: 999.5, overdueAmount: 0, overdueInvoiceCount: 0, collectionPercentage: 100, avgPaymentDays: 10,
      riskScore: 'GREEN', actions: [],
    },
  ],
  pagination: { page: 1, limit: 50, totalCount: 2 },
};

const EMPTY = {
  summary: { totalCustomers: 0, totalOutstanding: 0, totalOverdue: 0, overdueCustomers: 0, avgCollectionDays: 0 },
  items: [],
  pagination: { page: 1, limit: 50, totalCount: 0 },
};

const report = (shopId?: string) => renderWithProviders(<CustomerAgingReport shopId={shopId} />);
const kpi = (label: string) => screen.getByText(label, { selector: 'p' }).nextElementSibling;

beforeEach(() => {
  resetReportTestState();
  reportHooks.useCustomerAging.mockImplementation(() => loadedQuery(AGING));
});

describe('Customer aging report', () => {
  it('shows what customers owe in rupees, by age bracket, with the overdue share', () => {
    report();
    expect(kpi('Customers')).toHaveTextContent('1,200');
    expect(kpi('Outstanding')).toHaveTextContent('₹25,00,000');
    expect(kpi('Overdue')).toHaveTextContent('₹5,00,000');
    expect(screen.getByText('20% of total')).toBeInTheDocument();
    expect(kpi('Overdue customers')).toHaveTextContent('40');
    expect(kpi('Average collection days')).toHaveTextContent('32');

    const ravi = screen.getByRole('row', { name: /Ravi Stores/ });
    for (const amount of ['₹1,00,000.00', '₹50,000.00', '₹25,000.00', '₹1,25,000.00', '₹3,00,000.00']) {
      expect(within(ravi).getByText(amount)).toBeInTheDocument();
    }
    expect(within(ravi).getByText('62%')).toBeInTheDocument();
    expect(within(screen.getByRole('row', { name: /Asha Traders/ })).getAllByText('₹999.50')).toHaveLength(2);

    expect(screen.getByText('40 customer(s) owe ₹5,00,000 past due. Follow up for payment.')).toBeInTheDocument();
  });

  it('opens a customer’s overdue details and suggested actions', () => {
    report();
    fireEvent.click(screen.getByRole('button', { name: 'Show details for Ravi Stores' }));
    expect(screen.getByText('Overdue amount').nextElementSibling).toHaveTextContent('₹2,00,000.00');
    expect(screen.getByText('Overdue invoices').nextElementSibling).toHaveTextContent('4');
    expect(screen.getByText('Call for payment')).toBeInTheDocument();
    expect(screen.getByText('Last transaction 2 Nov 2026')).toBeInTheDocument();
  });

  it('opens and closes the details when the customer’s row is clicked', () => {
    report();
    const row = screen.getByRole('row', { name: /Ravi Stores/ });
    fireEvent.click(within(row).getByText('Ravi Stores'));
    expect(screen.getByText('Call for payment')).toBeInTheDocument();
    fireEvent.click(within(row).getByText('Ravi Stores'));
    expect(screen.queryByText('Call for payment')).toBeNull();
  });

  it('says nobody owes anything, or nobody is overdue when only overdue is shown', async () => {
    reportHooks.useCustomerAging.mockImplementation(() => loadedQuery(EMPTY));
    report();
    expect(screen.getByText('No customer owes you anything.')).toBeInTheDocument();
    expect(screen.getByText('0% of total')).toBeInTheDocument();
    expect(screen.queryByText('Needs attention')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('switch', { name: 'Show overdue only' }));
    expect(await screen.findByText('No customer is overdue.')).toBeInTheDocument();
  });

  it('shows a skeleton, not an empty table, until the first answer', () => {
    reportHooks.useCustomerAging.mockImplementation(() => idleQuery());
    report();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('shows the error with Retry instead of the figures', () => {
    const failed = failedQuery('Aging failed');
    reportHooks.useCustomerAging.mockImplementation(() => failed);
    report();
    expect(screen.getByRole('alert')).toHaveTextContent('Aging failed');
    expect(screen.queryByText('Outstanding')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(failed.refetch).toHaveBeenCalled();
  });

  it('sends the store, sort order and overdue-only switch to the report', async () => {
    report('shop-1');
    expect(lastFilters(reportHooks.useCustomerAging)).toEqual({ shopId: 'shop-1', sortBy: 'riskScore', showOverdueOnly: undefined, page: 1, limit: 50 });

    await pickSelectOption('Sort by', 'Overdue amount (high to low)');
    await waitFor(() => expect(lastFilters(reportHooks.useCustomerAging)).toEqual(expect.objectContaining({ sortBy: 'overdueAmount' })));

    fireEvent.click(screen.getByRole('switch', { name: 'Show overdue only' }));
    await waitFor(() => expect(lastFilters(reportHooks.useCustomerAging)).toEqual(expect.objectContaining({ sortBy: 'overdueAmount', showOverdueOnly: true })));
  });
});

describe('Customer aging page (/aging, without the books)', () => {
  beforeEach(() => {
    moduleState.off = ['accounting'];
  });

  it('shows the receivables aging for every store, then for the store picked', async () => {
    renderWithProviders(<AgingHubPage />, '/aging');
    expect(screen.getByRole('heading', { name: 'Receivables aging' })).toBeInTheDocument();
    expect(screen.getByRole('row', { name: /Ravi Stores/ })).toBeInTheDocument();
    expect(lastFilters(reportHooks.useCustomerAging)).toEqual(expect.objectContaining({ shopId: undefined }));

    fireEvent.change(screen.getByRole('combobox', { name: 'Store' }), { target: { value: 'shop-2' } });
    await waitFor(() => expect(lastFilters(reportHooks.useCustomerAging)).toEqual(expect.objectContaining({ shopId: 'shop-2' })));
  });

  it('starts from the store in the link', () => {
    renderWithProviders(<AgingHubPage />, '/aging?shopId=shop-1');
    expect(screen.getByRole('combobox', { name: 'Store' })).toHaveValue('shop-1');
    expect(lastFilters(reportHooks.useCustomerAging)).toEqual(expect.objectContaining({ shopId: 'shop-1' }));
  });
});
