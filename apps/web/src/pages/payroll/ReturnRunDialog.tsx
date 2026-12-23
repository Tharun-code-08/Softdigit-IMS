import { useState } from 'react';
import { FormErrorBanner } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { useReturnPayrollRun, type PayrollRun } from '@/hooks/use-payroll';
import { showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorCode, getApiErrorMessage } from '@/lib/api-error';
import { LabelledField } from '../employees/LabelledField';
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
    <Dialog open onOpenChange={(open) => { if (!open && !sendBack.isPending) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Send the {periodLabel(run)} run back to draft</DialogTitle>
          <DialogDescription>
            It can be changed again, and needs a new review and approval. The reason is shown on the run.
          </DialogDescription>
        </DialogHeader>
        <form className="space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <LabelledField label="Reason" error={error}>
            {(control) => (
              <Textarea {...control} required rows={3} maxLength={MAX_REASON} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="What needs to be corrected" />
            )}
          </LabelledField>
          <FormErrorBanner message={failure} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={sendBack.isPending}>Cancel</Button>
            <Button type="submit" loading={sendBack.isPending} loadingLabel="Sending…">Send back to draft</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
