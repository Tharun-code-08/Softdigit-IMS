import { useState } from 'react';
import { openPunch, type OpenedPunch, type Punch } from '@/hooks/use-attendance';
import { showActionError } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { Button, Note } from '../ui/basics';
import { Modal } from '../ui/dialogs';
import { punchName } from './day-text';

/**
 * Opens the photo and the map point of one check-in, and beside a mark about the face the registered picture, only when somebody presses the button: the server records each time.
 * They live in this component alone and are gone when the window closes.
 */
export function ViewPhoto({ punch, about }: { punch: Punch; about: string }) {
  const [opened, setOpened] = useState<OpenedPunch | null>(null);
  const [loading, setLoading] = useState(false);
  const hasPhoto = punch.photo === 'HERE';
  const what = hasPhoto ? 'photo' : 'map point';

  async function view() {
    setLoading(true);
    try {
      setOpened(await openPunch(punch.id));
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, `Could not open the ${what}`) });
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <Button look="secondary" size="small" icon="eye" aria-label={`View the ${what}: ${about}`} title="Each time is recorded" busy={loading && 'Opening'} onClick={() => void view()}>{hasPhoto ? 'View' : 'View the map point'}</Button>
      {opened && (
        <Modal wide={!!opened.face} title={`${hasPhoto ? 'Photo' : 'Map point'} of the ${punchName(punch)}`} subtitle={about} onClose={() => setOpened(null)} footer={<Button onClick={() => setOpened(null)}>Close</Button>}>
          {opened.photo && !opened.face && <Picture photo={opened.photo} alt={`Selfie: ${about}`} />}
          {opened.photo && opened.face && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div><p className="hr-sub-strong">Registered picture</p><Picture photo={opened.face} alt={`Registered picture: ${about}`} /></div>
              <div><p className="hr-sub-strong">This {punchName(punch)}</p><Picture photo={opened.photo} alt={`Selfie: ${about}`} /></div>
            </div>
          )}
          {!opened.photo && hasPhoto && <p className="hr-body">There is no photo. Photos are deleted after 6 months.</p>}
          {!opened.point && !hasPhoto && <p className="hr-body">There is no map point. Map points are deleted after 6 months.</p>}
          {opened.point && <p className="hr-sub">Map point: {opened.point.latitude}, {opened.point.longitude}. Exact to {Math.round(opened.point.accuracy)} m.</p>}
          <Note icon="lock">The server recorded that you opened this.</Note>
        </Modal>
      )}
    </>
  );
}

const Picture = ({ photo, alt }: { photo: string; alt: string }) => <img src={`data:image/jpeg;base64,${photo}`} alt={alt} className="mx-auto max-w-full rounded-hr-control" style={{ maxHeight: '55vh' }} />;
