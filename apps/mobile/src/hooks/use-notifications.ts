import { useEffect } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, type Href } from 'expo-router';
import { api } from '@/api/client';
import { useInFront } from '@/hooks/use-in-front';
import { unwrapData } from '@/lib/envelope';
import { approvalKeys, notificationKeys } from '@/lib/query-keys';
import { subscribeToNotifications, setupNotifications, registerPushToken } from '@/lib/notifications';
import { afterTapWords, isQuiet, needsWorkspaceSwitch, noticedChat, pushFromElsewhere, pushTarget, toPreferences, type NotificationPage, type NotificationPreferences } from '@/lib/notification-rules';
import { crmKeys } from '@/lib/crm/crm-keys';
import { isCrmLink } from '@/lib/crm/crm-links';
import { isHrLink } from '@/lib/hr/hr-links';
import { hrKeys } from '@/lib/hr/hr-keys';
import { openHrWebsite } from '@/lib/hr/open-page';
import { chatInFront, openNoticed } from '@/lib/open-ask-ai';
import { onChatNews } from '@/lib/send-papers';
import { switchWorkspace } from '@/lib/session';
import { whenConfirmed } from '@/lib/auth/confirmed';
import { whenUnlocked } from '@/lib/auth/lock-wait';
import { useAuthStore } from '@/store/authStore';
import { showToast } from '@/components/Toast';
import { getApiErrorMessage } from '@/lib/api-error';

const PAGE = 20;

/** The list answers `{ data: [...], total, ... }`, possibly inside the API's own envelope. */
function toPage(payload: unknown): NotificationPage {
  let value: unknown = payload;
  for (let i = 0; i < 2 && value && typeof value === 'object' && !Array.isArray((value as { data?: unknown }).data); i += 1) value = unwrapData(value);
  const page = (value ?? {}) as Partial<NotificationPage>;
  return { data: Array.isArray(page.data) ? page.data : [], total: page.total ?? 0, unreadCount: page.unreadCount ?? 0, hasMore: !!page.hasMore, page: page.page ?? 1 };
}

/** The server's notifications for this workspace, newest first, 20 at a time. */
export function useNotificationList(unreadOnly: boolean) {
  return useInfiniteQuery({
    queryKey: notificationKeys.list(unreadOnly),
    subscribed: useInFront(notificationKeys.list(unreadOnly)),
    initialPageParam: 1,
    queryFn: async ({ pageParam }) => {
      const res = await api.get('/notifications', { params: { page: pageParam, limit: PAGE, ...(unreadOnly ? { isRead: false } : {}) } });
      return toPage(res.data);
    },
    getNextPageParam: (last) => (last.hasMore ? last.page + 1 : undefined),
  });
}

const BELL_EVERY_MS = 2 * 60_000;

/**
 * Unread count for the bell: every 2 minutes, and when the app comes back to the front, while a page with the bell is in front. A push
 * refreshes it at once (useNotificationListener).
 */
export function useUnreadCount() {
  const user = useAuthStore((s) => s.user);
  return useQuery({
    queryKey: notificationKeys.unread(),
    enabled: !!user,
    subscribed: useInFront(),
    staleTime: BELL_EVERY_MS,
    refetchInterval: BELL_EVERY_MS,
    // However new it is: a push that came while the app was away was not heard.
    refetchOnWindowFocus: 'always',
    queryFn: async ({ client }) => {
      const res = await api.get('/notifications/unread/count');
      const count = Number(unwrapData<{ count?: number }>(res.data)?.count ?? 0);
      const before = client.getQueryData<number>(notificationKeys.unread());
      // Something new often waits for an approval of this person.
      if (before !== undefined && before !== count) void client.invalidateQueries({ queryKey: approvalKeys.count() });
      return count;
    },
  });
}

function useRefreshNotifications() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: notificationKeys.all });
}

export function useMarkRead() {
  const refresh = useRefreshNotifications();
  return useMutation({ mutationFn: (id: string) => api.patch(`/notifications/${id}/read`), onSuccess: refresh });
}

export function useMarkAllRead() {
  const refresh = useRefreshNotifications();
  return useMutation({ mutationFn: () => api.patch('/notifications/read-all'), onSuccess: refresh });
}

export function useDeleteNotification() {
  const refresh = useRefreshNotifications();
  return useMutation({ mutationFn: (id: string) => api.delete(`/notifications/${id}`), onSuccess: refresh });
}

/** The person's notification settings, kept on the server (the website shows the same ones). */
export function useNotificationPreferences() {
  return useQuery({
    queryKey: notificationKeys.preferences(),
    queryFn: async () => toPreferences(unwrapData<Record<string, unknown>>((await api.get('/notifications/preferences/my')).data)),
  });
}

export function useSaveNotificationPreferences() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (prefs: Partial<NotificationPreferences>) =>
      toPreferences(unwrapData<Record<string, unknown>>((await api.put('/notifications/preferences/my', prefs)).data)),
    onSuccess: (prefs) => qc.setQueryData(notificationKeys.preferences(), prefs),
  });
}

/**
 * Registers this phone with its app version, asks for permission and gives the server the push
 * token (sent only while signed in). Again after a change of person or workspace.
 */
export function useNotificationSetup() {
  const userId = useAuthStore((s) => s.user?.id);
  const companyId = useAuthStore((s) => s.user?.companyId);
  useEffect(() => {
    void (async () => {
      await setupNotifications();
      // The permission question must not come up over the unlock prompt.
      if (!(await whenUnlocked())) return;
      await registerPushToken();
    })();
  }, [userId, companyId]);
}

/**
 * A push that arrives refreshes the inbox and the bell, and is read already when it is about the chat in front. A tapped push marks its notification read
 * and opens its screen, switching workspace first when it came from another one.
 */
export function useNotificationListener() {
  const qc = useQueryClient();
  useEffect(() => {
    const refresh = (data: Record<string, unknown>) => {
      for (const queryKey of [notificationKeys.all, approvalKeys.all]) void qc.invalidateQueries({ queryKey });
      // Something new waits in the CRM or in HR: a page that shows it is read again.
      if (isCrmLink(data?.deepLink)) void qc.invalidateQueries({ queryKey: crmKeys.all });
      const chatId = noticedChat(data);
      if (chatId) onChatNews(pushTarget(data).companyId, chatId);
      if (isHrLink(data?.deepLink)) for (const queryKey of [hrKeys.approvals, hrKeys.payChanges, hrKeys.payChangesCount]) void qc.invalidateQueries({ queryKey });
    };
    return subscribeToNotifications({
      onReceive: (notification) => {
        const data = notification.request.content.data as Record<string, unknown>;
        const { notificationId } = pushTarget(data);
        if (!notificationId || !isQuiet(data, chatInFront())) return refresh(data);
        void api
          .patch(`/notifications/${notificationId}/read`)
          .catch(() => undefined)
          .then(() => refresh(data));
      },
      onOpen: (notification) => {
        void (async () => {
          const data = notification.request.content.data as Record<string, unknown>;
          const target = pushTarget(data);
          // The tap is kept while the app is locked, and dropped if the person signs out instead.
          if (!(await whenUnlocked())) return;
          // The app may just have opened: the company it is from can have been left, or be the one that is open by now.
          if (!(await whenConfirmed())) return;
          const user = useAuthStore.getState().user;
          // A push for a workspace this person is not in (the phone changed hands) opens the inbox.
          if (pushFromElsewhere(target, user?.companyId, user?.workspaces)) {
            router.push('/notifications' as Href);
            return;
          }
          let switchedTo: string | null = null;
          if (needsWorkspaceSwitch(target, user?.companyId)) {
            const name = user?.workspaces?.find((w) => w.companyId === target.companyId)?.companyName;
            if (name) showToast(`Switching to ${name}`, 'info');
            try {
              await switchWorkspace(target.companyId!);
            } catch (err) {
              showToast(getApiErrorMessage(err, 'Could not switch workspace.'), 'error');
              return;
            }
            // Pages opened before belong to the other workspace.
            if (router.canDismiss()) router.dismissAll();
            switchedTo = name ?? useAuthStore.getState().user?.workspaces?.find((w) => w.companyId === target.companyId)?.companyName ?? null;
          }
          if (target.notificationId) await api.patch(`/notifications/${target.notificationId}/read`).catch(() => undefined);
          refresh(data);
          openNoticed(target.route ?? '/notifications');
          const words = afterTapWords(target.route, switchedTo);
          if (words) showToast(words, 'info');
          // A part of HR that this app does not have: the inbox stays below it.
          if (!target.route && typeof data.deepLink === 'string' && isHrLink(data.deepLink)) openHrWebsite(data.deepLink);
        })();
      },
    });
  }, [qc]);
}
