import { HrGiveAdvance } from '@/components/hr/HrGiveAdvance';
import { STAFF_ONLY } from '@/components/hr/HrEmployeePage';
import { HrPayrollStarted } from '@/components/hr/HrPayrollGate';
import { EmptyState, Screen } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';

/** Writes down an advance that somebody was given, for whoever changes payroll, once the new payroll has its first month. Whoever may not see the staff cannot choose anybody. */
export default function HrPayAdvanceGiveScreen() {
  const { holds } = useHrRights();
  if (!holds('employee:read')) return <Screen><EmptyState icon="lock-closed-outline" message={STAFF_ONLY} /></Screen>;
  return <HrPayrollStarted page="giveAdvance" hasTabs={false}>{() => <HrGiveAdvance />}</HrPayrollStarted>;
}
