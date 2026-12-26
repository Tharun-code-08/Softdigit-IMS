import { useState } from 'react';
import { hasHrMark, useHrRoles, useHrRoleStep, type HrRights, type HrRolePerson, type HrRoles, type HrRoleStep } from '@/hooks/use-hr-roles';
import { showActionError, showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { isOwnerUser, roleDisplayLabel } from '@/lib/roles';
import { useAuthStore } from '@/store/authStore';
import { Badge, Banner, Button, ButtonLink, Card, CardTitle, EmptyState, Note, TextLink } from '../ui/basics';
import { Confirm } from '../ui/dialogs';
import { HrIcon } from '../ui/icons';
import { Loaded, PageHeader } from '../ui/page';
import { DataTable, type Column } from '../ui/table';
import { HrInvitations } from './HrInvitations';
import { QUESTIONS, salaryText, toDo } from './roles-text';
import { useApprovalSentence } from './use-approval-sentence';

/** Who works for HR and who sees salaries. For the Owner alone; the server checks it too. */
export function RolesPage() {
  const isOwner = isOwnerUser(useAuthStore((s) => s.user));
  const roles = useHrRoles(isOwner);
  return (
    <>
      <PageHeader crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Roles' }]} title="Roles" subtitle="Who works for HR, and who sees salaries." />
      {isOwner
        ? <Loaded query={roles}>{(data) => <Roles data={data} />}</Loaded>
        : <EmptyState icon="lock" title="This page is for the Owner" body="Only the Owner decides who works for HR and who sees salaries." action={<ButtonLink to="/hr/employees">Open employees</ButtonLink>} />}
    </>
  );
}

function Roles({ data: { available, people, roles, invitations } }: { data: HrRoles }) {
  const step = useHrRoleStep();
  const approval = useApprovalSentence();
  const [asking, setAsking] = useState<{ step: HrRoleStep; person: HrRolePerson } | null>(null);
  const shown = available ? people : people.filter(hasHrMark);
  const question = asking && QUESTIONS[asking.step];
  const ofRole = ({ role }: HrRolePerson) => roles.find(({ name }) => name === role)?.rights ?? [];

  async function onConfirm() {
    if (!asking || !question) return;
    try {
      await step.mutateAsync({ userId: asking.person.userId, step: asking.step });
      showActionSuccess({ message: question.done });
      setAsking(null);
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'That did not go through') });
    }
  }

  if (!available && shown.length === 0 && !invitations?.length) {
    return <EmptyState icon="lock" title="The HR role is not switched on" body="Once it is switched on for your company, you decide here who works for HR and who sees salaries." action={<ButtonLink to="/hr/employees">Open employees</ButtonLink>} />;
  }
  return (
    <>
      {!available && <Banner tone="info" title="The HR role is not switched on for your company" message="You can take away what was given, but give nothing new." />}
      {shown.length > 0 && (
        <Card>
          <CardTitle>People</CardTitle>
          <ul>{shown.map((person) => <Person key={person.userId} person={person} ofRole={ofRole(person)} mayGive={available} onAsk={(next) => setAsking({ step: next, person })} />)}</ul>
        </Card>
      )}
      {invitations && (available || invitations.length > 0) && <HrInvitations invitations={invitations} people={people} mayInvite={available} />}
      {available && <Note icon="info">When somebody else changes the salary or bank details of staff, you are told under the bell and by email. You are not told of lines typed into a payslip: open the payslips before you approve the run.</Note>}
      {roles.length > 0 && <RightsOfRoles roles={roles} />}
      {asking && question && (
        <Confirm title={question.title(asking.person.name)} confirmLabel={question.confirm} busyLabel="Working" cancelLabel="Go back" danger={question.danger} busy={step.isPending} onClose={() => setAsking(null)} onConfirm={() => void onConfirm()}>
          <p className="hr-body">{question.text(asking.person, ofRole(asking.person), approval)}</p>
        </Confirm>
      )}
    </>
  );
}

function Person({ person, ofRole, mayGive, onAsk }: { person: HrRolePerson; ofRole: HrRights[]; mayGive: boolean; onAsk: (step: HrRoleStep) => void }) {
  const { name, email, role, active, isHr, seesSalaries, seesBankNumbers, canBeHr, canSeeSalaries, problem, employee } = person;
  const isOwner = role === 'OWNER';
  const wasGiven = isHr || seesSalaries;
  // The same conditions count for somebody whose role shows only bank numbers or check-in photos.
  const isInHr = wasGiven || (mayGive && (seesBankNumbers || ofRole.includes('attendance:private')));
  // The server refuses to give anything to a paused login, or before the person has done their part.
  const isReady = mayGive && active && !problem;
  const waitsForThem = problem && (isInHr || (mayGive && (canBeHr || canSeeSalaries)));
  const button = (step: HrRoleStep, label: string, about: string) => (
    <Button size="small" look="secondary" aria-label={`${label}: ${about}`} onClick={() => onAsk(step)}>{label}</Button>
  );
  return (
    <li className="hr-sub flex flex-wrap items-start justify-between gap-4 border-t border-hr-pressed px-4 py-3">
      <div className="min-w-0 flex-1 basis-[280px]">
        <div className="flex flex-wrap items-center gap-3">
          <p className="min-w-0 break-words font-semibold">{name}</p>
          {isHr && <Badge status="works-for-hr" />}
          {!active && <Badge status="login-paused" />}
        </div>
        <p className="hr-foot mt-1 break-words text-hr-muted">{role === 'STAFF' ? 'Staff login' : roleDisplayLabel(role)} · {problem?.code === 'HR_NEEDS_EMAIL' ? 'No email address' : email}</p>
        <p className="mt-1">{salaryText(person)}</p>
        {employee && <p className="mt-1">Staff record: <TextLink to={`/hr/employees/${encodeURIComponent(employee.id)}`}>{employee.name}</TextLink></p>}
        <div className="mt-3 flex flex-col gap-3 empty:hidden">
          {waitsForThem && <Banner tone="warning" title={isInHr ? 'HR does not open for them yet' : 'Not ready for HR or salaries yet'} message={toDo(problem)} />}
          {!active && mayGive && !wasGiven && <Note icon="info">{role === 'STAFF' ? <UnblockFirst employee={employee} /> : 'Reactivate the login in Settings, under Users, before you give anything.'}</Note>}
          {isInHr && !isOwner && !employee && (
            <Banner tone="warning" title="No staff record is linked to this login" message="So the site cannot tell which staff record is their own." />
          )}
        </div>
      </div>
      <div className="flex flex-wrap gap-3 empty:hidden">
        {isReady && canBeHr && !isHr && button('give', 'Give the HR role', name)}
        {isReady && canSeeSalaries && !seesSalaries && button('salaries/allow', 'Let them see salaries', name)}
        {isHr && button('take', 'Take the HR role away', name)}
        {seesSalaries && !isHr && !isOwner && button('salaries/refuse', 'Stop seeing salaries', name)}
      </div>
    </li>
  );
}

/** A staff login is not on the Users page: it is opened again where it was blocked. */
function UnblockFirst({ employee }: Pick<HrRolePerson, 'employee'>) {
  const record = employee ? <TextLink to={`/hr/employees/${encodeURIComponent(employee.id)}?tab=login`} className="hr-foot-strong">their staff record</TextLink> : 'their staff record';
  return <>Unblock the login on {record}, under Login and phones, before you give anything.</>;
}

type RoleRow = HrRoles['roles'][number];
const right = (key: HrRights, header: string, width: number): Column<RoleRow> => ({
  key, header, width,
  cell: ({ rights }) => (rights.includes(key)
    ? <HrIcon name="check" size={18} aria-label="Yes" className="text-hr-success" />
    : <HrIcon name="minus" size={18} aria-label="No" className="text-hr-muted" />),
});
const COLUMNS: Column<RoleRow>[] = [
  { key: 'name', header: 'Role', cell: ({ name }) => roleDisplayLabel(name) },
  right('employee:write', 'Staff pages', 110),
  right('employee:private', 'See bank numbers', 130),
  right('payroll:read', 'See salaries', 110),
  right('payroll:manage', 'Change pay and runs', 150),
  right('attendance:private', 'See check-in photos', 150),
];

/** The roles of the company as they are now. Somebody with such a role has the right without a yes from this page. */
function RightsOfRoles({ roles }: { roles: RoleRow[] }) {
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="hr-headline">Roles that give rights to staff or pay</h2>
        <ButtonLink look="secondary" size="small" icon="settings" to="/settings?tab=roles">Change roles</ButtonLink>
      </div>
      <DataTable caption="What each role can do in HR" columns={COLUMNS} rows={roles} rowKey={({ name }) => name} />
      <Note icon="info">Everybody with the role has these rights, unless you said no to salaries for one person above. Where HR has its own role, only the Owner and HR change staff records and see attendance with its photos.</Note>
    </>
  );
}
