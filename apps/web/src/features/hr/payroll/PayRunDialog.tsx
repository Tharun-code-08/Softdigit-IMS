import { useRef, useState } from 'react';
import { usePayPayrollRun, type PayrollRun } from '@/hooks/use-payroll';
import { showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorCode, getApiErrorMessage } from '@/lib/api-error';
import { FIRST_PAYROLL_YEAR, unfinishedInputs, yearProblem } from '../employees/typed-inputs';
import { Banner, Button } from '../ui/basics';
import { CancelButton, Modal } from '../ui/dialogs';
import { TextField } from '../ui/fields';
import { companyToday, periodLabel, rupees } from './payroll-format';

/** Marks an approved run paid. Mounted only while open, so every opening starts from today's date. */
export function PayRunDialog({ run, onClose, onRunMoved }: { run: PayrollRun; onClose: () => void; onRunMoved: (message: string) => void }) {
  const pay = usePayPayrollRun();
  const [today] = useState(() => companyToday());
  /** Kept as shown when the window opened: this is the amount the user compared with the bank. */
  const [netTotal] = useState(() => String(run.netTotal));
  const [reference, setReference] = useState('');
  const [paidOn, setPaidOn] = useState(today);
  const [errors, setErrors] = useState<{ reference?: string; paidOn?: string }>({});
  const [failure, setFailure] = useState('');
  const fields = useRef<HTMLDivElement>(null);

  async function submit() {
    const next: typeof errors = {};
    if (!reference.trim()) next.reference = 'Type the bank reference';
    if (!paidOn) next.paidOn = 'Choose the payment date';
    else if (yearProblem(paidOn, FIRST_PAYROLL_YEAR)) next.paidOn = yearProblem(paidOn, FIRST_PAYROLL_YEAR);
    else if (paidOn > today) next.paidOn = 'The payment date cannot be in the future';
    Object.assign(next, unfinishedInputs(fields.current));
    setErrors(next);
    setFailure('');
    if (Object.keys(next).length > 0) return;
    try {
      await pay.mutateAsync({ runId: run.id, paymentReference: reference.trim(), paymentDate: paidOn, expectedNetTotal: netTotal });
      showActionSuccess({ message: 'Run marked as paid' });
      onClose();
    } catch (err: unknown) {
      const message = getApiErrorMessage(err, 'Could not mark the run paid');
      if (getApiErrorCode(err) === 'RUN_TOTAL_CHANGED') {
        onRunMoved(`The run was not marked as paid. Its net total was ${rupees(netTotal)} when you opened the window, and it has changed since. Compare the new total with what left the bank first.`);
        onClose();
        return;
      }
      if (getApiErrorCode(err) === 'RUN_STATUS_CHANGED') {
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
      title={`Pay the ${periodLabel(run)} run`}
      subtitle={`Use this after the net total of ${rupees(netTotal)} has left the bank.`}
      busy={pay.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={pay.isPending} onClick={onClose} /><Button type="submit" busy={pay.isPending && 'Saving'}>Mark paid</Button></>}
    >
      <div ref={fields} className="flex flex-col gap-4">
        <TextField label="Bank reference" required maxLength={100} placeholder="NEFT-2026-12-0117" autoComplete="off" helper="The transaction or batch number from the bank" value={reference} onChange={setReference} error={errors.reference} />
        <TextField label="Payment date" required name="paidOn" type="date" max={today} value={paidOn} onChange={setPaidOn} error={errors.paidOn} />
      </div>
      <Banner tone="info" title="This records the payment. It does not move money" message="A paid run is closed for good." />
      {failure && <Banner tone="danger" title={failure} />}
    </Modal>
  );
}
