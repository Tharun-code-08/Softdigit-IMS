import { useState } from 'react';
import { useKeepDay, type DayRef } from '@/hooks/use-attendance';
import { showActionSuccess } from '@/lib/action-feedback';
import { NO_PROBLEM, saveProblem } from '../roster/save-problem';
import { Banner, Button } from '../ui/basics';
import { CancelButton, Modal } from '../ui/dialogs';
import { TextArea } from '../ui/fields';

const HOLIDAY = {
  title: 'Keep this day as a holiday?', button: 'Keep the day', done: 'The day stays a holiday',
  body: 'Nobody worked, and it stays a paid holiday. When something arrives for this day or the roster changes, it comes back to HR.',
};
const LEAVE = {
  title: 'Keep the leave?', button: 'Keep the leave', done: 'The leave stays',
  body: 'They worked, and it still counts as leave. The time they worked stays on record. When something arrives for this day or the roster changes, it comes back to HR.',
};

/** Leaves a day as it is: a shift on a holiday on which nobody worked, or leave on which somebody did. `seen`: the day as it is on screen. */
export function KeepDayDialog({ day, seen, about, isLeave, onClose }: { day: DayRef; seen: string; about: string; isLeave: boolean; onClose: () => void }) {
  const { title, button, done, body } = isLeave ? LEAVE : HOLIDAY;
  const keep = useKeepDay();
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState(NO_PROBLEM);

  async function submit() {
    setProblem(reason.trim() ? NO_PROBLEM : { fields: { reason: 'Write why.' }, window: '' });
    if (!reason.trim()) return;
    try {
      await keep.mutateAsync({ ...day, seen, reason: reason.trim() });
      showActionSuccess({ message: done });
      onClose();
    } catch (err: unknown) {
      setProblem(saveProblem(err, ['reason']));
    }
  }

  return (
    <Modal
      title={title}
      subtitle={about}
      busy={keep.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={(
        <>
          <CancelButton busy={keep.isPending} onClick={onClose} />
          <Button type="submit" busy={keep.isPending && 'Saving'}>{button}</Button>
        </>
      )}
    >
      <p className="hr-body">{body}</p>
      <TextArea label="Reason" placeholder="Write a reason" helper="Required. It stands in the change history." value={reason} onChange={setReason} error={problem.fields.reason} />
      {problem.window && <Banner tone="danger" title={problem.window} />}
    </Modal>
  );
}
