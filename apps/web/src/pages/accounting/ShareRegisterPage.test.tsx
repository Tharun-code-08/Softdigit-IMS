import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render as rtlRender, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describeEntry, type ShareBalance, type ShareEntry, type Shareholder, type ShareType } from '@/hooks/accounting/use-share-register';
import { ShareRegisterPage } from './ShareRegisterPage';

const render = () =>
  rtlRender(
    <MemoryRouter>
      <ShareRegisterPage />
    </MemoryRouter>,
  );

const mutates = { saveType: vi.fn(), removeType: vi.fn(), saveHolder: vi.fn(), removeHolder: vi.fn(), record: vi.fn(), reverse: vi.fn() };
const queries = { balance: vi.fn(), ledger: vi.fn() };
const perms: Record<string, boolean> = { 'accounting:close': true, 'accounting:report': true };
const books = { status: 'ACTIVE' };
let types: ShareType[] = [];
let holders: Shareholder[] = [];
let entries: ShareEntry[] = [];
let balance: ShareBalance;

const accounts = [
  { id: 'a-bank', code: '1121', name: 'HDFC Bank', parentId: 'g', rootType: 'ASSET', accountType: 'BANK', isGroup: false, isFrozen: false, isActive: true, templateKey: null },
  { id: 'a-cash', code: '1131', name: 'Cash', parentId: 'g', rootType: 'ASSET', accountType: 'CASH', isGroup: false, isFrozen: false, isActive: true, templateKey: 'cash' },
  { id: 'a-capital', code: '3001', name: 'Share Capital', parentId: 'g', rootType: 'EQUITY', accountType: 'EQUITY', isGroup: false, isFrozen: false, isActive: true, templateKey: 'share_capital' },
  { id: 'a-reserves', code: '3003', name: 'Reserves and Surplus', parentId: 'g', rootType: 'EQUITY', accountType: 'EQUITY', isGroup: false, isFrozen: false, isActive: true, templateKey: 'reserves_surplus' },
  { id: 'a-sales', code: '4101', name: 'Sales', parentId: 'g', rootType: 'INCOME', accountType: 'INCOME_ACCOUNT', isGroup: false, isFrozen: false, isActive: true, templateKey: 'sales' },
];

vi.mock('@/hooks/accounting/use-accounting-status', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/accounting/use-accounting-status')>()),
  useAccountingStatus: () => ({ data: { books: books.status } }),
  useGlAccounts: () => ({ data: accounts }),
}));
vi.mock('@/hooks/accounting/use-share-register', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/accounting/use-share-register')>()),
  useShareTypes: () => ({ data: types, isError: false }),
  useShareholders: () => ({ data: holders }),
  useShareLedger: (filters: unknown) => {
    queries.ledger(filters);
    return { data: entries, isLoading: false };
  },
  useShareBalance: (asOf?: string) => {
    queries.balance(asOf);
    return { data: balance, isLoading: false };
  },
  useSaveShareType: () => ({ mutate: mutates.saveType, isPending: false }),
  useDeleteShareType: () => ({ mutate: mutates.removeType, isPending: false }),
  useSaveShareholder: () => ({ mutate: mutates.saveHolder, isPending: false }),
  useDeleteShareholder: () => ({ mutate: mutates.removeHolder, isPending: false }),
  useRecordShareEntry: () => ({ mutate: mutates.record, isPending: false }),
  useReverseShareEntry: () => ({ mutate: mutates.reverse, isPending: false }),
}));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u-1' } }) }));
vi.mock('@/lib/permissions', () => ({ hasPermission: (_user: unknown, permission: string) => perms[permission] ?? false }));
vi.mock('@/lib/local-date', () => ({ localDateString: () => '2026-11-16' }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const equity: ShareType = { id: 't-eq', name: 'Equity shares', shareClass: 'EQUITY', faceValue: '10.00', authorisedShares: 10000, isActive: true, issued: 9000, unissued: 1000, paidUp: '90000.00', holders: 2, inUse: true };
const holder = (over: Partial<Shareholder>): Shareholder => ({ id: 'h-asha', folioNumber: 'F-0001', name: 'Asha Raman', kind: 'INDIVIDUAL', pan: 'ABCPR1234K', email: 'asha@example.com', phone: null, address: null, remarks: null, isActive: true, holdings: [{ shareTypeId: 't-eq', shareType: 'Equity shares', shares: 6000 }], inRegister: true, ...over });
const ref = (h: Shareholder) => ({ id: h.id, folioNumber: h.folioNumber, name: h.name });
const entry = (over: Partial<ShareEntry>): ShareEntry => ({
  id: 'e-1',
  entryNumber: 1,
  kind: 'ISSUE',
  date: '2026-10-17',
  shareType: { id: 't-eq', name: 'Equity shares' },
  from: null,
  to: ref(holder({})),
  shares: 6000,
  pricePerShare: '10',
  amount: '60000.00',
  certificateNumber: 'SC-1',
  distinctiveFrom: 1,
  distinctiveTo: 6000,
  remarks: null,
  reverses: null,
  reversedBy: null,
  posted: true,
  at: '2026-10-17T06:00:00.000Z',
  ...over,
});

describe('ShareRegisterPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    perms['accounting:close'] = true;
    perms['accounting:report'] = true;
    books.status = 'ACTIVE';
    const asha = holder({});
    const ravi = holder({ id: 'h-ravi', folioNumber: 'F-0002', name: 'Ravi Kumar', pan: null, email: null, holdings: [{ shareTypeId: 't-eq', shareType: 'Equity shares', shares: 3000 }] });
    const meena = holder({ id: 'h-meena', folioNumber: 'M-7', name: 'Meena Holdings Pvt Ltd', kind: 'COMPANY', pan: null, email: null, holdings: [], inRegister: true });
    const spare = holder({ id: 'h-spare', folioNumber: 'F-0004', name: 'Never a member', pan: null, email: null, holdings: [], inRegister: false, isActive: false });
    holders = [asha, ravi, meena, spare];
    types = [equity, { id: 't-pref', name: 'Preference shares', shareClass: 'PREFERENCE', faceValue: '100.00', authorisedShares: null, isActive: true, issued: 0, unissued: null, paidUp: '0.00', holders: 0, inUse: false }];
    entries = [
      entry({ id: 'e-5', entryNumber: 5, kind: 'TRANSFER', date: '2026-11-06', from: ref(meena), to: ref(asha), shares: 1500, pricePerShare: '42.5', amount: '63750.00', certificateNumber: null, distinctiveFrom: null, distinctiveTo: null, remarks: 'Reversal of entry 3: Transfer deed rejected', reverses: { id: 'e-3', entryNumber: 3 }, posted: false }),
      entry({ id: 'e-4', entryNumber: 4, kind: 'BUYBACK', date: '2026-11-16', from: ref(ravi), to: null, shares: 1000, pricePerShare: '12', amount: '12000.00', certificateNumber: null, distinctiveFrom: null, distinctiveTo: null, remarks: 'Board resolution 14', posted: false }),
      entry({ id: 'e-3', entryNumber: 3, kind: 'TRANSFER', date: '2026-11-06', from: ref(asha), to: ref(meena), shares: 1500, pricePerShare: '42.5', amount: '63750.00', certificateNumber: null, distinctiveFrom: null, distinctiveTo: null, reversedBy: { id: 'e-5', entryNumber: 5 }, posted: false }),
      entry({}),
    ];
    balance = {
      asOf: null,
      rows: [
        { shareholder: { id: 'h-asha', folioNumber: 'F-0001', name: 'Asha Raman', kind: 'INDIVIDUAL' }, shareType: { id: 't-eq', name: 'Equity shares' }, shares: 6000, faceValue: '60000.00', percentOfClass: '66.67' },
        { shareholder: { id: 'h-ravi', folioNumber: 'F-0002', name: 'Ravi Kumar', kind: 'INDIVIDUAL' }, shareType: { id: 't-eq', name: 'Equity shares' }, shares: 3000, faceValue: '30000.00', percentOfClass: '33.33' },
      ],
      classes: [
        { shareType: { id: 't-eq', name: 'Equity shares', shareClass: 'EQUITY', faceValue: '10.00' }, issued: 9000, authorised: 10000, unissued: 1000, paidUp: '90000.00', holders: 2 },
        { shareType: { id: 't-pref', name: 'Preference shares', shareClass: 'PREFERENCE', faceValue: '100.00' }, issued: 0, authorised: null, unissued: null, paidUp: '0.00', holders: 0 },
      ],
      paidUp: '90000.00',
    };
  });

  it('shows who holds what, each class against its authorised shares, and the holdings on a chosen day', () => {
    render();
    const [asha, ravi] = within(screen.getByTestId('holdings-table')).getAllByRole('row').slice(1);
    expect(asha).toHaveTextContent('F-0001Asha RamanEquity shares6,00060,000.0066.67%');
    expect(ravi).toHaveTextContent('F-0002Ravi KumarEquity shares3,00030,000.0033.33%');
    expect(screen.getByTestId('class-totals')).toHaveTextContent('Equity shares: 9,000 in issue of 10,000 authorised, paid-up 90,000.00, 2 holders');
    expect(screen.getByTestId('class-totals')).not.toHaveTextContent('Preference');
    fireEvent.change(screen.getByLabelText('Holdings as at'), { target: { value: '2026-10-31' } });
    expect(queries.balance).toHaveBeenLastCalledWith('2026-10-31');
    expect(screen.getByText(/as they stood at the end of 31 Oct 2026/)).toBeInTheDocument();
  });

  it('lists the ledger, says what was reversed, and reverses an entry only with a reason', () => {
    render();
    const [undo, buyback, transfer, issue] = within(screen.getByTestId('ledger-table')).getAllByRole('row').slice(1);
    expect(issue).toHaveTextContent('117 Oct 2026Issue of 6,000 Equity shares to Asha RamanPosted to the books10.0060,000.00SC-1Nos. 1 to 6000');
    expect(transfer).toHaveTextContent('Transfer of 1,500 Equity shares from Asha Raman to Meena Holdings Pvt LtdReversed by entry 542.5063,750.00');
    expect(buyback).toHaveTextContent('Buy-back of 1,000 Equity shares from Ravi KumarBoard resolution 14');
    expect(undo).toHaveTextContent('Reversal of entry 3: 1,500 Equity shares back to Asha Raman from Meena Holdings Pvt LtdTransfer deed rejected');
    // A reversed entry, and the entry that reversed it, cannot be reversed again.
    expect(within(transfer).queryByRole('button', { name: /^Reverse/ })).not.toBeInTheDocument();
    expect(within(undo).queryByRole('button', { name: /^Reverse/ })).not.toBeInTheDocument();
    fireEvent.click(within(buyback).getByRole('button', { name: /^Reverse/ }));
    const form = within(buyback).getByTestId('reverse-form');
    const confirm = within(form).getByRole('button', { name: 'Reverse entry 4' });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(form).getByLabelText('Why the entry is reversed'), { target: { value: 'Resolution withdrawn' } });
    fireEvent.click(confirm);
    expect(mutates.reverse).toHaveBeenCalledWith({ id: 'e-4', reason: 'Resolution withdrawn' }, expect.anything());
    // The ledger for one shareholder.
    fireEvent.change(screen.getByLabelText('Ledger shareholder'), { target: { value: 'h-ravi' } });
    expect(queries.ledger).toHaveBeenLastCalledWith({ shareholderId: 'h-ravi', shareTypeId: undefined });
  });

  it('enters an issue above face value and posts its money: bank, share capital and the premium account', () => {
    render();
    fireEvent.click(screen.getByRole('button', { name: 'New entry' }));
    const form = screen.getByTestId('entry-form');
    const save = within(form).getByRole('button', { name: 'Enter in the register' });
    expect(within(form).getByTestId('entry-problem')).toHaveTextContent('Choose the class of share.');
    expect(within(form).getByLabelText('Entry date')).toHaveValue('2026-11-16');
    fireEvent.change(within(form).getByLabelText('Class of share'), { target: { value: 't-eq' } });
    // An issue names only who the shares go to; an inactive shareholder is not offered.
    expect(within(form).queryByLabelText('Shares from')).not.toBeInTheDocument();
    expect(within(within(form).getByLabelText('Shares to')).queryByRole('option', { name: /Never a member/ })).not.toBeInTheDocument();
    fireEvent.change(within(form).getByLabelText('Shares to'), { target: { value: 'h-ravi' } });
    fireEvent.change(within(form).getByLabelText('Number of shares'), { target: { value: '1000' } });
    fireEvent.change(within(form).getByLabelText('First distinctive number'), { target: { value: '9001' } });
    fireEvent.change(within(form).getByLabelText('Last distinctive number'), { target: { value: '9999' } });
    expect(within(form).getByTestId('entry-problem')).toHaveTextContent('Distinctive numbers 9001 to 9999 are 999 shares, not 1000.');
    fireEvent.change(within(form).getByLabelText('Last distinctive number'), { target: { value: '10000' } });
    expect(save).toBeEnabled();

    fireEvent.click(within(form).getByLabelText(/Post the money to the books/));
    expect(within(form).getByTestId('entry-problem')).toHaveTextContent('Give the price per share to post the issue.');
    fireEvent.change(within(form).getByLabelText('Price per share'), { target: { value: '8' } });
    expect(within(form).getByTestId('entry-problem')).toHaveTextContent('An issue below the face value of 10.00 is not posted from here.');
    fireEvent.change(within(form).getByLabelText('Price per share'), { target: { value: '25' } });
    expect(within(form).getByTestId('entry-amount')).toHaveTextContent('1,000 shares at 25.00: 25,000.00 (10,000.00 to Share Capital, 15,000.00 premium)');
    // Money comes into cash or bank; the premium goes to an equity account other than Share Capital.
    const money = within(form).getByLabelText('Money received into');
    expect(within(money).getAllByRole('option').map((o) => o.textContent)).toEqual(['Choose…', '1121 HDFC Bank', '1131 Cash']);
    fireEvent.change(money, { target: { value: 'a-bank' } });
    expect(within(form).getByTestId('entry-problem')).toHaveTextContent('Choose the account the premium goes to.');
    const premium = within(form).getByLabelText('Premium account');
    expect(within(premium).getAllByRole('option').map((o) => o.textContent)).toEqual(['Choose…', '3003 Reserves and Surplus']);
    fireEvent.change(premium, { target: { value: 'a-reserves' } });
    fireEvent.click(save);
    expect(mutates.record).toHaveBeenCalledWith(
      {
        kind: 'ISSUE',
        transferDate: '2026-11-16',
        shareTypeId: 't-eq',
        fromShareholderId: undefined,
        toShareholderId: 'h-ravi',
        shares: 1000,
        pricePerShare: 25,
        certificateNumber: undefined,
        distinctiveFrom: 9001,
        distinctiveTo: 10000,
        accountId: 'a-bank',
        premiumAccountId: 'a-reserves',
        remarks: undefined,
      },
      expect.anything(),
    );
  });

  it('enters a transfer between two shareholders, offering only those who hold the class, without posting anything', () => {
    books.status = 'SETTING_UP';
    render();
    fireEvent.click(screen.getByRole('button', { name: 'New entry' }));
    const form = screen.getByTestId('entry-form');
    // Without active books an issue cannot be posted.
    expect(within(form).getByLabelText(/Post the money to the books/)).toBeDisabled();
    fireEvent.change(within(form).getByLabelText('Kind of entry'), { target: { value: 'TRANSFER' } });
    expect(within(form).queryByLabelText(/Post the money to the books/)).not.toBeInTheDocument();
    expect(form).toHaveTextContent('A transfer writes the register only.');
    fireEvent.change(within(form).getByLabelText('Class of share'), { target: { value: 't-eq' } });
    const from = within(form).getByLabelText('Shares from');
    expect(within(from).getAllByRole('option').map((o) => o.textContent)).toEqual(['Choose…', 'Asha Raman (F-0001): holds 6,000', 'Ravi Kumar (F-0002): holds 3,000']);
    fireEvent.change(from, { target: { value: 'h-asha' } });
    fireEvent.change(within(form).getByLabelText('Shares to'), { target: { value: 'h-asha' } });
    fireEvent.change(within(form).getByLabelText('Number of shares'), { target: { value: '500' } });
    expect(within(form).getByTestId('entry-problem')).toHaveTextContent('A transfer is between two different shareholders.');
    fireEvent.change(within(form).getByLabelText('Shares to'), { target: { value: 'h-meena' } });
    fireEvent.change(within(form).getByLabelText('Entry date'), { target: { value: '2026-11-17' } });
    expect(within(form).getByTestId('entry-problem')).toHaveTextContent('The date is today or earlier.');
    fireEvent.change(within(form).getByLabelText('Entry date'), { target: { value: '2026-11-10' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Enter in the register' }));
    expect(mutates.record.mock.calls[0][0]).toMatchObject({ kind: 'TRANSFER', transferDate: '2026-11-10', fromShareholderId: 'h-asha', toShareholderId: 'h-meena', shares: 500, pricePerShare: undefined, accountId: undefined, premiumAccountId: undefined });
  });

  it('keeps the register of members: holdings, a new shareholder, and no deleting one who is in the register', async () => {
    render();
    const [asha, , meena, spare] = within(screen.getByTestId('shareholders-table')).getAllByRole('row').slice(1);
    expect(asha).toHaveTextContent('F-0001Asha RamanIndividualABCPR1234Kasha@example.com6,000 Equity shares');
    expect(meena).toHaveTextContent('M-7Meena Holdings Pvt LtdCompany');
    expect(within(asha).queryByRole('button', { name: /^Delete/ })).not.toBeInTheDocument();
    expect(spare).toHaveTextContent('Never a member (inactive)');
    fireEvent.click(within(spare).getByRole('button', { name: /^Delete/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(mutates.removeHolder).toHaveBeenCalled());
    expect(mutates.removeHolder).toHaveBeenCalledWith('h-spare', expect.anything());

    fireEvent.click(screen.getByRole('button', { name: 'New shareholder' }));
    const editor = screen.getByTestId('shareholder-editor');
    expect(within(editor).getByTestId('shareholder-problem')).toHaveTextContent('Give the shareholder a name.');
    fireEvent.change(within(editor).getByLabelText('Shareholder name'), { target: { value: 'Kiran Rao' } });
    fireEvent.change(within(editor).getByLabelText('Shareholder PAN'), { target: { value: 'abc' } });
    expect(within(editor).getByTestId('shareholder-problem')).toHaveTextContent('A PAN is five letters, four digits and a letter.');
    fireEvent.change(within(editor).getByLabelText('Shareholder PAN'), { target: { value: 'abcpk9876l' } });
    fireEvent.click(within(editor).getByRole('button', { name: 'Save shareholder' }));
    expect(mutates.saveHolder).toHaveBeenCalledWith({ id: undefined, input: { name: 'Kiran Rao', folioNumber: undefined, kind: 'INDIVIDUAL', pan: 'ABCPK9876L', email: undefined, phone: undefined, address: undefined, isActive: true } }, expect.anything());
  });

  it('lists the classes and sets one up; a class in the register keeps its face value and its shares in issue', async () => {
    render();
    const [eq, pref] = within(screen.getByTestId('classes-table')).getAllByRole('row').slice(1);
    expect(eq).toHaveTextContent('Equity sharesEquity10.0010,0009,0001,00090,000.00');
    expect(pref).toHaveTextContent('Preference sharesPreference100.00No limit0—0.00');
    expect(within(eq).queryByRole('button', { name: /^Delete/ })).not.toBeInTheDocument();
    fireEvent.click(within(pref).getByRole('button', { name: /^Delete/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(mutates.removeType).toHaveBeenCalled());
    expect(mutates.removeType).toHaveBeenCalledWith('t-pref', expect.anything());

    fireEvent.click(within(eq).getByRole('button', { name: /^Edit/ }));
    const editor = screen.getByTestId('class-editor');
    expect(within(editor).getByLabelText('Face value')).toBeDisabled();
    fireEvent.change(within(editor).getByLabelText('Authorised shares'), { target: { value: '8000' } });
    expect(within(editor).getByTestId('class-problem')).toHaveTextContent('9,000 are in issue: the authorised number cannot be lower.');
    fireEvent.change(within(editor).getByLabelText('Authorised shares'), { target: { value: '20000' } });
    fireEvent.click(within(editor).getByRole('button', { name: 'Save class' }));
    expect(mutates.saveType).toHaveBeenCalledWith({ id: 't-eq', input: { name: 'Equity shares', shareClass: 'EQUITY', faceValue: 10, authorisedShares: 20000, isActive: true } }, expect.anything());
  });

  it('describes an entry in words', () => {
    expect(describeEntry(entry({}))).toBe('Issue of 6,000 Equity shares to Asha Raman');
    expect(describeEntry(entry({ kind: 'BUYBACK', from: ref(holder({})), to: null, shares: 200 }))).toBe('Buy-back of 200 Equity shares from Asha Raman');
    expect(describeEntry(entry({ from: ref(holder({})), to: null, reverses: { id: 'e-1', entryNumber: 1 } }))).toBe('Reversal of entry 1: 6,000 Equity shares back from Asha Raman');
  });

  it('only shows the register to someone who cannot change it or download it', () => {
    perms['accounting:close'] = false;
    perms['accounting:report'] = false;
    render();
    expect(screen.queryByRole('button', { name: 'New entry' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Reverse/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New shareholder' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New class' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Download CSV' })).not.toBeInTheDocument();
    expect(screen.getByTestId('holdings-table')).toBeInTheDocument();
  });
});
