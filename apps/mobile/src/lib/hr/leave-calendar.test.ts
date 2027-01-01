import { describe, expect, it } from 'vitest';
import { asha, onLeave, ravi } from './attendance-fixtures';
import { calendarDay, calendarDays, dayLines, dayWords, marksOn, personMonth, readCalendar, weeksOf } from './leave-calendar';
import type { CalendarRow } from './leave-types';

const row = (patch: Partial<CalendarRow> = {}): CalendarRow => ({ ...asha, off: [], holidays: [], notHere: [], leave: [], waiting: [], ...patch });
const half = (date: string, one: 'FIRST' | 'SECOND', patch: Parameters<typeof onLeave>[0] = {}) => ({ ...onLeave(patch), date, half: one });
const whole = (date: string, patch: Parameters<typeof onLeave>[0] = {}) => [half(date, 'FIRST', patch), half(date, 'SECOND', patch)];
const asked = { requestId: 'r9', type: { id: 'sick', name: 'Sick leave', shortName: 'Sick' }, from: '2027-01-13', to: '2027-01-15', part: 'WHOLE' } as const;
const PONGAL = { date: '2027-01-14', name: 'Pongal' };

it('reads the people beside the month, and where the next page begins', () => {
  expect(readCalendar({ data: { month: '2027-01', people: [row()] }, meta: { nextCursor: 'e1', hasMore: true } })).toEqual({ rows: [row()], next: 'e1' });
  for (const body of [{ data: { people: [] }, meta: { nextCursor: null } }, {}, null]) expect(readCalendar(body)).toEqual({ rows: [], next: null });
});

describe('what somebody has on a day', () => {
  it('is the leave, by the day or by the half', () => {
    expect(marksOn(row({ leave: whole('2027-01-04') }), '2027-01-04')).toEqual([{ mark: 'leave', text: 'Casual leave', requestId: 'r1' }]);
    expect(marksOn(row({ leave: [half('2027-01-04', 'FIRST', { paid: false })] }), '2027-01-04')).toEqual([{ mark: 'unpaid', text: 'Casual leave, unpaid, first half', requestId: 'r1' }]);
    expect(marksOn(row({ leave: [half('2027-01-04', 'FIRST'), half('2027-01-04', 'SECOND', { paid: false })] }), '2027-01-04')).toEqual([{ mark: 'unpaid', text: 'Casual leave, first half. Casual leave, unpaid, second half', requestId: 'r1' }]);
    // Each half can belong to another leave.
    expect(marksOn(row({ leave: [half('2027-01-04', 'FIRST'), half('2027-01-04', 'SECOND', { requestId: 'r2' })] }), '2027-01-04').map(({ requestId }) => requestId)).toEqual(['r1', 'r2']);
  });

  it('is a request only on days that would take leave', () => {
    const one = row({ waiting: [{ ...asked }], holidays: [PONGAL], off: ['2027-01-15'] });
    expect(['2027-01-12', '2027-01-13', '2027-01-14', '2027-01-15'].map((day) => marksOn(one, day).map(({ mark, text }) => `${mark}: ${text}`))).toEqual([[], ['waiting: Sick leave'], ['holiday: Pongal'], ['off: Day off']]);
    expect(marksOn(row({ notHere: ['2027-01-13'], waiting: [{ ...asked }] }), '2027-01-13')).toEqual([{ mark: 'not-here', text: 'Does not work here', requestId: null }]);
  });
});

describe('the page of the month', () => {
  it('has weeks from Monday to Sunday', () => {
    // 1 January 2027 is a Friday, and February begins on a Monday and has four weeks.
    expect(weeksOf('2027-01')[0]).toEqual([null, null, null, null, '2027-01-01', '2027-01-02', '2027-01-03']);
    expect(weeksOf('2027-01').at(-1)).toEqual(['2027-01-25', '2027-01-26', '2027-01-27', '2027-01-28', '2027-01-29', '2027-01-30', '2027-01-31']);
    expect([weeksOf('2027-02').length, weeksOf('2027-02').flat().filter(Boolean).length, weeksOf('2027-05').length]).toEqual([4, 28, 6]);
    expect(weeksOf('2027-05').at(-1)).toEqual(['2027-05-31', null, null, null, null, null, null]);
  });

  const rows = [
    row({ leave: whole('2027-01-13'), holidays: [PONGAL] }),
    row({ ...ravi, waiting: [{ ...asked }], holidays: [PONGAL] }),
    row({ employeeId: 'e3', name: 'Mala', leave: [half('2027-01-13', 'FIRST', { paid: false, requestId: 'r3' })], off: ['2027-01-14'] }),
  ];

  it('counts people, and not halves', () => {
    expect(calendarDay(rows, '2027-01-13')).toEqual({ onLeave: 2, waiting: 1, holidays: [] });
    expect(calendarDay(rows, '2027-01-14')).toEqual({ onLeave: 0, waiting: 0, holidays: ['Pongal'] });
    const days = calendarDays(rows, '2027-01');
    expect([days.size, days.get('2027-01-15')]).toEqual([31, { onLeave: 0, waiting: 1, holidays: [] }]);
  });

  it('says each day in words', () => {
    expect(['2027-01-12', '2027-01-13', '2027-01-14'].map((day) => dayWords(day, calendarDay(rows, day)))).toEqual(['Tue 12 Jan 2027: nobody on leave', 'Wed 13 Jan 2027: 2 on leave, 1 waits for an answer', 'Thu 14 Jan 2027: Pongal']);
  });

  it('names who is on leave, and counts who is free', () => {
    const { leave, free } = dayLines(rows, '2027-01-13');
    expect(leave.map(({ row: { name }, mark }) => [name, mark.mark])).toEqual([['Asha Rao', 'leave'], ['Ravi', 'waiting'], ['Mala', 'unpaid']]);
    expect(free).toEqual([]);
    expect(dayLines(rows, '2027-01-14')).toEqual({ leave: [], free: ['Pongal: 2 people', 'Day off: 1 person'] });
  });
});

describe('the month of one person in words', () => {
  it('has each leave with its days, what waits, and the days that take none', () => {
    const one = personMonth(row({
      leave: [...whole('2027-01-04'), ...whole('2027-01-05'), half('2027-01-06', 'FIRST'), ...whole('2027-01-08', { paid: false })],
      waiting: [{ ...asked }], holidays: [PONGAL], off: ['2027-01-03', '2027-01-10'], notHere: ['2027-01-30', '2027-01-31'],
    }));
    expect(one.text).toBe('3.5 days of leave, 1 request waits');
    expect(one.lines).toEqual([
      { requestId: 'r1', mark: 'leave', text: 'Casual leave: 4 to 5 Jan 2027' },
      { requestId: 'r1', mark: 'leave', text: 'Casual leave, first half: 6 Jan 2027' },
      { requestId: 'r1', mark: 'unpaid', text: 'Casual leave, unpaid: 8 Jan 2027' },
      { requestId: 'r9', mark: 'waiting', text: 'Sick leave, 13 to 15 Jan 2027' },
    ]);
    expect(one.facts).toEqual([{ label: 'Holidays', value: '14 Jan (Pongal)' }, { label: 'Days off', value: '3 Jan, 10 Jan' }, { label: 'Does not work here', value: '30 to 31 Jan 2027' }]);
  });

  it('says so when there is nothing', () => {
    expect(personMonth(row())).toEqual({ text: 'No leave', lines: [], facts: [] });
    expect(personMonth(row({ waiting: [{ ...asked }, { ...asked, requestId: 'r10' }] })).text).toBe('2 requests wait');
  });
});
