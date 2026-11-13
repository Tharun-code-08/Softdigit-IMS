import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/cn';
import { STATUS_LABELS, statusTone, type ImportStatus, type IssueSeverity } from '@/api/imports';

/**
 * A determinate progress bar. Only ever fed real counts from the API: when the
 * total is unknown it says so instead of animating a fake percentage.
 */
export function ProgressBar({ value, max, label, className }: { value: number; max: number; label: string; className?: string }) {
  const known = max > 0;
  const percent = known ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div className={cn('space-y-1', className)}>
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>{label}</span>
        <span>{known ? `${value.toLocaleString()} / ${max.toLocaleString()} (${percent}%)` : 'Starting…'}</span>
      </div>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={known ? max : undefined}
        aria-valuenow={known ? value : undefined}
        className="h-2 w-full overflow-hidden rounded-full bg-muted"
      >
        <div className="h-full rounded-full bg-primary transition-[width] duration-500" style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

export function ImportStatusBadge({ status }: { status: ImportStatus }) {
  return <Badge variant={statusTone(status)}>{STATUS_LABELS[status]}</Badge>;
}

const SEVERITY_TONE: Record<IssueSeverity, 'destructive' | 'warning' | 'info' | 'secondary'> = {
  CRITICAL: 'destructive',
  ERROR: 'destructive',
  WARNING: 'warning',
  INFO: 'info',
};

export function SeverityBadge({ severity }: { severity: IssueSeverity }) {
  return <Badge variant={SEVERITY_TONE[severity]}>{severity.charAt(0) + severity.slice(1).toLowerCase()}</Badge>;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  return new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}
