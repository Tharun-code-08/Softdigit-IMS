import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';

/** OTHER_LOGIN: the employee signs in with a paid login of the company. */
export type StaffLoginState = 'NOT_INVITED' | 'INVITED' | 'EXPIRED' | 'JOINED' | 'BLOCKED' | 'OTHER_LOGIN';
export type StaffLoginProblem = 'NUMBER_MISSING' | 'NUMBER_WRONG' | 'NUMBER_USED_TWICE' | 'BIRTH_DATE_MISSING';

/** Somebody's way into the HR phone app. */
export type StaffLogin = {
  employeeId: string;
  name: string;
  phone: string | null;
  state: StaffLoginState;
  problems: StaffLoginProblem[];
  /** False for somebody who has left or is archived. */
  working: boolean;
  /** The number was changed after inviting, so the invitation or login still opens with the old one. */
  numberChanged: boolean;
  /** False until the person has signed in once with an SMS code. */
  numberProven: boolean;
  invitedAt: string | null;
  expiresAt: string | null;
  joinedAt: string | null;
  /** A new phone that nobody has approved yet. */
  phoneWaiting: boolean;
};

/** A phone somebody used the HR app on. At most one of a person is APPROVED. */
export type StaffPhone = {
  id: string;
  name: string | null;
  state: 'APPROVED' | 'WAITING' | 'REMOVED';
  firstSeenAt: string;
  lastSeenAt: string;
  decidedAt: string | null;
  decidedBy: string | null;
};

export type InviteResult =
  | { employeeId: string; result: 'INVITED' | 'NUMBER_UPDATED' }
  | { employeeId: string; result: 'NOT_INVITED'; reason: string; message: string };

/** `qrCodeDataUrl` holds the same code for the phone app's camera; null when the server could not draw it. */
export type OneTimeCode = { code: string; phone: string; validForSeconds: number; qrCodeDataUrl: string | null };

const keys = {
  all: ['staff-logins'] as const,
  available: ['staff-logins', 'available'] as const,
  one: (employeeId: string) => ['staff-logins', 'one', employeeId] as const,
  phones: (employeeId: string) => ['staff-logins', 'phones', employeeId] as const,
  many: (ids: string[]) => ['staff-logins', 'many', ids] as const,
};

/** Whether this company can invite people to the phone app yet. Undefined while unknown: show nothing then. */
export function useStaffLoginsAvailable(enabled: boolean): boolean | undefined {
  const query = useQuery({
    queryKey: keys.available,
    queryFn: async () => (apiData(await api.get('/staff-logins/available')) as { available: boolean }).available,
    enabled,
    staleTime: 5 * 60_000,
  });
  return query.data;
}

export function useStaffLogin(employeeId: string, enabled = true) {
  const query = useQuery({
    queryKey: keys.one(employeeId),
    queryFn: async () => apiData(await api.get(`/staff-logins/${employeeId}`)) as StaffLogin,
    enabled: enabled && !!employeeId,
  });
  // A failed refresh keeps what is shown, or a one-time code on screen would be lost with it.
  return { ...query, isError: query.isLoadingError };
}

export function useStaffPhones(employeeId: string, enabled = true) {
  return useQuery({
    queryKey: keys.phones(employeeId),
    queryFn: async () => apiData(await api.get(`/staff-logins/${employeeId}/phones`)) as StaffPhone[],
    enabled: enabled && !!employeeId,
  });
}

/** How many people one request asks about: as many as the list loads at a time. */
const PER_REQUEST = 60;

/** The logins of the rows on screen, by employee. Loading more rows asks only about the new ones. */
export function useStaffLoginsOf(employeeIds: string[], enabled: boolean) {
  const parts: string[][] = [];
  for (let i = 0; i < employeeIds.length; i += PER_REQUEST) parts.push(employeeIds.slice(i, i + PER_REQUEST));
  return useQueries({
    queries: parts.map((ids) => ({
      queryKey: keys.many(ids),
      queryFn: async () => ((await api.get('/staff-logins', { params: { ids: ids.join(','), take: PER_REQUEST } })).data.data ?? []) as StaffLogin[],
      enabled,
    })),
    combine: (answers) => ({
      data: new Map(answers.flatMap((answer) => answer.data ?? []).map((login) => [login.employeeId, login])),
      error: answers.find((answer) => answer.isLoadingError)?.error ?? null,
      refetch: () => answers.filter((answer) => answer.isLoadingError).forEach((answer) => void answer.refetch()),
    }),
  });
}

function useRefresh() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: keys.all });
    void qc.invalidateQueries({ queryKey: ['hr-history'] });
    // Approving a phone takes the mark off its check-ins.
    void qc.invalidateQueries({ queryKey: ['attendance'] });
    // The linked login shows on the employee too.
    void qc.invalidateQueries({ queryKey: ['employees', 'detail'] });
    // And the job says when the login closes, or was closed.
    void qc.invalidateQueries({ queryKey: ['employees', 'job'] });
  };
}

export function useInviteStaff() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: async (employeeIds: string[]) => (apiData(await api.post('/staff-logins/invite', { employeeIds })) as { results: InviteResult[] }).results,
    onSettled: refresh,
  });
}

export type StaffLoginAction = 'cancel' | 'block' | 'unblock' | 'reset';

export function useStaffLoginAction(employeeId: string) {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: async (action: StaffLoginAction) => {
      await api.post(`/staff-logins/${employeeId}/${action}`);
    },
    onSettled: refresh,
  });
}

export type StaffPhoneAction = 'approve' | 'sign-out';

export function useStaffPhoneAction(employeeId: string) {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: async ({ phoneId, step }: { phoneId: string; step: StaffPhoneAction }) => {
      await api.post(`/staff-logins/${employeeId}/phones/${phoneId}/${step}`);
    },
    onSettled: refresh,
  });
}

/** A new one-time code. Never kept in the query cache: it is shown once, and the server records each. */
export function useShowOneTimeCode(employeeId: string) {
  const refresh = useRefresh();
  return async (): Promise<OneTimeCode> => {
    try {
      return apiData(await api.post(`/staff-logins/${employeeId}/code`)) as OneTimeCode;
    } finally {
      refresh();
    }
  };
}
