import { useState } from 'react';
import { openFace, useAskFaceAgain, useConfirmFace, usePersonFace, type FaceState, type OpenedFace } from '@/hooks/use-hr-faces';
import { showActionError, showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatRegionalDateTime } from '@/lib/format-money';
import { formatDate } from '../data/dates';
import { NO_PROBLEM, saveProblem } from '../roster/save-problem';
import { Badge, Banner, Button, Card, CardTitle, DetailList, DetailRow, LoadProblem, Note } from '../ui/basics';
import { CancelButton, Modal } from '../ui/dialogs';
import { TextArea } from '../ui/fields';
import type { StatusName } from '../ui/status';

const STATES: Record<FaceState, { badge: StatusName; text: string }> = {
  ASK: { badge: 'face-asked', text: 'The app asks this person to register their face.' },
  REFUSED: { badge: 'face-refused', text: 'Refused: HR marks the days.' },
  WAITS_FOR_HR: { badge: 'face-waits', text: 'A face is registered and in use. Look at it once, and confirm that it is this person.' },
  REGISTERED: { badge: 'face-registered', text: 'The photo of each check-in is compared with the registered picture.' },
  AGAIN: { badge: 'face-again', text: 'The app asks this person to register their face again.' },
};

/** How an employee stands with the face check. The picture is loaded only when somebody presses "View". */
export function FaceCard({ employeeId, name }: { employeeId: string; name: string }) {
  const face = usePersonFace(employeeId);
  const [opening, setOpening] = useState(false);
  const [opened, setOpened] = useState<OpenedFace | null>(null);
  const [asking, setAsking] = useState(false);
  if (face.isLoadingError) return <LoadProblem what="face check" error={face.error} onRetry={() => void face.refetch()} />;
  if (!face.data) return null;
  const { state, from, picture, confirmedBefore, mayDecide } = face.data;
  /** Said while nobody has confirmed the new one. */
  const earlier = !picture?.confirmedAt && confirmedBefore ? formatRegionalDateTime(confirmedBefore) : null;

  async function view() {
    setOpening(true);
    try {
      setOpened(await openFace(employeeId));
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'Could not open the picture') });
    } finally {
      setOpening(false);
    }
  }

  return (
    <Card data-testid="face-card">
      <CardTitle action={state && <Badge status={STATES[state].badge} />}>Face check</CardTitle>
      <div className="flex flex-col gap-4 px-4 pb-4">
        <p className="hr-body">{state ? STATES[state].text : 'This person is not asked for a face check now.'}</p>
        {earlier && picture && <Banner tone="warning" title="This is not the first picture" message={`HR confirmed an earlier one on ${earlier}, which is gone. Look closely whether this is the same person.`} />}
        {(from || picture || confirmedBefore) && (
          <DetailList>
            {from && <DetailRow label="Photos are compared from">{formatDate(from)}</DetailRow>}
            {picture && <DetailRow label="Registered">{formatRegionalDateTime(picture.registeredAt)}</DetailRow>}
            {picture?.confirmedAt && <DetailRow label="Confirmed">{formatRegionalDateTime(picture.confirmedAt)}, by {picture.confirmedBy ?? 'a former user'}</DetailRow>}
            {confirmedBefore && <DetailRow label="Earlier picture confirmed">{formatRegionalDateTime(confirmedBefore)}</DetailRow>}
          </DetailList>
        )}
        {picture && mayDecide && (
          <div className="flex flex-wrap gap-3">
            <Button size="small" look={picture.confirmedAt ? 'secondary' : 'primary'} icon="eye" title="Each time is recorded" busy={opening && 'Opening'} onClick={() => void view()}>{picture.confirmedAt ? 'View' : 'View and confirm'}</Button>
            <Button size="small" look="secondary" onClick={() => setAsking(true)}>Register again</Button>
          </div>
        )}
        {picture && !mayDecide && <Note icon="lock">You cannot look at this picture or decide about it.</Note>}
      </div>
      {opened && <PictureDialog employeeId={employeeId} name={name} face={opened} isConfirmed={!!picture?.confirmedAt && picture.id === opened.id} onClose={() => setOpened(null)} />}
      {asking && picture && <RegisterAgainDialog employeeId={employeeId} name={name} id={picture.id} onClose={() => setAsking(false)} />}
    </Card>
  );
}

function PictureDialog({ employeeId, name, face, isConfirmed, onClose }: { employeeId: string; name: string; face: OpenedFace; isConfirmed: boolean; onClose: () => void }) {
  const confirm = useConfirmFace(employeeId);
  const [problem, setProblem] = useState('');

  async function submit() {
    setProblem('');
    try {
      await confirm.mutateAsync(face.id);
      showActionSuccess({ message: 'The face is confirmed' });
      onClose();
    } catch (err: unknown) {
      setProblem(getApiErrorMessage(err, 'That was not saved. Try again.'));
    }
  }

  return (
    <Modal
      title="Registered picture"
      subtitle={name}
      busy={confirm.isPending}
      onClose={onClose}
      footer={isConfirmed ? <Button onClick={onClose}>Close</Button> : <><CancelButton busy={confirm.isPending} onClick={onClose}>Not now</CancelButton><Button busy={confirm.isPending && 'Saving'} onClick={() => void submit()}>Confirm: this is {name}</Button></>}
    >
      <img src={`data:image/jpeg;base64,${face.photo}`} alt={`Registered picture of ${name}`} className="mx-auto max-w-full rounded-hr-control" style={{ maxHeight: '55vh' }} />
      {!isConfirmed && <p className="hr-body">If this is somebody else, close this window and choose “Register again”.</p>}
      {problem && <Banner tone="danger" title={problem} />}
      <Note icon="lock">The server recorded that you opened this.</Note>
    </Modal>
  );
}

function RegisterAgainDialog({ employeeId, name, id, onClose }: { employeeId: string; name: string; id: string; onClose: () => void }) {
  const again = useAskFaceAgain(employeeId);
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState(NO_PROBLEM);

  async function submit() {
    setProblem(reason.trim() ? NO_PROBLEM : { fields: { reason: 'Write why.' }, window: '' });
    if (!reason.trim()) return;
    try {
      await again.mutateAsync({ id, reason: reason.trim() });
      showActionSuccess({ message: 'The app asks for a new picture' });
      onClose();
    } catch (err: unknown) {
      setProblem(saveProblem(err, ['reason']));
    }
  }

  return (
    <Modal
      title="Register again?"
      subtitle={name}
      busy={again.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={again.isPending} onClick={onClose} /><Button type="submit" busy={again.isPending && 'Saving'}>Register again</Button></>}
    >
      <p className="hr-body">The picture is deleted, and the app asks for a new one. Until then each check-in has the mark “Face not registered”. If your company holds back, it counts only once you accept it.</p>
      <p className="hr-body">Check-ins that were compared with the old picture stay as they are. You can look at them on Selfie check.</p>
      <TextArea label="Reason" helper="It stands in the change history." maxLength={500} value={reason} onChange={setReason} error={problem.fields.reason} />
      {problem.window && <Banner tone="danger" title={problem.window} />}
    </Modal>
  );
}
