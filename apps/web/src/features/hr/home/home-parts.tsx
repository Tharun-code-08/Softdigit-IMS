import { Fragment, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { NameList } from '@/hooks/use-hr-home';
import { FROM_HR } from '../employees/form-link';
import { Badge, TextLink } from '../ui/basics';
import { HrIcon } from '../ui/icons';
import type { StatusName } from '../ui/status';

export const LINE = 'border-t border-hr-line';
const LINK = 'flex items-center gap-3 px-4 py-3 hover:bg-hr-subtle';

/** A line of a card that leads to the page about it. */
export function LinkRow({ to, title, text, status }: { to: string; title: string; text: string; status?: StatusName }) {
  return (
    <li className={LINE}>
      <Link to={to} state={FROM_HR} className={LINK}>
        <span className="min-w-0 flex-1">
          <span className="hr-body-medium block">{title}</span>
          <span className="hr-foot block text-hr-muted">{text}</span>
        </span>
        {status && <Badge status={status} />}
        <HrIcon name="chevron" size={16} className="shrink-0 text-hr-muted" />
      </Link>
    </li>
  );
}

/** A number, with the page that has those lines. */
export function CountRow({ label, count, to }: { label: string; count: number; to?: string }) {
  const body = (
    <>
      <span className="hr-sub min-w-0 flex-1">{label}</span>
      <span className="hr-sub-strong tabular-nums">{count}</span>
    </>
  );
  if (!to) return <li className={`${LINE} flex items-center gap-3 px-4 py-3`}>{body}</li>;
  return <li className={LINE}><Link to={to} className={LINK}>{body}<HrIcon name="chevron" size={16} className="shrink-0 text-hr-muted" /></Link></li>;
}

/** Somebody by name, each with the page where one looks at them. Nothing while there is nobody. */
export function NameRow({ title, list, to, all }: { title: string; list: NameList; to: (id: string) => string; /** The page that has everybody. */ all?: { to: string; label: string } }) {
  if (list.count === 0) return null;
  return (
    <li className={`${LINE} flex flex-col gap-1 px-4 py-3`}>
      <div className="flex items-start justify-between gap-4">
        <p className="hr-body-medium min-w-0">{title}: {list.count}</p>
        {all && <TextLink to={all.to} aria-label={`${all.label}: ${title}`} className="shrink-0">{all.label}</TextLink>}
      </div>
      <Names list={list} to={to} />
    </li>
  );
}

export function Names({ list, to }: { list: NameList; to: (id: string) => string }) {
  const more = list.count - list.people.length;
  return (
    <p className="hr-sub wrap-anywhere">
      {list.people.map(({ id, name }, index) => <Fragment key={id}>{index > 0 && ', '}<TextLink to={to(id)}>{name}</TextLink></Fragment>)}
      {more > 0 && ` and ${more} more`}
    </p>
  );
}

/** What a card says when there is nothing to list. */
export const Calm = ({ children }: { children: ReactNode }) => <p className={`${LINE} hr-sub px-4 py-3 text-hr-muted`}>{children}</p>;

export const employeePath = (id: string, tab?: string) => `/hr/employees/${id}${tab ? `?tab=${tab}` : ''}`;
