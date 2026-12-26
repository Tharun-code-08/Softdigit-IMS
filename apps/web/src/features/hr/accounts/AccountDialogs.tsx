import { useRef, useState } from 'react';
import { useEnterAccount, useTakeBackAccount, type AccountLine, type AccountWay, type BankAccounts } from '@/hooks/use-bank-accounts';
import { formatDate } from '../data/dates';
import { unfinishedInputs } from '../employees/typed-inputs';
import { companyToday } from '../payroll/payroll-format';
import { SetupWindow, useSetupForm } from '../payroll/setup/setup-window';
import { CHANGE_WORDS } from '../payroll/change-words';
import { WaitsNote } from '../payroll/waits-note';
import { Checkbox, TextField } from '../ui/fields';
import { accountText, isNone, waitingOf, WORDS } from './account-text';

type WindowProps = { employeeId: string; name: string; accounts: BankAccounts; onClose: () => void };

const FIELDS = { BANK: ['holder', 'account', 'ifsc'], UPI: ['upi'] } as const;
/** What is said beside a field that was left empty. */
const EMPTY = {
  holder: 'Type the name on the account.',
  account: 'Type the full account number.',
  ifsc: 'An IFSC code has 11 characters, such as HDFC0000123.',
  upi: 'A UPI ID looks like name@bank.',
};

/** Enters a bank account or a UPI ID from a day on, or says that there is none from then on. */
export function AccountDialog({ employeeId, name, accounts: openedWith, way, onClose }: WindowProps & { way: AccountWay }) {
  const form = useSetupForm(useEnterAccount(employeeId), onClose);
  // As it was when the window opened: a refusal loads the accounts again behind it.
  const [{ version, yes, lines, waits, changes }] = useState(openedWith);
  const canOnlyEnd = yes === 'MISSING';
  const [from, setFrom] = useState(companyToday);
  const [ends, setEnds] = useState(canOnlyEnd);
  const [typed, setTyped] = useState({ holder: '', account: '', ifsc: '', upi: '' });
  const dayBox = useRef<HTMLDivElement>(null);
  const { title, enter, one, none, saved } = WORDS[way];
  const ofWay = lines.filter((line) => line.way === way && line.state !== 'PAST');
  const isEntered = ofWay.some((line) => !isNone(line));
  // "None" also takes back what waits.
  const hasOne = isEntered || waitingOf(way, changes).length > 0;

  // Where there is none on that day, "none" only takes something back, and that needs no yes.
  const holds = ofWay.find((line) => !line.from || line.from <= from);
  const needsYes = !ends || (!!holds && !isNone(holds));

  function doneText({ version: newVersion, changes: now, takenBack }: BankAccounts): string {
    // Also one that this page did not know of.
    if (takenBack) return CHANGE_WORDS.takenBack;
    if (waitingOf(way, now).length > 0) return CHANGE_WORDS.sent;
    return newVersion !== version ? `${ends ? none : saved} from ${formatDate(from)}` : `Nothing was changed. The same is saved for ${formatDate(from)} already.`;
  }

  function submit() {
    const fields = ends ? [] : FIELDS[way];
    const empty = fields.filter((field) => !typed[field].trim()).map((field) => [field, EMPTY[field]]);
    return form.submit(
      { way, from, version, ...Object.fromEntries(FIELDS[way].map((field) => [field, ends ? null : typed[field].trim()])) },
      {
        done: doneText,
        fields: ['from', ...fields],
        wrong: { ...(!from && { from: 'Choose a day.' }), ...Object.fromEntries(empty), ...unfinishedInputs(dayBox.current) },
      },
    );
  }

  function dayHelp() {
    // Both are sorted newest first.
    const before = ofWay.find((line) => !line.from || line.from < from);
    const next = ofWay.filter((line) => from && line.from && line.from > from).at(-1);
    const isReplaced = ofWay.some((line) => line.state === 'COMING' && line.from === from);
    return [
      isReplaced ? 'This takes the place of what is entered for that day.' : 'Today, or a later day within a year.',
      !isReplaced && before && !isNone(before) && `The ${one} before stays in use until then.`,
      next && `What starts on ${formatDate(next.from!)} stays.`,
    ].filter(Boolean).join(' ');
  }
  const field = (key: keyof typeof typed) => ({ value: typed[key], onChange: (value: string) => setTyped({ ...typed, [key]: value }), error: form.problem.fields[key], autoComplete: 'off' });
  return (
    <SetupWindow title={canOnlyEnd ? `${none} from a day` : enter} subtitle={name} form={form} onClose={onClose} onSubmit={() => void submit()}>
      {waits && needsYes && <WaitsNote what="account" />}
      <div ref={dayBox}><TextField label="From" name="from" type="date" helper={dayHelp()} value={from} onChange={setFrom} error={form.problem.fields.from} /></div>
      {hasOne && !canOnlyEnd && <Checkbox showLabel label={`${none} from this day`} checked={ends} onChange={setEnds} />}
      {!ends && way === 'BANK' && (
        <>
          <TextField label="Account holder" placeholder="Name on the account" maxLength={150} {...field('holder')} />
          <TextField label="Account number" inputMode="numeric" placeholder="Enter account number" {...field('account')} />
          <TextField label="IFSC code" placeholder="HDFC0000123" {...field('ifsc')} onChange={(value) => setTyped({ ...typed, ifsc: value.toUpperCase() })} />
        </>
      )}
      {!ends && way === 'UPI' && <TextField label={title} placeholder="name@bank" {...field('upi')} />}
    </SetupWindow>
  );
}

export function TakeBackAccountDialog({ employeeId, name, accounts: openedWith, line, onClose }: WindowProps & { line: AccountLine }) {
  const form = useSetupForm(useTakeBackAccount(employeeId), onClose);
  const [{ version }] = useState(openedWith);
  return (
    <SetupWindow
      title={`Take back what starts on ${formatDate(line.from!)}?`}
      subtitle={name}
      form={form}
      save="Take it back"
      saving="Taking it back"
      danger
      onClose={onClose}
      onSubmit={() => void form.submit({ id: line.id, version }, { done: 'Taken back' })}
    >
      <p className="hr-body wrap-anywhere">{accountText(line)}</p>
      <p className="hr-body">It does not start. What counts until then goes on.</p>
    </SetupWindow>
  );
}
