import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams, useNavigate } from 'react-router-dom';
import { DataTable, Pager, type Column } from '@/components/ui/DataTable';
import { PageHeader } from '@/components/ui/PageHeader';
import { SearchInput, useDebouncedValue } from '@/components/ui/SearchInput';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useCursorPages } from '@/components/ui/useCursorPages';
import { usersApi, when, type DirectoryUser, type UserState } from '@/lib/users-api';
import { Select } from '@/components/ui/Select';

const STATES: { value: UserState | ''; label: string }[] = [
  { value: '', label: 'Anyone' },
  { value: 'locked', label: 'Sign-in locked' },
  { value: 'mfa_off', label: 'Two-step off' },
  { value: 'mfa_on', label: 'Two-step on' },
  { value: 'inactive', label: 'Inactive or deleted' },
];

/** The badges that say what state an account is in; text always names it, colour is extra. */
export function UserBadges({ user }: { user: Pick<DirectoryUser, 'locked' | 'mfaEnabled' | 'isActive' | 'deletedAt' | 'isPlatformAdmin'> }) {
  return (
    <span className="flex flex-wrap gap-1">
      {user.deletedAt ? <StatusBadge status="DELETED" tone="neutral" label="deleted" /> : !user.isActive && <StatusBadge status="INACTIVE" tone="neutral" label="inactive" />}
      {user.locked && <StatusBadge status="LOCKED" tone="danger" label="sign-in locked" />}
      <StatusBadge status="MFA" tone={user.mfaEnabled ? 'success' : 'warning'} label={user.mfaEnabled ? 'two-step on' : 'two-step off'} />
      {user.isPlatformAdmin && <StatusBadge status="ADMIN" tone="info" label="platform admin" />}
    </span>
  );
}

const columns: Column<DirectoryUser>[] = [
  {
    key: 'person',
    header: 'Person',
    cell: (u) => (
      <>
        <Link to={`/users/${u.id}`} className="font-medium text-slate-900 hover:underline">
          {u.name}
        </Link>
        <div className="break-all text-xs text-slate-500">{u.email}</div>
      </>
    ),
  },
  {
    key: 'workspaces',
    header: 'Workspaces',
    className: 'text-slate-600',
    cell: (u) =>
      u.companyCount === 0 ? (
        '—'
      ) : (
        <>
          {u.companies.map((c) => c.companyName).join(', ')}
          {u.companyCount > u.companies.length && <span className="text-slate-500"> and {u.companyCount - u.companies.length} more</span>}
        </>
      ),
  },
  { key: 'state', header: 'State', cell: (u) => <UserBadges user={u} /> },
  { key: 'last', header: 'Last sign-in', className: 'text-slate-600', cell: (u) => when(u.lastLoginAt) },
];

/**
 * People across every tenant, by name or email. One person is one account, which can belong to several workspaces.
 * Inside a tenant (route /tenants/:companyId/people) it lists only that tenant's people.
 */
export function UsersPage() {
  const navigate = useNavigate();
  const { companyId } = useParams();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState(params.get('q') ?? '');
  const term = useDebouncedValue(search.trim(), 300);
  const state = (params.get('state') as UserState | null) ?? undefined;
  const pages = useCursorPages();
  const { reset } = pages;
  useEffect(() => reset(), [term, state, companyId, reset]);
  useEffect(() => {
    const next = new URLSearchParams(params);
    if (term) next.set('q', term);
    else next.delete('q');
    if (next.toString() !== params.toString()) setParams(next, { replace: true });
  }, [term, params, setParams]);

  const query = useQuery({
    queryKey: ['users', term, state ?? '', companyId ?? '', pages.cursor],
    queryFn: () => usersApi.list({ search: term, state, companyId, cursor: pages.cursor }),
    placeholderData: keepPreviousData,
  });

  return (
    <section className="space-y-4">
      <PageHeader
        level={companyId ? 2 : 1}
        title={companyId ? 'People' : 'Users'}
        description={companyId ? 'Everyone with a membership in this workspace.' : 'Every person on the platform. One account can belong to several workspaces.'}
        actions={<SearchInput label="Search people" placeholder="Search by name or email" value={search} onChange={setSearch} />}
      />
      <div className="flex flex-wrap items-end gap-3" role="group" aria-label="Filters">
        <label className="text-sm">
          <span className="block text-xs font-medium text-slate-600">State</span>
          <Select
            value={state ?? ''}
            onChange={(event) => {
              const next = new URLSearchParams(params);
              if (event.target.value) next.set('state', event.target.value);
              else next.delete('state');
              setParams(next, { replace: true });
            }}
            className="mt-1 rounded-md border border-slate-300 bg-white px-2 py-1.5"
          >
            {STATES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </Select>
        </label>
      </div>
      <DataTable
        caption="People"
        columns={columns}
        rows={query.data?.items}
        rowKey={(u) => u.id}
        loading={query.isPending}
        error={query.error}
        onRetry={() => query.refetch()}
        onOpen={(u) => navigate(`/users/${u.id}`)}
        empty={term ? `No one matches “${term}”.` : state ? 'No one is in this state.' : 'No people yet.'}
      />
      <Pager hasPrevious={pages.hasPrevious} hasNext={Boolean(query.data?.meta.hasMore)} onPrevious={pages.previous} onNext={() => pages.next(query.data?.meta.nextCursor)} busy={query.isFetching} />
    </section>
  );
}
