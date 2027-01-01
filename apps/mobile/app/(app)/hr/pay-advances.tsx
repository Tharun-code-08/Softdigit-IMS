import { StyleSheet } from 'react-native';
import { HrAdvances } from '@/components/hr/HrAdvances';
import { HrNewPayroll } from '@/components/hr/HrPayrollGate';
import { Screen } from '@/components/ui';

/** Advances, and what else people owe the company. `show=all`: also what is closed. */
export default function HrPayAdvancesScreen() {
  return (
    <Screen style={styles.screen}>
      <HrNewPayroll page="advances">{({ firstMonth }) => <HrAdvances hasStarted={firstMonth !== null} />}</HrNewPayroll>
    </Screen>
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 } });
