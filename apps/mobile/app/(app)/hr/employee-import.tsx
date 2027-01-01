import { ScrollView, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { HrPeopleImport } from '@/components/hr/HrPeopleImport';
import { EmptyState, Screen } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrSettingKeys } from '@/hooks/use-hr-setup';
import { usePlan } from '@/hooks/use-plan';
import { getApiErrorMessage } from '@/lib/api-error';
import { IMPORT_TEXT } from '@/lib/hr/people-import';
import { isReadOnlyPlan, readOnlyWords } from '@/lib/plan-facts';
import { spacing } from '@/theme';

/** Many new people at once from an Excel file, for the Owner and HR. */
export default function HrEmployeeImportScreen() {
  const { holds, changePeople } = useHrRights();
  const plan = usePlan();
  const mayAdd = holds('employee:write') && changePeople;
  return (
    <Screen style={styles.screen}>
      {!mayAdd ? <EmptyState icon="lock-closed-outline" title="You can look, but not change" message="Only the Owner and HR can change staff records." />
        : isReadOnlyPlan(plan) ? <EmptyState icon="lock-closed-outline" title="Your workspace is read-only" message={readOnlyWords(plan?.reason ?? null)} />
        : <Import />}
    </Screen>
  );
}

function Import() {
  // It has the switch of the settings.
  const settings = useHrSettingKeys();
  const insets = useSafeAreaInsets();
  if (!settings.data) return settings.isError ? <ErrorState message={getApiErrorMessage(settings.error, 'Could not open the import.')} onRetry={() => void settings.refetch()} /> : <DetailSkeleton />;
  if (settings.data.length === 0) return <EmptyState icon="people-outline" title={IMPORT_TEXT.offTitle} message={IMPORT_TEXT.off} />;
  return (
    <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}>
      <HrPeopleImport />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 0 },
  content: { padding: spacing.base, gap: spacing.md },
});
