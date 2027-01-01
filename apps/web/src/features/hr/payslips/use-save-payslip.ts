import { useDownloadPayslip, type PayslipAsked } from '@/hooks/use-payslips';
import { showActionError } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { saveFile } from '../ui/save-file';

const nameOf = (month: string, employeeCode: string) => `payslip-${month}-${employeeCode.replace(/[^A-Za-z0-9_-]+/g, '-')}`;

/** Saves one payslip, or all of a run, under the name of the server. Without the name of the person: it can stand in the list of downloads of a computer that others use. */
export function useSavePayslip() {
  const download = useDownloadPayslip();
  /** `otherwise`: its name when that of the server cannot be read. */
  async function save(asked: PayslipAsked | { runId: string }, otherwise: string) {
    try {
      const { file, name } = await download.mutateAsync(asked);
      saveFile(file, name ?? otherwise);
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'Could not download the payslip') });
    }
  }
  return {
    saving: download.isPending,
    saveOne: ({ month, employeeCode }: { month: string; employeeCode: string }, asked: PayslipAsked) => save(asked, `${nameOf(month, employeeCode)}${asked.signatures ? '-to-sign' : ''}.pdf`),
    /** `mark`: which run it is, and whose pay is in it (`markInName`). */
    saveAll: ({ month, mark, runId }: { month: string; mark: string; runId: string }) => save({ runId }, `payslips-${month}${mark}.zip`),
  };
}
