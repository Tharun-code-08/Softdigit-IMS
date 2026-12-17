import { cn } from '@/lib/cn';
import { FLAG_LABEL, STATUS_LABEL, type CountFlag, type CountStatus } from '@/lib/stocktake';

const pill = 'inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold';
const amber = 'border-amber-300 bg-amber-100 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300';
const sky = 'border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-300';
const green = 'border-emerald-300 bg-emerald-100 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300';
const red = 'border-rose-300 bg-rose-100 text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300';
const grey = 'border-border bg-muted text-muted-foreground';

const STATUS_STYLE: Record<string, string> = { DRAFT: grey, COUNTING: sky, REJECTED: red, PENDING_APPROVAL: amber, APPROVED: amber, POSTED: green, CANCELLED: grey };
const FLAG_STYLE: Record<CountFlag, string> = { NORMAL: grey, LARGE: amber, CRITICAL: red, INVESTIGATE: sky };

export function CountStatusBadge({ status }: { status: CountStatus }) {
  return <span className={cn(pill, STATUS_STYLE[status] ?? grey)} data-testid="count-status">{STATUS_LABEL[status] ?? status}</span>;
}

export function CountFlagBadge({ flag }: { flag: CountFlag }) {
  return <span className={cn(pill, FLAG_STYLE[flag])}>{FLAG_LABEL[flag]}</span>;
}
