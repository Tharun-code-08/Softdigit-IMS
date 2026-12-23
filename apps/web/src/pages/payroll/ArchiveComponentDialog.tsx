import { useState } from 'react';
import { FormErrorBanner } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useUpdateSalaryComponent, type SalaryComponent } from '@/hooks/use-payroll';
import { showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorCode, getApiErrorMessage } from '@/lib/api-error';
import { formatDate } from '../accounting/format-date';
import { LabelledField } from '../employees/LabelledField';
import { FIRST_PAYROLL_YEAR, unfinishedInputs, yearProblem } from '../employees/typed-inputs';
import { employeeCountOf, people } from './payroll-format';

/** Asks for the last day of a component that people still have, then archives it and ends their pay lines. */
export function ArchiveComponentDialog({ component, employeeCount, onClose }: { component: SalaryComponent; employeeCount: number | null; onClose: () => void }) {
  const update = useUpdateSalaryComponent();
  const [lastDay, setLastDay] = useState('');
  const [error, setError] = useState('');
  const [failure, setFailure] = useState('');
  /** Set when pay for this component starts after the chosen day: archiving now would take that pay out. */
  const [refused, setRefused] = useState<{ lastDay: string; employeeCount: number | null } | null>(null);
  // The question, and the yes to it, are only about the day that was refused.
  const laterLines = refused?.lastDay === lastDay ? refused : null;

  async function submit(form: HTMLFormElement) {
    const problem = unfinishedInputs(form).lastDay
      || (lastDay ? yearProblem(lastDay, FIRST_PAYROLL_YEAR) : 'Choose the last day it is paid');
    setError(problem);
    setFailure('');
    if (problem) return;
    try {
      await update.mutateAsync({
        id: component.id,
        payload: { isActive: false, lastDay, ...(laterLines ? { confirmLaterLines: true as const } : {}) },
      });
      showActionSuccess({ message: 'Component archived' });
      onClose();
    } catch (err: unknown) {
      if (getApiErrorCode(err) === 'LATER_PAY_LINES') {
        setRefused({ lastDay, employeeCount: employeeCountOf(err) });
        return;
      }
      setFailure(getApiErrorMessage(err, 'Could not archive the component'));
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !update.isPending) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Archive {component.name}</DialogTitle>
          <DialogDescription>
            {employeeCount ? `${people(employeeCount)} still ${employeeCount === 1 ? 'has' : 'have'} it in their pay.` : 'Some people still have it in their pay.'}{' '}
            It stops for all of them after the last day you choose. Restoring the component later does not bring their pay lines back.
          </DialogDescription>
        </DialogHeader>
        <form className="space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); void submit(e.currentTarget); }}>
          <LabelledField label="Last day it is paid" error={error}>
            {(control) => <Input {...control} required name="lastDay" type="date" value={lastDay} onChange={(e) => setLastDay(e.target.value)} />}
          </LabelledField>
          {laterLines ? (
            <div role="alert" className="space-y-1 rounded-lg border border-destructive/40 p-3 text-sm" data-testid="later-pay-lines">
              <p className="font-medium">
                {laterLines.employeeCount ? people(laterLines.employeeCount) : 'Some people'}{' '}
                {laterLines.employeeCount === 1 ? 'has' : 'have'} an amount for it that starts after {formatDate(lastDay)}.
              </p>
              <p>If you archive it now, those amounts are taken out and never paid. To keep them, choose a later last day.</p>
            </div>
          ) : null}
          <FormErrorBanner message={failure} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={update.isPending}>Cancel</Button>
            <Button type="submit" loading={update.isPending} loadingLabel="Archiving…">{laterLines ? 'Archive anyway' : 'Archive'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
