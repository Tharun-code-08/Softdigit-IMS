import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { Link, useSearchParams } from 'react-router-dom';
import { InlineError } from '@/components/ui/InlineError';
import { Select } from '@/components/ui/Select';
import { Skeleton } from '@/components/ui/Skeleton';
import { QUEUE_LABEL, SUPPORT_QUEUES, supportApi } from '@/lib/support-api';
import { queueFrom, queueSearch } from './support-queue';
import { SlaTimer, timeAgo } from './support-ui';

/** The queue beside an open chat, so the next one is a press away. Refreshes like the inbox. */
export function ChatList({ openId, pollMs }: { openId: string; pollMs: number }) {
  const [params, setParams] = useSearchParams();
  const queue = queueFrom(params);
  const list = useQuery({ queryKey: ['support', 'list', queue, 'beside'], queryFn: () => supportApi.list({ queue }), refetchInterval: pollMs });
  return (
    <nav aria-label="Chats" className="card flex max-h-[calc(100vh-8rem)] flex-col self-start overflow-hidden text-sm">
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 p-2">
        <Select
          aria-label="Queue"
          value={queue}
          onChange={(e) => setParams(queueSearch(e.target.value), { replace: true })}
          className="rounded-md border border-slate-300 px-2 py-1"
        >
          {SUPPORT_QUEUES.map((q) => (
            <option key={q} value={q}>
              {QUEUE_LABEL[q]}
            </option>
          ))}
        </Select>
        <Link to={{ pathname: '/support', search: queueSearch(queue).toString() }} className="text-xs text-slate-700 underline-offset-2 hover:underline">
          Inbox
        </Link>
      </div>
      {list.isPending ? (
        <Skeleton className="m-2 h-24" />
      ) : list.isError ? (
        <div className="p-2">
          <InlineError error={list.error} onRetry={() => void list.refetch()} />
        </div>
      ) : list.data.items.length === 0 ? (
        <p className="p-3 text-slate-500">No conversations in {QUEUE_LABEL[queue].toLowerCase()}.</p>
      ) : (
        <ul className="min-h-0 divide-y divide-slate-100 overflow-y-auto">
          {list.data.items.map((row) => (
            <li key={row.id}>
              <Link
                to={{ pathname: `/support/${row.id}`, search: queueSearch(queue).toString() }}
                aria-current={row.id === openId ? 'page' : undefined}
                className={clsx('block px-3 py-2', row.id === openId ? 'bg-slate-100' : 'hover:bg-slate-50')}
              >
                <span className="block truncate font-medium text-slate-900">{row.subject || '(no subject)'}</span>
                <span className="block truncate text-xs text-slate-500">{row.company.companyName}</span>
                <span className="flex items-center justify-between gap-2">
                  <SlaTimer item={row} />
                  <span className="text-xs text-slate-500">{timeAgo(row.lastMessageAt)}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {list.data?.nextCursor && <p className="border-t border-slate-100 px-3 py-2 text-xs text-slate-500">More in the inbox.</p>}
    </nav>
  );
}
