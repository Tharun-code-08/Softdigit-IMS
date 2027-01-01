import { router, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { ListGroup } from '@/components/ListGroup';
import { IconCircle, ListRow } from '@/components/ui';
import { useApprovalCount, useApprovalList } from '@/hooks/use-approvals';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { usePhoneSwitchedOff } from '@/hooks/use-phone-switches';
import { waitingLabel, waitingLabelWithoutMoney } from '@/lib/approval-rules';
import { approvalKeys } from '@/lib/query-keys';

/** "3 approvals waiting" on a Home, only when something waits on this person. */
export function ApprovalsWaiting() {
  const module = useMobileConfig().data?.modules.approvals;
  const usable = !!module?.usable;
  const moneyOff = usePhoneSwitchedOff('money-approvals');
  const count = useApprovalCount(usable && !moneyOff);
  const list = useApprovalList('waiting', 'APPROVED', usable && moneyOff);
  const label = !usable ? null : moneyOff ? waitingLabelWithoutMoney(list.rows.map((a) => a.approvalType), list.total) : waitingLabel(count.data);
  if (!label) return null;
  return (
    <ListGroup>
      <ListRow
        left={<IconCircle name="checkmark-done-outline" tone="warning" size={36} />}
        title={label}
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
