import { useEffect, useMemo, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { DataTable, Pager, type Column } from '@/components/ui/DataTable';
import { Dialog } from '@/components/ui/Dialog';
import { InlineError } from '@/components/ui/InlineError';
import { PageHeader } from '@/components/ui/PageHeader';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useToast } from '@/components/ui/Toast';
import { useCursorPages } from '@/components/ui/useCursorPages';
import { buttonClass } from '@/components/ui/button';
import { overviewApi, type AuditFilters, type AuditRow } from '@/lib/overview-api';
import { Select } from '@/components/ui/Select';
import { formatDate, formatDateTime } from '@/lib/format';

const FILTER_KEYS = ['platformAction', 'adminId', 'companyId', 'outcome', 'from', 'to'] as const;
const actionLabel = (a: string) => a.replace(/^platform_/, '').replace(/_/g, ' ');
const OUTCOME_TONE = { success: 'success', denied: 'warning', failed: 'danger' } as const;

/**
 * The platform audit trail: every action a platform admin took, across tenants. Read-only; records cannot be changed
 * or deleted. Filters live in the address so a filtered view can be shared. Exports are themselves recorded.
 */
export function PlatformAuditPage() {
  const [params, setParams] = useSearchParams();
  const filters = useMemo<AuditFilters>(() => Object.fromEntries(FILTER_KEYS.map((k) => [k, params.get(k) ?? undefined]).filter(([, v]) => v)), [params]);
  const pages = useCursorPages();
  const { reset } = pages;
  const filterKey = JSON.stringify(filters);
  useEffect(() => reset(), [filterKey, reset]);
  const [open, setOpen] = useState<AuditRow | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<unknown>(null);
  const toast = useToast();

  const meta = useQuery({ queryKey: ['audit', 'meta'], queryFn: overviewApi.auditMeta });
  const list = useQuery({
    queryKey: ['audit', 'list', filterKey, pages.cursor],
    queryFn: () => overviewApi.audit(filters, pages.cursor),
    placeholderData: keepPreviousData,
  });

  const setFilter = (key: (typeof FILTER_KEYS)[number], value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  const runExport = async () => {
    setExporting(true);
    setExportError(null);
    try {
      const file = await overviewApi.auditExport(filters);
      const url = URL.createObjectURL(file.blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = file.filename;
      a.click();
      URL.revokeObjectURL(url);
      toast.show(file.truncated ? `Exported the newest ${file.rows.toLocaleString()} rows. Narrow the filters for the rest.` : `Exported ${file.rows.toLocaleString()} rows.`, file.truncated ? 'info' : 'success');
    } catch (err) {
      setExportError(err);
    } finally {
      setExporting(false);
    }
  };

  const columns: Column<AuditRow>[] = [
    {
      key: 'time',
      header: 'Time',
      cell: (r) => (
        <time dateTime={r.createdAt} className="whitespace-nowrap">
          {formatDateTime(r.createdAt)}
        </time>
      ),
    },
    { key: 'admin', header: 'Admin', cell: (r) => <span title={r.adminEmail}>{r.user?.name ?? r.adminEmail}</span> },
    { key: 'action', header: 'Action', cell: (r) => <span className="capitalize">{actionLabel(r.platformAction)}</span> },
    {
      key: 'tenant',
      header: 'Tenant',
      cell: (r) =>
        r.company ? (
          <Link to={`/tenants/${r.company.id}`} className="underline-offset-2 hover:underline">
            {r.company.companyName}
          </Link>
        ) : r.companyId ? (
          <span className="text-slate-500">Deleted tenant</span>
        ) : (
          <span className="text-slate-400">Platform</span>
        ),
    },
    { key: 'outcome', header: 'Outcome', cell: (r) => <StatusBadge status={r.outcome} tone={OUTCOME_TONE[r.outcome as keyof typeof OUTCOME_TONE] ?? 'neutral'} /> },
    { key: 'reason', header: 'Reason', cell: (r) => <span className="line-clamp-2 max-w-[18rem]">{r.reason ?? <span className="text-slate-400">–</span>}</span> },
    {
      key: 'details',
      header: <span className="sr-only">Details</span>,
      cell: (r) => (
        <button type="button" className={buttonClass('ghost', 'sm')} onClick={() => setOpen(r)} aria-label={`Details of ${actionLabel(r.platformAction)} at ${formatDateTime(r.createdAt)}`}>
          Details
        </button>
      ),
    },
  ];

  const completeFrom = meta.data?.completeFrom ?? null;
  return (
    <section className="space-y-5">
      <PageHeader
        title="Audit trail"
        description="What platform admins did, across every tenant. Records cannot be edited or deleted."
        actions={
          <button type="button" className={buttonClass('secondary', 'sm')} onClick={() => void runExport()} disabled={exporting}>
            {exporting ? 'Exporting…' : 'Export CSV'}
          </button>
        }
      />

      {meta.data && (
        <p className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-2 text-sm text-slate-700">
          {completeFrom
            ? `Every admin action is recorded here, with its reason and outcome, from ${formatDate(completeFrom)}.`
            : 'The date from which the trail is complete is not known on this server.'}
          {meta.data.earliestAt && ` Earlier entries (from ${formatDate(meta.data.earliestAt)}) were copied from tenant audit logs and may lack a reason, an outcome, and refused attempts.`}{' '}
          Since release 8, changes that failed or were refused inside an action are recorded too, as <span className="font-mono">platform_request_failed</span>; requests refused before reaching an action are on the{' '}
          <Link to="/security" className="text-sky-800 underline">
            Security
          </Link>{' '}
          page, with how long each store keeps its data. Exports hold up to 10,000 rows and are recorded on this trail.
        </p>
      )}
      {exportError != null && <InlineError error={exportError} onRetry={() => void runExport()} />}

      <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => e.preventDefault()} aria-label="Filters">
        <Filter label="Action" value={filters.platformAction ?? ''} onChange={(v) => setFilter('platformAction', v)}>
          <option value="">Any</option>
          {meta.data?.actions.map((a) => (
            <option key={a.platformAction} value={a.platformAction}>
              {actionLabel(a.platformAction)} ({a.count})
            </option>
          ))}
        </Filter>
        <Filter label="Admin" value={filters.adminId ?? ''} onChange={(v) => setFilter('adminId', v)}>
          <option value="">Any</option>
          {meta.data?.admins.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name ?? a.id.slice(0, 8)}
            </option>
          ))}
        </Filter>
        <Filter label="Outcome" value={filters.outcome ?? ''} onChange={(v) => setFilter('outcome', v)}>
          <option value="">Any</option>
          <option value="success">Success</option>
          <option value="denied">Denied</option>
          <option value="failed">Failed</option>
        </Filter>
        <label className="text-sm">
          <span className="block text-xs font-medium text-slate-600">From</span>
          <input type="date" value={filters.from ?? ''} onChange={(e) => setFilter('from', e.target.value)} className="mt-1 rounded-md border border-slate-300 px-2 py-1" />
        </label>
        <label className="text-sm">
          <span className="block text-xs font-medium text-slate-600">To</span>
          <input type="date" value={filters.to ?? ''} onChange={(e) => setFilter('to', e.target.value)} className="mt-1 rounded-md border border-slate-300 px-2 py-1" />
        </label>
        {filters.companyId && (
          <span className="inline-flex items-center gap-2 rounded-full bg-slate-100 px-3 py-1 text-sm">
            One tenant
            <button type="button" className="text-slate-500 hover:text-slate-900" onClick={() => setFilter('companyId', '')} aria-label="Show all tenants">
              ×
            </button>
          </span>
        )}
        {Object.keys(filters).length > 0 && (
          <button type="button" className={buttonClass('ghost', 'sm')} onClick={() => setParams({}, { replace: true })}>
            Clear filters
          </button>
        )}
      </form>

      <DataTable
        caption="Platform audit trail"
        columns={columns}
        rows={list.data?.items}
        rowKey={(r) => r.id}
        loading={list.isPending}
        error={list.error}
        onRetry={() => void list.refetch()}
        onOpen={setOpen}
        empty={<p className="py-6 text-center text-sm text-slate-500">No entries match these filters.</p>}
      />
      <Pager hasPrevious={pages.hasPrevious} hasNext={Boolean(list.data?.nextCursor)} onPrevious={pages.previous} onNext={() => pages.next(list.data?.nextCursor)} busy={list.isFetching} />

      {open && <AuditDetail row={open} onClose={() => setOpen(null)} />}
    </section>
  );
}

function Filter({ label, value, onChange, children }: { label: string; value: string; onChange: (v: string) => void; children: React.ReactNode }) {
  return (
    <label className="text-sm">
      <span className="block text-xs font-medium text-slate-600">{label}</span>
      <Select value={value} onChange={(e) => onChange(e.target.value)} className="mt-1 max-w-[16rem] rounded-md border border-slate-300 px-2 py-1.5">
        {children}
      </Select>
    </label>
  );
}

const show = (v: unknown) => (v === undefined ? '' : typeof v === 'string' ? v : JSON.stringify(v));

/** Top-level fields of the before and after values, side by side, with changed fields marked. */
export function diffRows(before: unknown, after: unknown): { key: string; before: string; after: string; changed: boolean }[] {
  const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : v === null || v === undefined ? {} : { value: v });
  const a = obj(before);
  const b = obj(after);
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].sort().map((key) => {
    const x = show(a[key]);
    const y = show(b[key]);
    return { key, before: x, after: y, changed: x !== y };
  });
}

function AuditDetail({ row, onClose }: { row: AuditRow; onClose: () => void }) {
  const rows = diffRows(row.oldValues, row.newValues);
  const hasBefore = row.oldValues !== null && row.oldValues !== undefined;
  return (
    <Dialog title={<span className="capitalize">{actionLabel(row.platformAction)}</span>} description={formatDateTime(row.createdAt)} onClose={onClose} size="lg">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-slate-500">Admin</dt>
        <dd>
          {row.user?.name ?? 'Unknown'} <span className="text-slate-500">({row.adminEmail})</span>
        </dd>
        <dt className="text-slate-500">Tenant</dt>
        <dd>{row.company ? `${row.company.companyName}${row.company.companyCode ? ` (${row.company.companyCode})` : ''}` : row.companyId ?? 'Platform'}</dd>
        <dt className="text-slate-500">Record</dt>
        <dd className="break-all">
          {row.entityType}
          {row.entityId ? ` · ${row.entityId}` : ''}
          {row.recordCode ? ` · ${row.recordCode}` : ''}
        </dd>
        <dt className="text-slate-500">Outcome</dt>
        <dd>{row.outcome}</dd>
        {row.reason && (
          <>
            <dt className="text-slate-500">Reason</dt>
            <dd>{row.reason}</dd>
          </>
        )}
        <dt className="text-slate-500">Request</dt>
        <dd className="break-all text-xs text-slate-600">
          {row.requestId ?? '–'} · {row.ipAddress ?? 'no IP'}
        </dd>
      </dl>

      <h3 className="mt-4 text-sm font-medium">{hasBefore ? 'Changes' : 'Details recorded'}</h3>
      {rows.length === 0 ? (
        <p className="text-sm text-slate-500">No values were recorded for this action.</p>
      ) : (
        <div className="mt-1 max-h-80 overflow-auto rounded-md border border-slate-200">
          <table className="data-table data-table-compact">
            <caption className="sr-only">Values before and after</caption>
            <thead className="sticky top-0">
              <tr>
                <th className="px-2 py-1 font-medium">Field</th>
                {hasBefore && <th className="px-2 py-1 font-medium">Before</th>}
                <th className="px-2 py-1 font-medium">{hasBefore ? 'After' : 'Value'}</th>
              </tr>
            </thead>
            <tbody className="font-mono">
              {rows.map((r) => (
                <tr key={r.key} className={hasBefore && r.changed ? 'bg-amber-50' : undefined}>
                  <th scope="row" className="px-2 py-1 text-left align-top font-medium">
                    {r.key}
                    {hasBefore && r.changed && <span className="sr-only"> (changed)</span>}
                  </th>
                  {hasBefore && <td className="whitespace-pre-wrap break-all px-2 py-1 align-top text-slate-600">{r.before || '–'}</td>}
                  <td className="whitespace-pre-wrap break-all px-2 py-1 align-top">{r.after || '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-2 text-xs text-slate-500">Sensitive values were redacted when the record was written.</p>
      <div className="mt-4 flex justify-end">
        <button type="button" className={buttonClass('secondary')} onClick={onClose}>
          Close
        </button>
      </div>
    </Dialog>
  );
}
