import { useState } from 'react';
import { FormErrorBanner } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useRemoveStructureLine, type StructureLine } from '@/hooks/use-payroll';
import { showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatDate } from '../accounting/format-date';
import { LabelledField } from '../employees/LabelledField';
import { unfinishedInputs } from '../employees/typed-inputs';
import { dayBefore, money } from './payroll-format';

/** Stops a pay line after a last day, or marks it as a mistake that is never paid. */
export function EndPayLineDialog({ line, employeeName, onClose }: { line: StructureLine; employeeName: string; onClose: () => void }) {
  const remove = useRemoveStructureLine();
  const [mistake, setMistake] = useState(false);
  const [lastDay, setLastDay] = useState('');
  const [error, setError] = useState('');
  const [failure, setFailure] = useState('');
  const from = line.effectiveFrom.slice(0, 10);
  const to = line.effectiveTo?.slice(0, 10);

  function lastDayProblem(): string {
    if (mistake) return '';
    if (!lastDay) return 'Choose the last day it is paid';
    if (lastDay < from) return `It starts on ${formatDate(from)}. If it should never be paid, choose "Typed by mistake".`;
    if (to && lastDay > to) return `It already ends on ${formatDate(to)}`;
    return '';
  }

  async function submit(form: HTMLFormElement) {
    const problem = unfinishedInputs(form).lastDay || lastDayProblem();
    setError(problem);
    setFailure('');
    if (problem) return;
    try {
      // The day before it starts is how the server is told that the line never counts.
      const ended = await remove.mutateAsync({ lineId: line.id, lastDay: mistake ? dayBefore(from) : lastDay });
      // An older server ends the line today, whatever day is asked for, and sends no reason back.
      if (!ended?.endReason) {
        setFailure('The server did not confirm the last day. Close this window and check the pay line before you try again.');
        return;
      }
      showActionSuccess({ message: mistake ? 'Pay line removed; it is never paid' : `Pay line ends on ${formatDate(lastDay)}` });
      onClose();
    } catch (err: unknown) {
      setFailure(getApiErrorMessage(err, 'Could not remove the pay line'));
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !remove.isPending) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Remove {line.component.name}</DialogTitle>
          <DialogDescription>
            {employeeName}: {money(line.amount)} from {formatDate(from)}{to ? ` to ${formatDate(to)}` : ''}
          </DialogDescription>
        </DialogHeader>
        <form className="space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); void submit(e.currentTarget); }}>
          <fieldset className="space-y-3">
            <legend className="sr-only">Why is it removed?</legend>
            <label className="flex items-start gap-2 text-sm">
              <input type="radio" name="end-pay-line" className="mt-0.5 h-4 w-4 shrink-0" checked={!mistake} onChange={() => setMistake(false)} />
              <span>Stop paying it after a last day</span>
            </label>
            {!mistake ? (
              <LabelledField label="Last day it is paid" className="pl-6" error={error}>
                {(control) => <Input {...control} required name="lastDay" type="date" min={from} max={to} value={lastDay} onChange={(e) => setLastDay(e.target.value)} />}
              </LabelledField>
            ) : null}
            <label className="flex items-start gap-2 text-sm">
              <input type="radio" name="end-pay-line" className="mt-0.5 h-4 w-4 shrink-0" checked={mistake} onChange={() => { setMistake(true); setError(''); }} />
              <span>
                Typed by mistake, never pay it
                <span className="block text-xs text-muted-foreground">
                  The amount it replaced, if any, is paid again.
                </span>
              </span>
            </label>
          </fieldset>
          <FormErrorBanner message={failure} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={remove.isPending}>Cancel</Button>
            <Button type="submit" variant="destructive" loading={remove.isPending} loadingLabel="Removing…">Remove</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
