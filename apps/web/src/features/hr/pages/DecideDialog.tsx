import { useState } from 'react';
import { useHr, useHrSave } from '../api/hooks';
import { requestSentence } from '../data/format';
import type { HrRequest } from '../data/types';
import { Button, DetailList, DetailRow } from '../ui/basics';
import { CancelButton, Modal, Success } from '../ui/dialogs';
import { TextArea } from '../ui/fields';
import { Loaded } from '../ui/page';

/**
 * Approve or reject one request. Nothing is decided until the button in here is pressed, and the
 * confirmation is shown only once the server has answered. A rejection needs a reason.
 */
export function DecideDialog({ id, decision, onClose }: { id: string; decision: 'approved' | 'rejected'; onClose: () => void }) {
  const facts = useHr('requestFacts', id);
  const decide = useHrSave('decideRequest');
  const [comment, setComment] = useState('');
  const [done, setDone] = useState<HrRequest | null>(null);
  const approving = decision === 'approved';
  const request = done ?? facts.data?.request;
  const title = approving ? 'Approve this request?' : 'Reject this request?';
  const subtitle = request && requestSentence(request);

  if (done) {
    return (
      <Modal wide title={title} subtitle={subtitle} onClose={onClose} footer={<Button onClick={onClose}>Done</Button>}>
        <Success title={approving ? 'Approved' : 'Rejected'} body={`${done.name} has been told. The waiting count drops by one.`} reference={done.id} />
      </Modal>
    );
  }
  return (
    <Modal
      wide
      title={title}
      subtitle={subtitle}
      busy={decide.busy}
      onClose={onClose}
      onSubmit={() => decide.mutate({ id, decision, comment }, { onSuccess: setDone })}
      footer={(
        <>
          <CancelButton busy={decide.busy} onClick={onClose} />
          {approving
            ? <Button type="submit" busy={decide.busy && 'Approving'} disabled={!request}>Approve</Button>
            : <Button type="submit" look="danger" busy={decide.busy && 'Rejecting'} disabled={!request || decide.blocked}>Reject request</Button>}
        </>
      )}
    >
      <Loaded query={facts}>
        {(data) => (
          <>
            <div className="grid grid-cols-2 items-start gap-4">
              {[data.effect, data.context].map((list, index) => (
                <DetailList key={index}>{list.map((fact) => <DetailRow key={fact.label} label={fact.label}>{fact.value}</DetailRow>)}</DetailList>
              ))}
            </div>
            <TextArea
              label={approving ? 'Comment (optional)' : 'Reason'}
              placeholder={approving ? 'Write a comment' : 'Write a reason'}
              value={comment}
              onChange={(value) => { decide.reset(); setComment(value); }}
              error={decide.fieldError('comment')}
            />
          </>
        )}
      </Loaded>
    </Modal>
  );
}
