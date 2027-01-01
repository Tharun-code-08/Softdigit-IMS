import { toCsv, type CsvColumn } from '@/lib/csv';
import type { Decided, HrApproval, HrTab } from '@/lib/hr/approval-line';
import { decidedDetails, decisionStatus, detailsOf, kindName } from '@/lib/hr/approval-text';
import { stampText } from '@/lib/hr/clock';
import { addDays, firstOpenDay, formatDay } from '@/lib/hr/dates';
import { deciderText } from '@/lib/hr/leave-text';
import { isOwnTime } from '@/lib/hr/line-actions';
import { statusWord } from '@/lib/hr/status-words';

/** The lists of Approvals as a file, with the columns of the website (WaitingList, DecidedList and use-export). */

const OPEN: CsvColumn<HrApproval>[] = [
  { header: 'Employee number', value: (line) => line.employeeCode },
  { header: 'Name', value: (line) => line.name },
  { header: 'Shop', value: (line) => line.shop?.name },
  { header: 'What', value: (line) => kindName(line.kind) },
  { header: 'Day', value: (line) => line.date && formatDay(line.date) },
  { header: 'Details', value: (line) => detailsOf(line).join('\n') },
  { header: 'Waiting since', value: (line) => stampText(line.since) },
  { header: 'Waits for', value: ({ waitingFor }) => waitingFor && deciderText(waitingFor) },
  { header: 'Only the Owner can decide', value: (line) => (line.onlyOwner && !isOwnTime(line) ? 'Yes' : 'No') },
];
const EXTRA: CsvColumn<HrApproval> = { header: 'Extra time in minutes', value: (line) => line.extra?.found };
const DECIDED: CsvColumn<Decided>[] = [
  { header: 'Employee number', value: (line) => line.employeeCode },
  { header: 'Name', value: (line) => line.name },
  { header: 'Shop', value: (line) => line.shop?.name },
  { header: 'What', value: (line) => kindName(line.kind) },
  { header: 'Day', value: (line) => line.date && formatDay(line.date) },
  { header: 'Decision', value: (line) => statusWord(decisionStatus(line.decision)) },
  { header: 'Details', value: (line) => decidedDetails(line).join('\n') },
  { header: 'Decided by', value: ({ by }) => by ?? 'A former user' },
  { header: 'Decided at', value: (line) => stampText(line.at) },
];

/** The server shows what was decided for so many days. */
export const DECIDED_DAYS = 30;
/** The server writes down no longer period. */
const MOST_DAYS = 400;

/** What the server writes down about an export before the file is made. */
export type ExportRecord = { from: string; to: string; people: number };

/** A decision or an old request can be about a day before the period of the list, and the record has to cover every day of the file. */
export function exportRecord(tab: HrTab, lines: readonly Pick<HrApproval, 'employeeId' | 'date'>[], today: string): ExportRecord {
  const start = tab === 'DECIDED' ? addDays(today, -DECIDED_DAYS) : firstOpenDay(today);
  const [first] = [start, ...lines.flatMap(({ date }) => date ?? [])].sort();
  const limit = addDays(today, 1 - MOST_DAYS);
  return { from: first < limit ? limit : first, to: today, people: new Set(lines.map(({ employeeId }) => employeeId)).size };
}

export type ExportFile = { name: string; content: string };
/** `hasExtra`: the company has extra time and work on holidays. */
export const openFile = (tab: Exclude<HrTab, 'DECIDED'>, lines: readonly HrApproval[], { today, hasExtra }: { today: string; hasExtra: boolean }): ExportFile => ({
  name: `approvals-${tab === 'MANAGERS' ? 'managers-' : ''}${today}.csv`, content: toCsv(lines, hasExtra ? [...OPEN, EXTRA] : OPEN),
});
export const decidedFile = (lines: readonly Decided[], today: string): ExportFile => ({ name: `approvals-decided-${today}.csv`, content: toCsv(lines, DECIDED) });
