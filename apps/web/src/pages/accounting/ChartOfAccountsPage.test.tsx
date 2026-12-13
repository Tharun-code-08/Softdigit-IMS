import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render as rtlRender, screen, within } from '@testing-library/react';
import { choose } from '@/test/choose';
import { MemoryRouter } from 'react-router-dom';
import { describeReferences, type MergePreview, type MergeRecord } from '@/hooks/accounting/use-account-merge';
import type { GlAccount } from '@/hooks/accounting/use-accounting-status';
import { ChartOfAccountsPage } from './ChartOfAccountsPage';

const render = () =>
  rtlRender(
    <MemoryRouter>
      <ChartOfAccountsPage />
    </MemoryRouter>,
  );

const mergeMutate = vi.fn();
const createMutate = vi.fn();
const updateMutate = vi.fn();
const previewFor = vi.fn();
const perms = { close: true };
let preview: MergePreview | undefined;
let history: MergeRecord[] = [];

const account = (over: Partial<GlAccount>): GlAccount => ({ id: 'x', code: '0', name: 'x', parentId: 'g-exp', rootType: 'EXPENSE', accountType: 'EXPENSE_ACCOUNT', isGroup: false, isFrozen: false, isActive: true, templateKey: null, mergedIntoId: null, ...over });
const accounts: GlAccount[] = [
  account({ id: 'g-exp', code: '5200', name: 'Indirect Expenses', parentId: null, isGroup: true, accountType: null }),
  account({ id: 'a-rent', code: '5202', name: 'Office Rent', templateKey: 'office_rent' }),
  account({ id: 'a-old', code: '5240', name: 'Courier charges' }),
  account({ id: 'a-new', code: '5241', name: 'Courier and postage' }),
  account({ id: 'a-gone', code: '5242', name: 'Postage', isFrozen: true, isActive: false, mergedIntoId: 'a-new' }),
  account({ id: 'a-charge', code: '5120', name: 'Freight Inward', accountType: 'CHARGEABLE' }),
];
const refs = { assetCategories: 1, bankRules: 2, budgetLines: 1, deferredSchedules: 0, invoiceDiscountings: 0, modesOfPayment: 0, recurringJournalLines: 0, taxTemplateLines: 0, tdsSections: 0, statementRows: 1 };

vi.mock('@/hooks/accounting/use-accounting-status', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/accounting/use-accounting-status')>()),
  useGlAccounts: () => ({ data: accounts, isLoading: false, isError: false }),
  useCreateGlAccount: () => ({ mutate: createMutate, isPending: false }),
  useUpdateGlAccount: () => ({ mutate: updateMutate, isPending: false }),
}));
vi.mock('@/hooks/accounting/use-account-merge', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/accounting/use-account-merge')>()),
  useMergePreview: (source: string | null, target: string | null) => {
    previewFor(source, target);
    return { data: target ? preview : undefined, isFetching: false, isError: false };
  },
  useMergeHistory: () => ({ data: history }),
  useMergeAccounts: () => ({ mutate: mergeMutate, isPending: false }),
}));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u-1' } }) }));
vi.mock('@/lib/permissions', () => ({ hasPermission: () => perms.close }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

describe('ChartOfAccountsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    perms.close = true;
    preview = { source: { id: 'a-old', code: '5240', name: 'Courier charges' }, target: { id: 'a-new', code: '5241', name: 'Courier and postage' }, mergeDate: '2026-11-16', balance: '1350.00', dimensions: 2, references: refs, blockers: [], canMerge: true };
    history = [];
  });

  it('marks a merged account, and offers a merge only on accounts that can be merged', () => {
    render();
    const rows = within(screen.getByTestId('chart-table')).getAllByRole('row').slice(1);
    const row = (code: string) => rows.find((r) => r.textContent?.includes(code))!;
    expect(row('5242')).toHaveTextContent('PostageMerged into 5241');
    // A merged account is closed: neither edited nor merged again.
    expect(within(row('5242')).queryByRole('button')).not.toBeInTheDocument();
    // Groups and the accounts the books post to by themselves are edited, not merged.
    expect(within(row('5200')).getAllByRole('button').map((b) => b.textContent)).toEqual(['Edit']);
    expect(within(row('5202')).getAllByRole('button').map((b) => b.textContent)).toEqual(['Edit']);
    expect(within(row('5240')).getByRole('button', { name: 'Merge 5240 into another account' })).toBeInTheDocument();
  });

  it('previews a merge into an account of the same kind, and merges with a reason', () => {
    render();
    fireEvent.click(screen.getByRole('button', { name: 'Merge 5240 into another account' }));
    const panel = screen.getByTestId('merge-panel');
    // Only active, unmerged accounts of the same root and type are offered.
    const into = within(panel).getByLabelText('Merge into');
    fireEvent.keyDown(into, { key: 'Enter' });
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Choose…', '5202 Office Rent', '5241 Courier and postage']);
    fireEvent.click(screen.getByRole('option', { name: '5241 Courier and postage' }));
    expect(previewFor).toHaveBeenLastCalledWith('a-old', 'a-new');
    const shown = within(panel).getByTestId('merge-preview');
    expect(shown).toHaveTextContent('Balance to move on 16 Nov 2026: 1,350.00 (2 shop and cost center parts).');
    expect(shown).toHaveTextContent('Pointed at 5241: 1 asset categories, 2 bank rules, 1 budget lines, 1 custom statement rows.');
    const button = within(panel).getByRole('button', { name: 'Merge for good' });
    expect(button).toBeDisabled();
    fireEvent.change(within(panel).getByLabelText('Why they are merged'), { target: { value: 'Two courier accounts kept by mistake' } });
    fireEvent.click(button);
    expect(mergeMutate).toHaveBeenCalledWith({ sourceAccountId: 'a-old', targetAccountId: 'a-new', reason: 'Two courier accounts kept by mistake' }, expect.anything());
  });

  it('shows what stands in the way instead of the merge button', () => {
    preview = { ...preview!, canMerge: false, blockers: ['journals not yet posted use it (JV-2026-27-00004): post, change or delete them first'] };
    render();
    fireEvent.click(screen.getByRole('button', { name: 'Merge 5240 into another account' }));
    choose(within(screen.getByTestId('merge-panel')).getByLabelText('Merge into'), '5241 Courier and postage');
    expect(screen.getByTestId('merge-blockers')).toHaveTextContent('journals not yet posted use it (JV-2026-27-00004)');
    expect(screen.queryByRole('button', { name: 'Merge for good' })).not.toBeInTheDocument();
  });

  it('lists the merges made, and offers none without accounting:close', () => {
    history = [{ id: 'm-1', source: { code: '5242', name: 'Postage' }, target: { code: '5241', name: 'Courier and postage' }, mergeDate: '2026-11-16', moved: { balance: '420.00', references: refs }, reason: 'One postage account', at: '2026-11-16T10:00:00.000Z' }];
    perms.close = false;
    render();
    expect(screen.getByTestId('merge-history')).toHaveTextContent('16 Nov 20265242 Postage into 5241 Courier and postage420.00One postage account');
    expect(screen.queryByRole('button', { name: /Merge .* into another account/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New account' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit 5240' })).not.toBeInTheDocument();
  });

  it('adds an account under a group, with the next code and the usual type', () => {
    render();
    fireEvent.click(screen.getByRole('button', { name: 'New account' }));
    const form = screen.getByTestId('new-account');
    // Only groups are offered as the parent.
    fireEvent.keyDown(within(form).getByLabelText('Group'), { key: 'Enter' });
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Choose…', '5200 Indirect Expenses']);
    fireEvent.click(screen.getByRole('option', { name: '5200 Indirect Expenses' }));
    expect(within(form).getByLabelText('Account code')).toHaveValue('5243');
    expect(within(form).getByLabelText('Account type')).toHaveTextContent('Expense account');
    fireEvent.change(within(form).getByLabelText('Account name'), { target: { value: 'Courier charges' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Add account' }));
    expect(createMutate).toHaveBeenCalledWith({ parentId: 'g-exp', code: '5243', name: 'Courier charges', accountType: 'EXPENSE_ACCOUNT' }, expect.anything());
  });

  it('renames and freezes an account, sending only what changed', () => {
    render();
    fireEvent.click(screen.getByRole('button', { name: 'Edit 5240' }));
    const form = screen.getByTestId('edit-account');
    const save = within(form).getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    fireEvent.change(within(form).getByLabelText('Account name'), { target: { value: 'Courier' } });
    fireEvent.click(within(form).getByRole('checkbox', { name: 'Frozen' }));
    fireEvent.click(save);
    expect(updateMutate).toHaveBeenCalledWith({ id: 'a-old', name: 'Courier', isFrozen: true }, expect.anything());
  });

  it('says what a merge repoints in words', () => {
    expect(describeReferences({ ...refs, bankRules: 0, assetCategories: 0, budgetLines: 0, statementRows: 0 })).toBe('nothing');
    expect(describeReferences({ ...refs, assetCategories: 0, budgetLines: 0, statementRows: 0, taxTemplateLines: 3 })).toBe('2 bank rules, 3 tax template lines');
  });
});
