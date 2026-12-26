import { useDownloadPayslip, type PayslipAsked } from '@/hooks/use-payslips';
import { showActionError } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { saveFile } from '../ui/save-file';

const nameOf = (month: string, employeeCode: string) => `payslip-${month}-${employeeCode.replace(/[^A-Za-z0-9_-]+/g, '-')}`;

/** Saves one payslip, or all of a run. Without the name of the person: it can stand in the list of downloads of a computer that others use. */
export function useSavePayslip() {
  const download = useDownloadPayslip();
  async function save(asked: PayslipAsked | { runId: string }, name: string) {
    try {
      saveFile(await download.mutateAsync(asked), name);
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'Could not download the payslip') });
    }
  }
  return {
    saving: download.isPending,
    saveOne: ({ month, employeeCode }: { month: string; employeeCode: string }, asked: PayslipAsked) => save(asked, `${nameOf(month, employeeCode)}${asked.signatures ? '-to-sign' : ''}.pdf`),
    saveAll: ({ month, runId }: { month: string; runId: string }) => save({ runId }, `payslips-${month}.zip`),
  };
}
