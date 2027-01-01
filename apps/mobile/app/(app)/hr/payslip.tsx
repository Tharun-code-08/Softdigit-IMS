import { StyleSheet } from 'react-native';
import { useIsFocused } from 'expo-router';
import { HrPayrollGate } from '@/components/hr/HrPayrollGate';
import { HrFullPayslip, HrOldPayslip } from '@/components/hr/HrPayslipOfRun';
import { HrRunLoaded } from '@/components/hr/HrRunLoaded';
import { EmptyState, Screen } from '@/components/ui';
import { useHrAddress } from '@/hooks/use-hr-address';
import { usePayRights } from '@/hooks/use-hr-payroll';
import { ID } from '@/lib/hr/address';
import { isFullRun, type PayrollRun } from '@/lib/hr/run-types';
import { noSlipText, slipOf } from '@/lib/hr/run-view';

/** One payslip of a run, with what each line comes from. `run`: as the `id` of its page. `person`: or the id of the payslip, where somebody has several in the run. */
export default function HrPayslipScreen() {
  const isInFront = useIsFocused();
  const { run: address, person } = useHrAddress({ run: ID, person: ID }).asked;
  return (
    <Screen style={styles.screen}>
      <HrPayrollGate page="run">
        {(setup) => (address && person
          ? <HrRunLoaded address={address} isInFront={isInFront}>{(run, isFresh) => <Payslip run={run} person={person} isFresh={isFresh} isOff={setup === null} />}</HrRunLoaded>
          : <EmptyState icon="document-text-outline" message="This link does not name a payslip. Open the payslip from its payroll run." />)}
      </HrPayrollGate>
    </Screen>
  );
}

function Payslip({ run, person, isFresh, isOff }: { run: PayrollRun; person: string; isFresh: boolean; isOff: boolean }) {
  const { isOwner } = usePayRights();
  if (isFullRun(run)) {
    const slip = slipOf(run.payslips, person, run.month);
    if (slip) return <HrFullPayslip run={run} slip={slip} isFresh={isFresh} isOff={isOff} />;
  } else {
    const slip = slipOf(run.payslips ?? [], person, run.month);
    if (slip) return <HrOldPayslip run={run} slip={slip} isFresh={isFresh} />;
  }
  return <EmptyState icon="document-text-outline" message={noSlipText(run, isOwner)} />;
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
});
