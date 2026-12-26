import { useState } from 'react';
import type { EmployeeRef } from '@/hooks/use-employees';
import { useCancelHrInvitation, useInviteToHr, type HrInvitation, type HrRolePerson } from '@/hooks/use-hr-roles';
import { showActionError, showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorCode, getApiErrorMessage } from '@/lib/api-error';
import { formatRegionalDateTime } from '@/lib/format-money';
import { roleDisplayLabel } from '@/lib/roles';
import { EmployeePicker } from '../employees/EmployeePicker';
import { Banner, Button, Card, CardTitle, TextLink } from '../ui/basics';
import { CancelButton, Confirm, Modal } from '../ui/dialogs';
import { ChoiceCards, Field, TextField } from '../ui/fields';
import { useApprovalSentence } from './use-approval-sentence';

/** People who work for HR and for nothing else here: the open invitations, and the way to invite somebody. */
export function HrInvitations({ invitations, people, mayInvite }: { invitations: HrInvitation[]; people: HrRolePerson[]; mayInvite: boolean }) {
  const [inviting, setInviting] = useState(false);
  const [cancelling, setCancelling] = useState<HrInvitation | null>(null);
  return (
    <Card data-testid="hr-invitations">
      <CardTitle action={mayInvite && <Button size="small" look="secondary" onClick={() => setInviting(true)}>Invite somebody</Button>}>Invitations to work for HR</CardTitle>
      <p className="hr-sub px-4 pb-4 text-hr-muted">For somebody who has no login here yet. They open the HR pages for all shops and nothing else, and take no paid place.</p>
      {invitations.length > 0 && (
        <ul>
          {invitations.map((invitation) => (
            <li key={invitation.id} className="hr-sub flex flex-wrap items-start justify-between gap-4 border-t border-hr-pressed px-4 py-3">
              <div className="min-w-0 flex-1 basis-[280px]">
                <p className="break-words font-semibold">{invitation.name || invitation.email}</p>
                <p className="hr-foot mt-1 break-words text-hr-muted">{invitation.name && `${invitation.email} · `}Open until {formatRegionalDateTime(invitation.expiresAt)}</p>
                <p className="mt-1">{invitation.employee ? <>Staff record: <TextLink to={`/hr/employees/${encodeURIComponent(invitation.employee.id)}`}>{invitation.employee.name}</TextLink></> : 'Not in the staff list'}</p>
              </div>
              <Button size="small" look="secondary" aria-label={`Cancel the invitation: ${invitation.email}`} onClick={() => setCancelling(invitation)}>Cancel the invitation</Button>
            </li>
          ))}
        </ul>
      )}
      {inviting && <InviteToHrDialog people={people} onClose={() => setInviting(false)} />}
      {cancelling && <CancelInvitation invitation={cancelling} onClose={() => setCancelling(null)} />}
    </Card>
  );
}

function CancelInvitation({ invitation, onClose }: { invitation: HrInvitation; onClose: () => void }) {
  const cancel = useCancelHrInvitation();
  async function onConfirm() {
    try {
      await cancel.mutateAsync(invitation.id);
      showActionSuccess({ message: 'Invitation cancelled' });
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'Could not cancel the invitation') });
    }
    // Also after a refusal: the person has joined meanwhile, and the list is read again.
    onClose();
  }
  return (
    <Confirm title={`Cancel the invitation of ${invitation.name || invitation.email}?`} confirmLabel="Cancel the invitation" busyLabel="Cancelling" cancelLabel="Go back" danger busy={cancel.isPending} onClose={onClose} onConfirm={() => void onConfirm()}>
      <p className="hr-body">The link in the email stops working. You can invite them again at any time.</p>
    </Confirm>
  );
}

const RECORD = [
  { value: 'listed', title: 'They are in the staff list', body: 'Then they cannot change their own pay. Only you can.' },
  { value: 'none', title: 'Not in the staff list' },
] as const;

/** `member`: whose login in the company has this email. The server's sentence speaks of the Owner, who is the one reading this. */
function inviteProblem(err: unknown, member: HrRolePerson | undefined): string {
  if (getApiErrorCode(err) !== 'ALREADY_MEMBER') return getApiErrorMessage(err, 'The invitation was not sent');
  if (member?.isHr) return 'They already work for HR here.';
  if (member?.role === 'OWNER') return 'This is the login of an Owner, who sees everything in HR already.';
  if (member?.canBeHr === false) return `Somebody with the role ${roleDisplayLabel(member.role)} cannot work for HR.`;
  return 'This person already has a login in your company. Close this window and give them the HR role in the list of people.';
}

function InviteToHrDialog({ people, onClose }: { people: HrRolePerson[]; onClose: () => void }) {
  const invite = useInviteToHr();
  const approval = useApprovalSentence();
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  /** Empty until it is answered: the question is never passed over. */
  const [record, setRecord] = useState<'' | 'listed' | 'none'>('');
  const [employee, setEmployee] = useState<EmployeeRef | null>(null);
  const [errors, setErrors] = useState<{ email?: string; record?: string; employee?: string }>({});
  /** With the email it is about, which may be changed while the message is still there. */
  const [failure, setFailure] = useState<{ error: unknown; email: string } | null>(null);

  async function submit() {
    const found: typeof errors = {};
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) found.email = 'Type their email address';
    if (!record) found.record = 'Say whether they are in the staff list';
    if (record === 'listed' && !employee) found.employee = 'Choose their staff record';
    setErrors(found);
    setFailure(null);
    if (Object.keys(found).length > 0) return;
    try {
      const sent = await invite.mutateAsync({ email: email.trim(), name: name.trim() || undefined, employeeId: record === 'listed' ? employee!.id : null });
      showActionSuccess({ message: `Invitation sent to ${sent.email}. It is open until ${formatRegionalDateTime(sent.expiresAt)}.` });
      onClose();
    } catch (err: unknown) {
      setFailure({ error: err, email: email.trim().toLowerCase() });
    }
  }

  return (
    <Modal
      title="Invite somebody to work for HR"
      subtitle="They get an email with a link to join."
      busy={invite.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={invite.isPending} onClick={onClose} /><Button type="submit" busy={invite.isPending && 'Sending'}>Send the invitation</Button></>}
    >
      <p className="hr-body">They can add and change staff, see and change pay and bank details, and prepare payroll. {approval}</p>
      <TextField label="Email" type="email" autoComplete="off" value={email} onChange={setEmail} error={errors.email} helper="An older open invitation to this address stops working." />
      <TextField label="Name" autoComplete="off" maxLength={100} value={name} onChange={setName} />
      <ChoiceCards<'' | 'listed' | 'none'> legend="Their staff record" value={record} onChange={setRecord} choices={RECORD} />
      {errors.record && !record && <p role="alert" className="hr-foot text-hr-danger">{errors.record}</p>}
      {record === 'listed' && (
        <Field label="Which staff record is theirs?" error={errors.employee}>
          {(control) => <EmployeePicker {...control} value={employee} onChange={setEmployee} />}
        </Field>
      )}
      {failure && <Banner tone="danger" title={inviteProblem(failure.error, people.find((person) => person.email.toLowerCase() === failure.email))} />}
    </Modal>
  );
}
