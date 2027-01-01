import { HrGiveAdvance } from '@/components/hr/HrGiveAdvance';
import { HrPayrollStarted } from '@/components/hr/HrPayrollGate';

/** Writes down an advance that somebody was given, for whoever changes payroll, once the new payroll has its first month. */
export default function HrPayAdvanceGiveScreen() {
  return <HrPayrollStarted page="giveAdvance" hasTabs={false}>{() => <HrGiveAdvance />}</HrPayrollStarted>;
}
