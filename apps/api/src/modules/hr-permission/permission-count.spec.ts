import { at, GENERAL, shift } from '../attendance/attendance.testing';
import { shiftSpan } from '../attendance/punch-days';
import { halfWith, lengthOf, paidNow, paidOf, type Counted } from './permission-count';

const LIMITS = { longestMinutes: 120, perMonth: 2 };
const TEN = shift('10:00', '19:00', '14:00', '15:00');
const span = (from: string, to: string) => ({ from: at(`24 ${from}`).getTime(), to: at(`24 ${to}`).getTime() });
const of = (what = TEN) => shiftSpan({ date: '2026-12-24', shift: what }, 'Asia/Kolkata')!;

describe('what a permission takes', () => {
  it.each([['14:00', '16:00', 60], ['16:00', '18:30', 150], ['10:00', '11:30', 90], ['13:30', '15:30', 60], ['14:10', '14:50', 0]])('%s to %s takes %i minutes, without the rest', (from, to, minutes) => {
    expect(lengthOf(span(from, to), of())).toBe(minutes);
  });

  it.each([
    [60, 0, 60, 0, false], [120, 1, 120, 0, false], [150, 0, 120, 30, false], [90, 2, 0, 90, true], [150, 3, 0, 150, true],
  ])('of %i minutes after %i others of the month %i are paid and %i are not', (minutes, used, paidMinutes, unpaidMinutes, monthUsed) => {
    expect(paidOf(minutes, used, LIMITS)).toEqual({ paidMinutes, unpaidMinutes, monthUsed });
  });

  it('half a day can stand for it only when all of it lies in one half: they meet where the rest ends', () => {
    expect(halfWith(span('15:30', '18:00'), of())).toBe('SECOND');
    expect(halfWith(span('10:00', '15:00'), of())).toBe('FIRST');
    expect(halfWith(span('14:00', '16:00'), of())).toBeNull();
    expect(halfWith(span('09:00', '14:00'), of(GENERAL))).toBe('FIRST');
  });
});

describe('when one of the month is cancelled', () => {
  const one = (day: string, more: Partial<Counted> = {}): Counted => ({ ...LIMITS, requestId: day, date: new Date(`2026-12-${day}`), fromMinute: 600, paidMinutes: 90, unpaidMinutes: 0, monthUsed: false, ...more });
  const unpaid = (day: string, minutes = 90) => one(day, { paidMinutes: 0, unpaidMinutes: minutes, monthUsed: true });

  it('the one that was unpaid only because the month was used up is paid', () => {
    expect(paidNow([one('09'), unpaid('16')])).toEqual([one('16')]);
  });

  it('the earliest comes first, and each up to its longest', () => {
    expect(paidNow([one('09'), unpaid('22'), unpaid('16', 150)])).toEqual([one('16', { paidMinutes: 120, unpaidMinutes: 30 })]);
    expect(paidNow([unpaid('22'), unpaid('16')]).map(({ requestId }) => requestId)).toEqual(['16', '22']);
  });

  it('nothing changes while the month is still used up, or for minutes above the longest', () => {
    expect(paidNow([one('04'), one('09'), unpaid('16')])).toEqual([]);
    expect(paidNow([one('04', { paidMinutes: 120, unpaidMinutes: 30 })])).toEqual([]);
  });
});
