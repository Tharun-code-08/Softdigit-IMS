import * as XLSX from 'xlsx';
import { formatDay, parseDay } from '../payroll/pay-lines';
import { reportCsvCell } from '../reports/report-csv';
import type { PersonDto } from './attendance.dto';
import type { Day, DayState, HalfResult } from './day-result';
import type { DayLine, PersonLine, Report, ReportDay } from './report-lines';

/** A report as a file. The words are those of the attendance pages. */

export const FORMATS = ['csv', 'xlsx', 'pdf'] as const;
export type Format = (typeof FORMATS)[number];
export type Lines = { report: 'attendance'; lines: PersonLine[] } | { report: 'late' | 'absent'; lines: DayLine[] };
export type Table = { columns: string[]; rows: (string | number)[][] };
/** What stands above the table of a PDF. */
export type Heading = { company: string; report: Report; from: string; to: string; shop: string | null; search: string | null; made: string };

export const TITLES: Record<Report, string> = { attendance: 'Attendance report', late: 'Late report', absent: 'Absent report' };
export const TYPES: Record<Format, string> = {
  csv: 'text/csv; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
};

const HALF: Record<HalfResult, string> = { PRESENT: 'Present', ABSENT: 'Absent', LEAVE: 'On leave', UNPAID_LEAVE: 'Unpaid leave', OFF: 'Day off', HOLIDAY: 'Holiday' };
const STATE: Record<DayState, string> = {
  NO_ATTENDANCE: 'No attendance', COMING: 'Still to come', FREE: 'Day off', STARTS_LATER: 'Starts later', NOT_IN: 'Not in', WORKING: 'In', NOT_CHECKED_OUT: 'Not checked out',
  NOT_COMPLETE: 'Not complete', NO_SHIFT: 'No shift', TO_BE_MARKED: 'To be marked by HR',
  // Without halves: somebody worked on a day without a shift.
  DONE: 'No shift',
};

/** "Present", or "First half present, second half absent". */
export function resultText({ state, first, second }: Pick<Day, 'state' | 'first' | 'second'>): string {
  if (!first || !second) return STATE[state];
  return first === second ? HALF[first] : `First half ${HALF[first].toLowerCase()}, second half ${HALF[second].toLowerCase()}`;
}

/** "18:05", and "06:05, 24 Dec" when it is not on the day itself, such as the end of a night shift. */
export function clockIn(timeZone: string): (date: string, instant: string | null) => string {
  // One for the whole file: making one is slow.
  const format = new Intl.DateTimeFormat('en-GB', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  return (date, instant) => {
    if (instant === null) return '';
    const parts = format.formatToParts(new Date(instant));
    const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((one) => one.type === type)!.value;
    const [on, time] = [`${part('year')}-${part('month')}-${part('day')}`, `${part('hour')}:${part('minute')}`];
    return on === date ? time : `${time}, ${parseDay(on).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })}`;
  };
}

type Columns<T> = [name: string, value: (line: T) => string | number][];
const PERSON: Columns<PersonDto> = [
  ['Employee number', (line) => line.employeeCode], ['Name', (line) => line.name], ['Shop', (line) => line.shop?.name ?? ''],
];
const yesNo = (yes: boolean) => (yes ? 'Yes' : 'No');
const halvesAbsent = ({ first, second }: ReportDay) => [first, second].filter((half) => half === 'ABSENT').length / 2;

export function tableOf({ report, lines }: Lines, timeZone: string): Table {
  if (report === 'attendance') {
    return fill<PersonLine>(lines, [
      ...PERSON,
      ['Present', (line) => line.present], ['Absent', (line) => line.absent], ['On leave', (line) => line.leave], ['Unpaid leave', (line) => line.unpaidLeave],
      ['Days off', (line) => line.off], ['Holidays', (line) => line.holiday], ['No result yet', (line) => line.open],
      ['Days late', (line) => line.late], ['Minutes late', (line) => line.lateMinutes], ['Minutes worked', (line) => line.workedMinutes],
      ['Closed automatically', (line) => line.closed], ['Waiting for HR', (line) => line.waiting],
    ]);
  }
  const clock = clockIn(timeZone);
  return fill<DayLine>(lines, [
    ...PERSON,
    ['Date', ({ day }) => day.date], ['Shift', ({ day: { shift } }) => (shift ? `${shift.name}, ${shift.starts} to ${shift.ends}` : '')],
    ...(report === 'late' ? [['Minutes late', ({ day }) => day.lateMinutes]] : [['Days absent', ({ day }) => halvesAbsent(day)]]) as Columns<DayLine>,
    ['In', ({ day }) => clock(day.date, day.checkIn)], ['Out', ({ day }) => clock(day.date, day.checkOut)], ['Closed automatically at', ({ day }) => clock(day.date, day.closedAt)],
    ['Result', ({ day }) => resultText(day)], ['Waiting for HR', ({ day }) => yesNo(day.waiting)], ['Corrected by HR', ({ day }) => yesNo(day.corrected)],
  ]);
}

const fill = <T>(lines: T[], columns: Columns<T>): Table => ({ columns: columns.map(([name]) => name), rows: lines.map((line) => columns.map(([, value]) => value(line))) });

/** With the mark that tells Excel the letters are UTF-8. */
export const csvOf = ({ columns, rows }: Table): Buffer => Buffer.from(`\uFEFF${[columns, ...rows].map((row) => row.map(reportCsvCell).join(',')).join('\r\n')}\r\n`);

/** Words are text cells, so nothing in them can be a formula, and numbers can be added up. */
export function xlsxOf({ columns, rows }: Table, title: string): Buffer {
  const all = [columns, ...rows];
  const sheet: XLSX.WorkSheet = { '!ref': XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: all.length - 1, c: columns.length - 1 } }) };
  all.forEach((row, r) => row.forEach((value, c) => { sheet[XLSX.utils.encode_cell({ r, c })] = typeof value === 'number' ? { t: 'n', v: value } : { t: 's', v: value }; }));
  sheet['!cols'] = columns.map((_, c) => ({ wch: Math.min(50, all.reduce((most, row) => Math.max(most, String(row[c]).length), 0) + 2) }));
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, title);
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx', compression: true }) as Buffer;
}

const escape = (value: string | number) => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const inWords = (day: string) => parseDay(day).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/** The page of a PDF. The names of the columns stand at the top of every sheet. */
export function htmlOf({ columns, rows }: Table, heading: Heading): string {
  const { company, report, from, to, shop, search, made } = heading;
  const about = [`${inWords(from)} to ${inWords(to)}`, shop ?? 'All shops', ...(search ? [`Search: ${search}`] : [])];
  const isNumber = columns.map((_, c) => typeof rows[0]?.[c] === 'number');
  const cells = (row: (string | number)[], tag: 'th' | 'td') => row.map((value, c) => `<${tag}${isNumber[c] ? ' class="n"' : ''}>${escape(value)}</${tag}>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escape(TITLES[report])}</title><style>
@page { size: A4 landscape; margin: 12mm; }
body { font-family: Arial, Helvetica, sans-serif; margin: 0; color: #1c1c1e; }
h1 { font-size: 18px; margin: 2px 0 4px; }
p { font-size: 11px; margin: 0 0 3px; color: #55555b; }
table { border-collapse: collapse; width: 100%; margin-top: 10px; }
th, td { border-bottom: 1px solid #d1d1d6; padding: 5px 6px; font-size: 10px; text-align: left; vertical-align: top; }
th { background: #f2f2f7; }
tr { break-inside: avoid; }
.n { text-align: right; }
</style></head><body><p>${escape(company)}</p><h1>${escape(TITLES[report])}</h1><p>${about.map(escape).join(' &middot; ')}</p><p>Made on ${escape(made)}</p>
${rows.length ? `<table><thead><tr>${cells(columns, 'th')}</tr></thead><tbody>${rows.map((row) => `<tr>${cells(row, 'td')}</tr>`).join('')}</tbody></table>` : '<p>Nothing to show for this period.</p>'}
</body></html>`;
}

export const fileName = (report: Report, from: Date, to: Date, format: Format) => `${report}-${formatDay(from)}-to-${formatDay(to)}.${format}`;
