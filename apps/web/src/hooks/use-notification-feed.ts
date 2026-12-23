import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { countBy, edit, useOptimisticMutation } from '@/lib/optimistic';

/**
 * Live notification feed backed by the `/notifications` API (per-user inbox).
 *
 * This is distinct from `use-notifications.ts`, which manages the notification
 * *rule configuration*. This hook drives the header bell and the Notifications
 * page: the actual messages a user receives.
 */

export type NotificationPriority = 'LOW' | 'NORMAL' | 'HIGH' | 'CRITICAL';

export type FeedNotification = {
  id: string;
  title: string;
  message: string;
  type: string;
  priority: NotificationPriority;
  module: string;
  referenceType?: string | null;
  referenceId?: string | null;
  deepLink?: string | null;
  actionUrl?: string | null;
  isRead: boolean;
  readAt?: string | null;
  createdAt: string;
};

export type NotificationFeed = {
  data: FeedNotification[];
  total: number;
  page: number;
  limit: number;
  unreadCount: number;
  hasMore: boolean;
};

const keys = {
  all: ['notification-feed'] as const,
  list: (page: number, limit: number, isRead?: boolean) => [...keys.all, 'list', page, limit, isRead ?? 'any'] as const,
  unread: () => [...keys.all, 'unread-count'] as const,
};

function unwrap<T>(payload: unknown): T {
  const env = payload as { data?: T };
  return (env?.data ?? payload) as T;
}

/** `isRead: false` lists only unread notifications; leave it out for all of them. */
export function useNotificationFeed(params?: { page?: number; limit?: number; isRead?: boolean }) {
  const page = params?.page ?? 1;
  const limit = params?.limit ?? 20;
  const isRead = params?.isRead;
  return useQuery({
    queryKey: keys.list(page, limit, isRead),
    queryFn: async (): Promise<NotificationFeed> => {
      const res = await api.get('/notifications', { params: { page, limit, ...(isRead === undefined ? {} : { isRead }) } });
      // The list endpoint returns the envelope at the top level.
      const body = apiData(res) as NotificationFeed;
      return {
        data: Array.isArray(body?.data) ? body.data : [],
        total: body?.total ?? 0,
        page: body?.page ?? page,
        limit: body?.limit ?? limit,
        unreadCount: body?.unreadCount ?? 0,
        hasMore: body?.hasMore ?? false,
      };
    },
  });
}

export function useUnreadNotificationCount(enabled = true) {
  return useQuery({
    queryKey: keys.unread(),
    enabled,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    queryFn: async (): Promise<number> => {
      const res = await api.get('/notifications/unread/count');
      const body = unwrap<{ count: number }>(res.data);
      return body?.count ?? 0;
    },
  });
}

export function useMarkNotificationRead() {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async (id: string) => {
      await api.patch(`/notifications/${id}/read`);
    },
    optimistic: (id) => {
      const unread = qc
        .getQueriesData<NotificationFeed>({ queryKey: [...keys.all, 'list'] })
        .some(([, feed]) => feed?.data.some((n) => n.id === id && !n.isRead));
      if (!unread) return [];
      const readAt = new Date().toISOString();
      return [
        {
          key: [...keys.all, 'list'],
          update: edit<NotificationFeed>((feed) => ({
            ...feed,
            unreadCount: feed.data.some((n) => n.id === id && !n.isRead) ? Math.max(0, feed.unreadCount - 1) : feed.unreadCount,
            data: feed.data.map((n) => (n.id === id ? { ...n, isRead: true, readAt } : n)),
          })),
        },
        { key: keys.unread(), update: countBy((count) => count - 1) },
      ];
    },
    errorMessage: 'Could not mark it as read',
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.all });
    },
  });
}

export function useMarkAllNotificationsRead() {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async () => {
      await api.patch('/notifications/read-all');
    },
    optimistic: () => {
      const readAt = new Date().toISOString();
      return [
        {
          key: [...keys.all, 'list'],
          update: edit<NotificationFeed>((feed) => ({ ...feed, unreadCount: 0, data: feed.data.map((n) => (n.isRead ? n : { ...n, isRead: true, readAt })) })),
        },
        { key: keys.unread(), update: countBy(() => 0) },
      ];
    },
    errorMessage: 'Could not mark them as read',
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.all });
    },
  });
}
