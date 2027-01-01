import { router } from 'expo-router';
import { HrOpenCard } from '@/components/hr/HrOpenCard';
import { HrText } from '@/components/hr/HrParts';
import { leavePage } from '@/lib/hr/hr-pages';
import { LEAVE_STATUS, listedBy, listedDays, periodText } from '@/lib/hr/leave-text';
import type { LeaveListed } from '@/lib/hr/leave-types';

/** One leave of a list. `ofOnePerson`: on the page of one person nobody needs the name. */
export function HrLeaveRow({ leave, ofOnePerson = false }: { leave: LeaveListed; ofOnePerson?: boolean }) {
  const { id, name, employeeCode, shop, type, status } = leave;
  const what = [type.name, listedDays(leave)].filter(Boolean).join(', ');
  return (
    <HrOpenCard
      title={ofOnePerson ? periodText(leave) : name}
      about={ofOnePerson ? what : `${employeeCode}, ${shop?.name ?? 'no shop'}`}
      statuses={[LEAVE_STATUS[status]]}
      hint="Opens the leave"
      onPress={() => router.push(leavePage(id))}
    >
      {ofOnePerson ? null : <HrText>{`${periodText(leave)}. ${what}`}</HrText>}
      <HrText tone="muted">{listedBy(leave)}</HrText>
    </HrOpenCard>
  );
}
