import { useRef, useState } from 'react';
import { ActivityIndicator } from 'react-native';
import { ErrorState } from '@/components/ErrorState';
import { HrFacts, HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { showToast } from '@/components/Toast';
import { Button, Input } from '@/components/ui';
import { useHrLeaveRequest, type HrAnswers } from '@/hooks/use-hr-answers';
import { useHrLeaveOn } from '@/hooks/use-hr-setup';
import { getApiErrorMessage } from '@/lib/api-error';
import { answerRequest } from '@/lib/hr/answer-request';
import { LEAVE_FIELD, leaveFacts, leaveFollows } from '@/lib/hr/answer-text';
import type { HrApproval } from '@/lib/hr/approval-line';
import { lineName } from '@/lib/hr/approval-text';
import { periodText, STATUS_WORD } from '@/lib/hr/leave-text';
import { NO_PROBLEM, saveProblem } from '@/lib/hr/save-problem';
import { colors } from '@/theme';

const MOST_LETTERS = 500;

/**
 * Yes or no to one request for leave. The window reads the request again, and sends back the days that it shows. When they
 * are other ones by then the server decides nothing, and the window shows the new ones.
 */
export function HrLeaveAnswerSheet({ line, yes, answers, onClose }: { line: HrApproval; yes: boolean; answers: HrAnswers; onClose: () => void }) {
  const query = useHrLeaveRequest(line.id);
  const { yearStart = 1 } = useHrLeaveOn().data ?? {};
  const [written, setWritten] = useState('');
  const [problem, setProblem] = useState(NO_PROBLEM);
  const [sending, setSending] = useState(false);
  // A second quick tap comes before `sending` is drawn. It must not unlock the window while the first one is under way.
  const isSending = useRef(false);
  const leave = query.data;
  const isOver = !!leave && leave.status !== 'WAITING';
  // Nobody says yes before they see what it takes.
  const seen = leave?.count ? { days: leave.count.days, unpaidDays: leave.count.unpaidDays } : undefined;
  const isReady = !!leave && !isOver && (!yes || !!seen);
  const field = yes ? LEAVE_FIELD.yes : LEAVE_FIELD.no;

  async function send() {
    if (isSending.current) return;
    const comment = written.trim();
    const isMissing = field.required && !comment;
    setProblem(isMissing ? { fields: { comment: 'Write why.' }, window: '' } : NO_PROBLEM);
    if (isMissing || !isReady) return;
    isSending.current = true;
    setSending(true);
    try {
      const result = await answers.send(line, answerRequest(line, yes, { written: comment || undefined, seen }));
      if (!result) return;
      if (result.problem) return setProblem({ fields: {}, window: result.problem });
      showToast(yes ? 'Leave approved' : 'Leave rejected');
      onClose();
    } catch (error) {
      setProblem(saveProblem(error, ['comment']));
    } finally {
      isSending.current = false;
      setSending(false);
    }
  }

  return (
    <HrSheet
      title={yes ? 'Approve this leave?' : 'Reject this leave?'}
      subtitle={leave ? `${line.name}, ${periodText(leave)}` : lineName(line)}
      busy={sending}
      onClose={onClose}
      footer={
        <>
          <Button label="Go back" variant="secondary" size="sm" disabled={sending} onPress={onClose} />
          <Button label={yes ? 'Approve' : 'Reject'} variant={yes ? 'primary' : 'danger'} size="sm" loading={sending} disabled={!isReady || answers.isBusy(line)} onPress={() => void send()} />
        </>
      }
    >
      {!leave ? (
        query.isError ? (
          <ErrorState message={getApiErrorMessage(query.error, 'Could not load this request.')} onRetry={() => void query.refetch()} />
        ) : (
          <ActivityIndicator color={colors.primary} />
        )
      ) : isOver ? (
        <HrSheetText tone="warning">{`This request is ${STATUS_WORD[leave.status] ?? 'decided'} already.`}</HrSheetText>
      ) : (
        <>
          <HrFacts heading lines={leaveFacts(leave, yearStart)} />
          <HrSheetText>{leaveFollows(leave, yes)}</HrSheetText>
        </>
      )}
      {isOver ? null : (
        <Input
          label={field.label}
          hint={field.hint}
          value={written}
          onChangeText={setWritten}
          error={problem.fields.comment}
          maxLength={MOST_LETTERS}
          multiline
        />
      )}
      {problem.window && !isOver ? <HrSheetText tone="problem">{problem.window}</HrSheetText> : null}
    </HrSheet>
  );
}
