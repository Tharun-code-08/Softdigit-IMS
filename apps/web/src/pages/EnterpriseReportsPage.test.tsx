import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { EnterpriseReportsPage, filterReportRows, sortReportRows } from './EnterpriseReportsPage';

const apiGet = vi.fn();
vi.mock('@/api/client', () => ({ api: { get: (...args: unknown[]) => apiGet(...args) } }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: ReactNode }) => <div>{children}</div> }));

let permissions: string[] = ['report:view', 'report:export'];
vi.mock('@/store/authStore', () => ({
  useAuthStore: (selector: (state: { user: unknown }) => unknown) =>
    selector({ user: { id: 'u', role: 'ACCOUNTANT', permissions } }),
}));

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
      ? Promise.resolve({ data: { data: [] } })
      : Promise.resolve({ data: { data: { type: 'customer-outstanding', data: { rows: ROWS } } } }),
  );
});

const bodyRows = (table: HTMLElement) => within(table).getAllByRole('row').slice(1);

describe('EnterpriseReportsPage', () => {
  it('offers CSV, Excel and PDF only to users holding report:export', async () => {
    const { unmount } = render(<EnterpriseReportsPage />);
    expect(await screen.findByRole('button', { name: 'CSV' })).toBeInTheDocument();
    unmount();

    permissions = ['report:view'];
    render(<EnterpriseReportsPage />);
    await screen.findAllByRole('table');
    expect(screen.queryByRole('button', { name: 'CSV' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Excel' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'PDF' })).not.toBeInTheDocument();
  });

  it('searches and sorts the detail table', async () => {
    render(<EnterpriseReportsPage />);
    const [table] = await screen.findAllByRole('table');

    fireEvent.change(screen.getByPlaceholderText('Filter rows'), { target: { value: 'asha' } });
    expect(bodyRows(table)).toHaveLength(1);
    expect(within(table).getByText('Asha Traders')).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('Filter rows'), { target: { value: '' } });
    fireEvent.click(within(table).getByRole('button', { name: 'outstanding' }));
    expect(bodyRows(table).map((row) => within(row).getAllByRole('cell')[1].textContent)).toEqual(['Zen Mart', 'Ravi Stores', 'Asha Traders']);
    fireEvent.click(within(table).getByRole('button', { name: /outstanding/ }));
    expect(bodyRows(table)[0]).toHaveTextContent('Asha Traders');
  });

  it('explains a 403 on export instead of a generic failure', async () => {
    render(<EnterpriseReportsPage />);
    await screen.findAllByRole('table');
    apiGet.mockImplementation((url: string) =>
      url === '/reports/enterprise/export' ? Promise.reject({ response: { status: 403 } }) : Promise.resolve({ data: { data: [] } }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'CSV' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('You do not have permission to export this report.');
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
