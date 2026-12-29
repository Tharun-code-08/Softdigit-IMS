import { cn } from '@/lib/cn';

const variants: Record<string, string> = {
  DRAFT: 'border border-amber-300 bg-amber-100 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 dark:border-amber-500/30',
  POSTED: 'border border-emerald-300 bg-emerald-100 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 dark:border-emerald-500/30',
  CONFIRMED: 'border border-emerald-300 bg-emerald-100 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 dark:border-emerald-500/30',
  ACTIVE: 'border border-emerald-300 bg-emerald-100 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 dark:border-emerald-500/30',
  COMPLETED: 'border border-emerald-300 bg-emerald-100 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 dark:border-emerald-500/30',
  FULLY_RECEIVED: 'border border-emerald-300 bg-emerald-100 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 dark:border-emerald-500/30',
  PARTIALLY_RECEIVED: 'border border-sky-200 dark:border-sky-500/30 bg-sky-50 dark:bg-sky-500/10 text-sky-800 dark:text-sky-300',
  SENT: 'border border-sky-200 dark:border-sky-500/30 bg-sky-50 dark:bg-sky-500/10 text-sky-800 dark:text-sky-300',
  PAID: 'border border-emerald-300 bg-emerald-100 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 dark:border-emerald-500/30',
  PENDING: 'border border-amber-300 bg-amber-100 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 dark:border-amber-500/30',
  OPEN: 'border border-sky-200 dark:border-sky-500/30 bg-sky-50 dark:bg-sky-500/10 text-sky-800 dark:text-sky-300',
  CLOSED: 'border border-border bg-muted text-muted-foreground',
  APPROVED: 'border border-emerald-300 bg-emerald-100 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 dark:border-emerald-500/30',
  INACTIVE: 'border border-border bg-muted text-muted-foreground',
  DEACTIVE: 'border border-rose-300 bg-rose-100 dark:bg-rose-500/15 text-rose-800 dark:text-rose-300 dark:border-rose-500/30',
  DEACTIVATED: 'border border-rose-300 bg-rose-100 dark:bg-rose-500/15 text-rose-800 dark:text-rose-300 dark:border-rose-500/30',
  CANCELLED: 'border border-border bg-muted text-foreground',
};

/** PENDING_APPROVAL → "Pending approval", matching the sentence-case badges elsewhere. */
function formatStatusLabel(status: string): string {
  const words = String(status ?? '').replaceAll('_', ' ').trim().toLowerCase();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : '';
}

type StatusBadgeProps = {
  status: string;
  compact?: boolean;
  /** Words other than the status itself, in that status's colour. */
  label?: string;
  className?: string;
  'data-testid'?: string;
};

export function StatusBadge({ status, compact, label: words, className, 'data-testid': testId = 'status-badge' }: StatusBadgeProps) {
  const key = status?.toUpperCase?.() ?? status;
  const cls = variants[key] ?? 'border border-border bg-muted text-foreground';
  const label = words ?? formatStatusLabel(status);

  return (
    <span
      key={label}
      className={cn(
        'motion-badge-crossfade inline-flex items-center whitespace-nowrap rounded-full font-semibold',
        compact ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-1 text-xs',
        cls,
        className,
      )}
      data-testid={testId}
      aria-label={`Status: ${label}`}
    >
      {label}
    </span>
  );
}
