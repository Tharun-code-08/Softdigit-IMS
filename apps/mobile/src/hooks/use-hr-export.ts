import { api } from '@/api/client';
import { fetchHrApprovals } from '@/hooks/use-hr-approvals';
import { useHrFiles } from '@/hooks/use-hr-files';
import type { HrApprovalsAsked, HrLineOf, HrTab } from '@/lib/hr/approval-line';
import { exportPeriod, type ExportFile } from '@/lib/hr/approvals-export';
import { companyToday } from '@/lib/hr/clock';
import { attendanceExported } from '@/lib/hr/export-record';
import { fileOf } from '@/lib/hr/file-kinds';

const EXPORT = 'export';

export type HrListExport<T> = {
  /** Every row that the search and the filters find, mostly with fetchEveryRow (lib/hr/fetch-file). */
  rows: () => Promise<T[]>;
  /** What the server writes down before there is a file: for lists of attendance attendanceExported (lib/hr/export-record). */
  record: (rows: T[]) => { path: string; body: object };
  /** The file, with toCsv (lib/csv). The name has its ending. */
  file: (rows: T[]) => ExportFile;
};

/** Makes a file of a list and hands it to the phone's share sheet, only once the server has written down who exported what. */
export function useHrExport() {
  const { making, share } = useHrFiles();
  return {
    exporting: making === EXPORT,
    exportList: <T,>({ rows, record, file }: HrListExport<T>): Promise<void> =>
      share({
        id: EXPORT,
        needsPlan: true,
        failed: 'Could not export the list',
        make: async (mayGoOn) => {
          const all = await rows();
          if (!mayGoOn()) return null;
          const { path, body } = record(all);
          await api.post(path, body);
          const { name, content } = file(all);
          return fileOf(name, content);
        },
      }),
  };
}

/** The same for a list of Approvals. */
export function useApprovalsExport() {
  const { exporting, exportList } = useHrExport();
  function share<T extends HrTab>(tab: T, asked: HrApprovalsAsked, file: (lines: HrLineOf<T>[], today: string) => ExportFile): Promise<void> {
    const today = companyToday();
    return exportList<HrLineOf<T>>({
      rows: () => fetchHrApprovals(tab, asked),
      record: (lines) => attendanceExported({ ...exportPeriod(tab, today), shopId: asked.shopId }, lines),
      file: (lines) => file(lines, today),
    });
  }
  return { exporting, share };
}
