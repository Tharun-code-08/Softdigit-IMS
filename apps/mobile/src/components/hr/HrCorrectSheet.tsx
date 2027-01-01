import { useState } from 'react';
import { HrReasonField, HrTimeField } from '@/components/hr/HrFields';
import { HrFacts, HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { SelectField } from '@/components/SelectField';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useHrWindow } from '@/hooks/use-hr-window';
import type { Change, Day, DayRef, HandResult, ResultLine } from '@/lib/hr/attendance-types';
import { changeOf, correctProblems, fieldsOf, RESULTS, startForm, withFirstHalf, type CorrectForm } from '@/lib/hr/correct-form';
import { correctRequest } from '@/lib/hr/day-requests';
import { leaveName, monthDayText } from '@/lib/hr/day-text';
import { NOT_DONE } from '@/lib/hr/save-problem';

type Props = {
  about: string;
  day: DayRef;
  kind: Change['kind'];
  /** The day as it is known: a half on leave has no result to choose, and the clocks start at the times of the shift. */
  known?: Pick<Day, 'leave' | 'shift'> | null;
  /** The name under which the sender knows this line or day. */
  sendAs: string;
  sender: HrSender;
  onClose: () => void;
};

const TITLE: Record<Change['kind'], string> = { TIMES: 'Enter attendance by hand', RESULT: 'Change the result' };

/**
 * Times or a result by hand for one day. The server first says what the day would be, and nothing is saved before that was on
 * screen. After a change of the times or the result it is asked again.
 */
export function HrCorrectSheet({ about, day, kind, known, sendAs, sender, onClose }: Props) {
  const leave = known?.leave;
  const [form, setForm] = useState(() => startForm(kind));
  const { problem, sending, submit } = useHrWindow(fieldsOf(form));
  const [preview, setPreview] = useState<{ of: string; line: ResultLine | undefined } | null>(null);
  const set = (patch: Partial<CorrectForm>) => setForm((now) => ({ ...now, ...patch }));

  // The day is what it is with the times or the result, not with the reason.
  const change = changeOf(form, leave);
  const asked = JSON.stringify(change);
  const shown = preview?.of === asked ? preview : null;
  const saving = shown?.line?.ok === true;

  const ask = async () => {
    const answer = await sender.send<{ results?: ResultLine[] }>([sendAs], correctRequest(day, change));
    if (answer) setPreview({ of: asked, line: answer.data.results?.[0] });
  };
  const save = async () => {
    const answer = await sender.send<{ results?: ResultLine[] }>([sendAs], correctRequest(day, change, { seen: shown?.line?.seen, reason: form.reason.trim() }));
    if (!answer) return;
    const line = answer.data.results?.[0];
    if (!line?.ok) {
      // The day can be another one by now, so it has to be looked at again.
      setPreview(null);
      return line?.problem ?? NOT_DONE;
    }
    showToast('1 day changed');
    onClose();
  };
  const press = () => void submit(correctProblems(form, { saving, leave }), saving ? save : ask, { changes: saving });

  return (
    <HrSheet
      title={TITLE[kind]}
      subtitle={about}
      busy={sending}
      endIsNew={problem.window || shown !== null}
      onClose={onClose}
      footer={
        <>
          <Button label="Go back" variant="secondary" size="sm" disabled={sending} onPress={onClose} />
          <Button label={saving ? 'Save' : 'See what changes'} size="sm" loading={sending} disabled={sender.isBusy(sendAs)} onPress={press} />
        </>
      }
    >
      {kind === 'TIMES' ? (
        <>
          <HrSheetText>Leave a time empty if it stays as it is. Breaks in the middle stay as the phone sent them, and are not worked time.</HrSheetText>
          <HrTimeField label="Check-in time" value={form.checkIn} start={known?.shift?.starts ?? '09:00'} onChange={(checkIn) => set({ checkIn })} error={problem.fields.checkIn} />
          <HrTimeField label="Check-out time" value={form.checkOut} start={known?.shift?.ends ?? '18:00'} onChange={(checkOut) => set({ checkOut })} error={problem.fields.checkOut} />
          <HrSheetText>A check-out time before the check-in is on the next day.</HrSheetText>
        </>
      ) : (
        <>
          <HrSheetText>The times stay as they are. The result does not settle a check-out time that is still open.</HrSheetText>
          {leave?.first ? (
            <HrFacts heading lines={['First half', leaveName(leave.first)]} />
          ) : (
            <SelectField label="First half" placeholder="Choose" options={RESULTS} value={form.first} onChange={(value) => setForm((now) => withFirstHalf(now, value as HandResult, leave))} error={problem.fields.first} />
          )}
          {leave?.second ? (
            <HrFacts heading lines={['Second half', leaveName(leave.second)]} />
          ) : (
            <SelectField label="Second half" placeholder="Choose" options={RESULTS} value={form.second} onChange={(value) => set({ second: value as HandResult })} error={problem.fields.second} />
          )}
        </>
      )}
      <HrReasonField hint="Required. The person can read it, and it stands in the change history." value={form.reason} onChange={(reason) => set({ reason })} error={problem.fields.reason} />
      {shown ? <WhatChanges line={shown.line} /> : null}
      {problem.window ? <HrSheetText tone="problem">{problem.window}</HrSheetText> : null}
    </HrSheet>
  );
}

function WhatChanges({ line }: { line: ResultLine | undefined }) {
  if (!line?.ok || !line.after) return <HrSheetText tone="problem">{line?.problem ?? NOT_DONE}</HrSheetText>;
  return <HrSheetText tone="info">{[`The day will be: ${monthDayText(line.after)}.`, line.before && `Now: ${monthDayText(line.before)}.`].filter(Boolean).join('\n\n')}</HrSheetText>;
}
