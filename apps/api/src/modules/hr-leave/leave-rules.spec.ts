import type { HrLeaveKind } from '@prisma/client';
import { parseDay } from '../payroll/pay-lines';
import { hasBalance, isLaterThanLaw, leastOf, startTypes, wrongRules, wrongSwitch, type LeaveRules, type TypeFacts } from './leave-rules';
import { EARNED, LAW, leaveFrom, rules } from './leave.testing';

const TODAY = parseDay('2026-12-25');

describe('what the law gives at least', () => {
  it('is known for earned, sick and casual leave, and for no other kind', () => {
    expect(leastOf(LAW, 'EARNED', TODAY)).toEqual({ days: 12, afterMonths: 12, carryOver: 45 });
    for (const kind of ['SICK', 'CASUAL'] as const) expect(leastOf(LAW, kind, TODAY)).toEqual({ days: 12, afterMonths: 0, carryOver: 0 });
    for (const kind of ['MATERNITY', 'DAY_OFF_OWED', 'UNPAID', 'OTHER'] as const) expect(leastOf(LAW, kind, TODAY)).toBeNull();
  });
});

describe('the leave types that are there from the start', () => {
  const everybody = { joining: 'ALL', halfDays: true, forWhom: [], onlyHr: false };

  it('carry the numbers of the law', () => {
    expect(startTypes(LAW, TODAY)).toEqual([
      { ...everybody, kind: 'EARNED', name: 'Earned leave', shortName: 'Earned', credit: 'YEARLY', days: 12, afterMonths: 12, carryOver: 45 },
      { ...everybody, kind: 'SICK', name: 'Sick leave', shortName: 'Sick', credit: 'YEARLY', days: 12, afterMonths: 0, carryOver: 0 },
      { ...everybody, kind: 'CASUAL', name: 'Casual leave', shortName: 'Casual', credit: 'YEARLY', days: 12, afterMonths: 0, carryOver: 0 },
      { ...everybody, kind: 'UNPAID', name: 'Leave without pay', shortName: 'Unpaid', credit: 'NONE', days: 0, afterMonths: 0, carryOver: 0 },
    ]);
    const other = [...LAW, { state: 'TN', key: 'LEAVE_EARNED', validFrom: parseDay('2027-04-01'), value: { days: 15, afterMonths: 6 } }];
    expect(startTypes(other, parseDay('2027-04-01'))[0]).toMatchObject({ kind: 'EARNED', days: 15, afterMonths: 6 });
  });

  it('fit the law', () => {
    for (const type of startTypes(LAW, TODAY)) expect(wrongRules(type.kind, type, leastOf(LAW, type.kind, TODAY))).toBeNull();
  });
});

describe('the rules of a type', () => {
  /** What is wrong with the start rules of a kind after a change. */
  const check = (kind: HrLeaveKind, change: Partial<LeaveRules>) => wrongRules(kind, { ...rules(kind === 'EARNED' ? EARNED : {}), ...change }, leastOf(LAW, kind, TODAY));
  const byHand = { credit: 'NONE', days: 0 } as const;

  it.each<[HrLeaveKind, Partial<LeaveRules>, string, string]>([
    ['EARNED', { days: 11.5 }, 'days', 'The law gives at least 12 days a year.'],
    ['EARNED', { carryOver: 44 }, 'carryOver', 'The law lets people save up 45 days. Choose 45 or more, or no limit.'],
    ['EARNED', { ...byHand, afterMonths: 0 }, 'credit', 'The law gives these days every year.'],
    ['SICK', { days: 8 }, 'days', 'The law gives at least 12 days a year.'],
    ['SICK', { forWhom: ['FULL_TIME'] }, 'forWhom', 'These days are for everybody.'],
    ['SICK', byHand, 'credit', 'The law gives these days every year.'],
    ['CASUAL', { afterMonths: 1 }, 'afterMonths', 'The law gives these days from the first day on.'],
    ['CASUAL', byHand, 'credit', 'The law gives these days every year.'],
  ])('are below the law: %s with %j', (kind, change, field, message) => {
    expect(check(kind, change)).toEqual({ code: 'BELOW_LAW', field, message });
  });

  it('name the longest waiting time that the law allows', () => {
    const shorter = { days: 12, afterMonths: 6, carryOver: 45 };
    expect(wrongRules('EARNED', rules(EARNED), shorter)).toEqual({ code: 'BELOW_LAW', field: 'afterMonths', message: 'The law gives these days after at most 6 months.' });
  });

  it.each<[HrLeaveKind, Partial<LeaveRules>, string, string]>([
    ['EARNED', { credit: 'MONTHLY' }, 'credit', 'By the month only without a waiting time. Otherwise the days come later than the law gives them.'],
    ['EARNED', { days: 12.25 }, 'days', 'Type how many days a year, such as 12 or 0.5.'],
    ['OTHER', { days: 0 }, 'days', 'Type how many days a year, such as 12 or 0.5.'],
    ['OTHER', { days: 365.5 }, 'days', 'Type how many days a year, such as 12 or 0.5.'],
    ['OTHER', { credit: 'NONE', days: 5 }, 'days', 'Days that are given by hand have no number a year.'],
    ['OTHER', { ...byHand, afterMonths: 3 }, 'afterMonths', 'Days that are given by hand have no waiting time.'],
    ['DAY_OFF_OWED', { credit: 'YEARLY', carryOver: null }, 'credit', 'This kind has no days of its own each year.'],
    ['DAY_OFF_OWED', byHand, 'carryOver', 'A day off that is owed does not lapse.'],
    ['MATERNITY', { onlyHr: true }, 'credit', 'This kind has no days of its own each year.'],
    ['MATERNITY', byHand, 'onlyHr', 'Only HR records maternity leave.'],
    ['UNPAID', {}, 'credit', 'This kind has no days of its own each year.'],
  ])('do not fit together: %s with %j', (kind, change, field, message) => {
    expect(check(kind, change)).toEqual({ code: 'RULES_DO_NOT_FIT', field, message });
  });

  it.each<[HrLeaveKind, Partial<LeaveRules>]>([
    ['EARNED', { days: 15.5, afterMonths: 6, carryOver: null }], ['EARNED', { credit: 'MONTHLY', afterMonths: 0 }],
    ['SICK', { credit: 'MONTHLY', carryOver: 6, onlyHr: true }], ['CASUAL', { joining: 'MONTHS_LEFT' }],
    ['OTHER', { credit: 'MONTHLY', days: 0.5, afterMonths: 12, forWhom: ['PART_TIME', 'INTERN'] }], ['OTHER', byHand],
    ['DAY_OFF_OWED', { ...byHand, carryOver: null }], ['MATERNITY', { ...byHand, onlyHr: true }], ['UNPAID', byHand],
  ])('are fine: %s with %j', (kind, change) => {
    expect(check(kind, change)).toBeNull();
  });

  it('are later than the law when sick or casual leave comes by the month', () => {
    const later = (['EARNED', 'SICK', 'CASUAL', 'OTHER'] as const).filter((kind) => isLaterThanLaw(kind, 'MONTHLY'));
    expect(later).toEqual(['SICK', 'CASUAL']);
    expect(isLaterThanLaw('SICK', 'YEARLY')).toBe(false);
  });

  it('count days for every kind but maternity leave and leave without pay', () => {
    const kinds: HrLeaveKind[] = ['EARNED', 'SICK', 'CASUAL', 'MATERNITY', 'DAY_OFF_OWED', 'UNPAID', 'OTHER'];
    expect(kinds.filter((kind) => !hasBalance(kind))).toEqual(['MATERNITY', 'UNPAID']);
  });
});

describe('another way of giving the days', () => {
  const START = leaveFrom('2027-01-01');
  const [YEAR_ONLY, NO_WAITING] = ['How the days are given can change only on the first day of a leave year.', 'First give earned leave without a waiting time for one leave year.'];
  const yearly = (from?: string) => rules({}, from);
  const monthly = (from?: string) => rules({ credit: 'MONTHLY' }, from);
  const check = (kind: HrLeaveKind, versions: TypeFacts['versions'], start: Parameters<typeof wrongSwitch>[1] = START) => wrongSwitch({ kind, versions }, start)?.message ?? null;

  it('starts on the first day of a leave year', () => {
    expect(wrongSwitch({ kind: 'SICK', versions: [yearly(), monthly('2027-07-01')] }, START)).toEqual({ code: 'CREDIT_WITH_THE_YEAR', field: 'validFrom', message: YEAR_ONLY });
    expect(check('SICK', [yearly(), monthly('2028-01-01')])).toBeNull();
    expect(check('SICK', [monthly(), yearly('2028-01-01')])).toBeNull();
    expect(check('SICK', [monthly(), yearly('2028-01-01')], leaveFrom('2027-04-01', 4))).toBe(YEAR_ONLY);
    expect(check('SICK', [monthly(), yearly('2028-04-01')], leaveFrom('2027-04-01', 4))).toBeNull();
    expect(check('OTHER', [rules({ credit: 'NONE', days: 0 }), yearly('2027-07-01')])).toBe(YEAR_ONLY);
  });

  it('is looked for between any two rules, in whatever order they come', () => {
    expect(check('SICK', [monthly('2029-02-01'), yearly(), rules({ days: 15 }, '2028-06-01')])).toBe(YEAR_ONLY);
  });

  it('may start on any day up to the first day of leave: what came before stands in the opening balance', () => {
    for (const from of ['2027-02-01', '2027-04-01']) expect(check('EARNED', [rules(EARNED), monthly(from)], leaveFrom('2027-04-01'))).toBeNull();
    expect(check('EARNED', [rules(EARNED), monthly('2027-04-01')], leaveFrom('2027-03-01'))).toBe(YEAR_ONLY);
  });

  it('gives earned leave by the month only after rules without a waiting time', () => {
    expect(check('EARNED', [rules(EARNED), monthly('2028-01-01')])).toBe(NO_WAITING);
    expect(check('EARNED', [rules(EARNED), yearly('2027-07-01'), monthly('2028-01-01')])).toBeNull();
    expect(check('EARNED', [monthly('2027-01-01'), rules(EARNED, '2028-01-01')])).toBeNull();
    expect(check('OTHER', [rules({ afterMonths: 6 }), monthly('2028-01-01')])).toBeNull();
  });

  it('is wrong also when the rules between are taken back', () => {
    const withAndWithout = (kind: HrLeaveKind, [first, between, last]: TypeFacts['versions']) => [check(kind, [first, between, last]), check(kind, [first, last])];
    expect(withAndWithout('EARNED', [rules(EARNED), yearly('2027-07-01'), monthly('2028-01-01')])).toEqual([null, NO_WAITING]);
    expect(withAndWithout('SICK', [yearly(), monthly('2028-01-01'), rules({ credit: 'MONTHLY', days: 15 }, '2028-07-01')])).toEqual([null, YEAR_ONLY]);
  });

  it('is not looked at while leave has no first day', () => {
    expect(check('SICK', [yearly(), monthly('2027-07-01')], null)).toBeNull();
  });
});
