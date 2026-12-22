import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { Link, NavLink, Outlet, useLocation, useParams } from 'react-router-dom';
import { TenantActions } from '@/components/TenantActions';
import { CopyField } from '@/components/ui/CopyField';
import { InlineError } from '@/components/ui/InlineError';
import { Skeleton } from '@/components/ui/Skeleton';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { planLabel } from '@/lib/enterprise-api';
import { day } from '@/lib/lifecycle-api';
import { TENANT_GROUPS } from '@/lib/navigation';
import { platformApi } from '@/lib/platform-api';
import { TenantSummary } from '@/components/TenantSummary';

export function TenantLayout() {
  const { companyId = '' } = useParams();
  const { pathname } = useLocation();
  const tenant = useQuery({ queryKey: ['tenant', companyId], queryFn: () => platformApi.getTenant(companyId) });
  const base = `/tenants/${companyId}`;
  const current = pathname.slice(base.length + 1).split('/')[0] ?? '';
  const tab = TENANT_GROUPS.find((group) => group.items.some((item) => item.path === current));

  return (
    <section className="space-y-5">
      <div>
        <Link to="/tenants" className="text-sm text-slate-600 hover:underline">
          <span aria-hidden="true">←</span> All tenants
        </Link>
        {tenant.isError ? (
          <div className="mt-3">
            <InlineError error={tenant.error} onRetry={() => tenant.refetch()} />
          </div>
        ) : tenant.data ? (
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{tenant.data.companyName}</h1>
            <StatusBadge status={tenant.data.subscriptionStatus} />
            {!tenant.data.isActive && <StatusBadge status="INACTIVE" tone="danger" label="inactive" />}
            {tenant.data.suspendedAt && <StatusBadge status="SUSPENDED" tone="danger" label="suspended by SoftDigit" />}
            <span className="text-sm text-slate-500">
              {planLabel(tenant.data.subscriptionPlan)}
              {tenant.data.complimentary && ' · complimentary'}
            </span>
            <span className="ml-auto">
              <TenantActions tenant={tenant.data} />
            </span>
            <span className="w-full" />
            <CopyField label="Code" value={tenant.data.companyCode} />
            {tenant.data.suspendedAt && (
              <div role="status" className="mt-2 w-full rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">
                <strong>Suspended on {day(tenant.data.suspendedAt)}.</strong> No one can sign in or use this workspace; its API keys are refused. Billing is unchanged.
                {tenant.data.suspendedReason && <> Reason: {tenant.data.suspendedReason}</>}
              </div>
            )}
          </div>
        ) : (
          <>
            <h1 className="sr-only">Loading tenant…</h1>
            <Skeleton className="mt-3 h-8 w-64" />
          </>
        )}
      </div>
      {tenant.isSuccess && (
        <>
          <TenantSummary companyId={companyId} />
          <nav aria-label="Tenant sections" className="space-y-3 text-sm">
            <ul className="flex gap-1 overflow-x-auto border-b border-slate-200">
              {TENANT_GROUPS.map((group) => {
                const first = group.items[0].path;
                const active = group === tab;
                return (
                  <li key={group.label} className="shrink-0">
                    <Link
                      to={first ? `${base}/${first}` : base}
                      aria-current={active ? 'true' : undefined}
                      className={clsx('block border-b-2 px-3 py-2 font-medium', active ? 'border-primary text-slate-900' : 'border-transparent text-slate-600 hover:text-slate-900')}
                    >
                      {group.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
            {tab && tab.items.length > 1 && (
              <ul className="flex flex-wrap gap-1">
                {tab.items.map((item) => (
                  <li key={item.path}>
                    <NavLink
                      to={`${base}/${item.path}`}
                      className={({ isActive }) => clsx('block rounded-md px-2.5 py-1', isActive ? 'bg-slate-200 font-medium text-slate-900' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900')}
                    >
                      {item.label}
                    </NavLink>
                  </li>
                ))}
              </ul>
            )}
          </nav>
          <div className="min-w-0">
            <Outlet />
          </div>
        </>
      )}
    </section>
  );
}
