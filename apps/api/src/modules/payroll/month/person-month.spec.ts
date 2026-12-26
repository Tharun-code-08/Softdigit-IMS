import { Prisma } from '@prisma/client';
import { PAY_LAW } from '../../hr-settings/law-rows.testing';
import type { PricedEntry } from '../pay-amounts';
import { entry } from '../pay-entries.testing';
import { payMonth } from '../month-pay';
import { formatDay, parseDay } from '../pay-lines';
import { monthStart } from '../pay-months';
import { runEndOf } from '../run/leaver';
import { pfAdminCharge } from '../statutory/contributions';
import { payOf } from './deductions';
import {
  amountOf, CHENNAI, COMPANY, december, esiFrom, IN_BOTH, january, jobFrom, MADURAI, missedOf, november, numberOf, PARTS, personWith, pfFrom, REGISTERED, shopIn, shopsIn,
} from './month.testing';
import { type MonthLine, NO_MARKS } from './month-lines';
import { shownNotes } from './month-notes';
import { type MonthPerson, missingPf, type PersonMonth, personMonth, periodsWithoutExtras, worksOf } from './person-month';
import { NO_TAXES } from './statutory';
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
      code: 'INPUT_DOES_NOT_FIT', text: '20 unpaid days are typed. Type 0 to 10 days, whole or half. Asha Rao works here on 10 days of November 2026.', link: INPUTS,
    });
    expect(outcome(personWith([basic()], [numberOf('HOLIDAYS_WORKED', 1)], { jobLines: [jobFrom(null, 'MANAGER')] }))).toMatchObject({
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
    const group = jobFrom;
    expect(takes([basic()], [], { jobLines: [group(null, 'WORKER'), group('2027-01-28', 'MANAGER')] })).toContain('EXTRA_HOURS');
    expect(takes([basic()], [], { jobLines: [group(null, 'MANAGER')] })).toEqual(['UNPAID_DAYS']);
    expect(takes([basic()], [], { jobLines: [group(null, 'MANAGER'), group('2027-01-10', 'TRAVELLING')] })).toEqual(['UNPAID_DAYS']);
    // Hours typed before somebody became a manager stay.
    const typed = [numberOf('HOURS', 150), numberOf('EXTRA_HOURS', 4)];
    expect(outcome(personWith([basic()], typed, { jobLines: [group(null, 'WORKER'), group('2027-01-20', 'MANAGER')] }), january)).toEqual(['Basic pay', 'Extra time']);
  });

  it('says on which days the extras do not count, when the group changes inside the month', () => {
    const group = jobFrom;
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
    const line = { source: 'INPUT', componentId: null, inputId: expect.any(String), owedId: null, name: 'PF of January 2027', type: 'DEDUCTION', wageGroup: null, ...NO_MARKS };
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

describe('professional tax and the welfare fund', () => {
  const start = '2026-01-01';
  const D = (amount: number) => new Prisma.Decimal(amount);
  const totals = (firstMonth: string, more: Partial<NonNullable<MonthPerson['totals']>> = {}): MonthPerson['totals'] =>
    ({ firstMonth: monthStart(firstMonth), pay: D(162_000), payWithoutBonus: D(162_000), lastYearPay: D(216_000), ptFirstHalf: null, ptSecondHalf: null, ...more });
  const taxed = (entries: PricedEntry[], inputs: MonthPerson['inputs'] = [], more: Partial<MonthPerson> = {}) => inBoth(entries, inputs, { isFree: false, totals: totals('2027-01'), ...more });
  const from = (firstMonth: string, more: Partial<typeof REGISTERED> = {}) => ({ ...REGISTERED, firstMonth: monthStart(firstMonth), ...more });
  const JANUARY = from('2027-01');
  const INPUTS_OF_JANUARY = '/hr/payroll/runs/2027-01?part=Inputs&open=asha';
  const problemOf = (person: MonthPerson, company: typeof REGISTERED, month = january, tellsFacts = true) => { const result = personMonth(person, company, month, tellsFacts); return result && 'problem' in result ? result.problem : null; };

  it('are taken in full before the others share what is left of half the pay', () => {
    const month = payslip(taxed([basic()], [amountOf('DEDUCTION', 6_000, 'damage')]), january, JANUARY);
    expect(deductionsOf(month)).toEqual(['PF 2160.00', 'ESI 135.00', 'Professional tax 1250.00', 'Damage 5455.00']);
    expect([netOf(month), month.lines.at(-1)!.detail]).toEqual(['9000.00', { of: 'CUT', asked: '6000.00', left: '545.00', percent: 50 }]);
    expect(month.lines.find(({ kind }) => kind === 'PROFESSIONAL_TAX')!.detail).toEqual({
      of: 'PROFESSIONAL_TAX', halfYear: '2026-10-01', place: { id: 'Madurai', name: 'Madurai' }, income: 108_000, amount: 1_250, taken: '0.00', chosen: false, law: { PT_TOWN: '2018-04-01', PT_LIMIT: '1900-01-01' },
    });
    expect(month.statutory.taxes).toEqual({ ...NO_TAXES, professionalTax: D(1_250) });
    // Those of professional tax stand in its line.
    expect(Object.keys(month.statutory.law).filter((key) => /^(PT|LWF)_/.test(key))).toEqual([]);
  });

  it('the last pay takes the tax', () => {
    const leaves = payslip(taxed([basic()], [], { exitDate: parseDay('2026-12-11'), totals: totals('2026-12') }), december, from('2026-12'));
    expect([deductionsOf(leaves), netOf(leaves)]).toEqual([['PF 766.00', 'ESI 48.00', 'Professional tax 1250.00'], '4323.10']);
  });

  it('a moved tax is told by the last month of a leaver run with pay, when the month after it has only a pay-out', () => {
    const none = { month: monthStart('2027-01'), ptIncome: D(0), taxablePay: D(0), tax: D(0), taxBefore: D(0) };
    const leaves = (inputs: MonthPerson['inputs'] = []) => taxed([basic()], inputs, { exitDate: parseDay('2027-03-11'), finishedTax: [none], choices: [{ halfYear: monthStart('2026-10'), amount: null, proposed: null, notBefore: monthStart('2027-03') }] });
    const run = (end: Date | undefined) => {
      const of = (person: MonthPerson, month: number) => personMonth(person, JANUARY, payMonth(2027, month), true, end) as PersonMonth;
      return [of(leaves(), 2), of(leaves([numberOf('UNPAID_DAYS', 11), amountOf('NOTICE_PAY', 18_000)]), 3)];
    };
    const pays = run(undefined).map(({ lines }, at) => ({ month: monthStart(`2027-0${at + 2}`), pay: payOf(lines.filter(({ type }) => type === 'EARNING')) }));
    expect(pays.map(({ pay }) => pay.toNumber())).toEqual([18_000, 0]);
    const months = run(runEndOf(pays));
    expect(months.flatMap((month) => deductionsOf(month).filter((line) => line.startsWith('Professional tax')))).toEqual([]);
    expect(months.map(({ notes }) => notes.filter(({ code }) => code === 'PT_MOVED').map(({ text }) => text))).toEqual([
      ['₹1,250 of professional tax for October 2026 to March 2027 was moved to March 2027, and this is the last pay. Take the choice back to take it now.'], [],
    ]);
  });

  it('a pay that is too small says that the tax can be taken later, and then it is', () => {
    const small = (choices: MonthPerson['choices'] = []) => payslip(taxed([entry('basic', 15_500, start)], [numberOf('UNPAID_DAYS', 29)], { choices }), january, JANUARY);
    expect([deductionsOf(small()), netOf(small())]).toEqual([['PF 120.00', 'ESI 8.00', 'Professional tax 1250.00'], '-378.00']);
    expect(small().notes.map(({ code, link }) => `${code} ${link}`)).toEqual([`NEGATIVE_NET ${SALARY}`, `OVER_HALF ${INPUTS_OF_JANUARY}`]);
    expect(small().notes[0].text).toBe('₹378 more is taken than there is pay. Change what is typed for this month. Or take the professional tax in a later month.');
    expect(small().notes[0].others).toEqual({ text: '₹378 more is taken than there is pay. Change what is typed for this month.', link: INPUTS_OF_JANUARY });
    // With the last pay there is no later month.
    const last = payslip(taxed([entry('basic', 15_500, start)], [numberOf('UNPAID_DAYS', 29)], { exitDate: parseDay('2027-01-31') }), january, JANUARY);
    expect(last.notes[0]).toEqual({ code: 'NEGATIVE_NET', text: '₹378 more is taken than there is pay. Change what is typed for this month.', link: INPUTS_OF_JANUARY, onlyHr: false });
    const moved = small([{ halfYear: monthStart('2026-10'), amount: null, proposed: null, notBefore: monthStart('2027-02') }]);
    expect([netOf(moved), moved.notes]).toEqual(['872.00', []]);
  });

  it('without pay nothing is taken and nobody is asked, also where somebody has to decide', () => {
    const nothing = taxed([basic()], [numberOf('UNPAID_DAYS', 31)]);
    for (const company of [JANUARY, { ...JANUARY, defaultShopId: 'Chennai', shops: shopsIn(shopIn(CHENNAI)) }]) expect(deductionsOf(payslip(nothing, january, company))).toEqual([]);
    // A refunded bill is no pay.
    expect(deductionsOf(payslip(taxed([basic(), entry('bills', 500, start, {})], [numberOf('UNPAID_DAYS', 31)]), january, JANUARY))).toEqual([]);
  });

  it('two half-years are two lines, each with the values of its own time', () => {
    const law = [...PAY_LAW, { ...PAY_LAW.find(({ key }) => key === 'PT_TOWN')!, validFrom: monthStart('2027-04') }];
    const finishedTax = ['01', '02', '03', '04', '05', '06', '07'].map((month) => ({ month: monthStart(`2027-${month}`), ptIncome: D(0), taxablePay: D(0), tax: D(0), taxBefore: D(0) }));
    const august = payslip(taxed([basic()], [], { finishedTax }), payMonth(2027, 8), from('2027-01', { law }));
    const lines = august.lines.filter(({ kind }) => kind === 'PROFESSIONAL_TAX');
    expect(lines.map(({ name, amount }) => `${name} ${amount}`)).toEqual(['Professional tax for October 2026 to March 2027 1250', 'Professional tax 1250']);
    expect(lines.map(({ detail }) => detail?.of === 'PROFESSIONAL_TAX' && detail.law.PT_TOWN)).toEqual(['2018-04-01', '2027-04-01']);
    expect(august.statutory.taxes).toEqual({ ...NO_TAXES, professionalTax: D(1_250), professionalTaxBefore: D(1_250) });
  });

  it("a rest of what a run of the Owner's took says only its own amount", () => {
    const owners = { month: monthStart('2027-01'), ptIncome: D(18_000), taxablePay: D(18_000), tax: D(690), taxBefore: D(0), ofOwner: true };
    const chosen = { halfYear: monthStart('2026-10'), amount: 1_250, proposed: null, notBefore: null, byOwner: true };
    const february = payMonth(2027, 2);
    const without = payslip(taxed([basic()], [], { finishedTax: [owners] }), february, JANUARY);
    const rest = 'Your own run took less professional tax for October 2026 to March 2027 than it is now, and ₹560 are left. This run takes them only when you choose the amount. Choose what was taken when nothing more is to be taken.';
    expect([deductionsOf(without), without.notes]).toEqual([['PF 2160.00', 'ESI 135.00'], [{ code: 'PT_WITH_OWNER', text: rest, link: SALARY, onlyHr: true, onlyOwner: true }]]);
    const month = payslip(taxed([basic()], [], { finishedTax: [owners], choices: [chosen] }), february, JANUARY);
    expect([deductionsOf(month), month.notes]).toEqual([['PF 2160.00', 'ESI 135.00', 'Professional tax 560.00'], []]);
    expect(month.lines.find(({ kind }) => kind === 'PROFESSIONAL_TAX')!.detail).toEqual({
      of: 'PROFESSIONAL_TAX', halfYear: '2026-10-01', place: { id: 'Madurai', name: 'Madurai' }, income: null, amount: null, taken: null, chosen: false, law: { PT_TOWN: '2018-04-01', PT_LIMIT: '1900-01-01' },
    });
    // While the own run is a draft only the Owner reads of it.
    const back = payslip(taxed([basic()], [], { finishedTax: [{ ...owners, isDraft: true }] }), february, JANUARY);
    const text = 'Your own run that takes the professional tax for October 2026 to March 2027 is a draft, so this run takes none of it. Finish yours, or calculate it again.';
    expect(back.notes).toEqual([{ code: 'PT_WITH_OWNER', text, link: SALARY, onlyHr: true, onlyOwner: true }]);
    expect([shownNotes(back.notes, true, true), shownNotes(back.notes, true, false), shownNotes(back.notes, false, false)]).toEqual([[{ code: 'PT_WITH_OWNER', text, link: SALARY }], [], []]);
    // Too little pay: HR is not told to move a tax that only the Owner moves.
    const small = payslip(taxed([entry('basic', 15_500, start)], [numberOf('UNPAID_DAYS', 27)], { finishedTax: [owners], choices: [{ ...chosen, amount: 1_250 }], pfCovers: [pfFrom('2026-10', 'OUT')], esiCovers: [esiFrom('2026-10', 'OUT')] }), february, JANUARY);
    expect(small.notes.find(({ code }) => code === 'NEGATIVE_NET')).toEqual({ code: 'NEGATIVE_NET', text: '₹6.43 more is taken than there is pay. Change what is typed for this month.', link: '/hr/payroll/runs/2027-02?part=Inputs&open=asha', onlyHr: false });
  });

  it('December pays the welfare fund, with the part of the company', () => {
    const month = payslip(taxed([basic()], [], { totals: totals('2026-12') }), december, from('2026-12', { mostPeople: 5 }));
    expect([deductionsOf(month), netOf(month)]).toEqual([['PF 2160.00', 'ESI 135.00', 'Welfare fund 20.00'], '15685.00']);
    expect(month.statutory.taxes).toEqual({ ...NO_TAXES, welfareEmployee: D(20), welfareEmployer: D(40) });
    expect(month.statutory.law).toMatchObject({ LWF_AMOUNT: '2022-12-02', LWF_WHO: '2018-03-14', LWF_DATES: '2021-01-01' });
    // The wages of a full month and the group on the last day decide.
    const supervisor = payslip(taxed([basic()], [], { totals: totals('2026-12'), jobLines: [jobFrom(null, 'WORKER'), jobFrom('2026-12-31', 'SUPERVISOR')] }), december, from('2026-12', { mostPeople: 5 }));
    expect(supervisor.statutory.taxes).toEqual(NO_TAXES);
    const half = payslip(taxed([basic()], [numberOf('UNPAID_DAYS', 15)], { totals: totals('2026-12'), jobLines: [jobFrom(null, 'SUPERVISOR')] }), december, from('2026-12', { mostPeople: 5 }));
    expect(half.statutory.taxes).toEqual(NO_TAXES);
    const unpaid = payslip(taxed([basic()], [numberOf('UNPAID_DAYS', 31)], { totals: totals('2026-12') }), december, from('2026-12', { mostPeople: 5 }));
    expect([deductionsOf(unpaid), unpaid.statutory.taxes]).toEqual([[], { ...NO_TAXES, welfareEmployer: D(40) }]);
    const hosur = shopIn(MADURAI, { state: 'KA' });
    expect(payslip(inBoth([basic()]), december, from('2026-12', { mostPeople: 5, shops: shopsIn(hosur) })).statutory.taxes).toEqual(NO_TAXES);
  });

  it('what has to be decided first', () => {
    const inChennai = (firstMonth: string) => from(firstMonth, { defaultShopId: 'Chennai', shops: shopsIn(shopIn(CHENNAI)) });
    expect(problemOf(taxed([basic()]), inChennai('2027-01'))).toEqual({ code: 'PT_NOT_DECIDED', text: 'Nobody has confirmed the professional tax for October 2026 to March 2027 yet.', link: SALARY });
    expect(problemOf(taxed([basic()], [], { totals: null }), JANUARY)).toEqual({ code: 'PT_NOT_DECIDED', text: 'Nobody has chosen the professional tax for October 2026 to March 2027 yet.', link: SALARY });
    expect(problemOf(taxed([basic()], [], { totals: totals('2027-02') }), from('2027-02'), payMonth(2027, 2))).toEqual({
      code: 'PT_NOT_DECIDED', text: 'Nobody has said what was taken for October 2026 to March 2027 before February 2027.', link: '/hr/payroll/opening?month=2027-02',
    });
    // A run of the Owner's of a later month took something, so nobody else is asked, and the tab shows nothing to HR.
    const later = { month: monthStart('2027-02'), ptIncome: D(18_000), taxablePay: D(18_000), tax: D(240), taxBefore: D(0), ofOwner: true };
    expect(problemOf(taxed([basic()], [], { totals: null, joiningDate: parseDay('2026-11-18'), finishedTax: [later] }), JANUARY)).toEqual({
      code: 'PT_NOT_DECIDED', text: 'Ask the Owner. Only the Owner chooses the professional tax for October 2026 to March 2027.', link: '/hr/employees/asha',
    });
    const nowhere = from('2027-01', { defaultShopId: 'T. Nagar', shops: shopsIn(shopIn(null)) });
    for (const tells of [true, false]) expect(problemOf(taxed([basic()]), nowhere, january, tells)).toEqual({ code: 'PLACE_NOT_CONFIRMED', text: 'T. Nagar has no town or village yet.', link: '/hr/payroll/setup' });
    // Others are told the same as when PF or ESI is not decided.
    expect(problemOf(taxed([basic()]), inChennai('2027-01'), january, false)).toEqual({ code: 'NOT_DECIDED', text: 'Something about Asha Rao is not decided yet. The Owner and HR see what it is.', link: SALARY });
  });

  describe('what HR should look at', () => {
    const notes = (person: MonthPerson) => payslip(person, january, JANUARY).notes;
    const FORM = '/hr/employees/asha/edit';
    const noPan = { code: 'NO_PAN', text: 'No PAN is saved. Without it more income tax has to be taken.', link: FORM, onlyHr: true };

    it('is an income tax that is likely, and a PAN that is missing then', () => {
      const paid = (amount: number | string, more: Partial<MonthPerson> = {}) =>
        notes(personWith([entry('basic', amount, start)], [], { pfCovers: [pfFrom('2026-10', 'OUT')], esiCovers: [esiFrom('2026-10', 'OUT')], totals: totals('2027-01', { pay: new Prisma.Decimal(amount).times(9) }), ...more }));
      const likely = {
        code: 'INCOME_TAX_LIKELY', text: '₹13,20,000 are expected for April 2026 to March 2027, more than ₹12,75,000. Income tax is likely: ask your accountant, and type it for the month.', link: INPUTS_OF_JANUARY, onlyHr: false,
      };
      expect(paid(110_000)).toEqual([likely]);
      expect(paid(110_000, { hasPan: false })).toEqual([likely, noPan]);
      expect(paid(110_000, { exitDate: parseDay('2027-01-31') })).toEqual([]);
      expect([paid(106_250, { hasPan: false }), paid('106250.01').map(({ code }) => code)]).toEqual([[], ['INCOME_TAX_LIKELY']]);
      // A refunded bill is no taxable pay.
      expect(paid(106_250, { inputs: [amountOf('EARNING', 500, 'bills')] })).toEqual([]);
      expect(notes(inBoth([basic()], [amountOf('INCOME_TAX', 500)], { hasPan: false }))).toEqual([noPan]);
    });

    it('is professional tax that is not taken', () => {
      const notBefore = monthStart('2027-03');
      expect(notes(taxed([basic()], [], { exitDate: parseDay('2027-01-31'), choices: [{ halfYear: monthStart('2026-10'), amount: null, proposed: null, notBefore }] }))).toEqual([
        { code: 'PT_MOVED', text: '₹1,250 of professional tax for October 2026 to March 2027 was moved to March 2027, and this is the last pay. Take the choice back to take it now.', link: SALARY, onlyHr: true },
      ]);
      expect(notes(taxed([basic()], [], { totals: totals('2027-01', { ptFirstHalf: D(1_310) }) }))).toEqual([
        { code: 'PT_OVER_LIMIT', text: '₹60 of professional tax for October 2026 to March 2027 is above the most for one tax year (₹2,500) and is not taken.', link: SALARY, onlyHr: false },
      ]);
    });

    it('is a point for each half-year whose tax was moved past the last pay', () => {
      const notBefore = monthStart('2027-09');
      const choices = ['2026-10', '2027-04'].map((halfYear) => ({ halfYear: monthStart(halfYear), amount: null, proposed: null, notBefore }));
      const finishedTax = ['2027-01', '2027-02', '2027-03'].map((month) => ({ month: monthStart(month), ptIncome: D(18_000), taxablePay: D(18_000), tax: D(0), taxBefore: D(0) }));
      const { notes: found } = payslip(taxed([basic()], [], { exitDate: parseDay('2027-06-30'), choices, finishedTax }), payMonth(2027, 6), JANUARY);
      expect(found.map(({ code, text }) => [code, text])).toEqual(['October 2026 to March 2027', 'April to September 2027'].map((halfYear) => (
        ['PT_MOVED', `₹1,250 of professional tax for ${halfYear} was moved to September 2027, and this is the last pay. Take the choice back to take it now.`])));
    });
  });
});
