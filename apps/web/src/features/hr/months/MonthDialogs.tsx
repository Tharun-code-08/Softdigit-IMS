import { useRef, useState, type ReactNode } from 'react';
import type { DayRef, HandResult } from '@/hooks/use-attendance';
import type { EmployeeRef } from '@/hooks/use-employees';
import { useChangePaidDay, useKeepLockedDay, useLockMonth, useLockPerson, useReopenMonth, useReopenPerson, useTakeBackPaidDay, type ClosingMonth, type PaidDay, type PayDay } from '@/hooks/use-hr-months';
import { showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorCode } from '@/lib/api-error';
import { requestKeyFor, type RequestKey } from '@/lib/request-key';
import { daysInMonth, formatDay, formatMonth } from '../data/dates';
import { PeopleField } from '../employees/PeopleField';
import { InView } from '../leave/InView';
import { NO_PROBLEM, saveProblem } from '../roster/save-problem';
import { Banner, Button } from '../ui/basics';
import { CancelButton, Modal } from '../ui/dialogs';
import { DateField, SelectField, TextArea } from '../ui/fields';
import { paidChangeText } from './month-text';

type Verb = { label: string; busy: string; danger?: boolean };
/** A window with an explanation and, unless it is left out, a reason that is required. */
function ReasonWindow({ title, subtitle, verb, hasReason = true, done, save, onClose, children }: { title: string; subtitle?: string; verb: Verb; hasReason?: boolean; done: string; save: (reason: string) => Promise<unknown>; onClose: () => void; children: ReactNode }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(NO_PROBLEM);
  async function submit() {
    const written = reason.trim();
    setProblem(hasReason && !written ? { fields: { reason: 'Write why.' }, window: '' } : NO_PROBLEM);
    if (hasReason && !written) return;
    setBusy(true);
    try {
      await save(written);
      showActionSuccess({ message: done });
      onClose();
    } catch (err: unknown) {
      setProblem(saveProblem(err, ['reason']));
      setBusy(false);
    }
  }
  return (
    <Modal
      title={title}
      subtitle={subtitle}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={busy} onClick={onClose} /><Button type="submit" look={verb.danger ? 'danger' : 'primary'} busy={busy && verb.busy}>{verb.label}</Button></>}
    >
      {children}
      {hasReason && <TextArea label="Reason" placeholder="Write a reason" helper="Required. It stands in the change history." maxLength={500} value={reason} onChange={setReason} error={problem.fields.reason} />}
      {problem.window && <Banner tone="danger" title={problem.window} />}
    </Modal>
  );
}

export function LockMonthDialog({ month, onClose }: { month: string; onClose: () => void }) {
  const lock = useLockMonth();
  const sent = useRef<RequestKey | null>(null);
  const save = () => { sent.current = requestKeyFor(sent.current, { month }); return lock.mutateAsync({ month, key: sent.current.key }); };
  return (
    <ReasonWindow title={`Close ${formatMonth(month)}?`} verb={{ label: 'Close the month', busy: 'Closing' }} hasReason={false} done={`${formatMonth(month)} is closed`} save={save} onClose={onClose}>
      <p className="hr-body">Then nothing about its days changes any more: no shifts, holidays, corrections, leave or permission.</p>
      <p className="hr-body">Where the days for the pay come from attendance, payroll takes them from the closed month. Where they are typed, type them as before.</p>
      <p className="hr-body">Until the month is paid you can open it again, with a reason.</p>
    </ReasonWindow>
  );
}

export function ReopenMonthDialog({ month: { month, version }, onClose }: { month: ClosingMonth; onClose: () => void }) {
  const reopen = useReopenMonth();
  return (
    <ReasonWindow title={`Open ${formatMonth(month)} again?`} verb={{ label: 'Open again', busy: 'Opening' }} done={`${formatMonth(month)} is open again`} save={(reason) => reopen.mutateAsync({ month, version: version ?? 1, reason })} onClose={onClose}>
      <p className="hr-body">Then its days can change again. A pay run that is a draft has to be worked out again after you close the month once more.</p>
      <p className="hr-body">Whoever has had a last pay for the month stays closed.</p>
    </ReasonWindow>
  );
}

/** Somebody who leaves is paid before the month is over, so their days are closed alone. */
export function PersonDialog({ reopens, onClose }: { reopens: boolean; onClose: () => void }) {
  const [lock, reopen] = [useLockPerson(), useReopenPerson()];
  const sent = useRef<RequestKey | null>(null);
  const [people, setPeople] = useState<EmployeeRef[]>([]);
  const [problem, setProblem] = useState('');
  /** The person whose unsettled days the server asked about, and what HR says of them. */
  const [askedFor, setAskedFor] = useState<string | null>(null);
  const [unsettled, setUnsettled] = useState<HandResult | ''>('');
  const save = async (reason: string) => {
    const [person] = people;
    const wrong = people.length === 1 ? '' : 'Choose one person.';
    setProblem(wrong);
    if (wrong) throw new Error(wrong);
    if (reopens) return reopen.mutateAsync({ employeeId: person.id, reason });
    const said = askedFor === person.id && unsettled ? { unsettled } : {};
    sent.current = requestKeyFor(sent.current, { id: person.id, ...said });
    try {
      return await lock.mutateAsync({ employeeId: person.id, key: sent.current.key, ...said });
    } catch (error) {
      if (getApiErrorCode(error) === 'DAYS_NOT_SETTLED') setAskedFor(person.id);
      throw error;
    }
  };
  return (
    <ReasonWindow
      title={reopens ? 'Open the days of one person again' : 'Close the days of one person'}
      verb={reopens ? { label: 'Open again', busy: 'Opening' } : { label: 'Close the days', busy: 'Closing' }}
      hasReason={reopens}
      done={reopens ? 'The days are open again' : 'The days are closed'}
      save={save}
      onClose={onClose}
    >
      <p className="hr-body">
        {reopens ? 'Everything that was closed for this person alone, as long as it is not paid. Such as when the last working day was a wrong one.' : 'For somebody who leaves: all open days up to the last working day. Also for somebody who was added late, whose months are closed for everybody else. A day without a check-in counts as absent, where one was needed. When nobody can say what a day was, you are asked how it counts.'}
      </p>
      <PeopleField people={people} onChange={setPeople} state="all" error={problem} />
      {!reopens && askedFor !== null && askedFor === people[0]?.id && (
        <SelectField label="How the days count that nobody settled" value={unsettled} onChange={(next) => setUnsettled(next as HandResult)} options={RESULTS.filter(({ value }) => value !== 'SAME')} placeholder="Choose" helper="For the pay of all these days. A single day can be changed later, once its month is paid." />
      )}
    </ReasonWindow>
  );
}

export function KeepLockedDialog({ day, about, onClose }: { day: DayRef; about: string; onClose: () => void }) {
  const keep = useKeepLockedDay();
  return (
    <ReasonWindow title="Keep the day as it was closed?" subtitle={about} verb={{ label: 'Keep the day', busy: 'Saving' }} done="The day stays as it was closed" save={(reason) => keep.mutateAsync({ ...day, reason })} onClose={onClose}>
      <p className="hr-body">What came since stays on record and changes nothing. When something else arrives for this day, it comes back to HR.</p>
    </ReasonWindow>
  );
}

type Half = HandResult | 'SAME';
const RESULTS: { value: Half; label: string }[] = [{ value: 'SAME', label: 'As it is now' }, { value: 'PRESENT', label: 'Present' }, { value: 'ABSENT', label: 'Absent' }, { value: 'UNPAID_LEAVE', label: 'Unpaid leave' }];

/** Other halves for a day whose month is paid. The server first says what it changes. */
export function PaidDayDialog({ month, day, onClose }: { month: string; day?: DayRef & { person: EmployeeRef }; onClose: () => void }) {
  const change = useChangePaidDay();
  const [people, setPeople] = useState<EmployeeRef[]>(day ? [day.person] : []);
  const [date, setDate] = useState(day?.date ?? `${month}-01`);
  const [first, setFirst] = useState<Half>('SAME');
  const [second, setSecond] = useState<Half>('SAME');
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState(NO_PROBLEM);
  const [preview, setPreview] = useState<{ of: string; answer: { before: PayDay; after: PayDay } } | null>(null);
  const asked = { employeeId: people[0]?.id ?? '', date, ...(first !== 'SAME' && { first }), ...(second !== 'SAME' && { second }) };
  const shown = preview?.of === JSON.stringify(asked) ? preview.answer : null;

  async function submit() {
    const isInMonth = date >= `${month}-01` && date <= `${month}-${daysInMonth(month)}`;
    const fields: Record<string, string> = { ...(people.length !== 1 && { employeeId: 'Choose one person.' }), ...(!isInMonth && { date: `Choose a day of ${formatMonth(month)}.` }), ...(first === 'SAME' && second === 'SAME' && { first: 'Choose what changes.' }), ...(shown && !reason.trim() && { reason: 'Write why.' }) };
    setProblem({ fields, window: '' });
    if (Object.keys(fields).length > 0) return;
    try {
      if (!shown) return setPreview({ of: JSON.stringify(asked), answer: await change.mutateAsync({ ...asked, preview: true }) });
      await change.mutateAsync({ ...asked, reason: reason.trim(), preview: false });
      showActionSuccess({ message: 'The paid day is changed' });
      onClose();
    } catch (err: unknown) {
      setProblem(saveProblem(err, ['employeeId', 'date', 'first', 'second', 'reason']));
    }
  }
  const busy = change.isPending;
  return (
    <Modal
      title="Change a paid day"
      subtitle={`${formatMonth(month)} is paid, so the closed day itself stays. A later payroll run pays or takes the difference where the days for the pay come from attendance. Where they are typed, put it right in the payroll.`}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={busy} onClick={onClose} /><Button type="submit" busy={busy && (shown ? 'Saving' : 'Working it out')}>{shown ? 'Change the day' : 'See what it changes'}</Button></>}
    >
      <PeopleField people={people} onChange={setPeople} state="all" error={problem.fields.employeeId} />
      <DateField label="Day" value={date} onChange={setDate} error={problem.fields.date} />
      <div className="grid grid-cols-2 gap-4">
        <SelectField label="First half" value={first} onChange={(next) => setFirst(next as Half)} options={RESULTS} error={problem.fields.first} />
        <SelectField label="Second half" value={second} onChange={(next) => setSecond(next as Half)} options={RESULTS} error={problem.fields.second} />
      </div>
      <TextArea label="Reason" helper="Required. It stands in the change history." maxLength={500} value={reason} onChange={setReason} error={problem.fields.reason} />
      {shown && <InView><Banner tone="info" title="What it changes" message={paidChangeText(shown)} /></InView>}
      {problem.window && <Banner tone="danger" title={problem.window} />}
    </Modal>
  );
}

export function TakeBackPaidDialog({ day, name, onClose }: { day: PaidDay; name: string; onClose: () => void }) {
  const takeBack = useTakeBackPaidDay();
  return (
    <ReasonWindow title="Take this change back?" subtitle={`${name}, ${formatDay(day.date)}`} verb={{ label: 'Take it back', busy: 'Taking it back', danger: true }} done="The change is taken back" save={(reason) => takeBack.mutateAsync({ id: day.id, reason })} onClose={onClose}>
      <p className="hr-body">Then the day counts as it did before this change.</p>
    </ReasonWindow>
  );
}
