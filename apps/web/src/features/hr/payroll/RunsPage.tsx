import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { usePaySetup } from '@/hooks/use-pay-setup';
import { useAllPayrollRuns, useCreatePayrollRun, usePayrollRuns, type ListedRun, type PayrollRun } from '@/hooks/use-payroll';
import { showActionError, showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { hasPermission } from '@/lib/permissions';
import { isOwnerUser } from '@/lib/roles';
import { useAuthStore } from '@/store/authStore';
import { Badge, Button, ButtonLink, EmptyState } from '../ui/basics';
import { SelectField } from '../ui/fields';
import { Loaded, PageHeader } from '../ui/page';
import type { StatusName } from '../ui/status';
import { DataTable, type Column } from '../ui/table';
import { formatDay, MONTH_OPTIONS } from '../data/dates';
import { companyToday, monthOf, noTotalText, periodLabel, runPath, rupees } from './payroll-format';
import { OwnRunButton } from './OwnRunButton';
import { PayrollTabs } from './PayrollTabs';

export const RUN_STATUS: Record<PayrollRun['status'], StatusName> = { DRAFT: 'run-draft', REVIEW: 'run-review', APPROVED: 'run-approved', PAID: 'run-paid' };

const COLUMNS: Column<ListedRun>[] = [
  {
    key: 'period', header: 'Period',
    cell: (run) => (
      <>
        {periodLabel(run)} {run.ownerOnly && <Badge status="owner-run" />}
        {run.netTotal === null && <span className="hr-foot mt-1 block text-hr-muted">{noTotalText(run.hiddenSinceCount)}</span>}
      </>
    ),
  },
  { key: 'status', header: 'Status', width: 140, cell: (run) => <Badge status={run.status === 'APPROVED' && run.paid === 'PART' ? 'run-part' : RUN_STATUS[run.status]} /> },
  { key: 'staff', header: 'Staff', width: 80, right: true, cell: (run) => run.employeeCount ?? '—' },
  { key: 'gross', header: 'Gross', width: 140, right: true, cell: (run) => rupees(run.grossTotal) },
  { key: 'net', header: 'Net', width: 140, right: true, cell: (run) => rupees(run.netTotal) },
  {
    key: 'actions', header: <span className="sr-only">Actions</span>, width: 90, right: true,
    cell: (run) => <ButtonLink look="secondary" size="small" to={runPath(run)} aria-label={`Open ${run.ownerOnly ? 'your own run of ' : ''}${periodLabel(run)}`}>Open</ButtonLink>,
  },
];
const isLate = ({ payDue, status, paid }: ListedRun) => !!payDue && status === 'APPROVED' && paid !== undefined && paid !== 'ALL' && payDue < companyToday();
/** Before there are payments nobody is told to pay by a run. */
const dueColumn = (hasPayments: boolean): Column<ListedRun> => ({
  key: 'due', header: hasPayments ? 'Pay by' : 'Salaries due', width: 140,
  cell: (run) => run.payDue && <span className={isLate(run) ? 'text-hr-danger' : undefined}>{formatDay(run.payDue)}</span>,
});

export function RunsPage() {
  const navigate = useNavigate();
  const canManage = useAuthStore((s) => hasPermission(s.user, 'payroll:manage'));
  const isOwner = useAuthStore((s) => isOwnerUser(s.user));
  const runs = usePayrollRuns();
  // Also while the new payroll is switched off, because nobody else can tell the Owner of these runs.
  const all = useAllPayrollRuns(isOwner);
  return (
    <>
      <PageHeader crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Payroll', to: '/hr/payroll' }, { label: 'Runs' }]} title="Payroll" subtitle="One run for each month, newest first." />
      <PayrollTabs />
      {canManage && <StartRun runs={runs.data ?? []} own={all.data?.filter(({ ownerOnly }) => ownerOnly)} />}
      <Loaded query={isOwner ? all : runs}>
        {(listed) => (listed.length
          ? <DataTable caption="Payroll runs" columns={listed.some(({ payDue }) => payDue) ? [...COLUMNS.slice(0, 2), dueColumn(listed.some(({ paid }) => paid !== undefined)), ...COLUMNS.slice(2)] : COLUMNS} rows={listed} rowKey={(run) => run.id} onOpen={(run) => navigate(runPath(run))} />
          : <EmptyState icon="file" title="No runs yet" body={canManage ? 'Start your first run for a month.' : 'They are listed here once somebody starts one.'} />)}
      </Loaded>
    </>
  );
}

/** `own`: the runs of the Owner. Undefined for everybody else, and while nobody knows them. */
function StartRun({ runs, own }: { runs: ListedRun[]; own: ListedRun[] | undefined }) {
  const navigate = useNavigate();
  const createRun = useCreatePayrollRun();
  const [today] = useState(() => companyToday());
  const [month, setMonth] = useState(today.slice(5, 7));
  const [year, setYear] = useState(today.slice(0, 4));
  const thisYear = Number(today.slice(0, 4));
  const chosen = { periodYear: Number(year), periodMonth: Number(month) };
  const asked = `${year}-${month}`;
  const exists = runs.some((run) => monthOf(run) === asked);
  const isOwner = useAuthStore((s) => isOwnerUser(s.user));
  const firstMonth = usePaySetup('', isOwner).data?.firstMonth;
  const ownRun = own?.find((run) => monthOf(run) === asked);

  async function start() {
    try {
      const run = await createRun.mutateAsync(chosen);
      showActionSuccess({ message: `${periodLabel(chosen)} run started` });
      navigate(runPath(run));
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'Could not start the run') });
    }
  }

  return (
    <div className="flex flex-wrap items-end gap-3">
      <SelectField label="Month" value={month} onChange={setMonth} options={MONTH_OPTIONS} className="w-[180px]" />
      <SelectField label="Year" value={year} onChange={setYear} options={[thisYear - 1, thisYear, thisYear + 1].map((n) => ({ value: String(n), label: String(n) }))} className="w-[130px]" />
      {exists
        ? <ButtonLink look="secondary" to={runPath(chosen)}>Open this run</ButtonLink>
        : <Button icon="plus" busy={createRun.isPending && 'Starting'} onClick={() => void start()}>Start a run</Button>}
      {own && firstMonth && asked >= firstMonth && <OwnRunButton month={chosen} run={ownRun} />}
    </div>
  );
}
