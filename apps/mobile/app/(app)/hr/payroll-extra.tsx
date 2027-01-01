import { StyleSheet } from 'react-native';
import { HrExtraRun } from '@/components/hr/HrOtherRuns';
import { HrPayrollStarted } from '@/components/hr/HrPayrollGate';
import { EmptyState, Screen } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';

/** Starts a run beside the monthly one, for some people. Whoever may not see the employees cannot choose any. */
export default function HrPayrollExtraScreen() {
  const { holds } = useHrRights();
  return (
    <Screen style={styles.screen}>
      <HrPayrollStarted page="otherRun">
        {({ firstMonth }) => (holds('employee:read') ? <HrExtraRun firstMonth={firstMonth} /> : <EmptyState icon="lock-closed-outline" message="Staff records are for the people who may see them." />)}
      </HrPayrollStarted>
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
});
