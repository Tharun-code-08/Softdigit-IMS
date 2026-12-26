import { useRef, useState } from 'react';
import { useChangeAdvance, useCloseOwed, usePayBack, useTakeBackPayment, type Owed, type OwedMove, type PaidBackHow } from '@/hooks/use-advances';
import { requestKeyFor, type RequestKey } from '@/lib/request-key';
import { formatMonth } from '../../data/dates';
import { Note } from '../../ui/basics';
import { Checkbox, ChoiceCards, TextArea, TextField } from '../../ui/fields';
import { AN_AMOUNT, WRONG_AMOUNT } from '../month/input-text';
import { companyToday, rupees } from '../payroll-format';
import { SetupWindow, useSetupForm } from '../setup/setup-window';
import { HOW_CHOICES, moveText, owedName, paise } from './owed-text';

type DialogProps = { owed: Owed; onClose: () => void };
const about = (owed: Owed) => `${owed.employee.name}, ${owedName(owed)}`;
const READ_BY = 'Everybody who sees pay can read it.';

/** Another cut a month, or months in which nothing is taken. `skips`: which of the two the window is about; the other one stays as it is. */
export function ChangePlanDialog({ owed: openedWith, skips, onClose }: DialogProps & { skips: boolean }) {
  // As it was when the window opened: a refusal loads the page again behind it.
  const [owed] = useState(openedWith);
  const form = useSetupForm(useChangeAdvance(owed.id), onClose);
  const [typed, setCut] = useState(owed.monthlyCut ?? '');
  const [skipped, setSkipped] = useState<readonly string[]>(owed.skipped);
  const [reason, setReason] = useState('');
  const monthlyCut = typed.trim();
  const months = [...new Set([...owed.canSkip, ...owed.skipped])].sort();
  const isSame = skips ? months.every((month) => skipped.includes(month) === owed.skipped.includes(month)) : paise(monthlyCut) === paise(owed.monthlyCut ?? 0);

  const submit = () => form.submit({ monthlyCut, skipped: months.filter((month) => skipped.includes(month)), reason: reason.trim(), version: owed.version }, {
    done: 'Plan changed',
    fields: [...(skips ? [] : ['monthlyCut']), 'reason'],
    wrong: {
      ...(!skips && !AN_AMOUNT.test(monthlyCut) && { monthlyCut: WRONG_AMOUNT }),
      ...(!skips && AN_AMOUNT.test(monthlyCut) && isSame && { monthlyCut: 'It is this amount already.' }),
      ...(!reason.trim() && { reason: 'Write why.' }),
    },
  });
  const { fields } = form.problem;
  return (
    <SetupWindow title={skips ? 'Skip a month' : 'Change the cut'} subtitle={about(owed)} form={form} isReady={!skips || !isSame} onClose={onClose} onSubmit={() => void submit()}>
      <p className="hr-body">{rupees(owed.left)} is still open.</p>
      {skips ? (
        <>
          <p className="hr-body">Nothing is taken for this advance in the months with a tick.</p>
          {months.map((month) => (
            <Checkbox key={month} showLabel label={formatMonth(month)} checked={skipped.includes(month)} onChange={(on) => setSkipped(on ? [...skipped, month] : skipped.filter((one) => one !== month))} />
          ))}
        </>
      ) : (
        <TextField label="A month" inputMode="decimal" autoComplete="off" helper="So much is planned for each month. Less is taken when the pay is too small." value={typed} onChange={setCut} error={fields.monthlyCut} />
      )}
      <TextArea label="Reason" helper={READ_BY} maxLength={500} value={reason} onChange={setReason} error={fields.reason} />
    </SetupWindow>
  );
}

/** Money that came back outside payroll. */
export function PayBackDialog({ owed: openedWith, onClose }: DialogProps) {
  const [owed] = useState(openedWith);
  const form = useSetupForm(usePayBack(owed.id), onClose);
  const sent = useRef<RequestKey | null>(null);
  const [typed, setAmount] = useState('');
  const [paidOn, setPaidOn] = useState(() => companyToday());
  const [how, setHow] = useState<PaidBackHow>('CASH');
  const [reference, setReference] = useState('');
  const amount = typed.trim();
  const needsReference = how !== 'CASH';

  function submit() {
    const payment = { amount, paidOn, how, reference: needsReference ? reference.trim() : null };
    // The same content again goes with the same key, so that a lost answer counts no money twice.
    sent.current = requestKeyFor(sent.current, payment);
    return form.submit({ ...payment, key: sent.current.key }, {
      done: `${rupees(amount)} recorded as paid back`,
      fields: ['amount', 'paidOn', 'how', ...(needsReference ? ['reference'] : [])],
      wrong: {
        ...(!AN_AMOUNT.test(amount) ? { amount: WRONG_AMOUNT } : paise(amount) > paise(owed.left) && { amount: `At most ${rupees(owed.left)} is left.` }),
        ...(!paidOn && { paidOn: 'Choose the day.' }),
        ...(needsReference && !reference.trim() && { reference: 'Type the number of the transfer or the cheque.' }),
      },
    });
  }
  const { fields } = form.problem;
  return (
    <SetupWindow title="Paid back outside payroll" subtitle={about(owed)} form={form} onClose={onClose} onSubmit={() => void submit()}>
      <p className="hr-body">{rupees(owed.left)} is still open.</p>
      <TextField label="Amount" inputMode="decimal" autoComplete="off" value={typed} onChange={setAmount} error={fields.amount} />
      <TextField label="Paid back on" type="date" max={companyToday()} value={paidOn} onChange={setPaidOn} error={fields.paidOn} />
      <ChoiceCards legend="How" quietLegend value={how} onChange={setHow} choices={HOW_CHOICES} columns={2} error={fields.how} />
      {needsReference && <TextField label="Number of the transfer or cheque" autoComplete="off" maxLength={100} value={reference} onChange={setReference} error={fields.reference} />}
      <Note icon="info">Record it only once the money is there: nothing is collected here.</Note>
    </SetupWindow>
  );
}

/** Closes a debt: the rest is given up, or it should never have been entered. */
export function CloseDialog({ owed: openedWith, as, onClose }: DialogProps & { as: 'GIVEN_UP' | 'MISTAKE' }) {
  const [owed] = useState(openedWith);
  const form = useSetupForm(useCloseOwed(owed.id), onClose);
  const sent = useRef<RequestKey | null>(null);
  const [reason, setReason] = useState('');
  const isMistake = as === 'MISTAKE';

  function submit() {
    const closing = { as, reason: reason.trim() };
    sent.current = requestKeyFor(sent.current, closing);
    return form.submit({ ...closing, key: sent.current.key }, { done: isMistake ? 'Closed as entered by mistake' : 'The rest is given up', fields: ['reason'], wrong: { ...(!closing.reason && { reason: 'Write why.' }) } });
  }
  return (
    <SetupWindow title={isMistake ? 'Entered by mistake?' : 'Give up the rest?'} subtitle={about(owed)} form={form} save={isMistake ? 'Close it' : 'Give it up'} saving="Closing" danger onClose={onClose} onSubmit={() => void submit()}>
      <p className="hr-body">{isMistake ? 'Only when the money was never given. Nothing is taken for it then.' : `${rupees(owed.left)} will not be asked for any more.`}</p>
      <TextArea label="Reason" helper={READ_BY} maxLength={500} value={reason} onChange={setReason} error={form.problem.fields.reason} />
    </SetupWindow>
  );
}

/** Takes back a payment or a closing that was entered. The amount is open again then. */
export function TakeBackMoveDialog({ owed, move, onClose }: DialogProps & { move: OwedMove }) {
  const form = useSetupForm(useTakeBackPayment(owed.id), onClose);
  const [reason, setReason] = useState('');
  const submit = () => form.submit({ paymentId: move.id!, reason: reason.trim() }, { done: 'Taken back', fields: ['reason'], wrong: { ...(!reason.trim() && { reason: 'Write why.' }) } });
  return (
    <SetupWindow title="Take it back?" subtitle={`${about(owed)}: ${moveText(move)}`} form={form} save="Take back" saving="Taking back" danger onClose={onClose} onSubmit={() => void submit()}>
      <p className="hr-body">{rupees(move.amount)} is open again then. The entry stays in the list, with your reason.</p>
      <TextArea label="Reason" helper={READ_BY} maxLength={500} value={reason} onChange={setReason} error={form.problem.fields.reason} />
    </SetupWindow>
  );
}
