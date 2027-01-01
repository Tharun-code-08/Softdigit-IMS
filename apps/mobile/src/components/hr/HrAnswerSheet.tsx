import { useState } from 'react';
import { HrReasonField } from '@/components/hr/HrFields';
import { HrFacts, HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import type { HrAnswers } from '@/hooks/use-hr-answers';
import { useHrWindow } from '@/hooks/use-hr-window';
import { answerRequest, type Answered } from '@/lib/hr/answer-request';
import { answerDone, answerWords, inPlaceText, STILL_WAITS, stillWaits } from '@/lib/hr/answer-text';
import type { HrApproval } from '@/lib/hr/approval-line';
import { detailsOf, lineName } from '@/lib/hr/approval-text';
import { monthDayText } from '@/lib/hr/day-text';

/** Long enough to read what the day became. */
const SHOWN_MS = 5_000;

/**
 * Yes or no to a correction, permission or a check-in, with a reason where one is needed. It keeps the line it was opened
 * with, also when the list is read again meanwhile. Leave has a window of its own: HrLeaveAnswerSheet.
 */
export function HrAnswerSheet({ line, yes, answers, onClose }: { line: HrApproval; yes: boolean; answers: HrAnswers; onClose: () => void }) {
  const [written, setWritten] = useState('');
  // The server calls the reason of a request its comment.
  const { problem, sending, submit } = useHrWindow(['reason', 'comment']);
  const [answered, setAnswered] = useState<Answered | null>(null);
  const words = answerWords(line, yes);
  const manager = inPlaceText(line.waitingFor);
  const reasonProblem = problem.fields.reason ?? problem.fields.comment;

  function send() {
    const text = written.trim();
    return submit(words.field?.required && !text ? { reason: 'Write why.' } : {}, async () => {
      const result = await answers.send(line, answerRequest(line, yes, { written: text || undefined }));
      if (!result) return;
      if (result.problem) return result.problem;
      if (stillWaits(line, yes, result)) return setAnswered(result);
      showToast(answerDone(line, yes, result), 'success', SHOWN_MS);
      onClose();
    });
  }

  if (answered) {
    const { before, after } = answered;
    return (
      <HrSheet title={answerDone(line, yes, { after: null })} subtitle={lineName(line)} onClose={onClose} footer={<Button label="Done" size="sm" onPress={onClose} />}>
        <HrSheetText tone="warning">{STILL_WAITS}</HrSheetText>
        <HrFacts lines={[...(before ? [`Before: ${monthDayText(before)}`] : []), ...(after ? [`Now: ${monthDayText(after)}`] : [])]} />
      </HrSheet>
    );
  }

  return (
    <HrSheet
      title={words.title}
      subtitle={lineName(line)}
      busy={sending}
      endIsNew={problem.window || reasonProblem}
      onClose={onClose}
      footer={
        <>
          <Button label="Go back" variant="secondary" size="sm" disabled={sending} onPress={onClose} />
          <Button label={words.label} variant={yes ? 'primary' : 'danger'} size="sm" loading={sending} disabled={answers.isBusy(line)} onPress={() => void send()} />
        </>
      }
    >
      <HrFacts lines={detailsOf(line)} />
      <HrSheetText>{words.follows}</HrSheetText>
      {manager ? <HrSheetText>{manager}</HrSheetText> : null}
      {words.warning ? <HrSheetText tone="warning">{words.warning}</HrSheetText> : null}
      {words.field ? <HrReasonField label={words.field.label} hint={words.field.hint} value={written} onChange={setWritten} error={reasonProblem} /> : null}
      {problem.window ? <HrSheetText tone="problem">{problem.window}</HrSheetText> : null}
    </HrSheet>
  );
}
