import { useState } from 'react';
import { useKeepDay, type DayRef } from '@/hooks/use-attendance';
import { showActionSuccess } from '@/lib/action-feedback';
import { NO_PROBLEM, saveProblem } from '../roster/save-problem';
import { Banner, Button } from '../ui/basics';
import { CancelButton, Modal } from '../ui/dialogs';
import { TextArea } from '../ui/fields';

const WORDS = {
  HOLIDAY: { title: 'Keep this day as a holiday?', body: 'Nobody worked, and it stays a paid holiday. When something arrives for this day or the roster changes, it comes back to HR.', save: 'Keep the day', done: 'The day stays a holiday' },
  LEAVE: { title: 'Keep the leave?', body: 'They worked, and the leave still counts. When something arrives for this day or its leave or roster changes, it comes back to HR.', save: 'Keep the leave', done: 'The leave stays' },
};

/** Leaves a day as it is: a holiday with a shift on which nobody worked, or leave on which they worked. `seen`: the day as it is on screen. */
export function KeepDayDialog({ what, day, seen, about, onClose }: { what: keyof typeof WORDS; day: DayRef; seen: string; about: string; onClose: () => void }) {
  const words = WORDS[what];
  const keep = useKeepDay();
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState(NO_PROBLEM);

  async function submit() {
    setProblem(reason.trim() ? NO_PROBLEM : { fields: { reason: 'Write why.' }, window: '' });
    if (!reason.trim()) return;
    try {
      await keep.mutateAsync({ ...day, seen, reason: reason.trim() });
      showActionSuccess({ message: words.done });
      onClose();
    } catch (err: unknown) {
      setProblem(saveProblem(err, ['reason']));
    }
  }

  return (
    <Modal
      title={words.title}
      subtitle={about}
      busy={keep.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={(
        <>
          <CancelButton busy={keep.isPending} onClick={onClose} />
          <Button type="submit" busy={keep.isPending && 'Saving'}>{words.save}</Button>
        </>
      )}
    >
      <p className="hr-body">{words.body}</p>
      <TextArea label="Reason" placeholder="Write a reason" helper="Required. It stands in the change history." value={reason} onChange={setReason} error={problem.fields.reason} />
      {problem.window && <Banner tone="danger" title={problem.window} />}
    </Modal>
  );
}
