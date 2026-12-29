import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render as rtlRender, screen, waitFor, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { choose } from '@/test/choose';
import { BankAccountsPage } from './BankAccountsPage';

const render = (ui: ReactElement) => rtlRender(<MemoryRouter>{ui}</MemoryRouter>);

const mutates = { create: vi.fn(), update: vi.fn(), preview: vi.fn(), importStatement: vi.fn(), undo: vi.fn() };
const accounts = [
  {
    id: 'b-hdfc',
    glAccountId: 'gl-1121',
    shopId: null,
    bankName: 'HDFC Bank',
    branch: 'MG Road',
    accountHolder: 'Welsolved Retail Pvt Ltd',
    accountNumber: '50200012345678',
    ifsc: 'HDFC0001234',
    swift: null,
    kind: 'CURRENT',
    isDefault: true,
    isActive: true,
    glAccount: { id: 'gl-1121', code: '1121', name: 'Bank' },
    shop: null,
    bookBalance: '50000.00',
    statement: { lastDate: '2026-11-04T00:00:00.000Z', lastBalance: '23440.50', transactions: 4, unreconciled: 4 },
  },
  {
    id: 'b-icici',
    glAccountId: 'gl-1122',
    shopId: null,
    bankName: 'ICICI Bank',
    branch: null,
    accountHolder: null,
    accountNumber: '000401234567',
    ifsc: 'ICIC0000004',
    swift: null,
    kind: 'SAVINGS',
    isDefault: false,
    isActive: true,
    glAccount: { id: 'gl-1122', code: '1122', name: 'ICICI Bank 4567' },
    shop: null,
    bookBalance: '0.00',
    statement: { lastDate: null, lastBalance: null, transactions: 0, unreconciled: 0 },
  },
];
const preview = {
  fileName: 'hdfc-nov.csv',
  format: 'csv',
  sheets: ['CSV'],
  sheet: 'CSV',
  headerRow: 3,
  headers: ['Date', 'Narration', 'Chq./Ref.No.', 'Value Dt', 'Withdrawal Amt.', 'Deposit Amt.', 'Closing Balance'],
  sample: [['01/11/26', 'UPI-ACME TRADERS', '0000412345678901', '01/11/26', '', '25,000.00', '35,000.00']],
  rowCount: 8,
  suggestedMapping: { date: 0, description: 1, reference: 2, valueDate: 3, withdrawal: 4, deposit: 5, balance: 6 },
  dateOrder: 'DMY',
  trial: { transactions: 3, skipped: 3, problems: [], from: '2026-11-01', to: '2026-11-03' },
};

vi.mock('@/hooks/accounting/use-banking', async () => {
  const actual = await vi.importActual<typeof import('@/hooks/accounting/use-banking')>('@/hooks/accounting/use-banking');
  return {
    BANK_ACCOUNT_KINDS: actual.BANK_ACCOUNT_KINDS,
    STATEMENT_FIELDS: actual.STATEMENT_FIELDS,
    describeRules: actual.describeRules,
    useBankAccounts: () => ({ data: accounts, isLoading: false }),
    useBankTransactions: () => ({
      data: { rows: [{ id: 't1', txnDate: '2026-11-01T00:00:00.000Z', valueDate: null, description: 'UPI-ACME TRADERS PAYMENT FOR INV-00012', reference: '0000412345678901', deposit: '25000', withdrawal: '0', balance: '35000', status: 'UNRECONCILED' }], totals: { count: 1, deposits: '25000.00', withdrawals: '0.00' } },
    }),
    useStatementImports: () => ({
      data: [{ id: 'i1', fileName: 'hdfc-nov.csv', format: 'csv', fromDate: '2026-11-01T00:00:00.000Z', toDate: '2026-11-03T00:00:00.000Z', rowCount: 3, importedCount: 3, duplicateCount: 0, skippedCount: 3, closingBalance: '23499.5', createdAt: '2026-11-15T10:00:00.000Z' }],
    }),
    useCreateBankAccount: () => ({ mutate: mutates.create, isPending: false }),
    useUpdateBankAccount: () => ({ mutate: mutates.update, isPending: false }),
    usePreviewStatement: () => ({ mutate: mutates.preview, isPending: false }),
    useImportStatement: () => ({ mutate: mutates.importStatement, isPending: false }),
    useUndoStatementImport: () => ({ mutate: mutates.undo, isPending: false }),
  };
});
vi.mock('@/hooks/accounting/use-accounting-status', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/accounting/use-accounting-status')>()),
  useGlAccounts: () => ({
    data: [
      { id: 'gl-1121', code: '1121', name: 'Bank', accountType: 'BANK', isGroup: false, isActive: true },
      { id: 'gl-1123', code: '1123', name: 'Axis Bank', accountType: 'BANK', isGroup: false, isActive: true },
      { id: 'gl-cash', code: '1110', name: 'Cash', accountType: 'CASH', isGroup: false, isActive: true },
    ],
  }),
}));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u-1' } }) }));
vi.mock('@/lib/permissions', () => ({ hasPermission: () => true }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

describe('BankAccountsPage', () => {
  beforeEach(() => vi.clearAllMocks());

  it('lists bank accounts with their book and statement balances, and adds one for a free bank ledger', () => {
    render(<BankAccountsPage />);
    const table = screen.getByTestId('bank-accounts');
    expect(table).toHaveTextContent('HDFC Bank');
    expect(table).toHaveTextContent('•••• 5678');
    expect(table).toHaveTextContent('50,000.00');
    expect(table).toHaveTextContent('23,440.50');
    fireEvent.click(within(table).getByRole('button', { name: 'Make default' }));
    expect(mutates.update).toHaveBeenCalledWith({ id: 'b-icici', isDefault: true }, expect.anything());

    fireEvent.click(screen.getByRole('button', { name: 'New bank account' }));
    const form = screen.getByTestId('add-bank-account');
    const ledger = within(form).getByLabelText('Ledger');
    // Only bank ledgers without a bank account are offered.
    fireEvent.keyDown(ledger, { key: 'Enter' });
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['A new ledger under Bank Accounts', '1123 Axis Bank']);
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });
    fireEvent.change(within(form).getByLabelText('Bank name'), { target: { value: 'Axis Bank' } });
    fireEvent.change(within(form).getByLabelText('Account number'), { target: { value: '917020012345678' } });
    fireEvent.change(within(form).getByLabelText('IFSC'), { target: { value: 'UTIB0000123' } });
    choose(ledger, '1123 Axis Bank');
    fireEvent.click(within(form).getByRole('button', { name: 'Add bank account' }));
    expect(mutates.create).toHaveBeenCalledWith({ bankName: 'Axis Bank', accountNumber: '917020012345678', ifsc: 'UTIB0000123', branch: undefined, accountHolder: undefined, kind: 'CURRENT', glAccountId: 'gl-1123' }, expect.anything());
  });

  it('previews a statement with the suggested columns and imports it with the columns chosen', () => {
    mutates.preview.mockImplementation((_input, { onSuccess }) => onSuccess(preview));
    render(<BankAccountsPage />);
    const file = new File(['Date,Narration'], 'hdfc-nov.csv', { type: 'text/csv' });
    fireEvent.change(screen.getByLabelText('Statement file'), { target: { files: [file] } });
    expect(mutates.preview).toHaveBeenCalledWith({ accountId: 'b-hdfc', file }, expect.anything());
    expect(screen.getByTestId('statement-preview')).toHaveTextContent('With the suggested columns: 3 transactions, 3 rows skipped.');
    expect(screen.getByLabelText('Column for Deposit (money in)')).toHaveTextContent('Deposit Amt.');
    expect(screen.getByTestId('statement-sample')).toHaveTextContent('UPI-ACME TRADERS');
    // Read the value date as nothing, then import.
    choose(screen.getByLabelText('Column for Value date'), '—');
    fireEvent.click(screen.getByRole('button', { name: 'Import statement' }));
    expect(mutates.importStatement).toHaveBeenCalledWith(
      { accountId: 'b-hdfc', file, sheet: 'CSV', headerRow: 3, mapping: { date: 0, description: 1, reference: 2, withdrawal: 4, deposit: 5, balance: 6 }, dateOrder: 'DMY' },
      expect.anything(),
    );
  });

  it('shows the imports, undoes one, and lists the transactions', async () => {
    render(<BankAccountsPage />);
    const imports = screen.getByTestId('statement-imports');
    expect(imports).toHaveTextContent('hdfc-nov.csv');
    fireEvent.click(within(imports).getByRole('button', { name: 'Undo' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Undo import' }));
    await waitFor(() => expect(mutates.undo).toHaveBeenCalledWith({ accountId: 'b-hdfc', importId: 'i1' }, expect.anything()));
    const txns = screen.getByTestId('bank-transactions');
    expect(txns).toHaveTextContent('UPI-ACME TRADERS PAYMENT FOR INV-00012');
    expect(txns).toHaveTextContent('25,000.00');
    expect(txns).toHaveTextContent('Unreconciled');
  });

  it('picks the account whose row is clicked', () => {
    render(<BankAccountsPage />);
    const reconcile = screen.getByRole('link', { name: 'Reconcile' });
    expect(reconcile).toHaveAttribute('href', '/accounting/banking/reconcile?account=b-hdfc');
    fireEvent.click(within(screen.getByTestId('bank-accounts')).getByText('•••• 4567'));
    expect(reconcile).toHaveAttribute('href', '/accounting/banking/reconcile?account=b-icici');
  });
});
