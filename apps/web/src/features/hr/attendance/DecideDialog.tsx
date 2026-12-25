import { useState } from 'react';
import { useDecidePunches, type Punch } from '@/hooks/use-attendance';
import { showActionSuccess } from '@/lib/action-feedback';
import { NO_PROBLEM, saveProblem } from '../roster/save-problem';
import { Banner, Button } from '../ui/basics';
import { CancelButton, Modal } from '../ui/dialogs';
import { TextArea } from '../ui/fields';
import { punchName } from './day-text';

/** Rejects a check-in or check-out, or accepts one the phone was refused with. Both need a reason. */
export function DecideDialog({ punch, about, verdict, onClose }: { punch: Punch; about: string; verdict: 'ACCEPTED' | 'REJECTED'; onClose: () => void }) {
  const decide = useDecidePunches();
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState(NO_PROBLEM);
  const what = punchName(punch);
  const accepting = verdict === 'ACCEPTED';

  async function submit() {
    setProblem(reason.trim() ? NO_PROBLEM : { fields: { reason: 'Write why.' }, window: '' });
    if (!reason.trim()) return;
    try {
      const [line] = (await decide.mutateAsync({ ids: [punch.id], verdict, undecided: !punch.decision, reason: reason.trim() })).results;
      if (!line?.ok) return setProblem({ fields: {}, window: line?.problem ?? 'That was not possible. Try again.' });
      showActionSuccess({ message: `The ${what} is ${accepting ? 'accepted' : 'rejected'}` });
      onClose();
    } catch (err: unknown) {
      setProblem(saveProblem(err, ['reason']));
    }
  }

  return (
    <Modal
      title={`${accepting ? 'Accept' : 'Reject'} this ${what}?`}
      subtitle={about}
      busy={decide.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={(
        <>
          <CancelButton busy={decide.isPending} onClick={onClose} />
          <Button type="submit" look={accepting ? 'primary' : 'danger'} busy={decide.isPending && (accepting ? 'Accepting' : 'Rejecting')}>{accepting ? 'Accept' : 'Reject'} the {what}</Button>
        </>
      )}
    >
      <p className="hr-body">
        {accepting ? `Then the ${what} counts, and the day is worked out again with it.` : `Then the ${what} no longer counts, and the day is worked out again without it. It stays on record.`}
      </p>
      <TextArea label="Reason" placeholder="Write a reason" helper={accepting ? 'Required. It stands in the change history.' : 'Required. The person can read it.'} value={reason} onChange={setReason} error={problem.fields.reason} />
      {problem.window && <Banner tone="danger" title={problem.window} />}
    </Modal>
  );
}
