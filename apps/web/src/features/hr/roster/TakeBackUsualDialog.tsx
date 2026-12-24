import { useState } from 'react';
import { useTakeBackUsualShift, type UsualShift } from '@/hooks/use-roster';
import { showActionSuccess } from '@/lib/action-feedback';
import { formatDate } from '../data/dates';
import { Banner } from '../ui/basics';
import { Confirm } from '../ui/dialogs';
import { usualText } from './roster-text';
import { NO_PROBLEM, saveProblem } from './save-problem';

export function TakeBackUsualDialog({ name, usual, onClose }: { name: string; usual: UsualShift; onClose: () => void }) {
  const takeBack = useTakeBackUsualShift();
  const [problem, setProblem] = useState(NO_PROBLEM);

  async function submit() {
    setProblem(NO_PROBLEM);
    try {
      await takeBack.mutateAsync(usual.id);
      showActionSuccess({ message: 'Change taken back' });
      onClose();
    } catch (err: unknown) {
      setProblem(saveProblem(err, []));
    }
  }

  return (
    <Confirm
      title="Take back this change?"
      subtitle={name}
      confirmLabel="Take back"
      busyLabel="Taking back"
      cancelLabel="Go back"
      danger
      busy={takeBack.isPending}
      onClose={onClose}
      onConfirm={() => void submit()}
    >
      <p className="hr-body">From {formatDate(usual.from)} the usual shift was to be {usualText(usual)}. Without this change it stays as it is before that day.</p>
      {problem.window && <Banner tone="danger" title={problem.window} />}
    </Confirm>
  );
}
