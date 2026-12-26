import { Prisma } from '@prisma/client';
import { PAY_LAW } from '../../hr-settings/law-rows.testing';
import type { PricedEntry } from '../pay-amounts';
import { entry } from '../pay-entries.testing';
import { payMonth } from '../month-pay';
import { formatDay, parseDay } from '../pay-lines';
import { monthStart } from '../pay-months';
import { pfAdminCharge } from '../statutory/contributions';
import { amountOf, COMPANY, december, esiFrom, IN_BOTH, january, missedOf, november, numberOf, PARTS, personWith, pfFrom, REGISTERED } from './month.testing';
import type { MonthLine } from './month-lines';
import { type MonthPerson, missingPf, type PersonMonth, personMonth, periodsWithoutExtras, worksOf } from './person-month';
import { numbersFor } from './typed-inputs';

const HOURLY = { payType: 'HOURLY' } as const;
const PERCENT = { unit: 'PERCENT' } as const;
const basic = (from = '2026-01-01', more: Parameters<typeof entry>[3] = {}) => entry('basic', 18_000, from, more);
const until = (day: string) => ({ ends: [day, day] as [string, string] });
const INPUTS = '/hr/payroll/runs/2026-11?part=Inputs&open=asha';
const [JOB, SALARY] = ['job', 'salary'].map((tab) => `/hr/employees/asha?tab=${tab}`);

/** The problem, or the names of the lines; null: not in the run. */
function outcome(person: MonthPerson, month = november) {
  const result = personMonth(person, COMPANY, month);
  if (!result) return null;
  return 'problem' in result ? result.problem : result.lines.map(({ name }) => name);
}
const codeOf = (...of: Parameters<typeof outcome>) => (outcome(...of) as { code: string } | null)?.code;

it('somebody with pay gets the lines of the pay and then what was typed', () => {
  expect(outcome(personWith([basic()], [amountOf('EARNING', 500, 'bonus'), numberOf('UNPAID_DAYS', 1)]))).toEqual(['Basic pay', 'Festival bonus']);
});

it('the payslips of a month add up', () => {
  const start = '2026-01-01';
  const three = [entry('basic', 14_000, start), entry('house', 6_000, start), entry('travel', 2_000, start)];
  const devi = [numberOf('HOURS', 176), numberOf('EXTRA_HOURS', 4), numberOf('FREE_DAYS', 5), numberOf('HOLIDAYS_WORKED', 1)];
  const people = [
    personWith([entry('basic', 22_000, start)], [numberOf('UNPAID_DAYS', 2)]),
    personWith([basic()], [], { joiningDate: parseDay('2026-11-18') }),
    personWith([basic(), entry('basic', 21_000, '2026-11-16')], [numberOf('UNPAID_DAYS', 1)]),
    personWith([entry('basic', 90, start, HOURLY)], devi, HOURLY),
    personWith(three, [numberOf('UNPAID_DAYS', 2), amountOf('EARNING', 5_000, 'bonus'), amountOf('DEDUCTION', 1_000, 'damage')]),
  ];
  const lines = people.map((person) => (personMonth(person, COMPANY, november) as { lines: MonthLine[] }).lines);
  const sumOf = (some: MonthLine[], type: MonthLine['type']) => some.reduce((sum, line) => (line.type === type ? sum.plus(line.amount) : sum), new Prisma.Decimal(0));
  const net = (some: MonthLine[]) => sumOf(some, 'EARNING').minus(sumOf(some, 'DEDUCTION')).toFixed(2);
  expect(lines.map(net)).toEqual(['20533.33', '7800.00', '18850.00', '20880.00', '24533.34']);
  expect([sumOf(lines.flat(), 'EARNING').toFixed(2), sumOf(lines.flat(), 'DEDUCTION').toFixed(2), net(lines.flat())]).toEqual(['93596.67', '1000.00', '92596.67']);
});

describe('who is not in the run', () => {
  it.each([
    ['joins later', { joiningDate: parseDay('2026-12-01') }],
    ['left before', { status: 'EXITED', exitDate: parseDay('2026-10-31') }],
    ['not paid through payroll from this month on', { notPaidFrom: parseDay('2026-11-01') }],
    ['the same, with an old last day', { notPaidFrom: parseDay('2026-10-01'), exitDate: parseDay('2026-10-31') }],
  ] as [string, Partial<MonthPerson>][])('%s', (_name, more) => expect(outcome(personWith([basic()], [], more))).toBeNull());

  it('but somebody is who is not paid through payroll from the next month on', () => {
    expect(outcome(personWith([basic()], [], { notPaidFrom: parseDay('2026-12-01') }))).toEqual(['Basic pay']);
  });

  it('nor somebody who left long ago and has no pay any more', () => {
    expect(outcome(personWith([], [], { status: 'EXITED' }))).toBeNull();
    expect(outcome(personWith([], [], { exitDate: parseDay('2026-10-31') }))).toBeNull();
  });
});

describe('what has to be put right first', () => {
  it('the last working day', () => {
    expect(outcome(personWith([basic()], [], { exitDate: parseDay('2026-10-31') }))).toEqual({ code: 'LAST_DAY_IN_PAST', text: 'Still active, but the last working day is in the past.', link: JOB });
    const left = { code: 'LEFT_WITHOUT_LAST_DAY', text: 'Has left, but no last working day is set.', link: JOB };
    expect(outcome(personWith([basic()], [], { status: 'EXITED' }))).toEqual(left);
    expect(outcome(personWith([basic()], [], { isActive: false }))).toEqual(left);
  });

  it('something typed for somebody who is not here, or not paid here', () => {
    const typed = [amountOf('EARNING', 500, 'bonus')];
    const bala = { name: 'Bala Kumar' };
    expect(outcome(personWith([basic()], typed, { ...bala, status: 'EXITED', exitDate: parseDay('2026-10-31') }))).toEqual({
      code: 'INPUT_DOES_NOT_FIT', text: 'Something is typed for November 2026, but Bala Kumar does not work here then. Take it out.', link: INPUTS,
    });
    expect(outcome(personWith([basic()], typed, { ...bala, notPaidFrom: parseDay('2026-11-01') }))).toEqual({
      code: 'INPUT_DOES_NOT_FIT', text: 'Something is typed for November 2026, but Bala Kumar is not paid through payroll then. Take it out.', link: INPUTS,
    });
  });

  it('the facts of a person are not told to others: the sentence is the same for whoever is not in the month', () => {
    const typed = [amountOf('EARNING', 500, 'bonus')];
    const text = (more: Partial<MonthPerson>) => {
      const result = personMonth(personWith([basic()], typed, { name: 'Bala Kumar', ...more }), COMPANY, november, false);
      return result && 'problem' in result && result.problem.text;
    };
    const same = 'Something is typed for November 2026, but Bala Kumar is not in the payroll then. Take it out.';
    expect(text({ notPaidFrom: parseDay('2026-11-01') })).toBe(same);
    expect(text({ status: 'EXITED', exitDate: parseDay('2026-10-31') })).toBe(same);
  });

  it('a number that no longer fits', () => {
    const leaves = { exitDate: parseDay('2026-11-10') };
    expect(outcome(personWith([basic()], [numberOf('UNPAID_DAYS', 20)], leaves))).toEqual({
      code: 'INPUT_DOES_NOT_FIT', text: '20 unpaid days are typed. Type 0.5 to 10 days, whole or half. Asha Rao works here on 10 days of November 2026.', link: INPUTS,
    });
    expect(outcome(personWith([basic()], [numberOf('HOLIDAYS_WORKED', 1)], { jobLines: [{ validFrom: null, legalGroup: 'MANAGER' }] }))).toMatchObject({
      code: 'INPUT_DOES_NOT_FIT', text: expect.stringMatching(/^1 holiday worked is typed\. This does not count for Asha Rao: managers/),
    });
    const toHourly = [basic(), entry('basic', 90, '2026-11-01', HOURLY)];
    expect(outcome(personWith(toHourly, [numberOf('UNPAID_DAYS', 2)], HOURLY))).toMatchObject({ code: 'INPUT_DOES_NOT_FIT', text: '2 unpaid days are typed. This does not count for Asha Rao, who is paid per hour.' });
  });

  it('no pay', () => {
    expect(outcome(personWith([]))).toEqual({ code: 'NO_PAY_LINES', text: 'No pay is set for November 2026.', link: SALARY });
    expect(codeOf(personWith([entry('union', 100, '2026-01-01')]))).toBe('NO_PAY_LINES');
    expect(codeOf(personWith([basic('2026-12-01')]))).toBe('NO_PAY_LINES');
    // An amount of 0 was typed: that is pay.
    expect(outcome(personWith([entry('basic', 0, '2026-01-01')]))).toEqual(['Basic pay']);
  });

  it('a deduction of the payroll of before', () => {
    expect(outcome(personWith([basic(), entry('pf', 1_800, '2026-01-01')]))).toEqual({ code: 'OLD_PART', text: '"PF" is a deduction of the payroll of before. End it before November 2026.', link: SALARY });
    expect(outcome(personWith([basic()], [amountOf('DEDUCTION', 1_800, 'pf')]))).toEqual({ code: 'OLD_PART', text: '"PF" is a deduction of the payroll of before. Take it out.', link: INPUTS });
    expect(outcome(personWith([basic(), entry('pf', 1_800, '2026-01-01', until('2026-10-31'))]))).toEqual(['Basic pay']);
  });

  it('a part without a kind', () => {
    const problem = { code: 'PART_NOT_SET', text: '"Special pay" has no kind yet.', link: '/hr/payroll/components' };
    expect(outcome(personWith([basic(), entry('special', 500, '2026-01-01')]))).toEqual(problem);
    expect(outcome(personWith([basic()], [amountOf('EARNING', 500, 'special')]))).toEqual(problem);
  });

  it('a deduction per hour', () => {
    expect(outcome(personWith([basic(), entry('union', 1, '2026-01-01', HOURLY)]))).toEqual({
      code: 'HOURLY_DEDUCTION', text: '"Union fee" is typed per hour. A deduction is always per month now: set it again.', link: SALARY,
    });
  });

  it('pay that changes between per month and per hour inside the month', () => {
    const problem = {
      code: 'CHANGE_ON_FIRST', text: 'The pay changes between per month and per hour on 16 November 2026. With typed days it can change only on the first of a month.', link: SALARY,
    };
    const toHourly = [basic(), entry('basic', 90, '2026-11-16', HOURLY)];
    expect(outcome(personWith(toHourly, [numberOf('HOURS', 80)]))).toEqual(problem);
    // Whoever joins on that day has only one kind of pay.
    expect(outcome(personWith(toHourly, [numberOf('HOURS', 80)], { joiningDate: parseDay('2026-11-16') }))).toEqual(['Basic pay']);
  });

  it('hours that are missing', () => {
    const perHour = [entry('basic', 90, '2026-01-01', HOURLY)];
    expect(outcome(personWith(perHour))).toEqual({ code: 'HOURS_MISSING', text: 'Paid per hour, and no hours are typed. Type 0 when there were none.', link: INPUTS });
    expect(outcome(personWith(perHour, [numberOf('HOURS', 0)]))).toEqual(['Basic pay']);
    const rate = { code: 'HOURS_MISSING', text: 'Extra hours are typed without normal hours, and their rate is the pay divided by them.', link: INPUTS };
    expect(outcome(personWith([basic()], [numberOf('EXTRA_HOURS', 2)]))).toEqual(rate);
    expect(outcome(personWith([basic()], [numberOf('EXTRA_HOURS', 2), numberOf('HOURS', 0)]))).toEqual(rate);
    expect(outcome(personWith(perHour, [numberOf('EXTRA_HOURS', 2), numberOf('HOURS', 0)]))).toEqual(['Basic pay', 'Extra time']);
  });

  it('the first of two', () => {
    const [pf, special] = [entry('pf', 1_800, '2026-01-01'), entry('special', 500, '2026-01-01')];
    const [union, change] = [entry('union', 1, '2026-01-01', HOURLY), entry('basic', 90, '2026-11-16', HOURLY)];
    expect(codeOf(personWith([basic()], [numberOf('UNPAID_DAYS', 1)], { exitDate: parseDay('2026-10-31') }))).toBe('LAST_DAY_IN_PAST');
    expect(codeOf(personWith([], [numberOf('UNPAID_DAYS', 31)]))).toBe('INPUT_DOES_NOT_FIT');
    expect(codeOf(personWith([pf]))).toBe('NO_PAY_LINES');
    expect(codeOf(personWith([basic(), special, pf]))).toBe('OLD_PART');
    expect(codeOf(personWith([basic(), union, special]))).toBe('PART_NOT_SET');
    expect(codeOf(personWith([basic(), change, union]))).toBe('HOURLY_DEDUCTION');
    expect(codeOf(personWith([basic(), change]))).toBe('CHANGE_ON_FIRST');
  });
});

describe('days without pay', () => {
  const daysWithoutPay = (...of: Parameters<typeof personWith>) => {
    const result = personMonth(personWith(...of), COMPANY, january);
    return result && 'lines' in result ? result.daysWithoutPay : result?.problem.code;
  };
  const rent = entry('rent', 40, '2026-01-01', PERCENT);

  it('are the days on which somebody works here and has no earning', () => {
    expect(daysWithoutPay([basic()])).toBe(0);
    expect(daysWithoutPay([basic('2027-01-10'), entry('union', 100, '2026-01-01')])).toBe(9);
    expect(daysWithoutPay([basic('2027-01-10')], [], { joiningDate: parseDay('2027-01-08') })).toBe(2);
  });

  it('do not stop pay per hour that begins inside the month', () => {
    const result = personMonth(personWith([entry('basic', 90, '2026-11-10', HOURLY), entry('union', 100, '2026-11-01')], [numberOf('HOURS', 100)]), COMPANY, november);
    expect(result).toMatchObject({ daysWithoutPay: 9, lines: [{ name: 'Basic pay' }, { name: 'Union fee' }] });
  });

  it('a percentage is no earning on a day without the other part', () => {
    expect(daysWithoutPay([basic('2026-01-01', until('2026-12-31')), rent])).toBe('NO_PAY_LINES');
    expect(daysWithoutPay([basic('2026-01-01', until('2027-01-10')), rent])).toBe(21);
    expect(daysWithoutPay([entry('basic', 90, '2027-01-10', HOURLY), entry('rent', 40, '2027-01-01', PERCENT)], [numberOf('HOURS', 100)])).toBe(9);
  });
});

describe('what can be typed for a person', () => {
  const takes = (...of: Parameters<typeof personWith>) => numbersFor(worksOf(personWith(...of), PARTS, january)!);
  const FOR_ALL = ['HOURS', 'EXTRA_HOURS', 'HOLIDAYS_WORKED'];

  it('depends on the earnings, and without any on how the person is paid', () => {
    expect(takes([basic()])).toEqual(['UNPAID_DAYS', ...FOR_ALL]);
    expect(takes([entry('basic', 90, '2026-01-01', HOURLY), entry('union', 100, '2026-01-01')])).toEqual([...FOR_ALL, 'FREE_DAYS']);
    expect(takes([])).toEqual(['UNPAID_DAYS', ...FOR_ALL]);
    expect(takes([], [], HOURLY)).toEqual([...FOR_ALL, 'FREE_DAYS']);
  });

  it('has no extras only for a manager or traveller of the whole month', () => {
    const group = (validFrom: string | null, legalGroup: 'WORKER' | 'MANAGER' | 'TRAVELLING') => ({ validFrom: validFrom ? parseDay(validFrom) : null, legalGroup });
    expect(takes([basic()], [], { jobLines: [group(null, 'WORKER'), group('2027-01-28', 'MANAGER')] })).toContain('EXTRA_HOURS');
    expect(takes([basic()], [], { jobLines: [group(null, 'MANAGER')] })).toEqual(['UNPAID_DAYS']);
    expect(takes([basic()], [], { jobLines: [group(null, 'MANAGER'), group('2027-01-10', 'TRAVELLING')] })).toEqual(['UNPAID_DAYS']);
    // Hours typed before somebody became a manager stay.
    const typed = [numberOf('HOURS', 150), numberOf('EXTRA_HOURS', 4)];
    expect(outcome(personWith([basic()], typed, { jobLines: [group(null, 'WORKER'), group('2027-01-20', 'MANAGER')] }), january)).toEqual(['Basic pay', 'Extra time']);
  });

  it('says on which days the extras do not count, when the group changes inside the month', () => {
    const group = (validFrom: string | null, legalGroup: 'WORKER' | 'MANAGER' | 'TRAVELLING') => ({ validFrom: validFrom ? parseDay(validFrom) : null, legalGroup });
    const periods = (jobLines: MonthPerson['jobLines'], more: Partial<MonthPerson> = {}) =>
      periodsWithoutExtras(personWith([basic()], [], { jobLines, ...more }), january).map(({ first, last }) => `${formatDay(first)} to ${formatDay(last)}`);
    expect(periods([group(null, 'WORKER'), group('2027-01-28', 'MANAGER')])).toEqual(['2027-01-28 to 2027-01-31']);
    expect(periods([group(null, 'MANAGER'), group('2027-01-28', 'WORKER')])).toEqual(['2027-01-01 to 2027-01-27']);
    expect(periods([group(null, 'MANAGER'), group('2027-01-10', 'WORKER'), group('2027-01-20', 'TRAVELLING')])).toEqual(['2027-01-01 to 2027-01-09', '2027-01-20 to 2027-01-31']);
    // From one group without extras to the other is one period.
    expect(periods([group(null, 'WORKER'), group('2027-01-10', 'MANAGER'), group('2027-01-20', 'TRAVELLING')])).toEqual(['2027-01-10 to 2027-01-31']);
    // Only the days on which the person works here.
    expect(periods([group(null, 'WORKER'), group('2027-01-28', 'MANAGER')], { exitDate: parseDay('2027-01-29') })).toEqual(['2027-01-28 to 2027-01-29']);
    expect(periods([group(null, 'WORKER'), group('2027-01-28', 'MANAGER')], { exitDate: parseDay('2027-01-20') })).toEqual([]);
    expect(periods([group(null, 'WORKER')])).toEqual([]);
  });

  it('is nothing for somebody who is not here', () => expect(worksOf(personWith([basic()], [], { joiningDate: parseDay('2027-02-01') }), PARTS, january)).toBeNull());

  it('counts the days here', () => {
    expect(worksOf(personWith([basic()], [], { joiningDate: parseDay('2027-01-20') }), PARTS, january)).toEqual({
      name: 'Asha Rao', month: january.start, days: 12, perMonth: true, perHour: false, noExtras: false,
    });
  });
});

/** In a company that is registered for both, somebody who is in both. */
const inBoth = (entries: PricedEntry[], inputs: MonthPerson['inputs'] = [], more: Partial<MonthPerson> = {}) => personWith(entries, inputs, { ...IN_BOTH, ...more });
const payslip = (person: MonthPerson, month = november, company = REGISTERED) => personMonth(person, company, month) as PersonMonth;
const sumOf = (amounts: Prisma.Decimal[]) => amounts.reduce((sum, amount) => sum.plus(amount), new Prisma.Decimal(0));
const netOf = ({ lines }: PersonMonth) => sumOf(lines.map(({ type, amount }) => (type === 'EARNING' ? amount : amount.negated()))).toFixed(2);
const deductionsOf = ({ lines }: PersonMonth) => lines.filter(({ type }) => type === 'DEDUCTION').map(({ name, amount }) => `${name} ${amount.toFixed(2)}`);

describe('what counts for PF and ESI', () => {
  const statutory = (...of: Parameters<typeof payslip>) => {
    const { wages, pf, esi } = payslip(...of).statutory;
    return [wages.toString(), pf?.employee.toNumber(), esi && `${esi.employee} + ${esi.employer}`];
  };
  const start = '2026-01-01';

  it('unpaid days first, and what is typed for the month too', () => {
    const three = [entry('basic', 14_000, start), entry('house', 6_000, start), entry('travel', 2_000, start)];
    expect(statutory(inBoth(three, [numberOf('UNPAID_DAYS', 2)]))).toEqual(['13066.67', 1_568, '99 + 425']);
    expect(statutory(inBoth([basic()], [amountOf('EARNING', 20_000, 'bonus')]))).toEqual(['19000', 2_280, '143 + 618']);
    expect(statutory(inBoth([basic()], [amountOf('ARREARS_BY_HAND', 2_000)]))).toEqual(['20000', 2_400, '150 + 650']);
  });

  it('extra time as an allowance, and work on a holiday in full', () => {
    expect(statutory(inBoth([basic()], [numberOf('HOURS', 208), numberOf('EXTRA_HOURS', 2)]))).toEqual(['18000', 2_160, '135 + 585']);
    expect(statutory(inBoth([entry('basic', 18_600, start)], [numberOf('HOLIDAYS_WORKED', 1)]), december)).toEqual(['19200', 2_304, '144 + 624']);
  });

  it('whoever is above the limit of ESI stays in until the end of the half-year', () => {
    const person = inBoth([entry('basic', 23_000, start)], [], { esiCovers: [esiFrom('2026-10', 'IN'), esiFrom('2027-01', 'UNTIL_PERIOD_END', '2027-03-31')] });
    expect([payMonth(2027, 3), payMonth(2027, 4)].map((month) => statutory(person, month))).toEqual([['23000', 2_760, '173 + 748'], ['23000', 2_760, null]]);
  });

  it('the wages of a whole month decide whether the employee pays ESI, by the law of the last day of the month', () => {
    // Paid for 15 of 30 days. On the 15th the law lets nobody off yet.
    const leaves = { exitDate: parseDay('2026-11-15') };
    expect(statutory(inBoth([entry('basic', 4_576, start)], [], leaves))).toEqual(['2288', 275, '0 + 75']);
    expect(statutory(inBoth([entry('basic', 4_577, start)], [], leaves))[2]).toBe('18 + 75');
    expect(deductionsOf(payslip(inBoth([entry('basic', 4_576, start)])))).toEqual(['PF 549.00']);
    // The last amount of the month is the whole month that counts.
    expect(statutory(inBoth([entry('basic', 4_000, start), entry('basic', 9_000, '2026-11-16')]))[2]).toBe('49 + 212');
  });
});

it('November of five people, with what the company pays on top', () => {
  const start = '2026-01-01';
  const ofChitra = [numberOf('HOURS', 176), numberOf('EXTRA_HOURS', 4), numberOf('FREE_DAYS', 5), numberOf('HOLIDAYS_WORKED', 1)];
  const five = [
    inBoth([entry('basic', 14_000, start), entry('house', 6_000, start), entry('travel', 2_000, start)], [numberOf('UNPAID_DAYS', 2)]),
    inBoth([entry('basic', 40_000, start)], [numberOf('UNPAID_DAYS', 3)], { esiCovers: [esiFrom('2026-10', 'OUT')] }),
    inBoth([entry('basic', 90, start, HOURLY)], ofChitra, HOURLY),
    inBoth([basic()], [amountOf('DEDUCTION', 8_000, 'damage')]),
    inBoth([basic()], [amountOf('COURT_ORDER', 2_000), amountOf('INCOME_TAX', 500)], { pfCovers: [pfFrom('2026-10', 'PF_ONLY')] }),
  ].map((person) => payslip(person));
  expect(five.map(deductionsOf)).toEqual([
    ['PF 1568.00', 'ESI 99.00'], ['PF 3000.00'], ['PF 2419.00', 'ESI 152.00'], ['PF 2160.00', 'ESI 135.00', 'Damage 6705.00'], ['PF 2160.00', 'ESI 135.00', 'Income tax 500.00', 'Court order 2000.00'],
  ]);
  expect(five.map(netOf)).toEqual(['18866.34', '33000.00', '18309.00', '9000.00', '13205.00']);
  expect(five[3].lines.at(-1)!.detail).toEqual({ of: 'CUT', asked: '8000.00', left: '1295.00', percent: 50 });
  expect(five[2].statutory.wages.toNumber()).toBe(20_160);

  const totalOf = (type: string) => sumOf(five.flatMap(({ lines }) => lines.filter((line) => line.type === type).map(({ amount }) => amount))).toFixed(2);
  expect([totalOf('EARNING'), totalOf('DEDUCTION')]).toEqual(['113413.34', '21033.00']);
  const pf = five.flatMap(({ statutory }) => statutory.pf ?? []);
  const company = [sumOf(pf.map(({ employer }) => employer)), sumOf(pf.map(({ pension }) => pension)), sumOf(pf.map(({ insurance }) => insurance)), sumOf(five.flatMap(({ statutory }) => statutory.esi?.employer ?? []))];
  const admin = pfAdminCharge(sumOf(pf.map(({ wages }) => wages)), PAY_LAW, november.end);
  expect([...company, admin, sumOf([...company, admin])].map(Number)).toEqual([4_958, 6_349, 471, 2_251, 500, 14_529]);
});

describe('the deductions of a payslip', () => {
  it('in full, then what is owed, then the others as they were typed', () => {
    const owed = [{ id: 'left over', month: monthStart('2026-10'), componentId: 'damage', open: new Prisma.Decimal(300) }];
    const person = inBoth([basic(), entry('union', 100, '2026-11-01', { on: '2026-11-20' })], [amountOf('DEDUCTION', 200, 'damage'), amountOf('INCOME_TAX', 400)], { owed });
    const { lines } = payslip(person);
    expect(lines.map(({ name, amount, source }) => `${source} ${name} ${amount}`)).toEqual([
      'PAY Basic pay 18000', 'RULE PF 2160', 'RULE ESI 135', 'INPUT Income tax 400', 'OWED Damage 300', 'INPUT Damage 200', 'PAY Union fee 100',
    ]);
  });

  it('by the share of the pay that the law allows for the month', () => {
    const company = { ...COMPANY, law: [...PAY_LAW, { state: '', key: 'DEDUCTIONS_LIMIT', validFrom: parseDay('2026-11-30'), value: { percent: 40 } }] };
    const { lines, notes } = payslip(personWith([basic()], [amountOf('COURT_ORDER', 7_200.01), amountOf('DEDUCTION', 1, 'damage')]), november, company);
    expect(lines.at(-1)!.detail).toMatchObject({ left: '1.00', percent: 40 });
    expect(notes.map(({ text }) => text)).toEqual(['₹7,200.01 of PF, ESI, tax and court orders are taken in full. That is more than 40% of the pay, so nothing else is taken.']);
  });
});

describe('PF and ESI that nobody has decided about', () => {
  const problemOf = (more: Partial<MonthPerson>, company = REGISTERED, tellsFacts = true) => {
    const result = personMonth(personWith([basic()], [], more), company, november, tellsFacts);
    return result && 'problem' in result ? result.problem : null;
  };

  it('has to be decided first', () => {
    const problem = (scheme: string) => ({ code: 'NOT_DECIDED', text: `Nobody has decided yet whether Asha Rao is in ${scheme}.`, link: SALARY });
    expect(problemOf({ esiCovers: IN_BOTH.esiCovers })).toEqual(problem('PF'));
    expect(problemOf({ pfCovers: IN_BOTH.pfCovers })).toEqual(problem('ESI'));
    // The first decision holds for the months before it.
    expect(problemOf({ pfCovers: [pfFrom('2027-01', 'OUT')], esiCovers: [esiFrom('2027-01', 'OUT')] })).toBeNull();
  });

  it('is not told to others: the sentence is the same for both', () => {
    const same = { code: 'NOT_DECIDED', text: 'Something about Asha Rao is not decided yet. The Owner and HR see what it is.', link: SALARY };
    expect([{ esiCovers: IN_BOTH.esiCovers }, { pfCovers: IN_BOTH.pfCovers }, {}].map((more) => problemOf(more, REGISTERED, false))).toEqual([same, same, same]);
  });

  it('is asked only when the company was registered by the last day of the person', () => {
    const since = (day: string) => ({ ...COMPANY, pfSince: parseDay(day), esiSince: parseDay(day) });
    expect(problemOf({}, COMPANY)).toBeNull();
    expect(problemOf({ exitDate: parseDay('2026-11-15') }, since('2026-11-20'))).toBeNull();
    expect(problemOf({ exitDate: parseDay('2026-11-20') }, since('2026-11-20'))).not.toBeNull();
    // Then the whole month counts.
    expect(deductionsOf(payslip(inBoth([basic()]), november, since('2026-11-20')))).toEqual(['PF 2160.00', 'ESI 135.00']);
  });
});

describe('PF of an earlier month', () => {
  const none = new Prisma.Decimal(0);
  const NOTHING = { employee: none, pension: none, employer: none, insurance: none };
  const finished = [{ month: monthStart('2027-01'), wages: new Prisma.Decimal(18_000), pf: NOTHING }];
  const february = payMonth(2027, 2);
  const INPUTS_OF_FEBRUARY = '/hr/payroll/runs/2027-02?part=Inputs&open=asha';

  it('is a line of 0 when the company pays it, and the share of the employee with the consent', () => {
    const detail = { of: 'PF_MISSED', month: '2027-01', wages: '18000.00', employee: '2160.00', pension: '1499.00', employer: '661.00', insurance: '90.00' };
    const lineWith = (consent: string | null) => payslip(inBoth([basic()], [missedOf('2027-01', consent)], { finished }), february).lines.filter(({ kind }) => kind === 'PF_MISSED');
    const line = { source: 'INPUT', componentId: null, inputId: expect.any(String), owedId: null, name: 'PF of January 2027', type: 'DEDUCTION', wageGroup: null };
    expect(lineWith(null)).toEqual([{ ...line, kind: 'PF_MISSED', amount: none, detail: { ...detail, paidBy: 'COMPANY', consent: null } }]);
    expect(lineWith('PF/12')).toEqual([{ ...line, kind: 'PF_MISSED', amount: new Prisma.Decimal(2_160), detail: { ...detail, paidBy: 'EMPLOYEE', consent: 'PF/12' } }]);
  });

  it('has to be taken out when nothing is missing any more', () => {
    const problem = { code: 'INPUT_DOES_NOT_FIT', text: 'PF of January 2027 is typed, but nothing is missing for that month any more. Take it out.', link: INPUTS_OF_FEBRUARY };
    const taken = [{ ...finished[0], pf: { ...NOTHING, employee: new Prisma.Decimal(2_160) } }];
    for (const more of [{ finished: [] }, { finished: taken }]) expect(personMonth(inBoth([basic()], [missedOf('2027-01')], more), REGISTERED, february)).toEqual({ problem });
  });

  it('is missing only when the company was registered while the person worked there', () => {
    const missing = (more: Partial<MonthPerson> = {}) => missingPf(inBoth([basic()], [], { finished, ...more }), { ...REGISTERED, pfSince: parseDay('2027-01-20') }, monthStart('2027-01'))?.employee.toNumber();
    expect([missing(), missing({ exitDate: parseDay('2027-01-15') }), missing({ finished: [] })]).toEqual([2_160, undefined, undefined]);
    const december = { ...finished[0], month: monthStart('2026-12'), wages: new Prisma.Decimal(10_000) };
    expect(missing({ finished: [december, ...finished] })).toBe(2_160);
  });
});

describe('amounts that do not fit into a payslip', () => {
  const problem = { code: 'INPUT_DOES_NOT_FIT', text: 'The amounts for January 2027 are too large for a payslip. Look at the hours and amounts that are typed.', link: '/hr/payroll/runs/2027-01?part=Inputs&open=asha' };
  const start = '2026-01-01';

  it('are a problem of the person: one line, or all of them together', () => {
    // 7,000,000 for a hundredth of an hour, at twice that for 744 hours.
    expect(outcome(personWith([entry('basic', 7_000_000, start)], [numberOf('HOURS', '0.01'), numberOf('EXTRA_HOURS', 744)]), january)).toEqual(problem);
    expect(outcome(personWith([entry('basic', 600_000_000, start), entry('house', 600_000_000, start)]), january)).toEqual(problem);
    expect(outcome(personWith([basic()], [amountOf('INCOME_TAX', '999999999.99'), amountOf('COURT_ORDER', '0.01')]), january)).toEqual(problem);
    expect(outcome(personWith([entry('basic', '999999999.99', start)]), january)).toEqual(['Basic pay']);
  });
});

it('the pages of a run of the Owner open by its id, and those of the run of HR by the month', () => {
  const person = personWith([entry('basic', 100, '2026-01-01', HOURLY)]);
  expect(personMonth(person, COMPANY, november)).toMatchObject({ problem: { code: 'HOURS_MISSING', link: INPUTS } });
  expect(personMonth(person, COMPANY, { ...november, ownRunId: 'own-1' })).toMatchObject({ problem: { code: 'HOURS_MISSING', link: '/hr/payroll/runs/own-1?part=Inputs&open=asha' } });
});

describe('what HR should look at', () => {
  const notesOf = (...of: Parameters<typeof payslip>) => payslip(...of).notes;
  const texts = (...of: Parameters<typeof payslip>) => notesOf(...of).map(({ text }) => text);

  it('is what is taken above half of the pay, and more than the pay', () => {
    const over = (amount: string) => `₹${amount} of PF, ESI, tax and court orders are taken in full. That is more than 50% of the pay, so nothing else is taken.`;
    expect(notesOf(inBoth([basic()], [amountOf('COURT_ORDER', 8_000)]))).toEqual([{ code: 'OVER_HALF', text: over('10,295'), link: INPUTS, onlyHr: false }]);
    expect(notesOf(inBoth([basic()], [amountOf('INCOME_TAX', 20_000)]))).toEqual([
      { code: 'NEGATIVE_NET', text: '₹4,295 more is taken than there is pay. Change what is typed for this month.', link: INPUTS, onlyHr: false },
      { code: 'OVER_HALF', text: over('22,295'), link: INPUTS, onlyHr: false },
    ]);
    // Exactly half, and exactly the pay with a refunded bill in it.
    expect(notesOf(inBoth([basic()], [amountOf('INCOME_TAX', 6_705)]))).toEqual([]);
    expect(notesOf(personWith([entry('bills', 500, '2026-01-01')], [amountOf('COURT_ORDER', 500)]), november, COMPANY).map(({ code }) => code)).toEqual(['OVER_HALF']);
  });

  it('is a change of PF, pension or ESI since the month before, and one about ESI is only for the Owner and HR', () => {
    const [pf, both, out] = [pfFrom('2026-10', 'PF_ONLY'), pfFrom('2026-10', 'PF_AND_PENSION'), pfFrom('2026-10', 'OUT')];
    const change = (before: typeof pf, now: MonthPerson['pfCovers'][number]['cover']) => notesOf(inBoth([basic()], [], { pfCovers: [before, pfFrom('2026-11', now)] }));
    const note = (text: string, onlyHr = false) => [{ code: 'COVER_CHANGED', text, link: SALARY, onlyHr }];
    expect([change(out, 'PF_AND_PENSION'), change(out, 'PF_ONLY'), change(both, 'OUT')]).toEqual([note('In PF from this month on.'), note('In PF from this month on.'), note('Not in PF any more from this month on.')]);
    expect([change(both, 'PF_ONLY'), change(pf, 'PF_AND_PENSION'), change(pf, 'PF_ONLY')]).toEqual([note('Pension has ended.'), note('In pension from this month on.'), []]);

    const esi = (...esiCovers: MonthPerson['esiCovers']) => notesOf(inBoth([basic()], [], { esiCovers }));
    expect(esi(esiFrom('2026-10', 'OUT'), esiFrom('2026-11', 'IN'))).toEqual(note('In ESI from this month on.', true));
    expect(esi(esiFrom('2026-10', 'IN'), esiFrom('2026-11', 'OUT'))).toEqual(note('Not in ESI any more from this month on.', true));
    expect(esi(esiFrom('2026-10', 'IN'), esiFrom('2026-11', 'UNTIL_PERIOD_END', '2027-03-31'))).toEqual([]);
  });

  it('is the first month in which the company is registered', () => {
    const since = { ...COMPANY, pfSince: parseDay('2026-11-10'), esiSince: parseDay('2026-11-10') };
    expect(texts(inBoth([basic()]), november, since)).toEqual(['In PF from this month on.', 'In ESI from this month on.']);
    expect(texts(inBoth([basic()]), december, since)).toEqual([]);
  });

  it('is no change for somebody who did not work here in the month before', () => {
    const pfCovers = [pfFrom('2026-10', 'OUT'), pfFrom('2026-11', 'PF_AND_PENSION')];
    expect(texts(inBoth([basic()], [], { pfCovers, joiningDate: parseDay('2026-11-02') }))).toEqual([]);
    expect(texts(inBoth([basic()], [], { pfCovers, joiningDate: parseDay('2026-10-31') }))).toEqual(['In PF from this month on.']);
  });
});
