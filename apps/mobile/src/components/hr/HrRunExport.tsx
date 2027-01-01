import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui';
import { useHrFiles } from '@/hooks/use-hr-files';
import { usePayRights } from '@/hooks/use-hr-payroll';
import { fetchHrFile } from '@/lib/hr/fetch-file';
import { hrKeys } from '@/lib/hr/hr-keys';
import { exportNameOf } from '@/lib/hr/payment-text';
import { isFullRun, type PayrollRun } from '@/lib/hr/run-types';

/** The salaries of a paid run as a CSV file, with the people and totals that this person sees. The server asks for the code, and writes down who exported them. Nothing for a run that is not paid. */
export function HrRunExport({ run }: { run: PayrollRun }) {
  const { isOwner } = usePayRights();
  const queryClient = useQueryClient();
  const { making, share } = useHrFiles();
  if (run.status !== 'PAID' || !run.payslips?.length) return null;
  const { id, type, month, hiddenSinceCount } = run;
  const ownerOnly = isFullRun(run) && run.ownerOnly;

  async function save() {
    await share({
      id: 'export', needsPlan: true, failed: 'Could not export the salaries',
      make: () => fetchHrFile({ path: `/payroll/runs/${encodeURIComponent(id)}/export`, otherwise: exportNameOf({ id, type, month, ownerOnly, hiddenSinceCount }, isOwner) }),
    });
    // The line is written before the file is sent, so it can be there even when the answer got lost.
    void queryClient.invalidateQueries({ queryKey: hrKeys.histories });
  }
  return <Button label="Export" icon="share-outline" variant="secondary" size="sm" fullWidth={false} loading={making !== null} accessibilityLabel="Export the salaries of this run" onPress={() => void save()} />;
}
