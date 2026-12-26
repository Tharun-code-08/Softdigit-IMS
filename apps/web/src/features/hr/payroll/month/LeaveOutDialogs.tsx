import { useRef, useState } from 'react';
import { useAddPayInput, useTakeOutPayInput, type InputPerson, type PayInput } from '@/hooks/use-pay-inputs';
import { requestKeyFor, type RequestKey } from '@/lib/request-key';
import { formatMonth } from '../../data/dates';
import { TextArea } from '../../ui/fields';
import { SetupWindow, useSetupForm } from '../setup/setup-window';

type DialogProps = { employee: InputPerson['employee']; month: string; onClose: () => void };

/** Keeps somebody out of the monthly run of one month. The month stays unpaid until another run has it. */
export function LeaveOutDialog({ employee: { id: employeeId, name }, month, onClose }: DialogProps) {
  const form = useSetupForm(useAddPayInput(), onClose);
  const sent = useRef<RequestKey | null>(null);
  const [reason, setReason] = useState('');

  function submit() {
    const input = { employeeId, month, kind: 'LEAVE_OUT' as const, reason: reason.trim() };
    sent.current = requestKeyFor(sent.current, input);
    return form.submit({ ...input, key: sent.current.key }, { done: `${name} is left out of ${formatMonth(month)}`, fields: ['reason'], wrong: { ...(!input.reason && { reason: 'Write why.' }) } });
  }
  return (
    <SetupWindow title="Leave out of this run" subtitle={`${name}, ${formatMonth(month)}`} form={form} save="Leave out" onClose={onClose} onSubmit={() => void submit()}>
      <p className="hr-body">{name} gets no payslip in this run, and {formatMonth(month)} stays unpaid until another run pays it. What is typed for the month is kept, and counts then.</p>
      <TextArea label="Reason" helper="Only the Owner and HR can read it." maxLength={500} value={reason} onChange={setReason} error={form.problem.fields.reason} />
    </SetupWindow>
  );
}

export function TakeInDialog({ input, employee: { name }, month, onClose }: DialogProps & { input: PayInput }) {
  const form = useSetupForm(useTakeOutPayInput(), onClose);
  return (
    <SetupWindow title={`Take ${name} into this run again?`} subtitle={formatMonth(month)} form={form} save="Take in" onClose={onClose} onSubmit={() => void form.submit(input.id, { done: `${name} is not left out any more` })}>
      <p className="hr-body">Calculate the run again after it.</p>
    </SetupWindow>
  );
}
