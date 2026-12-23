import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useInviteStaff, type InviteResult } from '@/hooks/use-staff-logins';
import { showActionError } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';

export type PersonToInvite = { id: string; name: string };

/** How many people one request may name; the server's own limit. */
export const INVITE_LIMIT = 200;

const people = (count: number) => `${count} ${count === 1 ? 'person' : 'people'}`;

/** Asks once, invites everybody chosen, and says for each one who was not invited why. */
export function InviteManyDialog({ chosen, onClose }: { chosen: PersonToInvite[]; onClose: (invited: boolean) => void }) {
  const invite = useInviteStaff();
  // The people at the moment of asking: the choice in the list may change while the answer is shown.
  const [asked] = useState(chosen);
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
    <Dialog open onOpenChange={(open) => { if (!open && !invite.isPending) onClose(results !== null); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{results ? `Invited: ${people(invited)}` : `Invite ${people(asked.length)} to the phone app?`}</DialogTitle>
          <DialogDescription>
            {results
              ? invited ? 'Ask them to install the app and sign in with their mobile number within 72 hours.' : 'Nobody was invited. The reasons are below.'
              : 'Each person can then sign in with the mobile number on their record. The invitation works for 72 hours. No text message is sent yet, so please tell them.'}
          </DialogDescription>
        </DialogHeader>
        {results ? null : (
          // By name: some of them may not be on screen any more after a search or a filter.
          <ul className="max-h-60 overflow-y-auto text-sm" aria-label="People to invite">{asked.map((person) => <li key={person.id}>{person.name}</li>)}</ul>
        )}
        {refused.length ? (
          <div className="max-h-72 space-y-2 overflow-y-auto text-sm">
            <p className="font-medium">Not invited: {people(refused.length)}</p>
            <ul className="space-y-1">
              {refused.map((result) => (
                <li key={result.employeeId}>
                  <span className="font-medium">{nameOf.get(result.employeeId) ?? 'Employee'}</span>
                  {': '}{result.message}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <DialogFooter>
          {results ? <Button onClick={() => onClose(true)}>Done</Button> : (
            <>
              <Button variant="outline" onClick={() => onClose(false)} disabled={invite.isPending}>Cancel</Button>
              <Button onClick={() => void send()} loading={invite.isPending} loadingLabel="Inviting…">Invite</Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
