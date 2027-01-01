import { useRef, useState } from 'react';
import { useAddPayInput, useTakeOutPayInput, type InputPerson, type MissedPf, type MoneyKind, type PayInput } from '@/hooks/use-pay-inputs';
import { useSalaryComponents, type PfMissedPayer } from '@/hooks/use-payroll';
import { requestKeyFor, type RequestKey } from '@/lib/request-key';
import { formatMonth } from '../../data/dates';
import { LoadProblem } from '../../ui/basics';
import { ChoiceCards, SelectField, TextArea, TextField, type Choice } from '../../ui/fields';
import { rupees } from '../payroll-format';
import { SetupWindow, useSetupForm } from '../setup/setup-window';
import { AN_AMOUNT, MONEY_CHOICES, moneyName, ONLY_IN_A_RUN, WRONG_AMOUNT } from './input-text';
import { ANOTHER_ONE, useTries } from './use-tries';

type DialogProps = { employee: InputPerson['employee']; month: string; onClose: () => void };

/** What to write into the reason. */
const REASONS: Partial<Record<MoneyKind, string>> = {
  INCOME_TAX: 'The server does not work it out. Type what your accountant gives you, and write where it comes from.',
  NOTICE_PAY: 'For a notice that the company did not give. Not for a notice that was not served: that is never taken from pay.',
  GRATUITY: 'The server does not work it out. Type what your accountant gives you, and write where it comes from.',
  COURT_ORDER: 'It is taken in full, before everything but PF, ESI and tax. Write the court and the number of the order.',
};
const PAYERS: Choice<PfMissedPayer>[] = [
  { value: 'COMPANY', title: 'The company pays it' }, { value: 'EMPLOYEE', title: 'The employee pays it, with the consent of the inspector' },
];

/**
 * One earning or deduction for one month, or what is still owed from the months before it. `missedPf`: the months whose PF is missing.
 * `run`: a leaver or an extra run for which it is typed, and in which alone it counts, with the kinds that it takes.
 */
export function AmountDialog({ employee: { id: employeeId, name }, month, missedPf: missedNow = [], run, onClose }: DialogProps & { missedPf?: MissedPf[]; run?: { id: string; kinds: MoneyKind[] } }) {
  const form = useSetupForm(useAddPayInput(), onClose);
  /** As the window opened: a month that was saved leaves the list, also when its answer got lost, and then the same is sent again. */
  const [missedPf] = useState(missedNow);
  const [kind, setKind] = useState<MoneyKind>(run?.kinds[0] ?? 'EARNING');
  const choices = MONEY_CHOICES.filter(({ value }) => (run ? run.kinds.includes(value) : !ONLY_IN_A_RUN.includes(value) && (value !== 'PF_MISSED' || missedPf.length > 0)));
  const [chosen, setChosen] = useState('');
  const [typed, setAmount] = useState('');
  const [missedMonth, setMissedMonth] = useState(missedPf.length === 1 ? missedPf[0].month : '');
  const [paidBy, setPaidBy] = useState<PfMissedPayer>('COMPANY');
  const [consent, setConsent] = useState('');
  const [reason, setReason] = useState('');
  const query = useSalaryComponents();
  const isOfPart = kind === 'EARNING' || kind === 'DEDUCTION';
  const isArrears = kind === 'ARREARS_BY_HAND';
  const parts = (query.data ?? []).filter((part) => part.isActive && part.type === kind && part.kind && part.kind !== 'OLD_STATUTORY');
  // One that was chosen for the other type is gone with it.
  const part = parts.find(({ id }) => id === chosen);
  const amount = typed.trim();
  const missed = missedPf.find((one) => one.month === missedMonth);
  const isWithConsent = paidBy === 'EMPLOYEE';
  const common = { employeeId, month, reason: reason.trim() };
  const input = kind === 'PF_MISSED'
    ? { ...common, kind, missedMonth, paidBy, consentReference: isWithConsent ? consent.trim() : null }
    : { ...common, kind, ...(isOfPart && { componentId: part?.id }), amount, ...(run && { runId: run.id }) };
  const tries = useTries(input, ANOTHER_ONE, form.clear);

  function submit() {
    const wrong = {
      ...(isOfPart && !part && { componentId: 'Choose a part.' }),
      ...(kind !== 'PF_MISSED' && !AN_AMOUNT.test(amount) && { amount: WRONG_AMOUNT }),
      ...(kind === 'PF_MISSED' && !missedMonth && { missedMonth: 'Choose a month.' }),
      ...(kind === 'PF_MISSED' && isWithConsent && !consent.trim() && { consentReference: "Type the reference of the inspector's written consent. Without it the company pays this share." }),
      ...(!common.reason && { reason: 'Write why.' }),
    };
    return tries.send(wrong, (key) => form.submit({ ...input, key }, {
      done: `${part?.name ?? moneyName({ kind, component: null, missedMonth })} added for ${name}`,
      fields: [...(isOfPart ? ['componentId'] : []), ...(kind === 'PF_MISSED' ? ['missedMonth', 'paidBy', ...(isWithConsent ? ['consentReference'] : [])] : ['amount']), 'reason'],
      wrong,
    }));
  }
  const { fields } = form.problem;
  return (
    <SetupWindow title="Add an earning or a deduction" subtitle={`${name}, ${formatMonth(month)}`} form={form} isReady={!tries.isAsking} onClose={onClose} onSubmit={() => void submit()} more={tries.question(() => void submit())}>
      <ChoiceCards legend="What it is" hideLegend value={kind} onChange={setKind} choices={choices} />
      {run && <p className="hr-sub text-hr-muted">It counts in this run alone.</p>}
      {isOfPart && (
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
      {isOfPart && query.isError && <LoadProblem what="list of pay parts" error={query.error} onRetry={() => void query.refetch()} />}
      {kind === 'PF_MISSED' ? (
        <>
          <SelectField
            label="Month"
            placeholder="Choose a month"
            value={missedMonth}
            onChange={setMissedMonth}
            options={missedPf.map((one) => ({ value: one.month, label: formatMonth(one.month) }))}
            // Not in the list, which cuts long words off on a phone.
            helper={`${missed ? `Employee ${rupees(missed.employee)}, company ${rupees(missed.company)}. ` : ''}The admin charge for that month can go up.`}
            error={fields.missedMonth}
          />
          <ChoiceCards legend="Who pays the share of the employee" quietLegend value={paidBy} onChange={setPaidBy} choices={PAYERS} error={fields.paidBy} />
          {isWithConsent && <TextField label="Reference of the consent" autoComplete="off" maxLength={200} value={consent} onChange={setConsent} error={fields.consentReference} />}
        </>
      ) : (
        <TextField
          label="Amount"
          inputMode="decimal"
          autoComplete="off"
          helper={isArrears ? 'PF and ESI are taken on them as on the pay of this month. For a raise of earlier months, ask your accountant about ESI.' : undefined}
          value={typed}
          onChange={setAmount}
          error={fields.amount}
        />
      )}
      <TextArea
        label="Reason"
        helper={isArrears
          ? `For months before ${formatMonth(month)}. Say in the reason which ones.`
          : part?.kind === 'DAMAGE' ? 'Write what was damaged, and what the person said about it.' : (REASONS[kind] ?? 'Everybody who sees pay can read it.')}
        maxLength={500}
        value={reason}
        onChange={setReason}
        error={fields.reason}
      />
    </SetupWindow>
  );
}

/** The payslip is made as usual, and the money waits. */
export function HoldDialog({ employee: { id: employeeId, name }, month, onClose }: DialogProps) {
  const form = useSetupForm(useAddPayInput(), onClose);
  const sent = useRef<RequestKey | null>(null);
  const [typed, setReason] = useState('');
  const reason = typed.trim();

  function submit() {
    const input = { employeeId, month, kind: 'HOLD' as const, reason };
    sent.current = requestKeyFor(sent.current, input);
    return form.submit({ ...input, key: sent.current.key }, { done: `The salary of ${name} is held`, fields: ['reason'], wrong: reason ? {} : { reason: 'Write why.' } });
  }
  return (
    <SetupWindow title="Hold the salary" subtitle={`${name}, ${formatMonth(month)}`} form={form} save="Hold the salary" onClose={onClose} onSubmit={() => void submit()}>
      <p className="hr-body">The payslip is made as usual. The money waits until somebody releases it.</p>
      <TextArea label="Reason" helper="Only the Owner and HR can read this." maxLength={500} value={typed} onChange={setReason} error={form.problem.fields.reason} />
    </SetupWindow>
  );
}

/** Asks once. What was taken out stays in the change history. */
export function TakeOutDialog({ input, employee: { name }, month, onClose }: DialogProps & { input: PayInput }) {
  const form = useSetupForm(useTakeOutPayInput(), onClose);
  const what = moneyName(input);
  return (
    <SetupWindow
      title={`Take out ${what}?`}
      subtitle={[name, formatMonth(month), ...(input.amount === null ? [] : [rupees(input.amount)])].join(', ')}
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
