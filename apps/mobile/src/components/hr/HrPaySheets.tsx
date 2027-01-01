import { useRef } from 'react';
import { HrChoiceField, HrDateField, HrMoneyField, HrReasonField, HrTextField } from '@/components/hr/HrFields';
import { HrFormSheet } from '@/components/hr/HrForm';
import { HrSheetText } from '@/components/hr/HrSheet';
import { HrWaitsNote } from '@/components/hr/HrWaitsNote';
import { SelectField } from '@/components/SelectField';
import { StaleNotice } from '@/components/StaleNotice';
import { showToast } from '@/components/Toast';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import { usePayParts } from '@/hooks/use-hr-payroll';
import { getApiErrorMessage } from '@/lib/api-error';
import { otherFields, type FieldErrors } from '@/lib/errors';
import { CHANGE_WORDS } from '@/lib/hr/change-words';
import { companyToday } from '@/lib/hr/clock';
import { dayPart } from '@/lib/hr/employee-form';
import type { StructureLine } from '@/lib/hr/employee-pay-types';
import { typedAmount } from '@/lib/hr/money-field';
import {
  EARLIER_SAVED, endedSince, endingText, endPayDone, endPayProblems, endPayRequest, FIRST_PAY_DAY, LINE_GONE, NO_PAY_TYPED, PAY_WORDS, payAsked, savedOf, sentPay, setPayDone, setPayProblems, setPayRequest, START_ENDING, WHY_ENDED,
  type EndPayForm, type PayAbout, type SentPay, type SetPayForm,
} from '@/lib/hr/pay-line-form';
import { isWaiting, type Waits } from '@/lib/hr/pay-types';
import { STILL_SENDING } from '@/lib/hr/save-problem';

type Props = {
  person: { id: string; name: string };
  /** A change by this person waits for the Owner. */
  waits: boolean;
  /** The pay lines as they are now, from the server. Pay has no version and no key, so they are looked at before something is sent again after a lost answer. */
  readLines: () => Promise<readonly StructureLine[]>;
  sender: HrSender;
  onClose: () => void;
};

/** What the server says about a field that is out of sight now, such as the last day of a mistake. `drawn`: the fields that can be marked. */
export const HrOtherProblems = ({ fields, drawn }: { fields: FieldErrors; drawn: readonly string[] }) => otherFields(fields, drawn).map((text) => <HrSheetText key={text} tone="problem">{text}</HrSheetText>);

/** Sets what one part is from a day on, in both payrolls. `about`: as the page had it when this opened. */
export function HrSetPaySheet({ person, about, waits, readLines, sender, onClose }: Props & { about: Omit<PayAbout, 'parts' | 'today'> }) {
  const { hasNew } = about;
  const parts = usePayParts();
  const form = useHrForm<SetPayForm>({ start: NO_PAY_TYPED, isTakenOnce: true, fields: ['componentId', 'from', 'amount', ...(hasNew ? ['reason'] : [])], names: { effectiveFrom: 'from' } });
  const { values, problem: { fields: errors } } = form;
  const asked = payAsked(values, { ...about, parts: parts.data, today: companyToday() });
  const what = hasNew ? 'part' : 'component';
  /** Everything that was sent from this window: any of it can be saved when no answer came. */
  const tries = useRef<SentPay[]>([]);

  async function save() {
    const answer: { text?: string } = {};
    const isSaved = await form.submit(setPayProblems(asked, values.reason, hasNew), async () => {
      const sent = sentPay(asked, values.reason, hasNew);
      const there = form.unknown ? savedOf(await readLines(), about.lines ?? [], tries.current, sent) : null;
      if (there === 'ANOTHER') return EARLIER_SAVED;
      if (there) {
        answer.text = setPayDone(there, asked, about);
        return;
      }
      tries.current.push(sent);
      const done = await sender.send<StructureLine | Waits>([person.id], setPayRequest(person.id, sent));
      if (!done) return STILL_SENDING;
      answer.text = isWaiting(done.data) ? CHANGE_WORDS.sent : setPayDone(done.data, asked, about);
    });
    if (!isSaved || !answer.text) return;
    showToast(answer.text);
    onClose();
  }

  const amount = { label: asked.label, value: asked.amount, hint: asked.hint, error: errors.amount };
  return (
    <HrFormSheet title={hasNew ? 'Set pay' : 'Set a pay line'} subtitle={person.name} form={form} label={hasNew ? 'Save' : 'Set pay line'} onSave={() => void save()} onClose={onClose}>
      {waits ? <HrWaitsNote what="amount" /> : null}
      <SelectField
        label={hasNew ? 'Part' : 'Component'}
        placeholder={parts.data || parts.isError ? `Choose a ${what}` : 'Loading…'}
        options={(parts.data ?? []).filter(({ isActive }) => isActive).map(({ id, name, type }) => ({ value: id, label: `${name} (${type === 'EARNING' ? 'earning' : 'deduction'})` }))}
        {...form.field('componentId')}
      />
      {parts.isError && !parts.data ? <StaleNotice message={getApiErrorMessage(parts.error, `Could not load the list of ${what}s.`)} onRetry={() => void parts.refetch()} /> : null}
      <HrDateField label="From" min={FIRST_PAY_DAY} hint={PAY_WORDS.fromHelp.replace('part', what)} value={asked.from} onChange={(from) => form.set({ from })} error={errors.from} />
      {asked.isPercent
        ? <HrTextField {...amount} keyboardType="decimal-pad" placeholder="0" onChange={(text) => form.set({ amount: typedAmount(text), isPercent: true })} />
        : <HrMoneyField {...amount} onChange={(text) => form.set({ amount: text, isPercent: false })} />}
      {hasNew ? <HrReasonField hint={PAY_WORDS.reasonHelp} {...form.field('reason')} /> : null}
    </HrFormSheet>
  );
}

/** Stops a pay line after a last day, or marks it as a mistake that is never paid. */
export function HrEndPaySheet({ person, line, hasNew, waits, readLines, sender, onClose }: Props & { line: StructureLine; hasNew: boolean }) {
  const form = useHrForm<EndPayForm>({ start: START_ENDING, isTakenOnce: true, fields: ['lastDay', ...(hasNew ? ['reason'] : [])] });
  const { values } = form;
  const verb = hasNew ? 'End' : 'Remove';

  async function save() {
    const answer: { text?: string } = {};
    const isSaved = await form.submit(endPayProblems(values, line, hasNew), async () => {
      const since = form.unknown ? endedSince(await readLines(), line, values) : null;
      if (since) {
        answer.text = since === 'GONE' ? LINE_GONE : endPayDone(values);
        return;
      }
      const done = await sender.send<{ endReason?: string | null } | Waits>([person.id], endPayRequest(line, values, hasNew));
      if (!done) return STILL_SENDING;
      // An older server ends the line today, whatever day is asked for, and sends no reason back.
      if (!isWaiting(done.data) && !done.data.endReason) return PAY_WORDS.notConfirmed;
      answer.text = isWaiting(done.data) ? CHANGE_WORDS.sent : endPayDone(values);
    });
    if (!isSaved || !answer.text) return;
    showToast(answer.text);
    onClose();
  }

  return (
    <HrFormSheet title={`${verb} ${line.component.name}`} subtitle={endingText(person.name, line)} form={form} label={verb} danger onSave={() => void save()} onClose={onClose}>
      {waits ? <HrWaitsNote what="amount" /> : null}
      <HrChoiceField label={hasNew ? 'How it ends' : 'Why is it removed?'} choices={WHY_ENDED} value={values.why} onChange={(why) => form.set({ why, lastDay: values.lastDay })} />
      {values.why === 'stop' ? <HrDateField label="Last day it is paid" min={dayPart(line.effectiveFrom)} max={line.effectiveTo ? dayPart(line.effectiveTo) : undefined} {...form.field('lastDay')} /> : null}
      {hasNew ? <HrReasonField hint={PAY_WORDS.reasonHelp} {...form.field('reason')} /> : null}
      <HrOtherProblems fields={form.problem.fields} drawn={['reason', ...(values.why === 'stop' ? ['lastDay'] : [])]} />
    </HrFormSheet>
  );
}
