import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { DataTable, Pager, type Column } from '@/components/ui/DataTable';
import { PageHeader } from '@/components/ui/PageHeader';
import { SearchInput, useDebouncedValue } from '@/components/ui/SearchInput';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useCursorPages } from '@/components/ui/useCursorPages';
import { platformApi, type TenantPage } from '@/lib/platform-api';

type Tenant = TenantPage['items'][number];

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
  { key: 'plan', header: 'Plan', cell: (tenant) => tenant.subscriptionPlan },
  { key: 'status', header: 'Subscription', cell: (tenant) => <StatusBadge status={tenant.subscriptionStatus} /> },
  {
    key: 'config',
    header: 'Config',
    className: 'text-slate-600',
    cell: (tenant) => (tenant.activeConfig ? `v${tenant.activeConfig.version}` : 'Defaults'),
  },
  { key: 'created', header: 'Created', className: 'text-slate-600', cell: (tenant) => new Date(tenant.createdAt).toLocaleDateString() },
];

export function TenantsPage() {
  const [search, setSearch] = useState('');
  const term = useDebouncedValue(search.trim(), 300);
  const pages = useCursorPages();
  const { reset } = pages;
  useEffect(() => reset(), [term, reset]);

  const query = useQuery({
    queryKey: ['tenants', term, pages.cursor],
    queryFn: () => platformApi.listTenants({ search: term, cursor: pages.cursor }),
    placeholderData: keepPreviousData,
  });

  return (
    <section className="space-y-4">
      <PageHeader
        title="Tenants"
        description="Every company on the platform, newest first."
        actions={<SearchInput label="Search tenants" placeholder="Search by name or code" value={search} onChange={setSearch} />}
      />
      <DataTable
        caption="Tenants"
        columns={columns}
        rows={query.data?.items}
        rowKey={(tenant) => tenant.id}
        loading={query.isPending}
        error={query.error}
        onRetry={() => query.refetch()}
        empty={term ? `No tenants match “${term}”.` : 'No tenants yet.'}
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
