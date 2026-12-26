import { useRef, useState } from 'react';
import { useAdvanceLimits, useGiveAdvance, type AdvanceLimits } from '@/hooks/use-advances';
import type { EmployeeRef } from '@/hooks/use-employees';
import { getApiErrorMessage } from '@/lib/api-error';
import { requestKeyFor, type RequestKey } from '@/lib/request-key';
import { formatMonth } from '../../data/dates';
import { EmployeePicker } from '../../employees/EmployeePicker';
import { Banner, Note } from '../../ui/basics';
import { Field, SelectField, TextArea, TextField } from '../../ui/fields';
import { AN_AMOUNT, WRONG_AMOUNT } from '../month/input-text';
import { companyToday, rupees } from '../payroll-format';
import { SetupWindow, useSetupForm } from '../setup/setup-window';
import { OwedAccountField, useOwedAccount } from './OwedAccount';
import { cutsOf, planText } from './owed-text';

/** Writes down an advance. The server says how much it may be, and checks it again. */
export function GiveAdvanceDialog({ onClose }: { onClose: () => void }) {
  const form = useSetupForm(useGiveAdvance(), onClose);
  const sent = useRef<RequestKey | null>(null);
  const [person, setPerson] = useState<EmployeeRef | null>(null);
  const [typedAmount, setAmount] = useState('');
  const [givenOn, setGivenOn] = useState(() => companyToday());
  const [typedCut, setCut] = useState('');
  const [chosenMonth, setMonth] = useState('');
  const [reason, setReason] = useState('');
  const query = useAdvanceLimits(person?.id ?? '', givenOn);
  const limits: AdvanceLimits | undefined = person && !query.isError ? query.data : undefined;
  const account = useOwedAccount({ how: null, date: givenOn, isNeeded: !!limits?.inBooks });
  const [amount, monthlyCut] = [typedAmount.trim(), typedCut.trim()];
  // Another person and another day have other months. One that is still there stays chosen.
  const firstCut = limits?.firstCuts.includes(chosenMonth) ? chosenMonth : (limits?.firstCuts[0] ?? '');
  const cuts = AN_AMOUNT.test(amount) && AN_AMOUNT.test(monthlyCut) ? cutsOf(amount, monthlyCut) : null;

  function submit() {
    const advance = { employeeId: person?.id ?? '', amount, givenOn, monthlyCut, firstCut, reason: reason.trim(), ...account.sent };
    // The same content again goes with the same key, so that a lost answer gives no second advance.
    sent.current = requestKeyFor(sent.current, advance);
    return form.submit({ ...advance, key: sent.current.key }, {
      done: `Advance written down for ${person?.name}`,
      fields: ['employeeId', 'amount', 'givenOn', 'monthlyCut', 'firstCut', 'booksAccountId', 'reason'],
      wrong: {
        ...(!person && { employeeId: 'Choose a person.' }),
        ...(!AN_AMOUNT.test(amount) && { amount: WRONG_AMOUNT }),
        ...(!givenOn && { givenOn: 'Choose the day.' }),
        ...(!AN_AMOUNT.test(monthlyCut) && { monthlyCut: WRONG_AMOUNT }),
        ...(limits && !firstCut && { firstCut: 'Choose a month.' }),
        ...account.wrong,
        ...(!advance.reason && { reason: 'Write why.' }),
      },
    });
  }
  const { fields } = form.problem;
  return (
    <SetupWindow title="Give an advance" form={form} isReady={!person || (!!limits && account.isReady)} onClose={onClose} onSubmit={() => void submit()}>
      <Field label="Person" error={fields.employeeId}>{(control) => <EmployeePicker {...control} value={person} onChange={setPerson} />}</Field>
      {person && query.isError && <Banner tone="danger" title={getApiErrorMessage(query.error, 'The limits could not be loaded. Close this window and try again.')} />}
      {limits && (
        <p className="hr-body">
          At most {rupees(limits.most)}, and {rupees(limits.mostCut)} a month.{Number(limits.open) > 0 && ` ${rupees(limits.open)} of other advances is still open.`}
        </p>
      )}
      <TextField label="Amount" inputMode="decimal" autoComplete="off" value={typedAmount} onChange={setAmount} error={fields.amount} />
      <TextField label="Given on" type="date" max={companyToday()} helper="Is it from before the new payroll? Enter the day it was given, and as the amount what is still open." value={givenOn} onChange={setGivenOn} error={fields.givenOn} />
      <TextField label="A month" inputMode="decimal" autoComplete="off" helper="So much is planned for each month. Less is taken when the pay is too small." value={typedCut} onChange={setCut} error={fields.monthlyCut} />
      {limits && <SelectField label="First cut with the pay of" placeholder="Choose a month" value={firstCut} onChange={setMonth} options={limits.firstCuts.map((month) => ({ value: month, label: formatMonth(month) }))} error={fields.firstCut} />}
      {limits && cuts !== null && firstCut && (
        <p className="hr-body" role="status">{cuts > limits.cuts ? `That needs ${cuts} cuts. At most ${limits.cuts} are possible.` : `Planned: ${planText(cuts, firstCut)}.`}</p>
      )}
      <OwedAccountField account={account} label="Paid from" error={fields.booksAccountId} />
      <TextArea label="Reason" helper="Everybody who sees pay can read it." maxLength={500} value={reason} onChange={setReason} error={fields.reason} />
      <Note icon="info">Pay the money yourself: nothing is transferred here.</Note>
    </SetupWindow>
  );
}
