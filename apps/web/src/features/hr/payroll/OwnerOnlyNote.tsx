import { useQuery } from '@tanstack/react-query';
import { fetchAllEmployees } from '@/hooks/use-employees';
import type { Payslip } from '@/hooks/use-payroll';
import { isOwnerUser } from '@/lib/roles';
import { useAuthStore } from '@/store/authStore';
import { PAY_HIDDEN_NOTE } from '../employees/form-link';
import { Banner, Card, EmptyState, LoadProblem, TextLink } from '../ui/basics';
import { people } from './payroll-format';

/** In place of the pay of one person that the Owner has hidden. */
export const PayIsHidden = () => <EmptyState icon="lock" title="Pay is hidden" body={PAY_HIDDEN_NOTE} />;

/** The people of the month whose pay only the Owner sees: how many for everybody else, and who for the Owner. */
export function OwnerOnlyNote({ count, payslips }: { count: number; payslips: Payslip[] }) {
  const isOwner = useAuthStore((s) => isOwnerUser(s.user));
  if (count === 0) return null;
  if (isOwner) return <HiddenPeople count={count} payslips={payslips} />;
  return <Banner tone="neutral" icon="lock" title={`${people(count)} ${count === 1 ? 'is' : 'are'} in the Owner's run`} message="Only the Owner sees this pay, so it is not in the payslips and totals here." />;
}

function HiddenPeople({ count, payslips }: { count: number; payslips: Payslip[] }) {
  // The run says only how many. Under "employees", so hiding or showing somebody's pay loads it again.
  const everybody = useQuery({ queryKey: ['employees', 'pay-hidden'], queryFn: async () => (await fetchAllEmployees({ state: 'all' })).filter((employee) => employee.payHidden) });
  // A run that was paid before somebody's pay was hidden keeps their payslip.
  const hidden = (everybody.data ?? []).filter(({ id }) => !payslips.some(({ employeeId }) => employeeId === id));
  return (
    <Card data-testid="pay-hidden" className="p-5">
      <h2 className="hr-headline">{people(count)} of this month, whose pay you hid, {count === 1 ? 'is' : 'are'} not in this run</h2>
      <p className="hr-sub mb-3 mt-1 text-hr-muted">Nobody else sees their names here. No payroll run pays them: you pay them yourself, outside the website.</p>
      {everybody.isLoadingError && <LoadProblem what="list of people" error={everybody.error} onRetry={() => void everybody.refetch()} />}
      {hidden.length > count && <p className="hr-sub">Everybody whose pay you hid and who has no payslip here, also people who were not employed in this month:</p>}
      <ul className="hr-sub max-h-60 list-disc space-y-1 overflow-y-auto pl-5">
        {hidden.map(({ id, name, employeeCode }) => (
          <li key={id}><TextLink to={`/hr/employees/${encodeURIComponent(id)}?tab=bank`}>{name}</TextLink> <span className="text-hr-muted">({employeeCode})</span></li>
        ))}
      </ul>
    </Card>
  );
}
