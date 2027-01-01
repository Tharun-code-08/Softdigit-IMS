import { useRef, useState } from 'react';
import { HrDateField, HrReasonField } from '@/components/hr/HrFields';
import { HrFormSheet } from '@/components/hr/HrForm';
import { HrPersonField } from '@/components/hr/HrPeople';
import { HrReasonSheet } from '@/components/hr/HrReasonSheet';
import { HrSheetText } from '@/components/hr/HrSheet';
import { SelectField } from '@/components/SelectField';
import { showToast } from '@/components/Toast';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import { describeError } from '@/lib/errors';
import type { HandResult } from '@/lib/hr/attendance-types';
import { formatDay, formatMonth } from '@/lib/hr/dates';
import { DAYS_NOT_SETTLED, lockMonthRequest, lockPersonRequest, paidDayRequest, reopenMonthRequest, reopenPersonRequest, takeBackPaidRequest } from '@/lib/hr/month-requests';
import {
  firstDayOf, HALF_CHOICES, lastDayOf, lockDone, lockTitle, MONTH_WORDS, paidChangeText, paidDayAbout, paidDayProblems, reopenDone, reopenTitle, UNSETTLED_CHOICES, type HalfChoice,
} from '@/lib/hr/month-text';
import type { ClosingMonth, PaidChange, PaidDay } from '@/lib/hr/month-types';
import type { PersonRef } from '@/lib/hr/people';
import { STILL_SENDING } from '@/lib/hr/save-problem';
import { requestKeyFor, type RequestKey } from '@/lib/request-key';
import { newSaveKey } from '@/lib/save-key';

/** The windows that close days and open them again. One is under way at a time, as each of them is about a whole month. */
type Sending = { sender: HrSender; onClose: () => void };
export const THE_MONTHS = 'months';

export function HrLockMonthSheet({ month, ...sending }: Sending & { month: string }) {
  /** Only in memory: sending it twice closes the month once. */
  const [key] = useState(newSaveKey);
  const { label, follows } = MONTH_WORDS.LOCK;
  return <HrReasonSheet {...sending} title={lockTitle(month)} follows={follows} label={label} done={lockDone(month)} hasReason={false} request={() => lockMonthRequest(month, key)} sendAs={THE_MONTHS} />;
}

export function HrReopenMonthSheet({ month: openedWith, ...sending }: Sending & { month: ClosingMonth }) {
  // What somebody else changes meanwhile has to be looked at first.
  const [month] = useState(openedWith);
  const { label, follows } = MONTH_WORDS.REOPEN;
  return <HrReasonSheet {...sending} title={reopenTitle(month.month)} follows={follows} label={label} done={reopenDone(month.month)} request={(reason) => reopenMonthRequest(month, reason)} sendAs={THE_MONTHS} />;
}

export function HrTakeBackPaidSheet({ day, name, ...sending }: Sending & { day: PaidDay; name: string }) {
  const { title, label, done, follows } = MONTH_WORDS.TAKE_BACK;
  return <HrReasonSheet {...sending} title={title} about={`${name}, ${formatDay(day.date)}`} follows={[follows]} label={label} danger done={done} request={(reason) => takeBackPaidRequest(day.id, reason)} sendAs={THE_MONTHS} />;
}

type PersonValues = { person: PersonRef | null; unsettled: HandResult | ''; reason: string };
/** Somebody who leaves is paid before the month is over, so their days are closed alone. `reopens`: and opened again. */
export function HrClosePersonSheet({ reopens, sender, onClose }: Sending & { reopens: boolean }) {
  const { title, follows, label, done } = reopens ? MONTH_WORDS.REOPEN_ONE : MONTH_WORDS.CLOSE_ONE;
  const form = useHrForm<PersonValues>({ start: { person: null, unsettled: '', reason: '' }, isTakenOnce: true });
  const { person, unsettled, reason } = form.values;
  const key = useRef<RequestKey | null>(null);
  /** The person whose unsettled days the server asked about. */
  const [askedFor, setAskedFor] = useState<string | null>(null);
  const isAsked = !reopens && person !== null && askedFor === person.id;

  async function save() {
    const written = reason.trim();
    const isSaved = await form.submit({ ...(!person && { person: 'Choose one person.' }), ...(reopens && !written && { reason: 'Write why.' }) }, async () => {
      if (!person) return;
      if (reopens) {
        const sent = await sender.send<unknown>([THE_MONTHS], reopenPersonRequest(person.id, written));
        return sent ? undefined : STILL_SENDING;
      }
      const said = isAsked && unsettled ? { unsettled } : {};
      key.current = requestKeyFor(key.current, { id: person.id, ...said }, newSaveKey);
      try {
        const sent = await sender.send<unknown>([THE_MONTHS], lockPersonRequest(person.id, { key: key.current.key, ...said }));
        if (!sent) return STILL_SENDING;
      } catch (error) {
        if (describeError(error).code === DAYS_NOT_SETTLED) setAskedFor(person.id);
        throw error;
      }
    });
    if (!isSaved) return;
    showToast(done);
    onClose();
  }

  return (
    <HrFormSheet title={title} form={form} label={label} endIsNew={isAsked ? 'asked' : ''} onSave={() => void save()} onClose={onClose}>
      <HrSheetText>{follows}</HrSheetText>
      <HrPersonField label="Person" state="all" {...form.field('person')} />
      {isAsked ? <SelectField label={MONTH_WORDS.unsettled.label} placeholder="Choose" hint={MONTH_WORDS.unsettled.hint} options={UNSETTLED_CHOICES} value={unsettled} onChange={(next) => form.set({ unsettled: next as HandResult })} error={form.problem.fields.unsettled} /> : null}
      {reopens ? <HrReasonField hint="Required. It stands in the change history." {...form.field('reason')} /> : null}
    </HrFormSheet>
  );
}

type DayValues = { person: PersonRef | null; date: string; first: HalfChoice; second: HalfChoice; reason: string };
/** The server calls the person something else. */
const NAMES = { employeeId: 'person' };
/** Other halves for a day whose month is paid. The server first says what they change. */
export function HrPaidDaySheet({ month, sender, onClose }: Sending & { month: string }) {
  // Neither a key nor a version goes with it, so after a lost answer the person is asked before it is sent again.
  const form = useHrForm<DayValues>({ start: { person: null, date: firstDayOf(month), first: 'SAME', second: 'SAME', reason: '' }, isTakenOnce: false, names: NAMES });
  const [preview, setPreview] = useState<{ of: string; change: PaidChange } | null>(null);
  const { person, date, first, second, reason } = form.values;
  const asked = JSON.stringify([person?.id, date, first, second]);
  const changes = preview?.of === asked ? paidChangeText(preview.change) : null;
  const words = MONTH_WORDS.PAID_DAY;
  const day = { employeeId: person?.id ?? '', date };

  const see = () =>
    form.submit(paidDayProblems(form.values, month, false), async () => {
      const sent = await sender.send<PaidChange>([THE_MONTHS], paidDayRequest(day, { first, second }));
      if (!sent) return STILL_SENDING;
      setPreview({ of: asked, change: sent.data });
    }, { changes: false });
  async function save() {
    const isSaved = await form.submit(paidDayProblems(form.values, month, true), async () => {
      const sent = await sender.send<PaidChange>([THE_MONTHS], paidDayRequest(day, { first, second }, reason.trim()));
      if (!sent) return STILL_SENDING;
    });
    if (!isSaved) return;
    showToast(words.done);
    onClose();
  }

  return (
    <HrFormSheet title={words.title} subtitle={formatMonth(month)} form={form} label={changes ? words.save : words.see} endIsNew={changes ?? ''} onSave={() => void (changes ? save() : see())} onClose={onClose}>
      <HrSheetText>{paidDayAbout(month)}</HrSheetText>
      <HrPersonField label="Person" state="all" {...form.field('person')} />
      <HrDateField label="Day" min={firstDayOf(month)} max={lastDayOf(month)} {...form.field('date')} />
      <SelectField label="First half" options={HALF_CHOICES} value={first} onChange={(next) => form.set({ first: next as HalfChoice })} error={form.problem.fields.first} />
      <SelectField label="Second half" options={HALF_CHOICES} value={second} onChange={(next) => form.set({ second: next as HalfChoice })} error={form.problem.fields.second} />
      <HrReasonField hint="Required. It stands in the change history." {...form.field('reason')} />
      {changes ? <HrSheetText tone="info">{changes}</HrSheetText> : null}
    </HrFormSheet>
  );
}
