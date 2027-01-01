import { useRef, useState } from 'react';
import { DetailField } from '@/components/DetailField';
import { HrActionSheet } from '@/components/hr/HrActionSheet';
import { HrButtons, HrLocked, HrNoScreenshots, HrSection, HrStatuses, HrText } from '@/components/hr/HrParts';
import { HrPicture } from '@/components/hr/HrPicture';
import { HrRefusalSheet } from '@/components/hr/HrRefusalSheet';
import { HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { StaleNotice } from '@/components/StaleNotice';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrSender, type HrSender } from '@/hooks/use-hr-answers';
import { useHrAttendanceOn } from '@/hooks/use-hr-approvals';
import { openHrFace, useHrPersonFace } from '@/hooks/use-hr-check-in';
import { useHrRefusals } from '@/hooks/use-hr-refusals';
import { useHrWindow } from '@/hooks/use-hr-window';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useScreenOpen } from '@/hooks/use-screen-open';
import { getApiErrorMessage } from '@/lib/api-error';
import { stampText } from '@/lib/hr/clock';
import { formatDate } from '@/lib/hr/dates';
import { confirmFaceRequest, FACE_STATES, FACE_WORDS, faceAgainRequest, notTheFirstText, type OpenedFace, type PersonFace } from '@/lib/hr/face-text';
import { hrKeys } from '@/lib/hr/hr-keys';
import { STILL_SENDING } from '@/lib/hr/save-problem';

type Props = { employeeId: string; name: string };

/** The face check of one person as a card of their page. Nothing while the company has none, or for somebody who may not see it. */
export function HrFaceCheck({ employeeId, name }: Props) {
  const { answersApprovals, holds } = useHrRights();
  const maySee = answersApprovals && holds('attendance:private');
  const hasAttendance = useHrAttendanceOn(maySee).data === true;
  const face = useHrPersonFace(employeeId, maySee && hasAttendance);
  if (!maySee || face.data === null || (!face.data && !face.isError)) return null;
  return (
    <HrSection title={FACE_WORDS.title}>
      <HrFaceDetails employeeId={employeeId} name={name} />
    </HrSection>
  );
}

/** How somebody stands with the face check, and the two things HR does about it. For a page that has asked already whether the company has it. */
export function HrFaceDetails({ employeeId, name }: Props) {
  const face = useHrPersonFace(employeeId, true);
  const sender = useHrSender([hrKeys.attendance, hrKeys.histories]);
  if (face.data) return <Details employeeId={employeeId} name={name} face={face.data} sender={sender} />;
  if (face.isError) return <StaleNotice message={getApiErrorMessage(face.error, 'Could not load the face check.')} onRetry={() => void face.refetch()} />;
  return <HrText tone="muted">{face.data === null ? FACE_WORDS.notAsked : 'Loading the face check'}</HrText>;
}

function Details({ employeeId, name, face: { state, from, picture, confirmedBefore, mayDecide }, sender }: Props & { face: PersonFace; sender: HrSender }) {
  const readOnly = useReadOnlyPlan();
  const screenOpen = useScreenOpen();
  const { refusal, refuse, next } = useHrRefusals('Face check');
  /** Lives in this component alone, and is gone when the window closes: never on the phone's disk. */
  const [opened, setOpened] = useState<OpenedFace | null>(null);
  const [opening, setOpening] = useState(false);
  // A second quick tap comes before `opening` is drawn, and would be recorded too.
  const isOpening = useRef(false);
  const [asking, setAsking] = useState<string | null>(null);
  const known = state ? FACE_STATES[state] : undefined;
  const isConfirmed = Boolean(picture?.confirmedAt);

  async function view() {
    if (isOpening.current) return;
    isOpening.current = true;
    setOpening(true);
    try {
      const answer = await openHrFace(employeeId);
      // It can take a while: a picture never opens over another page.
      if (screenOpen()) setOpened(answer);
    } catch (error) {
      refuse(name, getApiErrorMessage(error, 'Could not open the picture'));
    } finally {
      isOpening.current = false;
      setOpening(false);
    }
  }

  return (
    <>
      {/* Already here: a window takes the block over from the page when it opens, and not later. */}
      {picture && mayDecide ? <HrNoScreenshots /> : null}
      {known ? <HrStatuses statuses={[known.status]} /> : null}
      <HrText>{known?.text ?? FACE_WORDS.notAsked}</HrText>
      {/* Said while nobody has confirmed the new one. */}
      {picture && !isConfirmed && confirmedBefore ? <HrSheetText tone="warning">{`${FACE_WORDS.notTheFirst}. ${notTheFirstText(stampText(confirmedBefore))}`}</HrSheetText> : null}
      {from ? <DetailField label="Photos are compared from" value={formatDate(from)} /> : null}
      {picture ? <DetailField label="Registered" value={stampText(picture.registeredAt)} /> : null}
      {picture?.confirmedAt ? <DetailField label="Confirmed" value={`${stampText(picture.confirmedAt)}, by ${picture.confirmedBy ?? 'a former user'}`} /> : null}
      {confirmedBefore ? <DetailField label="Earlier picture confirmed" value={stampText(confirmedBefore)} /> : null}
      {picture && mayDecide ? (
        <HrButtons>
          <Button label={isConfirmed || readOnly ? 'View' : 'View and confirm'} icon="eye-outline" variant={isConfirmed ? 'secondary' : 'primary'} size="sm" fullWidth={false} loading={opening} accessibilityLabel={`View the registered picture of ${name}. Each time is recorded.`} onPress={() => void view()} />
          {readOnly ? null : <Button label="Register again" variant="secondary" size="sm" fullWidth={false} accessibilityLabel={`Ask ${name} to register again`} onPress={() => setAsking(picture.id)} />}
        </HrButtons>
      ) : null}
      {picture && !mayDecide ? <HrLocked>{FACE_WORDS.notForYou}</HrLocked> : null}

      {opened ? <PictureSheet employeeId={employeeId} name={name} face={opened} mayConfirm={!readOnly && !(isConfirmed && picture?.id === opened.id)} sender={sender} onClose={() => setOpened(null)} /> : null}
      {asking ? (
        <HrActionSheet
          title="Register again?"
          about={name}
          follows={[...FACE_WORDS.again]}
          label="Register again"
          done="The app asks for a new picture"
          busy={sender.isBusy(employeeId)}
          reasonHint="It stands in the change history."
          save={async (reason) => (await sender.send([employeeId], faceAgainRequest(employeeId, asking, reason))) && { problem: null }}
          onClose={() => setAsking(null)}
        />
      ) : null}
      {refusal && !opened && !asking ? <HrRefusalSheet refusal={refusal} onClose={next} /> : null}
    </>
  );
}

/** The registered picture. Confirming says that it is this person: of the picture that was opened, not of a newer one. */
function PictureSheet({ employeeId, name, face, mayConfirm, sender, onClose }: Props & { face: OpenedFace; mayConfirm: boolean; sender: HrSender; onClose: () => void }) {
  const { problem, sending, submit } = useHrWindow();
  const confirm = () =>
    submit({}, async () => {
      if (!(await sender.send([employeeId], confirmFaceRequest(employeeId, face.id)))) return STILL_SENDING;
      showToast('The face is confirmed');
      onClose();
    });
  return (
    <HrSheet
      title="Registered picture"
      subtitle={name}
      busy={sending}
      problem={problem.window}
      onClose={onClose}
      footer={
        mayConfirm ? (
          <>
            <Button label="Not now" variant="secondary" size="sm" disabled={sending} onPress={onClose} />
            <Button label={`Confirm: this is ${name}`} size="sm" loading={sending} onPress={() => void confirm()} />
          </>
        ) : <Button label="Close" size="sm" onPress={onClose} />
      }
    >
      <HrPicture uri={`data:image/jpeg;base64,${face.photo}`} about={`Registered picture of ${name}`} />
      {mayConfirm ? <HrSheetText>{FACE_WORDS.somebodyElse}</HrSheetText> : null}
      <HrLocked>{FACE_WORDS.opened}</HrLocked>
    </HrSheet>
  );
}
