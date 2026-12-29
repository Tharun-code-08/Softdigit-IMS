import { useEffect, useRef, type ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { useDocumentTitleOverride } from '@/hooks/use-document-title-override';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { IconButton, EmptyState, Button } from './basics';
import { HrIcon } from './icons';

export type Crumb = { label: string; to?: string };

/** `browserTitle`: for the tab and the history of the browser, when the title is not for everybody who uses it. */
type PageHeaderProps = { crumbs: Crumb[]; title: string; browserTitle?: string; subtitle?: ReactNode; badge?: ReactNode; actions?: ReactNode };

export function PageHeader({ crumbs, title, browserTitle = title, subtitle, badge, actions }: PageHeaderProps) {
  useDocumentTitleOverride(browserTitle);
  return (
    <header className="flex flex-wrap items-end gap-4">
      <div className="min-w-0 flex-1 basis-[280px]">
        <nav aria-label="Breadcrumb">
          <ol className="hr-foot flex flex-wrap items-center gap-2 text-hr-muted">
            {crumbs.map((crumb, index) => (
              <li key={crumb.label} className={cn('flex items-center gap-2', index === 2 && 'hr-foot-strong text-hr-ink')}>
                {index > 0 && <HrIcon name="chevron" size={12} strokeWidth={2.2} />}
                {crumb.to ? <Link to={crumb.to} className="rounded hover:underline">{crumb.label}</Link> : <span aria-current="page">{crumb.label}</span>}
              </li>
            ))}
          </ol>
        </nav>
        <div className="mt-1.5 flex flex-wrap items-center gap-3"><h1 className="hr-title-1 min-w-0 break-words">{title}</h1>{badge}</div>
        {subtitle && <p className="hr-sub mt-1.5 text-hr-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-3">{actions}</div>}
    </header>
  );
}

export function TabLinks({ label, tabs }: { label: string; tabs: { label: string; to: string }[] }) {
  const nav = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  // Some tabs come only once their numbers are known.
  const labels = tabs.map((tab) => tab.label).join();
  // On a small screen the page that is open can stand outside the row.
  useEffect(() => {
    const open = nav.current?.querySelector<HTMLElement>('[aria-current="page"]');
    if (nav.current && open) nav.current.scrollLeft = open.offsetLeft - nav.current.offsetLeft - (nav.current.clientWidth - open.offsetWidth) / 2;
  }, [pathname, labels]);
  return (
    <nav ref={nav} aria-label={label} className="flex overflow-x-auto">
      {tabs.map((tab) => (
        <NavLink
          key={tab.to}
          to={tab.to}
          end
          className={({ isActive }) => cn(
            'hr-foot-strong flex h-10 min-w-fit max-w-[190px] flex-1 items-center px-4 justify-center whitespace-nowrap border-b-2',
            isActive ? 'border-hr-accent font-semibold text-hr-accent' : 'border-hr-line text-hr-muted hover:bg-hr-subtle hover:text-hr-ink',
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
    <div role="group" aria-label={label} className="flex h-9 w-fit min-w-[168px] rounded-lg bg-hr-subtle p-0.5">
      {options.map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={option === value}
          onClick={() => onChange(option)}
          className={cn('hr-sub flex-1 whitespace-nowrap rounded-hr-control px-3.5', option === value ? 'bg-hr-surface font-semibold text-hr-ink shadow-sm' : 'text-hr-muted')}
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

type QueryLike<T> = { data: T | undefined; isError: boolean; error?: unknown; refetch: () => unknown };

/** The page while its data loads, and when the server does not answer. */
export function Loaded<T>({ query, children }: { query: QueryLike<T>; children: (data: T) => ReactNode }) {
  if (query.data !== undefined) return <>{children(query.data)}</>;
  if (query.isError) {
    return (
      <EmptyState
        icon="wifi-off"
        title="This did not load"
        body={getApiErrorMessage(query.error, 'Check the connection, then try again.')}
        action={<Button look="secondary" icon="refresh" onClick={() => void query.refetch()}>Try again</Button>}
      />
    );
  }
  return <div role="status" aria-label="Loading" className="h-64 animate-pulse rounded-hr-card bg-hr-subtle" />;
}
