import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api } from '@/api/client';
import { PartyFinancePanel } from './PartyFinancePanel';

vi.mock('@/api/client', () => ({ api: { get: vi.fn(), put: vi.fn() } }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/hooks/use-module-config', () => ({ useModuleUsable: () => (key: string) => modules.includes(key) }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (select: (s: unknown) => unknown) => select({ user: { role: 'ACCOUNTANT', permissions } }) }));
afterEach(cleanup);

let modules: string[] = [];
let permissions: string[] = [];

const customer = {
  partyType: 'CUSTOMER', partyId: 'c1', partyName: 'Asha Stores', asOf: '2026-11-17',
  open: { open: '1200', openCount: 2, overdue: '700', overdueCount: 1, dueIn7Days: '0', dueIn7DaysCount: 0 },
  documents: [
    { id: 'i1', number: 'INV-1', kind: 'INVOICE', documentDate: '2026-10-01', dueDate: '2026-10-31', daysOverdue: 17, open: '700' },
    { id: 'i2', number: 'INV-2', kind: 'INVOICE', documentDate: '2026-11-10', dueDate: '2026-11-25', daysOverdue: 0, open: '500' },
  ],
  creditLimit: '1000.00', creditAvailable: '-200.00', paymentTerms: 'Net 30', gstin: '29ABCDE1234F1ZW', pan: 'ABCDE1234F', tdsSection: null,
};

function show(kind: 'customer' | 'supplier', data: unknown) {
  vi.mocked(api.get).mockResolvedValue({ data: { data } });
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><PartyFinancePanel kind={kind} partyId={kind === 'customer' ? 'c1' : 's1'} /></MemoryRouter></QueryClientProvider>);
  return userEvent.setup();
}

describe('PartyFinancePanel (apps plan S13)', () => {
  it('shows open and overdue money, how far over the limit, open invoices and links', async () => {
    modules = ['accounting', 'reports'];
    permissions = ['accounting:read'];
    show('customer', customer);
    expect(await screen.findByTestId('party-open')).toHaveTextContent('1,200.00');
    expect(screen.getByTestId('party-overdue')).toHaveTextContent('700.00 (1)');
    expect(screen.getByText('Over the limit by')).toBeInTheDocument();
    expect(screen.getByTestId('credit-available')).toHaveTextContent('200.00');
    expect(within(screen.getByRole('list', { name: 'Open invoices' })).getByRole('link', { name: 'INV-1' })).toHaveAttribute('href', '/invoices/i1');
    expect(screen.getByRole('link', { name: 'Party ledger' })).toHaveAttribute('href', '/accounting/reports/party-ledger?partyType=CUSTOMER&partyId=c1');
    expect(screen.getByRole('link', { name: 'Statement' })).toHaveAttribute('href', '/statements?customer=c1');
    // Without accounting:approve the limit cannot be changed.
    expect(screen.queryByRole('button', { name: 'Change' })).toBeNull();
  });

  it('lets a credit controller change the limit', async () => {
    modules = [];
    permissions = ['accounting:approve'];
    vi.mocked(api.put).mockResolvedValue({ data: { data: { id: 'c1', creditLimit: '2500.00' } } });
    const user = show('customer', customer);
    await user.click(await screen.findByRole('button', { name: 'Change' }));
    const input = screen.getByLabelText('Credit limit');
    await user.clear(input);
    await user.type(input, '2500');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(api.put).toHaveBeenCalledWith('/customers/c1/credit-limit', { creditLimit: 2500 });
    expect(screen.queryByRole('link', { name: 'Party ledger' })).toBeNull();
  });

  it("shows a supplier's PAN and TDS section, with no credit limit", async () => {
    modules = [];
    permissions = [];
    show('supplier', { ...customer, partyType: 'SUPPLIER', partyId: 's1', creditLimit: null, creditAvailable: null, documents: [], tdsSection: { id: 't1', code: '194C', name: 'Payment to contractors' } });
    expect(await screen.findByText('194C · Payment to contractors')).toBeInTheDocument();
    expect(screen.getByText('You owe')).toBeInTheDocument();
    expect(screen.queryByText('Credit limit')).toBeNull();
  });
});
