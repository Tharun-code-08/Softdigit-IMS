import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api } from '@/api/client';
import { AccountingWorkspacePage } from './AccountingWorkspacePage';

vi.mock('@/api/client', () => ({ api: { get: vi.fn() } }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useModuleUsable: () => (key: string) => modules.includes(key), useCustomModuleLabel: () => () => undefined }));
vi.mock('@/hooks/accounting/use-accounting-status', () => ({ useAccountingStatus: () => ({ data: books ? { books } : undefined }) }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (select: (s: unknown) => unknown) => select({ user: { role: 'ACCOUNTANT', permissions: ['accounting:post'] } }) }));
afterEach(cleanup);

let modules: string[] = [];
let books: string | null = null;

const side = (open: string, overdue: string, list: unknown[] = []) => ({ open, openCount: 3, overdue, overdueCount: list.length, dueIn7Days: '40.00', dueIn7DaysCount: 1, settledThisMonth: '25.00', mostOverdue: list });

function show(data: unknown) {
  vi.mocked(api.get).mockResolvedValue({ data: { data } });
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><AccountingWorkspacePage /></MemoryRouter></QueryClientProvider>);
}

describe('Accounting workspace', () => {
  it('with Accounting off: billing figures, overdue lists and billing actions only', async () => {
    modules = ['invoices', 'payments', 'supplier-bills'];
    books = null;
    show({ asOf: '2026-11-17', receivables: side('150.00', '100.00', [{ id: 'i1', number: 'INV-1', partyName: 'Asha Stores', dueDate: '2026-11-12', daysOverdue: 5, open: '100.00' }]), payables: side('0.00', '0.00'), books: null });
    expect(await screen.findByTestId('kpi-receivable')).toHaveTextContent('₹150');
    expect(screen.getByTestId('kpi-receivable-overdue')).toHaveTextContent('₹100');
    expect(screen.queryByTestId('kpi-cash')).toBeNull();
    expect(screen.queryByTestId('books-not-active')).toBeNull();
    const list = screen.getByRole('list', { name: 'Most overdue from customers' });
    expect(within(list).getByText('Asha Stores')).toBeInTheDocument();
    expect(within(list).getByText(/5 days late/)).toBeInTheDocument();
    const actions = screen.getByRole('group', { name: 'Quick actions' });
    expect(within(actions).getAllByRole('link').map((a) => a.textContent)).toEqual(['New invoice', 'Record receipt', 'New bill']);
    expect(screen.getByText('No supplier bill is overdue.')).toBeInTheDocument();
  });

  it('with the books active: cash, profit and the journal action', async () => {
    modules = ['invoices', 'accounting'];
    books = 'ACTIVE';
    show({ asOf: '2026-11-17', receivables: side('0.00', '0.00'), payables: null, books: { cashAndBank: '5000.00', incomeMonthToDate: '300.00', expenseMonthToDate: '100.00', profitMonthToDate: '200.00' } });
    expect(await screen.findByTestId('kpi-cash')).toHaveTextContent('₹5,000');
    expect(screen.getByTestId('kpi-profit')).toHaveTextContent('₹200');
    expect(screen.getByRole('link', { name: 'Journal entry' })).toHaveAttribute('href', '/accounting/journals/new');
  });

  it('shows a loss to the paisa, as the ledger has it', async () => {
    modules = ['accounting'];
    books = 'ACTIVE';
    show({ asOf: '2026-11-17', receivables: side('0.00', '0.00'), payables: null, books: { cashAndBank: '0.00', incomeMonthToDate: '0.00', expenseMonthToDate: '3255.42', profitMonthToDate: '-3255.42' } });
    expect(await screen.findByTestId('kpi-profit')).toHaveTextContent('3,255.42');
  });

  it('shows the value of the stock on hand, with a link to the report, and hides it without report access', async () => {
    modules = ['invoices'];
    books = null;
    show({ asOf: '2026-11-17', receivables: side('0.00', '0.00'), payables: null, books: null, stockValue: '2500.50' });
    const card = await screen.findByTestId('kpi-stock-value');
    expect(card).toHaveTextContent('Stock value');
    expect(card).toHaveTextContent('₹2,501');
    expect(within(card).getByRole('link', { name: 'Open report' })).toHaveAttribute('href', '/reports?tab=shop-summary');
    cleanup();
    show({ asOf: '2026-11-17', receivables: side('0.00', '0.00'), payables: null, books: null, stockValue: null });
    await screen.findByTestId('kpi-receivable');
    expect(screen.queryByTestId('kpi-stock-value')).toBeNull();
  });

  it('lists the areas of accounting only: GST and TDS open from the Compliance app', async () => {
    modules = ['accounting', 'compliance'];
    books = 'ACTIVE';
    show({ asOf: '2026-11-17', receivables: null, payables: null, books: null });
    const links = within(await screen.findByRole('navigation', { name: 'Sections' })).getAllByRole('link');
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      '/accounting/reports/general-ledger',
      '/aging',
      '/aging?side=PAYABLE',
      '/accounting/banking',
      '/accounting/reports/profit-and-loss',
      '/accounting/setup',
    ]);
    expect(screen.queryByRole('link', { name: /^(GST|TDS)/ })).toBeNull();
  });

  it('points to books setup while the books are not active', async () => {
    modules = ['invoices', 'accounting'];
    books = 'NOT_SET_UP';
    show({ asOf: '2026-11-17', receivables: side('0.00', '0.00'), payables: null, books: null });
    expect(await screen.findByTestId('books-not-active')).toHaveTextContent('not set up');
    expect(screen.getByRole('link', { name: 'Go to books setup' })).toHaveAttribute('href', '/accounting/setup');
  });
});
