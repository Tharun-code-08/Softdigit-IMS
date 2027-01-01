import { useState } from 'react';
import { ActivityIndicator } from 'react-native';
import { ErrorState } from '@/components/ErrorState';
import { HrReasonField } from '@/components/hr/HrFields';
import { HrFacts, HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import type { HrAnswers } from '@/hooks/use-hr-answers';
import { useHrLeaveRequest } from '@/hooks/use-hr-day';
import { useHrLeaveOn } from '@/hooks/use-hr-setup';
import { useHrWindow } from '@/hooks/use-hr-window';
import { getApiErrorMessage } from '@/lib/api-error';
import { answerRequest } from '@/lib/hr/answer-request';
import { LEAVE_FIELD, leaveFacts, leaveFollows } from '@/lib/hr/answer-text';
import { periodText, STATUS_WORD } from '@/lib/hr/leave-text';
import { colors } from '@/theme';

/**
 * Yes or no to one request for leave. The window reads the request again, and sends back the days that it shows. When they
 * are other ones by then the server decides nothing, and the window shows the new ones.
 */
export function HrLeaveAnswerSheet({ id, name, yes, answers, onClose }: { id: string; name: string; yes: boolean; answers: HrAnswers; onClose: () => void }) {
  const query = useHrLeaveRequest(id);
  const { yearStart = 1 } = useHrLeaveOn().data ?? {};
  const [written, setWritten] = useState('');
  const { problem, sending, submit } = useHrWindow(['comment']);
  const line = { kind: 'LEAVE' as const, id, punchId: null, permission: null };
  const leave = query.data;
  const isOver = !!leave && leave.status !== 'WAITING';
  // Nobody says yes before they see what it takes.
  const seen = leave?.count ? { days: leave.count.days, unpaidDays: leave.count.unpaidDays } : undefined;
  const isReady = !!leave && !isOver && (!yes || !!seen);
  const field = yes ? LEAVE_FIELD.yes : LEAVE_FIELD.no;

  async function send() {
    if (!isReady) return;
    const comment = written.trim();
    await submit(field.required && !comment ? { comment: 'Write why.' } : {}, async () => {
      const result = await answers.send(line, answerRequest(line, yes, { written: comment || undefined, seen }));
      if (!result) return;
      if (result.problem) return result.problem;
      showToast(yes ? 'Leave approved' : 'Leave rejected');
      onClose();
    });
  }

  return (
    <HrSheet
      title={yes ? 'Approve this leave?' : 'Reject this leave?'}
      subtitle={leave ? `${name}, ${periodText(leave)}` : name}
      busy={sending}
      endIsNew={problem.window || problem.fields.comment}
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
      {isOver ? null : <HrReasonField label={field.label} hint={field.hint} value={written} onChange={setWritten} error={problem.fields.comment} />}
      {problem.window && !isOver ? <HrSheetText tone="problem">{problem.window}</HrSheetText> : null}
    </HrSheet>
  );
}
