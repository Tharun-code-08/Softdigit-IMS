import { useState } from 'react';
import { useReturnPayrollRun, type PayrollRun } from '@/hooks/use-payroll';
import { showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorCode, getApiErrorMessage } from '@/lib/api-error';
import { Banner, Button } from '../ui/basics';
import { CancelButton, Modal } from '../ui/dialogs';
import { TextArea } from '../ui/fields';
import { periodLabel } from './payroll-format';

const MIN_REASON = 3;
const MAX_REASON = 500;

/** Sends a reviewed or approved run back to draft, with the reason for whoever corrects it. */
export function ReturnRunDialog({ run, onClose, onRunMoved }: { run: PayrollRun; onClose: () => void; onRunMoved: (message: string) => void }) {
  const sendBack = useReturnPayrollRun();
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [failure, setFailure] = useState('');

  async function submit() {
    const trimmed = reason.trim();
    const problem = trimmed.length < MIN_REASON ? 'Write the reason in a few words' : '';
    setError(problem);
    setFailure('');
    if (problem) return;
    try {
      await sendBack.mutateAsync({ runId: run.id, reason: trimmed });
      showActionSuccess({ message: 'Run sent back to draft' });
      onClose();
    } catch (err: unknown) {
      const message = getApiErrorMessage(err, 'Could not send the run back');
      const status = (err as { response?: { status?: number } }).response?.status;
      // 403: the run was approved meanwhile, and only an approver may send an approved run back.
      if (getApiErrorCode(err) === 'RUN_STATUS_CHANGED' || status === 403) {
        // Someone else moved the run, so this window is about to go away: the message must not go with it.
        onRunMoved(message);
        onClose();
        return;
      }
      setFailure(message);
    }
  }

  return (
    <Modal
      title={`Send the ${periodLabel(run)} run back to draft`}
      subtitle="It can be changed again, and needs a new review and approval."
      busy={sendBack.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={sendBack.isPending} onClick={onClose} /><Button type="submit" busy={sendBack.isPending && 'Sending'}>Send back to draft</Button></>}
    >
      <TextArea label="Reason" helper="It is shown on the run." required maxLength={MAX_REASON} placeholder="What needs to be corrected" value={reason} onChange={setReason} error={error} />
      {failure && <Banner tone="danger" title={failure} />}
    </Modal>
  );
}
