import { useState } from 'react';
import { useInviteStaff, type InviteResult } from '@/hooks/use-staff-logins';
import { showActionError } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { Banner, Button } from '../ui/basics';
import { CancelButton, Modal } from '../ui/dialogs';

export type PersonToInvite = { id: string; name: string };

/** How many people one request may name; the server's own limit. */
export const INVITE_LIMIT = 200;

const people = (count: number) => `${count} ${count === 1 ? 'person' : 'people'}`;

/** Asks once, invites everybody named, and says for each one who was not invited why. */
export function InviteDialog({ people: named, onClose }: { people: PersonToInvite[]; onClose: (invited: boolean) => void }) {
  const invite = useInviteStaff();
  // The people at the moment of asking: the choice in the list may change while the answer is shown.
  const [asked] = useState(named);
  const [results, setResults] = useState<InviteResult[] | null>(null);
  const nameOf = new Map(asked.map((person) => [person.id, person.name]));
  const refused = (results ?? []).filter((result) => result.result === 'NOT_INVITED');
  const invited = (results?.length ?? 0) - refused.length;

  async function send() {
    try {
      setResults(await invite.mutateAsync(asked.map((person) => person.id)));
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'Nobody was invited') });
    }
  }

  return (
    <Modal
      title={results ? `Invited: ${people(invited)}` : `Invite ${people(asked.length)} to the phone app?`}
      subtitle={results ? (invited ? 'Ask them to install the app and sign in with their mobile number within 72 hours.' : 'Nobody was invited. The reasons are below.') : 'Each person can then sign in with the mobile number on their record.'}
      busy={invite.isPending}
      onClose={() => onClose(results !== null)}
      footer={results
        ? <Button onClick={() => onClose(true)}>Done</Button>
        : <><CancelButton busy={invite.isPending} onClick={() => onClose(false)} /><Button busy={invite.isPending && 'Inviting'} onClick={() => void send()}>Invite</Button></>}
    >
      {results ? null : (
        <>
          {/* By name: some of them may not be on screen any more after a search or a filter. */}
          <ul className="hr-body max-h-60 overflow-y-auto" aria-label="People to invite">{asked.map((person) => <li key={person.id}>{person.name}</li>)}</ul>
          <Banner tone="info" title="The invitation works for 72 hours" message="No text message is sent yet, so please tell them." />
        </>
      )}
      {refused.length > 0 && (
        <div className="hr-sub max-h-72 overflow-y-auto">
          <h3 className="hr-headline mb-2">Not invited: {people(refused.length)}</h3>
          <ul className="space-y-1">
            {refused.map((result) => <li key={result.employeeId}><span className="font-semibold">{nameOf.get(result.employeeId) ?? 'Employee'}</span>{': '}{result.message}</li>)}
          </ul>
        </div>
      )}
    </Modal>
  );
}
