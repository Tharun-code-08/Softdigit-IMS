import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render as rtlRender, screen, waitFor, within } from '@testing-library/react';
import { choose } from '@/test/choose';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { describeRun, type RecurringJournal, type RecurringJournalDetail } from '@/hooks/accounting/use-recurring-journals';
import { RecurringJournalsPage } from './RecurringJournalsPage';

const render = () =>
  rtlRender(
    <MemoryRouter>
      <RecurringJournalsPage />
    </MemoryRouter>,
  );

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname}{location.search}</output>;
}

const mutates = { save: vi.fn(), action: vi.fn(), remove: vi.fn(), run: vi.fn(), retry: vi.fn() };
const perms = { post: true };
let rows: RecurringJournal[] = [];
let detail: RecurringJournalDetail | undefined;

const accounts = [
  { id: 'a-rent', code: '5202', name: 'Office Rent', parentId: 'g', rootType: 'EXPENSE', accountType: null, isGroup: false, isFrozen: false, isActive: true, templateKey: 'office_rent' },
  { id: 'a-cash', code: '1131', name: 'Cash', parentId: 'g', rootType: 'ASSET', accountType: 'CASH', isGroup: false, isFrozen: false, isActive: true, templateKey: 'cash' },
];

vi.mock('@/hooks/accounting/use-dimensions', async (importActual) => ({
  ...(await importActual<typeof import('@/hooks/accounting/use-dimensions')>()),
  useDimensions: () => ({ data: [] }),
  useProfitAndLossByDimension: () => ({ data: undefined, isLoading: false, isError: false }),
}));
vi.mock('@/hooks/accounting/use-accounting-status', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/accounting/use-accounting-status')>()),
  useGlAccounts: () => ({ data: accounts }),
}));
vi.mock('@/hooks/accounting/use-journal-entries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/accounting/use-journal-entries')>()),
  useJournalApprovers: () => ({ data: [{ id: 'u-asha', name: 'Asha', email: 'a@x', role: 'ACCOUNTANT' }] }),
}));
vi.mock('@/hooks/accounting/use-recurring-journals', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/accounting/use-recurring-journals')>()),
  useRecurringJournals: () => ({ data: rows, isLoading: false, isError: false }),
  useRecurringJournal: (id: string | null) => ({ data: id ? detail : undefined, isLoading: false }),
  useSaveRecurringJournal: () => ({ mutate: mutates.save, isPending: false }),
  useRecurringAction: () => ({ mutate: mutates.action, isPending: false }),
  useDeleteRecurringJournal: () => ({ mutate: mutates.remove, isPending: false }),
  useRunRecurringJournals: () => ({ mutate: mutates.run, isPending: false }),
  useRetryRecurringRun: () => ({ mutate: mutates.retry, isPending: false }),
}));
vi.mock('@/hooks/use-shops', () => ({ useShops: () => ({ data: [{ id: 's1', shopName: 'Main Shop' }] }) }));
vi.mock('@/hooks/use-customers', () => ({ useCustomers: () => ({ data: [] }) }));
vi.mock('@/hooks/use-suppliers', () => ({ useSuppliers: () => ({ data: [] }) }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u-1' } }) }));
vi.mock('@/lib/permissions', () => ({ hasPermission: () => perms.post }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const recurring = (over: Partial<RecurringJournal>): RecurringJournal => ({
  id: 'r-1',
  name: 'Shop rent',
  entryType: 'JOURNAL',
  reference: null,
  remarks: null,
  frequency: 'MONTHLY',
  startDate: '2026-11-30',
  endDate: null,
  repeatOnLastDay: true,
  postAutomatically: true,
  approverId: null,
  status: 'ACTIVE',
  nextRunDate: '2026-12-31',
  lastRunDate: '2026-11-30',
  amount: '25000.00',
  upcoming: ['2026-12-31', '2027-01-31', '2027-02-28'],
  lines: [
    { lineNo: 1, accountId: 'a-rent', shopId: 's1', costCenterId: null, partyType: null, partyId: null, debit: '25000.00', credit: '0.00', remarks: null },
    { lineNo: 2, accountId: 'a-cash', shopId: null, costCenterId: null, partyType: null, partyId: null, debit: '0.00', credit: '25000.00', remarks: null },
  ],
  lastRun: { id: 'run-1', date: '2026-11-30', status: 'POSTED', journalEntryId: 'je-1', note: null, at: '2026-11-30T22:15:00.000Z' },
  ...over,
});

describe('RecurringJournalsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    perms.post = true;
    rows = [
      recurring({}),
      recurring({ id: 'r-2', name: 'Cleaning', frequency: 'WEEKLY', repeatOnLastDay: false, status: 'PAUSED', nextRunDate: '2026-11-23', amount: '1200.00', lastRun: { id: 'run-2', date: '2026-11-16', status: 'FAILED', journalEntryId: null, note: 'Over budget: 5202 Office Rent at Main Shop', at: '2026-11-16T22:15:00.000Z' } }),
    ];
    detail = undefined;
  });

  it('lists the schedules with their next date and what each last made, and offers what each status allows', async () => {
    render();
    const [rent, cleaning] = within(screen.getByTestId('recurring-table')).getAllByRole('row').slice(1);
    expect(rent).toHaveTextContent('Shop rentPosted automaticallyEvery month, on the last day');
    expect(rent).toHaveTextContent('25,000.0031 Dec 2026Posted on 30 Nov 2026Running');
    expect(within(rent).getByRole('button', { name: /^Pause/ })).toBeInTheDocument();
    // Something was made, so it can be ended but not deleted.
    expect(within(rent).queryByRole('button', { name: /^Delete/ })).not.toBeInTheDocument();
    expect(cleaning).toHaveTextContent('Every week');
    expect(cleaning).toHaveTextContent('Failed on 16 Nov 2026Over budget: 5202 Office Rent at Main Shop');
    fireEvent.click(within(cleaning).getByRole('button', { name: /^Resume/ }));
    expect(mutates.action).toHaveBeenCalledWith({ id: 'r-2', action: 'resume' }, expect.anything());
    fireEvent.click(screen.getByRole('button', { name: 'Run what is due' }));
    expect(mutates.run).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Run them' }));
    await waitFor(() => expect(mutates.run).toHaveBeenCalled());
  });

  it('sets up a recurring journal with balanced lines', () => {
    render();
    fireEvent.click(screen.getByRole('button', { name: 'New recurring journal' }));
    const editor = screen.getByTestId('recurring-editor');
    const save = within(editor).getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    expect(within(editor).getByTestId('recurring-problem')).toHaveTextContent('Give it a name.');
    fireEvent.change(within(editor).getByLabelText('Recurring journal name'), { target: { value: 'Depreciation' } });
    choose(within(editor).getByLabelText('How often'), 'Every quarter');
    fireEvent.change(within(editor).getByLabelText('First date'), { target: { value: '2026-12-31' } });
    fireEvent.click(within(editor).getByLabelText('Always on the last day of the month'));
    choose(within(editor).getByLabelText('Line 1 account'), '5202 · Office Rent');
    choose(within(editor).getByLabelText('Line 1 shop'), 'Main Shop');
    fireEvent.change(within(editor).getByLabelText('Line 1 debit'), { target: { value: '5000' } });
    choose(within(editor).getByLabelText('Line 2 account'), '1131 · Cash');
    fireEvent.change(within(editor).getByLabelText('Line 2 credit'), { target: { value: '4000' } });
    expect(within(editor).getByTestId('recurring-problem')).toHaveTextContent('Debits and credits differ by 1,000.00');
    fireEvent.change(within(editor).getByLabelText('Line 2 credit'), { target: { value: '5000' } });
    choose(within(editor).getByLabelText('Approver'), 'Asha');
    fireEvent.click(save);
    expect(mutates.save).toHaveBeenCalledWith(
      {
        id: undefined,
        input: {
          name: 'Depreciation',
          entryType: 'JOURNAL',
          reference: undefined,
          remarks: undefined,
          frequency: 'QUARTERLY',
          startDate: '2026-12-31',
          endDate: null,
          repeatOnLastDay: true,
          postAutomatically: true,
          approverId: 'u-asha',
          lines: [
            { accountId: 'a-rent', debit: 5000, credit: 0, shopId: 's1', partyType: undefined, partyId: undefined, remarks: undefined },
            { accountId: 'a-cash', debit: 0, credit: 5000, shopId: undefined, partyType: undefined, partyId: undefined, remarks: undefined },
          ],
        },
      },
      expect.anything(),
    );
  });

  it('shows what each date made, and tries a failed date again', () => {
    detail = {
      ...recurring({ id: 'r-2', name: 'Cleaning' }),
      runs: [
        { id: 'run-3', date: '2026-11-23', status: 'POSTED', journalEntryId: 'je-9', note: null, at: '2026-11-23T22:15:00.000Z', journal: { entryNumber: 'JV-2026-27-00031', status: 'POSTED' } },
        { id: 'run-2', date: '2026-11-16', status: 'FAILED', journalEntryId: null, note: 'Over budget: 5202 Office Rent at Main Shop', at: '2026-11-16T22:15:00.000Z', journal: null },
      ],
    };
    render();
    const cleaning = within(screen.getByTestId('recurring-table')).getAllByRole('row')[2];
    // Clicking the row opens its history, and clicking it again closes it, as the button does.
    fireEvent.click(within(cleaning).getByText('Cleaning'));
    expect(screen.getByTestId('recurring-history')).toBeInTheDocument();
    fireEvent.click(within(cleaning).getByText('Cleaning'));
    expect(screen.queryByTestId('recurring-history')).not.toBeInTheDocument();
    fireEvent.click(within(cleaning).getByRole('button', { name: 'History' }));
    const history = screen.getByTestId('recurring-history');
    expect(history).toHaveTextContent('Cleaning: next 31 Dec 2026, 31 Jan 2027, 28 Feb 2027');
    expect(within(history).getByRole('link', { name: 'JV-2026-27-00031' })).toHaveAttribute('href', '/accounting/journals/je-9');
    fireEvent.click(within(history).getByRole('button', { name: 'Try again' }));
    expect(mutates.retry).toHaveBeenCalledWith('run-2', expect.anything());
  });

  it('sums up a run for its message', () => {
    expect(describeRun({ made: 3, posted: 2, pendingApproval: 0, drafts: 1, failed: [] })).toBe('2 posted · 1 left as a draft');
    expect(describeRun({ made: 0, posted: 0, pendingApproval: 0, drafts: 0, failed: [{ name: 'Cleaning', date: '2026-11-16', reason: 'Over budget' }] })).toBe('1 failed (Cleaning, 2026-11-16: Over budget)');
    expect(describeRun({ made: 0, posted: 0, pendingApproval: 0, drafts: 0, failed: [] })).toBe('Nothing is due yet');
  });

  it('only shows the schedules to someone who cannot post', () => {
    perms.post = false;
    render();
    expect(screen.queryByRole('button', { name: 'New recurring journal' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Pause/ })).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'History' })).toHaveLength(2);
  });

  it('opens the journal a date made when its row is clicked, and nothing for a failed date', () => {
    detail = {
      ...recurring({}),
      runs: [
        { id: 'run-3', date: '2026-11-23', status: 'POSTED', journalEntryId: 'je-9', note: null, at: '2026-11-23T22:15:00.000Z', journal: { entryNumber: 'JV-2026-27-00031', status: 'POSTED' } },
        { id: 'run-2', date: '2026-11-16', status: 'FAILED', journalEntryId: null, note: 'Over budget', at: '2026-11-16T22:15:00.000Z', journal: null },
      ],
    };
    rtlRender(
      <MemoryRouter>
        <RecurringJournalsPage />
        <Where />
      </MemoryRouter>,
    );
    fireEvent.click(within(within(screen.getByTestId('recurring-table')).getAllByRole('row')[1]).getByRole('button', { name: 'History' }));
    const history = screen.getByTestId('recurring-history');
    fireEvent.click(within(history).getByText('Over budget'));
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/$/);
    fireEvent.click(within(history).getByText('23 Nov 2026'));
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/accounting\/journals\/je-9$/);
  });
});
