import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { buttonClass } from '@/components/ui/button';
import { Pager } from '@/components/ui/DataTable';
import { InlineError } from '@/components/ui/InlineError';
import { PageHeader } from '@/components/ui/PageHeader';
import { StatTile } from '@/components/ui/StatTile';
import { useCursorPages } from '@/components/ui/useCursorPages';
import { commsApi, type NoReplySource } from '@/lib/ops-api';
import { MailDetailDialog, NO_REPLY_STATUS_LABEL, NO_REPLY_STATUSES, NO_REPLY_TYPE_LABEL, NO_REPLY_TYPES, NoReplyMailTable, SearchForm, StorageNote } from './shared';
import { Select } from '@/components/ui/Select';
import { formatDate } from '@/lib/format';

const DEFAULT_DAYS = 30;
const pad = (n: number) => String(n).padStart(2, '0');
/** A date as the date input shows it, in the operator's own time zone. */
export const dayString = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** The start of a local day (or of the day after it), as the instant the API filters on. */
export function dayBoundary(value: string, after: boolean): string | undefined {
  const [y, m, d] = value.split('-').map(Number);
  if (!y || !m || !d) return undefined;
  return new Date(y, m - 1, after ? d + 1 : d).toISOString();
}

/**
 * Every email sent from no-reply@: the platform's own (codes, notices, receipts, alerts) and workspaces' mail sent as
 * "<Shop> via SoftdigitIMS" (documents, reminders, invitations, dunning). Full addresses; opening one is audited.
 */
export function NoReplyMailPage() {
  const [params] = useSearchParams();
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [status, setStatus] = useState('');
  const [from, setFrom] = useState(() => dayString(new Date(Date.now() - DEFAULT_DAYS * 86_400_000)));
  const [to, setTo] = useState(() => dayString(new Date()));
  const [company, setCompany] = useState<{ id: string; name: string | null } | null>(() => {
    const id = params.get('companyId');
    return id ? { id, name: params.get('workspace') } : null;
  });
  const [open, setOpen] = useState<{ source: NoReplySource; id: string } | null>(null);
  const pages = useCursorPages();

  const filters = { q: q || undefined, type: type || undefined, status: status || undefined, companyId: company?.id, from: dayBoundary(from, false), to: dayBoundary(to, true) };
  const list = useQuery({
    queryKey: ['comms', 'no-reply-mail-list', filters, pages.cursor],
    queryFn: () => commsApi.noReplyMail({ ...filters, cursor: pages.cursor }),
    placeholderData: keepPreviousData,
  });
  const d = list.data;
  const by = d?.byStatus;
  const n = (...keys: (keyof NonNullable<typeof by>)[]) => (by ? keys.reduce((sum, k) => sum + (by[k] ?? 0), 0) : 0);
  const sent = n('SENT', 'DELIVERED', 'BOUNCED', 'COMPLAINED');
  const bad = n('FAILED', 'SUPPRESSED', 'BOUNCED', 'COMPLAINED');
  const total = sent + n('QUEUED', 'FAILED', 'SUPPRESSED');
  const change = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    pages.reset();
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="No-reply mail"
        description="Every email sent from no-reply@softdigitconsulting.com: the platform's own mail, and workspaces' mail sent as “<Shop> via SoftdigitIMS”. Opening an email is recorded in the audit trail."
      />
      <div className="grid gap-3 sm:grid-cols-3">
        <StatTile label="Sent" loading={list.isPending} error={list.isError ? 'Not loaded' : null} value={sent} hint={by ? `Accepted by the mail provider. ${by.QUEUED} queued, ${total} in all.` : undefined} />
        <StatTile label="Delivered" loading={list.isPending} error={list.isError ? 'Not loaded' : null} value={by?.DELIVERED ?? 0} hint={sent ? `${Math.round(((by?.DELIVERED ?? 0) / sent) * 100)}% of sent` : undefined} />
        <StatTile
          label="Failed, bounced or complained"
          loading={list.isPending}
          error={list.isError ? 'Not loaded' : null}
          value={bad}
          hint={by ? `${n('FAILED', 'SUPPRESSED')} not sent, ${by.BOUNCED} bounced, ${by.COMPLAINED} reported as spam` : undefined}
        />
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <SearchForm
          label="Address or subject"
          placeholder="name@example.com or part of a subject"
          initial={q}
          hint="A whole address finds that person's mail (recorded in the audit trail)."
          onSearch={change(setQ)}
        />
        <label className="text-sm">
          <span className="block text-slate-700">Type</span>
          <Select value={type} onChange={(e) => change(setType)(e.target.value)} className="mt-1 rounded-md border border-slate-300 bg-white px-2 py-1.5">
            <option value="">All</option>
            {NO_REPLY_TYPES.map((t) => (
              <option key={t} value={t}>
                {NO_REPLY_TYPE_LABEL[t]}
              </option>
            ))}
          </Select>
        </label>
        <label className="text-sm">
          <span className="block text-slate-700">Status</span>
          <Select value={status} onChange={(e) => change(setStatus)(e.target.value)} className="mt-1 rounded-md border border-slate-300 bg-white px-2 py-1.5">
            <option value="">All</option>
            {NO_REPLY_STATUSES.map((s) => (
              <option key={s} value={s}>
                {NO_REPLY_STATUS_LABEL[s]}
              </option>
            ))}
          </Select>
        </label>
        <label className="text-sm">
          <span className="block text-slate-700">From</span>
          <input type="date" value={from} max={to} onChange={(e) => e.target.value && change(setFrom)(e.target.value)} className="mt-1 rounded-md border border-slate-300 bg-white px-2 py-1" />
        </label>
        <label className="text-sm">
          <span className="block text-slate-700">To</span>
          <input type="date" value={to} min={from} onChange={(e) => e.target.value && change(setTo)(e.target.value)} className="mt-1 rounded-md border border-slate-300 bg-white px-2 py-1" />
        </label>
      </div>
      {company && (
        <p className="flex items-center gap-2 text-sm">
          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-slate-700">Workspace: {company.name ?? company.id}</span>
          <button type="button" className={buttonClass('ghost', 'sm')} onClick={() => change(setCompany)(null)}>
            Show all workspaces
          </button>
        </p>
      )}
      {d && filters.from && new Date(d.from).getTime() > new Date(filters.from).getTime() + 1000 && (
        <p className="text-xs text-slate-500">The logs keep {d.retentionDays} days: showing mail from {formatDate(d.from)}.</p>
      )}
      {list.isError ? (
        <InlineError error={list.error} onRetry={() => void list.refetch()} />
      ) : (
        <NoReplyMailTable
          caption="No-reply mail"
          loading={list.isPending}
          items={d?.items ?? []}
          onOpen={(m) => setOpen({ source: m.source, id: m.id })}
          onWorkspace={(m) => m.companyId && change(setCompany)({ id: m.companyId, name: m.companyName })}
        />
      )}
      <Pager hasPrevious={pages.hasPrevious} hasNext={!!d?.nextCursor} busy={list.isFetching} onPrevious={pages.previous} onNext={() => pages.next(d?.nextCursor)} />
      <StorageNote bodyDays={d?.bodyDays} logDays={d?.logDays} />
      {open && <MailDetailDialog source={open.source} id={open.id} onClose={() => setOpen(null)} />}
    </div>
  );
}
