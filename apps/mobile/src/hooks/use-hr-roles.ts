import { useQuery, type QueryKey } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrSettings } from '@/hooks/use-hr-setup';
import { unwrapData } from '@/lib/envelope';
import { hrKeys } from '@/lib/hr/hr-keys';
import { approvalSentence, hasMarks } from '@/lib/hr/role-text';
import type { HrRoles } from '@/lib/hr/role-types';

/** What is read again after a step: a login that worked for HR alone can end with it, and only who works for HR can be the contact person. */
export const ROLES_CHANGED: readonly QueryKey[] = [hrKeys.roles, hrKeys.histories, hrKeys.logins, hrKeys.settings];

/** Who works for HR and who sees salaries. For the Owner alone. */
export function useHrRoles(enabled: boolean) {
  return useQuery({ queryKey: hrKeys.roles, enabled, staleTime: 5_000, queryFn: async () => unwrapData<HrRoles>((await api.get('/hr-roles')).data) });
}

/** Whether the Owner has something to do on the page of the roles. While the HR role is switched off: only to take away what somebody still has. */
export function useNeedsRolesPage(): boolean {
  const { giveHr, hasHrRole } = useHrRights();
  const roles = useHrRoles(giveHr && !hasHrRole);
  return giveHr && (hasHrRole || hasMarks(roles.data));
}

/** Who approves a payroll run, before somebody gets the HR role. Only the new payroll lets the Owner choose it. */
export function useApprovalSentence(): string {
  const { data, isError } = useHrSettings();
  return approvalSentence(data, isError);
}
