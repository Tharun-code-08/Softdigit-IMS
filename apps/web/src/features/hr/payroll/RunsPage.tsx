import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useCreatePayrollRun, usePayrollRuns, type ListedRun, type PayrollRun } from '@/hooks/use-payroll';
import { showActionError, showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { Badge, Button, ButtonLink, EmptyState } from '../ui/basics';
import { SelectField } from '../ui/fields';
import { Loaded, PageHeader } from '../ui/page';
import type { StatusName } from '../ui/status';
import { DataTable, type Column } from '../ui/table';
import { formatDay, MONTH_OPTIONS } from '../data/dates';
import { companyToday, monthOf, noTotalText, periodLabel, runPath, rupees } from './payroll-format';
import { PayrollTabs } from './PayrollTabs';

export const RUN_STATUS: Record<PayrollRun['status'], StatusName> = { DRAFT: 'run-draft', REVIEW: 'run-review', APPROVED: 'run-approved', PAID: 'run-paid' };

const COLUMNS: Column<ListedRun>[] = [
  {
    key: 'period', header: 'Period',
    cell: (run) => (
      <>
        {periodLabel(run)}
        {run.netTotal === null && <span className="hr-foot mt-1 block text-hr-muted">{noTotalText(run.ownerOnlyCount)}</span>}
      </>
    ),
  },
  { key: 'status', header: 'Status', width: 140, cell: (run) => <Badge status={RUN_STATUS[run.status]} /> },
  { key: 'staff', header: 'Staff', width: 80, right: true, cell: (run) => run.employeeCount ?? '—' },
  { key: 'gross', header: 'Gross', width: 140, right: true, cell: (run) => rupees(run.grossTotal) },
  { key: 'net', header: 'Net', width: 140, right: true, cell: (run) => rupees(run.netTotal) },
  {
    key: 'actions', header: <span className="sr-only">Actions</span>, width: 90, right: true,
    cell: (run) => <ButtonLink look="secondary" size="small" to={runPath(run)} aria-label={`Open ${periodLabel(run)}`}>Open</ButtonLink>,
  },
];
const DUE: Column<ListedRun> = { key: 'due', header: 'Salaries due', width: 140, cell: ({ payDue }) => payDue && formatDay(payDue) };

export function RunsPage() {
  const navigate = useNavigate();
  const canManage = useAuthStore((s) => hasPermission(s.user, 'payroll:manage'));
  const runs = usePayrollRuns();
  return (
    <>
      <PageHeader crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Payroll', to: '/hr/payroll' }, { label: 'Runs' }]} title="Payroll" subtitle="One run for each month, newest first." />
      <PayrollTabs />
      {canManage && <StartRun runs={runs.data ?? []} />}
      <Loaded query={runs}>
        {(all) => (all.length
          ? <DataTable caption="Payroll runs" columns={all.some(({ payDue }) => payDue) ? [...COLUMNS.slice(0, 2), DUE, ...COLUMNS.slice(2)] : COLUMNS} rows={all} rowKey={(run) => run.id} onOpen={(run) => navigate(runPath(run))} />
          : <EmptyState icon="file" title="No runs yet" body={canManage ? 'Start your first run for a month.' : 'They are listed here once somebody starts one.'} />)}
      </Loaded>
    </>
  );
}

function StartRun({ runs }: { runs: ListedRun[] }) {
  const navigate = useNavigate();
  const createRun = useCreatePayrollRun();
  const [today] = useState(() => companyToday());
  const [month, setMonth] = useState(today.slice(5, 7));
  const [year, setYear] = useState(today.slice(0, 4));
  const thisYear = Number(today.slice(0, 4));
  const chosen = { periodYear: Number(year), periodMonth: Number(month) };
  const exists = runs.some((run) => monthOf(run) === `${year}-${month}`);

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
    </div>
  );
}
