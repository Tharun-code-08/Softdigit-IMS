import { useState } from 'react';
import { FormErrorBanner } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { usePayPayrollRun, type PayrollRun } from '@/hooks/use-payroll';
import { showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorCode, getApiErrorMessage } from '@/lib/api-error';
import { LabelledField } from '../employees/LabelledField';
import { FIRST_PAYROLL_YEAR, unfinishedInputs, yearProblem } from '../employees/typed-inputs';
import { companyToday, money, periodLabel } from './payroll-format';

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

  async function submit(form: HTMLFormElement) {
    const next: typeof errors = {};
    if (!reference.trim()) next.reference = 'Type the bank reference';
    if (!paidOn) next.paidOn = 'Choose the payment date';
    else if (yearProblem(paidOn, FIRST_PAYROLL_YEAR)) next.paidOn = yearProblem(paidOn, FIRST_PAYROLL_YEAR);
    else if (paidOn > today) next.paidOn = 'The payment date cannot be in the future';
    Object.assign(next, unfinishedInputs(form));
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
        onRunMoved(`The run was not marked as paid. Its net total was ${money(netTotal)} when you opened the window, and it has changed since. Compare the new total with what left the bank first.`);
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
    <Dialog open onOpenChange={(open) => { if (!open && !pay.isPending) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Pay the {periodLabel(run)} run</DialogTitle>
          <DialogDescription>
            Use this after the net total of {money(netTotal)} has left the bank. A paid run is closed for good.
          </DialogDescription>
        </DialogHeader>
        <form className="space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); void submit(e.currentTarget); }}>
          <LabelledField label="Bank reference" hint="The transaction or batch number from the bank" error={errors.reference}>
            {(control) => <Input {...control} required maxLength={100} value={reference} onChange={(e) => setReference(e.target.value)} />}
          </LabelledField>
          <LabelledField label="Payment date" error={errors.paidOn}>
            {(control) => <Input {...control} required name="paidOn" type="date" max={today} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />}
          </LabelledField>
          <FormErrorBanner message={failure} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pay.isPending}>Cancel</Button>
            <Button type="submit" loading={pay.isPending} loadingLabel="Saving…">Mark paid</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
