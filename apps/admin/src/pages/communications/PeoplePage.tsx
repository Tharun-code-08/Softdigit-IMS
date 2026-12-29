import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Link, useParams, useSearchParams, useNavigate } from 'react-router-dom';
import { EmptyRow, Section, Table, td, tdNum, th, thNum } from '@/components/OpsBits';
import { buttonClass } from '@/components/ui/button';
import { Pager } from '@/components/ui/DataTable';
import { InlineError } from '@/components/ui/InlineError';
import { PageHeader } from '@/components/ui/PageHeader';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useCursorPages } from '@/components/ui/useCursorPages';
import { commsApi, when, type MailPerson, type MailPersonSource, type NoReplySource } from '@/lib/ops-api';
import { MailDetailDialog, NoReplyMailTable, SearchForm, StorageNote } from './shared';
import { Select } from '@/components/ui/Select';
import { rowOpenProps } from '@/lib/row-open';

export const PERSON_SOURCES: MailPersonSource[] = ['user', 'billing', 'customer', 'supplier', 'suppressed', 'recipient'];
export const PERSON_SOURCE_LABEL: Record<MailPersonSource, string> = {
  user: 'User account',
  billing: 'Billing contact',
  customer: 'Customer',
  supplier: 'Supplier',
  suppressed: 'Blocked address',
  recipient: 'Other recipient',
};

const choice = (value: boolean | null) => (value === null ? <span className="text-slate-400">–</span> : value ? 'Yes' : 'No');
const personPath = (email: string) => `/communications/people/${encodeURIComponent(email)}`;

function Sources({ sources }: { sources: MailPersonSource[] }) {
  return (
    <span className="flex flex-wrap gap-1">
      {sources.map((s) => (
        <span key={s} className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-700">
          {PERSON_SOURCE_LABEL[s]}
        </span>
      ))}
    </span>
  );
}

/**
 * Everyone the platform address writes to or knows: user accounts, billing contacts, blocked addresses, and a
 * workspace's customers and suppliers once they have received mail from the platform address. Workspace contacts are
 * listed here only; they are never part of a marketing audience.
 */
export function PeoplePage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [q, setQ] = useState('');
  const [source, setSource] = useState('');
  const [company, setCompany] = useState<{ id: string; name: string | null } | null>(() => {
    const id = params.get('companyId');
    return id ? { id, name: params.get('workspace') } : null;
  });
  const pages = useCursorPages();
  const filters = { q: q || undefined, source: source || undefined, companyId: company?.id };
  const list = useQuery({
    queryKey: ['comms', 'mail-people', filters, pages.cursor],
    queryFn: () => commsApi.mailPeople({ ...filters, cursor: pages.cursor }),
    placeholderData: keepPreviousData,
  });
  const d = list.data;

  return (
    <div className="space-y-6">
      <PageHeader title="People" description="Everyone no-reply mail reaches or knows of, one row per address. Customers and suppliers are listed only once they have received mail from the platform address; they are never counted in marketing audiences." />
      <div className="flex flex-wrap items-end gap-3">
        <SearchForm
          label="Address or name"
          placeholder="name@example.com or a name"
          initial={q}
          onSearch={(v) => {
            setQ(v);
            pages.reset();
          }}
        />
        <label className="text-sm">
          <span className="block text-slate-700">Source</span>
          <Select
            value={source}
            onChange={(e) => {
              setSource(e.target.value);
              pages.reset();
            }}
            className="mt-1 rounded-md border border-slate-300 bg-white px-2 py-1.5"
          >
            <option value="">All</option>
            {PERSON_SOURCES.map((s) => (
              <option key={s} value={s}>
                {PERSON_SOURCE_LABEL[s]}
              </option>
            ))}
          </Select>
        </label>
      </div>
      {company && (
        <p className="flex items-center gap-2 text-sm">
          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-slate-700">Workspace: {company.name ?? company.id}</span>
          <button
            type="button"
            className={buttonClass('ghost', 'sm')}
            onClick={() => {
              setCompany(null);
              pages.reset();
            }}
          >
            Show all workspaces
          </button>
        </p>
      )}
      {list.isError ? (
        <InlineError error={list.error} onRetry={() => void list.refetch()} />
      ) : (
        <Table
          caption="People"
          head={
            <>
              <th className={th}>Email</th>
              <th className={th}>Name</th>
              <th className={th}>Source</th>
              <th className={th}>Workspace</th>
              <th className={th}>Tips</th>
              <th className={th}>News</th>
              <th className={th}>Suppressed</th>
              <th className={th}>Last email</th>
              <th className={thNum}>30 days</th>
            </>
          }
        >
          {list.isPending && <EmptyRow cols={9}>Loading…</EmptyRow>}
          {d?.items.length === 0 && <EmptyRow cols={9}>No one matches.</EmptyRow>}
          {d?.items.map((p) => (
            <tr key={p.email.toLowerCase()} {...rowOpenProps(() => navigate(personPath(p.email)))}>
              <td className={`${td} font-mono text-xs`}>
                <Link className="underline" to={personPath(p.email)}>
                  {p.email}
                </Link>
              </td>
              <td className={td}>{p.name ?? <span className="text-slate-400">–</span>}</td>
              <td className={td}>
                <Sources sources={p.sources} />
              </td>
              <td className={td}>
                {p.workspaces.length === 0 && <span className="text-slate-400">–</span>}
                {p.workspaces.map((w) => (
                  <button
                    key={w.id}
                    type="button"
                    className="block text-left underline"
                    title="Show only this workspace's people"
                    onClick={() => {
                      setCompany({ id: w.id, name: w.name });
                      pages.reset();
                    }}
                  >
                    {w.name ?? 'Tenant'}
                  </button>
                ))}
                {p.workspaceCount > p.workspaces.length && <span className="block text-xs text-slate-500">and {p.workspaceCount - p.workspaces.length} more</span>}
              </td>
              <td className={td}>{choice(p.tips)}</td>
              <td className={td}>{choice(p.news)}</td>
              <td className={td}>
                {p.suppressed.global && <StatusBadge status={p.suppressed.global} tone={p.suppressed.global === 'COMPLAINT' ? 'danger' : 'warning'} />}
                {p.suppressed.workspaces > 0 && (
                  <span className="block text-xs text-slate-600">
                    {p.suppressed.workspaces} workspace{p.suppressed.workspaces === 1 ? '' : 's'}
                  </span>
                )}
                {!p.suppressed.global && p.suppressed.workspaces === 0 && <span className="text-slate-400">–</span>}
              </td>
              <td className={`${td} whitespace-nowrap`}>{p.lastEmailAt ? when(p.lastEmailAt) : <span className="text-slate-400">–</span>}</td>
              <td className={tdNum}>{p.last30Days}</td>
            </tr>
          ))}
        </Table>
      )}
      <Pager hasPrevious={pages.hasPrevious} hasNext={!!d?.nextCursor} busy={list.isFetching} onPrevious={pages.previous} onNext={() => pages.next(d?.nextCursor)} />
    </div>
  );
}

function Workspaces({ list }: { list: Array<{ id: string; name: string | null } | null> }) {
  const shown = list.filter((w): w is { id: string; name: string | null } => !!w);
  if (!shown.length) return null;
  return (
    <>
      {shown.map((w, i) => (
        <span key={w.id}>
          {i > 0 && ', '}
          <Link className="underline" to={`/tenants/${w.id}`}>
            {w.name ?? 'Tenant'}
          </Link>
        </span>
      ))}
    </>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[10rem_1fr] gap-2 py-1 text-sm">
      <dt className="text-slate-500">{label}</dt>
      <dd className="text-slate-900">{children}</dd>
    </div>
  );
}

/** One address: who it is, what blocks it, and every no-reply email it received. Opening it is audited. */
export function PersonPage() {
  const { email = '' } = useParams();
  const pages = useCursorPages();
  const [open, setOpen] = useState<{ source: NoReplySource; id: string } | null>(null);
  // The first page is an audit row: not refetched behind the operator's back.
  const person = useQuery<MailPerson>({
    queryKey: ['comms', 'mail-person', email, pages.cursor],
    queryFn: () => commsApi.mailPerson(email, pages.cursor),
    placeholderData: keepPreviousData,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const p = person.data;

  return (
    <div className="space-y-6">
      <p className="text-sm">
        <Link className="underline" to="/communications/people">
          People
        </Link>
      </p>
      <PageHeader title={<span className="font-mono text-xl">{p?.email ?? email}</span>} description={p ? <Sources sources={p.sources} /> : undefined} />
      {person.isPending && <p className="text-sm text-slate-500">Loading…</p>}
      {person.isError && <InlineError error={person.error} onRetry={() => void person.refetch()} />}
      {p && (
        <>
          <Section title="Who this is">
            <dl className="divide-y divide-slate-100 card px-3">
              <Fact label="Name">{p.name ?? '–'}</Fact>
              {p.user ? (
                <>
                  <Fact label="User account">
                    <Link className="underline" to={`/users/${p.user.id}`}>
                      {p.user.active ? 'Active' : 'Inactive'}
                    </Link>
                  </Fact>
                  <Fact label="Product tips">{p.user.tips ? 'Yes' : 'No'}</Fact>
                  <Fact label="News">{p.user.news ? 'Yes' : 'No'}</Fact>
                  {p.user.workspaces.length > 0 && (
                    <Fact label="Works in">
                      {p.user.workspaces.map((w, i) => (
                        <span key={w.id}>
                          {i > 0 && ', '}
                          <Link className="underline" to={`/tenants/${w.id}`}>
                            {w.name ?? 'Tenant'}
                          </Link>
                          {w.status !== 'ACTIVE' && <span className="text-xs text-slate-500"> ({w.status.toLowerCase()})</span>}
                        </span>
                      ))}
                    </Fact>
                  )}
                </>
              ) : (
                <Fact label="User account">None</Fact>
              )}
              {p.billingContactFor.length > 0 && (
                <Fact label="Billing contact for">
                  <Workspaces list={p.billingContactFor} />
                </Fact>
              )}
              {p.customerOf.length > 0 && (
                <Fact label="Customer of">
                  <Workspaces list={p.customerOf} />
                </Fact>
              )}
              {p.supplierOf.length > 0 && (
                <Fact label="Supplier of">
                  <Workspaces list={p.supplierOf} />
                </Fact>
              )}
            </dl>
          </Section>
          <Section title="Blocks" description="An address that bounced or reported mail as spam gets no more mail from the platform (or from that workspace).">
            {!p.suppression.global && p.suppression.workspaces.length === 0 ? (
              <p className="text-sm text-slate-600">Not blocked anywhere.</p>
            ) : (
              <ul className="space-y-1 text-sm">
                {p.suppression.global && (
                  <li>
                    <StatusBadge status={p.suppression.global.reason} tone={p.suppression.global.reason === 'COMPLAINT' ? 'danger' : 'warning'} /> Platform-wide since {when(p.suppression.global.since)}
                    {p.suppression.global.detail && <span className="block text-xs text-slate-500">{p.suppression.global.detail}</span>}
                  </li>
                )}
                {p.suppression.workspaces.map((w) => (
                  <li key={w.companyId}>
                    <StatusBadge status={w.reason} tone={w.reason === 'COMPLAINT' ? 'danger' : 'warning'} />{' '}
                    <Link className="underline" to={`/tenants/${w.companyId}`}>
                      {w.companyName ?? 'Tenant'}
                    </Link>{' '}
                    since {when(w.since)}
                    {w.detail && <span className="block text-xs text-slate-500">{w.detail}</span>}
                  </li>
                ))}
              </ul>
            )}
          </Section>
          <Section title="No-reply mail received" description="Newest first, as far back as the logs keep it.">
            <NoReplyMailTable caption="No-reply mail received" loading={false} items={p.history.items} hideRecipient onOpen={(m) => setOpen({ source: m.source, id: m.id })} />
            <Pager hasPrevious={pages.hasPrevious} hasNext={!!p.history.nextCursor} busy={person.isFetching} onPrevious={pages.previous} onNext={() => pages.next(p.history.nextCursor)} />
          </Section>
          <StorageNote logDays={p.history.logDays} />
        </>
      )}
      {open && <MailDetailDialog source={open.source} id={open.id} onClose={() => setOpen(null)} />}
    </div>
  );
}
