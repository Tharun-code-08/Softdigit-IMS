import { StyleSheet } from 'react-native';
import { useIsFocused } from 'expo-router';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { HrDue } from '@/components/hr/HrDue';
import { HrNewPayroll } from '@/components/hr/HrPayrollGate';
import { EmptyState, Screen } from '@/components/ui';
import { useHrAddress } from '@/hooks/use-hr-address';
import { useHrDues } from '@/hooks/use-hr-pay-dues';
import { getApiErrorMessage } from '@/lib/api-error';
import { DUE_ID, DUE_WORDS } from '@/lib/hr/due-text';
import { DUES_PATH } from '@/lib/hr/hr-pages';
import { returnToHrAddress } from '@/lib/hr/open-page';

/** One due, by its `id`, such as PF-2027-01. */
export default function HrPayDueScreen() {
  return (
    <Screen style={styles.screen}>
      <HrNewPayroll page="dues" hasTabs={false}>{() => <OneDue />}</HrNewPayroll>
    </Screen>
  );
}

const ADDRESS = { id: DUE_ID } as const;

function OneDue() {
  const { asked: { id } } = useHrAddress(ADDRESS);
  const query = useHrDues(useIsFocused());
  if (query.data === undefined) return query.isError ? <ErrorState message={getApiErrorMessage(query.error, 'Could not load this due.')} onRetry={() => void query.refetch()} /> : <DetailSkeleton />;
  const due = query.data.find((one) => one.id === id);
  if (!due) return <EmptyState icon="document-text-outline" title="This due is not there" message={DUE_WORDS.gone} actionLabel="Open registers and dues" onAction={() => returnToHrAddress(DUES_PATH)} />;
  return <HrDue key={due.id} due={due} query={query} />;
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
});
