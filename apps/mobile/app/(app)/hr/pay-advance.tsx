import { StyleSheet } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { HrOwedEntry } from '@/components/hr/HrOwedEntry';
import { HrNewPayroll } from '@/components/hr/HrPayrollGate';
import { EmptyState, Screen } from '@/components/ui';

/** One advance, or something else that is owed, by its `id`. */
export default function HrPayAdvanceScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  return (
    <Screen style={styles.screen}>
      <HrNewPayroll page="advances" hasTabs={false}>
        {() => (id ? <HrOwedEntry key={id} id={id} /> : <EmptyState icon="document-text-outline" message="This link does not name an advance. Open it from the list of advances." />)}
      </HrNewPayroll>
    </Screen>
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 } });
