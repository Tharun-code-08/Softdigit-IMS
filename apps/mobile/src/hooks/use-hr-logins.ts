import { useQueries, useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { hrKeys } from '@/lib/hr/hr-keys';
import { showsLogin } from '@/lib/hr/login-text';
import type { StaffLogin, StaffPhone } from '@/lib/hr/login-types';

/** The logins of the staff in the HR phone app, and their phones. All of it needs `employee:write`. */

const FRESH_FOR = 5_000;
/** As many people as the list loads at a time. */
const PER_REQUEST = 60;

const pathOf = (employeeId: string) => `/staff-logins/${encodeURIComponent(employeeId)}`;
/** What is sent to change a login. */
export const loginPath = (employeeId: string, step: string) => `${pathOf(employeeId)}/${step}`;

/** Whether the company invites people to the phone app. */
export function useLoginsOn(enabled: boolean) {
  return useQuery({
    queryKey: hrKeys.loginsOn,
    enabled,
    staleTime: 5 * 60_000,
    queryFn: async () => unwrapData<{ available: boolean }>((await api.get('/staff-logins/available')).data).available,
  });
}

export function useStaffLogin(employeeId: string, enabled = true) {
  return useQuery({ queryKey: hrKeys.login(employeeId), enabled, staleTime: FRESH_FOR, queryFn: async () => unwrapData<StaffLogin>((await api.get(pathOf(employeeId))).data) });
}

export function useStaffPhones(employeeId: string, enabled = true) {
  return useQuery({ queryKey: hrKeys.loginPhones(employeeId), enabled, staleTime: FRESH_FOR, queryFn: async () => unwrapData<StaffPhone[]>((await api.get(`${pathOf(employeeId)}/phones`)).data) });
}

/** Whether the record of somebody has anything about their login (showsLogin). Undefined until it is known. */
export function useShowsLogin(employeeId: string, enabled: boolean): boolean | undefined {
  const inviting = useLoginsOn(enabled);
  const login = useStaffLogin(employeeId, enabled);
  const state = login.data?.state;
  const isPaid = state === 'OTHER_LOGIN';
  const paidPhones = useStaffPhones(employeeId, enabled && isPaid);
  if (!enabled) return false;
  // Also while it is asked again, or it would go away under the button.
  const isUnknown = login.data === undefined && login.errorUpdateCount > 0;
  const shows = showsLogin({ canInvite: inviting.data === true, state, isUnknown, hasPaidPhones: isPaid && ((paidPhones.data ?? []).length > 0 || paidPhones.isError) });
  return shows || (inviting.isPending || login.isPending || (isPaid && paidPhones.isPending) ? undefined : false);
}

/** The logins of the rows on screen, by employee. Loading more rows asks only about the new ones. */
export function useLoginsOf(employeeIds: readonly string[], enabled: boolean) {
  const parts: string[][] = [];
  for (let at = 0; at < employeeIds.length; at += PER_REQUEST) parts.push(employeeIds.slice(at, at + PER_REQUEST));
  return useQueries({
    queries: parts.map((ids) => ({
      queryKey: hrKeys.loginsOf(ids),
      enabled,
      staleTime: FRESH_FOR,
      queryFn: async () => unwrapData<StaffLogin[]>((await api.get('/staff-logins', { params: { ids: ids.join(','), take: PER_REQUEST } })).data),
    })),
    combine: (answers) => ({
      logins: new Map(answers.flatMap(({ data }) => data ?? []).map((login) => [login.employeeId, login])),
      failed: answers.some(({ isLoadingError }) => isLoadingError),
      retry: () => answers.forEach((answer) => void (answer.isLoadingError && answer.refetch())),
    }),
  });
}
