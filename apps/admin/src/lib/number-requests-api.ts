import { api, unwrap } from './api';

/** Accounts asking to use a mobile number another account has. */

export type NumberRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED';
export type NumberPerson = { id: string; name: string; email: string; workspaces: string[] };
export type NumberRequest = {
  id: string;
  status: NumberRequestStatus;
  /** Masked by the server. */
  phone: string;
  createdAt: string;
  decidedAt: string | null;
  decidedBy: string | null;
  requester: NumberPerson;
  holders: NumberPerson[];
  /** The account has already put the number on itself, so the decision can no longer change. */
  inUse: boolean;
};

const base = '/platform/phone-requests';

export const numberRequestsApi = {
  list: async () => unwrap<{ items: NumberRequest[]; pending: number }>((await api.get(base)).data),
  decide: async (id: string, decision: 'approve' | 'reject', reason: string) =>
    unwrap<{ id: string; status: NumberRequestStatus; changed: boolean }>((await api.post(`${base}/${encodeURIComponent(id)}/${decision}`, { reason })).data),
};
