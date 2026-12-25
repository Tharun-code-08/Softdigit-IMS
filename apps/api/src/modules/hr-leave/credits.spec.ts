import { formatDay, parseDay } from '../payroll/pay-lines';
import { sumOf } from './balance';
import { creditsOf, isFor, type LeavePerson } from './credits';
import type { LeaveStart, TypeFacts } from './leave-rules';
import { EARNED, earned, leaveFrom, leaveType, line, person, rules } from './leave.testing';

const START = leaveFrom('2026-01-01');
/** "2027-01-01 12" for each credit until a day. */
const given = (who: LeavePerson, type: TypeFacts, until: string, start = START) => creditsOf(who, type, start, parseDay(until)).map(({ day, days }) => `${formatDay(day)} ${days}`);
const total = (who: LeavePerson, type: TypeFacts, until: string, start = START) => sumOf(creditsOf(who, type, start, parseDay(until)).map(({ days }) => days));
const fullTimeFrom = (day: string): LeavePerson['jobLines'] => [{ validFrom: null, employmentType: 'CONTRACT' }, { validFrom: parseDay(day), employmentType: 'FULL_TIME' }];

describe('the days that are given by the year', () => {
  it('come on the first day of the leave year, or on the day on which the waiting time ends', () => {
    expect(given(person({ joined: '2026-03-15' }), earned(), '2028-12-31')).toEqual(['2027-03-15 12', '2028-01-01 12']);
    expect(given(person({ joined: '2026-08-31' }), earned(rules({ ...EARNED, afterMonths: 6 })), '2027-12-31')).toEqual(['2027-02-28 12']);
    expect(given(person({ joined: null }), earned(), '2026-12-31')).toEqual(['2026-01-01 12']);
  });

  it('have one key for each leave year', () => {
    expect(creditsOf(person(), leaveType(), leaveFrom('2026-04-01', 4), parseDay('2027-04-01'))).toEqual([
      { key: 'YEAR:2026', day: parseDay('2026-04-01'), days: 12 }, { key: 'YEAR:2027', day: parseDay('2027-04-01'), days: 12 },
    ]);
  });

  it.each<[string, string, TypeFacts, LeaveStart | undefined, string]>([
    ['12 days, joined 18 November', '2026-11-18', leaveType({}, rules({ joining: 'MONTHS_LEFT' })), undefined, '2026-11-18 2'],
    ['8 days, joined 10 August', '2026-08-10', leaveType({ kind: 'OTHER' }, rules({ joining: 'MONTHS_LEFT', days: 8 })), undefined, '2026-08-10 3.5'],
    // 1.67 days, up to the next half day.
    ['10 days, joined 18 November', '2026-11-18', leaveType({ kind: 'OTHER' }, rules({ joining: 'MONTHS_LEFT', days: 10 })), undefined, '2026-11-18 2'],
    ['12 days, joined 18 November, from April on', '2026-11-18', leaveType({}, rules({ joining: 'MONTHS_LEFT' })), leaveFrom('2026-04-01', 4), '2026-11-18 5'],
    ['all at once, joined 18 November', '2026-11-18', leaveType(), undefined, '2026-11-18 12'],
  ])('can be a share for the months that are left: %s', (_what, joined, type, start, expected) => {
    expect(given(person({ joined }), type, '2026-12-31', start)).toEqual([expected]);
  });

  describe('of a type that is new on 1 June', () => {
    const type = (more: Parameters<typeof rules>[0] = {}) => leaveType({ kind: 'OTHER' }, rules({ days: 3, joining: 'MONTHS_LEFT', ...more }, '2027-06-01'));
    const start = leaveFrom('2027-01-01');

    it('are a share for everybody whose waiting time is over', () => {
      expect(given(person(), type(), '2027-12-31', start)).toEqual(['2027-06-01 2']);
      for (const joined of ['2020-01-01', '2026-11-01']) expect(given(person({ joined }), type({ afterMonths: 6 }), '2027-12-31', start)).toEqual(['2027-06-01 2']);
    });

    it('are whole for somebody whose waiting time ends then or later', () => {
      expect(given(person({ joined: '2026-12-01' }), type({ afterMonths: 6 }), '2027-12-31', start)).toEqual(['2027-06-01 3']);
      expect(given(person({ joined: '2027-01-10' }), type({ afterMonths: 6 }), '2027-12-31', start)).toEqual(['2027-07-10 3']);
    });
  });

  it('count from the day on which somebody comes under "for whom"', () => {
    const type = (more: Parameters<typeof rules>[0]) => leaveType({ kind: 'OTHER' }, rules({ joining: 'MONTHS_LEFT', forWhom: ['FULL_TIME'], ...more }));
    expect(given(person({ jobLines: fullTimeFrom('2027-09-01') }), type({ days: 6 }), '2027-12-31', leaveFrom('2027-01-01'))).toEqual(['2027-09-01 2']);
    expect(given(person({ joined: '2026-11-01', jobLines: fullTimeFrom('2027-06-01') }), type({ days: 3, afterMonths: 6 }), '2027-12-31', leaveFrom('2027-01-01'))).toEqual(['2027-06-01 2']);
  });

  it('are never a part of earned leave where a shorter waiting time begins', () => {
    const type = earned(rules({ ...EARNED, joining: 'MONTHS_LEFT' }), rules({ ...EARNED, joining: 'MONTHS_LEFT', afterMonths: 0 }, '2027-07-01'));
    expect(given(person({ joined: '2026-12-01' }), type, '2028-01-01')).toEqual(['2027-07-01 12', '2028-01-01 12']);
  });

  it('follow the rules of their own day', () => {
    expect(given(person(), leaveType({}, rules(), rules({ days: 15 }, '2027-06-01')), '2028-01-01', leaveFrom('2027-01-01'))).toEqual(['2027-01-01 12', '2028-01-01 15']);
  });

  it('of a year that has begun before the first day of leave are in the opening balance', () => {
    expect(given(person(), leaveType(), '2028-01-01', leaveFrom('2027-04-01'))).toEqual(['2028-01-01 12']);
    expect(given(person({ joined: '2027-05-10' }), leaveType(), '2027-12-31', leaveFrom('2027-04-01'))).toEqual(['2027-05-10 12']);
  });
});

describe('the days that are given by the month', () => {
  const monthly = (days = 12) => leaveType({}, rules({ credit: 'MONTHLY', days }));

  it('are rounded so that the year is exact', () => {
    expect(creditsOf(person(), monthly(10), leaveFrom('2027-01-01'), parseDay('2027-03-31'))).toEqual([
      { key: 'MONTH:2027-01', day: parseDay('2027-01-01'), days: 0.83 },
      { key: 'MONTH:2027-02', day: parseDay('2027-02-01'), days: 0.84 },
      { key: 'MONTH:2027-03', day: parseDay('2027-03-01'), days: 0.83 },
    ]);
    expect(total(person(), monthly(10), '2026-12-31')).toBe(10);
  });

  it('count from the month of joining', () => {
    const who = person({ joined: '2026-03-15' });
    const type = earned(rules({ ...EARNED, credit: 'MONTHLY', afterMonths: 0 }));
    expect(given(who, type, '2026-04-30')).toEqual(['2026-03-15 1', '2026-04-01 1']);
    expect([total(who, type, '2026-12-31'), total(who, type, '2027-02-01')]).toEqual([10, 12]);
  });

  it('do not make up for the months before the first day of leave', () => {
    expect(given(person(), monthly(), '2027-04-30', leaveFrom('2027-04-01'))).toEqual(['2027-04-01 1']);
  });

  it('end with the last day', () => {
    expect(given(person({ left: '2027-03-31' }), monthly(), '2027-12-31', leaveFrom('2027-01-01'))).toEqual(['2027-01-01 1', '2027-02-01 1', '2027-03-01 1']);
  });

  it('can take the place of yearly days from the first day of leave on', () => {
    const type = earned(rules(EARNED), rules({ ...EARNED, credit: 'MONTHLY', afterMonths: 0 }, '2027-04-01'));
    for (const joined of ['2020-01-01', '2026-11-01']) expect(given(person({ joined }), type, '2027-05-31', leaveFrom('2027-04-01'))).toEqual(['2027-04-01 1', '2027-05-01 1']);
  });

  it('and by the year never come in the same leave year when the change is with the year', () => {
    const [yearFirst, monthFirst] = [leaveType({}, rules(), rules({ credit: 'MONTHLY' }, '2028-01-01')), leaveType({}, rules({ credit: 'MONTHLY' }), rules({}, '2028-01-01'))];
    const start = leaveFrom('2027-01-01');
    expect(given(person(), yearFirst, '2028-02-01', start)).toEqual(['2027-01-01 12', '2028-01-01 1', '2028-02-01 1']);
    expect([given(person(), monthFirst, '2028-12-31', start).length, total(person(), monthFirst, '2028-12-31', start)]).toEqual([13, 24]);
  });
});

describe('no days', () => {
  it('come from a type in the archive, or from one that is given by hand', () => {
    expect(given(person(), leaveType({ archived: true }), '2027-12-31')).toEqual([]);
    expect(given(person(), leaveType({ kind: 'OTHER' }, rules({ credit: 'NONE', days: 0 })), '2027-12-31')).toEqual([]);
  });

  it('come before the first day of leave, or for somebody who left without a last day', () => {
    expect(given(person(), leaveType(), '2026-12-31', leaveFrom('2027-01-01'))).toEqual([]);
    expect(given({ ...person(), status: 'EXITED' }, leaveType(), '2027-12-31')).toEqual([]);
  });
});

it('a type that is back from the archive counts from that day on, like a new one', () => {
  const back = { kind: 'OTHER', restoredOn: parseDay('2027-06-10') } as const;
  const start = leaveFrom('2027-01-01');
  expect(given(person(), leaveType(back), '2028-01-01', start)).toEqual(['2027-06-10 12', '2028-01-01 12']);
  expect(given(person(), leaveType(back, rules({ joining: 'MONTHS_LEFT' })), '2027-12-31', start)).toEqual(['2027-06-10 7']);
  expect(given(person(), leaveType(back, rules({ credit: 'MONTHLY', days: 10 })), '2027-08-01', start)).toEqual(['2027-06-10 0.83', '2027-07-01 0.84', '2027-08-01 0.83']);
});

it('the same question has the same answer, whatever was written', () => {
  const who = person({ joined: '2026-03-15' });
  const before = creditsOf(who, earned(), START, parseDay('2028-01-01'));
  const written = person({ joined: '2026-03-15', lines: before.map(({ day, days, key }) => line(formatDay(day), 'CREDIT', days, { typeId: 'earned', key })) });
  expect(creditsOf(written, earned(), START, parseDay('2028-01-01'))).toEqual(before);
});

describe('a type is for somebody', () => {
  const on = (who: LeavePerson, type: TypeFacts, ...days: string[]) => days.map((day) => isFor(who, type, parseDay(day)));

  it('from their joining day to their last day', () => {
    expect(on(person({ joined: '2027-02-01', left: '2027-03-31' }), leaveType(), '2027-01-31', '2027-02-01', '2027-03-31', '2027-04-01')).toEqual([false, true, true, false]);
  });

  it('from its first rules on, and from the day it is back from the archive', () => {
    expect(on(person(), leaveType({}, rules({}, '2027-06-01')), '2027-05-31', '2027-06-01')).toEqual([false, true]);
    expect(on(person(), leaveType({ restoredOn: parseDay('2027-06-10') }), '2027-06-09', '2027-06-10')).toEqual([false, true]);
  });

  it('with the employment type that they have on that day', () => {
    expect(on(person({ jobLines: fullTimeFrom('2027-09-01') }), leaveType({}, rules({ forWhom: ['FULL_TIME', 'PART_TIME'] })), '2027-08-31', '2027-09-01')).toEqual([false, true]);
  });
});
