import { api, unwrap } from './api';

/** People asking for their account to be deleted. */

export type AccountDeletionStatus = 'PENDING' | 'CANCELLED' | 'COMPLETED' | 'REJECTED';
export type AccountDeletion = {
  id: string;
  status: AccountDeletionStatus;
  /** WORKSPACE: the only owner, so the workspace closes with the request. */
  scope: 'LOGIN' | 'WORKSPACE';
  source: 'APP' | 'WEB';
  requestedAt: string;
  dueAt: string;
  handledAt: string | null;
  handledBy: string | null;
  note: string | null;
  overdue: boolean;
  /** Null once the account is erased. */
  person: { name: string; email: string | null } | null;
  workspaces: { id: string; name: string; code: string; closed: boolean }[];
};

const base = '/platform/account-deletions';

export const accountDeletionsApi = {
  list: async () => unwrap<{ items: AccountDeletion[]; pending: number }>((await api.get(base)).data),
  /** Completing cannot be undone; the API asks for a step-up code (StepUpDialog) first. */
  decide: async (id: string, decision: 'complete' | 'reject', reason: string) =>
    unwrap<{ id: string; status: AccountDeletionStatus }>((await api.post(`${base}/${encodeURIComponent(id)}/${decision}`, { reason })).data),
};
