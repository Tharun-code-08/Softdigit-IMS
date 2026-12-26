import { useRef, useState } from 'react';
import { useAddPayInput, useTakeOutPayInput, type AmountKind, type InputPerson, type PayInput } from '@/hooks/use-pay-inputs';
import { useSalaryComponents } from '@/hooks/use-payroll';
import { requestKeyFor, type RequestKey } from '@/lib/request-key';
import { formatMonth } from '../../data/dates';
import { LoadProblem } from '../../ui/basics';
import { ChoiceCards, SelectField, TextArea, TextField } from '../../ui/fields';
import { rupees } from '../payroll-format';
import { SetupWindow, useSetupForm } from '../setup/setup-window';
import { AMOUNT_CHOICES, amountName } from './input-text';

/** As the server takes it. */
const AN_AMOUNT = /^(?=.*[1-9])\d{1,12}(\.\d{1,2})?$/;

type DialogProps = { employee: InputPerson['employee']; month: string; onClose: () => void };

/** One earning or deduction for one month, or what is still owed from the months before it. */
export function AmountDialog({ employee: { id: employeeId, name }, month, onClose }: DialogProps) {
  const form = useSetupForm(useAddPayInput(), onClose);
  const sent = useRef<RequestKey | null>(null);
  const [kind, setKind] = useState<AmountKind>('EARNING');
  const [chosen, setChosen] = useState('');
  const [typed, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const query = useSalaryComponents();
  const isArrears = kind === 'ARREARS_BY_HAND';
  const parts = (query.data ?? []).filter((part) => part.isActive && part.type === kind && part.kind && part.kind !== 'OLD_STATUTORY');
  // One that was chosen for the other type is gone with it.
  const part = parts.find(({ id }) => id === chosen);
  const amount = typed.trim();

  function submit() {
    const input = { employeeId, month, kind, ...(!isArrears && { componentId: part?.id }), amount, reason: reason.trim() };
    sent.current = requestKeyFor(sent.current, input);
    return form.submit({ ...input, key: sent.current.key }, {
      done: `${isArrears ? 'Arrears' : part?.name} added for ${name}`,
      fields: [...(isArrears ? [] : ['componentId']), 'amount', 'reason'],
      wrong: {
        ...(!isArrears && !part && { componentId: 'Choose a part.' }),
        ...(!AN_AMOUNT.test(amount) && { amount: 'Type an amount above 0, such as 5000 or 5000.50.' }),
        ...(!input.reason && { reason: 'Write why.' }),
      },
    });
  }
  const { fields } = form.problem;
  return (
    <SetupWindow title="Add an earning or a deduction" subtitle={`${name}, ${formatMonth(month)}`} form={form} onClose={onClose} onSubmit={() => void submit()}>
      <ChoiceCards legend="What it is" hideLegend value={kind} onChange={setKind} choices={AMOUNT_CHOICES} />
      {!isArrears && (
        <SelectField
          label="Part"
          placeholder="Choose a part"
          value={part?.id ?? ''}
          onChange={setChosen}
          options={parts.map(({ id, name: label }) => ({ value: id, label }))}
          helper={query.data && !parts.length ? 'There is none that can be used. Add one under Pay parts, with its kind.' : undefined}
          error={fields.componentId}
        />
      )}
      {!isArrears && query.isError && <LoadProblem what="list of pay parts" error={query.error} onRetry={() => void query.refetch()} />}
      <TextField label="Amount" inputMode="decimal" autoComplete="off" value={typed} onChange={setAmount} error={fields.amount} />
      <TextArea
        label="Reason"
        helper={isArrears
          ? `For months before ${formatMonth(month)}. Say in the reason which ones.`
          : part?.kind === 'DAMAGE' ? 'Write what was damaged, and what the person said about it.' : 'Everybody who sees pay can read it.'}
        maxLength={500}
        value={reason}
        onChange={setReason}
        error={fields.reason}
      />
    </SetupWindow>
  );
}

/** Asks once. What was taken out stays in the change history. */
export function TakeOutDialog({ input, employee: { name }, month, onClose }: DialogProps & { input: PayInput }) {
  const form = useSetupForm(useTakeOutPayInput(), onClose);
  const what = amountName(input);
  return (
    <SetupWindow
      title={`Take out ${what}?`}
      subtitle={`${name}, ${formatMonth(month)}, ${rupees(input.amount)}`}
      form={form}
      save="Take out"
      saving="Taking out"
      danger
      onClose={onClose}
      onSubmit={() => void form.submit(input.id, { done: `${what} taken out` })}
    >
      <p className="hr-body">It does not count any more then. The change history keeps it.</p>
    </SetupWindow>
  );
}
