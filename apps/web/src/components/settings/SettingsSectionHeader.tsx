import { cn } from '@/lib/cn';

type SettingsSectionHeaderProps = {
  title: string;
  description?: string;
  children?: React.ReactNode;
  className?: string;
};

/**
 * Heading for a section inside the Settings page. Same layout as PageHeader, but an h2:
 * the page already has its "Settings" h1, so a second h1 per tab breaks the outline.
 */
export function SettingsSectionHeader({ title, description, children, className }: SettingsSectionHeaderProps) {
  return (
    <div className={cn('mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between', className)}>
      <div className="min-w-0">
        <h2 className="text-lg font-semibold sm:text-xl">{title}</h2>
        {description && <p className="mt-0.5 text-xs text-muted-foreground sm:text-sm">{description}</p>}
      </div>
      {children && <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:justify-end">{children}</div>}
    </div>
  );
}
