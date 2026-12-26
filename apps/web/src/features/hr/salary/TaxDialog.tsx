import { useState } from 'react';
import { useSetTax, type HalfYearTax } from '@/hooks/use-employee-pay';
import { formatMonth } from '../data/dates';
import { rupees } from '../payroll/payroll-format';
import { SetupWindow, useSetupForm } from '../payroll/setup/setup-window';
import { Note } from '../ui/basics';
import { SelectField, TextArea, type Option } from '../ui/fields';
import { halfYearText } from './salary-text';
import type { TaxOpen } from './TaxCard';

const WHEN_DUE = 'due';

/** Each amount of the place once, by the lowest band that has it. */
function amountOptions(amounts: HalfYearTax['amounts']): Option[] {
  const options = amounts.filter(({ amount }, at) => amounts.findIndex((one) => one.amount === amount) === at).map(({ upTo, amount }) => (
    { value: String(amount), label: `${upTo === null ? 'More than that' : `Up to ${rupees(upTo)} in half a year`}: ${rupees(amount)}` }));
  return amounts.some(({ amount }) => amount === 0) ? options : [{ value: '0', label: `Nothing: ${rupees(0)}` }, ...options];
}

type TaxDialogProps = { employeeId: string; name: string; version: number; halfYears: HalfYearTax[]; open: TaxOpen; month: string; onClose: () => void };

/** Chooses the professional tax of a person for a half-year, or a later month for it. */
export function TaxDialog({ employeeId, name, version: openedWith, halfYears, open, month, onClose }: TaxDialogProps) {
  const form = useSetupForm(useSetTax(employeeId), onClose);
  // As it was when the window opened: a refusal loads the page again behind it.
  const [{ version, of }] = useState(() => ({ version: openedWith, of: halfYears.find(({ halfYear }) => halfYear === open.halfYear)! }));
  const { halfYear, takenWith, laterMonths, amounts, amount: before, proposal, chosen, notBefore: movedTo, why } = of;
  const choosesAmount = open.for === 'amount';
  // Moving keeps the amount that somebody chose. One that the rule gives is not sent.
  const [amount, setAmount] = useState(() => (choosesAmount ? String(before ?? proposal ?? '') : chosen ? String(before) : ''));
  const [notBefore, setNotBefore] = useState(movedTo ?? (choosesAmount ? WHEN_DUE : (laterMonths[0] ?? WHEN_DUE)));
  const [reason, setReason] = useState('');
  const isLater = notBefore !== WHEN_DUE;
  const isProposal = proposal !== null && amount === String(proposal) && !isLater;

  function submit() {
    return form.submit(
      { halfYear, amount: amount === '' ? null : Number(amount), notBefore: isLater ? notBefore : null, reason: reason.trim() || null, version, ...(month && { month }) },
      {
        done: 'Professional tax decided',
        fields: [...(choosesAmount ? ['amount'] : []), 'notBefore', 'reason'],
        wrong: { ...(choosesAmount && amount === '' && { amount: 'Choose an amount.' }), ...(!isProposal && !reason.trim() && { reason: 'Write why.' }) },
      },
    );
  }
  const { fields } = form.problem;
  return (
    <SetupWindow title={`Professional tax for ${halfYearText(halfYear)}`} subtitle={name} form={form} onClose={onClose} onSubmit={() => void submit()}>
      <p className="hr-body break-words">{why}</p>
      {choosesAmount && <SelectField label="Amount" placeholder="Choose an amount" value={amount} onChange={setAmount} options={amountOptions(amounts)} error={fields.amount} />}
      <SelectField label="Not before" value={notBefore} onChange={setNotBefore} options={[{ value: WHEN_DUE, label: `When it is due: ${formatMonth(takenWith)}` }, ...laterMonths.map((value) => ({ value, label: formatMonth(value) }))]} error={fields.notBefore} />
      {isLater && <Note icon="info">The company has to pay the place on time, also when it has not taken the tax yet.</Note>}
      <TextArea label="Reason" helper={`${proposal !== null && choosesAmount ? 'Not needed for what is proposed. ' : ''}Only the Owner and HR can read it.`} maxLength={500} value={reason} onChange={setReason} error={fields.reason} />
    </SetupWindow>
  );
}
