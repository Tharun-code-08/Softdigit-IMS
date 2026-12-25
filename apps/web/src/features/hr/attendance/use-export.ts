import { useState } from 'react';
import { recordAttendanceExport } from '@/hooks/use-attendance';
import { showActionError } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { downloadCsv, toCsv, type CsvColumn } from '@/lib/csv';
import { checkExportAllowed } from '@/lib/export-gate';
import { addDays } from '../data/dates';

export type AttendanceExport<T> = { name: string; from: string; to: string; shopId?: string; rows: () => T[] | Promise<T[]>; columns: CsvColumn<T>[] };

/** The server writes down no longer period. */
const MOST_DAYS = 400;

/** A decision or an old request can be about a day before the period that was asked for, and the record has to cover every day of the file. */
function firstDay(from: string, to: string, lines: { date?: string | null }[]): string {
  const [first] = [from, ...lines.flatMap(({ date }) => date ?? [])].sort();
  const limit = addDays(to, 1 - MOST_DAYS);
  return first < limit ? limit : first;
}

/** Makes the file only once the server has written down who exported what. */
export function useAttendanceExport() {
  const [exporting, setExporting] = useState(false);
  async function save<T extends { employeeId: string; date?: string | null }>({ name, from, to, shopId, rows, columns }: AttendanceExport<T>) {
    if (!checkExportAllowed()) return;
    setExporting(true);
    try {
      const all = await rows();
      await recordAttendanceExport({ from: firstDay(from, to, all), to, shopId, people: new Set(all.map(({ employeeId }) => employeeId)).size });
      downloadCsv(`${name}.csv`, toCsv(all, columns));
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'Could not export the list') });
    } finally {
      setExporting(false);
    }
  }
  return { exporting, save };
}
