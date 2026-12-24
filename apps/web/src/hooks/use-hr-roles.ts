import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';

/** Somebody with a paid login of the company. */
export type HrRolePerson = {
  userId: string;
  name: string;
  email: string;
  role: string;
  /** False while the login is paused. */
  active: boolean;
  isHr: boolean;
  seesSalaries: boolean;
  seesBankNumbers: boolean;
  /** Whether the role says who sees salaries, or the Owner said yes or no for this login. */
  salaryRule: 'ROLE' | 'YES' | 'NO';
  canBeHr: boolean;
  canSeeSalaries: boolean;
  /** What the person has to do before HR opens for them. */
  problem: { code: string; message: string } | null;
  /** The staff record of this login. */
  employee: { id: string; name: string } | null;
};
export type HrRights = 'employee:write' | 'employee:private' | 'payroll:read' | 'payroll:manage' | 'attendance:private';
/** An open invitation to work for HR alone. `employee`: the staff record the Owner chose for the person, if any. */
export type HrInvitation = { id: string; email: string; name: string | null; invitedAt: string; expiresAt: string; employee: { id: string; name: string } | null };
/** `available`: the company has an HR role. Without it nothing can be given, only taken away. */
export type HrRoles = { available: boolean; people: HrRolePerson[]; /** An older server leaves it out. */ invitations?: HrInvitation[]; roles: { name: string; rights: HrRights[] }[] };
export type HrRoleStep = 'give' | 'take' | 'salaries/allow' | 'salaries/refuse';

/** Whether the Owner has given or refused this person something beside their role. */
export const hasHrMark = ({ isHr, salaryRule }: HrRolePerson) => isHr || salaryRule !== 'ROLE';

export function useHrRoles(enabled: boolean) {
  const query = useQuery({ queryKey: ['hr-roles'], queryFn: async () => apiData(await api.get('/hr-roles')) as HrRoles, enabled });
  // A failed refresh keeps the list, with the window that is open on it.
  return { ...query, isError: query.isLoadingError };
}

function useRolesMutation<Input, Answer>(mutationFn: (input: Input) => Promise<Answer>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn,
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['hr-roles'] });
      void qc.invalidateQueries({ queryKey: ['hr-history'] });
    },
  });
}

export const useHrRoleStep = () =>
  useRolesMutation(async ({ userId, step }: { userId: string; step: HrRoleStep }) => { await api.post(`/hr-roles/${userId}/${step}`); });

/** `employeeId` is null when the Owner says that the person is not in the staff list. The server refuses it left out. */
export type HrInvitationInput = { email: string; name?: string; employeeId: string | null };
export const useInviteToHr = () =>
  useRolesMutation(async (input: HrInvitationInput) => apiData(await api.post('/hr-roles/invitations', input)) as { id: string; email: string; expiresAt: string });

export const useCancelHrInvitation = () => useRolesMutation(async (id: string) => { await api.delete(`/hr-roles/invitations/${id}`); });
