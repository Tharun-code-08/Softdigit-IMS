import { choiceChanges, confirmProblem, choiceProblem, confirmedEntries, inHours, takenBackChanges, type ConfirmItem } from './extra-changes';
import { checkIn, checkOut, workDay } from './attendance.testing';
import { choice, clockAt, confirmation, full, holiday, LATER, on, view, worked, type Given } from './extra.testing';

const LONG: Given = { punches: worked('11', 10) };
const item = (more: Partial<ConfirmItem> = {}): ConfirmItem => ({ date: full('11'), part: 'DAY', found: 120, minutes: 120, reason: null, ...more });
const problem = (given: Given, more: Partial<ConfirmItem> = {}, undecided = false) => confirmProblem(view(given), item(more), undecided);
const UNSETTLED = 'This day waits for something else. Settle that first.';

describe('why extra time is not confirmed', () => {
  it('nothing, when the minutes found are those of now', () => {
    expect(problem(LONG)).toBeNull();
    expect(problem(LONG, { minutes: 0, reason: 'Nobody asked for it' })).toBeNull();
  });

  it('a day that is too old or still to come', () => {
    const closed = 'Choose a day from the first day of last month to today.';
    expect(problem({ ...LONG, clock: { ...LATER, firstDay: full('12') } })).toBe(closed);
    expect(problem(LONG, { date: full('26') })).toBe(closed);
  });

  it('something else about the day or a day of its week is open', () => {
    expect(problem({ ...LONG, asked: ['11'] })).toBe(UNSETTLED);
    const week = { punches: [...worked('10', 4), ...['11', '12', '13', '14', '15', '16'].flatMap((day) => worked(day, 8))] };
    const ofWeek = { date: full('16'), part: 'WEEK' as const, found: 240, minutes: 240 };
    expect(problem(week, ofWeek)).toBeNull();
    expect(problem({ ...week, asked: ['12'] }, ofWeek)).toBe(UNSETTLED);
  });

  it('other minutes than those of now', () => {
    expect(problem(LONG, { found: 90, minutes: 90 })).toBe('The extra time is 2 h now. Load the page again.');
    expect(problem({ punches: worked('11', 9.5) })).toBe('The extra time is 1 h 30 min now. Load the page again.');
    expect(problem({ punches: worked('11', 8) })).toBe('There is no extra time now. Load the page again.');
    // The part of a week stands on the Saturday, and only once the week is over.
    expect(problem(LONG, { part: 'WEEK' })).toBe('There is no extra time now. Load the page again.');
    expect(problem({ ...LONG, clock: clockAt('16 22:00') }, { date: full('16'), part: 'WEEK' })).toBe('There is no extra time now. Load the page again.');
  });

  it('somebody was faster, unless HR means to change it', () => {
    const confirmed = { ...LONG, facts: { confirmations: [confirmation('11', 'DAY', 120, 60)] } };
    expect(problem(confirmed, {}, true)).toBe('Somebody has confirmed this already.');
    expect(problem(confirmed)).toBeNull();
    // One for other minutes does not count any more.
    expect(problem({ ...LONG, facts: { confirmations: [confirmation('11', 'DAY', 90, 90)] } }, {}, true)).toBeNull();
  });
});

describe('why a choice is not entered', () => {
  const GIVEN: Given = { days: { 14: holiday('14') }, punches: [checkIn(on('14 09:00')), checkOut(on('14 14:00'))] };
  const why = (given: Given, otherDay: string | null = null, date = '14') => choiceProblem(view(given), { date: full(date), otherDay: otherDay && full(otherDay) });

  it('nothing, with double pay and with a day that can be free', () => {
    expect([why(GIVEN), why(GIVEN, '13')]).toEqual([null, null]);
  });

  it('in this order: the day, what waits on it, the work, another choice, the other day', () => {
    expect(why({ ...GIVEN, clock: { ...LATER, firstDay: full('15') } })).toMatch('Choose a day from');
    expect(why({ ...GIVEN, asked: ['14'] })).toBe(UNSETTLED);
    expect(why(GIVEN, null, '13')).toBe(UNSETTLED);
    expect(why({ punches: worked('13', 8) }, null, '13')).toBe('Nobody worked on a holiday on this day.');
    expect(why({ ...GIVEN, facts: { choices: [choice('14')] } })).toBe('A choice is entered already. Take it back first.');
    expect(why({ ...GIVEN, days: { ...GIVEN.days, 13: workDay(full('13'), 'OFF') } }, '13')).toMatch('no shift');
    expect(why(GIVEN, '18')).toMatch('at most 3 days');
  });
});

describe('what the history says', () => {
  it('one line with every day of a person, and one for each reason', () => {
    const before = { minutes: 60 };
    const lines = confirmedEntries([
      { item: item(), before: null }, { item: item({ date: full('12'), minutes: 90, reason: 'Only this was asked for' }), before },
      { item: item({ date: full('16'), part: 'WEEK', found: 240, minutes: 240 }), before: null },
    ]);
    expect(lines).toEqual([
      { reason: undefined, changes: [
        { field: 'date', from: null, to: full('11') }, { field: 'part', from: null, to: 'DAY' }, { field: 'found', from: null, to: '120' }, { field: 'minutes', from: null, to: '120' },
        { field: 'date', from: null, to: full('16') }, { field: 'part', from: null, to: 'WEEK' }, { field: 'found', from: null, to: '240' }, { field: 'minutes', from: null, to: '240' },
      ] },
      { reason: 'Only this was asked for', changes: [
        { field: 'date', from: null, to: full('12') }, { field: 'part', from: null, to: 'DAY' }, { field: 'found', from: null, to: '120' }, { field: 'minutes', from: '60', to: '90' },
      ] },
    ]);
  });

  it('a choice, and what is taken back of it', () => {
    const of = (field: string, from: string | null, to: string | null) => ({ field, from, to });
    expect(choiceChanges({ date: full('14'), choice: 'OTHER_DAY', madeBy: 'PERSON', otherDay: full('13') })).toEqual([of('date', null, full('14')), of('choice', null, 'OTHER_DAY'), of('madeBy', null, 'PERSON'), of('otherDay', null, full('13'))]);
    expect(choiceChanges({ date: full('14'), choice: 'DOUBLE_PAY', madeBy: 'NONE_MADE', otherDay: null })).toEqual([of('date', null, full('14')), of('choice', null, 'DOUBLE_PAY'), of('madeBy', null, 'NONE_MADE')]);
    expect(takenBackChanges({ date: full('14'), choice: 'OTHER_DAY', otherDay: full('13'), keepsDayOff: true })).toEqual([of('date', null, full('14')), of('choice', 'OTHER_DAY', null), of('otherDay', full('13'), null), of('dayOff', null, 'KEPT')]);
    expect(takenBackChanges({ date: full('14'), choice: 'DOUBLE_PAY', otherDay: null, keepsDayOff: false })).toEqual([of('date', null, full('14')), of('choice', 'DOUBLE_PAY', null)]);
  });

  it('says minutes as people do', () => {
    expect([5, 60, 90, 600].map(inHours)).toEqual(['5 min', '1 h', '1 h 30 min', '10 h']);
  });
});
