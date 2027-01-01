import { StyleSheet } from 'react-native';
import { HrPayrollGate } from '@/components/hr/HrPayrollGate';
import { HrPayScroll } from '@/components/hr/HrPayScroll';
import { HrPersonField } from '@/components/hr/HrPeople';
import { EmptyState, Screen } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { salaryPath } from '@/lib/hr/hr-pages';
import { openHrAddress } from '@/lib/hr/open-page';

/** Choosing whose pay to look at: the pay lines themselves stand on the page of the person. */
export default function HrPayStructuresScreen() {
  return (
    <Screen style={styles.screen}>
      <HrPayrollGate page="structures">{() => <Choose />}</HrPayrollGate>
    </Screen>
  );
}

function Choose() {
  const { holds } = useHrRights();
  if (!holds('employee:read')) return <EmptyState icon="lock-closed-outline" message="Staff records are for the people who may see them." />;
  return (
    <HrPayScroll>
      {/* Archived people too: somebody who left this month may still need a pay line. */}
      <HrPersonField label="Employee" state="all" value={null} onChange={(person) => (person ? openHrAddress(salaryPath(person.id)) : undefined)} />
      <EmptyState icon="people-outline" title="Choose an employee" message="Type a name or a number to see what the person is paid." />
    </HrPayScroll>
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 } });
