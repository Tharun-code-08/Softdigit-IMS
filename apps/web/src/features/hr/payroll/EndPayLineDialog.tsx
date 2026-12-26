import { useRef, useState } from 'react';
import { isWaiting } from '@/hooks/use-pay-changes';
import { useRemoveStructureLine, type StructureLine } from '@/hooks/use-payroll';
import { showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatDate } from '@/pages/accounting/format-date';
import { unfinishedInputs } from '../employees/typed-inputs';
import { Banner, Button } from '../ui/basics';
import { CancelButton, Modal } from '../ui/dialogs';
import { ChoiceCards, TextArea, TextField } from '../ui/fields';
import { dayBefore } from './payroll-format';
import { CHANGE_WORDS } from './change-words';
import { WaitsNote } from './waits-note';

const WHY = [
  { value: 'stop', title: 'Stop paying it after a last day' },
  { value: 'mistake', title: 'Typed by mistake, never pay it', body: 'The amount it replaced, if any, is paid again.' },
] as const;

type EndPayLineDialogProps = {
  line: StructureLine;
  /** In words, such as "₹18,000". */
  amount: string;
  employeeName: string;
  /** With the new payroll, which wants a reason for every change. */
  asksReason?: boolean;
  /** Whether it waits for the Owner. */
  waits?: boolean;
  onClose: () => void;
};

/** Stops a pay line after a last day, or marks it as a mistake that is never paid. */
export function EndPayLineDialog({ line, amount, employeeName, asksReason = false, waits = false, onClose }: EndPayLineDialogProps) {
  const remove = useRemoveStructureLine();
  const [why, setWhy] = useState<'stop' | 'mistake'>('stop');
  const [lastDay, setLastDay] = useState('');
  const [error, setError] = useState('');
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState('');
  const [failure, setFailure] = useState('');
  const fields = useRef<HTMLDivElement>(null);
  const mistake = why === 'mistake';
  const from = line.effectiveFrom.slice(0, 10);
  const to = line.effectiveTo?.slice(0, 10);
  const [verb, busyVerb] = asksReason ? ['End', 'Ending'] : ['Remove', 'Removing'];

  function lastDayProblem(): string {
    if (mistake) return '';
    if (!lastDay) return 'Choose the last day it is paid';
    if (lastDay < from) return `It starts on ${formatDate(from)}. If it should never be paid, choose "Typed by mistake".`;
    if (to && lastDay > to) return `It already ends on ${formatDate(to)}`;
    return '';
  }

  async function submit() {
    const problem = unfinishedInputs(fields.current).lastDay || lastDayProblem();
    const noReason = asksReason && !reason.trim() ? 'Write why the pay changes.' : '';
    setError(problem);
    setReasonError(noReason);
    setFailure('');
    if (problem || noReason) return;
    try {
      // The day before it starts is how the server is told that the line never counts.
      const ended = await remove.mutateAsync({ lineId: line.id, lastDay: mistake ? dayBefore(from) : lastDay, reason: asksReason ? reason.trim() : undefined });
      // An older server ends the line today, whatever day is asked for, and sends no reason back.
      if (!isWaiting(ended) && !ended?.endReason) {
        setFailure('The server did not confirm the last day. Close this window and check the pay line before you try again.');
        return;
      }
      showActionSuccess({ message: isWaiting(ended) ? CHANGE_WORDS.sent : mistake ? 'Pay line removed; it is never paid' : `Pay line ends on ${formatDate(lastDay)}` });
      onClose();
    } catch (err: unknown) {
      setFailure(getApiErrorMessage(err, 'Could not remove the pay line'));
    }
  }

  return (
    <Modal
      title={`${verb} ${line.component.name}`}
      subtitle={`${employeeName}: ${amount} from ${formatDate(from)}${to ? ` to ${formatDate(to)}` : ''}`}
      busy={remove.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={remove.isPending} onClick={onClose} /><Button type="submit" look="danger" busy={remove.isPending && busyVerb}>{verb}</Button></>}
    >
      {waits && <WaitsNote what="amount" />}
      <div ref={fields} className="flex flex-col gap-4">
        <ChoiceCards legend={asksReason ? 'How it ends' : 'Why is it removed?'} hideLegend value={why} onChange={(next) => { setWhy(next); setError(''); }} choices={WHY} />
        {!mistake && <TextField label="Last day it is paid" required name="lastDay" type="date" min={from} max={to} value={lastDay} onChange={setLastDay} error={error} />}
        {asksReason && <TextArea label="Reason" helper="Everybody who sees pay can read it." maxLength={500} value={reason} onChange={setReason} error={reasonError} />}
      </div>
      {failure && <Banner tone="danger" title={failure} />}
    </Modal>
  );
}
