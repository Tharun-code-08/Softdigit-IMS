import { useRef, useState } from 'react';
import { confirmAction } from '@/components/ConfirmSheet';
import { HrChoiceField, HrMoneyField, HrReasonField, HrTextField } from '@/components/hr/HrFields';
import { HrFormSheet } from '@/components/hr/HrForm';
import { HrMonthChoice } from '@/components/hr/HrPayFields';
import { HrReasonSheet } from '@/components/hr/HrReasonSheet';
import { HrSheetText } from '@/components/hr/HrSheet';
import { SelectField } from '@/components/SelectField';
import { StaleNotice } from '@/components/StaleNotice';
import { showToast } from '@/components/Toast';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import { usePayParts } from '@/hooks/use-hr-payroll';
import { useSentTries } from '@/hooks/use-sent-tries';
import { otherFields } from '@/lib/errors';
import { amountFields, amountInput, amountKinds, amountProblems, isOfPart, maternityRequest, newAmount, partsFor, withKey, wordInput, type AmountForm } from '@/lib/hr/amount-form';
import { formatMonth } from '@/lib/hr/dates';
import { ARREARS_HELP, HOLD_TEXT, MATERNITY_HELP, MATERNITY_PAYERS, moneyName, PF_PAYERS, reasonHelp } from '@/lib/hr/input-text';
import type { MissedPf, PayInput, PfMissedPayer } from '@/lib/hr/input-types';
import { ANOTHER_ONE } from '@/lib/hr/lost-tries';
import { rupees } from '@/lib/hr/payroll-format';
import type { PersonRef } from '@/lib/hr/people';
import { takeOutRequest } from '@/lib/hr/save-in-turn';
import { STILL_SENDING } from '@/lib/hr/save-problem';
import { requestKeyFor, type RequestKey } from '@/lib/request-key';
import { newSaveKey } from '@/lib/save-key';

/** The windows about what is typed for somebody and one month. The website's payroll/month AmountDialogs and LeaveOutDialogs. */
type Props = { employee: PersonRef; month: string; sender: HrSender; onClose: () => void };
const aboutText = ({ name }: PersonRef, month: string) => `${name}, ${formatMonth(month)}`;

/** The same content again goes with the same key. For what the server takes only once for a person, whatever else is typed: an amount goes with `useSentTries`. */
function useInputKey() {
  const last = useRef<RequestKey | null>(null);
  return (input: object) => {
    last.current = requestKeyFor(last.current, input, newSaveKey);
    return withKey(input, last.current.key);
  };
}

/**
 * One earning or deduction for a month, or what is still owed from the months before it. `missedPf`: the months whose PF is missing. `run`: a
 * leaver or an extra run for which it is typed, and in which alone it counts.
 */
export function HrAmountSheet({ employee, month, missedPf: missedNow = [], run, sender, onClose }: Props & { missedPf?: readonly MissedPf[]; run?: { id: string; takes: readonly string[] } }) {
  // As the window opened: a month that was saved leaves the list, also when its answer got lost, and then the same is sent again.
  const [missedPf] = useState(missedNow);
  const [choices] = useState(() => amountKinds(run?.takes ?? null, missedPf));
  const form = useHrForm<AmountForm>({ start: newAmount(choices[0]?.value ?? 'EARNING', missedPf), isTakenOnce: true });
  const { values, problem: { fields: errors } } = form;
  const { kind, missedMonth, paidBy } = values;
  const withPart = isOfPart(kind);
  const query = usePayParts(withPart);
  const parts = partsFor(query.data ?? [], kind);
  const part = parts.find(({ id }) => id === values.componentId);
  const missed = missedPf.find((one) => one.month === missedMonth);
  // In the window: no new one opens before the list was read again (`isFresh` of useRunInputs).
  const tries = useSentTries();
  /** Another choice has other fields, so every mark goes with it. */
  const choose = (next: Partial<AmountForm>) => form.set({ ...values, ...next });

  async function save() {
    const content = amountInput(values, part, { employeeId: employee.id, month, runId: run?.id });
    const wrong = amountProblems(values, part);
    // The last try can be stored, and this one has another key.
    if (Object.keys(wrong).length === 0 && tries.hasLost && !tries.isLost(content) && !(await confirmAction(ANOTHER_ONE))) return;
    const isSaved = await form.submit(wrong, async () => {
      if (!(await tries.send(content, (key) => sender.send<unknown>([employee.id], withKey(content, key))))) return STILL_SENDING;
    });
    if (!isSaved) return;
    showToast(`${part?.name ?? moneyName({ kind, missedMonth })} added for ${employee.name}`);
    onClose();
  }

  return (
    <HrFormSheet title="Add an earning or a deduction" subtitle={aboutText(employee, month)} form={form} label="Save" onSave={() => void save()} onClose={onClose}>
      <HrChoiceField choices={choices} value={kind} onChange={(next) => choose({ kind: next })} error={errors.kind} />
      {run ? <HrSheetText>It counts in this run alone.</HrSheetText> : null}
      {withPart && query.isError ? <StaleNotice message="Could not load the list of pay parts." onRetry={() => void query.refetch()} /> : null}
      {withPart ? (
        <SelectField
          label="Part"
          placeholder="Choose a part"
          value={part?.id ?? ''}
          onChange={(componentId) => form.set({ componentId })}
          options={parts.map(({ id, name }) => ({ value: id, label: name }))}
          hint={query.data && parts.length === 0 ? 'There is none that can be used. Add one under Pay parts, with its kind.' : undefined}
          error={errors.componentId}
        />
      ) : null}
      {kind === 'PF_MISSED' ? (
        <>
          <HrMonthChoice months={missedPf.map((one) => one.month)} hint={`${missed ? `Employee ${rupees(missed.employee)}, company ${rupees(missed.company)}. ` : ''}The admin charge for that month can go up.`} {...form.field('missedMonth')} />
          <HrChoiceField<PfMissedPayer> label="Who pays the share of the employee" choices={PF_PAYERS} value={paidBy} onChange={(next) => choose({ paidBy: next })} error={errors.paidBy} />
          {paidBy === 'EMPLOYEE' ? <HrTextField label="Reference of the consent" autoCapitalize="none" autoCorrect={false} maxLength={200} {...form.field('consentReference')} /> : null}
        </>
      ) : <HrMoneyField label="Amount" hint={kind === 'ARREARS_BY_HAND' ? ARREARS_HELP : undefined} {...form.field('amount')} />}
      <HrReasonField hint={reasonHelp(kind, month, part?.kind === 'DAMAGE')} {...form.field('reason')} />
      {otherFields(errors, ['kind', ...amountFields(values)]).map((text) => <HrSheetText key={text} tone="problem">{text}</HrSheetText>)}
    </HrFormSheet>
  );
}

/** HOLD: the payslip is made as usual, and the money waits. LEAVE_OUT: nobody pays the month until another run has it. */
export function HrHoldSheet({ what, employee, month, sender, onClose }: Props & { what: 'HOLD' | 'LEAVE_OUT' }) {
  const { id: employeeId, name } = employee;
  const isHold = what === 'HOLD';
  const form = useHrForm({ start: { reason: '' }, isTakenOnce: true });
  const { reason } = form.values;
  const requestOf = useInputKey();

  async function save() {
    const isSaved = await form.submit(reason.trim() ? {} : { reason: 'Write why.' }, async () => {
      const sent = await sender.send<unknown>([employeeId], requestOf(wordInput(what, { employeeId, month }, reason)));
      if (!sent) return STILL_SENDING;
    });
    if (!isSaved) return;
    showToast(isHold ? `The salary of ${name} is held` : `${name} is left out of ${formatMonth(month)}`);
    onClose();
  }
  return (
    <HrFormSheet title={isHold ? 'Hold the salary' : 'Leave out of this run'} subtitle={aboutText(employee, month)} form={form} label={isHold ? 'Hold the salary' : 'Leave out'} onSave={() => void save()} onClose={onClose}>
      <HrSheetText>{isHold ? HOLD_TEXT : `${name} gets no payslip in this run, and ${formatMonth(month)} stays unpaid until another run pays it. What is typed for the month is kept, and counts then.`}</HrSheetText>
      <HrReasonField hint={isHold ? 'Only the Owner and HR can read this.' : 'Only the Owner and HR can read it.'} {...form.field('reason')} />
    </HrFormSheet>
  );
}

/** Asks once. What was taken out stays in the change history. Somebody who was left out comes into the run again by it. */
export function HrTakeOutInputSheet({ input, employee, month, sender, onClose }: Props & { input: PayInput }) {
  const shared = { hasReason: false, request: () => takeOutRequest(input.id), sendAs: employee.id, sender, onClose };
  if (input.kind === 'LEAVE_OUT') return <HrReasonSheet title={`Take ${employee.name} into this run again?`} about={formatMonth(month)} follows={['Calculate the run again after it.']} label="Take in" done={`${employee.name} is not left out any more`} {...shared} />;
  const what = moneyName(input);
  return (
    <HrReasonSheet
      title={`Take out ${what}?`}
      about={[aboutText(employee, month), ...(input.amount === null ? [] : [rupees(input.amount)])].join(', ')}
      follows={['It does not count any more then. The change history keeps it.']}
      label="Take out"
      danger
      done={`${what} taken out`}
      {...shared}
    />
  );
}

/** Who pays while somebody is on maternity leave. `version`: of the person, as it was shown. */
export function HrMaternitySheet({ paidBy, version, employee, month, sender, onClose }: Props & { paidBy: 'COMPANY' | 'ESI'; version: number }) {
  const label = MATERNITY_PAYERS.find(({ value }) => value === paidBy)?.label ?? '';
  return <HrReasonSheet title={`${label}?`} about={aboutText(employee, month)} follows={[MATERNITY_HELP]} label={label} done={`Saved for ${employee.name}`} hasReason={false} request={() => maternityRequest(employee.id, { version, paidBy })} sendAs={employee.id} sender={sender} onClose={onClose} />;
}
