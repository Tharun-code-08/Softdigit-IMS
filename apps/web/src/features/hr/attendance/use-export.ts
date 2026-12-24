import { useState } from 'react';
import { recordAttendanceExport } from '@/hooks/use-attendance';
import { showActionError } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { downloadCsv, toCsv, type CsvColumn } from '@/lib/csv';
import { checkExportAllowed } from '@/lib/export-gate';

type Export<T> = { name: string; from: string; to: string; shopId?: string; rows: () => T[] | Promise<T[]>; columns: CsvColumn<T>[] };

/** Makes the file only once the server has written down who exported what. */
export function useAttendanceExport() {
  const [exporting, setExporting] = useState(false);
  async function save<T>({ name, from, to, shopId, rows, columns }: Export<T>) {
    if (!checkExportAllowed()) return;
    setExporting(true);
    try {
      const all = await rows();
      await recordAttendanceExport({ from, to, shopId, people: all.length });
      downloadCsv(`${name}.csv`, toCsv(all, columns));
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'Could not export the list') });
    } finally {
      setExporting(false);
    }
  }
  return { exporting, save };
}
