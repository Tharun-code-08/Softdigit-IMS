import type { EinvoiceStatus } from '@/hooks/accounting/use-gst-portal';
import { cn } from '@/lib/cn';

const STATUS_CLASS: Record<EinvoiceStatus, string> = {
  GENERATED: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300',
  PENDING: 'bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300',
  FAILED: 'bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300',
  CANCELLED: 'bg-muted text-muted-foreground',
};
const STATUS_LABEL: Record<EinvoiceStatus, string> = { GENERATED: 'IRN', PENDING: 'Pending', FAILED: 'Failed', CANCELLED: 'Cancelled' };

/** A document's e-invoice status: its IRN (shown on hover), pending, failed or cancelled. */
export function EinvoiceBadge({ status, irn, long = false }: { status: EinvoiceStatus; irn?: string | null; long?: boolean }) {
  const label = long && status === 'GENERATED' ? 'Generated' : STATUS_LABEL[status];
  return (
    <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', STATUS_CLASS[status])} title={irn ?? undefined}>
      {label}
    </span>
  );
}
