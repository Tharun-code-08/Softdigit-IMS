import { useRef, useState } from 'react';
import { HrFacts, HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { showToast } from '@/components/Toast';
import { Button, Input } from '@/components/ui';
import type { HrAnswers } from '@/hooks/use-hr-answers';
import { answerRequest, type Answered } from '@/lib/hr/answer-request';
import { answerDone, answerWords, STILL_WAITS, stillWaits } from '@/lib/hr/answer-text';
import type { HrApproval } from '@/lib/hr/approval-line';
import { detailsOf, lineName } from '@/lib/hr/approval-text';
import { monthDayText } from '@/lib/hr/day-text';
import { NO_PROBLEM, saveProblem } from '@/lib/hr/save-problem';

const MOST_LETTERS = 500;
/** Long enough to read what the day became. */
const SHOWN_MS = 5_000;

/**
 * Yes or no to a correction, permission or a check-in, with a reason where one is needed. It keeps the line it was opened
 * with, also when the list is read again meanwhile. Leave has a window of its own: HrLeaveAnswerSheet.
 */
export function HrAnswerSheet({ line, yes, answers, onClose }: { line: HrApproval; yes: boolean; answers: HrAnswers; onClose: () => void }) {
  const [written, setWritten] = useState('');
  const [problem, setProblem] = useState(NO_PROBLEM);
  const [sending, setSending] = useState(false);
  // A second quick tap comes before `sending` is drawn. It must not unlock the window while the first one is under way.
  const isSending = useRef(false);
  const [answered, setAnswered] = useState<Answered | null>(null);
  const words = answerWords(line, yes);

  async function send() {
    if (isSending.current) return;
    const text = written.trim();
    const isMissing = !!words.field?.required && !text;
    setProblem(isMissing ? { fields: { reason: 'Write why.' }, window: '' } : NO_PROBLEM);
    if (isMissing) return;
    isSending.current = true;
    setSending(true);
    try {
      const result = await answers.send(line, answerRequest(line, yes, { written: text || undefined }));
      if (!result) return;
      if (result.problem) return setProblem({ fields: {}, window: result.problem });
      if (stillWaits(line, yes, result)) return setAnswered(result);
      showToast(answerDone(line, yes, result), 'success', SHOWN_MS);
      onClose();
    } catch (error) {
      const { fields, window } = saveProblem(error, ['reason', 'comment']);
      setProblem({ fields: { reason: fields.reason ?? fields.comment ?? '' }, window });
    } finally {
      isSending.current = false;
      setSending(false);
    }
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
      {words.warning ? <HrSheetText tone="warning">{words.warning}</HrSheetText> : null}
      {words.field ? (
        <Input
          label={words.field.label}
          hint={words.field.hint}
          value={written}
          onChangeText={setWritten}
          error={problem.fields.reason}
          maxLength={MOST_LETTERS}
          multiline
        />
      ) : null}
      {problem.window ? <HrSheetText tone="problem">{problem.window}</HrSheetText> : null}
    </HrSheet>
  );
}
