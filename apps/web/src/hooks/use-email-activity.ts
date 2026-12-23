import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { removeIn, useOptimisticMutation } from '@/lib/optimistic';

export type ActivityStatus = 'PENDING_PDF' | 'PENDING_SEND' | 'SENT' | 'DELIVERED' | 'FAILED' | 'BOUNCED' | 'COMPLAINED';

export type ActivityFilters = {
  status: string;
  type: string;
  trigger: string;
  q: string;
  from: string;
  to: string;
};

export const EMPTY_FILTERS: ActivityFilters = { status: '', type: '', trigger: '', q: '', from: '', to: '' };

export type ActivityRow = {
  id: string;
  entityType: string;
  entityId: string | null;
  documentNumber: string;
  templateId: string;
  recipient: string;
  cc: number;
  bcc: number;
  subject: string | null;
  status: ActivityStatus;
  failureCode: string | null;
  lastError: string | null;
  trigger: 'AUTO' | 'MANUAL' | 'RESEND';
  attempts: number;
  senderMode: string | null;
  attachmentFilename: string | null;
  nextRetryAt: string | null;
  sentAt: string | null;
  deliveredAt: string | null;
  createdAt: string;
};

export type ActivityPage = {
  items: ActivityRow[];
  nextCursor: string | null;
  counts: { failed: number; queued: number; blocked: number };
  types: string[];
};

export type ActivityDetail = Omit<ActivityRow, 'cc' | 'bcc'> & {
  cc: string[];
  bcc: string[];
  html: string | null;
  text: string | null;
  contentCleared: boolean;
  canRetry: boolean;
  messageId: string | null;
  retryCount: number;
};

export type BlockedAddress = { id: string; email: string; reason: string; detail: string | null; createdAt: string };

const KEY = ['email-activity'] as const;

export function useEmailActivity(filters: ActivityFilters) {
  return useInfiniteQuery({
    queryKey: [...KEY, 'list', filters],
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) => {
      const params: Record<string, string> = {};
      for (const [key, value] of Object.entries(filters)) if (value.trim()) params[key] = value.trim();
      if (pageParam) params.cursor = pageParam;
      return apiData<ActivityPage>(await api.get('/email-activity', { params }));
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    retry: false,
  });
}

export function useEmailActivityDetail(id: string | null) {
  return useQuery({
    queryKey: [...KEY, 'detail', id],
    enabled: Boolean(id),
    queryFn: async () => apiData<ActivityDetail>(await api.get(`/email-activity/${id}`)),
    retry: false,
  });
}

export function useRetryEmail() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => apiData<{ ok: boolean; status: string; message: string }>(await api.post(`/email-activity/${id}/retry`)),
    onSettled: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}

export function useBlockedAddresses(enabled = true) {
  return useQuery({
    queryKey: [...KEY, 'blocked'],
    enabled,
    queryFn: async () => apiData<BlockedAddress[]>(await api.get('/email-activity/blocked')),
    retry: false,
  });
}

export function useUnblockAddress() {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async (id: string) => apiData<{ ok: boolean }>(await api.delete(`/email-activity/blocked/${id}`)),
    optimistic: (id) => removeIn([...KEY, 'blocked'], id),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}

export type NotificationEmail = { id: string; templateId: string; entityType: string; recipient: string; sentAt: string; openCount: number; clickCount: number };

/** The older notification log: reminders and alerts the system sent for the workspace, and test emails. */
export function useNotificationEmails(enabled = true) {
  return useQuery({
    queryKey: [...KEY, 'notifications'],
    enabled,
    queryFn: async () => apiData<{ notifications: NotificationEmail[]; limit: number }>(await api.get('/settings/email-log')),
    retry: false,
  });
}

export function useSendTestEmail() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => apiData<{ to: string; from: string }>(await api.post('/settings/email-log/test')),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}
