import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { buttonClass } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { DataTable, Pager, type Column } from '@/components/ui/DataTable';
import { InlineError } from '@/components/ui/InlineError';
import { PageHeader } from '@/components/ui/PageHeader';
import { SearchInput, useDebouncedValue } from '@/components/ui/SearchInput';
import { Skeleton } from '@/components/ui/Skeleton';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/api';
import {
  BUSINESS_TYPE_LABEL,
  LEAD_STATUSES,
  PREFERRED_CALL_LABEL,
  SOURCE_LABEL,
  STATUS_LABEL,
  STATUS_TONE,
  followUpDay,
  followUpState,
  formatCalendarDay,
  leadsApi,
  type Lead,
  type LeadChange,
  type LeadDetail,
  type LeadStatus,
} from '@/lib/leads-api';
import { Select } from '@/components/ui/Select';

const PAGE_SIZE = 25;
const inputClass = 'w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm focus:border-slate-500 focus:outline-none';
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const shortDay = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

/** The follow-up day, loud when it is due today or overdue so the admin sees it at a glance. */
function FollowUp({ lead }: { lead: Pick<Lead, 'followUpOn' | 'status'> }) {
  const state = followUpState(lead);
  if (state === 'none') return <span className="text-slate-400">—</span>;
  const date = formatCalendarDay(lead.followUpOn);
  if (state === 'overdue') return <StatusBadge status="overdue" tone="danger" label={`Overdue · ${date}`} />;
  if (state === 'today') return <StatusBadge status="today" tone="warning" label={`Due today · ${date}`} />;
  return <span className="text-slate-700">{date}</span>;
}

/** The reason dialog for a change to one lead. One request id per dialog: a repeat click records the change once. */
function ChangeLeadDialog({ lead, change, onClose, onSaved }: { lead: Lead; change: LeadChange; onClose: () => void; onSaved: () => void }) {
  const [requestId] = useState(() => crypto.randomUUID());
  const [localError, setLocalError] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const toast = useToast();
  const save = useMutation({
    mutationFn: (reason: string) => leadsApi.update(lead.id, { ...change, reason, requestId }),
    onSuccess: async (result) => {
      await Promise.all([queryClient.invalidateQueries({ queryKey: ['leads'] }), queryClient.invalidateQueries({ queryKey: ['lead', lead.id] })]);
      toast.show(result.changed ? `Updated ${lead.businessName}` : 'Nothing was different, so nothing changed', 'success');
      onSaved();
    },
  });

  const lines: string[] = [];
  if (change.status) lines.push(`Status: ${STATUS_LABEL[lead.status]} → ${STATUS_LABEL[change.status]}`);
  if ('ownerEmail' in change) lines.push(`Owner: ${lead.ownerEmail ?? 'nobody'} → ${change.ownerEmail ?? 'nobody'}`);
  if ('followUpOn' in change) lines.push(`Follow-up: ${formatCalendarDay(lead.followUpOn)} → ${change.followUpOn ? formatCalendarDay(change.followUpOn) : 'none'}`);

  return (
    <ConfirmDialog
      title={`Update ${lead.businessName}?`}
      confirmLabel="Save changes"
      reason={{ required: true, maxLength: 500, label: 'Reason', placeholder: 'For example: spoke to the owner, demo booked for Friday' }}
      busy={save.isPending}
      error={localError ?? (save.error ? errorMessage(save.error) : null)}
      onConfirm={(reason) => {
        if (reason.length < 3) {
          setLocalError('Give a reason of at least 3 characters.');
          return;
        }
        setLocalError(null);
        save.mutate(reason);
      }}
      onCancel={onClose}
    >
      <ul className="list-disc space-y-1 pl-5">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </ConfirmDialog>
  );
}

/** Status, owner and follow-up day. Saving asks for a reason. */
function ChangeForm({ lead }: { lead: LeadDetail }) {
  const [status, setStatus] = useState<LeadStatus>(lead.status);
  const [owner, setOwner] = useState(lead.ownerEmail ?? '');
  const [followUp, setFollowUp] = useState(followUpDay(lead.followUpOn));
  const [error, setError] = useState<string | null>(null);
  const [change, setChange] = useState<LeadChange | null>(null);

  const build = (): LeadChange => {
    const next: LeadChange = {};
    if (status !== lead.status) next.status = status;
    const ownerValue = owner.trim();
    if (ownerValue !== (lead.ownerEmail ?? '')) next.ownerEmail = ownerValue || null;
    if (followUp !== followUpDay(lead.followUpOn)) next.followUpOn = followUp || null;
    return next;
  };
  const dirty = Object.keys(build()).length > 0;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (owner.trim() && !EMAIL.test(owner.trim())) {
      setError('The owner must be an email address, or empty for nobody.');
      return;
    }
    const next = build();
    if (Object.keys(next).length > 0) setChange(next);
  };

  return (
    <form noValidate onSubmit={submit} aria-label="Change status, owner and follow-up" className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block space-y-1 text-sm">
          <span className="font-medium">Status</span>
          <Select className={inputClass} value={status} onChange={(e) => setStatus(e.target.value as LeadStatus)}>
            {LEAD_STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </Select>
        </label>
        <label className="block space-y-1 text-sm">
          <span className="font-medium">Follow up on</span>
          <input className={inputClass} type="date" value={followUp} onChange={(e) => setFollowUp(e.target.value)} />
        </label>
        <label className="block space-y-1 text-sm sm:col-span-2">
          <span className="font-medium">Owner (email)</span>
          <input className={inputClass} type="email" value={owner} onChange={(e) => setOwner(e.target.value)} placeholder="Nobody yet" maxLength={320} />
        </label>
      </div>
      {error && (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}
      <button type="submit" disabled={!dirty} className={buttonClass('primary')}>
        Save changes…
      </button>
      {change && (
        <ChangeLeadDialog
          lead={lead}
          change={change}
          onClose={() => setChange(null)}
          onSaved={() => {
            setChange(null);
            setError(null);
          }}
        />
      )}
    </form>
  );
}

function Notes({ lead }: { lead: LeadDetail }) {
  const [body, setBody] = useState('');
  const queryClient = useQueryClient();
  const toast = useToast();
  const add = useMutation({
    mutationFn: (text: string) => leadsApi.addNote(lead.id, text),
    onSuccess: async () => {
      setBody('');
      toast.show('Note added', 'success');
      await queryClient.invalidateQueries({ queryKey: ['lead', lead.id] });
    },
  });
  const text = body.trim();

  return (
    <section aria-labelledby="lead-notes-heading" className="space-y-3">
      <h3 id="lead-notes-heading" className="text-sm font-semibold text-slate-900">
        Notes
      </h3>
      <form
        className="space-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (text && !add.isPending) add.mutate(text);
        }}
      >
        <label className="block text-sm">
          <span className="sr-only">New note</span>
          <textarea
            className={inputClass}
            rows={3}
            maxLength={2000}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="What was said, what was promised"
          />
        </label>
        {add.isError && (
          <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
            {errorMessage(add.error)}
          </p>
        )}
        <button type="submit" disabled={!text || add.isPending} className={buttonClass('secondary')}>
          {add.isPending ? 'Adding…' : 'Add note'}
        </button>
      </form>
      {lead.notes.length === 0 ? (
        <p className="text-sm text-slate-500">No notes yet.</p>
      ) : (
        <ul className="space-y-2">
          {lead.notes.map((note) => (
            <li key={note.id} className="rounded-md bg-slate-50 px-3 py-2 text-sm">
              <p className="whitespace-pre-wrap break-words text-slate-900">{note.body}</p>
              <p className="mt-1 text-xs text-slate-500">
                {note.authorEmail} · {when(note.createdAt)}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className="break-words text-slate-900">{children}</dd>
    </div>
  );
}

/** One request in full, with the controls to work it. */
function LeadPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const query = useQuery({ queryKey: ['lead', id], queryFn: () => leadsApi.get(id) });
  const lead = query.data;
  useEffect(() => {
    heading.current?.focus();
  }, [id, lead?.id]);

  return (
    <aside aria-label="Lead details" className="space-y-5 rounded-xl border border-slate-200 bg-white p-4 sm:p-5 lg:sticky lg:top-4 lg:self-start">
      {query.isError ? (
        <InlineError error={query.error} onRetry={() => void query.refetch()} />
      ) : !lead ? (
        <div className="space-y-3" aria-label="Loading lead">
          <Skeleton className="h-6 w-2/3" />
          <Skeleton className="h-24" />
        </div>
      ) : (
        <>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 ref={heading} tabIndex={-1} className="text-lg font-semibold text-slate-900 outline-none">
                {lead.businessName}
              </h2>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <StatusBadge status={lead.status} tone={STATUS_TONE[lead.status]} label={STATUS_LABEL[lead.status]} />
                <FollowUp lead={lead} />
              </div>
            </div>
            <button type="button" onClick={onClose} className={buttonClass('ghost', 'sm')}>
              Close details
            </button>
          </div>

          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <Fact label="Contact">{lead.name}</Fact>
            <Fact label="Phone">
              <a className="underline" href={`tel:${lead.phone.replace(/[^+\d]/g, '')}`}>
                {lead.phone}
              </a>
            </Fact>
            <Fact label="Email">
              <a className="underline" href={`mailto:${lead.email}`}>
                {lead.email}
              </a>
            </Fact>
            <Fact label="City">{lead.city ?? '—'}</Fact>
            <Fact label="Business type">{lead.businessType ? BUSINESS_TYPE_LABEL[lead.businessType] : '—'}</Fact>
            <Fact label="Shops and users">
              {lead.shops ?? '—'} shops · {lead.users ?? '—'} users
            </Fact>
            <Fact label="Software today">{lead.currentSoftware ?? '—'}</Fact>
            <Fact label="Best time to call">{lead.preferredCall ? PREFERRED_CALL_LABEL[lead.preferredCall] : '—'}</Fact>
            <Fact label="Came from">{SOURCE_LABEL[lead.source]}</Fact>
            <Fact label="Received">{when(lead.createdAt)}</Fact>
            <Fact label="Status changed">{when(lead.statusChangedAt)}</Fact>
          </dl>

          <div>
            <h3 className="text-xs uppercase tracking-wide text-slate-500">Their message</h3>
            {lead.message ? <p className="mt-1 whitespace-pre-wrap break-words rounded-md bg-slate-50 px-3 py-2 text-sm text-slate-900">{lead.message}</p> : <p className="mt-1 text-sm text-slate-500">They did not leave a message.</p>}
          </div>

          <ChangeForm key={`${lead.id}:${lead.updatedAt}`} lead={lead} />
          <Notes lead={lead} />
        </>
      )}
    </aside>
  );
}

/** Requests from the "Talk to us" form: who wants a call, what stage each one is at, and who owns it. */
export function LeadsPage() {
  const [status, setStatus] = useState<LeadStatus | ''>('');
  const [search, setSearch] = useState('');
  const [owner, setOwner] = useState('');
  const [skip, setSkip] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const q = useDebouncedValue(search.trim());
  const ownerFilter = useDebouncedValue(owner.trim());

  const filters = { ...(status ? { status } : {}), ...(q ? { q } : {}), ...(ownerFilter ? { owner: ownerFilter } : {}), take: PAGE_SIZE, skip };
  const query = useQuery({ queryKey: ['leads', filters], queryFn: () => leadsApi.list(filters), placeholderData: keepPreviousData });
  const counts = query.data?.counts ?? {};
  const all = LEAD_STATUSES.reduce((sum, s) => sum + (counts[s] ?? 0), 0);
  const rows = query.data?.items;

  const columns: Column<Lead>[] = [
    {
      key: 'business',
      header: 'Business',
      cell: (l) => (
        <button type="button" onClick={() => setSelected(l.id)} aria-current={selected === l.id ? 'true' : undefined} className={clsx('text-left font-medium underline-offset-2 hover:underline', selected === l.id && 'underline')}>
          {l.businessName}
        </button>
      ),
    },
    { key: 'name', header: 'Contact', cell: (l) => l.name },
    {
      key: 'reach',
      header: 'Phone / email',
      cell: (l) => (
        <>
          <div>{l.phone}</div>
          <div className="text-xs text-slate-500">{l.email}</div>
        </>
      ),
    },
    { key: 'city', header: 'City', className: 'text-slate-600', cell: (l) => l.city ?? '—' },
    { key: 'source', header: 'Came from', className: 'text-slate-600', cell: (l) => SOURCE_LABEL[l.source] },
    { key: 'status', header: 'Status', cell: (l) => <StatusBadge status={l.status} tone={STATUS_TONE[l.status]} label={STATUS_LABEL[l.status]} /> },
    { key: 'owner', header: 'Owner', className: 'text-slate-600', cell: (l) => l.ownerEmail ?? '—' },
    { key: 'followUp', header: 'Follow up', cell: (l) => <FollowUp lead={l} /> },
    { key: 'created', header: 'Received', className: 'whitespace-nowrap text-slate-600', cell: (l) => shortDay(l.createdAt) },
  ];

  const pick = (next: LeadStatus | '') => {
    setStatus(next);
    setSkip(0);
  };

  return (
    <section className="space-y-5">
      <PageHeader
        title="Leads"
        description="Requests from the Talk to us form on the website. Call each one back, then keep its status, owner and follow-up day up to date."
      />

      <div role="group" aria-label="Filter by status" className="flex flex-wrap gap-2">
        {[{ value: '' as const, label: 'All', count: all }, ...LEAD_STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s], count: counts[s] ?? 0 }))].map((tab) => (
          <button
            key={tab.value || 'all'}
            type="button"
            aria-pressed={status === tab.value}
            onClick={() => pick(tab.value)}
            className={clsx(
              'rounded-full px-3 py-1 text-sm font-medium ring-1',
              status === tab.value ? 'bg-slate-900 text-white ring-slate-900' : 'bg-white text-slate-700 ring-slate-300 hover:bg-slate-100',
            )}
          >
            {tab.label} <span className={status === tab.value ? 'text-slate-300' : 'text-slate-500'}>({tab.count})</span>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap gap-2">
        <SearchInput
          label="Search leads"
          placeholder="Name, business, phone or email"
          value={search}
          onChange={(value) => {
            setSearch(value);
            setSkip(0);
          }}
        />
        <SearchInput
          label="Filter by owner"
          placeholder="Owner email"
          value={owner}
          onChange={(value) => {
            setOwner(value);
            setSkip(0);
          }}
        />
      </div>

      <div className={clsx('gap-6', selected && 'lg:grid lg:grid-cols-[minmax(0,1fr)_26rem]')}>
        <div className="min-w-0 space-y-3">
          <DataTable
            caption="Leads, newest first"
            columns={columns}
            rows={rows}
            rowKey={(l) => l.id}
            loading={query.isPending}
            error={query.error}
            onRetry={() => void query.refetch()}
            empty={status || q || ownerFilter ? 'No leads match these filters.' : 'No leads yet.'}
          />
          {query.data && (
            <p className="text-xs text-slate-500">
              {query.data.total === 0 ? '0 leads' : `Showing ${skip + 1}–${skip + query.data.items.length} of ${query.data.total}`}
            </p>
          )}
          <Pager
            hasPrevious={skip > 0}
            hasNext={Boolean(query.data) && skip + (query.data?.items.length ?? 0) < (query.data?.total ?? 0)}
            busy={query.isFetching}
            onPrevious={() => setSkip(Math.max(0, skip - PAGE_SIZE))}
            onNext={() => setSkip(skip + PAGE_SIZE)}
          />
        </div>
        {selected && <LeadPanel key={selected} id={selected} onClose={() => setSelected(null)} />}
      </div>
    </section>
  );
}
