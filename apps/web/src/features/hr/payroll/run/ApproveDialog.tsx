import { useState } from 'react';
import { useApprovePayrollRun, type FullRun } from '@/hooks/use-payroll';
import { showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { Banner, DetailList, DetailRow } from '../../ui/basics';
import { Confirm } from '../../ui/dialogs';
import { isUnanswered } from '../month/unanswered';
import { rupees, runInWords } from '../payroll-format';
import { useOutOfDate } from './out-of-date';

/**
 * The yes to a run in review. It names the total as it was when the window opened, and the review whose points were on the page. A refusal goes to
 * the page, because the run is read again and the window with it, but for the one that asks whether the person knows that something has changed.
 */
export function ApproveDialog({ run, reviewedAt, knowsBooks, onClose, onRefused }: { run: FullRun; reviewedAt: string; knowsBooks: boolean; onClose: () => void; onRefused: (message: string) => void }) {
  const approve = useApprovePayrollRun();
  const [shown] = useState(run);
  const outOfDate = useOutOfDate(run);

  async function submit() {
    try {
      await approve.mutateAsync({ runId: shown.id, expectedNetTotal: String(shown.netTotal), reviewedAt, ...(knowsBooks && { knowsBooks }), ...outOfDate.sent });
      showActionSuccess({ message: 'Run approved' });
    } catch (error: unknown) {
      if (outOfDate.isAskedBy(error)) return;
      onRefused(isUnanswered(error) ? 'No answer came. Look above whether the run is approved now.' : `The run was not approved. ${getApiErrorMessage(error, 'Try again.')}`);
    }
    onClose();
  }
  return (
    <Confirm title={`Approve the ${runInWords(shown)}?`} confirmLabel="Approve" busyLabel="Approving" busy={approve.isPending} isReady={outOfDate.isReady} onClose={onClose} onConfirm={() => void submit()}>
      <DetailList>
        <DetailRow label="People">{shown.employeeCount ?? shown.payslips.length}</DetailRow>
        <DetailRow label="Gross">{rupees(shown.grossTotal)}</DetailRow>
        <DetailRow label="Deductions">{rupees(shown.deductionsTotal)}</DetailRow>
        <DetailRow label="Net pay">{rupees(shown.netTotal)}</DetailRow>
      </DetailList>
      <Banner tone="info" title="No money moves now" message="The payslips stay as they are. Afterwards only the Owner can send the run back to draft, with a reason, until somebody is paid." />
      {outOfDate.question}
    </Confirm>
  );
}
