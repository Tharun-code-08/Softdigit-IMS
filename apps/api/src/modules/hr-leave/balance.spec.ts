import { formatDay, parseDay } from '../payroll/pay-lines';
import { asOfDay, balanceOf, balanceOn, balancesOf, entriesOf, fromLastYear, giveByOf, lateDays, lowestFrom, mostToTake, openingOf, smallestOpening, sumOf, yearLines } from './balance';
import type { LeavePerson, LineFacts } from './credits';
import { leaveYearOf } from './leave-year';
import type { LeaveStart, TypeFacts } from './leave-rules';
import { by, EARNED, earned, leaveFrom, leaveType, line, opening, person, rules } from './leave.testing';

/** The balance at the end of a day. */
const on = (day: string, who: LeavePerson, type: TypeFacts, start: LeaveStart) => balanceOn(entriesOf(who, type, start, parseDay(day)), type, start, parseDay(day));
const byMonth = leaveType({}, rules({ credit: 'MONTHLY' }));
/** Only what HR adds by hand, and nothing comes over. */
const byHand = leaveType({ kind: 'OTHER' }, rules({ credit: 'NONE', days: 0 }));
const DECEMBER = leaveFrom('2026-12-01');

it('days are added in whole hundredths', () => {
  expect([sumOf([0.83, 0.84]), sumOf([0.1, 0.2]), sumOf([4.35, -4.35]), sumOf([])]).toEqual([1.67, 0.3, 0, 0]);
});

describe('the balance on a day', () => {
  it('has the days of a new leave year from its first day on', () => {
    const who = person({ lines: [line('2026-12-24', 'TAKEN', -12)] });
    expect(['2026-12-23', '2026-12-24', '2027-01-04'].map((day) => on(day, who, leaveType(), leaveFrom('2026-01-01')))).toEqual([12, 0, 12]);
  });

  it.each<[string, TypeFacts, number, number]>([
    ['earned leave', earned(), 20, 32], ['earned leave above the limit', earned(), 50, 57], ['casual leave', leaveType(), 3, 12],
    ['earned leave without a limit', earned(rules({ ...EARNED, carryOver: null })), 50, 62],
    // The limit of the last day of the year counts, not that of the next one.
    ['earned leave whose limit ends with the year', earned(rules(EARNED), rules({ ...EARNED, carryOver: null }, '2027-01-01')), 50, 57],
  ])('takes over what was left, up to the limit: %s', (_what, type, left, expected) => {
    expect(on('2027-01-04', person({ lines: [opening('2026-12-01', left, by(type))] }), type, DECEMBER)).toBe(expected);
  });

  it('takes over all of what is below zero', () => {
    expect(on('2027-01-04', person({ lines: [line('2026-12-10', 'TAKEN', -2)] }), leaveType(), DECEMBER)).toBe(10);
  });

  it('goes back over every year that nobody has confirmed', () => {
    const who = person({ lines: [opening('2026-01-01', 30, by(earned())), line('2027-05-03', 'TAKEN', -5, by(earned()))] });
    // 42 are left in 2026, and 49 in 2027.
    expect(['2026-12-31', '2027-12-31', '2028-01-01'].map((day) => on(day, who, earned(), leaveFrom('2026-01-01')))).toEqual([42, 49, 57]);
  });

  it('counts a credit once, written or not', () => {
    const start = leaveFrom('2027-01-01');
    const written = person({ lines: [line('2027-01-01', 'CREDIT', 12, { key: 'YEAR:2027' })] });
    expect([on('2027-02-01', person(), leaveType(), start), on('2027-02-01', written, leaveType(), start)]).toEqual([12, 12]);
  });

  it('looks only at the lines of its own type', () => {
    expect(on('2026-12-31', person({ lines: [opening('2026-12-01', 5), opening('2026-12-01', 9, by(earned()))] }), leaveType(), DECEMBER)).toBe(5);
  });
});

describe('the smallest balance on any day', () => {
  const lowest = (who: LeavePerson, type: TypeFacts, start: LeaveStart, day: string, until: string) =>
    lowestFrom(entriesOf(who, type, start, parseDay(until)), type, start, parseDay(day), parseDay(until));

  it('sees leave that lies ahead', () => {
    const march = ['2027-03-08', '2027-03-09', '2027-03-10'].map((day) => line(day, 'TAKEN', -1));
    const start = leaveFrom('2027-01-01');
    expect(on('2027-02-01', person({ lines: march }), byMonth, start)).toBe(2);
    expect(lowest(person({ lines: march }), byMonth, start, '2027-02-01', '2027-12-31')).toBe(0);
    expect(lowest(person({ lines: [...march, line('2027-02-05', 'TAKEN', -1)] }), byMonth, start, '2027-02-01', '2027-12-31')).toBe(-1);
  });

  it('sees what does not come over into the next leave year, also without a line there', () => {
    const who = person({ lines: [line('2027-06-01', 'ADJUSTED', 3)] });
    const start = leaveFrom('2027-01-01');
    expect(['2027-12-31', '2028-01-01'].map((until) => lowest(who, byHand, start, '2027-07-01', until))).toEqual([3, 0]);
    expect(lowest(who, byHand, start, '2027-05-01', '2027-12-31')).toBe(0);
  });
});

describe('what the page shows of a type', () => {
  const start = leaveFrom('2026-10-01');
  const lines = [
    opening('2026-10-01', 20), line('2027-01-20', 'ADJUSTED', 1), line('2027-02-01', 'TAKEN', -2), line('2027-02-01', 'RETURNED', 1), line('2027-03-10', 'TAKEN', -1),
    line('2027-05-03', 'TAKEN', -3), line('2028-01-04', 'TAKEN', -1),
  ].map((one) => ({ ...one, typeId: 'earned' }));

  it('is last year, what was given and taken until the day, and the leave that lies ahead', () => {
    const shown = balanceOf(person({ lines }), earned(), start, parseDay('2027-03-10'));
    expect(shown).toEqual({
      typeId: 'earned', name: 'Earned leave', shortName: 'Earned', kind: 'EARNED', halfDays: true, ask: true,
      fromLastYear: 20, creditedThisYear: 13, takenThisYear: 2, comingLeave: 4, left: 28,
    });
    expect(on('2027-03-10', person({ lines }), earned(), start)).toBe(20 + 13 - 2);
  });

  it('counts days that are paid out with those that were taken, and gives them back when the run goes back', () => {
    const paidOut = { ...line('2027-03-10', 'PAID_OUT', -5), typeId: 'earned' };
    const back = { ...line('2027-03-10', 'PAID_OUT', 5), typeId: 'earned' };
    const shownWith = (...more: (typeof lines)[number][]) => { const { takenThisYear, left } = balanceOf(person({ lines: [...lines, ...more] }), earned(), start, parseDay('2027-03-10')); return [takenThisYear, left]; };
    expect([shownWith(paidOut), shownWith(paidOut, back)]).toEqual([[7, 23], [2, 28]]);
  });

  it('has nothing from last year in the first leave year', () => {
    expect(balanceOf(person({ lines }), earned(), start, parseDay('2026-10-01'))).toMatchObject({ fromLastYear: null, creditedThisYear: 20, takenThisYear: 0, left: 20 });
    expect(fromLastYear([], earned(), start, leaveYearOf(parseDay('2025-06-01'), 1))).toBeNull();
  });

  it('has no number for a type whose days are not counted', () => {
    const unpaid = leaveType({ kind: 'UNPAID' }, rules({ credit: 'NONE', days: 0 }));
    expect(balanceOf(person(), unpaid, start, parseDay('2027-03-10'))).toMatchObject({ left: null, fromLastYear: null, creditedThisYear: 0, takenThisYear: 0, comingLeave: 0, ask: true });
  });

  it('can be asked for while the type is in use, is for them on that day, and is not only for HR to record', () => {
    const asks = (type: TypeFacts, who = person()) => balanceOf(who, type, start, parseDay('2027-03-10')).ask;
    expect(asks(leaveType())).toBe(true);
    expect(asks(leaveType(), person({ left: '2027-03-09' }))).toBe(false);
    for (const type of [leaveType({ archived: true }), leaveType({}, rules({ onlyHr: true })), leaveType({}, rules({ forWhom: ['INTERN'] })), leaveType({}, rules({}, '2027-06-01'))]) expect(asks(type)).toBe(false);
  });
});

describe('the types that a person has in the list', () => {
  const start = leaveFrom('2026-10-01');
  const listed = (type: TypeFacts, lines: LineFacts[] = [], more: Parameters<typeof person>[0] = {}) => balancesOf(person({ ...more, lines }), [type], start, parseDay('2027-03-10')).length === 1;
  const archived = leaveType({ archived: true });
  const forInterns = leaveType({ kind: 'OTHER' }, rules({ forWhom: ['INTERN'], carryOver: null }));

  it('are those in use that are for them', () => {
    expect([listed(leaveType()), listed(leaveType({ kind: 'UNPAID' }, rules({ credit: 'NONE', days: 0 }))), listed(archived), listed(forInterns)]).toEqual([true, true, false, false]);
  });

  it('and any other with days left, days from last year or a line of this leave year', () => {
    expect(listed(forInterns, [opening('2026-10-01', 2)])).toBe(true);
    expect(listed(forInterns, [opening('2026-10-01', 2), line('2027-01-04', 'TAKEN', -2)])).toBe(true);
    expect(listed(archived, [line('2027-02-01', 'TAKEN', -1), line('2027-02-01', 'RETURNED', 1)])).toBe(true);
    // Nothing came over from last year.
    expect(listed(archived, [opening('2026-10-01', 2)])).toBe(false);
  });

  it('and one whose days were given before it was no longer for them, also while that is not written yet', () => {
    const wasIntern: LeavePerson['jobLines'] = [{ validFrom: null, employmentType: 'INTERN' }, { validFrom: parseDay('2027-02-01'), employmentType: 'FULL_TIME' }];
    expect(listed(forInterns, [], { jobLines: wasIntern })).toBe(true);
    // One day was taken too much last year, and one is given this year.
    const oneDay = leaveType({ kind: 'OTHER' }, rules({ forWhom: ['INTERN'], days: 1 }));
    expect(listed(oneDay, [line('2026-12-10', 'TAKEN', -1)], { jobLines: wasIntern })).toBe(true);
  });
});

it('the numbers are those of today, of the first day of leave before that, and of the last day of somebody who has left', () => {
  const shown = (who: LeavePerson, today: string) => formatDay(asOfDay(who, leaveFrom('2027-01-01'), parseDay(today)));
  expect([shown(person(), '2027-03-10'), shown(person(), '2026-12-25')]).toEqual(['2027-03-10', '2027-01-01']);
  expect(['2027-02-28', '2027-03-10', '2027-04-30'].map((left) => shown(person({ left }), '2027-03-10'))).toEqual(['2027-02-28', '2027-03-10', '2027-03-10']);
});

describe('the lines of a leave year', () => {
  const start = leaveFrom('2026-10-01');
  const yearOf = (year: number) => leaveYearOf(parseDay(`${year}-06-01`), 1);
  const lines = [
    opening('2026-10-01', 20, by(earned())), opening('2026-10-01', 3), line('2027-05-03', 'TAKEN', -0.5),
    line('2027-02-01', 'RETURNED', 1, { enteredAt: parseDay('2027-02-02') }), line('2027-02-01', 'TAKEN', -1, { enteredAt: parseDay('2027-01-28') }),
  ];
  const shown = (year: number, asOf: string, own = lines) =>
    yearLines(person({ lines: own }), [earned(), leaveType()], start, yearOf(year), parseDay(asOf))
      .map(({ id, day, typeId, kind, days, after }) => `${formatDay(day)} ${typeId} ${kind} ${days} = ${after}${id ? '' : ' (not written)'}`);

  it('come oldest first, each with the balance of its type after it, and begin with what came from last year', () => {
    expect(shown(2027, '2027-03-10')).toEqual([
      '2027-01-01 earned CARRIED_OVER 20 = 20 (not written)', '2027-01-01 earned CREDIT 12 = 32 (not written)', '2027-01-01 casual CREDIT 12 = 12 (not written)',
      '2027-02-01 casual TAKEN -1 = 11', '2027-02-01 casual RETURNED 1 = 12', '2027-05-03 casual TAKEN -0.5 = 11.5',
    ]);
  });

  it('have the credits until the day, and those that are written as they were written', () => {
    expect(shown(2026, '2027-03-10')).toEqual(['2026-10-01 earned OPENING 20 = 20', '2026-10-01 casual OPENING 3 = 3']);
    expect(shown(2028, '2027-12-31')).toEqual(['2028-01-01 earned CARRIED_OVER 32 = 32 (not written)']);
    expect(shown(2027, '2027-03-10', [line('2027-01-01', 'CREDIT', 12, { key: 'YEAR:2027' })])).toEqual(['2027-01-01 earned CREDIT 12 = 12 (not written)', '2027-01-01 casual CREDIT 12 = 12']);
  });

  it('of one day begin with the opening balance, then what is given', () => {
    const day = '2027-01-01';
    const first = [line(day, 'TAKEN', -1), line(day, 'CREDIT', 12, { key: 'YEAR:2027' }), opening(day, 3), line(day, 'ADJUSTED', -1, { key: 'OPENING:x', enteredAt: parseDay('2027-02-01') })];
    const sorted = yearLines(person({ lines: first }), [leaveType()], leaveFrom(day), yearOf(2027), parseDay('2027-03-10'));
    expect(sorted.map(({ kind, after }) => `${kind} ${after}`)).toEqual(['OPENING 3', 'CREDIT 15', 'TAKEN 14', 'ADJUSTED 13']);
  });
});

describe('a day off that is owed', () => {
  const owed = leaveType({ kind: 'DAY_OFF_OWED' }, rules({ credit: 'NONE', days: 0, carryOver: null }));
  const added = (day: string, giveBy: string | null, days = 1) => line(day, 'ADJUSTED', days, { giveBy: giveBy ? parseDay(giveBy) : null });
  const late = (today: string, ...lines: LineFacts[]) => {
    const start = leaveFrom('2027-01-01');
    return lateDays(lines, balanceOf(person({ lines }), owed, start, parseDay(today)).left!, parseDay(today));
  };

  it('is given until the end of the second month after it', () => {
    expect(['2027-01-15', '2027-12-31', '2026-12-05'].map((day) => formatDay(giveByOf(parseDay(day))))).toEqual(['2027-03-31', '2028-02-29', '2027-02-28']);
  });

  it('is late from the day after that on', () => {
    expect(['2027-03-31', '2027-04-01', '2028-01-01'].map((today) => late(today, added('2027-01-15', '2027-03-31')))).toEqual([0, 1, 1]);
  });

  it('is given in the order in which they came', () => {
    const [january, february] = [added('2027-01-15', '2027-03-31'), added('2027-02-10', '2027-04-30')];
    expect(late('2027-04-10', january, february, line('2027-03-20', 'TAKEN', -1))).toBe(0);
    expect(late('2027-04-10', january, february, line('2027-03-20', 'TAKEN', -1), line('2027-03-20', 'RETURNED', 1))).toBe(1);
    expect(late('2027-05-01', january, february, added('2027-03-01', null, -0.5))).toBe(1.5);
  });

  it('is never late without such a day, as in the opening balance', () => {
    expect(late('2027-04-10', opening('2027-01-01', 5), line('2027-01-01', 'ADJUSTED', -2, { key: 'OPENING:x' }), added('2027-01-15', '2027-03-31'))).toBe(1);
    expect(late('2027-04-10', added('2027-01-15', null))).toBe(0);
  });
});

describe('the opening balance', () => {
  const start = leaveFrom('2027-10-01');
  const least = (type: TypeFacts, ...lines: LineFacts[]) => smallestOpening(person({ lines: lines.map((one) => ({ ...one, typeId: type.id })) }), type, start);

  it('is the number that was entered, with its corrections', () => {
    const lines = [opening('2027-10-01', 10), line('2027-10-01', 'ADJUSTED', -2.5, { key: 'OPENING:x' }), line('2027-10-05', 'ADJUSTED', 1), opening('2027-10-01', 4, { typeId: 'earned' })];
    expect([openingOf(lines, 'casual'), openingOf(lines, 'earned'), openingOf(lines, 'sick'), openingOf([opening('2027-10-01', 0)], 'casual')]).toEqual([7.5, 4, null, 0]);
  });

  it('can become as low as no balance falls below zero', () => {
    expect(least(leaveType(), opening('2027-10-01', 10), line('2027-11-02', 'ADJUSTED', -7))).toBe(7);
    expect(least(leaveType(), opening('2027-10-01', 10), line('2027-11-02', 'ADJUSTED', -6.75))).toBe(6.75);
    expect(least(leaveType(), opening('2027-10-01', 10))).toBe(0);
    expect(least(leaveType())).toBe(0);
  });

  it('does not matter for days that would not have come over anyway', () => {
    expect(least(leaveType(), opening('2027-10-01', 5), line('2028-01-10', 'TAKEN', -12))).toBe(0);
    expect(least(earned(), opening('2027-10-01', 60), line('2028-01-10', 'TAKEN', -57))).toBe(45);
  });

  it('is looked at until the last line, in whatever leave year that is', () => {
    const byHandWithoutLimit = leaveType({ kind: 'OTHER' }, rules({ credit: 'NONE', days: 0, carryOver: null }));
    for (const day of ['2028-12-30', '2029-06-01']) expect(least(byHandWithoutLimit, opening('2027-10-01', 5), line(day, 'TAKEN', -2))).toBe(2);
  });

  it('can always stay as it is', () => {
    expect(least(byHand, opening('2027-10-01', 5), line('2028-02-01', 'TAKEN', -1))).toBe(5);
  });
});

describe('the most that can be taken away', () => {
  const start = leaveFrom('2027-10-01');
  const most = (day: string, type: TypeFacts, ...lines: LineFacts[]) => mostToTake(person({ lines }), type, start, parseDay(day));

  it('leaves no balance below zero, on that day or later', () => {
    expect(most('2027-12-01', leaveType(), opening('2027-10-01', 4.5))).toBe(4.5);
    expect(most('2027-12-01', leaveType(), opening('2027-10-01', 4.5), line('2027-12-20', 'TAKEN', -1.75))).toBe(2.75);
    expect(most('2027-12-01', byHand, opening('2027-10-01', 4), line('2027-12-20', 'ADJUSTED', 9))).toBe(4);
  });

  it('can be more than what comes over', () => {
    // 60 are there, 45 come over, 12 are given, and 50 are taken: 38 must come over.
    expect(most('2027-12-01', earned(), opening('2027-10-01', 60, by(earned())), line('2028-01-10', 'TAKEN', -50, by(earned())))).toBe(22);
  });

  it('is nothing when a balance is below zero already', () => {
    expect(most('2027-12-01', byHand, opening('2027-10-01', 2), line('2028-02-01', 'TAKEN', -1))).toBe(0);
    expect(most('2027-12-01', byHand)).toBe(0);
  });
});
