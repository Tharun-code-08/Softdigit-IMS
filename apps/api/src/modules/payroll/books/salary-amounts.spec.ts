import { PayslipLineKind, Prisma } from '@prisma/client';
import { PAYROLL_LINES } from '../../../common/ledger-port/payroll-port';
import { formatDay, parseDay } from '../pay-lines';
import { booked, slipOf } from './books.testing';
import { adminAmount, type BookedKind, type BookedSlip, entryDay, LINE_OF, owedAmounts, paymentAmounts, rowsOf, salaryAmounts, standsAlone } from './salary-amounts';

const MOVED = [{ shopId: 'A', days: 10 }, { shopId: 'B', days: 21 }];
const read = (slip: BookedSlip) => salaryAmounts(slip).map(({ of, line, partId, shopId, amount }) => [of, partId ?? line, shopId, amount.toFixed(2)]);
const moved = slipOf('asha', '14455.00', [booked('BASIC', 18_000, 'basic'), booked('PF', 2_160), booked('ESI', 135), booked('PROFESSIONAL_TAX', 1_250)], [2_250, 585], MOVED);

describe('the amounts of a payslip', () => {
  it('are split by the days in each shop, and what is paid out is what is left there', () => {
    expect(read(moved)).toEqual([
      ['EARNING', 'basic', 'A', '5806.45'], ['EARNING', 'basic', 'B', '12193.55'],
      ['DEDUCTION', 'PF', 'A', '696.77'], ['DEDUCTION', 'PF', 'B', '1463.23'],
      ['DEDUCTION', 'ESI', 'A', '43.54'], ['DEDUCTION', 'ESI', 'B', '91.46'],
      ['DEDUCTION', 'PROFESSIONAL_TAX', 'A', '403.22'], ['DEDUCTION', 'PROFESSIONAL_TAX', 'B', '846.78'],
      // 5806.45 - 696.77 - 43.54 - 403.22, and 12193.55 - 1463.23 - 91.46 - 846.78
      ['NET', 'NET_SALARY', 'A', '4662.92'], ['NET', 'NET_SALARY', 'B', '9792.08'],
      ['COMPANY', 'PF', 'A', '725.80'], ['COMPANY', 'PF', 'B', '1524.20'],
      ['COMPANY', 'ESI', 'A', '188.70'], ['COMPANY', 'ESI', 'B', '396.30'],
    ]);
  });

  it('must be the net of the payslip to the paisa', () => {
    for (const net of ['14455.01', '14454.99']) expect(() => salaryAmounts({ ...moved, net: new Prisma.Decimal(net) })).toThrow('The payslip of asha does not add up');
  });

  it('of a net of nothing leave nothing at any shop, because nobody is paid it', () => {
    // Cut line by line it is 322.58 - 107.52 - 215.05 = 0.01 at A, and 677.42 - 225.81 - 451.62 = -0.01 at B.
    const slip = slipOf('a', 0, [booked('BASIC', 1_000, 'basic'), booked('INCOME_TAX', '333.33'), booked('COURT_ORDER', '666.67')], [0, 0], MOVED);
    expect(read(slip)).toEqual([
      ['EARNING', 'basic', 'A', '322.57'], ['EARNING', 'basic', 'B', '677.43'],
      ['DEDUCTION', 'INCOME_TAX', 'A', '107.52'], ['DEDUCTION', 'INCOME_TAX', 'B', '225.81'],
      ['DEDUCTION', 'OTHER_DEDUCTIONS', 'A', '215.05'], ['DEDUCTION', 'OTHER_DEDUCTIONS', 'B', '451.62'],
    ]);
  });

  it('PF of an earlier month is on the side of whoever pays it', () => {
    // 2,160 of the employee, 1,499 + 661 + 90 of the company.
    const byCompany = slipOf('a', 18_000, [booked('BASIC', 18_000)], [4_410, 0]);
    const byPerson = slipOf('a', 15_840, [booked('BASIC', 18_000), booked('PF_MISSED', 2_160)], [2_250, 0]);
    const owed = (slip: BookedSlip) => salaryAmounts(slip).filter(({ line }) => line === 'PF').reduce((sum, { amount }) => sum.plus(amount), new Prisma.Decimal(0)).toFixed(2);
    expect([owed(byCompany), owed(byPerson)]).toEqual(['4410.00', '4410.00']);
  });

  const parts = (...all: [string | null, string, BookedKind?][]) => ({ parts: all.map(([componentId, amount, kind = 'BASIC']) => ({ componentId, kind, amount })) });

  it('arrears and pay that was too high go to their parts, and what is of no part to the salaries', () => {
    const slip = slipOf('a', 400, [booked('ARREARS', 700, null, parts(['basic', '1000.00'], ['travel', '-300.00'])), booked('OVERPAID', 300, null, parts(['basic', '700.00'], [null, '-100.00']))]);
    expect(read(slip)).toEqual([
      ['EARNING', 'basic', 'A', '1000.00'], ['EARNING', 'travel', 'A', '-300.00'], ['DEDUCTION', 'basic', 'A', '350.00'], ['DEDUCTION', 'SALARIES', 'A', '-50.00'], ['NET', 'NET_SALARY', 'A', '400.00'],
    ]);
  });

  it('extra time and work on a holiday go to their own rows, also as arrears and as pay that was too high', () => {
    const slip = slipOf('a', 900, [booked('ARREARS', 1_000, null, parts(['basic', '600.00'], [null, '300.00', 'EXTRA_TIME'], [null, '100.00', 'HOLIDAY_WORK'])), booked('OVERPAID', 100, null, parts([null, '200.00', 'EXTRA_TIME']))]);
    expect(read(slip)).toEqual([
      ['EARNING', 'basic', 'A', '600.00'], ['EARNING', LINE_OF.EXTRA_TIME, 'A', '300.00'], ['EARNING', LINE_OF.HOLIDAY_WORK, 'A', '100.00'], ['DEDUCTION', LINE_OF.EXTRA_TIME, 'A', '100.00'], ['NET', 'NET_SALARY', 'A', '900.00'],
    ]);
  });

  it('of money that comes back outside a run clear what it was owed for', () => {
    const back = (...debt: Parameters<typeof owedAmounts>) => owedAmounts(...debt).map(({ line, partId, shopId, amount }) => [partId ?? line, shopId, amount.toFixed(2)]);
    const D = (amount: number) => new Prisma.Decimal(amount);
    expect(back({ kind: 'ADVANCE', componentId: null, parts: null }, D(500), 'A')).toEqual([['ADVANCES', 'A', '500.00']]);
    expect(back({ kind: 'OTHER', componentId: 'damage', parts: null }, D(200), 'A')).toEqual([['damage', 'A', '200.00']]);
    // A third of what was too high: 600 of the pay and 300 of extra time.
    expect(back({ kind: 'OVERPAID', componentId: null, parts: parts(['basic', '600.00'], [null, '300.00', 'EXTRA_TIME']).parts }, D(300), 'B')).toEqual([['basic', 'B', '200.00'], [LINE_OF.EXTRA_TIME, 'B', '100.00']]);
    expect(back({ kind: 'OVERPAID', componentId: null, parts: null }, D(300), 'B')).toEqual([['SALARIES', 'B', '300.00']]);
  });

  it('of nothing are none', () => {
    expect(salaryAmounts(slipOf('esha', 0, [booked('BASIC', 0, 'basic')]))).toEqual([]);
    expect(adminAmount(new Prisma.Decimal(0), 'A')).toEqual([]);
    expect(adminAmount(new Prisma.Decimal(500), 'A')).toMatchObject([{ of: 'COMPANY', line: 'PF', partId: null, shopId: 'A' }]);
  });

  it('every kind of line has its place', () => {
    for (const kind of Object.values(PayslipLineKind)) expect(PAYROLL_LINES).toContain(LINE_OF[kind]);
    expect(LINE_OF).toMatchObject({ BONUS: 'SALARIES', EXTRA_TIME: 'EXTRA_TIME', PF_MISSED: 'PF', COURT_ORDER: 'OTHER_DEDUCTIONS', UNION: 'OTHER_DEDUCTIONS', ADVANCE: 'ADVANCES', OVERPAID: 'SALARIES' });
  });

  it('need these accounts, also when an amount is below zero, and a part that is gone goes with its line', () => {
    const slip = slipOf('a', '-50.00', [booked('BASIC', 100, 'basic'), booked('UNION', 50, 'gone'), booked('PF', 100)], [100, 0]);
    expect(rowsOf(salaryAmounts(slip), { basic: { name: 'Basic', type: 'EARNING', accountId: null } })).toEqual(['basic', 'OTHER_DEDUCTIONS', 'PF', 'NET_SALARY', 'EMPLOYER_PF']);
  });
});

describe('a payment', () => {
  it('clears at each shop what the approval owed there, over all payslips of the person', () => {
    const december = slipOf('asha', '100.00', [booked('BASIC', 100)], [0, 0], [{ shopId: 'C', days: 3 }]);
    const { amounts, shopId } = paymentAmounts([december, moved], new Prisma.Decimal('14555.00'));
    expect(amounts.map((one) => [one.line, one.shopId, one.amount.toFixed(2)])).toEqual([['NET_SALARY', 'C', '100.00'], ['NET_SALARY', 'A', '4662.92'], ['NET_SALARY', 'B', '9792.08']]);
    expect(shopId).toBe('B');
  });

  it('is the whole net', () => {
    expect(() => paymentAmounts([moved], new Prisma.Decimal('14455.01'))).toThrow('not the net');
  });
});

it.each([
  ['MONTHLY', 2026, 12, null, '2026-12-31'], ['MONTHLY', 2027, 2, null, '2027-02-28'], ['EXTRA', 2027, 1, null, '2027-01-31'], ['LEAVER', 2026, 12, '2026-12-11', '2026-12-11'],
] as const)('the day of the entry of a run: %s %i-%i', (type, periodYear, periodMonth, lastDay, day) => {
  expect(formatDay(entryDay({ type, periodYear, periodMonth, lastDay: lastDay && parseDay(lastDay) }))).toBe(day);
});

describe('whose pay can be read although no name stands there', () => {
  const at = (id: string, ...shops: string[]) => slipOf(id, 100, [booked('BASIC', 100)], [0, 0], shops.map((shopId) => ({ shopId, days: 1 })));

  it.each([
    ['the only person', [at('a', 'A')], ['a']],
    ['one person with two payslips', [at('a', 'A'), at('a', 'B')], ['a']],
    ['two in one shop', [at('a', 'A'), at('b', 'A')], []],
    ['two in two shops', [at('a', 'A'), at('b', 'B')], ['a', 'b']],
    ['one who moved into a shop of their own', [at('a', 'A', 'B'), at('b', 'A')], ['a']],
    ['somebody without any amount hides nobody', [at('a', 'A'), slipOf('b', 0, [])], ['a']],
    ['somebody without pay, for whom the company pays PF, hides nobody', [at('a', 'A'), slipOf('b', 0, [booked('BASIC', 0)], [4_410, 0])], ['a']],
    ['nobody with an amount', [slipOf('b', 0, [])], []],
  ])('%s', (_, slips, alone) => {
    expect(standsAlone(slips)).toEqual(alone);
  });
});
