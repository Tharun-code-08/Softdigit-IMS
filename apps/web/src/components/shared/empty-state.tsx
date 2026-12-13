import { FileText, type LucideIcon } from '@/components/ui/icons';
import { cn } from '@/lib/cn';

type EmptyStateProps = {
  icon?: LucideIcon;
  title: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
  /** For a list inside a page or a card: a small icon and one line, without a heading. */
  compact?: boolean;
};

export function EmptyState({ icon: Icon = FileText, title, description, action, className, compact }: EmptyStateProps) {
  return (
    <div
      className={cn(
        'motion-fade-up flex flex-col items-center justify-center text-center',
        compact ? 'gap-2 px-4 py-6' : 'py-16',
        className,
      )}
    >
      <div className={cn('flex items-center justify-center bg-muted/80 ring-1 ring-border', compact ? 'h-10 w-10 rounded-xl' : 'h-20 w-20 rounded-2xl')}>
        <Icon className={cn('text-muted-foreground', compact ? 'h-5 w-5' : 'h-10 w-10')} strokeWidth={1.5} aria-hidden="true" />
      </div>
      {compact ? <p className="max-w-md text-sm text-muted-foreground">{title}</p> : <h2 className="mt-5 text-lg font-semibold text-foreground">{title}</h2>}
      {description ? (
        <p className={cn('max-w-sm text-sm leading-relaxed text-muted-foreground', !compact && 'mt-2')}>{description}</p>
      ) : null}
      {action ? <div className={compact ? undefined : 'mt-5'}>{action}</div> : null}
    </div>
  );
}
