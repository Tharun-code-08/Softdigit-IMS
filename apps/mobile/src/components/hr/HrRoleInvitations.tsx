import { useState } from 'react';
import { HrActionSheet } from '@/components/hr/HrActionSheet';
import { HrChoiceField, HrTextField } from '@/components/hr/HrFields';
import { HrFormSheet } from '@/components/hr/HrForm';
import { HrRow } from '@/components/hr/HrLinks';
import { HrButtons, HrItem, HrSection, HrText } from '@/components/hr/HrParts';
import { HrPersonField } from '@/components/hr/HrPeople';
import { HrSheetText } from '@/components/hr/HrSheet';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import { useApprovalSentence } from '@/hooks/use-hr-roles';
import { stampText } from '@/lib/hr/clock';
import { employeePath } from '@/lib/hr/hr-links';
import { EMPTY_INVITE, inviteBody, inviteProblems, memberProblem, RECORD_CHOICES, type HrInviteForm } from '@/lib/hr/role-invite';
import { ROLES_TEXT } from '@/lib/hr/role-text';
import type { HrInvitation, HrRolePerson } from '@/lib/hr/role-types';
import { STILL_SENDING } from '@/lib/hr/save-problem';

/** Long enough to read until when it is open. */
const SENT_MS = 8_000;

/** People who work for HR and for nothing else here: the open invitations, and the way to invite somebody. The website's HrInvitations. */
export function HrRoleInvitations({ invitations, people, mayInvite, sender }: { invitations: readonly HrInvitation[]; people: readonly HrRolePerson[]; mayInvite: boolean; sender: HrSender }) {
  const [asking, setAsking] = useState<'INVITE' | HrInvitation | null>(null);
  const close = () => setAsking(null);
  return (
    <HrSection title="Invitations to work for HR">
      <HrText tone="muted">{ROLES_TEXT.invitations}</HrText>
      {invitations.map((invitation) => {
        const { id, name, email, expiresAt, employee } = invitation;
        return (
          <HrItem key={id} first={false}>
            <HrText tone="strong">{name || email}</HrText>
            <HrText tone="muted">{`${name ? `${email} · ` : ''}Open until ${stampText(expiresAt)}`}</HrText>
            {employee ? <HrRow title="Staff record" text={employee.name} to={employeePath(employee.id)} /> : <HrText>Not in the staff list</HrText>}
            <HrButtons>
              {/* Also after the plan has ended, as it shuts somebody out. */}
              <Button label="Cancel the invitation" variant="secondary" size="sm" fullWidth={false} disabled={sender.isBusy(id)} accessibilityLabel={`Cancel the invitation: ${email}`} onPress={() => setAsking(invitation)} />
            </HrButtons>
          </HrItem>
        );
      })}
      {mayInvite ? <HrButtons><Button label="Invite somebody" icon="mail-outline" variant="secondary" size="sm" fullWidth={false} onPress={() => setAsking('INVITE')} /></HrButtons> : null}
      {asking === 'INVITE' ? <InviteSheet people={people} sender={sender} onClose={close} /> : null}
      {asking && asking !== 'INVITE' ? (
        <HrActionSheet
          title={`Cancel the invitation of ${asking.name || asking.email}?`}
          about={asking.email}
          follows={[ROLES_TEXT.cancelling]}
          label="Cancel the invitation"
          danger
          done="Invitation cancelled"
          busy={sender.isBusy(asking.id)}
          save={async () => ((await sender.send([asking.id], { method: 'DELETE', path: `/hr-roles/invitations/${encodeURIComponent(asking.id)}` })) ? { problem: null } : null)}
          onClose={close}
        />
      ) : null}
    </HrSection>
  );
}

/** The server asks for the code before it sends the email. */
function InviteSheet({ people, sender, onClose }: { people: readonly HrRolePerson[]; sender: HrSender; onClose: () => void }) {
  const approval = useApprovalSentence();
  const form = useHrForm<HrInviteForm>({ start: EMPTY_INVITE, isTakenOnce: false, names: { employeeId: 'employee' } });
  const { values, problem: { fields: errors } } = form;

  const send = () =>
    form.submit(inviteProblems(values), async () => {
      try {
        const sent = await sender.send<{ email: string; expiresAt: string }>(['invite'], { path: '/hr-roles/invitations', body: inviteBody(values) });
        if (!sent) return STILL_SENDING;
        showToast(`Invitation sent to ${sent.data.email}. It is open until ${stampText(sent.data.expiresAt)}.`, 'success', SENT_MS);
      } catch (error) {
        const member = memberProblem(error, people, values.email);
        if (member) return member;
        throw error;
      }
      onClose();
    });

  return (
    <HrFormSheet title="Invite somebody to work for HR" subtitle="They get an email with a link to join." form={form} label="Send the invitation" onSave={() => void send()} onClose={onClose}>
      <HrSheetText>{`${ROLES_TEXT.inviting} ${approval}`}</HrSheetText>
      <HrTextField label="Email" hint="An older open invitation to this address stops working." keyboardType="email-address" autoCapitalize="none" autoCorrect={false} maxLength={254} {...form.field('email')} />
      <HrTextField label="Name" maxLength={100} autoCapitalize="words" {...form.field('name')} />
      <HrChoiceField label="Their staff record" value={values.record} onChange={(record) => form.set({ record })} choices={RECORD_CHOICES} error={errors.record} />
      {values.record === 'listed' ? <HrPersonField label="Which staff record is theirs?" {...form.field('employee')} /> : null}
    </HrFormSheet>
  );
}
