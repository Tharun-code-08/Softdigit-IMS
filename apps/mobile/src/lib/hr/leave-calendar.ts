import { addDays, addMonths, formatDay, formatRange, weekdayOf } from '@/lib/hr/dates';
import { leaveName } from '@/lib/hr/day-text';
import { datesText, daysText, periodText, withPart } from '@/lib/hr/leave-text';
import type { CalendarRow, LeavePart } from '@/lib/hr/leave-types';
import { people } from '@/lib/hr/payroll-format';

/**
 * The leave of a month: on the website one row a person and one narrow column a day (leave/MonthGrid). Here it is a page of a
 * calendar with how many are on leave each day, and the people with their month in words.
 */
export type CalendarPage = { rows: CalendarRow[]; next: string | null };
/** One answer of the server. The people stand inside it beside the month, so lib/paged does not find them. */
export function readCalendar(body: unknown): CalendarPage {
  const { data, meta } = (body ?? {}) as { data?: { people?: CalendarRow[] }; meta?: { nextCursor?: string | null } };
  return { rows: data?.people ?? [], next: meta?.nextCursor || null };
}

export type Mark = 'leave' | 'unpaid' | 'holiday' | 'off' | 'waiting' | 'not-here';
export const MARK_TEXT = { leave: 'Leave', unpaid: 'Unpaid leave', holiday: 'Holiday', off: 'Day off', waiting: 'Waits for an answer', 'not-here': 'Does not work here' } as const satisfies Record<Mark, string>;
/** `requestId`: the leave to open. Null: nothing to open. */
export type DayMark = { mark: Mark; text: string; requestId: string | null };

/** What one person has on a day. Leave comes first; a request says nothing on days that would take no leave. */
export function marksOn(row: CalendarRow, day: string): DayMark[] {
  const halves = row.leave.filter(({ date }) => date === day);
  if (halves.length > 0) {
    // Each half can belong to another leave.
    return [...new Set(halves.map(({ requestId }) => requestId))].map((requestId) => {
      const mine = halves.filter((half) => half.requestId === requestId);
      const isOne = mine.length > 1 && mine[0].paid === mine[1].paid;
      return { mark: mine.every(({ paid }) => paid) ? 'leave' : 'unpaid', text: isOne ? leaveName(mine[0]) : mine.map((half) => withPart(leaveName(half), half.half)).join('. '), requestId };
    });
  }
  const sign = (mark: Mark, text: string = MARK_TEXT[mark]): DayMark[] => [{ mark, text, requestId: null }];
  if (row.notHere.includes(day)) return sign('not-here');
  const holiday = row.holidays.find(({ date }) => date === day);
  if (holiday) return sign('holiday', holiday.name);
  if (row.off.includes(day)) return sign('off');
  return row.waiting.filter(({ from, to }) => from <= day && day <= to).map(({ requestId, type, part }) => ({ mark: 'waiting', text: withPart(type.name, part), requestId }));
}

/** The weeks of a month from Monday to Sunday. Null: a day of another month. */
export function weeksOf(month: string): (string | null)[][] {
  const first = `${month}-01`;
  const before = (weekdayOf(first) + 6) % 7;
  const days = Number(addDays(`${addMonths(month, 1)}-01`, -1).slice(8));
  const cells = [...Array.from({ length: before }, () => null), ...Array.from({ length: days }, (_, index) => addDays(first, index))];
  return Array.from({ length: Math.ceil(cells.length / 7) }, (_, week) => Array.from({ length: 7 }, (_day, index) => cells[week * 7 + index] ?? null));
}

/** `onLeave` and `waiting`: how many people. `holidays`: those of any shop. */
export type CalendarDay = { onLeave: number; waiting: number; holidays: string[] };
export function calendarDay(rows: readonly CalendarRow[], day: string): CalendarDay {
  const marks = rows.map((row) => marksOn(row, day));
  const withMark = (...wanted: Mark[]) => marks.filter((of) => of.some(({ mark }) => wanted.includes(mark))).length;
  return { onLeave: withMark('leave', 'unpaid'), waiting: withMark('waiting'), holidays: [...new Set(rows.flatMap(({ holidays }) => holidays.filter(({ date }) => date === day).map(({ name }) => name)))] };
}
/** Every day of the month by its date. */
export const calendarDays = (rows: readonly CalendarRow[], month: string): ReadonlyMap<string, CalendarDay> =>
  new Map(weeksOf(month).flat().flatMap((day) => (day ? [[day, calendarDay(rows, day)] as const] : [])));

/** For somebody who does not see the page: "Mon 4 Jan 2027: 3 on leave, 1 waits for an answer, Pongal". */
export function dayWords(date: string, { onLeave, waiting, holidays }: CalendarDay): string {
  const words = [onLeave > 0 && `${onLeave} on leave`, waiting > 0 && `${waiting} ${waiting === 1 ? 'waits' : 'wait'} for an answer`, ...holidays].filter(Boolean);
  return `${formatDay(date)}: ${words.length > 0 ? words.join(', ') : 'nobody on leave'}`;
}

/** Who is on leave on a day or has asked for it, and how many have a holiday or a day off. */
export function dayLines(rows: readonly CalendarRow[], day: string): { leave: { row: CalendarRow; mark: DayMark }[]; free: string[] } {
  const all = rows.flatMap((row) => marksOn(row, day).map((mark) => ({ row, mark })));
  const count = (wanted: Mark) => {
    const names = all.filter(({ mark }) => mark.mark === wanted).map(({ mark }) => mark.text);
    return [...new Set(names)].map((name) => `${name}: ${people(names.filter((one) => one === name).length)}`);
  };
  return { leave: all.filter(({ mark }) => mark.requestId !== null), free: [...count('holiday'), ...count('off')] };
}

const shortDay = (date: string) => formatRange(date, date);
export type MonthLine = { requestId: string; text: string; mark: Extract<Mark, 'leave' | 'unpaid' | 'waiting'> };
/** Days of one leave that are alike. */
type Days = { requestId: string; name: string; isPaid: boolean; dates: string[] };
/** The month of one person in words: every leave with its days in this month, what waits, and the days that take no leave. */
export function personMonth(row: CalendarRow): { text: string; lines: MonthLine[]; facts: { label: string; value: string }[] } {
  const groups = new Map<string, Days>();
  for (const date of new Set(row.leave.map((half) => half.date))) {
    for (const requestId of new Set(row.leave.filter((half) => half.date === date).map((half) => half.requestId))) {
      const mine = row.leave.filter((half) => half.date === date && half.requestId === requestId);
      const isOne = mine.length > 1 && mine[0].paid === mine[1].paid;
      for (const half of isOne ? [mine[0]] : mine) {
        const part: LeavePart = isOne ? 'WHOLE' : half.half;
        const key = `${requestId} ${part} ${half.paid}`;
        const group: Days = groups.get(key) ?? { requestId, name: withPart(leaveName(half), part), isPaid: half.paid, dates: [] };
        group.dates.push(date);
        groups.set(key, group);
      }
    }
  }
  const days = row.leave.length / 2;
  const waits = row.waiting.length;
  return {
    text: [days > 0 ? `${daysText(days)} of leave` : waits === 0 && 'No leave', waits > 0 && `${waits} ${waits === 1 ? 'request waits' : 'requests wait'}`].filter(Boolean).join(', '),
    lines: [
      ...[...groups.values()].map(({ requestId, name, isPaid, dates }): MonthLine => ({ requestId, mark: isPaid ? 'leave' : 'unpaid', text: `${name}: ${datesText(dates)}` })),
      ...row.waiting.map(({ requestId, type, ...period }): MonthLine => ({ requestId, mark: 'waiting', text: `${type.name}, ${periodText(period)}` })),
    ],
    facts: [
      { label: 'Holidays', value: row.holidays.map(({ date, name }) => `${shortDay(date)} (${name})`).join(', ') },
      { label: 'Days off', value: row.off.map(shortDay).join(', ') },
      { label: MARK_TEXT['not-here'], value: datesText(row.notHere) },
    ].filter(({ value }) => value !== ''),
  };
}
