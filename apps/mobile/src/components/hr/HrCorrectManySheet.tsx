import { useMemo, useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { HrCorrectFields } from '@/components/hr/HrCorrectFields';
import { HrChoiceField } from '@/components/hr/HrFields';
import { HrItem } from '@/components/hr/HrParts';
import { HrFacts, HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useHrWindow } from '@/hooks/use-hr-window';
import { dayKey } from '@/lib/hr/attendance-month';
import type { Change, DayRef, ResultLine, Results } from '@/lib/hr/attendance-types';
import { changeOf, correctProblems, fieldsOf, startForm } from '@/lib/hr/correct-form';
import { aboutDays, correctManyRequest, countOk, KINDS, lineTitle, lineWords, MOST_DAYS, previewWords, savedWords, saveLabel, tooManyText } from '@/lib/hr/correct-many';
import { daysText } from '@/lib/hr/leave-text';
import { mayBeSaved, NO_PROBLEM } from '@/lib/hr/save-problem';

/** With larger text than this the window keeps its foot for the buttons, or nothing would be left for the reason above the keyboard. */
const LARGE_TEXT = 1.3;

/**
 * The same times or the same result for many days. The server first says what each day would be, and nothing is saved before
 * that was on screen. What was not changed stays on screen, each day with its reason.
 */
export function HrCorrectManySheet({ days, sender, onSaved, onClose }: {
  /** Those it was opened with, also when others are chosen on the page meanwhile. */
  days: readonly DayRef[];
  sender: HrSender;
  /** With the days that were changed. */
  onSaved: (done: DayRef[]) => void;
  onClose: () => void;
}) {
  const [form, setForm] = useState(() => startForm('RESULT'));
  const { problem, sending, submit, setRefused } = useHrWindow(fieldsOf(form));
  const [preview, setPreview] = useState<{ of: string; lines: ResultLine[] } | null>(null);
  const [saved, setSaved] = useState<ResultLine[] | null>(null);
  const isLarge = useWindowDimensions().fontScale > LARGE_TEXT;
  const keys = useMemo(() => days.map(dayKey), [days]);

  // The days are what they are with the times or the result, not with the reason.
  const change = changeOf(form);
  const asked = JSON.stringify(change);
  const shown = preview?.of === asked ? preview.lines : null;
  const saving = shown !== null && countOk(shown) > 0;
  const tooMany = days.length > MOST_DAYS;

  const ask = async () => {
    const answer = await sender.send<Results>(keys, correctManyRequest(days, change));
    if (answer) setPreview({ of: asked, lines: answer.data.results });
  };
  const save = async () => {
    const answer = await sender.send<Results>(keys, correctManyRequest(days, change, { lines: shown ?? [], reason: form.reason.trim() })).catch((error: unknown) => {
      // The days can be changed all the same. So the next press asks first what each of them is now.
      if (mayBeSaved(error)) setPreview(null);
      throw error;
    });
    if (!answer) return;
    const { results } = answer.data;
    const done = results.filter(({ ok }) => ok);
    onSaved(done.map(({ employeeId, date }) => ({ employeeId, date })));
    if (done.length < results.length) return setSaved(results);
    showToast(`${daysText(done.length)} changed`);
    onClose();
  };
  /** What was wrong was about the other fields. */
  const chooseKind = (kind: Change['kind']) => {
    setForm((now) => ({ ...now, kind }));
    setRefused((now) => ({ ...now, problem: NO_PROBLEM }));
  };
  const press = () => void submit(correctProblems(form, { saving }), saving ? save : ask, { changes: saving });

  if (saved) {
    const { title, notChanged, refused } = savedWords(saved);
    return (
      <HrSheet title={title} onClose={onClose} footer={<Button label="Done" size="sm" onPress={onClose} />}>
        <HrSheetText tone="warning">{notChanged}</HrSheetText>
        <Lines lines={refused} />
      </HrSheet>
    );
  }

  return (
    <HrSheet
      title="Change many days"
      subtitle={aboutDays(days)}
      busy={sending}
      problem={tooMany ? tooManyText : problem.window}
      onClose={onClose}
      footer={
        <>
          {/* Always in sight: the list of the days below the form can be long. */}
          {shown && !isLarge ? <View style={styles.preview}><WhatChanges lines={shown} /></View> : null}
          <Button label="Go back" variant="secondary" size="sm" disabled={sending} onPress={onClose} />
          <Button label={saveLabel(shown)} size="sm" loading={sending} disabled={tooMany || sender.busy} onPress={press} />
        </>
      }
    >
      <HrChoiceField value={form.kind} onChange={chooseKind} choices={KINDS} />
      <HrCorrectFields form={form} errors={problem.fields} onChange={setForm} />
      {shown && isLarge ? <WhatChanges lines={shown} /> : null}
      {shown ? <Lines lines={shown} /> : null}
    </HrSheet>
  );
}

function WhatChanges({ lines }: { lines: readonly ResultLine[] }) {
  const { title, rest } = previewWords(lines);
  return <HrSheetText tone={rest ? 'warning' : 'info'}>{[title, rest].filter(Boolean).join('. ')}</HrSheetText>;
}

/** What the server says about each day. Drawn once: there can be two hundred of them, and each letter of the reason draws the window again. */
function Lines({ lines }: { lines: readonly ResultLine[] }) {
  return useMemo(() => lines.map((line, index) => {
    const { facts, problem } = lineWords(line);
    return (
      <HrItem key={`${dayKey(line)} ${index}`} first={index === 0}>
        <HrFacts heading lines={[lineTitle(line), ...facts]} />
        {problem ? <HrSheetText tone="problem">{problem}</HrSheetText> : null}
      </HrItem>
    );
  }), [lines]);
}

const styles = StyleSheet.create({ preview: { width: '100%' } });
