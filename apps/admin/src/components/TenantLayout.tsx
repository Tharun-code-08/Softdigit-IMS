import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { Link, NavLink, Outlet, useLocation, useNavigate, useParams } from 'react-router-dom';
import { TenantActions } from '@/components/TenantActions';
import { CopyField } from '@/components/ui/CopyField';
import { InlineError } from '@/components/ui/InlineError';
import { Skeleton } from '@/components/ui/Skeleton';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { planLabel } from '@/lib/enterprise-api';
import { day } from '@/lib/lifecycle-api';
import { TENANT_GROUPS } from '@/lib/navigation';
import { platformApi } from '@/lib/platform-api';
import { Select } from '@/components/ui/Select';

export function TenantLayout() {
  const { companyId = '' } = useParams();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const tenant = useQuery({ queryKey: ['tenant', companyId], queryFn: () => platformApi.getTenant(companyId) });
  const base = `/tenants/${companyId}`;
  const current = pathname.slice(base.length + 1).split('/')[0] ?? '';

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
        <div className="lg:grid lg:grid-cols-[11rem_minmax(0,1fr)] lg:gap-8">
          <label className="mb-4 block text-sm lg:hidden">
            <span className="sr-only">Tenant section</span>
            <Select
              value={current}
              onChange={(event) => navigate(event.target.value ? `${base}/${event.target.value}` : base)}
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2"
            >
              {TENANT_GROUPS.map((group) => (
                <optgroup key={group.label} label={group.label}>
                  {group.items.map((item) => (
                    <option key={item.path} value={item.path}>
                      {item.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </Select>
          </label>
          <nav aria-label="Tenant sections" className="hidden space-y-4 text-sm lg:block">
            {TENANT_GROUPS.map((group) => (
              <div key={group.label}>
                <p className="px-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{group.label}</p>
                <ul className="mt-1 space-y-0.5">
                  {group.items.map((item) => (
                    <li key={item.path}>
                      <NavLink
                        end={item.path === ''}
                        to={item.path ? `${base}/${item.path}` : base}
                        className={({ isActive }) =>
                          clsx('block rounded-md px-2 py-1.5', isActive ? 'bg-slate-200 font-medium text-slate-900' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900')
                        }
                      >
                        {item.label}
                      </NavLink>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
          <div className="min-w-0">
            <Outlet />
          </div>
        </div>
      )}
    </section>
  );
}
