import { Prisma } from '@prisma/client';
import type { PricedEntry } from '../pay-amounts';
import { entry } from '../pay-entries.testing';
import { parseDay } from '../pay-lines';
import { calcHash, type MonthLine, monthPay, partPays, type RunRules, typedLines } from './month-lines';
import { amountOf, december, IN_BOTH, january, november, numberOf, PARTS, personWith, REGISTERED } from './month.testing';
import { employedIn, personMonth, type PersonMonth } from './person-month';
import { statutoryLines, statutoryOf } from './statutory';
import { type MonthInput, typedDays } from './typed-inputs';

type Here = { month?: typeof november; joins?: string; leaves?: string };
const HOURLY = { payType: 'HOURLY' } as const;
const PERCENT = { unit: 'PERCENT' } as const;

function linesOf(entries: PricedEntry[], inputs: MonthInput[] = [], { month = november, joins, leaves }: Here = {}): MonthLine[] {
  const person = personWith(entries, inputs, { ...(joins && { joiningDate: parseDay(joins) }), ...(leaves && { exitDate: parseDay(leaves) }) });
  const employed = employedIn(person, month)!;
  return [...monthPay(partPays(person.lines, PARTS, employed), typedDays(inputs), employed, month), ...typedLines(inputs, PARTS)];
}
/** Each line as "Basic pay 18000.00". */
const paid = (...of: Parameters<typeof linesOf>) => linesOf(...of).map(({ name, amount }) => `${name} ${amount.toFixed(2)}`);

const basic = (amount: number, from = '2026-01-01') => entry('basic', amount, from);
const perHour = (rate: number, from = '2026-01-01') => entry('basic', rate, from, HOURLY);
const unpaid = (days: number) => numberOf('UNPAID_DAYS', days);
const hours = (number: number) => numberOf('HOURS', number);
const extra = (number: number) => numberOf('EXTRA_HOURS', number);
const holiday = numberOf('HOLIDAYS_WORKED', 1);
const free = (days: number) => numberOf('FREE_DAYS', days);
const raise = () => [basic(18_000), basic(21_000, '2026-11-16')];

describe('pay per month', () => {
  it('is for the days somebody works here', () => {
    expect(paid([basic(18_000)], [], { joins: '2026-11-18' })).toEqual(['Basic pay 7800.00']);
    expect(paid([basic(18_000)], [unpaid(1)], { joins: '2026-11-18' })).toEqual(['Basic pay 7200.00']);
    expect(paid([basic(18_000)], [], { month: december, leaves: '2026-12-11' })).toEqual(['Basic pay 6387.10']);
  });

  it('is less for unpaid days, and 0 with a line when all days are unpaid', () => {
    expect(paid([basic(22_000)], [unpaid(2)])).toEqual(['Basic pay 20533.33']);
    expect(paid([basic(22_000)], [unpaid(30)])).toEqual(['Basic pay 0.00']);
    expect(paid([basic(18_600)], [unpaid(1.5)], { month: december })).toEqual(['Basic pay 17700.00']);
  });

  it('counts each amount for its days, and an unpaid day at the average of the month', () => {
    expect(paid(raise())).toEqual(['Basic pay 19500.00']);
    expect(paid(raise(), [unpaid(1)])).toEqual(['Basic pay 18850.00']);
  });

  it('is rounded once for each part', () => {
    const three = [basic(14_000), entry('house', 6_000, '2026-01-01'), entry('travel', 2_000, '2026-01-01')];
    expect(paid(three, [unpaid(2)])).toEqual(['Basic pay 13066.67', 'Housing 5600.00', 'Travel 1866.67']);
    expect(paid([basic(1_000.05, '2026-11-16')])).toEqual(['Basic pay 500.03']);
  });

  it('is in full for a part that unpaid days do not reduce, unless every day is unpaid', () => {
    const three = [basic(14_000), entry('house', 6_000, '2026-01-01'), entry('phone', 2_000, '2026-01-01')];
    expect(paid(three, [unpaid(2)])).toEqual(['Basic pay 13066.67', 'Housing 5600.00', 'Phone 2000.00']);
    expect(paid(three, [unpaid(30)])).toEqual(['Basic pay 0.00', 'Housing 0.00', 'Phone 0.00']);
  });

  it('a percentage follows the other part', () => {
    const rent = (percent: number) => entry('rent', percent, '2026-01-01', PERCENT);
    expect(paid([...raise(), rent(40)])).toEqual(['Basic pay 19500.00', 'House rent 7800.00']);
    expect(paid([...raise(), rent(40)], [unpaid(1)])).toEqual(['Basic pay 18850.00', 'House rent 7540.00']);
    expect(paid([basic(10_001), rent(33.33)])).toEqual(['Basic pay 10001.00', 'House rent 3333.33']);
  });
});

describe('extra time', () => {
  const inHours = [hours(208), extra(2)];

  it('is twice the pay of the month for an hour of it, which is not rounded', () => {
    expect(paid([basic(18_000)], inHours)).toEqual(['Basic pay 18000.00', 'Extra time 346.15']);
    expect(paid([basic(22_000)], [unpaid(2), hours(184), extra(2)])).toEqual(['Basic pay 20533.33', 'Extra time 446.38']);
  });

  it('counts every earning of the pay, and nothing that was typed or taken off', () => {
    expect(paid([basic(18_000)], [...inHours, amountOf('EARNING', 5_000, 'bonus')])).toEqual(['Basic pay 18000.00', 'Extra time 346.15', 'Festival bonus 5000.00']);
    expect(paid([basic(18_000), entry('bills', 500, '2026-01-01')], inHours)).toEqual(['Basic pay 18000.00', 'Bills 500.00', 'Extra time 355.77']);
    expect(paid([basic(18_000), entry('union', 100, '2026-01-01')], inHours)).toEqual(['Basic pay 18000.00', 'Union fee 100.00', 'Extra time 346.15']);
  });
});

it('a holiday that somebody worked adds a whole day of pay', () => {
  expect(paid([basic(18_600)], [holiday], { month: december })).toEqual(['Basic pay 18600.00', 'Work on a holiday 600.00']);
  expect(paid(raise(), [holiday])).toEqual(['Basic pay 19500.00', 'Work on a holiday 650.00']);
  expect(paid([basic(18_000)], [holiday], { joins: '2026-11-18' })).toEqual(['Basic pay 7800.00', 'Work on a holiday 600.00']);
});

describe('pay per hour', () => {
  it('is the hours and the free days of 8 hours, and extra time at twice the rate', () => {
    expect(paid([perHour(90)], [hours(8), extra(2)])).toEqual(['Basic pay 720.00', 'Extra time 360.00']);
    expect(paid([perHour(90)], [hours(9), extra(1)])).toEqual(['Basic pay 810.00', 'Extra time 180.00']);
    expect(paid([perHour(90), entry('rent', 40, '2026-01-01', PERCENT)], [hours(176), free(5)])).toEqual(['Basic pay 19440.00', 'House rent 7776.00']);
  });

  it('a holiday is a free day, and one that was worked is paid once more', () => {
    const inJanuary = { month: january };
    expect(paid([perHour(90)], [hours(0), free(1), holiday], inJanuary)).toEqual(['Basic pay 720.00', 'Work on a holiday 720.00']);
    expect(paid([perHour(90)], [hours(8), free(1)], inJanuary)).toEqual(['Basic pay 1440.00']);
    expect(paid([perHour(90)], [hours(0), free(1), holiday, extra(2)], inJanuary)).toEqual(['Basic pay 720.00', 'Extra time 360.00', 'Work on a holiday 720.00']);
  });

  it('is at the average rate of the days on which it is paid', () => {
    const rates = [perHour(90), perHour(100, '2026-11-16')];
    expect(paid(rates, [hours(200)])).toEqual(['Basic pay 19000.00']);
    expect(paid(rates, [hours(200), extra(4), holiday])).toEqual(['Basic pay 19000.00', 'Extra time 760.00', 'Work on a holiday 760.00']);
    expect(paid([perHour(90, '2026-11-10'), entry('union', 100, '2026-11-01')], [hours(100)])).toEqual(['Union fee 100.00', 'Basic pay 9000.00']);
  });

  it('stands beside pay per month', () => {
    const both = [perHour(90), entry('travel', 1_000, '2026-01-01')];
    expect(paid(both, [hours(200), unpaid(2), extra(4)])).toEqual(['Basic pay 18000.00', 'Travel 933.33', 'Extra time 757.33']);
    expect(paid(both, [hours(200), holiday])).toEqual(['Basic pay 18000.00', 'Travel 1000.00', 'Work on a holiday 753.33']);
  });
});

it('a deduction of the pay is its last amount of the month, in full', () => {
  const union = (amount: number, from = '2026-01-01', ends?: [string, string]) => entry('union', amount, from, { ends });
  expect(paid([basic(18_000), union(100), union(150, '2026-11-16')], [unpaid(15)])).toEqual(['Basic pay 9000.00', 'Union fee 150.00']);
  expect(paid([basic(18_000), union(100, '2026-01-01', ['2026-11-10', '2026-11-05'])])).toEqual(['Basic pay 18000.00', 'Union fee 100.00']);
  expect(paid([basic(18_000), union(100)], [], { joins: '2026-11-18' })).toEqual(['Basic pay 7800.00', 'Union fee 100.00']);
});

it('an income tax and a court order are deductions without a part', () => {
  expect(typedLines([amountOf('INCOME_TAX', 500), amountOf('COURT_ORDER', 2_000)], PARTS)).toMatchObject([
    { kind: 'INCOME_TAX', source: 'INPUT', componentId: null, name: 'Income tax', type: 'DEDUCTION', wageGroup: null }, { kind: 'COURT_ORDER', source: 'INPUT', componentId: null, name: 'Court order', type: 'DEDUCTION', wageGroup: null },
  ]);
});

it('typed amounts stand as they were typed, in that order', () => {
  const inputs = [amountOf('EARNING', 5_000, 'bonus'), amountOf('DEDUCTION', '1000.50', 'damage'), amountOf('ARREARS_BY_HAND', 750)];
  expect(typedLines([...inputs].reverse(), PARTS).map(({ amount, ...line }) => ({ ...line, amount: amount.toFixed(2) }))).toEqual([
    { kind: 'BONUS', source: 'INPUT', componentId: 'bonus', inputId: inputs[0].id, owedId: null, name: 'Festival bonus', type: 'EARNING', wageGroup: 'ALLOWANCE', countsForPt: false, taxable: true, amount: '5000.00', detail: null },
    { kind: 'DAMAGE', source: 'INPUT', componentId: 'damage', inputId: inputs[1].id, owedId: null, name: 'Damage', type: 'DEDUCTION', wageGroup: null, countsForPt: null, taxable: null, amount: '1000.50', detail: null },
    { kind: 'ARREARS_BY_HAND', source: 'INPUT', componentId: null, inputId: inputs[2].id, owedId: null, name: 'Arrears', type: 'EARNING', wageGroup: 'FULL', countsForPt: true, taxable: true, amount: '750.00', detail: null },
  ]);
});

it('a salary that is held makes no line, so the payslip stays as it is', () => {
  const held = { ...amountOf('ARREARS_BY_HAND', 1), kind: 'HOLD', amount: null } as const;
  expect(typedLines([held], PARTS)).toEqual([]);
  expect(typedLines([amountOf('EARNING', 500, 'bonus'), held], PARTS)).toHaveLength(1);
});

describe('a line says what it comes from', () => {
  const employed = { from: '2026-11-01', to: '2026-11-30' };

  it('pay per month, extra time and a holiday', () => {
    expect(linesOf(raise(), [unpaid(1.5), hours(200), extra(2), holiday]).map(({ kind, source, detail }) => ({ kind, source, detail }))).toEqual([
      {
        kind: 'BASIC', source: 'PAY',
        detail: { of: 'MONTH', amounts: [{ from: '2026-11-01', to: '2026-11-15', amount: '18000.00' }, { from: '2026-11-16', to: '2026-11-30', amount: '21000.00' }], monthDays: 30, employed, unpaidDays: '1.5', reduced: true },
      },
      { kind: 'EXTRA_TIME', source: 'RULE', detail: { of: 'EXTRA', pay: '18525.00', rate: '0.00', hours: '200', extraHours: '2' } },
      { kind: 'HOLIDAY_WORK', source: 'RULE', detail: { of: 'HOLIDAY', dayPay: '650.00', days: '1' } },
    ]);
  });

  it('pay per hour, and nothing for a deduction', () => {
    const lines = linesOf([perHour(90, '2026-11-10'), entry('union', 100, '2026-11-01')], [hours(100), free(0.5), extra(1.25)]);
    expect(lines.map(({ detail }) => detail)).toEqual([
      null,
      { of: 'HOURS', amounts: [{ from: '2026-11-10', to: '2026-11-30', amount: '90.00' }], employed, hours: '100', freeDays: '0.5', freeDayHours: 8, rate: '90.00' },
      { of: 'EXTRA', pay: '0.00', rate: '90.00', hours: '100', extraHours: '1.25' },
    ]);
  });
});

it('the rate of a line is the average over all days that are paid by the hour, to the paisa', () => {
  const rates = [perHour(90), perHour(100, '2026-11-11'), entry('rent', 33.33, '2026-01-01', PERCENT)];
  const lines = linesOf(rates, [hours(150), free(2), extra(3)]);
  // 90 for 10 days and 100 for 20 days: 96.666...
  expect(lines.map(({ name, amount, detail }) => [name, amount.toFixed(2), detail && 'rate' in detail && detail.rate])).toEqual([
    ['Basic pay', '16046.67', '96.67'], ['House rent', '5348.35', '32.22'], ['Extra time', '773.31', '128.89'],
  ]);
  expect(linesOf([perHour(90), perHour(100, '2026-11-16')], [hours(200)])[0].detail).toMatchObject({ rate: '95.00' });
  // Paid from the 16th only, beside pay for the whole month: half of it counts.
  const [, rent] = linesOf([perHour(90), entry('rent', 10, '2026-11-16', { payType: 'HOURLY' })], [hours(200)]);
  expect([rent.amount.toFixed(2), rent.detail]).toEqual(['1000.00', expect.objectContaining({ rate: '5.00' })]);
});

describe('the fingerprint of a payslip', () => {
  const RULES: RunRules = { DAYS_FROM: 'TYPED' };
  const lines = linesOf([basic(18_000), entry('union', 100, '2026-01-01')], [unpaid(1), amountOf('EARNING', 500, 'bonus')]);
  /** The same payslip, for somebody who is in PF and ESI, or in neither. */
  const statutoryFor = (company: typeof REGISTERED) => (personMonth(personWith([basic(18_000)], [], IN_BOTH), company, november) as PersonMonth).statutory;
  const statutory = statutoryFor(REGISTERED);
  const before = calcHash(RULES, lines, statutory);
  const withFirst = (more: Partial<MonthLine>) => [{ ...lines[0], ...more }, ...lines.slice(1)];

  it('is the same for the same lines in another order', () => {
    expect(before).toMatch(/^[0-9a-f]{64}$/);
    expect(calcHash(RULES, [...lines].reverse(), statutoryFor(REGISTERED))).toBe(before);
  });

  it('is another one when a part counts in another way for the taxes, or the company pays more to the welfare fund', () => {
    expect(calcHash(RULES, withFirst({ countsForPt: !lines[0].countsForPt }), statutory)).not.toBe(before);
    const taxes = { ...statutory.taxes, welfareEmployer: statutory.taxes.welfareEmployer.plus(40) };
    expect(calcHash(RULES, lines, { ...statutory, taxes })).not.toBe(before);
  });

  it('is another one with another name, number, input or rule', () => {
    const typedAgain = lines.map((line) => (line.inputId ? { ...line, inputId: 'another' } : line));
    const others = [
      calcHash(RULES, withFirst({ name: 'Wages' }), statutory),
      calcHash(RULES, withFirst({ amount: lines[0].amount.plus('0.01') }), statutory),
      calcHash(RULES, withFirst({ detail: { ...lines[0].detail!, unpaidDays: '2' } as MonthLine['detail'] }), statutory),
      calcHash(RULES, withFirst({ wageGroup: 'ALLOWANCE' }), statutory),
      calcHash(RULES, typedAgain, statutory),
      calcHash({ DAYS_FROM: 'OTHER' } as unknown as RunRules, lines, statutory),
    ];
    expect(new Set([before, ...others]).size).toBe(7);
  });

  it('is another one with other wages, amounts of the company, covers or values of the law', () => {
    const { pf, esi, wages, law } = statutory;
    const others = [
      statutoryFor({ ...REGISTERED, pfSince: null, esiSince: null }), { ...statutory, wages: wages.plus('0.01') }, { ...statutory, esi: { ...esi!, employer: esi!.employer.plus(1) } },
      { ...statutory, pf: { ...pf!, cover: { ...pf!.cover, employeeOn: 'FULL_PAY' as const } } }, { ...statutory, law: { ...law, PF_RATE: '2027-01-01' } },
    ];
    expect(new Set([before, ...others.map((other) => calcHash(RULES, lines, other))]).size).toBe(6);
  });
});

describe('what is typed for a last pay', () => {
  const lines = () => typedLines([amountOf('PAY_BEFORE', 54_000), amountOf('EARLIER_PAY', 18_000), amountOf('NOTICE_PAY', 18_000), amountOf('GRATUITY', 50_000)], PARTS);

  it('is notice pay and gratuity, which count for no wages; a pay of before is only a number', () => {
    expect(lines()).toMatchObject([
      { kind: 'NOTICE_PAY', name: 'Notice pay', type: 'EARNING', wageGroup: 'NEVER', countsForPt: true, taxable: true, componentId: null },
      { kind: 'GRATUITY', name: 'Gratuity', type: 'EARNING', wageGroup: 'NEVER', countsForPt: false, taxable: true, componentId: null },
    ]);
  });

  it('is paid whole when a second run has nothing but the gratuity', () => {
    const [gratuity] = lines().slice(1);
    const [law, day] = [REGISTERED.law, december.end];
    const statutory = statutoryOf([gratuity], new Prisma.Decimal(18_000), { pf: { cover: 'PF_AND_PENSION', employeeOn: 'CEILING', employerOn: 'CEILING' }, esi: true }, law, day);
    expect([gratuity.amount.toFixed(2), statutory.wages.toNumber(), statutoryLines(statutory, law, day)]).toEqual(['50000.00', 0, []]);
  });
});
