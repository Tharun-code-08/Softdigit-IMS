import { cn } from '@/lib/cn';
import { Breadcrumbs } from '@/components/navigation/Breadcrumbs';
import { useLocation } from 'react-router-dom';
import { useBreadcrumbs } from '@/hooks/use-breadcrumbs';
import { useCustomModuleLabel } from '@/hooks/use-module-config';

type PageHeaderProps = {
  title: string;
  description?: string;
  children?: React.ReactNode;
  className?: string;
  breadcrumbs?: { label: string; href?: string }[];
  showBreadcrumbs?: boolean;
  /** Use 2 when the page is embedded under another page's h1 (e.g. a Settings tab). */
  headingLevel?: 1 | 2;
};

export function PageHeader({
  title,
  description,
  children,
  className,
  breadcrumbs,
  showBreadcrumbs = true,
  headingLevel = 1,
}: PageHeaderProps) {
  const Heading = headingLevel === 2 ? 'h2' : 'h1';
  const { items, subtitle } = useBreadcrumbs();
  const { pathname } = useLocation();
  const customLabel = useCustomModuleLabel()(pathname);
  // A module list page shows the organisation's own name for the module, if it set one.
  const resolvedTitle = (showBreadcrumbs && customLabel) || title;
  const resolvedItems = breadcrumbs ?? items;
  const resolvedDescription = description ?? subtitle;

  return (
    <div className={cn('workspace-page-header mb-5 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between', className)}>
      {/* The title keeps at least 16rem; when the actions don't fit beside it they wrap to their own row. */}
      <div className="min-w-0 sm:flex-[1_1_16rem]">
        {showBreadcrumbs && resolvedItems.length > 0 && (
          <Breadcrumbs items={resolvedItems} className="mb-1.5" />
        )}
        <Heading className="premium-title text-lg font-semibold sm:text-xl">{resolvedTitle}</Heading>
        {resolvedDescription && (
          <p className="mt-0.5 text-xs text-muted-foreground sm:text-sm">{resolvedDescription}</p>
        )}
      </div>
      {children && <div className="flex w-full flex-wrap items-center gap-2 sm:ml-auto sm:w-auto sm:max-w-full sm:justify-end">{children}</div>}
    </div>
  );
}
