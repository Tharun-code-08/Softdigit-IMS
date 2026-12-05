import clsx from 'clsx';
import type { StatusTone } from '@/components/ui/StatusBadge';
import type { SupportListItem, SupportPriority, SupportStatus } from '@/lib/support-api';

export const STATUS_LABEL: Record<SupportStatus, string> = {
  BOT: 'assistant answering',
  WAITING_HUMAN: 'waiting for a person',
  HUMAN: 'with a person',
  PENDING_CUSTOMER: 'waiting on customer',
  RESOLVED: 'resolved',
  CLOSED: 'closed',
};

export function statusTone(status: SupportStatus): StatusTone {
  if (status === 'WAITING_HUMAN') return 'warning';
  if (status === 'HUMAN' || status === 'PENDING_CUSTOMER') return 'info';
  if (status === 'RESOLVED') return 'success';
  return 'neutral';
}

const PRIORITY_CLASS: Record<SupportPriority, string> = {
  URGENT: 'bg-red-50 text-red-700 ring-red-200',
  HIGH: 'bg-amber-50 text-amber-800 ring-amber-200',
  NORMAL: 'bg-slate-100 text-slate-600 ring-slate-200',
  LOW: 'bg-slate-50 text-slate-500 ring-slate-200',
};

export function PriorityBadge({ priority }: { priority: SupportPriority }) {
  return <span className={clsx('inline-flex rounded-full px-2 py-0.5 text-xs font-medium ring-1', PRIORITY_CLASS[priority])}>{priority.toLowerCase()}</span>;
}

export function timeAgo(iso: string, now = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}

export function duration(ms: number): string {
  const minutes = Math.max(1, Math.round(Math.abs(ms) / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
}

/**
 * The first-response clock: runs from hand-over until a person first replies. Time waiting on the customer does not
 * count (the server pauses it). Shown only while it applies.
 */
export function SlaTimer({ item, now = Date.now() }: { item: Pick<SupportListItem, 'status' | 'firstResponseDueAt' | 'firstHumanResponseAt' | 'overdue'>; now?: number }) {
  if (item.firstHumanResponseAt) return <span className="text-xs text-slate-500">Answered</span>;
  if (item.status !== 'WAITING_HUMAN' || !item.firstResponseDueAt) return <span className="text-xs text-slate-400">–</span>;
  const left = new Date(item.firstResponseDueAt).getTime() - now;
  if (left < 0 || item.overdue) return <span className="text-xs font-semibold text-red-700">Overdue by {duration(left)}</span>;
  return <span className={clsx('text-xs', left < 30 * 60_000 ? 'font-semibold text-amber-700' : 'text-slate-600')}>{duration(left)} left</span>;
}
