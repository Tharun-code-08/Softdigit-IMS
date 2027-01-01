import type { LeaveStatus } from '@/lib/hr/leave-types';
import { NO_SHOP, type ShopRef } from '@/lib/hr/shop-types';

/** Which leave the list shows. The website's features/hr/leave/RequestsPage. */
export type LeaveAsked = { status?: LeaveStatus; typeId?: string; shopId?: string; employeeId?: string; search?: string };

export const LEAVE_SHOWN: { value: LeaveStatus | ''; label: string }[] = [
  { value: '', label: 'All' }, { value: 'WAITING', label: 'Waiting' }, { value: 'APPROVED', label: 'Approved' }, { value: 'REJECTED', label: 'Rejected' }, { value: 'CANCELLED', label: 'Cancelled' },
];

/** "Casual leave, Main shop", or "All types, all shops". */
export function shownText({ typeId, shopId }: Pick<LeaveAsked, 'typeId' | 'shopId'>, { types, shops }: { types?: readonly { id: string; name: string }[]; shops?: readonly ShopRef[] }): string {
  const type = typeId ? types?.find(({ id }) => id === typeId)?.name ?? 'One type' : 'All types';
  const shop = !shopId ? 'all shops' : shopId === NO_SHOP ? 'people without a shop' : shops?.find(({ id }) => id === shopId)?.name ?? 'one shop';
  return `${type}, ${shop}`;
}
