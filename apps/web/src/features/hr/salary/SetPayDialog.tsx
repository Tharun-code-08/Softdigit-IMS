import { useRef, useState } from 'react';
import type { EmployeePay } from '@/hooks/use-employee-pay';
import { isWaiting } from '@/hooks/use-pay-changes';
import { useAddStructureLine, useSalaryComponents, type SalaryComponent, type StructureLine } from '@/hooks/use-payroll';
import { formatDate, formatMonth } from '../data/dates';
import { FIRST_PAYROLL_YEAR, unfinishedInputs, yearProblem } from '../employees/typed-inputs';
import { dayBefore, suggestedFrom } from '../payroll/payroll-format';
import { SetupWindow, useSetupForm } from '../payroll/setup/setup-window';
import { CHANGE_WORDS } from '../payroll/change-words';
import { WaitsNote } from '../payroll/waits-note';
import { LoadProblem } from '../ui/basics';
import { SelectField, TextArea, TextField } from '../ui/fields';

/** Why a line that was just set has a last day already. */
function endOf({ effectiveTo }: StructureLine, part: SalaryComponent, firstMonth: string | null): string {
  if (!effectiveTo) return '';
  const day = effectiveTo.slice(0, 10);
  const isLastBefore = part.kind === 'OLD_STATUTORY' && firstMonth && day === dayBefore(`${firstMonth}-01`);
  return ` to ${formatDate(day)}, ${isLastBefore ? 'the last day before the new payroll' : 'when the next amount follows'}`;
}

type SetPayDialogProps = { employeeId: string; name: string; pay: EmployeePay; joiningDate: string | null; runMonth: string | null; onClose: () => void };

/** Sets what one part is from a day on. The part and the day decide whether that is an amount or a percentage, as the server does. */
export function SetPayDialog({ employeeId, name, pay: { lines, payType, firstMonth, waits }, joiningDate, runMonth, onClose }: SetPayDialogProps) {
  const form = useSetupForm(useAddStructureLine(employeeId), onClose);
  const parts = useSalaryComponents();
  const [componentId, setComponentId] = useState('');
  const [typedFrom, setFrom] = useState<string>();
  /** With what it was typed as: 40 for a percentage must not become 40 rupees when the day changes. */
  const [typed, setTyped] = useState({ text: '', isPercent: false });
  const [reason, setReason] = useState('');
  const boxes = useRef<HTMLDivElement>(null);

  const part = parts.data?.find(({ id }) => id === componentId);
  const effectiveFrom = typedFrom ?? suggestedFrom(componentId, lines, joiningDate, runMonth);
  const base = part?.calc === 'PERCENT' ? (parts.data?.find(({ id }) => id === part.percentOfId)?.name ?? 'another part') : null;
  const isPercent = !!base && !!firstMonth && effectiveFrom >= `${firstMonth}-01`;
  const amount = typed.isPercent === isPercent ? typed.text : '';
  const label = isPercent ? `Percentage of ${base}` : payType === 'HOURLY' && part?.type !== 'DEDUCTION' ? 'Amount per hour' : 'Amount per month';
  const untilThen = firstMonth ? `From ${formatMonth(firstMonth)} on it is a percentage of ${base}.` : `The percentage of ${base} counts only in the new payroll. Until it starts, type an amount.`;

  function amountProblem(): string {
    const value = amount.trim() === '' ? NaN : Number(amount);
    if (isPercent) return value > 0 && value <= 1000 ? '' : 'Type a percentage from 0.01 to 1,000.';
    if (!(value >= 0)) return 'Type the amount.';
    return value === 0 && part?.type === 'DEDUCTION' ? 'A deduction must be more than 0.' : '';
  }
  function submit() {
    const found = {
      componentId: part ? '' : 'Choose a part.',
      effectiveFrom: effectiveFrom ? yearProblem(effectiveFrom, FIRST_PAYROLL_YEAR) : 'Choose the first day it is paid.',
      amount: amountProblem(),
      reason: reason.trim() ? '' : 'Write why the pay changes.',
      ...unfinishedInputs(boxes.current),
    };
    return form.submit(
      { componentId, unit: isPercent ? 'PERCENT' : 'AMOUNT', amount: Number(amount), effectiveFrom, reason: reason.trim() },
      {
        done: (saved) => (isWaiting(saved) ? CHANGE_WORDS.sent : `${part!.name} set from ${formatDate(effectiveFrom)}${endOf(saved, part!, firstMonth)}`),
        fields: Object.keys(found),
        wrong: Object.fromEntries(Object.entries(found).filter(([, problem]) => problem)),
      },
    );
  }
  const { fields } = form.problem;
  return (
    <SetupWindow title="Set pay" subtitle={name} form={form} onClose={onClose} onSubmit={() => void submit()}>
      {waits && <WaitsNote what="amount" />}
      <SelectField
        label="Part"
        placeholder="Choose a part"
        value={componentId}
        onChange={setComponentId}
        options={(parts.data ?? []).filter(({ isActive }) => isActive).map(({ id, name: partName, type }) => ({ value: id, label: `${partName} (${type === 'EARNING' ? 'earning' : 'deduction'})` }))}
        error={fields.componentId}
      />
      {parts.isError && <LoadProblem what="list of pay parts" error={parts.error} onRetry={() => void parts.refetch()} />}
      <div ref={boxes} className="flex flex-col gap-4">
        <TextField label="From" name="effectiveFrom" type="date" helper="The first day it is paid. An older amount of the same part stops the day before." value={effectiveFrom} onChange={setFrom} error={fields.effectiveFrom} />
        <TextField label={label} name="amount" type="number" min="0" step="0.01" placeholder="0" helper={base && !isPercent ? untilThen : undefined} value={amount} onChange={(text) => setTyped({ text, isPercent })} error={fields.amount} />
      </div>
      <TextArea label="Reason" helper="Everybody who sees pay can read it." maxLength={500} value={reason} onChange={setReason} error={fields.reason} />
    </SetupWindow>
  );
}
