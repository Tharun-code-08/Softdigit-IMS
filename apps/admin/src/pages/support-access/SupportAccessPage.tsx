import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams, useNavigate } from 'react-router-dom';
import { RequestSupportDialog } from '@/components/SupportAccessDialogs';
import { buttonClass } from '@/components/ui/button';
import { DataTable, Pager, type Column } from '@/components/ui/DataTable';
import { PageHeader } from '@/components/ui/PageHeader';
import { StatusBadge, type StatusTone } from '@/components/ui/StatusBadge';
import { useCursorPages } from '@/components/ui/useCursorPages';
import { platformApi } from '@/lib/platform-api';
import { supportAccessApi, when, type SupportFilter, type SupportSession, type SupportSessionStatus } from '@/lib/users-api';

const STATUS: Record<SupportSessionStatus, { label: string; tone: StatusTone }> = {
  PENDING_APPROVAL: { label: 'waiting for the tenant', tone: 'warning' },
  APPROVED: { label: 'approved, not used yet', tone: 'info' },
  ACTIVE: { label: 'active', tone: 'danger' },
  REJECTED: { label: 'rejected', tone: 'neutral' },
  REVOKED: { label: 'ended', tone: 'neutral' },
  EXPIRED: { label: 'expired', tone: 'neutral' },
};

export function SupportStatus({ status }: { status: SupportSessionStatus }) {
  return <StatusBadge status={status} tone={STATUS[status].tone} label={STATUS[status].label} />;
}

const FILTERS: { value: SupportFilter; label: string }[] = [
  { value: 'active', label: 'Open now' },
  { value: 'pending', label: 'Waiting for approval' },
  { value: 'recent', label: 'All, newest first' },
];

/**
 * Support access across tenants (or one tenant, under /tenants/:companyId/support-access): who has access to which
 * workspace, why, until when, and how many reads were recorded. Access is requested from a tenant's page.
 */
export function SupportAccessPage() {
  const navigate = useNavigate();
  const { companyId } = useParams();
  const [params, setParams] = useSearchParams();
  const filter = (params.get('show') as SupportFilter | null) ?? (companyId ? 'recent' : 'active');
  const [requesting, setRequesting] = useState(false);
  const pages = useCursorPages();
  const { reset } = pages;
  useEffect(() => reset(), [filter, companyId, reset]);
  const query = useQuery({
    queryKey: ['support-sessions', filter, companyId ?? '', pages.cursor],
    queryFn: () => supportAccessApi.list({ status: filter, companyId, cursor: pages.cursor }),
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
  });
  const tenant = useQuery({ queryKey: ['tenant', companyId], queryFn: () => platformApi.getTenant(companyId ?? ''), enabled: Boolean(companyId) });

  const columns: Column<SupportSession>[] = [
    ...(companyId
      ? []
      : [
          {
            key: 'tenant',
            header: 'Tenant',
            cell: (s: SupportSession) => (
              <>
                <Link to={`/tenants/${s.companyId}/support-access`} className="font-medium text-slate-900 hover:underline">
                  {s.companyName}
                </Link>
                <div className="text-xs text-slate-500">{s.companyCode}</div>
              </>
            ),
          },
        ]),
    {
      key: 'purpose',
      header: 'Purpose',
      cell: (s) => (
        <Link to={`/support-access/${s.id}`} className="text-slate-900 hover:underline">
          {s.purpose}
        </Link>
      ),
    },
    { key: 'operator', header: 'Who', className: 'text-slate-600', cell: (s) => (s.mine ? 'You' : s.operatorName) },
    { key: 'status', header: 'State', cell: (s) => <SupportStatus status={s.status} /> },
    { key: 'window', header: 'Until', className: 'text-slate-600', cell: (s) => when(s.expiresAt) },
    { key: 'reads', header: 'Reads recorded', className: 'text-slate-600', cell: (s) => s.actionCount },
  ];

  return (
    <section className="space-y-4">
      <PageHeader
        level={companyId ? 2 : 1}
        title="Support access"
        description={
          companyId
            ? 'Read-only access to this workspace, approved by its administrator, for a short time. Every read is recorded.'
            : 'Read-only access to a workspace, approved by its administrator, for a short time. Request it from the tenant’s Support access page.'
        }
        actions={
          companyId && tenant.data ? (
            <button type="button" className={buttonClass('primary', 'sm')} onClick={() => setRequesting(true)}>
              Request access…
            </button>
          ) : null
        }
      />
      <div className="flex flex-wrap gap-2" role="group" aria-label="Show">
        {FILTERS.map((f) => (
          <button
            key={f.value}
            type="button"
            aria-pressed={filter === f.value}
            onClick={() => setParams(new URLSearchParams({ show: f.value }), { replace: true })}
            className={buttonClass(filter === f.value ? 'primary' : 'secondary', 'sm')}
          >
            {f.label}
          </button>
        ))}
      </div>
      <DataTable
        caption="Support sessions"
        columns={columns}
        rows={query.data?.items}
        rowKey={(s) => s.id}
        loading={query.isPending}
        error={query.error}
        onRetry={() => query.refetch()}
        onOpen={(s) => navigate(`/support-access/${s.id}`)}
        empty={filter === 'active' ? 'No one has support access open right now.' : filter === 'pending' ? 'No requests are waiting.' : 'No support access yet.'}
      />
      <Pager hasPrevious={pages.hasPrevious} hasNext={Boolean(query.data?.meta.hasMore)} onPrevious={pages.previous} onNext={() => pages.next(query.data?.meta.nextCursor)} busy={query.isFetching} />
      {requesting && tenant.data && <RequestSupportDialog tenant={tenant.data} onClose={() => setRequesting(false)} />}
    </section>
  );
}
