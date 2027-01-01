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
export const employeesPage = '/hr/employees' as Href;
export const employeePage = (id: string) => ({ pathname: '/hr/employee', params: { id } }) as unknown as Href;
export const loginPage = (id: string) => ({ pathname: '/hr/employee-login', params: { id } }) as unknown as Href;
/** Without an `id`: a new record. */
export const employeeFormPage = (id?: string) => ({ pathname: '/hr/employee-form', params: id ? { id } : {} }) as unknown as Href;
export const employeeImportPage = '/hr/employee-import' as Href;

/** What a line opens, and the words for it. Null for one without a page, such as a kind of a newer server that has no day. */
export function linePage({ kind, id, employeeId, date }: Pick<HrApproval, 'kind' | 'id' | 'employeeId' | 'date'>): { href: Href; label: string } | null {
  if (kind === 'LEAVE') return { href: leavePage(id), label: 'Open the leave' };
  if (kind === 'PERMISSION') return { href: permissionPage(id), label: 'Open the permission' };
  if (kind === 'NEW_PHONE' || kind === 'NOTICE') return { href: loginPage(employeeId), label: 'Open the login' };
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
