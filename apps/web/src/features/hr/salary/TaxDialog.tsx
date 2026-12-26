import { useState } from 'react';
import { useSetTax, type HalfYearTax } from '@/hooks/use-employee-pay';
import { formatMonth } from '../data/dates';
import { rupees } from '../payroll/payroll-format';
import { SetupWindow, useSetupForm } from '../payroll/setup/setup-window';
import { Note } from '../ui/basics';
import { Checkbox, SelectField, TextArea, type Option } from '../ui/fields';
import { halfYearText } from './salary-text';
import type { TaxOpen } from './TaxCard';

const WHEN_DUE = 'due';

/** Each amount of the place once, with the highest income that all its bands have. */
function amountOptions(amounts: HalfYearTax['amounts']): Option[] {
  const options = amounts.filter(({ amount }, at) => amounts[at + 1]?.amount !== amount).map(({ upTo, amount }) => {
    const below = amounts[amounts.findIndex((one) => one.amount === amount) - 1]?.upTo;
    const income = upTo !== null ? `Up to ${rupees(upTo)} in half a year` : below ? `More than ${rupees(below)} in half a year` : 'Any income';
    return { value: String(amount), label: `${income}: ${rupees(amount)}` };
  });
  return amounts.some(({ amount }) => amount === 0) ? options : [{ value: '0', label: `Nothing: ${rupees(0)}` }, ...options];
}

/** Of a half-year that only the Owner decides about: what was taken ends it, also when the place has other amounts since. */
function takenOption({ settled, taken, amounts }: HalfYearTax): Option[] {
  const amount = Number(taken ?? 0);
  return settled && amount > 0 && Number.isInteger(amount) && !amounts.some((one) => one.amount === amount) ? [{ value: String(amount), label: `What was taken: ${rupees(amount)}` }] : [];
}

type TaxDialogProps = { employeeId: string; name: string; version: number; halfYears: HalfYearTax[]; open: TaxOpen; month: string; onClose: () => void };

/** Chooses the professional tax of a person for a half-year, or a later month for it. */
export function TaxDialog({ employeeId, name, version: openedWith, halfYears, open, month, onClose }: TaxDialogProps) {
  const form = useSetupForm(useSetTax(employeeId), onClose);
  // As it was when the window opened: a refusal loads the page again behind it.
  const [{ version, of }] = useState(() => ({ version: openedWith, of: halfYears.find(({ halfYear }) => halfYear === open.halfYear)! }));
  const { halfYear, dueWith, laterMonths, amounts, amount: before, proposal, chosen, notBefore, why, settled, taken, ownTook } = of;
  // One that is over moves nothing any more.
  const movedTo = notBefore !== null && laterMonths.includes(notBefore) ? notBefore : null;
  const choosesAmount = open.for === 'amount';
  // Moving keeps the amount that somebody chose. One that the rule gives is not sent.
  const [amount, setAmount] = useState(() => (choosesAmount ? String(before ?? proposal ?? '') : chosen ? String(before) : ''));
  const [later, setLater] = useState(movedTo ?? (choosesAmount ? WHEN_DUE : (laterMonths[0] ?? WHEN_DUE)));
  const [reason, setReason] = useState('');
  const isLater = later !== WHEN_DUE;
  const [hasRead, setHasRead] = useState(false);
  // Everybody who reads pay knows the amounts of the place, and a rest is one of them less what was taken.
  const isRest = Number(ownTook ?? 0) > 0 && Number(amount) > Number(taken ?? 0);
  const isProposal = proposal !== null && amount === String(proposal) && !isLater;

  function submit() {
    return form.submit(
      { halfYear, amount: amount === '' ? null : Number(amount), notBefore: isLater ? later : null, reason: reason.trim() || null, version, ...(isRest && { confirmsRest: true }), ...(month && { month }) },
      {
        done: 'Professional tax decided',
        fields: [...(choosesAmount ? ['amount'] : []), 'notBefore', 'reason', ...(isRest ? ['confirmsRest'] : [])],
        wrong: { ...(choosesAmount && amount === '' && { amount: 'Choose an amount.' }), ...(!isProposal && !reason.trim() && { reason: 'Write why.' }), ...(isRest && !hasRead && { confirmsRest: 'Set the tick first.' }) },
      },
    );
  }
  const { fields } = form.problem;
  return (
    <SetupWindow title={`Professional tax for ${halfYearText(halfYear)}`} subtitle={name} form={form} onClose={onClose} onSubmit={() => void submit()}>
      <p className="hr-body break-words">{why}</p>
      {choosesAmount && <SelectField label="Amount" placeholder="Choose an amount" value={amount} onChange={setAmount} options={[...takenOption(of), ...amountOptions(amounts)]} error={fields.amount} />}
      <SelectField label="Not before" value={later} onChange={setLater} options={[{ value: WHEN_DUE, label: dueWith ? `When it is due: ${formatMonth(dueWith)}` : 'When it is due' }, ...laterMonths.map((value) => ({ value, label: formatMonth(value) }))]} error={fields.notBefore} />
      {isLater && <Note icon="info">The company has to pay the place on time, also when it has not taken the tax yet.</Note>}
      <TextArea label="Reason" helper={`${proposal !== null && choosesAmount ? 'Not needed for what is proposed. ' : ''}${settled ? 'Only the Owner' : 'Only the Owner and HR'} can read it.`} maxLength={500} value={reason} onChange={setReason} error={fields.reason} />
      {isRest && <Checkbox showLabel label="HR and the Accountant can work out from the rest what your own run took." checked={hasRead} onChange={setHasRead} />}
      {isRest && fields.confirmsRest && <p role="alert" className="hr-foot text-hr-danger">{fields.confirmsRest}</p>}
    </SetupWindow>
  );
}
