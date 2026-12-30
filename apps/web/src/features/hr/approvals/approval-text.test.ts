import { describe, expect, it } from 'vitest';
import type { Day } from '@/hooks/use-attendance';
import { at, closed, day, punch } from '../attendance/attendance-fixtures';
import { askedFor, checkIn, checkOut, correction, decided, newPhone, notice, openDay } from './approval-fixtures';
import { askedText, countText, decidedDetails, detailsOf, lineName, recordedText } from './approval-text';

it('counts forgotten check-outs in words', () => {
  expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 30].map(countText)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '30th']);
});

describe('a request', () => {
  it('names only the times that are asked for', () => {
    expect(askedText('2026-12-21', askedFor())).toBe('out 19:05');
    expect(askedText('2026-12-21', askedFor({ asked: { checkIn: at('09:00', '2026-12-21'), checkOut: at('06:05', '2026-12-22') } }))).toBe('in 09:00, out 06:05, 22 Dec');
  });

  it('says what was recorded, also when that is nothing', () => {
    const recorded = (checkIn: string | null, checkOut: string | null, closedAt: string | null) => recordedText('2026-12-23', { checkIn, checkOut, closedAt });
    expect(recorded(null, null, null)).toBe('no check-in, no check-out');
    expect(recorded(at('09:02'), at('17:58'), null)).toBe('in 09:02, out 17:58');
    expect(recorded(at('09:02'), at('19:10'), at('18:00'))).toBe('in 09:02, out 19:10, closed automatically at 18:00');
  });
});

/** The day of the request, as it is by now. */
const since = (patch: Partial<Day>) => detailsOf(correction({ day: closed({ date: '2026-12-21', checkIn: at('08:58', '2026-12-21'), closedAt: at('18:00', '2026-12-21'), ...patch }) })).slice(1, 3);

describe('the details of a line', () => {
  it('of a request, with the day as it is now when it is another one than the person saw', () => {
    const told = { id: 'c1', reason: 'Seen at work', by: 'Meena', at: at('10:00', '2026-12-22') };
    const then = 'Recorded when they asked: in 08:58, closed automatically at 18:00';
    expect(since({})).toEqual(['Recorded: in 08:58, closed automatically at 18:00', 'Shift: General, 09:00 to 18:00']);
    expect(since({ closedAt: null, checkOut: at('17:20', '2026-12-21') })).toEqual([then, 'Now: in 08:58, out 17:20']);
    expect(since({ corrected: { times: { ...told, request: null, checkIn: null, checkOut: at('17:00', '2026-12-21') }, result: null, lookAgain: null }, closedAt: null, checkOut: at('17:00', '2026-12-21') }))
      .toEqual([then, 'Now: in 08:58, out 17:00, corrected by HR']);
    expect(since({ corrected: { times: null, result: { ...told, first: 'ABSENT', second: 'ABSENT' }, lookAgain: null } }))
      .toEqual([then, 'Now: in 08:58, closed automatically at 18:00. HR has set the result: Absent']);
  });

  it('of the privacy notice, with what settles it', () => {
    expect(detailsOf(notice())).toEqual(['Does not agree to the privacy notice', 'Checks in by phone']);
  });

  it('of a phone, with and without a name and another one before it', () => {
    expect(detailsOf(newPhone())).toEqual(['New: Vivo Y18, first used 23 Dec 2026, 08:50', 'Old: Redmi 9']);
    expect(detailsOf(newPhone({ phone: { id: 'x', name: null, firstSeenAt: at('08:50'), old: { name: null } } }))).toEqual(['New: Phone without a name, first used 23 Dec 2026, 08:50', 'Old: Phone without a name']);
    expect(detailsOf(newPhone({ phone: { id: 'x', name: 'A', firstSeenAt: at('08:50'), old: null } }))[1]).toBe('No other phone in use');
  });

  it('of a check-in, with every mark and whether it counts', () => {
    expect(detailsOf(checkIn({}, punch({ id: 'p7', kind: 'OUT', state: 'REFUSED', marks: ['FAKE_LOCATION', 'NEW_PHONE'], place: 'UNKNOWN', distance: null, time: at('18:10') })))).toEqual([
      'Check-out 18:10. Place not known', 'Fake location, New phone', 'Refused at the phone. It counts only if you accept it.',
    ]);
    const held = (mark: 'FACE_DIFFERENT' | 'FACE_NOT_REGISTERED') => detailsOf(checkIn({}, punch({ id: 'p7', state: 'REFUSED', marks: [mark] }))).slice(1);
    expect(held('FACE_DIFFERENT')).toEqual(['Face does not match', 'Held back: the face in its photo does not match. It counts only if you accept it.']);
    expect(held('FACE_NOT_REGISTERED')).toEqual(['Face not registered', 'Held back: no face is registered for this person. It counts only if you accept it.']);
    expect(detailsOf(checkIn({ punchId: 'gone' }))).toEqual([]);
  });

  it('of a check-out, with the reason why it goes by itself', () => {
    expect(detailsOf(checkOut({ forgotten: 0 }))).toEqual(['Closed automatically at 18:00']);
    expect(detailsOf(checkOut({ forgotten: 5, alone: 'FORGOTTEN_OFTEN' }))[1]).toBe('5th forgotten check-out in December, so decide it by itself');
  });

  it('of a day, and of a request without a day', () => {
    expect(detailsOf(openDay({ day: day({ date: '2026-12-20', state: 'NO_SHIFT', first: null, second: null, shift: null, kind: 'NO_SHIFT', waitingForHr: true }) }))).toEqual(['No shift', 'There is no shift on this day. Change the result to settle it.']);
    expect(detailsOf(correction({ day: null }))[2]).toBe('This day is too old to change, so the request can only be rejected.');
    expect(detailsOf(correction({ day: null, alone: 'MONTH_CLOSED' }))[2]).toMatch(/^The month of this day is closed\. Open it again/);
  });
});

describe('what was decided', () => {
  it('has the comment as an answer to a request, and as a reason elsewhere', () => {
    expect(decidedDetails(decided({ comment: 'Fine' }))).toEqual(['Asked for: out 19:05', '“My phone was empty”', 'Answer: “Fine”']);
    expect(decidedDetails(decided({ kind: 'DAY', request: null, times: { checkIn: at('09:00', '2026-12-21'), checkOut: at('18:00', '2026-12-21') }, comment: 'By the camera' }))).toEqual(['Times entered: in 09:00, out 18:00', '“By the camera”']);
    expect(decidedDetails(decided({ kind: 'NEW_PHONE', date: null, request: null, phoneName: null }))).toEqual(['The name of the phone is not known']);
  });

  it('names only the half that HR set beside half a day of leave', () => {
    expect(decidedDetails(decided({ kind: 'DAY', request: null, result: { first: null, second: 'PRESENT' }, comment: null }))).toEqual(['Result set to: Second half present']);
  });

  it('has the words of the person where HR kept the times they had asked for', () => {
    const times = { checkIn: at('08:58', '2026-12-21'), checkOut: at('19:05', '2026-12-21') };
    expect(decidedDetails(decided({ kind: 'DAY', decision: 'CORRECTED', times }))).toEqual(['Times kept: in 08:58, out 19:05', 'Asked for: out 19:05', '“My phone was empty”']);
  });
});

it('a line is named with its day, a check-in also with its time, and a phone or the privacy notice only with the person', () => {
  expect(lineName(correction())).toBe('Asha Rao, Mon 21 Dec 2026');
  expect(lineName(checkIn())).toBe('Asha Rao, Wed 23 Dec 2026, check-in at 09:22');
  expect(lineName(checkIn({}, punch({ id: 'p7', kind: 'OUT', time: at('00:10', '2026-12-24') })))).toBe('Asha Rao, Wed 23 Dec 2026, check-out at 00:10, 24 Dec');
  expect(lineName(newPhone())).toBe('Asha Rao');
  expect(lineName(notice())).toBe('Ravi');
});
