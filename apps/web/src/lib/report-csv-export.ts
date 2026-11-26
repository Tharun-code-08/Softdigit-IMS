import { downloadCsv, toCsv, type CsvColumn } from '@/lib/csv';
import { checkExportAllowed } from '@/lib/export-gate';

export function exportReportCsv<T>(
  filename: string,
  rows: T[],
  columns: CsvColumn<T>[],
): boolean | null {
  // null: the plan does not include exports (the user has been told); false: nothing to export.
  if (!checkExportAllowed()) return null;
  if (rows.length === 0) return false;
  downloadCsv(filename, toCsv(rows, columns));
  return true;
}
