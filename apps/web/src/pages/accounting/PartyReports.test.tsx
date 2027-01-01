import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { AgingPage } from './AgingPage';
import { PartyBalancesPage } from './PartyBalancesPage';
import { PartyLedgerPage } from './PartyLedgerPage';

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname}{location.search}</output>;
}

const agingArgs = vi.fn();
vi.mock('@/hooks/accounting/use-party-reports', async (importActual) => ({
  ...(await importActual<typeof import('@/hooks/accounting/use-party-reports')>()),
  useAging: (filters: unknown) => {
    agingArgs(filters);
    return {
      isLoading: false,
      isError: false,
      data: {
        side: 'RECEIVABLE',
        basis: 'DUE_DATE',
        asOf: '2026-11-15',
        columns: ['Not due', '1–30', 'Over 30'],
        rows: [
          {
            partyId: 'c-1',
            partyName: 'Ravi Stores',
            buckets: ['100.00', '0.00', '300.00'],
            total: '400.00',
            unallocated: '50.00',
            net: '350.00',
            documents: [
              { id: 'i-2', number: 'INV-2', kind: 'INVOICE', documentDate: '2026-08-01', dueDate: '2026-08-31', days: 76, bucket: 2, total: '300.00', open: '300.00' },
              { id: 'i-1', number: 'INV-1', kind: 'INVOICE', documentDate: '2026-11-10', dueDate: '2026-11-25', days: -10, bucket: 0, total: '100.00', open: '100.00' },
            ],
          },
        ],
        totals: { buckets: ['100.00', '0.00', '300.00'], total: '400.00', unallocated: '50.00', net: '350.00' },
      },
    };
  },
  usePartySummary: () => ({
    isLoading: false,
    isError: false,
    data: {
      side: 'RECEIVABLE',
      from: '2026-04-01',
      to: '2026-11-15',
      rows: [{ partyId: 'c-1', partyName: 'Ravi Stores', opening: '0.00', charged: '400.00', settled: '50.00', closing: '350.00' }],
      totals: { opening: '0.00', charged: '400.00', settled: '50.00', closing: '350.00' },
    },
  }),
  usePartyLedger: () => ({
    isLoading: false,
    isError: false,
    data: {
      partyType: 'CUSTOMER',
      partyId: 'c-1',
      partyName: 'Ravi Stores',
      from: '2026-04-01',
      to: '2026-11-15',
      openingBalance: '0.00',
      lines: [
        { entryId: 'e1', sourceId: 'i-1', postingDate: '2026-11-10', reference: 'INV-1', sourceType: 'INVOICE', description: null, debit: '400.00', credit: '0.00', balance: '400.00' },
        { entryId: 'e2', sourceId: 'cn-1', postingDate: '2026-11-12', reference: 'CN-1', sourceType: 'CREDIT_NOTE', description: null, debit: '0.00', credit: '50.00', balance: '350.00' },
        { entryId: 'e3', sourceId: 'rf-1', postingDate: '2026-11-13', reference: 'CRT-1', sourceType: 'CUSTOMER_REFUND', description: null, debit: '0.00', credit: '0.00', balance: '350.00' },
      ],
      totals: { debit: '400.00', credit: '50.00' },
      closingBalance: '350.00',
      truncated: false,
    },
  }),
}));
vi.mock('@/hooks/use-customers', () => ({ useCustomers: () => ({ data: [{ id: 'c-1', customerName: 'Ravi Stores' }] }) }));
vi.mock('@/hooks/use-suppliers', () => ({ useSuppliers: () => ({ data: [] }) }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));

const renderAt = (ui: React.ReactNode, path = '/') => render(<MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>);

describe('AgingPage', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows buckets, unallocated credit and net, opens a party’s documents, and changes buckets', () => {
    renderAt(<AgingPage />);
    const table = screen.getByTestId('aging-table');
    expect(within(table).getByText('Over 30')).toBeInTheDocument();
    expect(within(table).getByRole('link', { name: 'Ravi Stores' })).toHaveAttribute('href', '/accounting/reports/party-ledger?partyType=CUSTOMER&partyId=c-1');
    expect(screen.getByTestId('aging-totals')).toHaveTextContent('−50.00');
    fireEvent.click(screen.getByRole('button', { name: 'Documents of Ravi Stores' }));
    // Apps plan S12: each document opens its page.
    expect(screen.getByRole('link', { name: 'INV-2' })).toHaveAttribute('href', '/invoices/i-2');
    expect(screen.getByText(/76 days overdue/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Buckets'), { target: { value: '15,45' } });
    fireEvent.blur(screen.getByLabelText('Buckets'));
    expect(agingArgs).toHaveBeenLastCalledWith(expect.objectContaining({ buckets: '15,45', side: 'RECEIVABLE', basis: 'DUE_DATE' }));
    fireEvent.click(screen.getByRole('button', { name: 'Suppliers' }));
    expect(agingArgs).toHaveBeenLastCalledWith(expect.objectContaining({ side: 'PAYABLE' }));
  });

  it('S16: opens on the side the link asks for', () => {
    renderAt(<AgingPage />, '/aging?side=PAYABLE');
    expect(agingArgs).toHaveBeenLastCalledWith(expect.objectContaining({ side: 'PAYABLE' }));
    expect(screen.getByRole('button', { name: 'Suppliers' })).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('PartyBalancesPage', () => {
  it('lists balances with links to each ledger', () => {
    renderAt(<PartyBalancesPage />);
    const table = screen.getByTestId('party-balances');
    expect(within(table).getByRole('link', { name: 'Ravi Stores' })).toHaveAttribute('href', '/accounting/reports/party-ledger?partyType=CUSTOMER&partyId=c-1&from=2026-04-01&to=2026-11-15');
    expect(table).toHaveTextContent('350.00');
  });
});

describe('PartyLedgerPage', () => {
  it('shows the party’s postings with a running balance', () => {
    renderAt(<PartyLedgerPage />, '/accounting/reports/party-ledger?partyType=CUSTOMER&partyId=c-1');
    const table = screen.getByTestId('party-ledger');
    expect(within(table).getByText('Credit note')).toBeInTheDocument();
    expect(within(table).getByText('Money back to customer')).toBeInTheDocument();
    expect(within(table).getByRole('link', { name: 'INV-1' })).toHaveAttribute('href', '/invoices/i-1');
    expect(within(table).getByRole('link', { name: 'CN-1' })).toHaveAttribute('href', '/credit-notes/cn-1');
    expect(screen.getByTestId('party-ledger-totals')).toHaveTextContent('350.00 Dr');
  });
});

describe('a row of a party report', () => {
  const show = (ui: React.ReactNode, path = '/') => renderAt(<>{ui}<Where /></>, path);
  const rowOf = (name: string) => within(screen.getByRole('link', { name }).closest('tr')!);

  it.each([
    ['aging', <AgingPage />, '/accounting/reports/party-ledger?partyType=CUSTOMER&partyId=c-1'],
    ['balances', <PartyBalancesPage />, '/accounting/reports/party-ledger?partyType=CUSTOMER&partyId=c-1&from=2026-04-01&to=2026-11-15'],
  ])('opens the party’s ledger from the %s report', (_, page, to) => {
    show(page);
    fireEvent.click(rowOf('Ravi Stores').getByText('400.00'));
    expect(screen.getByTestId('where').textContent).toBe(to);
  });

  it('opens the document of a ledger line', () => {
    show(<PartyLedgerPage />, '/accounting/reports/party-ledger?partyType=CUSTOMER&partyId=c-1');
    fireEvent.click(screen.getByText('Credit note'));
    expect(screen.getByTestId('where').textContent).toBe('/credit-notes/cn-1');
  });
});
