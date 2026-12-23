import { Prisma } from '@prisma/client';
import { payMonth } from './month-pay';
import { parseDay } from './pay-lines';
import { selectRunStaff, type RunEmployee, type RunPayLine } from './run-staff';

const november = payMonth(2026, 11);

const person = (id: string, over: Partial<RunEmployee> = {}): RunEmployee => ({
  id, name: id, employeeCode: id, status: 'ACTIVE', isActive: true, payType: 'MONTHLY', joiningDate: null, exitDate: null, ...over,
});
const basic = (employeeId: string, over: Partial<RunPayLine> = {}): RunPayLine => ({
  employeeId, componentId: 'c-basic', amount: new Prisma.Decimal('18000'), payType: 'MONTHLY', effectiveFrom: parseDay('2026-01-01'),
  effectiveTo: null, endReason: null, component: { name: 'Basic pay', type: 'EARNING' }, ...over,
});

/** The person alone, with a pay line unless `lines` says otherwise. */
function outcome(over: Partial<RunEmployee>, lines = [basic('p')]) {
  const { included, notCalculated } = selectRunStaff([person('p', over)], lines, november);
  return included.length ? 'PAID' : (notCalculated[0]?.reason ?? 'LEFT_OUT');
}

describe('who a run pays', () => {
  it.each([
    ['a normal month', {}, 'PAID'],
    ['on notice, last day in the month', { status: 'ON_NOTICE', exitDate: parseDay('2026-11-10') }, 'PAID'],
    ['exited in the month', { status: 'EXITED', exitDate: parseDay('2026-11-01') }, 'PAID'],
    ['archived in the month', { isActive: false, exitDate: parseDay('2026-11-10') }, 'PAID'],
    ['left the month before', { status: 'EXITED', exitDate: parseDay('2026-10-31') }, 'LEFT_OUT'],
    ['joins the month after', { joiningDate: parseDay('2026-12-01') }, 'LEFT_OUT'],
    ['exited with no last day', { status: 'EXITED' }, 'LEFT_WITHOUT_LAST_DAY'],
    ['archived with no last day', { isActive: false }, 'LEFT_WITHOUT_LAST_DAY'],
    // The amounts below are per month, whatever the employee is now.
    ['monthly amounts, hourly from a later month on', { payType: 'HOURLY' }, 'PAID'],
    ['at work, last day before the month', { exitDate: parseDay('2026-10-31') }, 'LAST_DAY_IN_PAST'],
    ['hired again, old last day left in place', { joiningDate: parseDay('2026-11-20'), exitDate: parseDay('2026-11-05') }, 'LAST_DAY_IN_PAST'],
    ['hired again from the month after', { joiningDate: parseDay('2026-12-01'), exitDate: parseDay('2026-10-31') }, 'LEFT_OUT'],
    ['on notice, last day before the month', { status: 'ON_NOTICE', exitDate: parseDay('2026-10-31') }, 'LEFT_OUT'],
  ] as [string, Partial<RunEmployee>, string][])('%s', (_name, over, expected) => expect(outcome(over)).toBe(expected));

  it('reports staff with no pay in the month, but not people who left long ago', () => {
    expect(outcome({}, [])).toBe('NO_PAY_LINES');
    expect(outcome({}, [basic('p', { effectiveFrom: parseDay('2026-12-01') })])).toBe('NO_PAY_LINES');
    expect(outcome({ payType: 'HOURLY' }, [])).toBe('HOURLY');
    expect(outcome({ status: 'EXITED' }, [])).toBe('LEFT_OUT');
    expect(outcome({ exitDate: parseDay('2026-10-31') }, [])).toBe('LEFT_OUT');
    expect(outcome({ exitDate: parseDay('2026-10-31') }, [basic('p', { effectiveTo: parseDay('2026-10-31'), endReason: 'REMOVED' })])).toBe('LEFT_OUT');
  });

  it('a deduction alone is not pay, an earning of 0 is', () => {
    const deduction = basic('p', { componentId: 'c-pf', component: { name: 'PF', type: 'DEDUCTION' } });
    expect(outcome({}, [deduction])).toBe('NO_PAY_LINES');
    expect(outcome({ payType: 'HOURLY' }, [deduction])).toBe('NO_PAY_LINES');
    expect(outcome({}, [deduction, basic('p', { amount: new Prisma.Decimal(0) })])).toBe('PAID');
  });

  it('cannot calculate a month with an amount per hour in it, even for someone who is monthly now', () => {
    const hourly = basic('p', { payType: 'HOURLY', effectiveTo: parseDay('2026-11-15'), endReason: 'REPLACED' });
    const monthly = basic('p', { effectiveFrom: parseDay('2026-11-16') });
    expect(outcome({}, [hourly, monthly])).toBe('HOURLY');
    expect(outcome({ joiningDate: parseDay('2026-11-16') }, [hourly, monthly])).toBe('PAID');
    expect(outcome({ payType: 'HOURLY', status: 'EXITED' }, [hourly])).toBe('LEFT_WITHOUT_LAST_DAY');
  });

  it('says for how many employed days there is no earning', () => {
    const gaps = (over: Partial<RunEmployee>, lines: RunPayLine[]) =>
      selectRunStaff([person('p', over)], lines, november).payGaps.map(({ employeeId, unpaidDays }) => [employeeId, unpaidDays]);
    const late = basic('p', { effectiveFrom: parseDay('2026-11-23') });
    const hra = (from: string, to: string | null) =>
      basic('p', { componentId: 'c-hra', effectiveFrom: parseDay(from), effectiveTo: to ? parseDay(to) : null, endReason: to ? 'REMOVED' : null });
    expect(gaps({}, [basic('p')])).toEqual([]);
    expect(gaps({}, [late])).toEqual([['p', 22]]);
    expect(gaps({ joiningDate: parseDay('2026-11-20') }, [late])).toEqual([['p', 3]]);
    expect(gaps({}, [late, hra('2026-11-05', '2026-11-24')])).toEqual([['p', 4]]);
    expect(gaps({}, [late, hra('2026-11-01', null)])).toEqual([]);
    expect(gaps({}, [late, basic('p', { componentId: 'c-pf', component: { name: 'PF', type: 'DEDUCTION' } })])).toEqual([['p', 22]]);
    // Who is not in the run is in the other list.
    expect(gaps({}, [])).toEqual([]);
  });

  it('gives one line per component, deductions reduced the same way', () => {
    const lines = [
      basic('p', { effectiveTo: parseDay('2026-11-15'), endReason: 'REPLACED' }),
      basic('p', { amount: new Prisma.Decimal('21000'), effectiveFrom: parseDay('2026-11-16') }),
      basic('p', { componentId: 'c-pf', amount: new Prisma.Decimal('600'), component: { name: 'PF', type: 'DEDUCTION' } }),
      basic('someone-else'),
    ];
    const { included } = selectRunStaff([person('p', { exitDate: parseDay('2026-11-20') })], lines, november);
    expect(included[0].lines.map((l) => [l.componentId, l.type, l.amount.toFixed(2)])).toEqual([
      ['c-basic', 'EARNING', '12500.00'], // 18,000 x 15/30 + 21,000 x 5/30
      ['c-pf', 'DEDUCTION', '400.00'],
    ]);
  });
});
