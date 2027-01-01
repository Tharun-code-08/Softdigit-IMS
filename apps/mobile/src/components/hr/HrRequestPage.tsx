import type { ReactNode } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Stack } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { HrItem, HrLocked, HrNotUpToDate, HrSection, HrStatuses, HrText } from '@/components/hr/HrParts';
import { Button, Screen } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { getApiErrorMessage } from '@/lib/api-error';
import type { Person } from '@/lib/hr/attendance-types';
import { LEAVE_STATUS } from '@/lib/hr/leave-text';
import type { LeaveStatus } from '@/lib/hr/leave-types';
import { colors, spacing } from '@/theme';

type Query<T> = { data: T | undefined; isError: boolean; isRefetchError: boolean; isRefetching: boolean; error: unknown; dataUpdatedAt: number; refetch: () => unknown };

/** The page of one request, for leave or for permission: what it is about, a yes and a no while it waits for HR, and what can change once it is approved. */
export function HrRequestPage<T>({ title, query, failed, headOf, busy, onAnswer, actions, children, sheet }: {
  /** Until it is known whose it is. */
  title: string;
  query: Query<T>;
  failed: string;
  /** `text`: the heading. `fixed`: what cannot change of an approved one, and why. */
  headOf: (data: T) => { person: Person; text: string; status: LeaveStatus; onlyOwner: boolean; fixed: string | null };
  /** An answer is under way. */
  busy: boolean;
  onAnswer: (yes: boolean) => void;
  /** The buttons that change an approved one. Null for one that cannot change. */
  actions: (data: T) => ReactNode;
  children: (data: T) => ReactNode;
  /** What stands over the page. */
  sheet: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const readOnly = useReadOnlyPlan();
  const { changePeople } = useHrRights();
  const { data } = query;
  const head = data === undefined ? null : headOf(data);
  const waits = head?.status === 'WAITING';
  const mayAnswer = waits && !head?.onlyOwner && changePeople && !readOnly;
  return (
    <Screen
      style={styles.screen}
      // The window has a field of its own.
      resetKey={sheet !== null}
      footer={
        mayAnswer ? (
          <View style={styles.footer}>
            <View style={styles.button}><Button label="Reject" variant="secondary" size="sm" disabled={busy} onPress={() => onAnswer(false)} /></View>
            <View style={styles.button}><Button label="Approve" size="sm" disabled={busy} onPress={() => onAnswer(true)} /></View>
          </View>
        ) : null
      }
    >
      <Stack.Screen options={{ title: head?.person.name ?? title }} />
      {data === undefined || !head ? (
        query.isError ? <ErrorState message={getApiErrorMessage(query.error, failed)} onRetry={() => void query.refetch()} /> : <DetailSkeleton />
      ) : (
        <ScrollView
          contentContainerStyle={[styles.content, { paddingBottom: spacing.xl + (mayAnswer ? 0 : insets.bottom) }]}
          refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} tintColor={colors.primary} />}
        >
          <HrNotUpToDate query={query} />
          <HrSection title={head.text}>
            {/* Also the name: the bar on top cuts a long one off. */}
            <HrText tone="muted">{[head.person.name, head.person.employeeCode, head.person.designation, head.person.shop?.name ?? 'No shop'].filter(Boolean).join(' · ')}</HrText>
            <HrStatuses statuses={[LEAVE_STATUS[head.status]]} />
          </HrSection>
          {waits && head.onlyOwner ? <HrLocked>Only the Owner can decide about this request.</HrLocked> : null}
          {waits && !head.onlyOwner && readOnly ? <HrLocked>Your workspace is read-only, so this cannot be answered.</HrLocked> : null}
          {head.status === 'APPROVED' && !readOnly ? actions(data) : null}
          {head.fixed ? <HrLocked>{head.fixed}</HrLocked> : null}
          {head.status === 'APPROVED' && readOnly ? <HrLocked>Your workspace is read-only, so this cannot be changed.</HrLocked> : null}
          {children(data)}
        </ScrollView>
      )}
      {sheet}
    </Screen>
  );
}

export type HappenedStep = { title: string; by: string; comment: string | null; before: string | null };
/** What happened to a request, the oldest first. */
export function HrSteps({ steps }: { steps: HappenedStep[] }) {
  return (
    <HrSection title="What happened">
      {steps.map(({ title, by, comment, before }, index) => (
        <HrItem key={index} first={index === 0}>
          <HrText tone="strong">{title}</HrText>
          <HrText tone="muted">{by}</HrText>
          {comment ? <HrText>{`“${comment}”`}</HrText> : null}
          {before ? <HrText>{`Before: ${before}`}</HrText> : null}
        </HrItem>
      ))}
    </HrSection>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 0 },
  content: { padding: spacing.base, gap: spacing.md },
  footer: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  button: { flexGrow: 1, flexBasis: 130 },
});
