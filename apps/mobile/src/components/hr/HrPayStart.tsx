import { useState } from 'react';
import { ActivityIndicator } from 'react-native';
import { HrYesNoField } from '@/components/hr/HrFields';
import { HrFormSheet } from '@/components/hr/HrForm';
import { HrRow } from '@/components/hr/HrLinks';
import { HrOpenPoints } from '@/components/hr/HrOpenPoints';
import { HrNotUpToDate, HrSection, HrStatus, HrText } from '@/components/hr/HrParts';
import { HrMonthChoice } from '@/components/hr/HrPayFields';
import { HrSheetText } from '@/components/hr/HrSheet';
import { StaleNotice } from '@/components/StaleNotice';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import { usePayRights, usePaySetup } from '@/hooks/use-hr-payroll';
import { formatMonth } from '@/lib/hr/dates';
import { trialPath } from '@/lib/hr/hr-pages';
import {
  backRequest, backText, bringBackLabel, notBroughtText, peopleInTheWay, pointsOf, readyText, SETUP_NOTES, SETUP_WORDS, START_FORM, startedText, startQuestions, startRequest, startStands, startText, type StartForm,
} from '@/lib/hr/pay-setup-form';
import { isStarted, type OpenPoint, type PaySetup, type StartedSetup } from '@/lib/hr/pay-types';
import { NO_PROBLEM, STILL_SENDING } from '@/lib/hr/save-problem';
import { colors } from '@/theme';

type Props = {
  /** Of the company, whatever month is asked about. */
  setup: PaySetup;
  months: readonly string[];
  /** The month that somebody chose, or ''. */
  asked: string;
  onMonth: (month: string) => void;
  /** Leads to the part of the page where a point is put right. */
  onHere: (point: OpenPoint) => (() => void) | null;
  sender: HrSender;
};

/** What is still missing for a month, and the start with it. Afterwards: since when the new payroll makes the runs. The website's StartCard. */
export function HrPayStart({ setup, months, asked, onMonth, onHere, sender }: Props) {
  const { isOwner, changes } = usePayRights();
  const query = usePaySetup(asked);
  /** What a window was opened with. It stays when the list behind it changes. */
  const [starting, setStarting] = useState<PaySetup | null>(null);
  const [takingBack, setTakingBack] = useState<StartedSetup | null>(null);
  const { firstMonth } = setup;
  const shown = query.data ?? null;
  const stands = shown && startStands(shown);

  return (
    <>
      <HrSection title="New payroll">
        {stands === 'MISSING' ? <HrStatus status="setup-missing" /> : stands && stands !== 'TOLD_LESS' ? <HrStatus status="setup-done" /> : null}
        {firstMonth ? <HrText tone="strong">{startedText(firstMonth)}</HrText> : <HrMonthChoice label="First month" value={asked || setup.month} months={months} onChange={onMonth} hint={SETUP_WORDS.monthHint} />}
        <HrNotUpToDate query={query} />
        {shown === null ? (query.isError ? <StaleNotice message="Could not load what is missing." onRetry={() => void query.refetch()} /> : query.isPending ? <ActivityIndicator color={colors.primary} /> : null) : null}
        {shown && stands === 'MISSING' ? (
          <>
            <HrText>{`Still missing for ${formatMonth(shown.month)}:`}</HrText>
            <HrOpenPoints points={shown.missing} onHere={onHere} />
          </>
        ) : null}
        {stands === 'TOLD_LESS' ? <HrText>{SETUP_WORDS.untold}</HrText> : null}
        {shown && stands === 'READY' ? <HrText>{readyText(shown.month)}</HrText> : null}
        {shown && stands === 'READY' && isOwner && changes ? <Button label="Start the new payroll" disabled={sender.busy || query.isFetching} onPress={() => setStarting(shown)} /> : null}
        {shown && isStarted(shown) && isOwner && changes ? <Button label="Take the start back" variant="secondary" size="sm" fullWidth={false} disabled={sender.busy || query.isFetching} onPress={() => setTakingBack(shown)} /> : null}
        {!isOwner && !firstMonth ? <HrText tone="muted">{SETUP_WORDS.onlyOwner}</HrText> : null}
        {changes && !firstMonth ? <HrRow title="Try a month first" text={`Beside the present run. ${SETUP_WORDS.trial}`} to={trialPath(asked || undefined)} /> : null}
      </HrSection>
      {starting ? <StartSheet setup={starting} now={setup} sender={sender} onClose={() => setStarting(null)} /> : null}
      {takingBack ? <TakeBackSheet setup={takingBack} now={setup} sender={sender} onClose={() => setTakingBack(null)} /> : null}
    </>
  );
}

/** `setup`: what the window was opened with. `now`: as the page has it by now. */
type SheetProps<Setup> = { setup: Setup; now: PaySetup; sender: HrSender; onClose: () => void };

/** Starts the new payroll with one month. The server says what still stops it, and each time the whole list. */
function StartSheet({ setup, now, sender, onClose }: SheetProps<PaySetup>) {
  const { month } = setup;
  const form = useHrForm<StartForm>({ start: START_FORM, isTakenOnce: true });
  const [open, setOpen] = useState<readonly OpenPoint[]>([]);
  /** A question that was asked stays: the server no longer lists what was agreed to. */
  const [asked, setAsked] = useState<readonly string[]>([]);
  // By the own press whose answer was lost, or by another Owner.
  const started = form.sending ? null : now.firstMonth;
  const isOver = started !== null || form.changed !== null;

  async function save() {
    setOpen([]);
    const isSaved = await form.submit({}, async () => {
      try {
        const sent = await sender.send<PaySetup>(['setup'], startRequest(setup, form.values));
        if (!sent) return STILL_SENDING;
      } catch (error) {
        const points = pointsOf(error);
        setOpen(points);
        setAsked((before) => [...new Set([...before, ...points.map(({ code }) => code)])]);
        throw error;
      }
    });
    if (!isSaved) return;
    showToast(`The new payroll starts in ${formatMonth(month)}`);
    onClose();
  }

  return (
    <HrFormSheet
      title={`Start the new payroll in ${formatMonth(month)}`}
      form={started !== null ? { ...form, problem: NO_PROBLEM, changed: null, close: async (close) => close() } : form}
      label="Start"
      disabled={isOver || sender.busy}
      endIsNew={started ?? ''}
      onSave={() => void save()}
      onClose={onClose}
    >
      <HrSheetText>{startText(month)}</HrSheetText>
      {started !== null ? <HrSheetText tone="info">{SETUP_NOTES.started(started)}</HrSheetText> : (
        <>
          {open.length > 0 ? <HrOpenPoints points={open} disabled={form.sending} onLeave={onClose} /> : null}
          {startQuestions(month).filter(({ code }) => asked.includes(code)).map(({ field, label }) => <HrYesNoField key={field} label={label} disabled={form.sending} {...form.field(field)} />)}
        </>
      )}
    </HrFormSheet>
  );
}

/** Goes back to the older payroll. What the start did to the pay of people comes back, unless the Owner says no. */
function TakeBackSheet({ setup, now, sender, onClose }: SheetProps<StartedSetup>) {
  const { firstMonth, endedPeople } = setup;
  const form = useHrForm({ start: { bringBack: true }, isTakenOnce: true });
  const { bringBack } = form.values;
  const [inTheWay, setInTheWay] = useState<readonly OpenPoint[]>([]);
  const isBack = !form.sending && now.firstMonth === null;
  const without = notBroughtText(endedPeople, bringBack);

  async function save() {
    setInTheWay([]);
    const isSaved = await form.submit({}, async () => {
      try {
        const sent = await sender.send<PaySetup>(['setup'], backRequest(setup, bringBack));
        if (!sent) return STILL_SENDING;
      } catch (error) {
        setInTheWay(peopleInTheWay(error));
        throw error;
      }
    });
    if (!isSaved) return;
    showToast(SETUP_WORDS.takenBack);
    onClose();
  }

  return (
    <HrFormSheet
      title="Take the start back?"
      subtitle={`The new payroll starts in ${formatMonth(firstMonth)}.`}
      form={isBack ? { ...form, problem: NO_PROBLEM, changed: null, close: async (close) => close() } : form}
      label="Take the start back"
      danger
      disabled={isBack || form.changed !== null || sender.busy}
      endIsNew={isBack ? 'back' : ''}
      onSave={() => void save()}
      onClose={onClose}
    >
      <HrSheetText>{backText(firstMonth)}</HrSheetText>
      {isBack ? <HrSheetText tone="info">{SETUP_NOTES.isBack}</HrSheetText> : (
        <>
          <HrYesNoField label={bringBackLabel(endedPeople, firstMonth)} disabled={form.sending} {...form.field('bringBack')} />
          {without ? <HrSheetText tone="warning">{without}</HrSheetText> : null}
          {inTheWay.length > 0 ? <HrOpenPoints points={inTheWay} disabled={form.sending} onLeave={onClose} /> : null}
        </>
      )}
    </HrFormSheet>
  );
}
