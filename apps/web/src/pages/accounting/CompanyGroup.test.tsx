import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { changeField, optionsOf } from '@/test/choose';
import type { GroupCandidate, GroupParties, GroupState } from '@/hooks/accounting/use-company-group';
import { CompanyGroupPage } from './CompanyGroupPage';
import { GroupReportsPage } from './GroupReportsPage';

const perms = { close: true };
const state: { value: GroupState } = { value: { group: null, memberOf: null } };
const candidates: { list: GroupCandidate[] } = { list: [] };
const mutate = { create: vi.fn(), rename: vi.fn(), remove: vi.fn(), add: vi.fn(), removeMember: vi.fn(), link: vi.fn() };
const report = vi.fn();
const parties: { value: GroupParties } = { value: { group: null, companies: [], links: [] } };

vi.mock('@/hooks/accounting/use-company-group', async (importActual) => ({
  ...(await importActual<typeof import('@/hooks/accounting/use-company-group')>()),
  useCompanyGroup: () => ({ data: state.value, isLoading: false, isError: false }),
  useGroupCandidates: () => ({ data: candidates.list, isLoading: false }),
  useCreateCompanyGroup: () => ({ mutate: mutate.create, isPending: false }),
  useRenameCompanyGroup: () => ({ mutate: mutate.rename, isPending: false }),
  useDeleteCompanyGroup: () => ({ mutate: mutate.remove, isPending: false }),
  useAddGroupMember: () => ({ mutate: mutate.add, isPending: false }),
  useRemoveGroupMember: () => ({ mutateAsync: async (...args: unknown[]) => mutate.removeMember(...args), isPending: false }),
  useGroupReport: (kind: string, range: unknown, eliminate?: boolean) => report(kind, range, eliminate),
  useGroupParties: () => ({ data: parties.value, isLoading: false, isError: false }),
  useLinkGroupParty: () => ({ mutate: mutate.link, isPending: false }),
}));
vi.mock('@/hooks/use-customers', () => ({
  useCustomerSearch: () => ({ data: [{ id: 'cu-b', customerCode: 'CUST-9', customerName: 'Beta Traders (as customer)' }] }),
}));
vi.mock('@/hooks/use-suppliers', () => ({ useSuppliers: () => ({ data: [{ id: 'su-b', supplierCode: 'SUP-4', supplierName: 'Beta Traders (as supplier)' }] }) }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u-1', companyId: 'c-a' } }) }));
vi.mock('@/lib/permissions', () => ({ hasPermission: () => perms.close }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const company = (id: string, code: string, name: string) => ({ companyId: id, code, name, baseCurrency: 'INR' });
const withGroup = (): GroupState => ({
  group: {
    id: 'g-1',
    name: 'Acme group',
    baseCurrency: 'INR',
    parent: company('c-a', 'CO-A', 'Acme'),
    members: [
      { ...company('c-a', 'CO-A', 'Acme'), isParent: true, addedAt: '2026-12-01T00:00:00Z' },
      { ...company('c-b', 'CO-B', 'Beta Traders'), isParent: false, addedAt: '2026-12-02T00:00:00Z' },
    ],
  },
  memberOf: null,
});
const renderAt = (ui: React.ReactElement, path = '/') => render(<MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>);

describe('CompanyGroupPage', () => {
  beforeEach(() => {
    perms.close = true;
    state.value = { group: null, memberOf: null };
    candidates.list = [];
    parties.value = { group: null, companies: [], links: [] };
    Object.values(mutate).forEach((m) => m.mockReset());
  });

  it('makes a group named as typed', () => {
    renderAt(<CompanyGroupPage />);
    const make = screen.getByRole('button', { name: 'Make group' });
    expect(make).toBeDisabled();
    changeField(screen.getByLabelText('Group name'), { target: { value: '  Acme group ' } });
    fireEvent.click(make);
    expect(mutate.create).toHaveBeenCalledWith('Acme group', expect.anything());
  });

  it('says so, without a form, when the company is in another company’s group', () => {
    state.value = { group: null, memberOf: { name: 'Acme group', parent: { code: 'CO-A', name: 'Acme' } } };
    renderAt(<CompanyGroupPage />);
    expect(screen.getByTestId('group-member-of')).toHaveTextContent('This company is in Acme group, the group of CO-A Acme');
    expect(screen.queryByRole('button', { name: 'Make group' })).toBeNull();
  });

  it('lists the companies, the parent marked and staying, and takes another out', async () => {
    state.value = withGroup();
    renderAt(<CompanyGroupPage />);
    const list = screen.getByRole('list', { name: 'Companies in the group' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(within(list).getByText('Parent')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Take CO-A Acme out' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Take CO-B Beta Traders out' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Take it out' }));
    await waitFor(() => expect(mutate.removeMember).toHaveBeenCalled());
    expect(mutate.removeMember).toHaveBeenCalledWith('c-b');
  });

  it('marks a company whose books are in another currency as converted', () => {
    const group = withGroup();
    group.group!.members[1] = { ...group.group!.members[1], baseCurrency: 'USD' };
    state.value = group;
    renderAt(<CompanyGroupPage />);
    const list = screen.getByRole('list', { name: 'Companies in the group' });
    expect(within(list).getAllByRole('listitem')[1]).toHaveTextContent('Books in USD, converted');
    expect(within(list).getAllByRole('listitem')[0]).not.toHaveTextContent('converted');
  });

  it('offers only companies that can join, saying why the others cannot', () => {
    state.value = withGroup();
    candidates.list = [
      { ...company('c-b', 'CO-B', 'Beta Traders'), reason: 'Already in this group' },
      { ...company('c-c', 'CO-C', 'Gamma'), reason: null },
      { ...company('c-d', 'CO-D', 'Delta'), reason: 'Accounting is not turned on there' },
      { ...company('c-e', 'CO-E', 'Echo Inc'), baseCurrency: 'USD', reason: null },
    ];
    renderAt(<CompanyGroupPage />);
    const select = screen.getByLabelText('Company to add');
    fireEvent.keyDown(select, { key: 'Enter' });
    const options = screen.getAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(['Choose a company', 'CO-C Gamma', 'CO-D Delta (accounting is not turned on there)', 'CO-E Echo Inc (books in USD)']);
    expect(options[2]).toHaveAttribute('aria-disabled', 'true');
    expect(options[3]).not.toHaveAttribute('aria-disabled', 'true');
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });
    // Books in another currency can join, with a word on how they are converted.
    changeField(select, { target: { value: 'c-e' } });
    const warning = screen.getByTestId('currency-warning');
    expect(warning).toHaveTextContent('Its books are in USD. Group reports convert them with Acme’s exchange rates, so keep USD rates up to date on the Exchange rates page.'.replace('’', "'"));
    expect(within(warning).getByRole('link', { name: 'Exchange rates' })).toHaveAttribute('href', '/accounting/exchange-rates');
    changeField(select, { target: { value: 'c-c' } });
    expect(screen.queryByTestId('currency-warning')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add to group' }));
    expect(mutate.add).toHaveBeenCalledWith('c-c', expect.anything());
  });

  it('lists linked customers and suppliers, links another to a group company, and unlinks', async () => {
    state.value = withGroup();
    parties.value = {
      group: { name: 'Acme group' },
      companies: [{ companyId: 'c-b', code: 'CO-B', name: 'Beta Traders' }],
      links: [{ partyType: 'SUPPLIER', partyId: 'su-b', code: 'SUP-4', name: 'Beta Traders (as supplier)', groupCompanyId: 'c-b', company: { code: 'CO-B', name: 'Beta Traders' } }],
    };
    renderAt(<CompanyGroupPage />);
    const list = screen.getByRole('list', { name: 'Linked customers and suppliers' });
    expect(list).toHaveTextContent('Supplier SUP-4 Beta Traders (as supplier) is CO-B Beta Traders');

    // One other company: chosen already. The customer record for it, then Link.
    expect(screen.getByLabelText('Group company')).toHaveAttribute('data-value', 'c-b');
    const link = screen.getByRole('button', { name: 'Link' });
    expect(link).toBeDisabled();
    changeField(screen.getByLabelText('Customer to link'), { target: { value: 'cu-b' } });
    fireEvent.click(link);
    expect(mutate.link).toHaveBeenCalledWith({ partyType: 'CUSTOMER', partyId: 'cu-b', groupCompanyId: 'c-b' }, expect.anything());

    // A supplier already linked is not offered again.
    changeField(screen.getByLabelText('Customer or supplier'), { target: { value: 'SUPPLIER' } });
    expect(optionsOf(screen.getByLabelText('Supplier to link'))).toEqual(['Choose']);

    fireEvent.click(screen.getByRole('button', { name: 'Unlink SUP-4 Beta Traders (as supplier)' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Unlink' }));
    await waitFor(() => expect(mutate.link).toHaveBeenCalledTimes(2));
    expect(mutate.link).toHaveBeenLastCalledWith({ partyType: 'SUPPLIER', partyId: 'su-b', groupCompanyId: null }, expect.anything());
  });

  it('lets a company in another company’s group link its own parties, and marks a link to a company that left', () => {
    state.value = { group: null, memberOf: { name: 'Acme group', parent: { code: 'CO-A', name: 'Acme' } } };
    parties.value = {
      group: { name: 'Acme group' },
      companies: [{ companyId: 'c-a', code: 'CO-A', name: 'Acme' }],
      links: [{ partyType: 'CUSTOMER', partyId: 'cu-x', code: 'CUST-1', name: 'Old sister', groupCompanyId: 'c-x', company: null }],
    };
    renderAt(<CompanyGroupPage />);
    expect(screen.getByTestId('group-parties')).toHaveTextContent('a company no longer in the group (ignored)');
    expect(screen.getByTestId('link-party')).toBeInTheDocument();
  });

  it('shows the group but no changes to someone who cannot close the books', () => {
    perms.close = false;
    state.value = withGroup();
    renderAt(<CompanyGroupPage />);
    expect(screen.getByText('Acme group')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'End group' })).toBeNull();
    expect(screen.queryByTestId('add-company')).toBeNull();
    expect(screen.queryByTestId('link-party')).toBeNull();
  });
});

describe('GroupReportsPage', () => {
  const header = {
    group: { id: 'g-1', name: 'Acme group', baseCurrency: 'INR' },
    from: '2026-04-01',
    to: '2026-12-03',
    companies: [company('c-a', 'CO-A', 'Acme'), company('c-b', 'CO-B', 'Beta Traders')],
    unmatched: [{ companyId: 'c-b', companyCode: 'CO-B', accountId: 'a-fuel', code: '5301', name: 'Fuel' }],
    eliminations: true,
    linkedParties: 0,
    matching: [],
    conversions: [],
  };
  const columns = [
    { kind: 'company', companyId: 'c-a', code: 'CO-A', label: 'Acme' },
    { kind: 'company', companyId: 'c-b', code: 'CO-B', label: 'Beta Traders' },
    { kind: 'total', companyId: null, code: null, label: 'Group total' },
  ];

  beforeEach(() => report.mockReset());

  it('shows the profit and loss with a column per company and the group total, and the notes', () => {
    report.mockReturnValue({
      isLoading: false,
      error: null,
      data: {
        ...header,
        columns,
        income: { rows: [], total: ['0.00', '0.00', '0.00'] },
        expense: {
          rows: [
            { accountId: 'p-rent', code: '5202', name: 'Office Rent', depth: 0, isGroup: false, amounts: ['1000.00', '500.00', '1500.00'] },
            { accountId: 'c-b:a-fuel', code: '5301', name: 'Fuel (CO-B)', depth: 0, isGroup: false, amounts: ['0.00', '200.00', '200.00'] },
          ],
          total: ['1000.00', '700.00', '1700.00'],
        },
        differenceBetweenCompanies: null,
        netProfit: ['-1000.00', '-700.00', '-1700.00'],
      },
    });
    renderAt(<GroupReportsPage />, '/accounting/reports/group');
    expect(report).toHaveBeenCalledWith('profit-and-loss', { from: '', to: '' }, true);
    const expenses = screen.getByTestId('group-pnl-expense');
    expect(within(expenses).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Expenses', 'Acme', 'Beta Traders', 'Group total']);
    // Group rows are not one company's accounts: no general ledger links.
    expect(within(expenses).queryByRole('link')).toBeNull();
    expect(within(expenses).getByText('Fuel (CO-B)')).toBeInTheDocument();
    const note = screen.getByTestId('group-note');
    expect(note).toHaveTextContent('Acme group, 2 companies. Amounts between companies of the group are still included: no customer or supplier is linked to a group company yet.');
    expect(within(note).getByRole('link', { name: 'Link them on the company group page' })).toHaveAttribute('href', '/accounting/group');
    expect(note).toHaveTextContent('5301 Fuel (CO-B)');
  });

  it('switches to the balance sheet and the trial balance', () => {
    report.mockReturnValue({ isLoading: true, error: null, data: undefined });
    renderAt(<GroupReportsPage />, '/accounting/reports/group');
    fireEvent.click(screen.getByRole('tab', { name: 'Balance sheet' }));
    expect(report).toHaveBeenLastCalledWith('balance-sheet', { from: '', to: '' }, true);
    fireEvent.click(screen.getByRole('tab', { name: 'Trial balance' }));
    expect(report).toHaveBeenLastCalledWith('trial-balance', { from: '', to: '' }, true);
    // Asked to leave the amounts between the companies in.
    fireEvent.click(screen.getByRole('checkbox', { name: 'Take out amounts between group companies' }));
    expect(report).toHaveBeenLastCalledWith('trial-balance', { from: '', to: '' }, false);
  });

  it('shows what is taken out between the companies, the difference that keeps the totals, and whether the companies agree', () => {
    report.mockReturnValue({
      isLoading: false,
      error: null,
      data: {
        ...header,
        linkedParties: 2,
        columns: [...columns.slice(0, 2), { kind: 'removed', companyId: null, code: null, label: 'Between group companies' }, columns[2]],
        asset: { rows: [{ accountId: 'p-debtors', code: '1111', name: 'Debtors', depth: 0, isGroup: false, amounts: ['1000.00', '0.00', '-1000.00', '0.00'] }], total: ['1000.00', '0.00', '-1000.00', '0.00'] },
        liability: { rows: [{ accountId: 'p-creditors', code: '2111', name: 'Creditors', depth: 0, isGroup: false, amounts: ['0.00', '700.00', '-700.00', '0.00'] }], total: ['0.00', '700.00', '-700.00', '0.00'] },
        equity: { rows: [], total: ['0.00', '0.00', '0.00', '0.00'] },
        provisionalProfit: ['1000.00', '-700.00', '0.00', '300.00'],
        differenceBetweenCompanies: ['0.00', '0.00', '-300.00', '-300.00'],
        totalLiabilitiesAndEquity: ['1000.00', '0.00', '-1000.00', '0.00'],
        difference: ['0.00', '0.00', '0.00', '0.00'],
        matching: [{ a: { companyId: 'c-a', code: 'CO-A', name: 'Acme' }, b: { companyId: 'c-b', code: 'CO-B', name: 'Beta Traders' }, aShows: '1000.00', bShows: '700.00', difference: '300.00' }],
      },
    });
    renderAt(<GroupReportsPage />, '/accounting/reports/group?view=balance-sheet');
    expect(within(screen.getByTestId('group-bs-asset')).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Assets', 'Acme', 'Beta Traders', 'Between group companies', 'Group total']);
    expect(screen.getByTestId('group-bs-between')).toHaveTextContent('Difference between group companies');
    expect(screen.getByTestId('group-note')).toHaveTextContent('taken out, through 2 linked customers and suppliers. Nothing is posted');
    const matching = screen.getByTestId('group-matching');
    expect(within(matching).getAllByRole('row')[1]).toHaveTextContent('Acme and Beta Traders');
    expect(within(matching).getAllByRole('row')[1].lastElementChild).toHaveTextContent('300');
  });

  it('labels a converted company, says which rates were used, and shows the exchange difference', () => {
    const usd = { ...company('c-b', 'CO-B', 'Beta Traders'), baseCurrency: 'USD' };
    report.mockReturnValue({
      isLoading: false,
      error: null,
      data: {
        ...header,
        companies: [header.companies[0], usd],
        unmatched: [],
        linkedParties: 2,
        conversions: [
          {
            companyId: 'c-b',
            code: 'CO-B',
            name: 'Beta Traders',
            currency: 'USD',
            endRate: { rateDate: '2026-11-30', rate: '85' },
            startRate: null,
            dailyRates: { count: 2, first: { rateDate: '2026-11-01', rate: '80' }, last: { rateDate: '2026-11-15', rate: '82' } },
          },
        ],
        columns,
        asset: { rows: [{ accountId: 'p-cash', code: '1131', name: 'Cash', depth: 0, isGroup: false, amounts: ['0.00', '-12750.00', '-12750.00'] }], total: ['0.00', '-12750.00', '-12750.00'] },
        liability: { rows: [], total: ['0.00', '0.00', '0.00'] },
        equity: { rows: [], total: ['0.00', '0.00', '0.00'] },
        provisionalProfit: ['0.00', '-11800.00', '-11800.00'],
        exchangeDifference: ['0.00', '-950.00', '-950.00'],
        differenceBetweenCompanies: null,
        totalLiabilitiesAndEquity: ['0.00', '-12750.00', '-12750.00'],
        difference: ['0.00', '0.00', '0.00'],
        matching: [{ a: { companyId: 'c-a', code: 'CO-A', name: 'Acme' }, b: { companyId: 'c-b', code: 'CO-B', name: 'Beta Traders' }, aShows: '8200.00', bShows: '8500.00', difference: '-300.00' }],
      },
    });
    renderAt(<GroupReportsPage />, '/accounting/reports/group?view=balance-sheet');
    expect(within(screen.getByTestId('group-bs-asset')).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Assets', 'Acme', 'Beta Traders (USD, converted)', 'Group total']);
    expect(screen.getByTestId('group-conversion')).toHaveTextContent(
      "Beta Traders keeps its books in USD, converted with Acme's rates: balances at 85 (the rate of 30 Nov 2026); income, expenses and equity at each day's rate (2 rates, from 1 Nov 2026 to 15 Nov 2026).",
    );
    expect(screen.getByTestId('group-bs-exchange')).toHaveTextContent('Exchange difference on converting');
    expect(screen.getByTestId('group-bs-exchange')).toHaveTextContent('950');
    expect(screen.getByTestId('group-matching')).toHaveTextContent('a difference can also come from the rates used');
  });

  it('marks the exchange difference row in the trial balance', () => {
    const sides = (debit: string, credit: string) => ({ debit, credit });
    report.mockReturnValue({
      isLoading: false,
      error: null,
      data: {
        ...header,
        unmatched: [],
        rows: [
          { accountId: 'p-rent', code: '5202', name: 'Office Rent', rootType: 'EXPENSE', opening: sides('0.00', '0.00'), period: sides('950.00', '0.00'), closing: sides('950.00', '0.00') },
          { kind: 'exchange', accountId: 'exchange-difference', code: '', name: 'Exchange difference on converting', rootType: 'EQUITY', opening: sides('0.00', '0.00'), period: sides('0.00', '950.00'), closing: sides('0.00', '950.00') },
        ],
        totals: { opening: sides('0.00', '0.00'), period: sides('950.00', '950.00'), closing: sides('950.00', '950.00') },
        balanced: true,
      },
    });
    renderAt(<GroupReportsPage />, '/accounting/reports/group?view=trial-balance');
    expect(screen.getByTestId('group-tb-exchange')).toHaveTextContent('Exchange difference on converting');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('points to making a group when the company has none, and shows a refusal as the server words it', () => {
    report.mockReturnValue({ isLoading: false, data: undefined, error: { response: { status: 404, data: { error: { message: 'This company has no group yet' } } } } });
    const { unmount } = renderAt(<GroupReportsPage />, '/accounting/reports/group');
    expect(screen.getByRole('link', { name: 'Make a company group' })).toHaveAttribute('href', '/accounting/group');
    unmount();

    report.mockReturnValue({
      isLoading: false,
      data: undefined,
      error: { response: { status: 403, data: { error: { code: 'GROUP_REPORT_ACCESS', message: 'You need the right to read accounting reports in every company of the group. Missing: CO-B Beta Traders' } } } },
    });
    renderAt(<GroupReportsPage />, '/accounting/reports/group?view=trial-balance');
    expect(screen.getByRole('alert')).toHaveTextContent('Missing: CO-B Beta Traders');
  });
});
