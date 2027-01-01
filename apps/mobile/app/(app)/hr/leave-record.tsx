import { useRef, useState } from 'react';
import { router, type Href } from 'expo-router';
import { HrReasonField } from '@/components/hr/HrFields';
import { HrFormPage, HrFormProblem } from '@/components/hr/HrForm';
import { HrLeaveTypeField, HrPeriodFields, HrRecordAsField } from '@/components/hr/HrLeaveFields';
import { HrLeaveStarted, type LeaveStart } from '@/components/hr/HrLeaveSwitch';
import { HrItem, HrLocked, HrText } from '@/components/hr/HrParts';
import { HrPeopleField } from '@/components/hr/HrPeople';
import { HrRecorded } from '@/components/hr/HrRecorded';
import { HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import { useHrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import { useHrLeaveTypes } from '@/hooks/use-hr-setup';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { otherFields } from '@/lib/errors';
import { companyToday } from '@/lib/hr/clock';
import type { LeaveEntry } from '@/lib/hr/day-requests';
import { SEE_FIRST, WRITE_WHY } from '@/lib/hr/leave-changes';
import { doneText, MOST_PEOPLE, notSavedText, possibleOf, possibleText, recordedName, recordLabel, recordProblems, savedTitle, type TakesText } from '@/lib/hr/leave-record';
import { LEAVE_CHANGES, recordManyRequest } from '@/lib/hr/leave-requests';
import { mayBeHalf, REASON_HELP } from '@/lib/hr/leave-text';
import type { LeavePart, RecordAs, Recorded } from '@/lib/hr/leave-types';
import type { PersonRef } from '@/lib/hr/people';
import { STILL_SENDING } from '@/lib/hr/save-problem';
import { requestKeyFor, type RequestKey } from '@/lib/request-key';
import { newSaveKey } from '@/lib/save-key';

/** Leave for one person or many, which counts at once or goes to whoever decides about each of them. */
export default function HrLeaveRecordScreen() {
  return <HrLeaveStarted>{(start) => <RecordLeave start={start} />}</HrLeaveStarted>;
}

type Values = { people: PersonRef[]; typeId: string; from: string; to: string; part: LeavePart; as: RecordAs; reason: string };
function emptyForm({ from }: LeaveStart): Values {
  const today = companyToday();
  const first = from > today ? from : today;
  return { people: [], typeId: '', from: first, to: first, part: 'WHOLE', as: 'RECORDED', reason: '' };
}

/** One entry at a time is sent from here. */
const THIS = 'record-leave';
/** The server calls the people something else. */
const NAMES = { employeeIds: 'people' };

/**
 * The server first says what it takes from each, in a window with the button that saves: so nothing is saved before that was
 * on screen, and a change of the form asks anew.
 */
function RecordLeave({ start }: { start: LeaveStart }) {
  const types = useHrLeaveTypes();
  const sender = useHrSender(LEAVE_CHANGES);
  const readOnly = useReadOnlyPlan();
  const form = useHrForm<Values>({ start: emptyForm(start), isTakenOnce: true, names: NAMES });
  /** Only in memory: sending the same entry twice records it once. */
  const key = useRef<RequestKey | null>(null);
  const [answer, setAnswer] = useState<{ of: Recorded; isSaved: boolean } | null>(null);

  const { people, typeId, from, to, part, as, reason } = form.values;
  const type = types.data?.find(({ id }) => id === typeId);
  const hasHalves = mayBeHalf({ from, to }, type);
  const entry: LeaveEntry = { employeeIds: people.map(({ id }) => id), typeId, from, to, part: hasHalves ? part : 'WHOLE', as };
  const about: TakesText = { type: type?.name ?? 'Left', from, yearStart: start.yearStart, as };

  const ask = () =>
    form.submit(recordProblems({ people, typeId }), async () => {
      const sent = await sender.send<Recorded>([THIS], recordManyRequest(entry));
      if (!sent) return STILL_SENDING;
      setAnswer({ of: sent.data, isSaved: false });
    }, { changes: false });

  async function save() {
    const written = reason.trim();
    const got: { answer?: Recorded } = {};
    const isAnswered = await form.submit(written ? {} : { reason: WRITE_WHY }, async () => {
      key.current = requestKeyFor(key.current, { ...entry, reason: written }, newSaveKey);
      const sent = await sender.send<Recorded>([THIS], recordManyRequest(entry, { key: key.current.key, reason: written }));
      if (!sent) return STILL_SENDING;
      got.answer = sent.data;
    });
    if (!isAnswered || !got.answer) return;
    // Answered: the next try is a new one, although it says the same.
    key.current = null;
    if (possibleOf(got.answer) < got.answer.results.length) {
      // Of one person the window stays, with what stands in the way.
      setAnswer({ of: got.answer, isSaved: got.answer.results.length > 1 });
      return;
    }
    showToast(doneText(got.answer, as));
    form.leave(() => router.back());
  }

  /** Back to the form, which has no field for the reason: so its mark goes too. */
  function closeAnswer() {
    form.set({ reason });
    setAnswer(null);
  }

  /** What stands in the way. Once something was recorded this form is done with. */
  function openLeave(page: Href) {
    if (answer?.isSaved) return form.leave(() => router.replace(page));
    closeAnswer();
    router.push(page);
  }

  return (
    <>
      <HrFormPage form={form} label={SEE_FIRST} disabled={readOnly || !types.data} onSave={() => void ask()}>
        {readOnly ? <HrLocked>Your workspace is read-only, so no leave can be recorded.</HrLocked> : null}
        {/* Also somebody who has left: their last days may still be leave. */}
        <HrPeopleField state="all" most={MOST_PEOPLE} {...form.field('people')} />
        <HrLeaveTypeField types={types} {...form.field('typeId')} />
        <HrPeriodFields period={{ from, to, part }} hasHalves={hasHalves} min={start.from} errors={form.problem.fields} onChange={form.set} />
        <HrRecordAsField {...form.field('as')} />
      </HrFormPage>

      {answer?.isSaved ? (
        <HrSheet title={savedTitle(answer.of, as)} onClose={() => form.leave(() => router.back())} footer={<Button label="Done" size="sm" onPress={() => form.leave(() => router.back())} />}>
          <HrSheetText tone="warning">{notSavedText(answer.of, as)}</HrSheetText>
          <Lines answer={{ ...answer.of, results: answer.of.results.filter(({ ok }) => !ok) }} about={about} onOpenLeave={openLeave} />
        </HrSheet>
      ) : answer ? (
        <HrSheet
          title="What it takes"
          subtitle={type?.name}
          busy={form.sending}
          endIsNew={form.problem.window || form.problem.fields.reason}
          onClose={closeAnswer}
          footer={
            <>
              <Button label="Go back" variant="secondary" size="sm" disabled={form.sending} onPress={closeAnswer} />
              {possibleOf(answer.of) > 0 ? <Button label={recordLabel(answer.of, as)} size="sm" loading={form.sending} onPress={() => void save()} /> : null}
            </>
          }
        >
          {answer.of.results.length > 1 ? <HrSheetText tone={possibleOf(answer.of) < answer.of.results.length ? 'warning' : 'info'}>{possibleText(answer.of)}</HrSheetText> : null}
          <Lines answer={answer.of} about={about} onOpenLeave={openLeave} />
          {possibleOf(answer.of) > 0 ? <HrReasonField hint={REASON_HELP} {...form.field('reason')} /> : null}
          {/* This window has no other field to mark. */}
          {otherFields(form.problem.fields, ['reason']).map((text) => <HrSheetText key={text} tone="problem">{text}</HrSheetText>)}
          <HrFormProblem form={form} />
        </HrSheet>
      ) : null}
    </>
  );
}

/** What it takes from each, or why it is not possible. */
function Lines({ answer: { results }, about, onOpenLeave }: { answer: Recorded; about: TakesText; onOpenLeave: (page: Href) => void }) {
  return results.map((line, index) => (
    <HrItem key={line.employeeId} first={index === 0}>
      <HrText tone="strong">{recordedName(line)}</HrText>
      <HrRecorded line={line} about={about} isOfMany={results.length > 1} onOpenLeave={onOpenLeave} />
    </HrItem>
  ));
}
