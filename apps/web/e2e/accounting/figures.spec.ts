import { BANK_CODE, expect, open, ownerApi, test, today, type Account, type OwnerApi } from './support';

/** The reports agree with each other and with the home screen. */

type TrialBalance = { balanced: boolean; rows: { code: string; closing: { debit: string; credit: string } }[] };
type BalanceSheet = { difference: string[]; provisionalProfit: string[] };
type ProfitAndLoss = { netProfit: string[] };
type CashFlow = { reconciles: boolean };
type Aging = { totals: { total: string; net: string } };
type Overview = { receivables: { open: string }; payables: { open: string }; books: { profitMonthToDate: string; cashAndBank: string } };

/** A cost with paise, so a rounded figure anywhere would show. */
async function postPaise(api: OwnerApi) {
  const accounts = await api.get<Account[]>('/accounting/accounts');
  const [shop] = await api.get<{ id: string }[]>('/shops');
  const entry = await api.post<{ id: string }>('/accounting/journal-entries', {
    entryType: 'JOURNAL',
    postingDate: today(),
    lines: [
      { accountId: accounts.find((a) => a.templateKey === 'cost_of_goods_sold')!.id, debit: 100.42, shopId: shop.id },
      { accountId: accounts.find((a) => a.code === BANK_CODE)!.id, credit: 100.42, shopId: shop.id },
    ],
  });
  await api.post(`/accounting/journal-entries/${entry.id}/submit`);
}

const money = (value: number) => Math.abs(value).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const sum = (rows: TrialBalance['rows'], side: 'debit' | 'credit') => rows.reduce((total, r) => total + Math.round(Number(r.closing[side]) * 100), 0);

test('trial balance, balance sheet, profit and loss, cash flow and aging agree', async ({ request }) => {
  const api = await ownerApi(request);
  await postPaise(api);
  const tb = await api.get<TrialBalance>('/accounting/reports/trial-balance');
  expect(tb.balanced).toBe(true);
  expect(sum(tb.rows, 'debit')).toBe(sum(tb.rows, 'credit'));

  const balanceSheet = await api.get<BalanceSheet>('/accounting/reports/balance-sheet');
  expect(balanceSheet.difference).toEqual(['0.00']);
  const profitAndLoss = await api.get<ProfitAndLoss>('/accounting/reports/profit-and-loss');
  expect(balanceSheet.provisionalProfit).toEqual(profitAndLoss.netProfit);
  expect((await api.get<CashFlow>('/accounting/reports/cash-flow')).reconciles).toBe(true);

  const overview = await api.get<Overview>('/finance/overview');
  expect((await api.get<Aging>('/accounting/reports/aging?side=RECEIVABLE')).totals.total).toBe(overview.receivables.open);
  expect((await api.get<Aging>('/accounting/reports/aging?side=PAYABLE')).totals.total).toBe(overview.payables.open);
});

test('the home screen shows the profit to the paisa', async ({ page, request }) => {
  const api = await ownerApi(request);
  await postPaise(api);
  const { books } = await api.get<Overview>('/finance/overview');
  await open(page, '/accounting');
  await expect(page.getByTestId('kpi-profit')).toContainText(money(Number(books.profitMonthToDate)));
});
