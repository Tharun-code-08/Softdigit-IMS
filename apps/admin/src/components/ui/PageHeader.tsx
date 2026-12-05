import type { ReactNode } from 'react';

/** The title row of a page: heading, one line on what the page is for, and its main actions. */
export function PageHeader({ title, description, actions, level = 1 }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; level?: 1 | 2 }) {
  const Heading = level === 1 ? 'h1' : 'h2';
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <Heading className={level === 1 ? 'text-2xl font-semibold tracking-tight text-slate-900' : 'text-lg font-semibold text-slate-900'}>{title}</Heading>
        {description && <p className="mt-0.5 text-sm text-slate-500">{description}</p>}
      </div>
      {actions && <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">{actions}</div>}
    </div>
  );
}
