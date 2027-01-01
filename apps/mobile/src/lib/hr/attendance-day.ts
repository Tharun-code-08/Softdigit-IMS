import { toCsv, type CsvColumn } from '@/lib/csv';
import type { ExportFile } from '@/lib/hr/approvals-export';
import type { PlacedRow } from '@/lib/hr/attendance-types';
import { timeOn } from '@/lib/hr/clock';
import { endOf, flagsOf, GROUPS, inGroup, isGoingOn, resultText, shiftText, type Group } from '@/lib/hr/day-text';
import { statusWord } from '@/lib/hr/status-words';

/** The list of everybody on one day. The website's features/hr/attendance/AttendancePage. */

export const DAY_WORDS = {
  about: 'Who is in, by the check-ins of the phone app and what HR entered. Times are in the company’s time zone.',
  nobodyHere: { title: 'Nobody works here on this day', message: 'Choose another day or another shop.' },
  nobodyInGroup: { title: 'Nobody in this group', message: 'Choose another group, or show everyone.', action: 'Show everyone' },
  nobodyCalled: { title: 'Nobody called “', message: 'Check the spelling, or clear the search.', action: 'Clear the search' },
} as const;

export const GROUP_NAMES: readonly Group[] = GROUPS.map(({ value }) => value);

export type GroupChip = { value: Group | ''; label: string; count: number | undefined };
/**
 * "All" and the groups, each with how many stand in it. Some show only while somebody is in them, or while they are chosen.
 * `rows`: everybody of the day, undefined until they are known.
 */
export function groupChips(rows: readonly PlacedRow[] | undefined, chosen: Group | undefined): GroupChip[] {
  const countOf = (group: Group) => rows?.filter((row) => inGroup(row, group)).length;
  const groups = GROUPS.map(({ value, label, onlyWithPeople }) => ({ value, label, count: countOf(value), isRare: onlyWithPeople === true }));
  return [
    { value: '', label: 'All', count: rows?.length },
    ...groups.filter(({ value, count, isRare }) => !isRare || value === chosen || Boolean(count)).map(({ value, label, count }) => ({ value, label, count })),
  ];
}

/** The people of a group whose name has what was typed. */
export function peopleShown(rows: readonly PlacedRow[], { group, search = '' }: { group?: Group; search?: string }): PlacedRow[] {
  const typed = search.trim().toLowerCase();
  return rows.filter((row) => (!group || inGroup(row, group)) && row.name.toLowerCase().includes(typed));
}

/** "In 08:58 · Out 18:04", and "In 08:58 · Out: not yet" while they are at work. Null when nobody came. */
export function timesText({ day }: Pick<PlacedRow, 'day'>): string | null {
  const { date, checkIn } = day;
  const end = endOf(day);
  const isThere = isGoingOn(day);
  if (!checkIn && !end && !isThere) return null;
  return [checkIn ? `In ${timeOn(date, checkIn)}` : 'In: none', end ? `Out ${timeOn(date, end)}` : isThere ? 'Out: not yet' : 'Out: none'].join(' · ');
}

const COLUMNS: CsvColumn<PlacedRow>[] = [
  { header: 'Employee number', value: (row) => row.employeeCode },
  { header: 'Name', value: (row) => row.name },
  { header: 'Shop', value: (row) => row.shop?.name },
  { header: 'Shift', value: (row) => shiftText(row.day) },
  { header: 'Result', value: (row) => resultText(row.day) },
  { header: 'In', value: ({ day }) => day.checkIn && timeOn(day.date, day.checkIn) },
  { header: 'Out', value: ({ day }) => day.checkOut && timeOn(day.date, day.checkOut) },
  { header: 'Closed automatically at', value: ({ day }) => day.closedAt && timeOn(day.date, day.closedAt) },
  { header: 'Minutes worked', value: (row) => row.day.workedMinutes },
  { header: 'Minutes late', value: (row) => row.day.lateMinutes },
  { header: 'Minutes left early', value: (row) => row.day.earlyMinutes },
  { header: 'Extra minutes', value: (row) => row.day.extraMinutes },
  { header: 'Waiting for HR', value: (row) => (row.waiting ? 'Yes' : 'No') },
  { header: 'Marks', value: (row) => flagsOf(row).filter((flag) => flag !== 'for-hr').map(statusWord).join(', ') },
];
export const DAY_HEADERS: readonly string[] = COLUMNS.map(({ header }) => header);
export const dayFile = (rows: readonly PlacedRow[], date: string): ExportFile => ({ name: `attendance-${date}.csv`, content: toCsv(rows, COLUMNS) });
