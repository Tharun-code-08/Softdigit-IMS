import { Prisma } from '@prisma/client';
import { type Amount, type Chosen, PAYROLL_LINES, rowOf } from '../../../common/ledger-port/payroll-port';
import { booked, slipOf } from '../../payroll/books/books.testing';
import { adminAmount, type BookedKind, type BookedLine, type BookedSlip, LINE_OF, paymentAmounts, salaryAmounts } from '../../payroll/books/salary-amounts';
import { accountsToMake, type ChartAccount } from '../chart/payroll-accounts';
import { flattenChartTemplate } from '../chart/templates/chart-template';
import { INDIA_STANDARD_CHART } from '../chart/templates/india-standard';
import type { VoucherLine } from './document-voucher.service';
import { mayHold, moneyLines, resolveAccounts, rowsAndChoices, runLines } from './payroll-voucher-lines';

const D = (amount: Prisma.Decimal.Value) => new Prisma.Decimal(amount);
const TEMPLATE: (ChartAccount & { id: string })[] = flattenChartTemplate(INDIA_STANDARD_CHART).map(({ code, name, key, type, isGroup, rootType }) =>
  ({ id: code, code, name, templateKey: key, accountType: type, isGroup, rootType, isActive: true, isFrozen: false, currency: null, mergedIntoId: null }));
/** The standard chart with the accounts of payroll. Each has its code as its id. */
const CHART = [...TEMPLATE, ...accountsToMake(TEMPLATE).map((account) => ({ ...account, id: account.code }))];
const own = (id: string, more: Partial<ChartAccount> = {}) => ({ ...CHART.find(({ code }) => code === '5201')!, templateKey: null, code: id, name: `Own ${id}`, ...more, id });
const NONE: Chosen = { lines: {}, parts: {} };
const chose = (more: Partial<Chosen>): Chosen => ({ ...NONE, ...more });
const part = (type: 'EARNING' | 'DEDUCTION', accountId: string | null = null, name = 'Part') => ({ name, type, accountId });

const accountOf = (chosen: Chosen = NONE, chart: ChartAccount[] = CHART) => {
  const resolve = resolveAccounts(chart, chosen, 'INR');
  return (one: Pick<Amount, 'line' | 'partId'>) => resolve(rowOf(one, chosen.parts))!.id!;
};
const add = (amounts: Prisma.Decimal[]) => amounts.reduce((sum, amount) => sum.plus(amount), D(0));
/** Account to amount over all shops: a debit, or a credit in brackets. With the sum of each side. */
function entry(lines: VoucherLine[]) {
  const byAccount = new Map<string, Prisma.Decimal>();
  for (const { accountId, amount } of lines) byAccount.set(accountId!, (byAccount.get(accountId!) ?? D(0)).plus(amount));
  const side = (sign: 1 | -1) => add(lines.map(({ amount }) => amount.times(sign)).filter((amount) => amount.gt(0))).toFixed(2);
  const read = [...byAccount].sort(([a], [b]) => (a < b ? -1 : 1)).map(([id, amount]) => [id, amount.lt(0) ? `(${amount.negated().toFixed(2)})` : amount.toFixed(2)]);
  return { ...Object.fromEntries(read), debits: side(1), credits: side(-1) };
}
const ofRun = (slips: BookedSlip[], pfAdmin: Prisma.Decimal.Value = 0, chosen: Chosen = NONE, chart: ChartAccount[] = CHART) =>
  runLines([...slips.flatMap(salaryAmounts), ...adminAmount(D(pfAdmin), 'A')], accountOf(chosen, chart));

describe('the entry of a run', () => {
  it('January 2027 of five people', () => {
    const slips = [
      slipOf('asha', 9_000, [booked('BASIC', 18_000), booked('PF', 2_160), booked('ESI', 135), booked('PROFESSIONAL_TAX', 1_250), booked('DAMAGE', 5_455)], [2_250, 585]),
      slipOf('bala', 7_598, [booked('BASIC', 9_500), booked('PF', 1_140), booked('ESI', 72), booked('PROFESSIONAL_TAX', 690)], [1_188, 309], [{ shopId: 'A', days: 10 }, { shopId: 'B', days: 21 }]),
      slipOf('chitra', 7_358, [booked('BASIC', 9_500), booked('PF', 1_140), booked('ESI', 72), booked('PROFESSIONAL_TAX', 930)], [1_188, 309], [{ shopId: 'B', days: 31 }]),
      slipOf('devi', 15_705, [booked('BASIC', 18_000), booked('PF', 2_160), booked('ESI', 135)], [2_250, 585], [{ shopId: 'C', days: 7 }, { shopId: 'A', days: 11 }, { shopId: 'B', days: 13 }]),
      slipOf('esha', 0, [booked('BASIC', 0)]),
    ];
    expect(entry(ofRun(slips, 500))).toEqual({
      5201: '55000.00', 5225: '7376.00', 5226: '1788.00', 2171: '(39661.00)', 2172: '(13976.00)', 2173: '(2202.00)', 2174: '(2870.00)', 2177: '(5455.00)', debits: '64164.00', credits: '64164.00',
    });
  });

  it('November 2026 of five people', () => {
    const slips = [
      slipOf('asha', '18866.34', [booked('BASIC', '20533.34'), booked('PF', 1_568), booked('ESI', 99)], [1_633, 425]),
      slipOf('bala', 33_000, [booked('BASIC', 36_000), booked('PF', 3_000)], [3_125, 0]),
      slipOf('chitra', 18_309, [booked('BASIC', 20_880), booked('PF', 2_419), booked('ESI', 152)], [2_520, 656]),
      slipOf('devi', 9_000, [booked('BASIC', 18_000), booked('PF', 2_160), booked('ESI', 135), booked('DAMAGE', 6_705)], [2_250, 585]),
      slipOf('esha', 13_205, [booked('BASIC', 18_000), booked('PF', 2_160), booked('ESI', 135), booked('INCOME_TAX', 500), booked('COURT_ORDER', 2_000)], [2_250, 585]),
    ];
    expect(entry(ofRun(slips, 500))).toEqual({
      5201: '113413.34', 5225: '12278.00', 5226: '2251.00', 2171: '(92380.34)', 2172: '(23585.00)', 2173: '(2772.00)', 2176: '(500.00)', 2177: '(8705.00)', debits: '127942.34', credits: '127942.34',
    });
  });

  it('one person of 40,000', () => {
    const slip = slipOf('farid', 35_750, [booked('BASIC', 40_000), booked('PF', 3_000), booked('PROFESSIONAL_TAX', 1_250)], [3_125, 0]);
    expect(entry(ofRun([slip]))).toEqual({ 5201: '40000.00', 5225: '3125.00', 2171: '(35750.00)', 2172: '(6125.00)', 2174: '(1250.00)', debits: '43125.00', credits: '43125.00' });
  });

  it('somebody who leaves, with leave paid out and an advance taken back', () => {
    const lines = [booked('BASIC', '6387.10'), booked('LEAVE_PAID_OUT', '3506.49'), booked('PF', 766), booked('ESI', 48), booked('PROFESSIONAL_TAX', 1_250), booked('ADVANCE', '1129.55')];
    expect(entry(ofRun([slipOf('a', '6700.04', lines, [798, 208])], 500))).toEqual({
      5201: '9893.59', 5225: '1298.00', 5226: '208.00', 1142: '(1129.55)', 2171: '(6700.04)', 2172: '(2064.00)', 2173: '(256.00)', 2174: '(1250.00)', debits: '11399.59', credits: '11399.59',
    });
  });

  it('the welfare fund in December', () => {
    const lines = [booked('BASIC', 18_000), booked('PF', 2_160), booked('ESI', 135), booked('WELFARE_FUND', 20)];
    expect(entry(ofRun([slipOf('a', 15_685, lines, [2_250, 585, 40])]))).toEqual({
      5201: '18000.00', 5225: '2250.00', 5226: '585.00', 5227: '40.00', 2171: '(15685.00)', 2172: '(4410.00)', 2173: '(720.00)', 2175: '(60.00)', debits: '20875.00', credits: '20875.00',
    });
  });

  it.each([
    ['a net of nothing', slipOf('a', 0, [booked('BASIC', 1_250), booked('PROFESSIONAL_TAX', 1_250)]), 0, { 5201: '1250.00', 2174: '(1250.00)', debits: '1250.00', credits: '1250.00' }],
    ['a net below zero', slipOf('a', -378, [booked('BASIC', 1_000), booked('DAMAGE', 1_378)]), 0, { 5201: '1000.00', 2171: '378.00', 2177: '(1378.00)', debits: '1378.00', credits: '1378.00' }],
    ['nothing at all', slipOf('a', 0, [booked('BASIC', 0)]), 0, { debits: '0.00', credits: '0.00' }],
    ['only the admin charge', slipOf('a', 0, [booked('BASIC', 0)]), 75, { 5225: '75.00', 2172: '(75.00)', debits: '75.00', credits: '75.00' }],
    ['PF of an earlier month that the company pays', slipOf('a', 18_000, [booked('BASIC', 18_000)], [4_410, 0]), 0, { 5201: '18000.00', 5225: '4410.00', 2171: '(18000.00)', 2172: '(4410.00)', debits: '22410.00', credits: '22410.00' }],
    ['PF of an earlier month that the person pays', slipOf('a', 15_840, [booked('BASIC', 18_000), booked('PF_MISSED', 2_160)], [2_250, 0]), 0, { 5201: '18000.00', 5225: '2250.00', 2171: '(15840.00)', 2172: '(4410.00)', debits: '20250.00', credits: '20250.00' }],
  ])('%s', (_, slip, pfAdmin, expected) => {
    expect(entry(ofRun([slip], pfAdmin))).toEqual(expected);
  });

  it('arrears with a part below zero that has an account of its own', () => {
    const chosen = chose({ parts: { basic: part('EARNING'), travel: part('EARNING', 'travel') } });
    const detail = { parts: [{ componentId: 'basic', kind: 'BASIC', amount: '1000.00' }, { componentId: 'travel', kind: 'TRAVEL', amount: '-300.00' }] };
    expect(entry(ofRun([slipOf('a', 700, [booked('ARREARS', 700, null, detail)])], 0, chosen, [...CHART, own('travel')]))).toEqual({ 5201: '1000.00', travel: '(300.00)', 2171: '(700.00)', debits: '1000.00', credits: '1000.00' });
  });

  it('is refused when it does not add up', () => {
    const amounts = salaryAmounts(slipOf('a', 100, [booked('BASIC', 100)]));
    expect(() => runLines(amounts.slice(1), accountOf())).toThrow('does not add up');
  });
});

it('money has one line on the bank account, and comes back the other way round', () => {
  const amounts: Amount[] = [{ line: 'NET_SALARY', partId: null, shopId: 'A', amount: D('4662.92') }, { line: 'NET_SALARY', partId: null, shopId: 'B', amount: D('9792.08') }];
  const read = (out: boolean) => moneyLines({ out, accountId: 'bank', shopId: 'B', amounts }, accountOf()).map(({ accountId, shopId, amount }) => [accountId, shopId, amount.toFixed(2)]);
  expect(read(true)).toEqual([['2171', 'A', '4662.92'], ['2171', 'B', '9792.08'], ['bank', 'B', '-14455.00']]);
  expect(read(false)).toEqual([['2171', 'A', '-4662.92'], ['2171', 'B', '-9792.08'], ['bank', 'B', '14455.00']]);
});

describe('2,000 made-up runs', () => {
  /** The same numbers each time. */
  function dice(seed: number) {
    let state = seed;
    const upTo = (max: number) => { state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff; return (state >>> 8) % (max + 1); };
    return { upTo, one: <T,>(all: readonly T[]): T => all[upTo(all.length - 1)] };
  }
  const KINDS = Object.keys(LINE_OF) as BookedKind[];
  const PARTS = { p1: 'EARNING', p2: 'EARNING', p3: 'DEDUCTION', p4: 'DEDUCTION' } as const;
  const chart = [...CHART, own('e1'), own('e2'), own('l1', { rootType: 'LIABILITY', accountType: null }), own('l2', { rootType: 'LIABILITY', accountType: null })];

  it('have the same on both sides, owe the net of the payslips, and are cleared by the payments at each shop', () => {
    const { upTo, one } = dice(20_270_131);
    const seen = { below: 0, nothing: 0, above: 0 };
    for (let run = 0; run < 2_000; run += 1) {
      const money = (max: number) => D(upTo(max)).div(100);
      const maybe = <T,>(value: T) => (upTo(1) ? value : null);
      const chosen: Chosen = {
        // Several rows can share an account. The net has its own, so that it can be looked at.
        lines: Object.fromEntries((['SALARIES', 'EXTRA_TIME', 'GRATUITY', 'EMPLOYER_PF', 'PF', 'ESI', 'OTHER_DEDUCTIONS'] as const).flatMap((line) => (upTo(2) ? [] : [[line, ['PF', 'ESI', 'OTHER_DEDUCTIONS'].includes(line) ? 'l1' : one(['e1', 'e2'])]]))),
        parts: { p1: part('EARNING', maybe('e1')), p2: part('EARNING', maybe('e2')), p3: part('DEDUCTION', maybe('l2')), p4: part('DEDUCTION', maybe('4201')) },
      };
      const slips = Array.from({ length: 1 + upTo(11) }, (_, i): BookedSlip => {
        const lines = Array.from({ length: upTo(6) }, (): BookedLine => {
          const kind = one(KINDS);
          const { type } = booked(kind, 0);
          const amount = upTo(9) ? money(5_000_000) : D(0);
          if (kind === 'ARREARS' || kind === 'OVERPAID') {
            const less = money(100_000);
            const second = one(['p2', null]);
            return booked(kind, amount, null, upTo(3) ? { parts: [{ componentId: 'p1', kind: 'BASIC', amount: amount.plus(less).toFixed(2) }, { componentId: second, kind: second ? 'TRAVEL' : 'EXTRA_TIME', amount: less.negated().toFixed(2) }] } : null);
          }
          return booked(kind, amount, upTo(1) ? one((Object.keys(PARTS) as (keyof typeof PARTS)[]).filter((id) => PARTS[id] === type)) : null);
        });
        const of = (type: 'EARNING' | 'DEDUCTION') => add(lines.filter((line) => line.type === type).map(({ amount }) => amount));
        const shopDays = ['A', 'B', 'C', 'D'].slice(0, 1 + upTo(3)).map((shopId) => ({ shopId, days: 1 + upTo(28) }));
        return slipOf(`person ${i}`, of('EARNING').minus(of('DEDUCTION')), lines, [money(400_000), money(100_000), money(5_000)], shopDays);
      });
      for (const { net } of slips) seen[net.isZero() ? 'nothing' : net.gt(0) ? 'above' : 'below'] += 1;

      const resolve = accountOf(chosen, chart);
      const lines = ofRun(slips, money(200_000), chosen, chart);
      expect(add(lines.map(({ amount }) => amount)).toFixed(2)).toBe('0.00');
      expect(lines.length).not.toBe(1);
      for (const shop of ['A', 'B', 'C', 'D']) expect(add(lines.filter(({ shopId }) => shopId === shop).map(({ amount }) => amount)).toFixed(2)).toBe('0.00');
      const owed = lines.filter(({ accountId }) => accountId === '2171');
      expect(add(owed.map(({ amount }) => amount)).negated().toFixed(2)).toBe(add(slips.map(({ net }) => net)).toFixed(2));

      // Nobody is paid a net of nothing, so what is owed has to be nothing at each shop without it.
      const paid = slips.filter(({ net }) => !net.isZero()).flatMap((slip) => {
        const { amounts, shopId } = paymentAmounts([slip], slip.net);
        const move = moneyLines({ out: true, accountId: 'bank', shopId, amounts }, resolve);
        expect(add(move.map(({ amount }) => amount)).toFixed(2)).toBe('0.00');
        return move.filter(({ accountId }) => accountId === '2171');
      });
      for (const shop of ['A', 'B', 'C', 'D']) expect(add([...owed, ...paid].filter(({ shopId }) => shopId === shop).map(({ amount }) => amount)).toFixed(2)).toBe('0.00');
    }
    // Each kind of net was among them.
    expect(Math.min(...Object.values(seen))).toBeGreaterThan(100);
  });
});

describe('the account of a row', () => {
  const id = (row: string, chosen: Chosen, ...more: ChartAccount[]) => resolveAccounts([...CHART, ...more], chosen, 'INR')(row)?.id ?? null;

  it('is the choice, else the start account, and for the other earnings that of the salaries', () => {
    expect(PAYROLL_LINES.map((line) => id(line, NONE))).toEqual(['5201', '5201', '5201', '5201', '5201', '5201', '5201', '5225', '5226', '5227', '5224', '2171', '2172', '2173', '2174', '2175', '2176', '2177', '1142']);
    expect(['SALARIES', 'EXTRA_TIME', 'EMPLOYER_PF'].map((line) => id(line, chose({ lines: { SALARIES: 'x' } }), own('x')))).toEqual(['x', 'x', '5225']);
    const parts = { bonus: part('EARNING'), union: part('DEDUCTION'), rent: part('EARNING', 'x') };
    expect(['bonus', 'union', 'rent', 'unknown'].map((row) => id(row, chose({ parts }), own('x')))).toEqual(['5201', '2177', 'x', null]);
  });

  it('follows a merge, also twice, and ends when it goes in a circle', () => {
    const chosen = chose({ lines: { GRATUITY: 'x' } });
    expect(id('GRATUITY', chosen, own('x', { mergedIntoId: 'y', isFrozen: true }), own('y', { mergedIntoId: 'z', isFrozen: true }), own('z'))).toBe('z');
    expect(id('GRATUITY', chosen, own('x', { mergedIntoId: 'y' }), own('y', { mergedIntoId: 'x' }))).toBeNull();
  });

  it.each([
    ['frozen', { isFrozen: true }], ['not active', { isActive: false }], ['a group', { isGroup: true }], ['in another currency', { currency: 'USD' }], ['of another kind', { rootType: 'LIABILITY' }],
  ] as [string, Partial<ChartAccount>][])('is none when the choice is %s, and never the start account without a word', (_, more) => {
    expect(id('GRATUITY', chose({ lines: { GRATUITY: 'x' } }), own('x', more))).toBeNull();
  });

  it('is none when the choice is gone', () => expect(id('GRATUITY', chose({ lines: { GRATUITY: 'gone' } }))).toBeNull());

  it('of a deduction is never one that payments and dues clear', () => {
    const of = (accountId: string) => id('union', chose({ lines: { PF: 'x' }, parts: { union: part('DEDUCTION', accountId) } }), own('x', { rootType: 'LIABILITY', accountType: null }));
    expect([of('2171'), of('x'), of('2172'), of('2177'), of('5201'), of('4201')]).toEqual([null, null, '2172', '2177', '5201', '4201']);
  });

  it('is none of those that other documents post to', () => {
    for (const code of ['2112', '2138', '1131', '1161', '2141']) {
      const account = CHART.find((one) => one.code === code)!;
      expect([code, (['COST', 'OWED', 'DEDUCTION', 'ADVANCE'] as const).filter((group) => mayHold(group, account, 'INR'))]).toEqual([code, []]);
    }
  });
});

it('shows every row, also with an account that is only made at the start, and lets nobody choose that one', () => {
  const { rows, choices } = rowsAndChoices(TEMPLATE, accountsToMake(TEMPLATE), chose({ lines: { GRATUITY: '5223' }, parts: { union: part('DEDUCTION', 'gone', 'Union fee') } }), 'INR');
  expect(rows.map(({ row }) => row)).toEqual([...PAYROLL_LINES, 'union']);
  expect(rows.find(({ row }) => row === 'PF')).toEqual({ row: 'PF', name: 'PF Payable', group: 'OWED', account: { id: null, name: '2172 PF Payable' }, isStart: true, canPost: true });
  expect(rows.find(({ row }) => row === 'GRATUITY')).toMatchObject({ group: 'COST', account: { id: '5223' }, isStart: false, canPost: true });
  expect(rows.at(-1)).toEqual({ row: 'union', name: 'Union fee', group: 'DEDUCTION', account: null, isStart: false, canPost: false });
  expect(choices.ADVANCE.map(({ id }) => id)).toContain('1142');
  expect(Object.values(choices).flat().filter(({ id }) => !TEMPLATE.some((account) => account.id === id))).toEqual([]);
});
