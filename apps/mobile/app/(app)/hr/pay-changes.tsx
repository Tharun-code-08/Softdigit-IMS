import { StyleSheet } from 'react-native';
import { HrPayChanges } from '@/components/hr/HrPayChanges';
import { HrNewPayroll } from '@/components/hr/HrPayrollGate';
import { Screen } from '@/components/ui';

/** Changes of pay and accounts that count only once the Owner has said yes. */
export default function HrPayChangesScreen() {
  return (
    <Screen style={styles.screen}>
      <HrNewPayroll page="changes">{() => <HrPayChanges />}</HrNewPayroll>
    </Screen>
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 } });
