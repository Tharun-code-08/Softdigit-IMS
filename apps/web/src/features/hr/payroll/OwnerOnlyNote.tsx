import { useQuery } from '@tanstack/react-query';
import { fetchAllEmployees } from '@/hooks/use-employees';
import { usePaySetup } from '@/hooks/use-pay-setup';
import { useAllPayrollRuns, type FullRun, type Payslip } from '@/hooks/use-payroll';
import { hasPermission } from '@/lib/permissions';
import { isOwnerUser } from '@/lib/roles';
import { useAuthStore } from '@/store/authStore';
import { PAY_HIDDEN_NOTE } from '../employees/form-link';
import { Banner, Card, EmptyState, LoadProblem, TextLink } from '../ui/basics';
import { OwnRunButton } from './OwnRunButton';
import { isOtherRun, monthOf, people } from './payroll-format';

/** In place of the pay of one person that the Owner has hidden. */
export const PayIsHidden = () => <EmptyState icon="lock" title="Pay is hidden" body={PAY_HIDDEN_NOTE} />;

/** The people of the month whose pay only the Owner sees: how many for everybody else, and who for the Owner. */
export function OwnerOnlyNote({ count, payslips, run }: { count: number; payslips: Payslip[]; /** Of the new payroll, where the Owner pays them with a run of their own. */ run?: FullRun }) {
  const isOwner = useAuthStore((s) => isOwnerUser(s.user));
  // Somebody was hidden after the approval: their payslip is in this run, and nobody else is shown it.
  const since = run?.hiddenSinceCount ?? 0;
  if (!isOwner && since > 0) return <Banner tone="neutral" icon="lock" title={`The pay of ${people(since)} of this run is with the Owner.`} />;
  if (count === 0) return null;
  if (isOwner) return <HiddenPeople count={count} payslips={payslips} run={run} />;
  return <Banner tone="neutral" icon="lock" title={`${people(count)} ${count === 1 ? 'is' : 'are'} in the Owner's run`} message="Only the Owner sees this pay, so it is not in the payslips and totals here." />;
}

function OwnRun({ run }: { run: FullRun }) {
  const canManage = useAuthStore((s) => hasPermission(s.user, 'payroll:manage'));
  const all = useAllPayrollRuns();
  const isOn = !!usePaySetup().data;
  const own = all.data?.find((one) => one.ownerOnly && !isOtherRun(one) && monthOf(one) === monthOf(run));
  // While the new payroll is switched off a run can be opened, and none started.
  if (!all.data || !canManage || (!own && !isOn)) return null;
  return <OwnRunButton small month={{ periodYear: run.periodYear, periodMonth: run.periodMonth }} run={own} />;
}

function HiddenPeople({ count, payslips, run }: { count: number; payslips: Payslip[]; run?: FullRun }) {
  // The run says only how many. Under "employees", so hiding or showing somebody's pay loads it again.
  const everybody = useQuery({ queryKey: ['employees', 'pay-hidden'], queryFn: async () => (await fetchAllEmployees({ state: 'all' })).filter((employee) => employee.payHidden) });
  // A run that was paid before somebody's pay was hidden keeps their payslip.
  const hidden = (everybody.data ?? []).filter(({ id }) => !payslips.some(({ employeeId }) => employeeId === id));
  return (
    <Card data-testid="pay-hidden" className="p-5">
      <h2 className="hr-headline">{run ? `${people(count)} whose pay you hid ${count === 1 ? 'is' : 'are'} not in this run` : `${people(count)} of this month, whose pay you hid, ${count === 1 ? 'is' : 'are'} not in this run`}</h2>
      <p className="hr-sub mb-3 mt-1 text-hr-muted">Nobody else sees their names here. {run ? 'They belong into your own run.' : 'No payroll run pays them: you pay them yourself, outside the website.'}</p>
      {everybody.isLoadingError && <LoadProblem what="list of people" error={everybody.error} onRetry={() => void everybody.refetch()} />}
      {hidden.length > count && <p className="hr-sub">Everybody whose pay you hid and who has no payslip here, also people who were not employed in this month:</p>}
      <ul className="hr-sub max-h-60 list-disc space-y-1 overflow-y-auto pl-5">
        {hidden.map(({ id, name, employeeCode }) => (
          <li key={id}><TextLink to={`/hr/employees/${encodeURIComponent(id)}?tab=bank`}>{name}</TextLink> <span className="text-hr-muted">({employeeCode})</span></li>
        ))}
      </ul>
      {run && <div className="mt-3"><OwnRun run={run} /></div>}
    </Card>
  );
}
