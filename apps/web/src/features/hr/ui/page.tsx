import type { ReactNode } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { useDocumentTitleOverride } from '@/hooks/use-document-title-override';
import { cn } from '@/lib/cn';
import { IconButton, EmptyState, Button } from './basics';
import { HrIcon } from './icons';

export type Crumb = { label: string; to?: string };

type PageHeaderProps = { crumbs: Crumb[]; title: string; subtitle?: string; badge?: ReactNode; actions?: ReactNode };

export function PageHeader({ crumbs, title, subtitle, badge, actions }: PageHeaderProps) {
  useDocumentTitleOverride(title);
  return (
    <header className="flex items-end gap-4">
      <div className="min-w-0 flex-1">
        <nav aria-label="Breadcrumb">
          <ol className="hr-foot flex items-center gap-2 text-hr-muted">
            {crumbs.map((crumb, index) => (
              <li key={crumb.label} className={cn('flex items-center gap-2', index === 2 && 'hr-foot-strong text-hr-ink')}>
                {index > 0 && <HrIcon name="chevron" size={12} strokeWidth={2.2} />}
                {crumb.to ? <Link to={crumb.to} className="rounded hover:underline">{crumb.label}</Link> : <span aria-current="page">{crumb.label}</span>}
              </li>
            ))}
          </ol>
        </nav>
        <div className="mt-1.5 flex items-center gap-3"><h1 className="hr-title-1">{title}</h1>{badge}</div>
        {subtitle && <p className="hr-sub mt-1.5 text-hr-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex shrink-0 gap-4">{actions}</div>}
    </header>
  );
}

export function TabLinks({ label, tabs }: { label: string; tabs: { label: string; to: string }[] }) {
  return (
    <nav aria-label={label} className="flex">
      {tabs.map((tab) => (
        <NavLink
          key={tab.to}
          to={tab.to}
          end
          className={({ isActive }) => cn(
            'hr-sub flex h-11 w-[190px] items-center justify-center whitespace-nowrap border-b',
            isActive ? 'border-b-2 border-hr-accent font-semibold text-hr-ink' : 'border-hr-line text-hr-muted hover:text-hr-ink',
          )}
        >
          {tab.label}
        </NavLink>
      ))}
    </nav>
  );
}

export function Segmented<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (value: T) => void; options: readonly T[] }) {
  return (
    <div role="group" aria-label={label} className="flex h-9 w-[168px] rounded-full bg-hr-subtle p-0.5">
      {options.map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={option === value}
          onClick={() => onChange(option)}
          className={cn('hr-sub flex-1 rounded-full', option === value ? 'bg-hr-surface font-semibold text-hr-ink shadow-sm' : 'text-hr-muted')}
        >
          {option}
        </button>
      ))}
    </div>
  );
}

/** Previous, the field itself, next. */
export function Stepped({ what, onPrevious, onNext, children }: { what: string; onPrevious: () => void; onNext?: () => void; children: ReactNode }) {
  return (
    <>
      <IconButton icon="chevron-left" label={`Previous ${what}`} onClick={onPrevious} />
      {children}
      <IconButton icon="chevron" label={`Next ${what}`} onClick={onNext} disabled={!onNext} />
    </>
  );
}

type QueryLike<T> = { data: T | undefined; isError: boolean; refetch: () => unknown };

/** The page while its data loads, and when the server does not answer. */
export function Loaded<T>({ query, children }: { query: QueryLike<T>; children: (data: T) => ReactNode }) {
  if (query.data !== undefined) return <>{children(query.data)}</>;
  if (query.isError) {
    return (
      <EmptyState
        icon="wifi-off"
        title="This did not load"
        body="Check the connection, then try again."
        action={<Button look="secondary" icon="refresh" onClick={() => void query.refetch()}>Try again</Button>}
      />
    );
  }
  return <div role="status" aria-label="Loading" className="h-64 animate-pulse rounded-hr-card bg-hr-subtle" />;
}
