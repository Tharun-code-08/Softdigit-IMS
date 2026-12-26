import { useState } from 'react';
import { useReturnPayrollRun, type FullRun, type PayrollRun, type RunType } from '@/hooks/use-payroll';
import { useRunPayments } from '@/hooks/use-run-payments';
import { showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorCode, getApiErrorMessage } from '@/lib/api-error';
import { Banner, Button, LoadProblem, TextLink } from '../ui/basics';
import { CancelButton, Modal } from '../ui/dialogs';
import { TextArea } from '../ui/fields';
import { isSaid, NotPaidTicks, SAY_FIRST } from './payments/NotPaidTicks';
import { filesOf } from './payments/payment-text';
import { isOtherRun, monthInAddress, periodLabel, periodOf, runInWords, runPath } from './payroll-format';

const MIN_REASON = 3;
const MAX_REASON = 500;

/** The later run that already stands on this one, when the server named it. */
function laterRunOf(err: unknown, isOwn: boolean): (ReturnType<typeof periodOf> & { id?: string; ownerOnly: boolean; type?: RunType }) | null {
  if (getApiErrorCode(err) !== 'LATER_RUN_USES_IT') return null;
  const later = (err as { response?: { data?: { error?: { details?: { run?: { id?: string; month?: string; ownerOnly?: boolean; type?: RunType } } } } } }).response?.data?.error?.details?.run;
  // An own run of the Owner can stand on one of HR. An older server does not say which one it is: then it is of the same kind.
  return later?.month && monthInAddress(later.month) ? { ...periodOf(later.month), id: later.id, ownerOnly: later.ownerOnly ?? isOwn, type: later.type } : null;
}

/** Sends a reviewed or approved run back to draft, with the reason for whoever corrects it. */
export function ReturnRunDialog({ run, onClose, onRunMoved }: { run: PayrollRun | FullRun; onClose: () => void; onRunMoved: (message: string) => void }) {
  const sendBack = useReturnPayrollRun();
  // People of an approved run can stand in a bank file, which can still be uploaded after the run has gone back.
  const hasPayments = run.method === 'FULL' && run.status === 'APPROVED' && run.paid !== undefined;
  const paid = useRunPayments(run.id, hasPayments);
  const [payments, files] = [paid.data?.payments ?? [], paid.data?.files ?? []];
  const [said, setSaid] = useState<ReadonlySet<string>>(new Set());
  const isReady = !hasPayments || (paid.isSuccess && isSaid(payments, said));
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [failure, setFailure] = useState('');
  const [laterRun, setLaterRun] = useState<ReturnType<typeof laterRunOf>>(null);
  // As it was when the window opened: the run is read again behind it.
  const [status] = useState(run.status);

  async function submit() {
    const trimmed = reason.trim();
    const problem = trimmed.length < MIN_REASON ? 'Write the reason in a few words' : '';
    setError(problem);
    setFailure('');
    setLaterRun(null);
    if (problem) return;
    try {
      await sendBack.mutateAsync({ runId: run.id, reason: trimmed, ...(run.method === 'FULL' && { status }), ...(hasPayments && { notPaidBy: filesOf(payments).map(({ id }) => id) }) });
      showActionSuccess({ message: 'Run sent back to draft' });
      onClose();
    } catch (err: unknown) {
      const message = getApiErrorMessage(err, 'Could not send the run back');
      const status = (err as { response?: { status?: number } }).response?.status;
      // 403: the run was approved meanwhile, and only an approver may send an approved run back.
      if (['RUN_STATUS_CHANGED', 'PAYMENTS_STARTED'].includes(getApiErrorCode(err) ?? '') || status === 403) {
        // Someone else moved the run or paid somebody, so this window is about to go away: the message must not go with it.
        onRunMoved(message);
        onClose();
        return;
      }
      setFailure(message);
      setLaterRun(laterRunOf(err, run.method === 'FULL' && !!run.ownerOnly));
    }
  }

  return (
    <Modal
      title={`Send the ${runInWords(run)} back to draft`}
      subtitle="It can be changed again, and needs a new review and approval."
      busy={sendBack.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={sendBack.isPending} onClick={onClose} /><Button type="submit" disabled={!isReady} busy={sendBack.isPending && 'Sending'}>Send back to draft</Button></>}
    >
      {'warning' in run && run.warning && <Banner tone="warning" title={run.warning} />}
      <TextArea label="Reason" helper="It is shown on the run." required maxLength={MAX_REASON} placeholder="What needs to be corrected" value={reason} onChange={setReason} error={error} />
      {hasPayments && paid.isError && <LoadProblem what="list of payments" error={paid.error} onRetry={() => void paid.refetch()} />}
      {hasPayments && <NotPaidTicks payments={payments} files={files} said={said} onSay={setSaid} />}
      {hasPayments && paid.isSuccess && !isReady && <p className="hr-foot text-hr-muted">{SAY_FIRST}</p>}
      {run.method === 'FULL' && run.books?.state === 'BOOKED' && <p className="hr-sub text-hr-muted">Its entry in the books is turned round on the same day.</p>}
      {failure && <Banner tone="danger" title={failure} message={laterRun && <TextLink to={runPath(laterRun)}>Open {isOtherRun(laterRun) ? 'the later run' : `${laterRun.ownerOnly ? 'your own run of ' : ''}${periodLabel(laterRun)}`}</TextLink>} />}
    </Modal>
  );
}
