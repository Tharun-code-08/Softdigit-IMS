import type { Href } from 'expo-router';
import { ID } from '@/lib/hr/address';
import type { HrApproval } from '@/lib/hr/approval-line';
import type { DayRef } from '@/lib/hr/attendance-types';
import { dayIn } from '@/lib/hr/clock';

/** Whether an address of this app is a page of HR. */
export const isHrPage = (path: string) => path === '/hr' || path.startsWith('/hr/');

/** The pages of HR in this app that are about one person. */
export const dayPage = ({ employeeId, date }: DayRef) => ({ pathname: '/hr/day', params: { person: employeeId, date } }) as unknown as Href;
export const leavePage = (id: string) => ({ pathname: '/hr/leave-request', params: { id } }) as unknown as Href;
export const permissionPage = (id: string) => ({ pathname: '/hr/permission-request', params: { id } }) as unknown as Href;
/** What somebody has left of their leave. */
export const balancePage = (employeeId: string) => ({ pathname: '/hr/leave-person', params: { person: employeeId } }) as unknown as Href;
export const typeRulesPage = (id: string) => ({ pathname: '/hr/leave-type-rules', params: { id } }) as unknown as Href;
export const awayPage = (date: string, shop?: string) => ({ pathname: '/hr/leave-away', params: { date, ...(shop && { shop }) } }) as unknown as Href;

/** What a line opens, and the words for it. Null for a phone and the privacy notice: the person has no page here yet. */
export function linePage({ kind, id, employeeId, date }: Pick<HrApproval, 'kind' | 'id' | 'employeeId' | 'date'>): { href: Href; label: string } | null {
  if (kind === 'LEAVE') return { href: leavePage(id), label: 'Open the leave' };
  if (kind === 'PERMISSION') return { href: permissionPage(id), label: 'Open the permission' };
  return date ? { href: dayPage({ employeeId, date }), label: 'Open the day' } : null;
}

export type ApprovalsAddress = { open?: string; leave?: string; permission?: string };

/** The page that a link to Approvals names beside the list, as on the website: `open=person:day`, `leave=id` or `permission=id`. */
export function linkedPage({ open, leave, permission }: ApprovalsAddress, today: string): Href | null {
  const [employeeId, date] = (open ?? '').split(':');
  if (date && ID.test(employeeId)) return dayPage({ employeeId, date: dayIn(date, today) });
  if (leave && ID.test(leave)) return leavePage(leave);
  return permission && ID.test(permission) ? permissionPage(permission) : null;
}
