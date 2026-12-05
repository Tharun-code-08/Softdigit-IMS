import clsx from 'clsx';

export type StatusTone = 'success' | 'warning' | 'danger' | 'neutral' | 'info';

const toneClass: Record<StatusTone, string> = {
  success: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  warning: 'bg-amber-50 text-amber-800 ring-amber-200',
  danger: 'bg-red-50 text-red-700 ring-red-200',
  neutral: 'bg-slate-100 text-slate-600 ring-slate-200',
  info: 'bg-sky-100 text-sky-800 ring-sky-200',
};

/** Known statuses and their tone; anything else is neutral. */
const STATUS_TONE: Record<string, StatusTone> = {
  ACTIVE: 'success',
  SUSPENDED: 'warning',
  EXPIRED: 'danger',
  CANCELLED: 'neutral',
};

/** A status as a small coloured label. The text always says the status, so colour is never the only signal. */
export function StatusBadge({ status, tone, label }: { status: string; tone?: StatusTone; label?: string }) {
  return (
    <span className={clsx('inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1', toneClass[tone ?? STATUS_TONE[status] ?? 'neutral'])}>
      {label ?? status.replace(/_/g, ' ').toLowerCase()}
    </span>
  );
}
