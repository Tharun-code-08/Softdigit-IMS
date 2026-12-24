import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bell, Settings } from '@/components/ui/icons';
import { AppLayout } from '@/components/AppLayout';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { PageHeader } from '@/components/shared/page-header';
import { cn } from '@/lib/cn';
import { notificationVisual, timeAgo } from '@/lib/notification-presentation';
import { worksOnlyForHr } from '@/lib/roles';
import { useAuthStore } from '@/store/authStore';
import {
  useMarkAllNotificationsRead,
  useMarkNotificationRead,
  useNotificationFeed,
  type FeedNotification,
} from '@/hooks/use-notification-feed';

const PAGE_SIZE = 20;

type Filter = 'all' | 'unread';

/**
 * The user's notifications: everything sent to them, newest first. Unread ones are
 * marked; opening one marks it read and goes to what it is about. The alert rules
 * (who is told what, on which channel) live on their own page, linked from here.
 */
export function NotificationInboxPage() {
  const navigate = useNavigate();
  const hrAlone = useAuthStore((s) => worksOnlyForHr(s.user));
  const [filter, setFilter] = useState<Filter>('all');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const feed = useNotificationFeed({ limit, isRead: filter === 'unread' ? false : undefined });
  const markRead = useMarkNotificationRead();
  const markAllRead = useMarkAllNotificationsRead();

  const items = feed.data?.data ?? [];
  const unreadCount = feed.data?.unreadCount ?? 0;

  const choose = (next: Filter) => {
    setFilter(next);
    setLimit(PAGE_SIZE);
  };

  const open = (n: FeedNotification) => {
    if (!n.isRead) markRead.mutate(n.id);
    const target = n.deepLink || n.actionUrl;
    if (target && target.startsWith('/')) navigate(target);
  };

  return (
    <AppLayout active="Notifications">
      <div className="mx-auto max-w-3xl space-y-4">
        <PageHeader title="Notifications" description={unreadCount > 0 ? `${unreadCount} unread` : 'You’re all caught up.'}>
          <Button variant="outline" size="sm" onClick={() => markAllRead.mutate()} disabled={unreadCount === 0 || markAllRead.isPending}>
            Mark all read
          </Button>
          {!hrAlone && (
            <Button asChild variant="ghost" size="sm">
              <Link to="/notifications/settings">
                <Settings className="mr-1.5 h-4 w-4" aria-hidden="true" />
                Notification settings
              </Link>
            </Button>
          )}
        </PageHeader>

        <div role="tablist" aria-label="Show" className="inline-flex rounded-lg border border-border bg-card p-0.5 text-sm">
          {(['all', 'unread'] as const).map((value) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={filter === value}
              onClick={() => choose(value)}
              className={cn(
                'rounded-md px-3 py-1.5 font-medium text-muted-foreground transition-colors hover:text-foreground',
                filter === value && 'bg-muted text-foreground',
              )}
            >
              {value === 'all' ? 'All' : `Unread${unreadCount > 0 ? ` (${unreadCount})` : ''}`}
            </button>
          ))}
        </div>

        <Card className="overflow-hidden p-0">
          {feed.isLoading ? (
            <p className="px-5 py-12 text-center text-sm text-muted-foreground">Loading…</p>
          ) : feed.isError ? (
            <p className="px-5 py-12 text-center text-sm text-muted-foreground">Notifications could not be loaded. Try again in a moment.</p>
          ) : items.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-5 py-14 text-center">
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-muted text-muted-foreground">
                <Bell className="h-5 w-5" aria-hidden="true" />
              </span>
              <p className="text-sm font-medium">{filter === 'unread' ? 'No unread notifications' : 'No notifications yet'}</p>
              <p className="text-sm text-muted-foreground">{hrAlone ? 'New messages for you will show up here.' : 'New alerts about your stock, orders and approvals will show up here.'}</p>
            </div>
          ) : (
            <ul className="divide-y divide-border">
              {items.map((n) => {
                const { Icon, badgeClass } = notificationVisual(n.type, n.priority);
                return (
                  <li key={n.id}>
                    <button
                      type="button"
                      onClick={() => open(n)}
                      className={cn(
                        'flex w-full items-start gap-3 px-5 py-4 text-left transition-colors hover:bg-muted/60',
                        !n.isRead && 'bg-primary/[0.04]',
                      )}
                    >
                      <span className={cn('mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full', badgeClass)}>
                        <Icon className="h-[18px] w-[18px]" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className={cn('block text-sm text-foreground', n.isRead ? 'font-medium' : 'font-semibold')}>{n.title}</span>
                        {n.message && <span className="mt-0.5 block text-sm text-muted-foreground">{n.message}</span>}
                        <span className="mt-1 block text-xs text-muted-foreground">{timeAgo(n.createdAt)}</span>
                      </span>
                      {!n.isRead && <span className="mt-2 h-2 w-2 shrink-0 rounded-full bg-blue-500" aria-label="Unread" />}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        {feed.data?.hasMore && (
          <div className="flex justify-center">
            <Button variant="outline" size="sm" onClick={() => setLimit((current) => current + PAGE_SIZE)} disabled={feed.isFetching}>
              {feed.isFetching ? 'Loading…' : 'Load more'}
            </Button>
          </div>
        )}
      </div>
    </AppLayout>
  );
}
