import { useState, type ReactNode } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DetailField } from '@/components/DetailField';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { HrNotUpToDate, HrSection, HrStatuses, HrText } from '@/components/hr/HrParts';
import { Card, EmptyState, Screen } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrEmployee } from '@/hooks/use-hr-employees';
import { getApiErrorMessage } from '@/lib/api-error';
import { recordMarks, type Fact } from '@/lib/hr/employee-record';
import type { Employee } from '@/lib/hr/employee-types';
import { hrKeys } from '@/lib/hr/hr-keys';
import { employeePage } from '@/lib/hr/hr-pages';
import type { HrRight } from '@/lib/hr/hr-rights';
import { colors, radius, spacing, typography } from '@/theme';

/** For whoever sees pay and may not see the staff: a role can have the one without the other. */
export const STAFF_ONLY = 'Staff records are for the people who may see them.';

/** A page about one person of the staff, whose `id` stands in the address. What a window over it needs stands in `children`. */
export function HrEmployeePage({ needs = 'employee:read', refused = STAFF_ONLY, children }: {
  /** Besides the right to see the staff, without which the server does not say whom the page is about. */
  needs?: HrRight;
  /** For whoever does not have the right. */
  refused?: string;
  children: (employee: Employee) => ReactNode;
}) {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { holds } = useHrRights();
  if (!holds(needs) || !holds('employee:read')) return <Screen><EmptyState icon="lock-closed-outline" message={holds(needs) ? STAFF_ONLY : refused} /></Screen>;
  if (!id) return <Screen><EmptyState icon="people-outline" message="This link does not name a person. Open the person from Employees." /></Screen>;
  return <Loaded key={id} id={id}>{children}</Loaded>;
}

function Loaded({ id, children }: { id: string; children: (employee: Employee) => ReactNode }) {
  const query = useHrEmployee(id);
  const queryClient = useQueryClient();
  const insets = useSafeAreaInsets();
  const { data: employee } = query;

  const [pulled, setPulled] = useState(false);
  async function refresh() {
    setPulled(true);
    await queryClient.invalidateQueries({ queryKey: hrKeys.all });
    setPulled(false);
  }

  return (
    <Screen style={styles.screen}>
      {!employee ? (
        query.isError ? <ErrorState message={getApiErrorMessage(query.error, 'Could not load this employee.')} onRetry={() => void query.refetch()} /> : <DetailSkeleton />
      ) : (
        <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]} refreshControl={<RefreshControl refreshing={pulled} onRefresh={() => void refresh()} tintColor={colors.primary} />}>
          <HrNotUpToDate query={query} />
          {children(employee)}
        </ScrollView>
      )}
    </Screen>
  );
}

/** Who the page is about. `isLink`: on a page beside the record, a tap opens the record. */
export function HrEmployeeHead({ employee, isLink = false, children }: { employee: Employee; isLink?: boolean; children?: ReactNode }) {
  const { id, name, employeeCode, designation } = employee;
  const words = (
    <View style={styles.words}>
      {/* On the record too: the bar on top cuts a long name off. */}
      <Text style={styles.name} accessibilityRole={isLink ? undefined : 'header'}>{name}</Text>
      <HrText tone="muted">{[employeeCode, designation].filter(Boolean).join(' · ')}</HrText>
      <HrStatuses statuses={recordMarks(employee)} />
    </View>
  );
  return (
    <Card style={styles.card}>
      {isLink ? (
        <Pressable onPress={() => router.push(employeePage(id))} style={({ pressed }) => [styles.link, pressed && styles.pressed]} accessibilityRole="button" accessibilityHint="Opens the staff record">
          {words}
          <Ionicons name="chevron-forward" size={18} color={colors.muted} />
        </Pressable>
      ) : words}
      {children}
    </Card>
  );
}

/** One line for each fact. What is empty says None. */
export function HrFactList({ title, facts, children }: { title: string; facts: readonly Fact[]; children?: ReactNode }) {
  return (
    <HrSection title={title}>
      {facts.map(([label, value]) => <DetailField key={label} label={label} value={value || 'None'} />)}
      {children}
    </HrSection>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 0 },
  content: { padding: spacing.base, gap: spacing.md },
  card: { gap: spacing.md, marginBottom: 0 },
  link: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderRadius: radius.md },
  pressed: { backgroundColor: colors.pressed },
  words: { flexGrow: 1, flexShrink: 1, gap: spacing.xs },
  name: { fontSize: typography.size.xl, fontWeight: '700', color: colors.text },
});
