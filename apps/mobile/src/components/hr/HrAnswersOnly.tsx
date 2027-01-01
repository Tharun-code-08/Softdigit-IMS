import type { ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { ErrorState } from '@/components/ErrorState';
import { EmptyState } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrAttendanceOn } from '@/hooks/use-hr-approvals';
import { getApiErrorMessage } from '@/lib/api-error';
import { colors, spacing } from '@/theme';

const TEXT = {
  onlyTheseTwo: 'Only the Owner and HR answer what waits here.',
  attendanceOff: 'Attendance is not switched on for your company yet, so nothing can wait here.',
};

/** Shows the approvals of HR to those who answer them, once the company has attendance. Everybody else is told why not. */
export function HrAnswersOnly({ children }: { children: ReactNode }) {
  const { answersApprovals } = useHrRights();
  const attendance = useHrAttendanceOn(answersApprovals);
  if (!answersApprovals) return <EmptyState icon="people-outline" message={TEXT.onlyTheseTwo} />;
  if (attendance.data === true) return children;
  if (attendance.data === false) return <EmptyState icon="time-outline" message={TEXT.attendanceOff} />;
  if (attendance.isError) return <ErrorState message={getApiErrorMessage(attendance.error, 'Could not load HR.')} onRetry={() => void attendance.refetch()} />;
  return (
    <View style={styles.loading}>
      <ActivityIndicator color={colors.primary} />
    </View>
  );
}

const styles = StyleSheet.create({ loading: { paddingVertical: spacing.xl, alignItems: 'center' } });
