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
/** The days that a list is about, for what the server writes down (export-record). */
export const exportPeriod = (tab: HrTab, today: string) => ({ from: tab === 'DECIDED' ? addDays(today, -DECIDED_DAYS) : firstOpenDay(today), to: today });

export type ExportFile = { name: string; content: string };
/** `hasExtra`: the company has extra time and work on holidays. */
export const openFile = (tab: Exclude<HrTab, 'DECIDED'>, lines: readonly HrApproval[], { today, hasExtra }: { today: string; hasExtra: boolean }): ExportFile => ({
  name: `approvals-${tab === 'MANAGERS' ? 'managers-' : ''}${today}.csv`, content: toCsv(lines, hasExtra ? [...OPEN, EXTRA] : OPEN),
});
export const decidedFile = (lines: readonly Decided[], today: string): ExportFile => ({ name: `approvals-decided-${today}.csv`, content: toCsv(lines, DECIDED) });
