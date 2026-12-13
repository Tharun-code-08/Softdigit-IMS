import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { choose } from '@/test/choose';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { toast } from 'sonner';
import { JournalEntryPage } from './JournalEntryPage';

const saveMutateAsync = vi.fn();
const submitMutateAsync = vi.fn();
const cancelMutate = vi.fn();
const entryResult = vi.fn();
let threshold: string | null = null;
let currentUser: { role: string; permissions: string[] } | null = null;

const accounts = [
  { id: 'a-rent', code: '5202', name: 'Office Rent', parentId: 'g', rootType: 'EXPENSE', accountType: null, isGroup: false, isFrozen: false, isActive: true, templateKey: 'office_rent' },
  { id: 'a-cash', code: '1131', name: 'Cash', parentId: 'g', rootType: 'ASSET', accountType: 'CASH', isGroup: false, isFrozen: false, isActive: true, templateKey: 'cash' },
  { id: 'a-debtors', code: '1141', name: 'Debtors', parentId: 'g', rootType: 'ASSET', accountType: 'RECEIVABLE', isGroup: false, isFrozen: false, isActive: true, templateKey: 'debtors' },
  { id: 'g', code: '1000', name: 'Assets', parentId: null, rootType: 'ASSET', accountType: null, isGroup: true, isFrozen: false, isActive: true, templateKey: null },
];

vi.mock('@/hooks/accounting/use-dimensions', async (importActual) => ({
  ...(await importActual<typeof import('@/hooks/accounting/use-dimensions')>()),
  useDimensions: () => ({ data: [] }),
  useProfitAndLossByDimension: () => ({ data: undefined, isLoading: false, isError: false }),
}));
vi.mock('@/hooks/accounting/use-accounting-status', () => ({
  accountingKeys: { all: ['accounting'] },
  useAccountingStatus: () => ({ data: { journalApprovalThreshold: threshold } }),
  useGlAccounts: () => ({ data: accounts }),
}));
vi.mock('@/hooks/accounting/use-journal-entries', async (importActual) => ({
  ...(await importActual<typeof import('@/hooks/accounting/use-journal-entries')>()),
  useJournalEntry: () => entryResult(),
  useJournalApprovers: (enabled: boolean) => ({ data: enabled ? [{ id: 'u-acct', name: 'Asha', email: 'a@x', role: 'ACCOUNTANT' }] : undefined }),
  useSaveJournalEntry: () => ({ mutateAsync: saveMutateAsync, isPending: false }),
  useSubmitJournalEntry: () => ({ mutateAsync: submitMutateAsync, isPending: false }),
  useDeleteJournalEntry: () => ({ mutate: vi.fn(), isPending: false }),
  useCancelJournalEntry: () => ({ mutate: cancelMutate, isPending: false }),
}));
vi.mock('@/hooks/use-shops', () => ({ useShops: () => ({ data: [{ id: 's1', shopName: 'Main Shop' }] }) }));
vi.mock('@/hooks/use-customers', () => ({ useCustomers: () => ({ data: [{ id: 'c1', customerName: 'Ravi Traders' }] }) }));
vi.mock('@/hooks/use-suppliers', () => ({ useSuppliers: () => ({ data: [] }) }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (select: (s: unknown) => unknown) => select({ user: currentUser }) }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/accounting/journals/new" element={<JournalEntryPage />} />
        <Route path="/accounting/journals/:id" element={<JournalEntryPage />} />
        <Route path="/accounting/journals" element={<p>journal list</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const pick = (label: string, option: string | RegExp) => choose(screen.getByLabelText(label), option);

describe('JournalEntryPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    threshold = null;
    currentUser = { role: 'ACCOUNTANT', permissions: ['accounting:read', 'accounting:post'] };
    entryResult.mockReturnValue({ data: undefined, isLoading: false, isError: false });
  });

  it('refuses a negative amount with a message instead of dropping the minus', () => {
    renderAt('/accounting/journals/new');
    change('Line 1 debit', '-5');
    expect(screen.getByLabelText('Line 1 debit')).toHaveValue('');
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('cannot be negative'), expect.anything());
  });

  it('guides a new entry to balance, then saves and posts it', async () => {
    renderAt('/accounting/journals/new');
    const post = screen.getByRole('button', { name: 'Post' });
    expect(post).toBeDisabled();
    // Nothing is called wrong before anything is typed.
    expect(screen.queryByTestId('journal-problem')).not.toBeInTheDocument();
    // Groups are not offered.
    fireEvent.keyDown(screen.getByLabelText('Line 1 account'), { key: 'Enter' });
    expect(screen.getByRole('option', { name: '5202 · Office Rent' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Assets/ })).not.toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });

    pick('Line 1 account', '5202 · Office Rent');
    change('Line 1 debit', '5000');
    pick('Line 2 account', '1131 · Cash');
    change('Line 2 credit', '4000');
    expect(screen.getByTestId('journal-problem')).toHaveTextContent('Line 1: Office Rent needs a shop.');
    pick('Line 1 shop', 'Main Shop');
    expect(screen.getByTestId('journal-problem')).toHaveTextContent('Debits and credits differ by 1,000.00.');
    expect(screen.getByTestId('journal-difference')).toHaveTextContent('Out of balance by 1,000.00');
    change('Line 2 credit', '5000');
    expect(screen.queryByTestId('journal-problem')).not.toBeInTheDocument();
    expect(screen.getByTestId('journal-total-debit')).toHaveTextContent('5,000.00');

    saveMutateAsync.mockResolvedValue({ id: 'je1', entryNumber: 'JV-2026-27-00001', status: 'DRAFT' });
    submitMutateAsync.mockResolvedValue({ id: 'je1', entryNumber: 'JV-2026-27-00001', status: 'POSTED' });
    fireEvent.click(post);
    expect(await screen.findByText(/Debits 5,000.00 and credits 5,000.00, dated today/)).toBeInTheDocument();
    expect(saveMutateAsync).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Post entry' }));
    await waitFor(() => expect(submitMutateAsync).toHaveBeenCalledWith({ id: 'je1', approverId: undefined }));
    expect(saveMutateAsync).toHaveBeenCalledWith({
      id: undefined,
      input: {
        entryType: 'JOURNAL',
        postingDate: undefined,
        reference: undefined,
        remarks: undefined,
        lines: [
          { accountId: 'a-rent', debit: 5000, credit: 0, shopId: 's1', partyType: undefined, partyId: undefined, remarks: undefined },
          { accountId: 'a-cash', debit: 0, credit: 5000, shopId: undefined, partyType: undefined, partyId: undefined, remarks: undefined },
        ],
      },
    });
  });

  it('asks for the customer on a receivable line and for an approver at the threshold', async () => {
    threshold = '1000.00';
    renderAt('/accounting/journals/new');
    pick('Line 1 account', '1141 · Debtors');
    change('Line 1 debit', '1500');
    pick('Line 1 shop', 'Main Shop');
    pick('Line 2 account', '1131 · Cash');
    change('Line 2 credit', '1500');
    expect(screen.getByTestId('journal-problem')).toHaveTextContent('Line 1: Debtors needs a customer.');
    pick('Line 1 customer', 'Ravi Traders');

    const send = screen.getByRole('button', { name: 'Send for approval' });
    expect(send).toBeDisabled();
    pick('Approver', /Asha/);
    expect(send).toBeEnabled();
    saveMutateAsync.mockResolvedValue({ id: 'je2', entryNumber: 'JV-2026-27-00002', status: 'DRAFT' });
    submitMutateAsync.mockResolvedValue({ id: 'je2', entryNumber: 'JV-2026-27-00002', status: 'PENDING_APPROVAL' });
    fireEvent.click(send);
    await waitFor(() => expect(submitMutateAsync).toHaveBeenCalledWith({ id: 'je2', approverId: 'u-acct' }));
    expect(saveMutateAsync.mock.calls[0][0].input.lines[0]).toMatchObject({ partyType: 'CUSTOMER', partyId: 'c1' });
  });

  it('shows a posted entry read-only and cancels it with a reason', () => {
    entryResult.mockReturnValue({
      isLoading: false,
      isError: false,
      data: {
        id: 'je1',
        entryNumber: 'JV-2026-27-00001',
        entryType: 'JOURNAL',
        postingDate: '2026-04-15T00:00:00.000Z',
        reference: null,
        remarks: 'Shop rent',
        status: 'POSTED',
        totalDebit: '5000',
        totalCredit: '5000',
        items: [
          { id: 'i1', lineNo: 1, accountId: 'a-rent', shopId: 's1', costCenterId: null, partyType: null, partyId: null, debit: '5000', credit: '0', remarks: null },
          { id: 'i2', lineNo: 2, accountId: 'a-cash', shopId: null, costCenterId: null, partyType: null, partyId: null, debit: '0', credit: '5000', remarks: null },
        ],
      },
    });
    renderAt('/accounting/journals/je1');
    expect(screen.getByTestId('journal-status')).toHaveTextContent('Posted');
    expect(screen.getByRole('link', { name: '5202 · Office Rent' })).toHaveAttribute('href', '/accounting/reports/general-ledger?accountId=a-rent');
    expect(screen.queryByRole('button', { name: 'Post' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel entry' }));
    const confirm = screen.getByRole('button', { name: 'Cancel entry' });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Why is it being cancelled?'), { target: { value: 'Paid twice' } });
    fireEvent.click(confirm);
    expect(cancelMutate).toHaveBeenCalledWith({ id: 'je1', reason: 'Paid twice' }, expect.anything());
  });

  it('is view-only without accounting:post', () => {
    currentUser = { role: 'VIEWER', permissions: ['accounting:read'] };
    renderAt('/accounting/journals/new');
    expect(screen.queryByRole('button', { name: 'Post' })).not.toBeInTheDocument();
    expect(screen.getByText('You can view journal entries but not make them.')).toBeInTheDocument();
  });
});
