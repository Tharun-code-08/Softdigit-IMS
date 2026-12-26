import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useEmployee, type EmployeeRef } from '@/hooks/use-employees';
import { useHrHome } from '@/hooks/use-hr-home';
import { useCreatePayrollRun, useDeletePayrollRun, type FullRun } from '@/hooks/use-payroll';
import { showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorCode } from '@/lib/api-error';
import { hasPermission } from '@/lib/permissions';
import { requestKeyFor, type RequestKey } from '@/lib/request-key';
import { isOwnerUser } from '@/lib/roles';
import { useAuthStore } from '@/store/authStore';
import { addMonths, formatMonth } from '../../data/dates';
import { useOwnRecord } from '../../door/use-hr-can';
import { EmployeePicker } from '../../employees/EmployeePicker';
import { employeePath } from '../../home/home-parts';
import { PeopleField } from '../../employees/PeopleField';
import { saveProblem } from '../../roster/save-problem';
import { Banner, Button, Note, TextLink } from '../../ui/basics';
import { Confirm } from '../../ui/dialogs';
import { Checkbox, ChoiceCards, Field, SelectField } from '../../ui/fields';
import { isUnanswered } from '../month/unanswered';
import { companyToday, lastPayText, periodOf, runPath, titleOfRun } from '../payroll-format';
import { SetupWindow, useSetupForm } from '../setup/setup-window';

const SOMEBODY_ELSE = 'ELSE';

/** The run that is there already. The refusal names it only to whoever may see it. */
function runIn(error: unknown): string | null {
  const details = (error as { response?: { data?: { error?: { details?: { id?: unknown; run?: { id?: unknown } } } } } } | null)?.response?.data?.error?.details;
  const id = details?.run?.id ?? details?.id;
  return getApiErrorCode(error) === 'DUPLICATE_RECORD' && typeof id === 'string' ? id : null;
}

/** The window goes with the page: the run that was started opens. */
function useRunStart() {
  const navigate = useNavigate();
  const made = useRef<Parameters<typeof runPath>[0] | null>(null);
  const form = useSetupForm(useCreatePayrollRun(), () => { if (made.current) navigate(runPath(made.current)); });
  return { form, started: (run: Parameters<typeof runPath>[0], message: string) => { made.current = run; return message; } };
}

/** Starts the run for the last pay of one person. `employeeId`: whom the address names, or ''. */
export function LeaverRunDialog({ employeeId, onClose }: { employeeId: string; onClose: () => void }) {
  const { form, started } = useRunStart();
  const isOwn = useOwnRecord();
  // Without this right nobody can search for anybody, and only the list is left.
  const maySearch = useAuthStore((s) => hasPermission(s.user, 'employee:read'));
  const home = useHrHome();
  // Undefined while it is loading, or when this person or this server has none: then nobody knows who is in it.
  const listed = (typeof home.data === 'object' && home.data?.lastPays) || undefined;
  const lastPays = (listed ?? []).filter((one) => !isOwn(one));
  const open = [...lastPays.filter(({ payOpen }) => payOpen), ...lastPays.filter(({ payOpen }) => !payOpen)];
  const named = useEmployee(employeeId, maySearch).data;
  const isAboutMe = employeeId !== '' && isOwn({ id: employeeId });
  const [chosen, setChosen] = useState(employeeId);
  const [typed, setPerson] = useState<EmployeeRef | null>(null);
  const [refusal, setRefusal] = useState<unknown>(null);
  const isListed = open.some(({ id }) => id === chosen);
  const isElse = maySearch && (chosen === SOMEBODY_ELSE || (!isListed && chosen !== '') || open.length === 0);
  const person = typed ?? (!isListed && named ? named : null);
  const id = isElse ? person?.id : isListed ? chosen : undefined;
  const sent = useRef<RequestKey | null>(null);

  async function submit() {
    setRefusal(null);
    const asked = { type: 'LEAVER' as const, employeeIds: id ? [id] : [] };
    sent.current = requestKeyFor(sent.current, asked);
    const error = await form.submit({ ...asked, key: sent.current.key }, {
      done: (run) => started({ ...run, type: 'LEAVER' }, 'Leaver run started'),
      fields: ['employeeIds'],
      wrong: { ...(!id && { employeeIds: 'Choose the person who leaves.' }) },
    });
    setRefusal(error ?? null);
  }
  const { fields } = form.problem;
  const existing = runIn(refusal);
  return (
    <SetupWindow
      title="Leaver run"
      form={form}
      save="Start the run"
      saving="Starting"
      isReady={!isAboutMe && (maySearch || open.length > 0)}
      onClose={onClose}
      onSubmit={() => void submit()}
      more={existing ? <div><TextLink to={`/hr/payroll/runs/${existing}`}>Open that run</TextLink></div>
        : getApiErrorCode(refusal) === 'NO_LAST_DAY' && id ? <div><TextLink to={employeePath(id, 'job')}>Open the tab Job history</TextLink></div> : undefined}
    >
      <p className="hr-body">It has the last pay of one person: every month that is not paid yet, and what you type for it.</p>
      {isAboutMe && <Note icon="lock">This is your own last pay. Only the Owner can start this run.</Note>}
      {!maySearch && <Note icon="info">You can choose only somebody of this list, because you may not see the employees.{listed && open.length === 0 && ' Nobody is in it now.'}</Note>}
      {!maySearch && !listed && (home.isFetching
        ? <p role="status" className="hr-sub text-hr-muted">The list is loading.</p>
        : <Banner tone="warning" title="The list could not be loaded." message="Somebody who may see the employees can start this run too." action={<Button look="secondary" size="small" onClick={() => void home.refetch()}>Try again</Button>} />)}
      {!isAboutMe && open.length > 0 && (
        <ChoiceCards
          legend="Who has left"
          quietLegend
          value={isElse && chosen !== '' ? SOMEBODY_ELSE : chosen}
          onChange={setChosen}
          choices={[...open.map((one) => ({ value: one.id, title: one.name, body: lastPayText(one) })), ...(maySearch ? [{ value: SOMEBODY_ELSE, title: 'Somebody else' }] : [])]}
          error={isElse && chosen !== '' ? undefined : fields.employeeIds}
        />
      )}
      {!isAboutMe && isElse && (chosen !== '' || open.length === 0) && (
        // Also somebody who has left: most of them have.
        <Field label="Person" error={fields.employeeIds}>{(control) => <EmployeePicker {...control} state="all" value={person} onChange={setPerson} />}</Field>
      )}
    </SetupWindow>
  );
}

/** From the first month of the new payroll to this one, the newest first. */
function monthsSince(firstMonth: string): { value: string; label: string }[] {
  const months: string[] = [];
  for (let month = companyToday().slice(0, 7); month >= firstMonth; month = addMonths(month, -1)) months.push(month);
  return months.map((value) => ({ value, label: formatMonth(value) }));
}

/** Starts a run beside the monthly one, for some people. */
export function ExtraRunDialog({ firstMonth, onClose }: { firstMonth: string; onClose: () => void }) {
  const { form, started } = useRunStart();
  const isOwner = useAuthStore((s) => isOwnerUser(s.user));
  const [months] = useState(() => monthsSince(firstMonth));
  const [month, setMonth] = useState(months[0]?.value ?? '');
  const [people, setPeople] = useState<EmployeeRef[]>([]);
  const [isHidden, setHidden] = useState(false);

  const sent = useRef<RequestKey | null>(null);

  function submit() {
    const asked = { type: 'EXTRA' as const, ...periodOf(month), employeeIds: people.map(({ id }) => id), ...(isHidden && { ownerOnly: true as const }) };
    // The same content again goes with the same key, so that a lost answer starts no second run.
    sent.current = requestKeyFor(sent.current, asked);
    return form.submit({ ...asked, key: sent.current.key }, {
      done: (run) => started({ ...run, type: 'EXTRA' }, 'Extra run started'),
      fields: ['month', 'employeeIds'],
      wrong: { ...(!month && { month: 'Choose a month.' }), ...(people.length === 0 && { employeeIds: 'Choose at least one person.' }) },
    });
  }
  const { fields } = form.problem;
  return (
    <SetupWindow title="Extra run" form={form} save="Start the run" saving="Starting" onClose={onClose} onSubmit={() => void submit()}>
      <p className="hr-body">It has arrears, months that were never paid, and what you type for it. Not the pay of an open month.</p>
      <SelectField label="Month" placeholder="Choose a month" value={month} onChange={setMonth} options={months} error={fields.month} />
      <PeopleField people={people} onChange={setPeople} state="all" error={fields.employeeIds} />
      {isOwner && <Checkbox showLabel label="People whose pay is hidden" checked={isHidden} onChange={setHidden} />}
      {isHidden && <Note icon="lock">Only you see this run. For everybody else it does not exist.</Note>}
    </SetupWindow>
  );
}

/** Deletes the draft of a leaver or an extra run, after asking once. */
export function DeleteDraftDialog({ run, onClose }: { run: FullRun; onClose: () => void }) {
  const navigate = useNavigate();
  const remove = useDeletePayrollRun();
  const [problem, setProblem] = useState('');
  async function submit() {
    setProblem('');
    try {
      await remove.mutateAsync(run.id);
      showActionSuccess({ message: 'Draft deleted' });
      navigate('/hr/payroll');
    } catch (error: unknown) {
      setProblem(isUnanswered(error) ? 'No answer came. Look in the list of runs whether it is still there.' : saveProblem(error, []).window);
    }
  }
  return (
    <Confirm title="Delete this draft?" subtitle={titleOfRun(run)} confirmLabel="Delete" busyLabel="Deleting" danger busy={remove.isPending} onClose={onClose} onConfirm={() => void submit()}>
      <p className="hr-body">What was typed for this run goes with it. What is typed for a month stays. Nobody is paid by it.</p>
      {problem && <Banner tone="danger" title={problem} />}
    </Confirm>
  );
}
