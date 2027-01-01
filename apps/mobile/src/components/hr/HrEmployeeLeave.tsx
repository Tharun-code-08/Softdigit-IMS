import { useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { ErrorState } from '@/components/ErrorState';
import { HrBalances } from '@/components/hr/HrBalances';
import { HrLeaveRow } from '@/components/hr/HrLeaveRow';
import { HrLeaveStarted, type LeaveStart } from '@/components/hr/HrLeaveSwitch';
import { HrLocked, HrSection, HrText } from '@/components/hr/HrParts';
import { HrRecordLeaveSheet } from '@/components/hr/HrRecordLeaveSheet';
import { StaleNotice } from '@/components/StaleNotice';
import { Button, Muted } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrSender } from '@/hooks/use-hr-answers';
import { useHrLeaveRequests, useHrPersonLeave } from '@/hooks/use-hr-leave';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { getApiErrorMessage } from '@/lib/api-error';
import { companyToday } from '@/lib/hr/clock';
import { balancePage } from '@/lib/hr/hr-pages';
import { LEAVE_CHANGES } from '@/lib/hr/leave-requests';
import { OWN_LEAVE } from '@/lib/hr/leave-text';
import { colors, spacing } from '@/theme';

type Props = {
  employeeId: string;
  name: string;
  /** For a page with a button at its foot: whether the window that records leave is open, which has fields of its own. */
  onWindow?: (isOpen: boolean) => void;
};

/**
 * The leave of one person, for the page of an employee: what is left, and every leave that they asked for or HR recorded. It
 * stands inside the scrolling of that page, and says itself when the company has no leave or the person who looks may not see
 * it. The website's leave/LeaveTab.
 */
export const HrEmployeeLeave = (person: Props) => <HrLeaveStarted>{(start) => <Leave key={person.employeeId} {...person} start={start} />}</HrLeaveStarted>;

const THIS = 'record-leave';

function Leave({ employeeId, name, onWindow, start }: Props & { start: LeaveStart }) {
  const { isOwnRecord } = useHrRights();
  const readOnly = useReadOnlyPlan();
  const balances = useHrPersonLeave(employeeId);
  const list = useHrLeaveRequests({ employeeId });
  const sender = useHrSender(LEAVE_CHANGES);
  const [recording, setRecording] = useState(false);
  const today = companyToday();
  function record(isOpen: boolean) {
    setRecording(isOpen);
    onWindow?.(isOpen);
  }

  return (
    <View style={styles.all}>
      {isOwnRecord(employeeId) ? <HrLocked>{OWN_LEAVE}</HrLocked> : null}
      <HrSection title="What is left">
        {balances.isRefetchError ? <StaleNotice onRetry={() => void balances.refetch()} /> : null}
        {balances.data ? <HrBalances person={balances.data} /> : balances.isError ? (
          <ErrorState message={getApiErrorMessage(balances.error, 'Could not load what this person has left.')} onRetry={() => void balances.refetch()} />
        ) : <ActivityIndicator color={colors.primary} />}
        <Button label="Every line" variant="ghost" size="sm" fullWidth={false} accessibilityLabel={`Every line of the leave balance of ${name}`} onPress={() => router.push(balancePage(employeeId))} />
      </HrSection>

      <HrSection title="Leave">
        {readOnly ? null : <Button label="Record leave" icon="add" size="sm" fullWidth={false} accessibilityLabel={`Record leave for ${name}`} onPress={() => record(true)} />}
        {list.view === 'loading' ? <ActivityIndicator color={colors.primary} /> : null}
        {list.view === 'error' ? <ErrorState message={list.error ?? 'Could not load the leave.'} onRetry={list.refresh} /> : null}
        {list.view === 'empty' ? <HrText tone="muted">There is no leave yet.</HrText> : null}
        {list.refreshFailed ? <StaleNotice onRetry={list.refresh} /> : null}
      </HrSection>
      {/* Not a list of its own, which could not scroll inside the page of the employee. */}
      {list.rows.map((leave) => <HrLeaveRow key={leave.id} leave={leave} ofOnePerson />)}
      {list.moreFailed ? <Muted>{`Could not load the rest of the list. ${list.error ?? ''}`}</Muted> : null}
      {/* Asking for more stops a refresh that is under way, and then leave that was just recorded would not come. */}
      {list.hasMore ? <Button label="Show more leave" variant="secondary" size="sm" loading={list.loadingMore} disabled={list.refreshing} onPress={list.retryMore} /> : null}

      {recording ? (
        <HrRecordLeaveSheet
          person={{ employeeId, name }}
          day={start.from > today ? start.from : today}
          part="WHOLE"
          sendAs={THIS}
          sender={sender}
          onClose={() => record(false)}
          onOpenLeave={(page) => { record(false); router.push(page); }}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({ all: { gap: spacing.md } });
