import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { JournalEntriesPage } from './JournalEntriesPage';
import { PaymentEntriesPage } from './PaymentEntriesPage';

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname}{location.search}</output>;
}

const journalArgs = vi.fn();
const paymentArgs = vi.fn();

vi.mock('@/hooks/accounting/use-journal-entries', async (importActual) => ({
  ...(await importActual<typeof import('@/hooks/accounting/use-journal-entries')>()),
  useJournalEntriesPage: (filters: { page: number; limit: number }) => {
    journalArgs(filters);
    return {
      isLoading: false,
      isError: false,
      data: {
        rows: [{ id: 'je-1', entryNumber: 'JE-0001', postingDate: '2026-11-15', remarks: 'Rent', reference: null, status: 'POSTED', totalDebit: '1000.00' }],
        pagination: { page: filters.page, limit: filters.limit, totalCount: 120 },
      },
    };
  },
}));
vi.mock('@/hooks/accounting/use-payment-entries', async (importActual) => ({
  ...(await importActual<typeof import('@/hooks/accounting/use-payment-entries')>()),
  usePaymentEntriesPage: (filters: { page: number; limit: number }) => {
    paymentArgs(filters);
    return {
      isLoading: false,
      isError: false,
      data: {
        rows: [{ id: 'pe-1', entryNumber: 'PE-0001', postingDate: '2026-11-15', paymentType: 'RECEIVE', partyName: 'Ravi Stores', method: 'UPI', amount: '500.00', unallocated: '0.00', status: 'SUBMITTED' }],
        pagination: { page: filters.page, limit: filters.limit, totalCount: 75 },
      },
    };
  },
}));
vi.mock('@/components/shared/page-header', () => ({
  PageHeader: ({ title, children }: { title: string; children?: React.ReactNode }) => (
    <header>
      <h1>{title}</h1>
      {children}
    </header>
  ),
}));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u-1', permissions: ['accounting:read'] } }) }));

beforeEach(() => vi.clearAllMocks());

const at = (node: React.ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        {node}
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );

describe('journal entries list', () => {
  it('pages on the server and searches every entry', async () => {
    at(<JournalEntriesPage />);
    expect(journalArgs).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, limit: 50 }));
    expect(screen.getByText(/Showing 1–50 of 120/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /next page/i }));
    expect(journalArgs).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 }));

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search journal entries' }), { target: { value: 'rent' } });
    await waitFor(() => expect(journalArgs).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, q: 'rent' })));
  });
});

describe('a row of an entry list', () => {
  it.each([
    ['journal entry', <JournalEntriesPage />, 'Rent', '/accounting/journals/je-1'],
    ['payment entry', <PaymentEntriesPage />, 'Ravi Stores', '/accounting/payment-entries/pe-1'],
  ])('opens the %s that is clicked', (_, page, cell, to) => {
    at(page);
    fireEvent.click(screen.getByText(cell));
    expect(screen.getByTestId('where').textContent).toBe(to);
  });
});

describe('payment entries list', () => {
  it('filters money left to allocate on the server, across pages', async () => {
    at(<PaymentEntriesPage />);
    expect(screen.getByText('Ravi Stores')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /next page/i }));
    expect(paymentArgs).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 }));
    fireEvent.click(screen.getByRole('button', { name: 'With money left to allocate' }));
    expect(paymentArgs).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, unallocated: true }));
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search payment entries' }), { target: { value: 'ravi' } });
    await waitFor(() => expect(paymentArgs).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'ravi' })));
  });
});
