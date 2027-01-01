import { useState } from 'react';
import { HrActionSheet } from '@/components/hr/HrActionSheet';
import { HrRow } from '@/components/hr/HrLinks';
import { HrButtons, HrItem, HrSection, HrStatuses, HrText } from '@/components/hr/HrParts';
import { HrRoleInvitations } from '@/components/hr/HrRoleInvitations';
import { HrSheetText } from '@/components/hr/HrSheet';
import { Button, EmptyState } from '@/components/ui';
import { useHrSender } from '@/hooks/use-hr-answers';
import { ROLES_CHANGED, useApprovalSentence } from '@/hooks/use-hr-roles';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { employeePath } from '@/lib/hr/hr-links';
import { openWebsitePage } from '@/lib/hr/open-page';
import { hasHrMark, personView, rightsText, roleLine, roleName, ROLE_QUESTIONS, ROLES_TEXT, salaryText, STEP_LABEL, type PersonView } from '@/lib/hr/role-text';
import type { HrRolePerson, HrRoleRights, HrRoles as Roles, HrRoleStep } from '@/lib/hr/role-types';

/** Who works for HR and who sees salaries, with what the Owner can do about each. The website's RolesPage. */
export function HrRoles({ roles: { available, people, roles, invitations } }: { roles: Roles }) {
  const sender = useHrSender(ROLES_CHANGED);
  const approval = useApprovalSentence();
  const readOnly = useReadOnlyPlan();
  const [asking, setAsking] = useState<{ step: HrRoleStep; person: HrRolePerson } | null>(null);
  const mayGive = available && !readOnly;
  const shown = available ? people : people.filter(hasHrMark);
  const ofRole = ({ role }: HrRolePerson) => roles.find(({ name }) => name === role)?.rights ?? [];
  const question = asking && ROLE_QUESTIONS[asking.step];

  if (!available && shown.length === 0 && !invitations?.length) return <EmptyState icon="lock-closed-outline" title={ROLES_TEXT.offTitle} message={ROLES_TEXT.off} />;
  return (
    <>
      {!available ? <HrSection title="The HR role is not switched on for your company"><HrText>{ROLES_TEXT.onlyTake}</HrText></HrSection> : null}
      {available && readOnly ? <HrSection title="Your workspace is read-only"><HrText>{ROLES_TEXT.onlyTake}</HrText></HrSection> : null}
      {shown.map((person) => <Person key={person.userId} person={person} view={personView(person, ofRole(person), mayGive)} busy={sender.isBusy(person.userId)} onAsk={(step) => setAsking({ step, person })} />)}
      {invitations && (available || invitations.length > 0) ? <HrRoleInvitations invitations={invitations} people={people} mayInvite={mayGive} sender={sender} /> : null}
      {available ? <HrText tone="muted">{ROLES_TEXT.youAreTold}</HrText> : null}
      {roles.length > 0 ? <RightsOfRoles roles={roles} /> : null}
      {asking && question ? (
        <HrActionSheet
          title={question.title(asking.person.name)}
          about={roleLine(asking.person)}
          follows={[question.text(asking.person, ofRole(asking.person), approval)]}
          label={question.confirm}
          danger={question.danger}
          done={question.done}
          busy={sender.isBusy(asking.person.userId)}
          save={async () => ((await sender.send([asking.person.userId], { path: `/hr-roles/${encodeURIComponent(asking.person.userId)}/${asking.step}` })) ? { problem: null } : null)}
          onClose={() => setAsking(null)}
        />
      ) : null}
    </>
  );
}

function Person({ person, view: { waits, paused, hasNoRecord, steps }, busy, onAsk }: { person: HrRolePerson; view: PersonView; busy: boolean; onAsk: (step: HrRoleStep) => void }) {
  const { name, active, isHr, employee } = person;
  return (
    <HrSection title={name}>
      <HrStatuses statuses={[...(isHr ? ['works-for-hr' as const] : []), ...(active ? [] : ['login-paused' as const])]} />
      <HrText tone="muted">{roleLine(person)}</HrText>
      <HrText>{salaryText(person)}</HrText>
      {waits ? <HrSheetText tone="warning">{`${waits.title}. ${waits.text}`}</HrSheetText> : null}
      {paused ? <HrSheetText>{paused}</HrSheetText> : null}
      {hasNoRecord ? <HrSheetText tone="warning">{`No staff record is linked to this login. ${ROLES_TEXT.noRecord}`}</HrSheetText> : null}
      {employee ? <HrRow title="Staff record" text={employee.name} to={employeePath(employee.id)} /> : null}
      {steps.length > 0 ? (
        <HrButtons>
          {steps.map((step) => <Button key={step} label={STEP_LABEL[step]} variant="secondary" size="sm" fullWidth={false} disabled={busy} accessibilityLabel={`${STEP_LABEL[step]}: ${name}`} onPress={() => onAsk(step)} />)}
        </HrButtons>
      ) : null}
    </HrSection>
  );
}

/** The roles of the company as they are now. Somebody with such a role has the right without a yes from this page. */
function RightsOfRoles({ roles }: { roles: readonly HrRoleRights[] }) {
  return (
    <HrSection title="Roles that give rights to staff or pay">
      {roles.map(({ name, rights }, index) => (
        <HrItem key={name} first={index === 0}>
          <HrText tone="strong">{roleName(name)}</HrText>
          <HrText>{rightsText(rights)}</HrText>
        </HrItem>
      ))}
      <HrText tone="muted">{ROLES_TEXT.aboutRoles}</HrText>
      {/* What a role may do is a page of the whole company, not of HR. */}
      <HrButtons><Button label="Change roles" icon="open-outline" variant="secondary" size="sm" fullWidth={false} accessibilityLabel="Change roles, in Settings on the website" onPress={() => openWebsitePage('/settings?tab=roles')} /></HrButtons>
    </HrSection>
  );
}
