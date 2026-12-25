import { useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useEmployee, type EmployeeRef } from '@/hooks/use-employees';
import { usePaySetup } from '@/hooks/use-pay-setup';
import { useAddStructureLine, useEmployeeStructure, useSalaryComponents, type StructureLine } from '@/hooks/use-payroll';
import { showActionError, showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorCode, getApiErrorMessage } from '@/lib/api-error';
import { hasPermission } from '@/lib/permissions';
import { formatDate } from '@/pages/accounting/format-date';
import { useAuthStore } from '@/store/authStore';
import { useIsOwnRecord, useIsPayHiddenFromMe } from '../door/use-hr-can';
import { EmployeePicker } from '../employees/EmployeePicker';
import { PAY_HIDDEN_NOTE } from '../employees/form-link';
import { FIRST_PAYROLL_YEAR, unfinishedInputs, yearProblem } from '../employees/typed-inputs';
import { Badge, Banner, Button, Card, EmptyState, LoadProblem, Note, TextLink } from '../ui/basics';
import { Field, SelectField, TextField } from '../ui/fields';
import { Loaded, PageHeader } from '../ui/page';
import { DataTable, type Column } from '../ui/table';
import { EndPayLineDialog } from './EndPayLineDialog';
import { companyToday, dayBefore, rupees } from './payroll-format';
import { PayrollTabs } from './PayrollTabs';

const STATE = { CURRENT: 'current', UPCOMING: 'upcoming', ENDED: 'ended' } as const;

const PayIsHidden = () => <EmptyState icon="lock" title="Pay is hidden" body={PAY_HIDDEN_NOTE} />;

/**
 * What one employee is paid. The employee is in the address (`?employee=`), so other screens can open it directly. A run
 * adds its own month (`&month=2026-12`), because that is the month the missing pay is for.
 */
export function StructuresPage() {
  const [params, setParams] = useSearchParams();
  const employeeId = params.get('employee') ?? '';
  const runMonth = /^\d{4}-(0[1-9]|1[0-2])$/.test(params.get('month') ?? '') ? params.get('month') : null;
  const [picked, setPicked] = useState<EmployeeRef | null>(null);
  const record = useEmployee(employeeId, !!employeeId);
  // Undefined until it is known; a record that cannot be read counts as one without a joining date.
  const joiningDate = record.data ? (record.data.joiningDate?.slice(0, 10) ?? null) : record.isError ? null : undefined;
  const employee: EmployeeRef | null = record.data ?? (picked?.id === employeeId ? picked : null);
  const hourly = record.data?.payType === 'HOURLY';
  const hasNewPayroll = !!usePaySetup().data;
  const isOwn = useIsOwnRecord(record.data);
  const isPayHidden = useIsPayHiddenFromMe(record.data);

  function pick(next: EmployeeRef | null) {
    if (!next) return;
    setPicked(next);
    setParams({ employee: next.id }, { replace: true });
  }

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Payroll', to: '/hr/payroll' }, { label: 'Pay structures' }]}
        title="Pay structures"
        subtitle="What each person is paid and what is taken off, line by line."
      />
      <PayrollTabs />
      <Field label="Employee" className="w-full max-w-[420px]">
        {/* Archived people too: someone who left this month may still need a pay line. */}
        {(control) => <EmployeePicker {...control} state="all" value={employee} onChange={pick} />}
      </Field>
      {record.isError && <LoadProblem what="employee" error={record.error} onRetry={() => void record.refetch()} />}
      {hourly && (
        <Banner
          tone="warning"
          title={`Paid per hour now, so an ${hasNewPayroll ? 'earning' : 'amount'} set here is per hour`}
          message={<>Payroll cannot calculate it yet, because hours are not recorded. To set a monthly amount, first change the pay basis on the <TextLink className="hr-foot-strong" to={`/hr/employees/${encodeURIComponent(employeeId)}`}>employee record</TextLink>.</>}
        />
      )}
      {isPayHidden && <PayIsHidden />}
      {/* The record says whether the pay is hidden, so the pay lines wait for it. */}
      {!isPayHidden && (employeeId
        ? (
          <Loaded query={{ data: record.isError ? null : record.data, isError: false, refetch: record.refetch }}>
            {() => <PayLines key={employeeId} employeeId={employeeId} employeeName={employee?.name ?? 'This employee'} joiningDate={joiningDate} runMonth={runMonth} hourly={hourly} isOwn={isOwn} />}
          </Loaded>
        )
        : <EmptyState icon="people" title="Choose an employee" body="Type a name or a number to see what the person is paid." />)}
    </>
  );
}

/**
 * Pay is counted by day, so the first amount of a component starts with the month (or the joining date), not today:
 * otherwise pay typed late in the month would cover only the days that are left. An amount that is only planned is
 * suggested to be replaced from its own first day. '' while it cannot be known yet.
 */
function suggestedFrom(componentId: string, lines: StructureLine[] | undefined, joiningDate: string | null | undefined, runMonth: string | null): string {
  if (!componentId || !lines || joiningDate === undefined) return '';
  const today = companyToday();
  const ofComponent = lines.filter((l) => l.componentId === componentId);
  if (ofComponent.length > 0) {
    // The server sends them oldest first.
    return ofComponent.every((l) => l.state === 'UPCOMING') ? ofComponent[0].effectiveFrom.slice(0, 10) : today;
  }
  const monthStart = `${runMonth ?? today.slice(0, 7)}-01`;
  return joiningDate && joiningDate > monthStart ? joiningDate : monthStart;
}

type PayLinesProps = { employeeId: string; employeeName: string; joiningDate: string | null | undefined; runMonth: string | null; hourly: boolean; isOwn: boolean };

function PayLines({ employeeId, employeeName, joiningDate, runMonth, hourly, isOwn }: PayLinesProps) {
  const lines = useEmployeeStructure(employeeId);
  const canManage = useAuthStore((s) => hasPermission(s.user, 'payroll:manage')) && !isOwn;
  const [ending, setEnding] = useState<StructureLine | null>(null);
  // Hidden while the page was open: the amounts loaded before go too.
  if (getApiErrorCode(lines.error) === 'PAY_HIDDEN') return <PayIsHidden />;
  const columns: Column<StructureLine>[] = [
    { key: 'component', header: 'Component', cell: (row) => <>{row.component.name} <span className="hr-foot text-hr-muted">{row.component.code}</span></> },
    { key: 'type', header: 'Type', width: 100, cell: (row) => <span className="text-hr-muted">{row.component.type === 'EARNING' ? 'Earning' : 'Deduction'}</span> },
    { key: 'amount', header: 'Amount', width: 150, right: true, cell: (row) => <>{rupees(row.amount)}{row.payType === 'HOURLY' && <span className="text-hr-muted"> per hour</span>}</> },
    { key: 'from', header: 'From', width: 110, cell: (row) => <span className="text-hr-muted">{formatDate(row.effectiveFrom)}</span> },
    { key: 'to', header: 'Last day', width: 110, cell: (row) => <span className="text-hr-muted">{row.effectiveTo ? formatDate(row.effectiveTo) : 'No end'}</span> },
    { key: 'state', header: 'When', width: 110, cell: (row) => <Badge status={STATE[row.state]} /> },
    ...(canManage ? [{
      key: 'actions', header: <span className="sr-only">Actions</span>, width: 90, right: true,
      cell: (row: StructureLine) => (row.state === 'ENDED' ? null : <Button look="tertiary" size="small" aria-label={`Remove ${row.component.name} from ${formatDate(row.effectiveFrom)}`} onClick={() => setEnding(row)}>Remove</Button>),
    }] : []),
  ];
  return (
    <>
      <Loaded query={lines}>
        {(rows) => (rows.length
          ? <DataTable caption={`Pay lines of ${employeeName}`} columns={columns} rows={rows} rowKey={(row) => row.id} />
          : <EmptyState icon="file" title="No pay lines yet" body={canManage ? `${employeeName} gets no payslip without them. Set the first line below.` : `${employeeName} gets no payslip without them.`} />)}
      </Loaded>
      {isOwn && <Note icon="info">These are your own pay lines. Only the Owner can change them.</Note>}
      {canManage && <SetLineCard employeeId={employeeId} lines={lines.data} joiningDate={joiningDate} runMonth={runMonth} hourly={hourly} />}
      {ending && <EndPayLineDialog line={ending} employeeName={employeeName} onClose={() => setEnding(null)} />}
    </>
  );
}

/** `effectiveFrom` is null until someone changes the date: the box then shows the suggested one. */
const BLANK: { componentId: string; amount: string; effectiveFrom: string | null } = { componentId: '', amount: '', effectiveFrom: null };

function SetLineCard({ employeeId, lines, joiningDate, runMonth, hourly }: Omit<PayLinesProps, 'employeeName' | 'isOwn'> & { lines: StructureLine[] | undefined }) {
  const components = useSalaryComponents();
  const setup = usePaySetup().data;
  const addLine = useAddStructureLine(employeeId);
  const [draft, setDraft] = useState(BLANK);
  const [errors, setErrors] = useState<{ componentId?: string; amount?: string; effectiveFrom?: string }>({});
  const fields = useRef<HTMLDivElement>(null);
  const effectiveFrom = draft.effectiveFrom ?? suggestedFrom(draft.componentId, lines, joiningDate, runMonth);
  const set = (patch: Partial<typeof draft>) => setDraft((now) => ({ ...now, ...patch }));
  const component = components.data?.find((c) => c.id === draft.componentId);
  // The new payroll takes every deduction per month.
  const isPerHour = hourly && !(setup && component?.type === 'DEDUCTION');

  /** Why a line that was just set has a last day already. */
  function endOf({ effectiveTo }: StructureLine): string {
    if (!effectiveTo) return '';
    const until = ` to ${formatDate(effectiveTo)}`;
    if (component?.kind === 'OLD_STATUTORY') {
      // It can end with the older payroll. While the new one is switched off, the page does not know whether it was started.
      if (!setup) return until;
      if (setup.firstMonth && effectiveTo.slice(0, 10) === dayBefore(`${setup.firstMonth}-01`)) return `${until}, the last day before the new payroll`;
    }
    return `${until}, when the next amount follows`;
  }

  async function add() {
    const amount = draft.amount.trim() === '' ? NaN : Number(draft.amount);
    const next: typeof errors = {};
    if (!component) next.componentId = 'Pick a component';
    if (Number.isNaN(amount) || amount < 0) next.amount = 'Type the amount';
    else if (amount === 0 && component?.type === 'DEDUCTION') next.amount = 'A deduction must be more than 0';
    const dateProblem = effectiveFrom ? yearProblem(effectiveFrom, FIRST_PAYROLL_YEAR) : 'Choose the first day it is paid';
    if (dateProblem) next.effectiveFrom = dateProblem;
    Object.assign(next, unfinishedInputs(fields.current));
    setErrors(next);
    if (!component || Object.keys(next).length > 0) return;
    try {
      const saved = await addLine.mutateAsync({ componentId: draft.componentId, amount, effectiveFrom });
      // The switch can have changed since the page was loaded. Then the amount counts in another way than the box said.
      const isOther = saved?.payType && saved.payType !== (isPerHour ? 'HOURLY' : 'MONTHLY');
      const how = isOther ? (saved.payType === 'HOURLY' ? ' per hour' : ' per month') : '';
      showActionSuccess({ message: `${component.name} set${how} from ${formatDate(effectiveFrom)}${saved ? endOf(saved) : ''}` });
      setDraft(BLANK);
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'Could not set the pay line') });
    }
  }

  return (
    <Card className="p-5">
      <form noValidate onSubmit={(event) => { event.preventDefault(); if (!addLine.isPending) void add(); }}>
        <h2 className="hr-headline">Set a pay line</h2>
        <div ref={fields} className="mt-4 flex flex-wrap items-start gap-3">
          <SelectField
            label="Component"
            placeholder="Choose a component"
            value={draft.componentId}
            onChange={(componentId) => set({ componentId })}
            options={(components.data ?? []).filter((c) => c.isActive).map((c) => ({ value: c.id, label: `${c.name} (${c.type === 'EARNING' ? 'earning' : 'deduction'})` }))}
            className="min-w-[220px] flex-1"
            error={errors.componentId}
          />
          <TextField label={isPerHour ? 'Amount per hour' : 'Amount per month'} name="amount" type="number" min="0" step="0.01" placeholder="0" value={draft.amount} onChange={(amount) => set({ amount })} className="w-[180px]" error={errors.amount} />
          <TextField label="From" name="effectiveFrom" type="date" required value={effectiveFrom} onChange={(from) => set({ effectiveFrom: from })} className="w-[220px]" error={errors.effectiveFrom} />
          <Button type="submit" className="sm:mt-[25px]" busy={addLine.isPending && 'Saving'}>Set pay line</Button>
        </div>
        <p className="hr-foot mt-4 text-hr-muted">From is the first day it is paid. An older amount of the same component stops the day before.</p>
        {components.isError && <div className="mt-4"><LoadProblem what="list of components" error={components.error} onRetry={() => void components.refetch()} /></div>}
      </form>
    </Card>
  );
}
