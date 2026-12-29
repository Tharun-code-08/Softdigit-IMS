import { useEffect, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useSearchParams, useNavigate } from 'react-router-dom';
import clsx from 'clsx';
import { DataTable, Pager, type Column } from '@/components/ui/DataTable';
import { PageHeader } from '@/components/ui/PageHeader';
import { SearchInput, useDebouncedValue } from '@/components/ui/SearchInput';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useCursorPages } from '@/components/ui/useCursorPages';
import { buttonClass } from '@/components/ui/button';
import { QUEUE_LABEL, SUPPORT_CATEGORIES, SUPPORT_QUEUES, supportApi, type SupportListItem, type SupportPriority } from '@/lib/support-api';
import { CannedRepliesDialog } from './CannedRepliesDialog';
import { queueFrom, queueSearch } from './support-queue';
import { PriorityBadge, SlaTimer, STATUS_LABEL, statusTone, timeAgo } from './support-ui';
import { Select } from '@/components/ui/Select';
import { formatDateTime } from '@/lib/format';

/** The inbox refreshes every 10 seconds while the tab is visible (react-query pauses intervals in a hidden tab). */
export const INBOX_POLL_MS = 10_000;
/** The sweep runs every 5 minutes; three missed runs means it has stopped. */
const SWEEP_STALE_MS = 15 * 60_000;
const PRIORITIES: SupportPriority[] = ['URGENT', 'HIGH', 'NORMAL', 'LOW'];

/**
 * Support inbox: conversations by queue, with counts, search and filters. "Needs attention" holds the chats handed over
 * and waiting for a person; overdue chats (past their first-response time) are marked.
 */
export function SupportInboxPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const queue = queueFrom(params);
  // A link from a tenant page can prefill the search (?q=company code).
  const [search, setSearch] = useState(() => params.get('q') ?? '');
  const q = useDebouncedValue(search.trim());
  const [priority, setPriority] = useState<SupportPriority | ''>('');
  const [category, setCategory] = useState('');
  const [teamId, setTeamId] = useState('');
  const [cannedOpen, setCannedOpen] = useState(false);
  const pages = useCursorPages();
  const { reset } = pages;
  useEffect(() => reset(), [queue, q, priority, category, teamId, reset]);

  const teams = useQuery({ queryKey: ['support', 'teams'], queryFn: supportApi.teams, staleTime: 5 * 60_000 });
  const counts = useQuery({ queryKey: ['support', 'counts'], queryFn: supportApi.counts, refetchInterval: INBOX_POLL_MS });
  const list = useQuery({
    queryKey: ['support', 'list', queue, q, priority, category, teamId, pages.cursor],
    queryFn: () => supportApi.list({ queue, q, priority: priority || undefined, category: category || undefined, teamId: teamId || undefined, cursor: pages.cursor }),
    refetchInterval: INBOX_POLL_MS,
    placeholderData: keepPreviousData,
  });

  const sweepAt = counts.data?.sweepLastRunAt ? new Date(counts.data.sweepLastRunAt).getTime() : null;
  const sweepStale = counts.data && (sweepAt === null || Date.now() - sweepAt > SWEEP_STALE_MS);

  const columns: Column<SupportListItem>[] = [
    {
      key: 'subject',
      header: 'Conversation',
      cell: (row) => (
        <div className="min-w-[14rem]">
          <Link to={{ pathname: `/support/${row.id}`, search: queueSearch(queue).toString() }} className="font-medium text-slate-900 underline-offset-2 hover:underline">
            {row.subject || '(no subject)'}
          </Link>
          <p className="text-xs text-slate-500">
            {row.user.name ?? 'Customer'} · {row.company.companyName}
            {row.company.companyCode ? ` (${row.company.companyCode})` : ''}
          </p>
        </div>
      ),
    },
    { key: 'status', header: 'Status', cell: (row) => <StatusBadge status={row.status} tone={statusTone(row.status)} label={STATUS_LABEL[row.status]} /> },
    { key: 'priority', header: 'Priority', cell: (row) => <PriorityBadge priority={row.priority} /> },
    { key: 'team', header: 'Team', cell: (row) => row.team?.name ?? <span className="text-slate-400">–</span> },
    { key: 'sla', header: 'First response', cell: (row) => <SlaTimer item={row} /> },
    { key: 'assignee', header: 'Held by', cell: (row) => row.assignee?.name ?? <span className="text-slate-400">No one</span> },
    { key: 'last', header: 'Last message', cell: (row) => <span title={formatDateTime(row.lastMessageAt)}>{timeAgo(row.lastMessageAt)}</span> },
  ];

  return (
    <section className="space-y-5">
      <PageHeader
        title="Support"
        description="Customer chats. The assistant answers first; a chat needs a person when the customer asks, the assistant hands it over, or the assistant is unavailable."
        actions={
          <div className="flex gap-2">
            <Link to="/support/metrics" className={buttonClass('secondary', 'sm')}>
              Metrics
            </Link>
            <Link to="/support/help" className={buttonClass('secondary', 'sm')}>
              Help articles
            </Link>
            <button type="button" className={buttonClass('secondary', 'sm')} onClick={() => setCannedOpen(true)}>
              Canned replies
            </button>
          </div>
        }
      />

      {sweepStale && (
        <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900">
          The support sweep has not run {sweepAt ? `since ${formatDateTime(sweepAt)}` : 'yet'}. Unanswered chats are not being handed over and overdue
          alerts are not being sent. Check the worker and the support-sweep queue.
        </p>
      )}

      <nav aria-label="Queues" className="flex flex-wrap gap-2">
        {SUPPORT_QUEUES.map((key) => (
          <button
            key={key}
            type="button"
            aria-current={queue === key ? 'page' : undefined}
            onClick={() => setParams(queueSearch(key))}
            className={clsx(
              'inline-flex items-center gap-2 rounded-full border px-3 py-1 text-sm',
              queue === key ? 'border-primary bg-primary text-primary-foreground' : 'border-slate-300 text-slate-700 hover:bg-slate-100',
            )}
          >
            {QUEUE_LABEL[key]}
            <span className={clsx('rounded-full px-1.5 text-xs', queue === key ? 'bg-white/20' : 'bg-slate-100')}>{counts.data?.queues[key] ?? '–'}</span>
          </button>
        ))}
        {Boolean(counts.data?.overdue) && (
          <span className="inline-flex items-center rounded-full bg-red-50 px-3 py-1 text-sm font-medium text-red-700 ring-1 ring-red-200">{counts.data!.overdue} overdue</span>
        )}
      </nav>

      <div className="flex flex-wrap items-end gap-3">
        <SearchInput label="Search conversations" value={search} onChange={setSearch} placeholder="Subject, company, code or customer" className="w-72" />
        <label className="text-sm">
          <span className="block text-xs font-medium text-slate-600">Priority</span>
          <Select value={priority} onChange={(e) => setPriority(e.target.value as SupportPriority | '')} className="mt-1 rounded-md border border-slate-300 px-2 py-1.5">
            <option value="">Any</option>
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {p.toLowerCase()}
              </option>
            ))}
          </Select>
        </label>
        <label className="text-sm">
          <span className="block text-xs font-medium text-slate-600">Category</span>
          <Select value={category} onChange={(e) => setCategory(e.target.value)} className="mt-1 rounded-md border border-slate-300 px-2 py-1.5">
            <option value="">Any</option>
            {SUPPORT_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
        </label>
        <label className="text-sm">
          <span className="block text-xs font-medium text-slate-600">Team</span>
          <Select value={teamId} onChange={(e) => setTeamId(e.target.value)} className="mt-1 rounded-md border border-slate-300 px-2 py-1.5">
            <option value="">Any</option>
            {(teams.data ?? []).map((team) => (
              <option key={team.id} value={team.id}>
                {team.name}
              </option>
            ))}
          </Select>
        </label>
      </div>

      <DataTable
        caption={`${QUEUE_LABEL[queue]} conversations`}
        columns={columns}
        rows={list.data?.items}
        rowKey={(row) => row.id}
        loading={list.isPending}
        error={list.error}
        onRetry={() => void list.refetch()}
        onOpen={(row) => navigate({ pathname: `/support/${row.id}`, search: queueSearch(queue).toString() })}
        empty={<p className="py-6 text-center text-sm text-slate-500">No conversations in {QUEUE_LABEL[queue].toLowerCase()}.</p>}
      />
      <Pager hasPrevious={pages.hasPrevious} hasNext={Boolean(list.data?.nextCursor)} onPrevious={pages.previous} onNext={() => pages.next(list.data?.nextCursor)} busy={list.isFetching} />

      {cannedOpen && <CannedRepliesDialog onClose={() => setCannedOpen(false)} />}
    </section>
  );
}
