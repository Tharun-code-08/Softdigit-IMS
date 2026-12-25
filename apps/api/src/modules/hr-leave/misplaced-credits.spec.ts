import { formatDay, parseDay } from '../payroll/pay-lines';
import { creditsOf, type LeavePerson, type LineFacts } from './credits';
import type { TypeFacts } from './leave-rules';
import { by, EARNED, earned, leaveFrom, leaveType, line, opening, person, rules } from './leave.testing';
import { misplacedCredits } from './misplaced-credits';

describe('after the joining day was corrected', () => {
  const start = leaveFrom('2027-01-01');
  const byMonth = leaveType({}, rules({ credit: 'MONTHLY' }));
  /** Somebody with a wrong joining day until `on`: by then the server had given the days that go with it. */
  const corrected = (typed: string, really: string, on: string, type: TypeFacts, lines: LineFacts[] = [], from = start): LeavePerson => {
    const written = creditsOf(person({ joined: typed }), type, from, parseDay(on)).map(({ key, day, days }) => line(formatDay(day), 'CREDIT', days, { ...by(type), key }));
    return person({ joined: really, lines: [...written, ...lines] });
  };
  const said = (who: LeavePerson, type: TypeFacts, asOf: string, from = start) => misplacedCredits(who, type, from, parseDay(asOf));
  const share = leaveType({}, rules({ joining: 'MONTHS_LEFT' }));

  it('says on which day the days of a written credit come now, and what to do', () => {
    expect(said(corrected('2025-03-01', '2026-11-15', '2027-03-20', earned()), earned(), '2027-03-20')).toEqual([
      'The 12 days of 1 January 2027 do not fit the joining day any more. By that day they come on 15 November 2027. Take them off here, and add them on that day.',
    ]);
    expect(said(corrected('2027-03-01', '2027-03-20', '2027-03-10', byMonth), byMonth, '2027-03-10')).toEqual([
      'The 1 day of 1 March 2027 does not fit the joining day any more. By that day it comes on 20 March 2027. Take it off here, and add it on that day.',
    ]);
    expect(said(corrected('2027-10-18', '2027-11-18', '2027-11-01', share), share, '2027-11-01')).toEqual([
      'The 3 days of 18 October 2027 do not fit the joining day any more. By that day 2 days come on 18 November 2027. Take them off here, and add 2 days on that day.',
    ]);
  });

  it('says only to take them off when they do not come any more in that leave year', () => {
    const [who, takeOff] = [corrected('2025-03-01', '2027-01-05', '2027-03-20', earned()), 'The 12 days of 1 January 2027 do not fit the joining day any more. Take them off here.'];
    expect(said(who, earned(), '2027-03-20')).toEqual([takeOff]);
    // Earned leave comes over, so it stays wrong in the next leave year.
    expect(said(who, earned(), '2028-02-10')).toEqual([takeOff]);
    // From May on there are others.
    expect(said(corrected('2020-01-01', '2027-05-01', '2027-02-10', byMonth), byMonth, '2027-02-10')).toEqual(
      ['January', 'February'].map((month) => `The 1 day of 1 ${month} 2027 does not fit the joining day any more. Take it off here.`),
    );
  });

  it('says it without an "if" while nothing was entered by hand since', () => {
    const lines = [opening('2027-01-01', 5), line('2027-06-01', 'ADJUSTED', -2), line('2027-01-01', 'ADJUSTED', 1, { key: 'OPENING:x', enteredAt: parseDay('2027-11-25') })];
    expect(said(corrected('2027-11-18', '2028-01-10', '2027-12-01', share, lines), share, '2027-12-01')).toEqual([
      'The 2 days of 18 November 2027 do not fit the joining day any more. Take them off here.',
    ]);
  });

  it('says nothing while the balance is the right one', () => {
    // They came earlier in the same leave year, and some are used.
    const used = line('2027-04-06', 'ADJUSTED', -3, by(earned()));
    expect(said(corrected('2026-03-15', '2026-02-15', '2027-05-20', earned(), [used]), earned(), '2027-05-20')).toEqual([]);
    const enteredLate = line('2027-03-05', 'ADJUSTED', -1, { ...by(earned()), enteredAt: parseDay('2027-03-20') });
    expect(said(corrected('2026-03-15', '2026-03-10', '2027-05-20', earned(), [opening('2027-01-01', 5, by(earned())), enteredLate]), earned(), '2027-05-20')).toEqual([]);
    // They came later, but have come by now.
    expect(said(corrected('2025-03-01', '2026-11-15', '2027-12-10', earned()), earned(), '2027-12-10')).toEqual([]);
    // Those of 2027 have lapsed, and those of 2028 are here.
    expect(said(corrected('2027-12-01', '2028-01-05', '2028-03-20', leaveType()), leaveType(), '2028-03-20')).toEqual([]);
  });

  it('names the difference when the joining day gives another number of days', () => {
    const backSinceLastYear = leaveType({ kind: 'OTHER', restoredOn: parseDay('2026-06-10') }, rules({ joining: 'MONTHS_LEFT' }));
    for (const type of [share, backSinceLastYear]) {
      expect(said(corrected('2027-11-18', '2027-10-18', '2027-12-20', type), type, '2027-12-20')).toEqual([
        'The 2 days of 18 November 2027 do not fit the joining day any more. By that day 3 days came on 18 October 2027. Add 1 day here.',
      ]);
    }
    // A waiting time that ends on the first day of the type gives all days. One that was over before gives a share.
    const fromJune = leaveType({ kind: 'OTHER' }, rules({ days: 3, joining: 'MONTHS_LEFT', afterMonths: 6 }, '2027-06-01'));
    expect(said(corrected('2026-11-15', '2026-12-01', '2027-06-15', fromJune), fromJune, '2027-06-15')).toEqual([
      'The 2 days of 1 June 2027 do not fit the joining day any more. By that day 3 days came on 1 June 2027. Add 1 day here.',
    ]);
    expect(said(corrected('2026-12-01', '2026-11-15', '2027-06-15', fromJune), fromJune, '2027-06-15')).toEqual([
      'The 3 days of 1 June 2027 do not fit the joining day any more. By that day 2 days came on 1 June 2027. Take 1 day off here.',
    ]);
  });

  it('takes off only what is still there of an earlier leave year', () => {
    // 52 were left in 2027, and 45 came over. Without the 12 days it is 40.
    const who = corrected('2025-03-01', '2027-01-05', '2028-01-20', earned(), [opening('2027-01-01', 40, by(earned()))]);
    expect(said(who, earned(), '2028-01-20')).toEqual(['The 12 days of 1 January 2027 do not fit the joining day any more. Take 5 days off here.']);
  });

  it('takes off days that were due before leave started here only when the opening balance has them', () => {
    const april = leaveFrom('2027-04-01');
    const saidOf = (typed: string, really: string, type: TypeFacts, ...lines: LineFacts[]) => said(corrected(typed, really, '2027-05-20', type, lines, april), type, '2027-05-20', april);
    const wrong = (days: string, came: string) => `The ${days} of 10 May 2027 do not fit the joining day any more. By that day ${came}, before leave started here.`;
    const twelve = wrong('12 days', 'they came on 10 February 2027');
    expect(saidOf('2026-05-10', '2026-02-10', earned())).toEqual([`${twelve} Take them off here, if the opening balance has them already.`]);
    const entered = [line('2027-05-12', 'TAKEN', -3, by(earned())), line('2027-05-19', 'ADJUSTED', 1, by(earned()))];
    expect(saidOf('2026-05-10', '2026-02-10', earned(), ...entered)).toEqual([`${twelve} Take 10 days off here, if the opening balance has them already and that is not done yet.`]);
    // Another number: without them in the opening balance the difference is still open.
    const eight = wrong('8 days', '10 days came on 10 March 2027');
    const saidOfShare = (...lines: LineFacts[]) => saidOf('2027-05-10', '2027-03-10', share, ...lines);
    expect(saidOfShare()).toEqual([`${eight} Take them off here, if the opening balance has the 10 days already. Add 2 days here, if the opening balance does not have the 10 days.`]);
    expect(saidOfShare(line('2027-05-12', 'TAKEN', -8))).toEqual([`${eight} Add 2 days here, if the opening balance does not have the 10 days.`]);
    expect(saidOfShare(line('2027-05-20', 'ADJUSTED', 2))).toEqual([
      `${eight} Take them off here, if the opening balance has the 10 days already and that is not done yet. Add 2 days here, if the opening balance does not have the 10 days and that is not done yet.`,
    ]);
    const more = earned(rules(EARNED), rules({ ...EARNED, days: 18 }, '2027-04-01'));
    const eighteen = wrong('18 days', '12 days came on 10 February 2027');
    expect(saidOf('2026-05-10', '2026-02-10', more)).toEqual([
      `${eighteen} Take them off here, if the opening balance has the 12 days already. Take 6 days off here, if the opening balance does not have the 12 days.`,
    ]);
    // Only 3 are not used.
    expect(saidOf('2026-05-10', '2026-02-10', more, line('2027-05-12', 'TAKEN', -15, by(more)))).toEqual([
      `${eighteen} Take 3 days off here, if the opening balance has the 12 days already. Take 3 days off here, if the opening balance does not have the 12 days.`,
    ]);
    const twoSinceMay = leaveType({ kind: 'OTHER' }, rules({ days: 1 }), rules({ days: 2 }, '2027-05-01'));
    expect(saidOf('2027-05-10', '2027-03-10', twoSinceMay)).toEqual([
      `${wrong('2 days', '1 day came on 10 March 2027')} Take them off here, if the opening balance has the 1 day already. Take 1 day off here, if the opening balance does not have the 1 day.`,
    ]);
  });

  it('never asks for more than can be taken off', () => {
    const after = (type: TypeFacts, really: string, on: string, used: number) => said(corrected('2025-03-01', really, on, type, [line('2027-02-08', 'TAKEN', -used, by(type))]), type, on);
    expect(after(earned(), '2026-11-15', '2027-03-20', 3)).toEqual([
      'The 12 days of 1 January 2027 do not fit the joining day any more. By that day they come on 15 November 2027. Take 9 days off here, and add them on that day.',
    ]);
    expect(after(earned(), '2026-11-15', '2027-03-20', 12)).toEqual([]);
    // Only 2 of the 12 come later, and more than that is used.
    expect(said(corrected('2027-01-02', '2027-11-18', '2027-03-20', share, [line('2027-02-08', 'TAKEN', -11)]), share, '2027-03-20')).toEqual([
      'The 12 days of 2 January 2027 do not fit the joining day any more. By that day 2 days come on 18 November 2027. Take 1 day off here.',
    ]);
    // Of last year only what came over is still there.
    const last = [opening('2027-01-01', 0, by(earned())), line('2027-06-01', 'TAKEN', -5, by(earned()))];
    expect(said(corrected('2025-03-01', '2027-01-05', '2028-02-10', earned(), last), earned(), '2028-02-10')).toEqual([
      'The 12 days of 1 January 2027 do not fit the joining day any more. Take 7 days off here.',
    ]);
    // 3 of the 12 came over.
    const kept = leaveType({}, rules({ credit: 'MONTHLY', carryOver: null }));
    expect(said(corrected('2020-01-01', '2028-01-01', '2028-02-10', kept, [line('2027-06-01', 'TAKEN', -9)]), kept, '2028-02-10')).toHaveLength(3);
    // Four are given too many until May, and only two are left.
    expect(after(byMonth, '2027-05-01', '2027-05-10', 3)).toEqual(
      ['January', 'February'].map((month) => `The 1 day of 1 ${month} 2027 does not fit the joining day any more. Take it off here.`),
    );
  });

  /** Days that HR took off when it read the page before they came. */
  const GIVE_BACK = 'If days were taken off here for this before then and not added back yet, add as many again';

  it('says "if" where HR may have done it already, and tells them when the days have to come back', () => {
    const wrong = 'The 12 days of 1 January 2027 do not fit the joining day any more. By that day they';
    const [off, back] = [line('2027-03-20', 'ADJUSTED', -12, by(earned())), line('2027-11-15', 'ADJUSTED', 12, by(earned()))];
    const on = (day: string, ...lines: LineFacts[]) => said(corrected('2025-03-01', '2026-11-15', '2027-03-20', earned(), lines), earned(), day);
    expect(on('2027-03-21', opening('2027-01-01', 20, by(earned())), off)).toEqual([`${wrong} come on 15 November 2027. Take them off here, if that is not done yet, and add them on that day.`]);
    expect(on('2027-03-21', off)).toEqual([]);
    const giveBack = [`${wrong} came on 15 November 2027. ${GIVE_BACK}.`];
    expect([on('2027-11-14', off), on('2027-11-15', off), on('2028-02-10', off)]).toEqual([[], giveBack, giveBack]);
    expect([on('2027-11-15', off, back), on('2028-02-10', off, back)]).toEqual([[], []]);
    // Used up after that day.
    expect(on('2027-12-10', line('2027-12-01', 'ADJUSTED', -12, by(earned())))).toEqual([]);
  });

  it('gives back only as many days as were taken off, and what the joining day gives more or less', () => {
    const more = earned(rules(EARNED), rules({ ...EARNED, days: 18 }, '2027-06-01'));
    // 3 of the 12 are used, so 9 were taken off, and 15 are right.
    const nine = [line('2027-02-08', 'TAKEN', -3, by(more)), line('2027-03-20', 'ADJUSTED', -9, by(more))];
    expect(said(corrected('2025-03-01', '2026-11-15', '2027-03-20', more, nine), more, '2027-11-15')).toEqual([
      `The 12 days of 1 January 2027 do not fit the joining day any more. By that day 18 days came on 15 November 2027. ${GIVE_BACK} and 6 days more. Otherwise add 6 days here, if that is not done yet.`,
    ]);
    const three = corrected('2027-10-18', '2027-11-18', '2027-11-01', share, [line('2027-11-01', 'ADJUSTED', -3)]);
    const less = `The 3 days of 18 October 2027 do not fit the joining day any more. By that day 2 days came on 18 November 2027. ${GIVE_BACK}, but 1 day less.`;
    expect(said(three, share, '2027-11-20')).toEqual([less]);
    expect(said({ ...three, lines: [opening('2027-01-01', 5), ...three.lines] }, share, '2027-11-20')).toEqual([`${less} Otherwise take 1 day off here, if that is not done yet.`]);
    // 11 of the 12 are used, and only 2 come.
    const eleven = [line('2027-02-08', 'TAKEN', -11), line('2027-03-20', 'ADJUSTED', -1)];
    expect(said(corrected('2027-01-02', '2027-11-18', '2027-03-20', share, eleven), share, '2027-11-18')).toEqual([]);
  });

  it('says no more about days that were taken off once their leave year is over', () => {
    // Typed a year too early: the days of 2027 are nobody's, and those of 2028 are right.
    const who = corrected('2027-01-10', '2028-01-10', '2027-12-29', leaveType(), [line('2027-12-29', 'ADJUSTED', -12)]);
    expect([said(who, leaveType(), '2027-12-29'), said(who, leaveType(), '2028-01-20')]).toEqual([[], []]);
    // 6 were given, 4 used and 2 taken off, so nothing came over into 2028. What came over into 2029 is right.
    const some = leaveType({}, rules({ credit: 'MONTHLY', carryOver: null }));
    const lines = [line('2027-04-05', 'TAKEN', -4), line('2027-06-10', 'ADJUSTED', -2)];
    expect(said(corrected('2020-01-01', '2028-01-01', '2027-06-10', some, lines), some, '2029-02-10')).toEqual([]);
  });

  it('knows that a type was given by hand until leave started here', () => {
    const april = leaveFrom('2027-04-01');
    const byYearFromApril = leaveType({ kind: 'OTHER' }, rules({ credit: 'NONE', days: 0 }), rules({ days: 6 }, '2027-04-01'));
    expect(said(corrected('2027-05-10', '2026-02-10', '2027-05-20', byYearFromApril, [], april), byYearFromApril, '2027-05-20', april)).toEqual([
      'The 6 days of 10 May 2027 do not fit the joining day any more. Take them off here.',
    ]);
  });

  it('does not ask for days back that would have lapsed since', () => {
    const waits = leaveType({ kind: 'OTHER' }, rules({ afterMonths: 12 }));
    const who = corrected('2025-03-01', '2026-11-15', '2027-03-20', waits, [line('2027-03-20', 'ADJUSTED', -12)]);
    expect([said(who, waits, '2027-12-31').length, said(who, waits, '2028-01-10')]).toEqual([1, []]);
  });

  it('says nothing about a credit that fits', () => {
    expect(said(corrected('2024-03-01', '2025-03-01', '2027-03-20', earned()), earned(), '2027-03-20')).toEqual([]);
    // The parts of a month differ by a hundredth.
    const tenDays = leaveType({}, rules({ credit: 'MONTHLY', days: 10 }));
    expect(said(corrected('2020-01-01', '2027-02-20', '2027-03-25', tenDays), tenDays, '2027-03-25')).toEqual([
      'The 0.83 days of 1 January 2027 do not fit the joining day any more. Take them off here.',
    ]);
  });

  it('does not blame the joining day when something else has changed since', () => {
    const [mine, asOf] = ['2020-01-01', '2027-12-10'];
    const after = (given: TypeFacts, now: TypeFacts, more: Partial<LeavePerson> = {}) => said({ ...corrected(mine, mine, asOf, given), ...more }, now, asOf);
    // They left before the day on which the days came.
    expect(after(leaveType(), leaveType(), { exitDate: parseDay('2026-12-31') })).toEqual([]);
    // The type is in the archive, or came back from there once or twice in the leave year.
    const back = (day: string) => leaveType({ kind: 'OTHER', restoredOn: parseDay(day) }, rules({ joining: 'MONTHS_LEFT' }));
    expect([after(leaveType(), leaveType({ archived: true })), after(share, back('2027-06-10')), after(back('2027-06-10'), back('2027-09-01'))]).toEqual([[], [], []]);
    // It came back in the next leave year, and the joining day is only a month later.
    const noLimit = (more: Partial<TypeFacts> = {}) => leaveType({ kind: 'OTHER', ...more }, rules({ days: 5, carryOver: null }));
    expect(said(corrected('2026-12-15', '2027-02-04', '2027-10-01', noLimit()), noLimit({ restoredOn: parseDay('2028-01-01') }), '2028-02-17')).toEqual([]);
    // Another job from the first of last month on.
    const partTime: LeavePerson['jobLines'] = [{ validFrom: null, employmentType: 'FULL_TIME' }, { validFrom: parseDay('2027-11-01'), employmentType: 'PART_TIME' }];
    const forFullTime = leaveType({ kind: 'OTHER' }, rules({ credit: 'MONTHLY', forWhom: ['FULL_TIME'] }));
    expect(after(forFullTime, forFullTime, { jobLines: partTime })).toEqual([]);
    // The job that the type is for was entered again, from a later day on.
    const soon: LeavePerson['jobLines'] = [{ validFrom: null, employmentType: 'CONTRACT' }, { validFrom: parseDay('2027-12-20'), employmentType: 'FULL_TIME' }];
    const yearlyForFullTime = leaveType({ kind: 'OTHER' }, rules({ forWhom: ['FULL_TIME'] }));
    expect(said(person({ jobLines: soon, lines: [line('2027-11-01', 'CREDIT', 12, { key: 'YEAR:2027' })] }), yearlyForFullTime, asOf)).toEqual([]);
    // Other rules from the day on which the days had come already: people keep them.
    const fromToday = (more: Parameters<typeof rules>[0]) => leaveType({ kind: 'OTHER' }, rules(more, asOf));
    expect(after(fromToday({ days: 5 }), fromToday({ days: 5, forWhom: ['INTERN'] }))).toEqual([]);
    for (const joiningDate of [parseDay(mine), parseDay(asOf), null]) expect(after(fromToday({ days: 5 }), fromToday({ days: 8 }), { joiningDate })).toEqual([]);
  });

  it('looks only at the credits of that type, and not while it is in the archive: nobody can enter a line then', () => {
    const study = leaveType({ id: 'study', kind: 'OTHER' }, rules({ afterMonths: 12 }));
    const who = corrected('2025-03-01', '2027-01-05', '2027-03-20', study, [opening('2027-01-01', 5)]);
    expect([said(who, study, '2027-03-20').length, said(who, { ...study, archived: true }, '2027-03-20'), said(who, leaveType(), '2027-03-20')]).toEqual([1, [], []]);
  });
});
