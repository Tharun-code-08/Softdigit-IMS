import { addDays } from '@/lib/hr/dates';

/** What the server writes down about a list before this app makes a file of it. The website's features/hr/attendance/use-export. */

/** The server writes down no longer period. */
const MOST_DAYS = 400;

export type ExportRecord = { from: string; to: string; people: number };
/** One row of the list. `date`: the day it is about. */
type Row = { employeeId: string; date?: string | null };

/** A decision or an old request can be about a day before the period that was asked for, and the record has to cover every day of the file. */
export function recordOf({ from, to }: { from: string; to: string }, rows: readonly Row[]): ExportRecord {
  const [first] = [from, ...rows.flatMap(({ date }) => date ?? [])].sort();
  const limit = addDays(to, 1 - MOST_DAYS);
  return { from: first < limit ? limit : first, to, people: new Set(rows.map(({ employeeId }) => employeeId)).size };
}

/** The same as the request that is sent, for every list of attendance and of the months. */
export const attendanceExported = ({ shopId, ...period }: { from: string; to: string; shopId?: string }, rows: readonly Row[]) => ({ path: '/attendance/exported', body: { ...recordOf(period, rows), shopId } });
