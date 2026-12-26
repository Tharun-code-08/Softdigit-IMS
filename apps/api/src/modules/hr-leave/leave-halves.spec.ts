import type { RosterDay } from '../hr-setup/roster-day';
import { parseDay } from '../payroll/pay-lines';
import { askedHalves, countHalves, sharedHalf, type LeaveAsk } from './leave-halves';

const ask = (from: string, to = from, more: Partial<LeaveAsk> = {}): LeaveAsk => ({ from: parseDay(from), to: parseDay(to), part: 'WHOLE', takenOut: [], ...more });
const other = (requestId: string, ...asked: Parameters<typeof ask>) => ({ requestId, ...ask(...asked) });
const day = (date: string, kind: RosterDay['kind'], holiday: string | null = null): RosterDay =>
  ({ date, kind, holiday, changed: false, shift: kind === 'SHIFT' ? { id: 'day', name: 'Day', starts: '10:00', ends: '19:00' } : null });

describe('the halves that a request asks for', () => {
  it('both of each day, but for the days taken out', () => {
    expect(askedHalves(ask('2026-12-30', '2027-01-01', { takenOut: ['2026-12-31'] }))).toEqual([
      { date: '2026-12-30', half: 'FIRST' }, { date: '2026-12-30', half: 'SECOND' }, { date: '2027-01-01', half: 'FIRST' }, { date: '2027-01-01', half: 'SECOND' },
    ]);
  });

  it.each(['FIRST', 'SECOND'] as const)('one of a single day: %s', (part) => {
    expect(askedHalves(ask('2026-12-30', '2026-12-30', { part }))).toEqual([{ date: '2026-12-30', half: part }]);
  });
});

describe('what counts', () => {
  const count = (asked: LeaveAsk, ...days: RosterDay[]) => {
    const { halves, ...rest } = countHalves(asked, days);
    return { days: halves.map(({ date, half }) => `${date.slice(8)} ${half}`), ...rest };
  };

  it('a day with a shift, and one without a planned shift', () => {
    expect(count(ask('2026-12-28', '2026-12-29'), day('2026-12-28', 'SHIFT'), day('2026-12-29', 'NO_SHIFT'))).toEqual({ days: ['28 FIRST', '28 SECOND', '29 FIRST', '29 SECOND'], notCounted: [], notWorking: null });
  });

  it('no day off and no holiday, also not one with a shift', () => {
    const days = [day('2026-12-25', 'HOLIDAY', 'Christmas'), day('2026-12-26', 'SHIFT', 'Boxing Day'), day('2026-12-27', 'OFF')];
    expect(count(ask('2026-12-25', '2026-12-27'), ...days)).toEqual({
      days: [], notWorking: null,
      notCounted: [{ date: '2026-12-25', why: 'HOLIDAY', name: 'Christmas' }, { date: '2026-12-26', why: 'HOLIDAY', name: 'Boxing Day' }, { date: '2026-12-27', why: 'OFF', name: null }],
    });
  });

  it('half a day, and nothing of a day taken out', () => {
    expect(count(ask('2026-12-28', '2026-12-28', { part: 'SECOND' }), day('2026-12-28', 'SHIFT')).days).toEqual(['28 SECOND']);
    expect(count(ask('2026-12-25', '2026-12-28', { takenOut: ['2026-12-25', '2026-12-26', '2026-12-27'] }), day('2026-12-25', 'HOLIDAY', 'Christmas'), day('2026-12-26', 'SHIFT'), day('2026-12-27', 'OFF'), day('2026-12-28', 'SHIFT')))
      .toEqual({ days: ['28 FIRST', '28 SECOND'], notCounted: [], notWorking: null });
  });

  it('only until the last day of the person, and it names the first one after it', () => {
    expect(count(ask('2026-12-28', '2026-12-30'), day('2026-12-28', 'SHIFT'), day('2026-12-29', 'NOT_WORKING'), day('2026-12-30', 'NOT_WORKING'))).toEqual({ days: ['28 FIRST', '28 SECOND'], notCounted: [], notWorking: '2026-12-29' });
  });
});

describe('two requests for the same half', () => {
  it('are found by what they ask for, also on a holiday where nothing counts', () => {
    expect(sharedHalf(ask('2026-12-25', '2026-12-28'), [other('a', '2026-12-20', '2026-12-25')])).toEqual({ requestId: 'a', date: '2026-12-25' });
  });

  it('name the first day that both want', () => {
    expect(sharedHalf(ask('2026-12-20', '2026-12-31'), [other('b', '2026-12-29', '2026-12-30'), other('a', '2026-12-22', '2026-12-23')])).toEqual({ requestId: 'a', date: '2026-12-22' });
  });

  it('do not meet with a half each, or on a day that was taken out', () => {
    expect(sharedHalf(ask('2026-12-28', '2026-12-28', { part: 'FIRST' }), [other('a', '2026-12-28', '2026-12-28', { part: 'SECOND' })])).toBeNull();
    expect(sharedHalf(ask('2026-12-28'), [other('a', '2026-12-26', '2026-12-30', { takenOut: ['2026-12-28'] })])).toBeNull();
  });
});
