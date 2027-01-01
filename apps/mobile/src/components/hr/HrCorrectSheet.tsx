import { useState, type ReactNode } from 'react';
import { HrCorrectFields } from '@/components/hr/HrCorrectFields';
import { HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useHrWindow } from '@/hooks/use-hr-window';
import type { Change, Day, DayRef, ResultLine } from '@/lib/hr/attendance-types';
import { changeOf, correctProblems, fieldsOf, startForm } from '@/lib/hr/correct-form';
import { correctRequest } from '@/lib/hr/day-requests';
import { monthDayText } from '@/lib/hr/day-text';
import { NOT_DONE } from '@/lib/hr/save-problem';

type Props = {
  about: string;
  /** Null: nobody is chosen yet in the fields of `who`. */
  day: DayRef | null;
  kind: Change['kind'];
  /** The day as it is known: a half on leave has no result to choose, and the clocks start at the times of the shift. */
  known?: Pick<Day, 'leave' | 'shift'> | null;
  /** The fields for the person and the day, when they are chosen in this window. */
  who?: (error: string | undefined) => ReactNode;
  /** The name under which the sender knows this line or day. */
  sendAs: string;
  sender: HrSender;
  onClose: () => void;
};

const TITLE: Record<Change['kind'], string> = { TIMES: 'Enter attendance by hand', RESULT: 'Change the result' };

/**
 * Times or a result by hand for one day. The server first says what the day would be, and nothing is saved before that was on
 * screen. After a change of the day, the times or the result it is asked again. Many days at once: HrCorrectManySheet.
 */
export function HrCorrectSheet({ about, day, kind, known, who, sendAs, sender, onClose }: Props) {
  const leave = known?.leave;
  const [form, setForm] = useState(() => startForm(kind));
  const { problem, sending, submit } = useHrWindow(fieldsOf(form));
  const [preview, setPreview] = useState<{ of: string; line: ResultLine | undefined } | null>(null);

  // The day is what it is with the times or the result, not with the reason.
  const change = changeOf(form, leave);
  const asked = JSON.stringify([day, change]);
  const shown = preview?.of === asked ? preview : null;
  const saving = shown?.line?.ok === true;

  const ask = async (of: DayRef) => {
    const answer = await sender.send<{ results?: ResultLine[] }>([sendAs], correctRequest(of, change));
    if (answer) setPreview({ of: asked, line: answer.data.results?.[0] });
  };
  const save = async (of: DayRef) => {
    const answer = await sender.send<{ results?: ResultLine[] }>([sendAs], correctRequest(of, change, { seen: shown?.line?.seen, reason: form.reason.trim() }));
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
  const press = () =>
    void submit({ ...correctProblems(form, { saving, leave }), ...(!day && { person: 'Choose a person.' }) }, async () => {
      if (day) return saving ? save(day) : ask(day);
    }, { changes: saving });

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
      {who?.(problem.fields.person)}
      <HrCorrectFields form={form} known={known} errors={problem.fields} onChange={setForm} />
      {shown ? <WhatChanges line={shown.line} /> : null}
      {problem.window ? <HrSheetText tone="problem">{problem.window}</HrSheetText> : null}
    </HrSheet>
  );
}

function WhatChanges({ line }: { line: ResultLine | undefined }) {
  if (!line?.ok || !line.after) return <HrSheetText tone="problem">{line?.problem ?? NOT_DONE}</HrSheetText>;
  return <HrSheetText tone="info">{[`The day will be: ${monthDayText(line.after)}.`, line.before && `Now: ${monthDayText(line.before)}.`].filter(Boolean).join('\n\n')}</HrSheetText>;
}
