import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { ReportsPage } from '@/pages/ReportsPage';
import { rangeForPreset } from '@/components/reports/ReportsDateRangeBar';
import {
  failedQuery,
  lastFilters,
  loadedQuery,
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

const RFQ = { createdCount: 125000, postedCount: 900, awardedCount: 300, conversionPct: 24, avgCycleDays: 6.456 };

const page = () => renderReportTab(<ReportsPage />, 'rfq-analytics');
const kpi = (label: string) => screen.getByText(label).nextElementSibling;

beforeEach(() => {
  resetReportTestState();
  reportHooks.useRfqSummary.mockImplementation(() => loadedQuery(RFQ));
});

describe('RFQ analytics report', () => {
  it('shows the RFQ counts grouped en-IN, the conversion and the average cycle', () => {
    page();
    expect(kpi('RFQs created')).toHaveTextContent('1,25,000');
    expect(kpi('RFQs posted')).toHaveTextContent('900');
    expect(kpi('RFQs awarded')).toHaveTextContent('300');
    expect(kpi('Conversion')).toHaveTextContent('24.0%');
    expect(kpi('Average cycle (days)')).toHaveTextContent('6.5');
    expect(screen.getByText('RFQ conversion funnel')).toBeInTheDocument();
    expect(screen.queryByText(/No quotation requests/)).not.toBeInTheDocument();
  });

  it('says there were no quotation requests, with zeros rather than blanks', () => {
    reportHooks.useRfqSummary.mockImplementation(() => loadedQuery({}));
    page();
    expect(screen.getByText('No quotation requests in this period. Try a wider date range.')).toBeInTheDocument();
    expect(kpi('RFQs created')).toHaveTextContent('0');
    expect(kpi('Conversion')).toHaveTextContent('0.0%');
  });

  it('shows the error with Retry instead of the figures', () => {
    const failed = failedQuery('RFQ service is down');
    reportHooks.useRfqSummary.mockImplementation(() => failed);
    page();
    expect(screen.getByRole('alert')).toHaveTextContent('RFQ service is down');
    expect(screen.queryByText('RFQs created')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(failed.refetch).toHaveBeenCalled();
  });

  it('asks for the picked period and store', async () => {
    page();
    const last30 = rangeForPreset('30d');
    expect(lastFilters(reportHooks.useRfqSummary)).toEqual({ dateFrom: last30.from, dateTo: last30.to });

    await pickSelectOption('Period', 'This month');
    const month = rangeForPreset('this-month');
    await waitFor(() => expect(lastFilters(reportHooks.useRfqSummary)).toEqual({ dateFrom: month.from, dateTo: month.to }));

    await pickSelectOption('Store filter for all reports', 'Main store');
    await waitFor(() => expect(lastFilters(reportHooks.useRfqSummary)).toEqual(expect.objectContaining({ shopId: 'shop-1' })));
  });
});
