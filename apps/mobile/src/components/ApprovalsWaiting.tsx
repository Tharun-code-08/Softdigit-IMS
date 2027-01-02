import { router, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { ListGroup } from '@/components/ListGroup';
import { IconCircle, ListRow } from '@/components/ui';
import { useApprovalCount, useApprovalList } from '@/hooks/use-approvals';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { usePhoneSwitchedOff } from '@/hooks/use-phone-switches';
import { waitingLabel, waitingLabelWithoutMoney } from '@/lib/approval-rules';
import { approvalKeys } from '@/lib/query-keys';

type ApprovalsToAnswer = { label: string; count: number | null };
/** What waits on this person, in words, and how many where that is known. `isKnown`: whether that is so now, also when it is nothing. */
export function useApprovalsLook(): { waiting: ApprovalsToAnswer | null; isKnown: boolean } {
  const config = useMobileConfig().data;
  const usable = !!config?.modules.approvals?.usable;
  const moneyOff = usePhoneSwitchedOff('money-approvals');
  const count = useApprovalCount(usable && !moneyOff);
  const list = useApprovalList('waiting', 'APPROVED', usable && moneyOff);
  const label = !usable ? null : moneyOff ? waitingLabelWithoutMoney(list.rows.map((a) => a.approvalType), list.total) : waitingLabel(count.data);
  const isRead = moneyOff ? list.total !== null && list.error === null : count.data !== undefined && !count.isError;
  return { waiting: label ? { label, count: moneyOff ? null : (count.data ?? null) } : null, isKnown: config !== undefined && (!usable || isRead) };
}
/** The same. Null when nothing waits, where it is not known, and where the module is off. */
export const useApprovalsWaiting = (): ApprovalsToAnswer | null => useApprovalsLook().waiting;

/** "3 approvals waiting" on a Home, only when something waits on this person. */
export function ApprovalsWaiting() {
  const waiting = useApprovalsWaiting();
  if (!waiting) return null;
  return (
    <ListGroup>
      <ListRow
        left={<IconCircle name="checkmark-done-outline" tone="warning" size={36} />}
        title={waiting.label}
        onPress={() => router.push('/approvals' as Href)}
      />
    </ListGroup>
  );
}

/** For a Home's pull to refresh. */
export function useRefreshApprovalsWaiting(): () => void {
  const client = useQueryClient();
  return () => void client.invalidateQueries({ queryKey: approvalKeys.all });
}
