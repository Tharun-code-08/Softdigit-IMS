import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { OpeningBalancesPage } from './OpeningBalancesPage';

const proposalResult = vi.fn();
const generateMutate = vi.fn();
const closeMutate = vi.fn();
const costMutate = vi.fn();
let currentUser: { role: string; permissions: string[] } | null = null;

vi.mock('@/hooks/accounting/use-opening-balances', () => ({
  useOpeningProposal: () => proposalResult(),
  useGenerateOpeningDrafts: () => ({ mutate: generateMutate, isPending: false }),
  useCloseTemporaryOpening: () => ({ mutate: closeMutate, isPending: false }),
  useConfirmUnitCost: () => ({ mutate: costMutate, isPending: false }),
}));
vi.mock('@/hooks/accounting/use-accounting-status', () => ({
  accountingKeys: { all: ['accounting'] },
  useGlAccounts: () => ({
    data: [
      { id: 'cap', code: '3102', name: "Owner's Capital", parentId: 'g', rootType: 'EQUITY', accountType: null, isGroup: false, isFrozen: false, isActive: true, templateKey: 'owners_capital' },
      { id: 'sales', code: '4101', name: 'Sales', parentId: 'g', rootType: 'INCOME', accountType: null, isGroup: false, isFrozen: false, isActive: true, templateKey: 'sales' },
    ],
  }),
}));
vi.mock('@/store/authStore', () => ({ useAuthStore: (select: (s: unknown) => unknown) => select({ user: currentUser }) }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

const lineOf = (over: Record<string, unknown>) => ({
  accountId: 'a',
  accountCode: '1161',
  accountName: 'Stock In Hand',
  shopId: 's1',
  shopName: 'Main',
  partyType: null,
  partyId: null,
  partyName: null,
  debit: '0.00',
  credit: '0.00',
  detail: '',
  ...over,
});
const section = (key: string, title: string, lines: ReturnType<typeof lineOf>[], extra: Record<string, unknown> = {}) => ({
  key,
  title,
  description: `${title} description`,
  lines,
  total: { debit: '0.00', credit: '0.00' },
  entries: [],
  locked: false,
  ...extra,
});
const proposal = (over: Record<string, unknown> = {}) => ({
  books: 'SETTING_UP',
  asOf: '2026-11-14',
  sections: [
    section('STOCK', 'Stock on hand', [lineOf({ debit: '550.00', detail: '2 products in stock' })], { total: { debit: '550.00', credit: '0.00' } }),
    section('RECEIVABLES', 'Customer balances', [lineOf({ accountCode: '1111', accountName: 'Debtors', partyType: 'CUSTOMER', partyId: 'c1', partyName: 'Ravi Traders', debit: '170.00' })]),
    section('PAYABLES', 'Supplier balances', [], { entries: [{ id: 'je9', entryNumber: 'JV-2026-27-00009', status: 'POSTED', totalDebit: '180.00' }], locked: true }),
    section('RECEIVED_NOT_BILLED', 'Received, not yet billed', [lineOf({ accountCode: '2121', accountName: 'Stock Received But Not Billed', credit: '160.00' })]),
  ],
  unvaluedStock: [{ shopId: 's1', shopName: 'Main', productId: 'p2', productCode: 'SKU-2', productName: 'Bare widget', quantity: '4', stockValue: '0.00', suggestedUnitCost: '0.00' }],
  unattributedReturns: [{ returnId: 'r1', returnNumber: 'SR-1', shopName: 'Main', supplierName: 'Acme', amount: '15.00' }],
  temporaryOpening: { accountId: 'temp', balance: '-380.00' },
  pendingOpenings: 0,
  ...over,
});

function renderPage() {
  return render(
    <MemoryRouter>
      <OpeningBalancesPage />
    </MemoryRouter>,
  );
}

describe('OpeningBalancesPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    currentUser = { role: 'OWNER', permissions: [] };
  });

  it('shows each proposed section, drafts the chosen ones, and leaves posted sections alone', () => {
    proposalResult.mockReturnValue({ isLoading: false, isError: false, data: proposal() });
    renderPage();
    const stock = screen.getByTestId('opening-section-STOCK');
    expect(within(stock).getByText('2 products in stock')).toBeInTheDocument();
    expect(within(stock).getAllByText('550.00').length).toBeGreaterThan(0);
    expect(within(screen.getByTestId('opening-section-RECEIVABLES')).getByText('Ravi Traders')).toBeInTheDocument();
    const payables = screen.getByTestId('opening-section-PAYABLES');
    expect(within(payables).getByRole('link', { name: /JV-2026-27-00009/ })).toHaveAttribute('href', '/accounting/journals/je9');
    expect(within(payables).getByText(/SR-1 \(Acme, 15.00\)/)).toBeInTheDocument();

    // Leave out "received, not billed".
    fireEvent.click(screen.getByLabelText('Include Received, not yet billed'));
    fireEvent.click(screen.getByRole('button', { name: 'Create opening drafts (2)' }));
    expect(generateMutate).toHaveBeenCalledWith({ sections: ['STOCK', 'RECEIVABLES'] }, expect.anything());
  });

  it('confirms a unit cost for stock with no value', () => {
    proposalResult.mockReturnValue({ isLoading: false, isError: false, data: proposal() });
    renderPage();
    const input = screen.getByLabelText('Unit cost of Bare widget at Main');
    fireEvent.change(input, { target: { value: '12.5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(costMutate).toHaveBeenCalledWith({ shopId: 's1', productId: 'p2', unitCost: 12.5 }, expect.anything());
  });

  it('balances Temporary Opening to capital once no openings are pending', () => {
    proposalResult.mockReturnValue({ isLoading: false, isError: false, data: proposal() });
    const { unmount } = renderPage();
    expect(screen.getByTestId('temporary-balance')).toHaveTextContent('380.00 Cr');
    // Only equity accounts are offered; Owner's Capital is picked by default.
    expect(screen.queryByRole('option', { name: /Sales/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Draft balancing entry' }));
    expect(closeMutate).toHaveBeenCalledWith({ equityAccountId: 'cap' }, expect.anything());
    unmount();

    proposalResult.mockReturnValue({ isLoading: false, isError: false, data: proposal({ pendingOpenings: 2 }) });
    renderPage();
    expect(screen.queryByRole('button', { name: 'Draft balancing entry' })).not.toBeInTheDocument();
    expect(screen.getByText(/2 opening entries are still a draft or waiting for approval/)).toBeInTheDocument();
  });

  it('points to books setup, not an error, while the books are not set up', () => {
    proposalResult.mockReturnValue({ isLoading: false, isError: true, error: { response: { status: 409, data: { error: { message: 'Set up the books first' } } } } });
    renderPage();
    expect(screen.getByText('The books are not set up yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to books setup' })).toHaveAttribute('href', '/accounting/setup');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows the reason when the opening balances cannot be loaded', () => {
    proposalResult.mockReturnValue({ isLoading: false, isError: true, error: { response: { status: 500, data: { error: { message: 'Database unavailable' } } } } });
    renderPage();
    expect(screen.getByRole('alert')).toHaveTextContent('Database unavailable');
  });

  it('is read-only once the books are active', () => {
    proposalResult.mockReturnValue({ isLoading: false, isError: false, data: proposal({ books: 'ACTIVE' }) });
    renderPage();
    expect(screen.getByRole('status')).toHaveTextContent('The books are active');
    expect(screen.queryByRole('button', { name: /Create opening drafts/ })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Unit cost of Bare widget at Main')).not.toBeInTheDocument();
  });
});
