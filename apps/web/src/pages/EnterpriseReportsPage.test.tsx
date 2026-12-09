import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { EnterpriseReportsPage, filterReportRows, sortReportRows } from './EnterpriseReportsPage';
import { storeSelectionLabel } from '@/components/reports/StoreMultiSelect';

vi.mock('@/components/shared/page-header', () => ({ PageHeader: ({ title, children }: { title: string; children?: React.ReactNode }) => <header><h1>{title}</h1>{children}</header> }));

const page = () => <QueryClientProvider client={new QueryClient()}><MemoryRouter><EnterpriseReportsPage /></MemoryRouter></QueryClientProvider>;

const apiGet = vi.fn();
vi.mock('@/api/client', () => ({ api: { get: (...args: unknown[]) => apiGet(...args) } }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock('@/hooks/use-module-config', () => ({ useModuleUsable: () => () => true }));

let permissions: string[] = ['report:view', 'report:export'];
vi.mock('@/store/authStore', () => ({
  useAuthStore: (selector: (state: { user: unknown }) => unknown) =>
    selector({ user: { id: 'u', role: 'ACCOUNTANT', permissions } }),
}));

const STORES = [{ id: 's1', shopName: 'Main store' }, { id: 's2', shopName: 'Branch' }];

const ROWS = [
  { shop_id: 's1', customer_name: 'Ravi Stores', outstanding: 300 },
  { shop_id: 's1', customer_name: 'Asha Traders', outstanding: 1200 },
  { shop_id: 's2', customer_name: 'Zen Mart', outstanding: 50 },
];

beforeEach(() => {
  permissions = ['report:view', 'report:export'];
  apiGet.mockReset();
  apiGet.mockImplementation((url: string) =>
    url === '/shops'
      ? Promise.resolve({ data: { data: STORES } })
      : Promise.resolve({ data: { data: { type: 'customer-outstanding', data: { rows: ROWS } } } }),
  );
});

/** The params of the last report request (not the store list or an export). */
const lastReportParams = () => {
  const calls = apiGet.mock.calls.filter(([url]) => url === '/reports/enterprise');
  return (calls[calls.length - 1][1] as { params: Record<string, unknown> }).params;
};

const bodyRows = (table: HTMLElement) => within(table).getAllByRole('row').slice(1);

describe('EnterpriseReportsPage', () => {
  it('offers CSV, Excel and PDF only to users holding report:export', async () => {
    const { unmount } = render(page());
    expect(await screen.findByRole('button', { name: 'CSV' })).toBeInTheDocument();
    unmount();

    permissions = ['report:view'];
    render(page());
    await screen.findAllByRole('table');
    expect(screen.queryByRole('button', { name: 'CSV' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Excel' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'PDF' })).not.toBeInTheDocument();
  });

  it('searches and sorts the detail table', async () => {
    render(page());
    const [table] = await screen.findAllByRole('table');

    fireEvent.change(screen.getByPlaceholderText('Filter rows'), { target: { value: 'asha' } });
    expect(bodyRows(table)).toHaveLength(1);
    expect(within(table).getByText('Asha Traders')).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('Filter rows'), { target: { value: '' } });
    const customers = () => bodyRows(table).map((row) => ['Zen Mart', 'Ravi Stores', 'Asha Traders'].find((name) => row.textContent?.includes(name)));
    fireEvent.click(within(table).getByRole('button', { name: 'Outstanding' }));
    expect(customers()).toEqual(['Zen Mart', 'Ravi Stores', 'Asha Traders']);
    fireEvent.click(within(table).getByRole('button', { name: /Outstanding/ }));
    expect(bodyRows(table)[0]).toHaveTextContent('Asha Traders');
  });

  it('explains a 403 on export instead of a generic failure', async () => {
    render(page());
    await screen.findAllByRole('table');
    apiGet.mockImplementation((url: string) =>
      url === '/reports/enterprise/export' ? Promise.reject({ response: { status: 403 } }) : Promise.resolve({ data: { data: [] } }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'CSV' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('You do not have permission to export this report.');
  });
});

describe('EnterpriseReportsPage figures and filters', () => {
  it('groups amounts in the workspace locale (en-IN) without a currency symbol', async () => {
    apiGet.mockImplementation((url: string) =>
      url === '/shops'
        ? Promise.resolve({ data: { data: STORES } })
        : Promise.resolve({ data: { data: { data: { rows: [{ shop_id: 's1', customer_name: 'Ravi Stores', outstanding: '125000.5' }] } } } }),
    );
    render(page());
    const [table] = await screen.findAllByRole('table');
    expect(within(table).getByText('1,25,000.5')).toBeInTheDocument();
    // Internal ids stay out of the table; the store row drills down instead.
    expect(within(table).queryByRole('button', { name: 'Shop id' })).not.toBeInTheDocument();
  });

  it('says no records match when the report comes back empty', async () => {
    apiGet.mockImplementation((url: string) =>
      url === '/shops' ? Promise.resolve({ data: { data: STORES } }) : Promise.resolve({ data: { data: { data: { rows: [] } } } }),
    );
    render(page());
    expect(await screen.findByText('No records match this range. Widen the dates or pick other stores.')).toBeInTheDocument();
  });

  it('shows the error with Retry, and asks again on Retry', async () => {
    apiGet.mockImplementation((url: string) =>
      url === '/shops' ? Promise.resolve({ data: { data: STORES } }) : Promise.reject(new Error('down')),
    );
    render(page());
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load this report. Please retry.');
    const before = apiGet.mock.calls.filter(([url]) => url === '/reports/enterprise').length;
    apiGet.mockImplementation((url: string) =>
      url === '/shops' ? Promise.resolve({ data: { data: STORES } }) : Promise.resolve({ data: { data: { data: { rows: ROWS } } } }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findAllByRole('table')).not.toHaveLength(0);
    expect(apiGet.mock.calls.filter(([url]) => url === '/reports/enterprise').length).toBe(before + 1);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('sends the report type and dates it is asked for', async () => {
    render(page());
    await screen.findAllByRole('table');
    expect(lastReportParams()).toEqual(expect.objectContaining({ type: 'consolidated-dashboard', date_from: undefined, date_to: undefined, shop_ids: undefined, page: 1 }));

    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-11-01' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-11-30' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Report' }), { target: { value: 'customer-outstanding' } });
    await waitFor(() =>
      expect(lastReportParams()).toEqual(expect.objectContaining({ type: 'customer-outstanding', date_from: '2026-11-01', date_to: '2026-11-30' })),
    );
  });

  it('names the GST report with GST in capitals in the report menu, and links to the GST registers', async () => {
    render(page());
    const menu = screen.getByRole('combobox', { name: 'Report' });
    expect(within(menu).getByRole('option', { name: 'GST summary' })).toBeInTheDocument();
    expect(within(menu).queryByRole('option', { name: 'Gst summary' })).not.toBeInTheDocument();

    fireEvent.change(menu, { target: { value: 'gst-summary' } });
    await waitFor(() => expect(lastReportParams()).toEqual(expect.objectContaining({ type: 'gst-summary' })));
    expect(screen.getByRole('link', { name: /GST registers and returns/ })).toHaveAttribute('href', '/compliance/gst/registers');
  });
});

describe('Store picker (checkboxes)', () => {
  const trigger = () => screen.getByRole('button', { name: /^Stores / });

  it('starts on All stores, sends the ticked stores as shop_ids, and clears them when All stores is ticked', async () => {
    render(page());
    await screen.findAllByRole('table');
    expect(trigger()).toHaveTextContent('All stores');
    expect(lastReportParams().shop_ids).toBeUndefined();

    fireEvent.click(trigger());
    const allStores = await screen.findByRole('checkbox', { name: 'All stores' });
    expect(allStores).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Main store' })).not.toBeChecked();

    fireEvent.click(screen.getByRole('checkbox', { name: 'Main store' }));
    await waitFor(() => expect(lastReportParams()).toEqual(expect.objectContaining({ shop_ids: 's1', page: 1 })));
    expect(trigger()).toHaveTextContent('Main store');
    expect(screen.getByRole('checkbox', { name: 'All stores' })).not.toBeChecked();

    fireEvent.click(screen.getByRole('checkbox', { name: 'Branch' }));
    await waitFor(() => expect(lastReportParams()).toEqual(expect.objectContaining({ shop_ids: 's1,s2' })));
    expect(trigger()).toHaveTextContent('2 selected stores');

    fireEvent.click(screen.getByRole('checkbox', { name: 'All stores' }));
    await waitFor(() => expect(lastReportParams().shop_ids).toBeUndefined());
    expect(trigger()).toHaveTextContent('All stores');
    expect(screen.getByRole('checkbox', { name: 'Main store' })).not.toBeChecked();
  });

  it('unticking the only ticked store goes back to every store', async () => {
    render(page());
    await screen.findAllByRole('table');
    fireEvent.click(trigger());
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Branch' }));
    await waitFor(() => expect(lastReportParams()).toEqual(expect.objectContaining({ shop_ids: 's2' })));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Branch' }));
    await waitFor(() => expect(lastReportParams().shop_ids).toBeUndefined());
    expect(screen.getByRole('checkbox', { name: 'All stores' })).toBeChecked();
  });

  it('labels the selection', () => {
    expect(storeSelectionLabel(STORES, [])).toBe('All stores');
    expect(storeSelectionLabel(STORES, ['s2'])).toBe('Branch');
    expect(storeSelectionLabel(STORES, ['gone'])).toBe('1 selected store');
    expect(storeSelectionLabel(STORES, ['s1', 's2'])).toBe('2 selected stores');
  });
});

describe('report row helpers', () => {
  it('filters on any cell, case-insensitively', () => {
    expect(filterReportRows(ROWS, 'ZEN')).toEqual([ROWS[2]]);
    expect(filterReportRows(ROWS, '  ')).toBe(ROWS);
  });

  it('sorts numbers numerically and text alphabetically', () => {
    expect(sortReportRows(ROWS, 'outstanding', 'desc').map((r) => r.outstanding)).toEqual([1200, 300, 50]);
    expect(sortReportRows([{ v: '10' }, { v: '9' }], 'v', 'asc').map((r) => r.v)).toEqual(['9', '10']);
    expect(sortReportRows(ROWS, 'customer_name', 'asc').map((r) => r.customer_name)).toEqual(['Asha Traders', 'Ravi Stores', 'Zen Mart']);
  });
});
