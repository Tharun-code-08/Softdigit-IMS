import { useMemo, useState } from 'react';
import { HrReasonField } from '@/components/hr/HrFields';
import { HrItem } from '@/components/hr/HrParts';
import { HrFacts, HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import type { HrAnswers } from '@/hooks/use-hr-answers';
import { useHrWindow } from '@/hooks/use-hr-window';
import { STILL_WAITS } from '@/lib/hr/answer-text';
import { lineKey, type HrApproval } from '@/lib/hr/approval-line';
import { detailsOf, lineName } from '@/lib/hr/approval-text';
import { monthDayText } from '@/lib/hr/day-text';
import { manyOutcome, manyWords } from '@/lib/hr/many-text';
import { manyRequest, type LineAnswered } from '@/lib/hr/together';

/**
 * Yes or no to many lines of one kind, each with what it is about. What was refused, and what still waits for HR afterwards,
 * stays on screen line by line.
 */
export function HrManyAnswerSheet({ lines, yes, answers, onDone, onClose }: { lines: readonly HrApproval[]; yes: boolean; answers: HrAnswers; /** An answer came: the lines are no longer chosen. */ onDone: () => void; onClose: () => void }) {
  const [written, setWritten] = useState('');
  const { problem, sending, submit } = useHrWindow(['reason', 'comment']);
  const [answered, setAnswered] = useState<LineAnswered[] | null>(null);
  const words = manyWords(lines, yes);
  // Drawn once: there can be two hundred of them, and each letter of the reason draws the window again.
  const about = useMemo(() => lines.map((line, index) => (
    <HrItem key={lineKey(line)} first={index === 0}>
      <HrFacts heading lines={[lineName(line), ...detailsOf(line)]} />
    </HrItem>
  )), [lines]);

  function send() {
    const text = written.trim();
    return submit(words.field?.required && !text ? { reason: 'Write why.' } : {}, async () => {
      const result = await answers.sendMany(lines, manyRequest(lines, yes, text || undefined));
      if (!result) return;
      onDone();
      const { title, refused, open } = manyOutcome(result, yes);
      if (refused.length > 0 || open.length > 0) return setAnswered(result);
      showToast(title);
      onClose();
    });
  }

  if (answered) {
    const { title, notDone, refused, open } = manyOutcome(answered, yes);
    return (
      <HrSheet title={title} onClose={onClose} footer={<Button label="Done" size="sm" onPress={onClose} />}>
        {refused.length > 0 ? <HrSheetText tone="warning">{`${notDone}. The list says why.`}</HrSheetText> : null}
        {refused.map(({ line, problem: why }, index) => (
          <HrItem key={lineKey(line)} first={index === 0}>
            <HrFacts heading lines={[lineName(line)]} />
            <HrSheetText tone="problem">{why ?? ''}</HrSheetText>
          </HrItem>
        ))}
        {open.length > 0 ? <HrSheetText tone="warning">{open.length === 1 ? STILL_WAITS : `Days that still wait for HR: ${open.length}. The times are entered, but they do not settle the day. The day itself says why.`}</HrSheetText> : null}
        {open.map(({ line, before, after }, index) => (
          <HrItem key={lineKey(line)} first={index === 0}>
            <HrFacts heading lines={[lineName(line), ...(before ? [`Before: ${monthDayText(before)}`] : []), ...(after ? [`Now: ${monthDayText(after)}`] : [])]} />
          </HrItem>
        ))}
      </HrSheet>
    );
  }

  return (
    <HrSheet
      title={words.title}
      busy={sending}
      problem={problem.window}
      onClose={onClose}
      footer={
        <>
          <Button label="Go back" variant="secondary" size="sm" disabled={sending} onPress={onClose} />
          <Button label={words.label} variant={yes ? 'primary' : 'danger'} size="sm" loading={sending} disabled={lines.some(answers.isBusy)} onPress={() => void send()} />
        </>
      }
    >
      {words.follows.map((text) => <HrSheetText key={text}>{text}</HrSheetText>)}
      {words.warning ? <HrSheetText tone="warning">{words.warning}</HrSheetText> : null}
      {words.field ? <HrReasonField label={words.field.label} hint={words.field.hint} value={written} onChange={setWritten} error={problem.fields.reason ?? problem.fields.comment} /> : null}
      {/* Below the question, so that nobody has to scroll past them to answer. */}
      {about}
    </HrSheet>
  );
}
