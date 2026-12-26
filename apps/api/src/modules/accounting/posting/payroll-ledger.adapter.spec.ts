import { Prisma } from '@prisma/client';
import type { Chosen, MoneyMove, RunApprovedFact } from '../../../common/ledger-port/payroll-port';
import { parseDay } from '../../payroll/pay-lines';
import { accountsToMake, type ChartAccount } from '../chart/payroll-accounts';
import { flattenChartTemplate } from '../chart/templates/chart-template';
import { INDIA_STANDARD_CHART } from '../chart/templates/india-standard';
import { PayrollLedgerAdapter } from './payroll-ledger.adapter';

const D = (amount: number) => new Prisma.Decimal(amount);
const NONE: Chosen = { lines: {}, parts: {} };
const TEMPLATE: ChartAccount[] = flattenChartTemplate(INDIA_STANDARD_CHART).map(({ code, name, key, type, isGroup, rootType }) =>
  ({ id: code, code, name, templateKey: key, accountType: type, isGroup, rootType, isActive: true, isFrozen: false, currency: null, mergedIntoId: null }));
const own = (code: string, more: Partial<ChartAccount>): ChartAccount => ({ ...TEMPLATE.find((one) => one.code === '1132')!, id: code, code, name: `Own ${code}`, templateKey: null, ...more });

type Voucher = { id: string; sourceEvent: string; postingDate: Date };
/** `live`: the entry that stands for the source, if any. `before`: how many were made for it that reverse nothing. */
function setup({ live = null as Voucher | null, before = 0, replayed = false, chart = TEMPLATE, period = { status: 'OPEN' } as { status: string } | null, modes = [] as { name: string; accountId: string }[] } = {}) {
  const accounts = [...chart, ...accountsToMake(chart).map((account) => ({ ...account, id: account.code }))];
  const tx = {
    accountingSettings: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE', booksStartDate: parseDay('2027-01-10'), baseCurrency: 'INR' }) },
    accountingPeriod: { findFirst: jest.fn().mockResolvedValue(period) },
    glAccount: { findMany: jest.fn().mockResolvedValue(accounts), createMany: jest.fn() },
    glVoucher: { findMany: jest.fn().mockResolvedValue(live ? [live] : []), count: jest.fn().mockResolvedValue(before), findUniqueOrThrow: jest.fn().mockResolvedValue(live) },
    modeOfPayment: { findMany: jest.fn().mockResolvedValue(modes) },
  };
  const ledger = { post: jest.fn().mockResolvedValue({ replayed }), reverse: jest.fn().mockResolvedValue({ replayed: false }) };
  return { adapter: new PayrollLedgerAdapter(ledger as never), tx: tx as unknown as Prisma.TransactionClient, ledger };
}
const run = (more: Partial<RunApprovedFact> = {}): RunApprovedFact => ({
  companyId: 'c1', userId: 'u1', runId: 'run-1', entryNo: 0, day: parseDay('2027-01-31'), month: 'January 2027', chosen: NONE,
  amounts: [{ of: 'EARNING', line: 'SALARIES', partId: null, shopId: 'A', amount: D(100) }, { of: 'NET', line: 'NET_SALARY', partId: null, shopId: 'A', amount: D(100) }], ...more,
});
const move = (more: Partial<MoneyMove> = {}): MoneyMove => ({
  companyId: 'c1', userId: 'u1', source: 'PAYROLL_PAYMENT', id: 'pay-1', out: true, day: parseDay('2027-02-04'), accountId: '1131', shopId: 'B', reference: 'N1', text: 'Salary for January 2027',
  amounts: [{ line: 'NET_SALARY', partId: null, shopId: 'A', amount: D(40) }, { line: 'NET_SALARY', partId: null, shopId: 'B', amount: D(60) }], ...more,
});

describe('the entry for the PF of a month', () => {
  const [day, today] = [parseDay('2027-02-10'), parseDay('2027-04-20')];
  const ask = (cost: number) => ({
    companyId: 'c1', userId: 'u1', source: 'PAYROLL_DUES_CHARGE' as const, id: 'due-1', day, today, reference: 'PF 2027-01', text: 'Correction of PF for January 2027', chosen: NONE,
    amounts: cost ? [{ line: 'EMPLOYER_PF' as const, partId: null, shopId: 'A', amount: D(cost) }, { line: 'PF' as const, partId: null, shopId: 'A', amount: D(-cost) }] : [],
  });
  /** An entry of 200 that stands. */
  const withEntry = (chart = TEMPLATE) => {
    const live = { id: 'v1', sourceEvent: 'POST', postingDate: day };
    const entry = (rootType: string, debit: number, credit: number) => ({ shopId: 'A', debit: D(debit), credit: D(credit), account: { rootType } });
    const all = setup({ live, before: 1, chart });
    (all.tx.glVoucher.findUniqueOrThrow as jest.Mock).mockResolvedValue({ ...live, entries: [entry('EXPENSE', 200, 0), entry('LIABILITY', 0, 200)] });
    // Asked for twice until it is turned round, and then there is none.
    (all.tx.glVoucher.findMany as jest.Mock).mockResolvedValueOnce([live]).mockResolvedValueOnce([live]).mockResolvedValue([]);
    return all;
  };

  it('is made once, and only when it says something else than the one that stands', async () => {
    const first = setup();
    expect(await first.adapter.onSettled(first.tx, ask(200))).toEqual([]);
    expect(first.ledger.post.mock.calls[0][1]).toMatchObject({ sourceEvent: 'POST', postingDate: day, lines: [{ accountId: '5225', shopId: 'A', debit: D(200) }, { accountId: '2172', shopId: 'A', credit: D(200) }] });
    const same = withEntry();
    await same.adapter.onSettled(same.tx, ask(200));
    expect([same.ledger.post, same.ledger.reverse].map((write) => write.mock.calls.length)).toEqual([0, 0]);
    // The same amounts on the other side are something else.
    const other = withEntry();
    await other.adapter.onSettled(other.tx, ask(-200));
    expect([other.ledger.post, other.ledger.reverse].map((write) => write.mock.calls.length)).toEqual([1, 1]);
    const none = withEntry();
    await none.adapter.onSettled(none.tx, ask(0));
    expect([none.ledger.post, none.ledger.reverse].map((write) => write.mock.calls.length)).toEqual([0, 1]);
  });

  it('is dated today when its month is closed, and nothing is written when that is closed too or an account takes no entry', async () => {
    const late = withEntry();
    const closed = (...months: string[]) => ({ where }: { where: { startDate: { lte: Date } } }) => Promise.resolve({ status: months.includes(where.startDate.lte.toISOString().slice(0, 7)) ? 'LOCKED' : 'OPEN' });
    (late.tx.accountingPeriod.findFirst as jest.Mock).mockImplementation(closed('2027-02'));
    expect(await late.adapter.onSettled(late.tx, ask(300))).toEqual([]);
    expect([late.ledger.reverse.mock.calls[0][1].postingDate, late.ledger.post.mock.calls[0][1].postingDate]).toEqual([today, today]);
    const never = withEntry();
    (never.tx.accountingPeriod.findFirst as jest.Mock).mockImplementation(closed('2027-02', '2027-04'));
    expect(await never.adapter.onSettled(never.tx, ask(300))).toMatchObject([{ code: 'PERIOD_CLOSED', day: today }]);
    const frozen = withEntry([...TEMPLATE, own('5225', { templateKey: 'employer_pf', isFrozen: true })]);
    expect(await frozen.adapter.onSettled(frozen.tx, ask(300))).toEqual([{ code: 'NO_ACCOUNT', names: ['Employer PF and charges'] }]);
    for (const { ledger } of [never, frozen]) expect([ledger.post, ledger.reverse].map((write) => write.mock.calls.length)).toEqual([0, 0]);
  });
});

describe('the entry of a run', () => {
  it('has the month and no word about whose run it is', async () => {
    const { adapter, tx, ledger } = setup();
    expect(await adapter.onRunApproved(tx, run())).toBe(true);
    expect(ledger.post).toHaveBeenCalledWith(tx, {
      companyId: 'c1', voucherType: 'SYSTEM', sourceType: 'PAYROLL_RUN', sourceId: 'run-1', sourceEvent: 'POST', postingDate: parseDay('2027-01-31'), createdById: 'u1', reference: 'Payroll 2027-01', description: 'Salaries for January 2027',
      lines: [{ accountId: '5201', shopId: 'A', debit: D(100) }, { accountId: '2171', shopId: 'A', credit: D(100) }],
    });
  });

  it('has another event each time it is made again, and an old one is no success', async () => {
    const { adapter, tx, ledger } = setup();
    await adapter.onRunApproved(tx, run({ entryNo: 2 }));
    expect(ledger.post.mock.calls[0][1]).toMatchObject({ sourceEvent: 'REPOST:2' });
    const old = setup({ replayed: true });
    await expect(old.adapter.onRunApproved(old.tx, run())).rejects.toThrow('made before');
  });

  it('is none when nothing has an amount', async () => {
    const { adapter, tx, ledger } = setup();
    expect(await adapter.onRunApproved(tx, run({ amounts: [] }))).toBe(false);
    expect(ledger.post).not.toHaveBeenCalled();
  });

  it('is turned round on its own day, and without one nothing happens', async () => {
    const { adapter, tx, ledger } = setup({ live: { id: 'v1', sourceEvent: 'POST', postingDate: parseDay('2027-01-31') } });
    await adapter.onRunSentBack(tx, { companyId: 'c1', userId: 'u1', runId: 'run-1' });
    expect(ledger.reverse).toHaveBeenCalledWith(tx, { companyId: 'c1', voucherId: 'v1', postingDate: parseDay('2027-01-31'), createdById: 'u1', accountOf: expect.any(Function) });
    const without = setup();
    await without.adapter.onRunSentBack(without.tx, { companyId: 'c1', userId: 'u1', runId: 'run-1' });
    expect(without.ledger.reverse).not.toHaveBeenCalled();
  });

  it('says what the books refuse in their own words', async () => {
    const { adapter, tx, ledger } = setup();
    ledger.post.mockRejectedValue(new Error('ACCOUNTING_PERIOD_NOT_OPEN: The period Jan 2027 is locked'));
    await expect(adapter.onRunApproved(tx, run())).rejects.toMatchObject({ status: 409, response: { code: 'ACCOUNTING_PERIOD_NOT_OPEN' } });
  });
});

describe('the entry of a payment', () => {
  it('has one line for the bank, however many shops there are', async () => {
    const { adapter, tx, ledger } = setup();
    await adapter.onMoneyMoved(tx, [move()], NONE);
    expect(ledger.post.mock.calls[0][1]).toMatchObject({
      sourceType: 'PAYROLL_PAYMENT', sourceId: 'pay-1', sourceEvent: 'POST', reference: 'N1',
      lines: [{ accountId: '2171', shopId: 'A', debit: D(40) }, { accountId: '2171', shopId: 'B', debit: D(60) }, { accountId: '1131', shopId: 'B', credit: D(100) }],
    });
  });

  it('is made again under another event after it was turned round, and never beside one that stands', async () => {
    const again = setup({ before: 2 });
    await again.adapter.onMoneyMoved(again.tx, [move()], NONE);
    expect(again.ledger.post.mock.calls[0][1]).toMatchObject({ sourceEvent: 'REPOST:2' });
    const standing = setup({ live: { id: 'v1', sourceEvent: 'POST', postingDate: parseDay('2027-02-04') }, before: 1 });
    await expect(standing.adapter.onMoneyMoved(standing.tx, [move()], NONE)).rejects.toThrow('stands in the books already');
    expect(standing.ledger.post).not.toHaveBeenCalled();
  });

  it('is turned round on the day that is said', async () => {
    const { adapter, tx, ledger } = setup({ live: { id: 'v1', sourceEvent: 'POST', postingDate: parseDay('2027-02-04') } });
    await adapter.onMoneyUndone(tx, { companyId: 'c1', userId: 'u1', source: 'PAYROLL_PAYMENT', id: 'pay-1', day: parseDay('2027-02-09') });
    expect(ledger.reverse.mock.calls[0][1]).toMatchObject({ postingDate: parseDay('2027-02-09') });
  });
});

describe('what stops an entry', () => {
  const day = parseDay('2027-01-31');
  const ask = (rows: string[], chosen = NONE) => ({ companyId: 'c1', day, rows, chosen });

  it.each([
    [{ status: 'OPEN' }, []], [{ status: 'LOCKED' }, [{ code: 'PERIOD_CLOSED', day, period: 'January 2027', state: 'LOCKED' }]],
    [{ status: 'CLOSED' }, [{ code: 'PERIOD_CLOSED', day, period: 'January 2027', state: 'CLOSED' }]], [null, [{ code: 'PERIOD_CLOSED', day, period: null, state: 'NONE' }]],
  ])('is the month: %j', async (period, problems) => {
    const { adapter, tx } = setup({ period });
    expect(await adapter.problems(tx, ask([]))).toEqual(problems);
  });

  it('is an account that takes no entry, by the name of the row or the part', async () => {
    const chart = [...TEMPLATE, own('9001', { rootType: 'LIABILITY', accountType: null, isFrozen: true })];
    const { adapter, tx } = setup({ chart, period: { status: 'LOCKED' } });
    const chosen: Chosen = { lines: { PF: '9001' }, parts: { union: { name: 'Union fee', type: 'DEDUCTION', accountId: 'gone' } } };
    expect(await adapter.problems(tx, ask(['SALARIES', 'PF', 'union'], chosen))).toEqual([expect.objectContaining({ code: 'PERIOD_CLOSED' }), { code: 'NO_ACCOUNT', names: ['PF Payable', 'Union fee'] }]);
  });
});

it('knows the account that a merged one has become', async () => {
  const chart = [...TEMPLATE, own('1121', { accountType: 'BANK', mergedIntoId: '1122', isFrozen: true, isActive: false }), own('1122', { accountType: 'BANK' })];
  const { adapter, tx } = setup({ chart });
  expect([await adapter.accountNow(tx, 'c1', '1121'), await adapter.accountNow(tx, 'c1', '1122')]).toMatchObject([{ id: '1122' }, { id: '1122' }]);
});

it('offers the bank and cash accounts that take money, and proposes the one of each way of paying', async () => {
  const bank = { accountType: 'BANK' } as const;
  const chart = [...TEMPLATE, own('1122', bank), own('1121', bank), own('1123', { ...bank, isFrozen: true }), own('1124', { ...bank, currency: 'USD' })].sort((a, b) => (a.code < b.code ? -1 : 1));
  const { adapter, tx } = setup({ chart, modes: [{ name: 'UPI', accountId: '1122' }, { name: 'Cheque', accountId: '1131' }] });
  const { accounts, suggested } = await adapter.moneyAccounts(tx, 'c1');
  expect(accounts.map(({ id, kind }) => [id, kind])).toEqual([['1121', 'BANK'], ['1122', 'BANK'], ['1131', 'CASH'], ['1132', 'CASH'], ['2203', 'BANK']]);
  // The overdraft can be chosen, and is never proposed. A cheque never comes out of the cash box, whatever the mode of payment says.
  expect(suggested).toEqual({ BANK: '1121', UPI: '1122', CHEQUE: '1121', CASH: '1131' });
});
