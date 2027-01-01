import { RefreshControl, ScrollView, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { HrNotUpToDate } from '@/components/hr/HrParts';
import { HrRoles } from '@/components/hr/HrRoles';
import { EmptyState, Screen } from '@/components/ui';
import { useHrRoles } from '@/hooks/use-hr-roles';
import { getApiErrorMessage } from '@/lib/api-error';
import { ROLES_TEXT } from '@/lib/hr/role-text';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing } from '@/theme';

/** Who works for HR, and who sees salaries. For the Owner alone; the server checks it too. */
export default function HrRolesScreen() {
  const isOwner = useAuthStore((s) => s.user?.role === 'OWNER');
  return (
    <Screen style={styles.screen}>
      {isOwner ? <Loaded /> : <EmptyState icon="lock-closed-outline" title="This page is for the Owner" message={ROLES_TEXT.ownerOnly} />}
    </Screen>
  );
}

function Loaded() {
  const query = useHrRoles(true);
  const insets = useSafeAreaInsets();
  const { data: roles } = query;
  if (!roles) return query.isError ? <ErrorState message={getApiErrorMessage(query.error, 'Could not load the roles.')} onRetry={() => void query.refetch()} /> : <DetailSkeleton />;
  return (
    <ScrollView
      contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}
      refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} tintColor={colors.primary} />}
    >
      <HrNotUpToDate query={query} />
      <HrRoles roles={roles} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 0 },
  content: { padding: spacing.base, gap: spacing.md },
});
