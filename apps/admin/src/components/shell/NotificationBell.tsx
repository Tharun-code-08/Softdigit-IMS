import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { useId } from 'react';
import { Link } from 'react-router-dom';
import { buttonClass } from '@/components/ui/button';
import { errorMessage } from '@/lib/api';
import { notificationsApi, type PlatformNotification } from '@/lib/platform-api';
import { adminLink } from '@/lib/safe-redirect';
import { usePopover } from './usePopover';
import { formatDate } from '@/lib/format';

const severityDot: Record<PlatformNotification['severity'], string> = {
  CRITICAL: 'bg-red-600',
  HIGH: 'bg-amber-500',
  WARNING: 'bg-amber-500',
  INFO: 'bg-slate-400',
};

const ago = (iso: string) => {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return formatDate(iso);
};

/**
 * The platform notification inbox (revenue milestones, health alerts). The unread count refreshes every minute while
 * the tab is visible; the list loads when the panel opens.
 */
export function NotificationBell() {
  const client = useQueryClient();
  const { open, setOpen, root, button } = usePopover();
  const panelId = useId();
  const count = useQuery({ queryKey: ['notifications', 'unread'], queryFn: notificationsApi.unreadCount, refetchInterval: 60_000 });
  const list = useQuery({ queryKey: ['notifications', 'list'], queryFn: () => notificationsApi.list(20), enabled: open });
  const refresh = () => client.invalidateQueries({ queryKey: ['notifications'] });
  const markRead = useMutation({ mutationFn: notificationsApi.markRead, onSuccess: refresh });
  const markAll = useMutation({ mutationFn: notificationsApi.markAllRead, onSuccess: refresh });
  const unread = count.data ?? 0;

  return (
    <div ref={root} className="relative">
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
        onClick={() => setOpen((o) => !o)}
        className="relative rounded-md p-2 text-slate-600 hover:bg-slate-100"
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8">
          <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
          <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
        {unread > 0 && (
          <span aria-hidden="true" className="absolute -right-0.5 -top-0.5 min-w-[1.1rem] rounded-full bg-red-700 px-1 text-center text-[10px] font-semibold leading-[1.1rem] text-white">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>
      {open && (
        <div id={panelId} role="region" aria-label="Notifications" className="absolute right-0 top-full z-40 mt-2 w-96 max-w-[calc(100vw-2rem)] rounded-lg border border-slate-200 bg-white shadow-xl">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5">
            <h2 className="text-sm font-semibold text-slate-900">Notifications</h2>
            <button type="button" disabled={unread === 0 || markAll.isPending} onClick={() => markAll.mutate()} className={buttonClass('ghost', 'sm')}>
              Mark all read
            </button>
          </div>
          <div className="max-h-96 overflow-y-auto">
            {list.isError ? (
              <p role="alert" className="px-4 py-3 text-sm text-red-700">{errorMessage(list.error)}</p>
            ) : list.isPending ? (
              <p className="px-4 py-3 text-sm text-slate-500">Loading…</p>
            ) : list.data.length === 0 ? (
              <p className="px-4 py-6 text-center text-sm text-slate-500">No notifications.</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {list.data.map((item) => (
                  <li key={item.id} className={clsx('flex gap-3 px-4 py-3 text-sm', !item.isRead && 'bg-slate-50')}>
                    <span aria-hidden="true" className={clsx('mt-1.5 h-2 w-2 shrink-0 rounded-full', severityDot[item.severity])} />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-slate-900">
                        {item.title}
                        <span className="sr-only">, {item.severity.toLowerCase()}{item.isRead ? '' : ', unread'}</span>
                      </p>
                      <p className="mt-0.5 text-slate-600">{item.message}</p>
                      <p className="mt-1 flex flex-wrap gap-x-3 text-xs text-slate-500">
                        <span>{ago(item.createdAt)}</span>
                        {item.referenceType === 'SupportConversation' && item.referenceId && (
                          <Link to={`/support/${item.referenceId}`} onClick={() => setOpen(false)} className="underline">
                            Open conversation
                          </Link>
                        )}
                        {adminLink(item.actionUrl) && (
                          <Link to={adminLink(item.actionUrl)!} onClick={() => setOpen(false)} className="underline">
                            Look into it
                          </Link>
                        )}
                        {item.companyId && (
                          <Link to={`/tenants/${item.companyId}`} onClick={() => setOpen(false)} className="underline">
                            Open tenant
                          </Link>
                        )}
                        {!item.isRead && (
                          <button type="button" disabled={markRead.isPending} onClick={() => markRead.mutate(item.id)} className="underline">
                            Mark read
                          </button>
                        )}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
