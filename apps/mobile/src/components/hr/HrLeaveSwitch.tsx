import type { ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { ErrorState } from '@/components/ErrorState';
import { HrLeaveTabs } from '@/components/hr/HrLeaveTabs';
import { EmptyState } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrLeaveOn } from '@/hooks/use-hr-setup';
import { getApiErrorMessage } from '@/lib/api-error';
import { LEAVE_NOT_FOR_YOU } from '@/lib/hr/attendance-words';
import { LEAVE_SETTINGS, type LeaveTab } from '@/lib/hr/leave-tabs';
import type { LeaveOn } from '@/lib/hr/leave-types';
import { openHrAddress } from '@/lib/hr/open-page';
import { colors, spacing } from '@/theme';

/** The pages of leave for those who may see them, or why there is nothing. The website's leave/LeaveSwitch. */
export function HrLeaveSwitch({ children }: { children: (leave: LeaveOn) => ReactNode }) {
  const { answersApprovals } = useHrRights();
  const leave = useHrLeaveOn(answersApprovals);
  if (!answersApprovals) return <EmptyState icon="lock-closed-outline" {...LEAVE_NOT_FOR_YOU} />;
  if (leave.data?.available) return children(leave.data);
  if (leave.data) return <EmptyState icon="sunny-outline" title="Leave is not switched on" message="Once it is switched on for your company, you record leave here and see what everybody has left." />;
  if (leave.isError) return <ErrorState message={getApiErrorMessage(leave.error, 'Could not load leave.')} onRetry={() => void leave.refetch()} />;
  return (
    <View style={styles.loading}>
      <ActivityIndicator color={colors.primary} />
    </View>
  );
}

/** The first day of leave, and the month with which the leave year starts. */
export type LeaveStart = { from: string; yearStart: number };

/** The same once leave has a first day: before that nobody has leave or a balance. `tab`: this page, when the others stand beside it. */
export function HrLeaveStarted({ tab, children }: { tab?: LeaveTab; children: (start: LeaveStart) => ReactNode }) {
  return (
    <HrLeaveSwitch>
      {({ from, yearStart }) => (from ? children({ from, yearStart }) : (
        <>
          {tab ? <HrLeaveTabs tab={tab} /> : null}
          <EmptyState
            icon="sunny-outline"
            title="Leave has no first day yet"
            message="Look at the leave types, then set the first day."
            actionLabel="Set the first day"
            onAction={() => openHrAddress(LEAVE_SETTINGS)}
          />
        </>
      ))}
    </HrLeaveSwitch>
  );
}

const styles = StyleSheet.create({ loading: { paddingVertical: spacing.xl, alignItems: 'center' } });
