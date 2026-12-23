import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render as rtlRender, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { choose } from '@/test/choose';
import { BankRulesPage } from './BankRulesPage';

const render = () =>
  rtlRender(
    <MemoryRouter>
      <BankRulesPage />
    </MemoryRouter>,
  );

const mutates = { create: vi.fn(), update: vi.fn(), remove: vi.fn(), preview: vi.fn() };
const accounts = [
  { id: 'b-hdfc', glAccountId: 'gl-1121', shopId: null, bankName: 'HDFC Bank', accountNumber: '50200012345678', isDefault: true, isActive: true, glAccount: { id: 'gl-1121', code: '1121', name: 'Bank' } },
];
const rules = [
  {
    id: 'r-charges',
    name: 'Bank charges',
    bankAccountId: null,
    bankAccount: null,
    priority: 100,
    isActive: true,
    side: 'OUT',
    matchText: 'CHRG, CHARGES',
    amountMin: null,
    amountMax: '1000.00',
    action: 'JOURNAL',
    accountId: 'gl-5212',
    account: { id: 'gl-5212', code: '5212', name: 'Bank Charges' },
    shopId: 's-1',
    shop: { id: 's-1', shopName: 'MG Road' },
    remarks: null,
    timesApplied: 3,
    lastAppliedAt: '2026-11-15T10:00:00.000Z',
    createdAt: '2026-11-01T00:00:00.000Z',
  },
  {
    id: 'r-dup',
    name: 'Duplicates',
    bankAccountId: 'b-hdfc',
    bankAccount: { id: 'b-hdfc', bankName: 'HDFC Bank', accountNumber: '50200012345678' },
    priority: 10,
    isActive: false,
    side: 'ANY',
    matchText: 'REV-DUP',
    amountMin: null,
    amountMax: null,
    action: 'IGNORE',
    accountId: null,
    account: null,
    shopId: null,
    shop: null,
    remarks: null,
    timesApplied: 0,
    lastAppliedAt: null,
    createdAt: '2026-11-02T00:00:00.000Z',
  },
];

vi.mock('@/hooks/accounting/use-banking', () => ({
  useBankRules: () => ({ data: rules, isLoading: false }),
  useBankAccounts: () => ({ data: accounts }),
  useCreateBankRule: () => ({ mutate: mutates.create, isPending: false }),
  useUpdateBankRule: () => ({ mutate: mutates.update, isPending: false }),
  useDeleteBankRule: () => ({ mutateAsync: async (...args: unknown[]) => mutates.remove(...args), isPending: false }),
  usePreviewBankRule: () => ({ mutate: mutates.preview, isPending: false }),
}));
vi.mock('@/hooks/accounting/use-accounting-status', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/accounting/use-accounting-status')>()),
  useGlAccounts: () => ({
    data: [
      { id: 'gl-1121', code: '1121', name: 'Bank', rootType: 'ASSET', accountType: 'BANK', isGroup: false, isFrozen: false, isActive: true },
      { id: 'gl-1310', code: '1310', name: 'Debtors', rootType: 'ASSET', accountType: 'RECEIVABLE', isGroup: false, isFrozen: false, isActive: true },
      { id: 'gl-4201', code: '4201', name: 'Interest Income', rootType: 'INCOME', accountType: 'INCOME_ACCOUNT', isGroup: false, isFrozen: false, isActive: true },
      { id: 'gl-5212', code: '5212', name: 'Bank Charges', rootType: 'EXPENSE', accountType: 'EXPENSE_ACCOUNT', isGroup: false, isFrozen: false, isActive: true },
    ],
  }),
}));
vi.mock('@/hooks/use-shops', () => ({ useShops: () => ({ data: [{ id: 's-1', shopName: 'MG Road' }] }) }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u-1' } }) }));
vi.mock('@/lib/permissions', () => ({ hasPermission: () => true }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

describe('BankRulesPage', () => {
  beforeEach(() => vi.clearAllMocks());

  it('lists the rules in order with what they look for and do, switches one off and deletes one', async () => {
    render();
    const charges = screen.getByTestId('rule-r-charges');
    expect(charges).toHaveTextContent('Every bank account');
    expect(charges).toHaveTextContent('Money out with “CHRG” or “CHARGES”, up to 1,000.00');
    expect(charges).toHaveTextContent('Journal to 5212 Bank Charges');
    expect(charges).toHaveTextContent('MG Road');
    expect(charges).toHaveTextContent('last 15 Nov 2026');
    expect(screen.getByTestId('rule-r-dup')).toHaveTextContent('Set aside');
    fireEvent.click(within(charges).getByLabelText('Bank charges is on'));
    expect(mutates.update).toHaveBeenCalledWith({ id: 'r-charges', isActive: false }, expect.anything());
    fireEvent.click(within(screen.getByTestId('rule-r-dup')).getByRole('button', { name: 'Delete' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete rule' }));
    await waitFor(() => expect(mutates.remove).toHaveBeenCalledWith({ id: 'r-dup' }));
  });

  it('adds a journal rule (an income account needs its shop), after checking it against the lines', () => {
    mutates.preview.mockImplementation((_input, { onSuccess }) =>
      onSuccess({ count: 1, lines: [{ id: 't1', bankAccountId: 'b-hdfc', txnDate: '2026-11-15T00:00:00.000Z', description: 'INT.PD 01-10 TO 31-10', reference: null, side: 'IN', amount: '12.00' }] }),
    );
    render();
    const form = screen.getByTestId('rule-form');
    fireEvent.change(within(form).getByLabelText('Rule name'), { target: { value: 'Interest' } });
    choose(within(form).getByLabelText('Rule bank account'), /HDFC Bank/);
    choose(within(form).getByLabelText('Rule money'), 'Money in');
    fireEvent.change(within(form).getByLabelText('Rule words'), { target: { value: 'INT.PD, interest' } });
    const accountSelect = within(form).getByLabelText('Rule account');
    // Neither the bank's own ledger nor receivable and payable accounts are offered.
    fireEvent.keyDown(accountSelect, { key: 'Enter' });
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Choose an account…', '4201 Interest Income', '5212 Bank Charges']);
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });
    choose(accountSelect, '4201 Interest Income');
    const add = within(form).getByRole('button', { name: 'Add rule' });
    expect(add).toBeDisabled();
    expect(form).toHaveTextContent('4201 Interest Income needs a shop.');
    choose(within(form).getByLabelText('Rule shop'), 'MG Road');

    fireEvent.click(within(form).getByRole('button', { name: 'Check against lines to reconcile' }));
    expect(mutates.preview).toHaveBeenCalledWith({ bankAccountId: 'b-hdfc', side: 'IN', matchText: 'INT.PD, interest', amountMin: null, amountMax: null }, expect.anything());
    expect(screen.getByTestId('rule-preview')).toHaveTextContent('It fits 1 line still to reconcile:');
    expect(screen.getByTestId('rule-preview')).toHaveTextContent('INT.PD 01-10 TO 31-10');

    fireEvent.click(add);
    expect(mutates.create).toHaveBeenCalledWith(
      { name: 'Interest', bankAccountId: 'b-hdfc', side: 'IN', matchText: 'INT.PD, interest', amountMin: null, amountMax: null, action: 'JOURNAL', accountId: 'gl-4201', shopId: 's-1', remarks: null, priority: 100 },
      expect.anything(),
    );
  });

  it('edits a rule into one that sets lines aside', () => {
    render();
    fireEvent.click(within(screen.getByTestId('rule-r-charges')).getByRole('button', { name: 'Edit' }));
    const form = screen.getByTestId('rule-form');
    expect(form).toHaveTextContent('Edit “Bank charges”');
    expect(within(form).getByLabelText('Rule amount up to')).toHaveValue(1000);
    choose(within(form).getByLabelText('Rule action'), 'Set the line aside');
    expect(within(form).queryByLabelText('Rule account')).not.toBeInTheDocument();
    fireEvent.click(within(form).getByRole('button', { name: 'Save rule' }));
    expect(mutates.update).toHaveBeenCalledWith(
      { id: 'r-charges', name: 'Bank charges', bankAccountId: null, side: 'OUT', matchText: 'CHRG, CHARGES', amountMin: null, amountMax: 1000, action: 'IGNORE', accountId: null, shopId: null, remarks: null, priority: 100 },
      expect.anything(),
    );
  });
});
