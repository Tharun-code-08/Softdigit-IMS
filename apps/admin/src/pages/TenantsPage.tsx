import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { DataTable, Pager, type Column } from '@/components/ui/DataTable';
import { PageHeader } from '@/components/ui/PageHeader';
import { SearchInput, useDebouncedValue } from '@/components/ui/SearchInput';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useCursorPages } from '@/components/ui/useCursorPages';
import { planLabel } from '@/lib/enterprise-api';
import { day } from '@/lib/lifecycle-api';
import { ago, inr } from '@/lib/overview-api';
import { platformApi, type SubscriptionPlan, type TenantFilters, type TenantPage, type TenantSort, type TenantState } from '@/lib/platform-api';
import { Select } from '@/components/ui/Select';
import { formatDate } from '@/lib/format';

type Tenant = TenantPage['items'][number];

/** The date that matters for the tenant's plan: trial end for a trial, otherwise paid-until. */
function renewal(tenant: Tenant): { label: string; date: string | null | undefined } {
  return tenant.subscriptionPlan === 'TRIAL' ? { label: 'Trial ends', date: tenant.trialEndsAt } : { label: tenant.complimentary ? 'Free until' : 'Paid until', date: tenant.subscriptionEndsAt };
}

const columns: Column<Tenant>[] = [
  {
    key: 'company',
    header: 'Company',
    cell: (tenant) => (
      <>
        <Link to={`/tenants/${tenant.id}`} className="font-medium text-slate-900 hover:underline">
          {tenant.companyName}
        </Link>
        <div className="text-xs text-slate-500">
          {tenant.companyCode}
          {!tenant.isActive && ' · inactive'}
        </div>
      </>
    ),
  },
  {
    key: 'plan',
    header: 'Plan',
    cell: (tenant) => (
      <>
        {planLabel(tenant.subscriptionPlan)}
        {tenant.billingCycle && tenant.subscriptionPlan !== 'TRIAL' && <span className="text-slate-500"> · {tenant.billingCycle.toLowerCase()}</span>}
        {tenant.complimentary && <div className="text-xs text-slate-500">complimentary</div>}
      </>
    ),
  },
  {
    key: 'status',
    header: 'State',
    cell: (tenant) => (
      <span className="flex flex-wrap gap-1">
        {tenant.suspendedAt ? (
          <StatusBadge status="SUSPENDED" tone="danger" label="suspended by SoftDigit" />
        ) : (
          // Billing's own SUSPENDED means read-only, not locked out: say which.
          <StatusBadge status={tenant.subscriptionStatus} label={tenant.subscriptionStatus === 'SUSPENDED' ? 'billing suspended' : undefined} />
        )}
      </span>
    ),
  },
  {
    key: 'renewal',
    header: 'Trial end / paid until',
    className: 'text-slate-600',
    cell: (tenant) => {
      const r = renewal(tenant);
      return r.date ? (
        <>
          <span className="sr-only">{r.label} </span>
          {day(r.date)}
        </>
      ) : (
        '—'
      );
    },
  },
  {
    key: 'activity',
    header: 'Last activity',
    className: 'text-slate-600',
    cell: (tenant) => (tenant.lastActivityAt === undefined ? '—' : <span title={tenant.lastActivityAt ?? undefined}>{ago(tenant.lastActivityAt)}</span>),
  },
  { key: 'seats', header: 'Seats', className: 'text-right tabular-nums text-slate-600', cell: (tenant) => tenant.seats ?? '—' },
  {
    key: 'mrr',
    header: 'MRR',
    className: 'text-right tabular-nums',
    cell: (tenant) =>
      tenant.mrrInr === undefined ? '—' : (
        <span title={tenant.listPriceMrrInr !== undefined ? `List price ${inr(tenant.listPriceMrrInr)}` : undefined}>
          {tenant.mrrInr ? inr(tenant.mrrInr) : '–'}
          {tenant.healthStage === 'AT_RISK' && <div className="text-xs font-medium text-amber-800">at risk</div>}
        </span>
      ),
  },
  {
    key: 'config',
    header: 'Config',
    className: 'text-slate-600',
    cell: (tenant) => (tenant.activeConfig ? `v${tenant.activeConfig.version}` : 'Defaults'),
  },
  { key: 'created', header: 'Created', className: 'text-slate-600', cell: (tenant) => formatDate(tenant.createdAt) },
];

const PLANS: SubscriptionPlan[] = ['TRIAL', 'PRO', 'PLUS'];
const STATUSES = ['ACTIVE', 'EXPIRED', 'SUSPENDED', 'CANCELLED'];
const STATES: { value: TenantState; label: string }[] = [
  { value: 'working', label: 'Working' },
  { value: 'suspended', label: 'Suspended by SoftDigit' },
  { value: 'inactive', label: 'Deleted' },
  { value: 'complimentary', label: 'Complimentary' },
  { value: 'at_risk', label: 'At risk' },
];
const SORTS: { value: TenantSort; label: string }[] = [
  { value: 'created', label: 'Newest first' },
  { value: 'name', label: 'Name' },
  { value: 'trial_end', label: 'Trial end, earliest first' },
  { value: 'paid_until', label: 'Paid until, earliest first' },
];
const FILTER_KEYS = ['plan', 'status', 'state', 'sort'] as const;

function Filter({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: { value: string; label: string }[] }) {
  return (
    <label className="text-sm">
      <span className="block text-xs font-medium text-slate-600">{label}</span>
      <Select value={value} onChange={(event) => onChange(event.target.value)} className="mt-1 rounded-md border border-slate-300 bg-white px-2 py-1.5">
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </Select>
    </label>
  );
}

export function TenantsPage() {
  const [search, setSearch] = useState('');
  const term = useDebouncedValue(search.trim(), 300);
  // Filters live in the address, so a filtered list can be bookmarked or shared.
  const [params, setParams] = useSearchParams();
  const filters: TenantFilters = {
    plan: (params.get('plan') as SubscriptionPlan | null) ?? undefined,
    status: params.get('status') ?? undefined,
    state: (params.get('state') as TenantState | null) ?? undefined,
    sort: (params.get('sort') as TenantSort | null) ?? undefined,
  };
  const setFilter = (key: (typeof FILTER_KEYS)[number], value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };
  const filterKey = FILTER_KEYS.map((k) => params.get(k) ?? '').join('|');
  const pages = useCursorPages();
  const { reset } = pages;
  useEffect(() => reset(), [term, filterKey, reset]);

  const query = useQuery({
    queryKey: ['tenants', term, filterKey, pages.cursor],
    queryFn: () => platformApi.listTenants({ search: term, cursor: pages.cursor, ...filters }),
    placeholderData: keepPreviousData,
  });
  const filtered = FILTER_KEYS.some((k) => k !== 'sort' && params.get(k));

  return (
    <section className="space-y-4">
      <PageHeader
        title="Tenants"
        description="Every company on the platform. Filter by plan, subscription or state."
        actions={<SearchInput label="Search tenants" placeholder="Search by name or code" value={search} onChange={setSearch} />}
      />
      <div className="flex flex-wrap items-end gap-3" role="group" aria-label="Filters">
        <Filter label="Plan" value={filters.plan ?? ''} onChange={(v) => setFilter('plan', v)} options={[{ value: '', label: 'Any plan' }, ...PLANS.map((p) => ({ value: p, label: planLabel(p) }))]} />
        <Filter label="Subscription" value={filters.status ?? ''} onChange={(v) => setFilter('status', v)} options={[{ value: '', label: 'Any status' }, ...STATUSES.map((s) => ({ value: s, label: s.toLowerCase() }))]} />
        <Filter label="State" value={filters.state ?? ''} onChange={(v) => setFilter('state', v)} options={[{ value: '', label: 'Any state' }, ...STATES]} />
        <Filter label="Sort" value={filters.sort ?? 'created'} onChange={(v) => setFilter('sort', v === 'created' ? '' : v)} options={SORTS} />
        {filtered && (
          <button type="button" className="pb-1.5 text-sm text-slate-600 underline" onClick={() => setParams(new URLSearchParams(), { replace: true })}>
            Clear filters
          </button>
        )}
      </div>
      <DataTable
        caption="Tenants"
        columns={columns}
        rows={query.data?.items}
        rowKey={(tenant) => tenant.id}
        loading={query.isPending}
        error={query.error}
        onRetry={() => query.refetch()}
        empty={term ? `No tenants match “${term}”.` : filtered ? 'No tenants match these filters.' : 'No tenants yet.'}
      />
      <Pager
        hasPrevious={pages.hasPrevious}
        hasNext={Boolean(query.data?.meta.hasMore)}
        onPrevious={pages.previous}
        onNext={() => pages.next(query.data?.meta.nextCursor)}
        busy={query.isFetching}
      />
    </section>
  );
}
