import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render as rtlRender, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { choose } from '@/test/choose';
import { toast } from 'sonner';
import { BankReconciliationPage } from './BankReconciliationPage';

const render = () =>
  rtlRender(
    <MemoryRouter initialEntries={['/accounting/banking/reconcile']}>
      <BankReconciliationPage />
    </MemoryRouter>,
  );

const perms = { bank: true };
const mutates = { autoMatch: vi.fn(), match: vi.fn(), unmatch: vi.fn(), ignore: vi.fn(), record: vi.fn(), clear: vi.fn(), unclear: vi.fn() };
const statementHook = vi.fn();

const account = {
  id: 'b-hdfc',
  glAccountId: 'gl-1121',
  shopId: null,
  bankName: 'HDFC Bank',
  branch: null,
  accountHolder: null,
  accountNumber: '50200012345678',
  ifsc: 'HDFC0001234',
  swift: null,
  kind: 'CURRENT',
  isDefault: true,
  isActive: true,
  glAccount: { id: 'gl-1121', code: '1121', name: 'Bank' },
  shop: null,
};
const posting = (p: Partial<Record<string, string | null>> & { id: string; side: 'IN' | 'OUT'; amount: string }) => ({
  postingDate: '2026-11-10T00:00:00.000Z',
  reference: null,
  outsideReference: null,
  description: null,
  sourceType: 'PAYMENT_RECEIPT',
  sourceId: `doc-${p.id}`,
  ...p,
});
const deposit = posting({ id: 'g-dep', side: 'IN', amount: '2000.00', reference: 'RCPT-0004', description: 'Receipt from Acme Traders' });
const cheque = posting({ id: 'g-chq', side: 'OUT', amount: '5000.00', postingDate: '2026-11-12T00:00:00.000Z', reference: 'JV-2026-27-00002', outsideReference: '000777', description: 'Shop rent', sourceType: 'JOURNAL_ENTRY' });
const statement = {
  asOf: '2026-11-15',
  bankAccount: { id: 'b-hdfc', bankName: 'HDFC Bank', accountNumber: '50200012345678' },
  bookBalance: '10440.50',
  unclearedDeposits: { total: '2000.00', count: 1, entries: [deposit] },
  unclearedPayments: { total: '5000.00', count: 1, entries: [cheque] },
  calculatedBankBalance: '13440.50',
  statementBalance: '13752.50',
  statementDate: '2026-11-15',
  bankOnly: { net: '300.00', count: 1, lines: [] },
  ignored: { net: '12.00', count: 1, lines: [] },
  difference: '312.00',
  unexplained: '0.00',
};
const line = (l: Record<string, unknown> & { id: string; side: 'IN' | 'OUT'; amount: string; description: string }) => ({
  bankAccountId: 'b-hdfc',
  txnDate: '2026-11-15T00:00:00.000Z',
  valueDate: null,
  reference: null,
  balance: null,
  status: 'UNRECONCILED',
  matched: '0.00',
  remaining: l.amount,
  matches: [],
  ...l,
});
const toReconcile = [line({ id: 'l-charges', side: 'OUT', amount: '59.00', description: 'BANK CHARGES' }), line({ id: 'l-cash', side: 'IN', amount: '1000.00', description: 'CASH DEPOSIT' })];
const reconciled = [
  line({
    id: 'l-neft',
    side: 'OUT',
    amount: '12500.50',
    description: 'NEFT DR-SUPPLIER LTD',
    reference: 'N306262111',
    status: 'RECONCILED',
    matched: '12500.50',
    remaining: '0.00',
    rule: { id: 'r-1', name: 'Supplier NEFT' },
    matches: [
      {
        id: 'm1',
        method: 'AUTO',
        amount: '12500.50',
        clearedOn: '2026-11-15T00:00:00.000Z',
        posting: posting({ id: 'g-neft', side: 'OUT', amount: '12500.50', reference: 'JV-2026-27-00001', outsideReference: 'N306262111', description: 'Rent', sourceType: 'JOURNAL_ENTRY', sourceId: 'je-1' }),
      },
    ],
  }),
];
const suggestions = [
  { ...posting({ id: 'g-r1', side: 'IN', amount: '500.00', reference: 'RCPT-0002', description: 'Receipt from Walk-in' }), exact: false, referenceHit: false },
  { ...posting({ id: 'g-r2', side: 'IN', amount: '500.00', reference: 'RCPT-0003', description: 'Receipt from Walk-in' }), exact: false, referenceHit: false },
];
const cleared = [{ id: 'c1', clearedOn: '2026-10-31T00:00:00.000Z', amount: '7500.00', posting: posting({ id: 'g-old', side: 'IN', amount: '7500.00', postingDate: '2026-10-28T00:00:00.000Z', reference: 'RCPT-0001' }) }];

vi.mock('@/hooks/accounting/use-banking', async (importOriginal) => ({
  describeRules: (await importOriginal<typeof import('@/hooks/accounting/use-banking')>()).describeRules,
  useBankAccounts: () => ({ data: [account], isLoading: false }),
  useReconciliationStatement: (...args: unknown[]) => {
    statementHook(...args);
    return { data: statement };
  },
  useReconciliationLines: (_id: string, status?: string) => ({ data: status === 'RECONCILED' ? reconciled : status === 'UNRECONCILED' ? toReconcile : status ? [] : [...toReconcile, ...reconciled], isLoading: false }),
  useLineSuggestions: (id: string | null) => ({ data: id === 'l-cash' ? suggestions : [], isLoading: false }),
  useClearedPostings: () => ({ data: cleared }),
  useAutoMatch: () => ({ mutate: mutates.autoMatch, isPending: false }),
  useMatchLine: () => ({ mutate: mutates.match, isPending: false }),
  useUnmatchLine: () => ({ mutate: mutates.unmatch, isPending: false }),
  useIgnoreLine: () => ({ mutate: mutates.ignore, isPending: false }),
  useRecordLineJournal: () => ({ mutate: mutates.record, isPending: false }),
  useClearPostings: () => ({ mutate: mutates.clear, isPending: false }),
  useUnclearPostings: () => ({ mutate: mutates.unclear, isPending: false }),
}));
vi.mock('@/hooks/accounting/use-accounting-status', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/accounting/use-accounting-status')>()),
  useAccountingStatus: () => ({ data: { journalApprovalThreshold: null } }),
  useGlAccounts: () => ({
    data: [
      { id: 'gl-1121', code: '1121', name: 'Bank', rootType: 'ASSET', accountType: 'BANK', isGroup: false, isFrozen: false, isActive: true },
      { id: 'gl-5200', code: '5200', name: 'Indirect Expenses', rootType: 'EXPENSE', accountType: null, isGroup: true, isFrozen: false, isActive: true },
      { id: 'gl-5212', code: '5212', name: 'Bank Charges', rootType: 'EXPENSE', accountType: null, isGroup: false, isFrozen: false, isActive: true },
      { id: 'gl-2400', code: '2400', name: 'Unsecured Loans', rootType: 'LIABILITY', accountType: null, isGroup: false, isFrozen: false, isActive: true },
    ],
  }),
}));
vi.mock('@/hooks/accounting/use-journal-entries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/accounting/use-journal-entries')>()),
  useJournalApprovers: () => ({ data: [] }),
}));
vi.mock('@/hooks/use-shops', () => ({ useShops: () => ({ data: [{ id: 's-1', shopName: 'MG Road' }] }) }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u-1' } }) }));
vi.mock('@/lib/permissions', () => ({ hasPermission: (_user: unknown, permission: string) => (permission === 'accounting:bank' ? perms.bank : true) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const lineRow = (id: string) => screen.getByTestId(`line-${id}`);

describe('BankReconciliationPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    perms.bank = true;
  });

  it('shows the reconciliation statement explaining the difference, on a chosen date, and matches automatically', () => {
    render();
    const summary = screen.getByTestId('reconciliation-statement');
    expect(summary).toHaveTextContent('Balance in the books10,440.50');
    expect(summary).toHaveTextContent('Less deposits the bank had not cleared (1)-2,000.00');
    expect(summary).toHaveTextContent('Add payments the bank had not cleared (1)5,000.00');
    expect(summary).toHaveTextContent('Balance the bank should show13,440.50');
    expect(summary).toHaveTextContent('Balance on the statement (15 Nov 2026)13,752.50');
    expect(summary).toHaveTextContent('Difference312.00');
    expect(summary).toHaveTextContent('On the statement, not yet in the books (1)300.00');
    expect(summary).toHaveTextContent('Lines set aside (1)12.00');
    expect(summary).toHaveTextContent('Unexplained0.00');
    expect(summary).toHaveTextContent('The whole difference is accounted for');
    expect(summary).toHaveTextContent('000777');
    expect(statementHook).toHaveBeenCalledWith('b-hdfc', undefined);

    fireEvent.change(screen.getByLabelText('Statement on'), { target: { value: '2026-11-10' } });
    expect(statementHook).toHaveBeenCalledWith('b-hdfc', '2026-11-10');

    mutates.autoMatch.mockImplementation((_input, { onSuccess }) => onSuccess({ matched: 1, rules: { journals: 2, ignored: 1, needsApproval: 0, skipped: 1, failed: 0 } }));
    fireEvent.click(screen.getByRole('button', { name: 'Match automatically' }));
    expect(mutates.autoMatch).toHaveBeenCalledWith({ accountId: 'b-hdfc' }, expect.anything());
    expect(toast.success).toHaveBeenCalledWith('1 line matched; 2 recorded as journals by rules; 1 set aside by rules; 1 left for you (the books may already hold it)');
  });

  it('matches a line to several postings that come to what is left of it', () => {
    render();
    expect(screen.getByTestId('reconciliation-lines')).toHaveTextContent('BANK CHARGES');
    fireEvent.click(within(lineRow('l-cash')).getByRole('button', { name: 'Match' }));
    const panel = screen.getByTestId('line-panel');
    expect(within(panel).getByTestId('line-suggestions')).toHaveTextContent('RCPT-0002');
    expect(within(panel).getByTestId('match-total')).toHaveTextContent('1,000.00 left to match');
    fireEvent.click(within(panel).getByLabelText('Match Customer receipt RCPT-0002 of 500.00'));
    fireEvent.click(within(panel).getByLabelText('Match Customer receipt RCPT-0003 of 500.00'));
    expect(within(panel).getByTestId('match-total')).toHaveTextContent('1,000.00 chosen of 1,000.00 left');
    fireEvent.click(within(panel).getByRole('button', { name: 'Match 2 postings' }));
    expect(mutates.match).toHaveBeenCalledWith({ lineId: 'l-cash', glEntryIds: ['g-r1', 'g-r2'] }, expect.anything());
  });

  it('records a bank-only line as a journal (an expense needs its shop), or sets the line aside', () => {
    render();
    fireEvent.click(within(lineRow('l-charges')).getByRole('button', { name: 'Match' }));
    const panel = screen.getByTestId('line-panel');
    expect(panel).toHaveTextContent('No payment in the books of up to 59.00 around this date');
    const form = within(panel).getByTestId('record-journal');
    const accountSelect = within(form).getByLabelText('Journal account');
    // Neither the bank's own ledger nor group accounts are offered.
    fireEvent.keyDown(accountSelect, { key: 'Enter' });
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Choose an account…', '2400 Unsecured Loans', '5212 Bank Charges']);
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });
    choose(accountSelect, '5212 Bank Charges');
    const record = within(form).getByRole('button', { name: 'Record and match' });
    expect(record).toBeDisabled();
    choose(within(form).getByLabelText('Journal shop'), 'MG Road');
    expect(record).toBeEnabled();
    fireEvent.click(record);
    expect(mutates.record).toHaveBeenCalledWith({ lineId: 'l-charges', accountId: 'gl-5212', shopId: 's-1', remarks: undefined, approverId: undefined }, expect.anything());

    fireEvent.click(within(panel).getByRole('button', { name: 'Set aside' }));
    expect(mutates.ignore).toHaveBeenCalledWith({ lineId: 'l-charges', ignored: true }, expect.anything());
  });

  it('shows reconciled lines with what they matched, and unmatches one', () => {
    render();
    fireEvent.click(screen.getByRole('button', { name: 'Reconciled' }));
    const row = lineRow('l-neft');
    expect(row).toHaveTextContent('NEFT DR-SUPPLIER LTD');
    expect(row).toHaveTextContent('1 posting, matched automatically');
    expect(row).toHaveTextContent('by the rule “Supplier NEFT”');
    fireEvent.click(within(row).getByRole('button', { name: 'Details' }));
    const matches = screen.getByTestId('line-matches');
    expect(matches).toHaveTextContent('Journal JV-2026-27-00001');
    expect(matches).toHaveTextContent('N306262111');
    expect(within(matches).getByRole('link', { name: 'JV-2026-27-00001' })).toHaveAttribute('href', '/accounting/journals/je-1');
    fireEvent.click(screen.getByRole('button', { name: 'Unmatch' }));
    expect(mutates.unmatch).toHaveBeenCalledWith({ lineId: 'l-neft' }, expect.anything());
  });

  it('clears postings by hand on a date no earlier than theirs, and takes one back', () => {
    render();
    const section = screen.getByTestId('clear-by-hand');
    fireEvent.click(within(section).getByLabelText('Clear Customer receipt RCPT-0004 of 2,000.00'));
    fireEvent.change(within(section).getByLabelText('Cleared on'), { target: { value: '2026-11-09' } });
    const mark = within(section).getByRole('button', { name: 'Mark cleared' });
    expect(mark).toBeDisabled();
    expect(section).toHaveTextContent('A posting cannot clear before its date (10 Nov 2026).');
    fireEvent.change(within(section).getByLabelText('Cleared on'), { target: { value: '2026-11-11' } });
    fireEvent.click(mark);
    expect(mutates.clear).toHaveBeenCalledWith({ accountId: 'b-hdfc', glEntryIds: ['g-dep'], clearedOn: '2026-11-11' }, expect.anything());

    fireEvent.click(within(section).getByLabelText('Choose all'));
    expect(within(section).getByRole('button', { name: 'Mark 2 cleared' })).toBeInTheDocument();

    const done = within(section).getByTestId('cleared-by-hand');
    expect(done).toHaveTextContent('31 Oct 2026');
    fireEvent.click(within(done).getByRole('button', { name: 'Take back' }));
    expect(mutates.unclear).toHaveBeenCalledWith({ accountId: 'b-hdfc', glEntryIds: ['g-old'] }, expect.anything());
  });

  it('is read-only without the banking permission', () => {
    perms.bank = false;
    render();
    expect(screen.queryByRole('button', { name: 'Match automatically' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('clear-by-hand')).not.toBeInTheDocument();
    fireEvent.click(within(lineRow('l-charges')).getByRole('button', { name: 'Details' }));
    const panel = screen.getByTestId('line-panel');
    expect(panel).toHaveTextContent('Nothing is matched to this line yet.');
    expect(within(panel).queryByTestId('record-journal')).not.toBeInTheDocument();
  });

  it('opens a statement line when its row is clicked', () => {
    render();
    expect(screen.queryByTestId('line-panel')).not.toBeInTheDocument();
    fireEvent.click(within(lineRow('l-cash')).getByText('CASH DEPOSIT'));
    expect(within(screen.getByTestId('line-panel')).getByTestId('line-suggestions')).toHaveTextContent('RCPT-0002');
  });
});
