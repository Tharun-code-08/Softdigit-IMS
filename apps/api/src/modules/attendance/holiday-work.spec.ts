import { byHand, checkIn, checkOut, GENERAL, leave, rejected, typed, workDay } from './attendance.testing';
import { choiceProblem } from './extra-changes';
import { dayExtra } from './extra-day';
import { whyNoOtherDay } from './holiday-work';
import { choice, clockAt, full, holiday, LATER, on, short, usual, view, worked, works, type Given } from './extra.testing';

/** Thursday the 14th is a holiday, and somebody worked 5 hours on it. */
const HOURS = [checkIn(on('14 09:00')), checkOut(on('14 14:00'))];
const GIVEN: Given = { days: { 14: holiday('14') }, punches: HOURS };
const typedOn = (day: string, from: string, to: string) => typed(on(`${day} ${from}`), on(`${day} ${to}`), `${full('19')} 10:00`);
const work = (given: Given) => works(given)[0]?.work;
const days = (...them: string[]) => them.map(full);

describe('work on a paid holiday', () => {
  it('waits for a choice, since the check-out came', () => {
    expect(works(GIVEN)).toEqual([{
      work: { date: full('14'), holiday: 'Pongal', workedMinutes: 300, counts: true, choice: null, problem: null, waits: true, otherDays: days('11', '12', '13', '15', '16') },
      since: new Date(on('14 14:00').getTime() + 5000),
    }]);
  });

  it('nothing to choose without work, before January, or for whoever is outside the rules', () => {
    expect(works({ ...GIVEN, punches: [] })).toEqual([]);
    const christmas = { days: { '2026-12-28': holiday('2026-12-28') }, punches: [checkIn(on('2026-12-28 09:00')), checkOut(on('2026-12-28 14:00'))] };
    expect(works(christmas)).toEqual([]);
    expect(works({ ...GIVEN, facts: { jobLines: [{ validFrom: null, legalGroup: 'TRAVELLING' }] } })).toEqual([]);
    expect(works({ ...GIVEN, facts: { jobLines: [{ validFrom: null, legalGroup: null }] } })).toHaveLength(1);
  });

  it('is found on a holiday that the roster has as a day off', () => {
    const off: Given = { days: { 14: workDay(full('14'), 'OFF') }, planned: { 14: { kind: 'HOLIDAY', holiday: 'Pongal' } }, punches: HOURS };
    expect(work(off)).toMatchObject({ holiday: 'Pongal', workedMinutes: 300, waits: true, otherDays: days('11', '12', '13', '15', '16') });
    expect(choiceProblem(view(off), { date: full('14'), otherDay: full('13') })).toBeNull();
    expect(work({ ...off, facts: { choices: [choice('14')] } })).toMatchObject({ holiday: 'Pongal', problem: null, waits: false });
    // A day off of the roster on any other day is none.
    expect(works({ ...off, planned: {} })).toEqual([]);
  });

  it('is none where HR says by hand that nobody worked; for one half it is at most half a day', () => {
    const said = (first: 'PRESENT' | 'ABSENT', second: 'PRESENT' | 'ABSENT'): Given => ({ ...GIVEN, corrections: { 14: [byHand(first, second, `${full('19')} 10:00`)] } });
    expect(works(said('ABSENT', 'ABSENT'))).toEqual([]);
    expect(work(said('PRESENT', 'ABSENT'))).toMatchObject({ workedMinutes: 240, waits: true });
    const free = { days: { ...GIVEN.days, 13: workDay(full('13'), 'OFF') }, facts: { choices: [choice('14', '13')] } };
    expect(work({ ...said('ABSENT', 'ABSENT'), ...free })).toMatchObject({ workedMinutes: 0, problem: 'NO_WORK', waits: true });
  });

  it('waits since HR said no to a request for a correction', () => {
    expect(works({ ...GIVEN, answered: { 14: '19 10:00' } })[0].since).toEqual(on('19 10:00'));
  });

  it('says whether somebody has to choose once the choice is gone', () => {
    const counts = (given: Given) => work({ ...GIVEN, ...given, facts: { choices: [choice('14')], ...given.facts } }).counts;
    expect(counts({})).toBe(true);
    expect(counts({ punches: [] })).toBe(false);
    expect(counts({ days: {} })).toBe(false);
    expect(counts({ facts: { choices: [choice('14')], jobLines: [{ validFrom: null, legalGroup: 'MANAGER' }] } })).toBe(false);
  });

  it('nothing while the day itself waits', () => {
    expect(works({ ...GIVEN, punches: [checkIn(on('14 09:00'), { marks: ['OUTSIDE'], place: 'OUTSIDE' }), HOURS[1]] })).toEqual([]);
    expect(works({ ...GIVEN, asked: ['14'] })).toEqual([]);
  });

  it('a shift on the holiday where HR marks the days: once times were typed', () => {
    const marked = { days: { 14: workDay(full('14'), GENERAL, { holiday: 'Pongal', way: 'HR_MARKS' }) } };
    expect(works(marked)).toEqual([]);
    expect(works({ ...marked, corrections: { 14: [byHand('PRESENT', 'PRESENT', `${full('19')} 10:00`)] } })).toEqual([]);
    expect(work({ ...marked, corrections: { 14: [typedOn('14', '09:00', '18:00')] } })).toMatchObject({ workedMinutes: 480, waits: true });
  });

  it('a shift on the holiday without a duty to check in: check-ins show the work, and are no extra time', () => {
    const came = [checkIn(on('14 09:00')), checkOut(on('14 19:00'))];
    const shift = (way: 'HR_MARKS' | 'NOT_NEEDED') => ({ 14: workDay(full('14'), GENERAL, { holiday: 'Pongal', way }) });
    const present = { 14: [byHand('PRESENT', 'PRESENT', `${full('19')} 10:00`)] };
    for (const way of ['HR_MARKS', 'NOT_NEEDED'] as const) {
      const given: Given = { days: shift(way), punches: came, corrections: present };
      expect(work(given)).toMatchObject({ workedMinutes: 540, choice: null, waits: true });
      expect(short(given)).toEqual([]);
      expect(work({ ...given, facts: { choices: [choice('14')] } })).toMatchObject({ problem: null, waits: false });
      expect(works({ ...given, punches: came.map((punch) => ({ ...punch, ...rejected(`${full('19')} 10:00`) })) })).toEqual([]);
    }
  });

  it('a choice settles it', () => {
    const made = choice('14');
    expect(work({ ...GIVEN, facts: { choices: [made] } })).toMatchObject({
      choice: { id: made.id, choice: 'DOUBLE_PAY', otherDay: null, madeBy: 'PERSON', by: 'HR person', at: on('20 10:00').toISOString() }, problem: null, waits: false, otherDays: [],
    });
    const free = { ...GIVEN, days: { ...GIVEN.days, 13: workDay(full('13'), 'OFF') }, facts: { choices: [choice('14', '13')] } };
    expect(work(free)).toMatchObject({ choice: { choice: 'OTHER_DAY', otherDay: full('13') }, problem: null, waits: false });
  });

  it('is only shown once the day is too old', () => {
    expect(work({ ...GIVEN, clock: { ...LATER, firstDay: full('15') } })).toMatchObject({ choice: null, waits: false, otherDays: [] });
  });

  it('when nobody worked any more: another day off waits again, double pay does not', () => {
    const no = { ...GIVEN, days: { ...GIVEN.days, 13: workDay(full('13'), 'OFF') }, punches: HOURS.map((punch) => ({ ...punch, ...rejected(`${full('21')} 10:00`) })) };
    expect(works({ ...no, facts: { choices: [choice('14', '13')] } })).toMatchObject([{ work: { workedMinutes: 0, problem: 'NO_WORK', waits: true }, since: on('21 10:00') }]);
    expect(work({ ...no, facts: { choices: [choice('14')] } })).toMatchObject({ workedMinutes: 0, problem: null, waits: false });
  });

  it('when the day is no holiday any more', () => {
    const plain = { days: { 13: workDay(full('13'), 'OFF') }, punches: worked('14', 8) };
    expect(work({ ...plain, facts: { choices: [choice('14', '13')] } })).toMatchObject({ holiday: null, problem: 'NO_WORK', waits: true });
    expect(work({ ...plain, facts: { choices: [choice('14')] } })).toMatchObject({ holiday: null, problem: null, waits: false });
  });

  it('when the other day is not free any more, or was worked', () => {
    const chosen = { ...GIVEN, facts: { choices: [choice('14', '13')] } };
    expect(work(chosen)).toMatchObject({ problem: 'OTHER_DAY', waits: true });
    const free = { ...GIVEN.days, 13: workDay(full('13'), 'OFF') };
    const came = [checkIn(on('13 09:00')), checkOut(on('13 12:00'), { receivedAt: on('22 08:00') })];
    expect(works({ ...chosen, days: free, punches: [...HOURS, ...came] })).toMatchObject([{ work: { problem: 'OTHER_DAY', waits: true }, since: on('22 08:00') }]);
    expect(work({ ...chosen, days: free, punches: [...HOURS, ...came.map((punch) => ({ ...punch, ...rejected(`${full('22')} 10:00`) }))] })).toMatchObject({ problem: null, waits: false });
  });
});

describe('a choice whose other day is no day off in exchange any more', () => {
  const free = (more: Given): Given => ({ ...GIVEN, days: { ...GIVEN.days, 13: workDay(full('13'), 'OFF') }, facts: { choices: [choice('14', '13')] }, ...more });

  it('waits again when a holiday or a weekly day off came onto it', () => {
    expect(work(free({}))).toMatchObject({ problem: null, waits: false });
    expect(work(free({ planned: { 13: { kind: 'HOLIDAY', holiday: 'Second day' } } }))).toMatchObject({ problem: 'OTHER_DAY', waits: true });
    expect(work(free({ planned: { 13: { kind: 'OFF', holiday: null } } }))).toMatchObject({ problem: 'OTHER_DAY', waits: true });
  });

  it('stands when the roster itself had given a shift on a weekly day off, until a holiday comes', () => {
    const facts = { choices: [choice('14', '13', '20 10:00', true)] };
    expect(work(free({ facts, planned: { 13: { kind: 'OFF', holiday: null } } }))).toMatchObject({ problem: null, waits: false });
    expect(work(free({ facts, planned: { 13: { kind: 'HOLIDAY', holiday: 'Second day' } } }))).toMatchObject({ problem: 'OTHER_DAY', waits: true });
  });
});

describe('the other day', () => {
  const why = (given: Given, day: string) => whyNoOtherDay(view({ ...GIVEN, ...given, days: { ...GIVEN.days, ...given.days } }), full('14'), full(day));

  it('is at most three days away, a day with a shift and no holiday', () => {
    expect(['11', '12', '13', '15', '16'].map((day) => why({}, day))).toEqual([null, null, null, null, null]);
    // The 10th and the 17th are Sundays.
    expect(['10', '14', '18'].map((day) => why({}, day))).toEqual(Array(3).fill('Choose another day off at most 3 days before or after the holiday.'));
    expect(why({}, '17')).toBe('There is no shift on the other day. Choose a day on which this person would work.');
    expect(why({ days: { 15: holiday('15') } }, '15')).toMatch('is a holiday');
    expect(why({ days: { 15: workDay(full('15'), GENERAL, { holiday: 'Second day' }) } }, '15')).toMatch('is a holiday');
    expect(why({ days: { 15: workDay(full('15'), 'NOT_WORKING') } }, '15')).toMatch('no shift');
  });

  it('can still be to come, but not be older than what HR can change', () => {
    expect(why({ clock: clockAt('14 20:00') }, '16')).toBeNull();
    expect(why({ clock: { ...LATER, firstDay: full('12') } }, '11')).toMatch('before the first day of last month');
  });

  it('is one on which nobody came and HR entered nothing', () => {
    expect(why({ punches: [...HOURS, ...worked('13', 8)] }, '13')).toMatch('came on the other day');
    expect(why({ punches: [...HOURS, ...worked('13', 8, rejected(`${full('19')} 10:00`))] }, '13')).toBeNull();
    expect(why({ corrections: { 13: [typedOn('13', '09:00', '18:00')] } }, '13')).toMatch('HR has entered something');
    expect(why({ asked: ['13'] }, '13')).toMatch('asked for a correction');
    expect(why({ days: { 13: usual('13', { way: 'NOT_NEEDED' }) } }, '13')).toBeNull();
  });

  it('is no day of leave, not even of half a day', () => {
    for (const halves of [leave('PAID', 'PAID'), leave(null, 'UNPAID')]) expect(why({ days: { 13: usual('13', { leave: halves }) } }, '13')).toMatch('has leave on the other day');
    expect(works({ ...GIVEN, days: { ...GIVEN.days, 13: usual('13', { leave: leave('PAID', 'PAID') }) } })[0].work.otherDays).not.toContain(full('13'));
  });

  it('is not one of another choice', () => {
    const facts = (...choices: ReturnType<typeof choice>[]) => ({ facts: { choices }, days: { 13: workDay(full('13'), 'OFF') } });
    expect(why(facts(choice('12', '13')), '13')).toMatch('another choice');
    expect(why(facts(choice('12')), '12')).toMatch('another choice');
  });
});

describe('one day in its panel', () => {
  it('has the week, the lines of the day and the choice', () => {
    expect(dayExtra(view(GIVEN), full('14'), false)).toMatchObject({
      canDecide: true, exempt: false, week: { from: full('10'), to: full('16'), workedMinutes: 300 }, times: [], holidayWork: { date: full('14'), waits: true },
    });
    const long = { punches: worked('11', 10) };
    expect(dayExtra(view(long), full('11'), false)).toMatchObject({ week: { workedMinutes: 600 }, times: [{ part: 'DAY', found: 120 }], holidayWork: null });
    // Another day of the week shows the week too.
    expect(dayExtra(view(long), full('13'), false)).toMatchObject({ week: { workedMinutes: 600 }, times: [], holidayWork: null });
  });

  it('nobody decides about their own, or about a day that is too old or still to come', () => {
    const can = (day: string, isTheirs = false) => dayExtra(view({ ...GIVEN, clock: { ...LATER, firstDay: full('12') } }), full(day), isTheirs).canDecide;
    expect([can('14'), can('14', true), can('11'), can('26')]).toEqual([true, false, false, false]);
  });

  it('says who is outside the rules', () => {
    const facts = { jobLines: [{ validFrom: null, legalGroup: 'MANAGER' as const }] };
    expect(dayExtra(view({ ...GIVEN, facts }), full('14'), false)).toMatchObject({ exempt: true, times: [], holidayWork: null });
  });
});
