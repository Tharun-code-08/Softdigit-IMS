import { useState } from 'react';
import { HrSheetText } from '@/components/hr/HrSheet';
import { Button } from '@/components/ui';
import { useHrPayFile } from '@/hooks/use-hr-pay-file';
import { usePayRights } from '@/hooks/use-hr-payroll';
import { exportNameOf } from '@/lib/hr/payment-text';
import { isFullRun, type PayrollRun } from '@/lib/hr/run-types';

/** The salaries of a paid run as a CSV file, with the people and totals that this person sees. The server asks for the code, and writes down who exported them. Nothing for a run that is not paid. */
export function HrRunExport({ run }: { run: PayrollRun }) {
  const { isOwner } = usePayRights();
  const { busy, shareFile } = useHrPayFile();
  const [problem, setProblem] = useState('');
  if (run.status !== 'PAID' || !run.payslips?.length) return null;
  const { id, type, month, hiddenSinceCount } = run;
  const ownerOnly = isFullRun(run) && run.ownerOnly;

  async function save() {
    setProblem('');
    const why = await shareFile({
      needsPlan: true, failed: 'Could not export the salaries',
      asked: { path: `/payroll/runs/${encodeURIComponent(id)}/export`, otherwise: exportNameOf({ id, type, month, ownerOnly, hiddenSinceCount }, isOwner) },
    });
    setProblem(why ?? '');
  }
  return (
    <>
      <Button label="Export" icon="share-outline" variant="secondary" size="sm" fullWidth={false} loading={busy} accessibilityLabel="Export the salaries of this run" onPress={() => void save()} />
      {problem ? <HrSheetText tone="problem">{problem}</HrSheetText> : null}
    </>
  );
}
