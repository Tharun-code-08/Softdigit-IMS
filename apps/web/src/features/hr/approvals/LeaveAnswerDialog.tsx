import { useState } from 'react';
import { useLeaveAvailable } from '@/hooks/use-leave';
import { useDecideLeave, useLeaveRequest, type LeaveDetail } from '@/hooks/use-leave-requests';
import { showActionSuccess } from '@/lib/action-feedback';
import { NOT_DONE } from '../attendance/ResultLines';
import { countText, datesText, daysText, deciderText, noticeText, periodText, STATUS_WORD } from '../leave/leave-text';
import { NO_PROBLEM, saveProblem } from '../roster/save-problem';
import { Banner, Button } from '../ui/basics';
import { CancelButton, Modal } from '../ui/dialogs';
import { TextArea } from '../ui/fields';
import { Loaded } from '../ui/page';

type LeaveAnswerDialogProps = { id: string; name: string; yes: boolean; onClose: () => void };

/**
 * Yes or no to one request for leave. The window reads the request again, and sends back the days that it shows. When they are
 * other ones by then the server decides nothing, and the window shows the new ones.
 */
export function LeaveAnswerDialog({ id, name, yes, onClose }: LeaveAnswerDialogProps) {
  const query = useLeaveRequest(id);
  const decide = useDecideLeave();
  const [written, setWritten] = useState('');
  const [problem, setProblem] = useState(NO_PROBLEM);
  const leave = query.data;
  const isOver = !!leave && leave.status !== 'WAITING';
  // Nobody says yes before they see what it takes.
  const seen = leave?.count && { days: leave.count.days, unpaidDays: leave.count.unpaidDays };
  const isReady = !!leave && !isOver && (!yes || !!seen);

  async function submit() {
    const comment = written.trim();
    const isMissing = !yes && !comment;
    setProblem(isMissing ? { fields: { comment: 'Write why.' }, window: '' } : NO_PROBLEM);
    if (isMissing || !isReady) return;
    try {
      const { results: [line] } = await decide.mutateAsync({ requests: [{ id, ...(yes && seen && { seen }) }], decision: yes ? 'APPROVED' : 'REJECTED', comment: comment || undefined });
      if (!line?.ok) return setProblem({ fields: {}, window: line?.problem ?? NOT_DONE });
      showActionSuccess({ message: yes ? 'Leave approved' : 'Leave rejected' });
      onClose();
    } catch (err: unknown) {
      setProblem(saveProblem(err, ['comment']));
    }
  }

  const busy = decide.isPending;
  return (
    <Modal
      title={yes ? 'Approve this leave?' : 'Reject this leave?'}
      subtitle={[name, leave && periodText(leave)].filter(Boolean).join(', ')}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={(
        <>
          <CancelButton busy={busy} onClick={onClose} />
          <Button type="submit" look={yes ? 'primary' : 'danger'} disabled={!isReady} busy={busy && (yes ? 'Approving' : 'Rejecting')}>{yes ? 'Approve' : 'Reject'}</Button>
        </>
      )}
    >
      <Loaded query={query}>
        {(data) => (data.status === 'WAITING' ? (
          <>
            <Facts leave={data} />
            <p className="hr-body">{whatFollows(data, yes)}</p>
          </>
        ) : <Banner tone="info" title={`This request is ${STATUS_WORD[data.status]} already.`} />)}
      </Loaded>
      <TextArea
        label={yes ? 'Answer' : 'Reason'}
        placeholder={yes ? undefined : 'Write a reason'}
        helper={yes ? 'Not required. The person can read it.' : 'Required. The person can read it.'}
        maxLength={500}
        value={written}
        onChange={setWritten}
        error={problem.fields.comment}
      />
      {problem.window && !isOver && <Banner tone="danger" title={problem.window} />}
    </Modal>
  );
}

function whatFollows({ waitingFor }: LeaveDetail, yes: boolean): string {
  const manager = waitingFor?.as === 'MANAGER' ? ` You decide in place of ${deciderText(waitingFor)}, who is told.` : '';
  return `${yes ? 'Then these days count as leave, in Attendance and in the balance.' : 'Then these days stay as they are, and nothing is taken from the balance.'}${manager}`;
}

/** What somebody has to know to decide. */
function Facts({ leave }: { leave: LeaveDetail }) {
  const { yearStart = 1 } = useLeaveAvailable(true).data ?? {};
  const { type, from, count, reason, noticeUntil, away, past } = leave;
  const lines = [
    type.name,
    count && countText(count, { type: 'Balance', from, yearStart }),
    noticeUntil && noticeText(noticeUntil),
    away.length > 0 && `Also on leave in this shop: ${away.map((one) => `${one.name} (${datesText(one.dates)})`).join(', ')}.`,
    past.length > 0 && `Earlier leave: ${past.map((one) => `${one.type.shortName}, ${periodText(one)} (${one.status === 'APPROVED' ? daysText(one.days) : STATUS_WORD[one.status]})`).join('; ')}.`,
    `“${reason}”`,
  ].filter((line) => typeof line === 'string');
  return <div className="hr-sub flex flex-col gap-2 wrap-anywhere">{lines.map((text, index) => <p key={text} className={index === 0 ? 'font-semibold' : undefined}>{text}</p>)}</div>;
}
