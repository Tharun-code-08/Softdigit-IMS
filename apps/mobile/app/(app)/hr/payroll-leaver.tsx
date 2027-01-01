import { StyleSheet } from 'react-native';
import { HrLeaverRun } from '@/components/hr/HrOtherRuns';
import { HrPayrollStarted } from '@/components/hr/HrPayrollGate';
import { Screen } from '@/components/ui';
import { useHrAddress } from '@/hooks/use-hr-address';
import { ID } from '@/lib/hr/address';

/** Starts the run for the last pay of one person, for whoever changes payroll, once the new payroll has its first month. `person`: left out, nobody is chosen yet. */
export default function HrPayrollLeaverScreen() {
  const { person = '' } = useHrAddress({ person: ID }).asked;
  return (
    <Screen style={styles.screen}>
      <HrPayrollStarted page="otherRun">{() => <HrLeaverRun key={person} employeeId={person} />}</HrPayrollStarted>
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
});
